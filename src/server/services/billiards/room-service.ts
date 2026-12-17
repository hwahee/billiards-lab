/**
 * Billiards rooms — many of them, shared by every server instance.
 *
 * Rooms live in the shared {@link BilliardsRoomStore} as anchored records
 * (see ./room-timeline): no instance owns a room and nothing ticks it. A
 * command is load → materialize to now → apply → compare-and-set write,
 * retried when another instance wrote first; a read just materializes.
 *
 * Broadcasts (`publish`, wired onto the pub/sub bus and from there to the
 * room's /ws topic on every instance) deliberately do NOT stream rolling
 * balls. The engine is deterministic, so a client that receives the strike
 * echo replays the identical trajectory locally, and a shot needs exactly
 * two broadcasts: the command echo that starts it (phase `running`) and the
 * at-rest snapshot (final positions + the turn flip). Every other applied
 * command still echoes a snapshot. The at-rest broadcast comes from a timer
 * set by whichever instance last left the room running; the store's
 * compare-and-set makes sure only one instance writes and announces it. If
 * that instance dies the room still comes to rest — every read materializes
 * it — only the push is lost, and the clients' watchdog poll covers that.
 *
 * Who may do what:
 *   - a lab is its owner's alone: another member gets 403, a guest 401
 *     (labs made with AUTH_DRIVER=none have no owner and are open to all);
 *   - a game is open to everyone, guests included (CLAUDE.md); turns are
 *     enforced by the timeline rules.
 */
import type { CreateRoomInput } from '@shared/billiards/room';
import {
  gameCommandValidator,
  labCommandValidator,
  roomIdValidator,
  type BilliardsLobby,
  type BilliardsRoomSnapshot,
} from '@shared/billiards/room';

import { requireMember, type Caller } from '../../auth/session';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../../lib/errors';
import type { Logger } from '../../lib/log';
import { ownerKeyOf, type BilliardsRoomStore } from './room-store';
import {
  applyGameCommand,
  applyLabCommand,
  createRoomRecord,
  materialize,
  restAtMs,
  toSnapshot,
  toSummary,
  type BilliardsRoomRecord,
} from './room-timeline';

/** What goes onto the pub/sub bus for every room update. */
export interface BilliardsRoomUpdate {
  roomId: string;
  snapshot: BilliardsRoomSnapshot;
}

export interface BilliardsRoomsDeps {
  store: BilliardsRoomStore;
  /** Called with every applied command's result and once when a shot comes to rest. */
  publish: (update: BilliardsRoomUpdate) => void;
  log: Logger;
  /** Wall clock (ms); injectable for tests. */
  now?: () => number;
}

/** Compare-and-set attempts before a command gives up (only under heavy contention). */
const MAX_WRITE_ATTEMPTS = 8;
/** Fire the at-rest check a hair after the computed rest instant. */
const REST_SLACK_MS = 5;
/** Most game rooms the lobby lists. */
const LOBBY_LIMIT = 50;
/** How often an instance keeps the rooms its sockets watch from expiring. */
const WATCH_TOUCH_MS = 20_000;

/** 10 random lowercase hex characters (roomIdValidator). */
function newRoomId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(5)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

/** Throws unless `caller` may see and use `record`. */
function assertCanUse(record: BilliardsRoomRecord, caller: Caller): void {
  if (record.kind !== 'lab' || record.ownerId === null || caller.kind === 'anyone') return;
  if (caller.kind === 'guest') throw new UnauthorizedError();
  if (caller.userId !== record.ownerId) throw new ForbiddenError('not this member’s lab');
}

type Apply = (record: BilliardsRoomRecord, nowMs: number) => void;

/** Validates `body` against the command set of the room's kind (400 otherwise). */
function parseCommand(record: BilliardsRoomRecord, body: unknown): Apply {
  if (record.kind === 'lab') {
    const command = labCommandValidator.parse(body);
    return (target, nowMs) => applyLabCommand(target, command, nowMs);
  }
  const command = gameCommandValidator.parse(body);
  return (target, nowMs) => applyGameCommand(target, command, nowMs);
}

export class BilliardsRooms {
  private readonly now: () => number;
  private readonly restTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Sockets on THIS instance following each room. */
  private readonly watchers = new Map<string, number>();
  private touchTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  constructor(private readonly deps: BilliardsRoomsDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** Opens a room. A lab needs a signed-in member (401 for a guest) and becomes theirs. */
  async create(input: CreateRoomInput, caller: Caller): Promise<BilliardsRoomSnapshot> {
    let ownerId: string | null = null;
    if (input.kind === 'lab') {
      requireMember(caller);
      if (caller.kind === 'member') ownerId = caller.userId;
    }
    for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
      const nowMs = this.now();
      const record = createRoomRecord({
        id: newRoomId(),
        kind: input.kind,
        variant: input.variant ?? 'carom',
        ownerId,
        nowMs,
      });
      if (await this.deps.store.create(record)) return toSnapshot(record, nowMs);
    }
    throw new Error('could not allocate a billiards room id');
  }

  /** Every live game, plus the caller's own labs. */
  async lobby(caller: Caller): Promise<BilliardsLobby> {
    const ownerKey =
      caller.kind === 'member'
        ? ownerKeyOf(caller.userId)
        : caller.kind === 'anyone'
          ? ownerKeyOf(null)
          : null;
    const [games, labs] = await Promise.all([
      this.deps.store.listGames(LOBBY_LIMIT),
      ownerKey === null ? Promise.resolve([]) : this.deps.store.listLabs(ownerKey),
    ]);
    return { games: games.map(toSummary), labs: labs.map(toSummary) };
  }

  /** The room as it is right now (read-only: nothing is written). */
  async snapshot(id: string, caller: Caller): Promise<BilliardsRoomSnapshot> {
    const record = await this.load(id);
    assertCanUse(record, caller);
    const nowMs = this.now();
    return toSnapshot(materialize(record, nowMs), nowMs);
  }

  /**
   * Applies one command (validated against the room's kind) and returns
   * the resulting snapshot. Commands illegal in the current phase are
   * no-ops that still return — and broadcast — the authoritative state.
   */
  async command(id: string, body: unknown, caller: Caller): Promise<BilliardsRoomSnapshot> {
    let stored = await this.load(id);
    assertCanUse(stored, caller);
    const apply = parseCommand(stored, body);
    for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
      const nowMs = this.now();
      const next = materialize(stored, nowMs);
      apply(next, nowMs);
      next.version = stored.version + 1;
      if (await this.deps.store.replace(next, stored.version)) {
        const snapshot = toSnapshot(next, nowMs);
        this.deps.publish({ roomId: id, snapshot });
        this.scheduleRest(next);
        return snapshot;
      }
      stored = await this.load(id); // someone else wrote first: start over from theirs
    }
    throw new Error(`billiards room ${id} is too busy to write`);
  }

  /** Whether `caller` may follow the room's live feed (false for unknown rooms too). */
  async canWatch(id: string, caller: Caller): Promise<boolean> {
    try {
      assertCanUse(await this.load(id), caller);
      return true;
    } catch {
      return false;
    }
  }

  /** A socket on this instance started following `id`: keep the room alive while it does. */
  watch(id: string): void {
    const count = this.watchers.get(id) ?? 0;
    this.watchers.set(id, count + 1);
    if (count === 0) this.touch([id]);
    if (!this.touchTimer && !this.disposed) {
      this.touchTimer = setInterval(() => this.touch([...this.watchers.keys()]), WATCH_TOUCH_MS);
      this.touchTimer.unref?.();
    }
  }

  unwatch(id: string): void {
    const count = (this.watchers.get(id) ?? 0) - 1;
    if (count > 0) this.watchers.set(id, count);
    else this.watchers.delete(id);
    if (this.watchers.size === 0 && this.touchTimer) {
      clearInterval(this.touchTimer);
      this.touchTimer = null;
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const timer of this.restTimers.values()) clearTimeout(timer);
    this.restTimers.clear();
    if (this.touchTimer) clearInterval(this.touchTimer);
    this.touchTimer = null;
  }

  private async load(id: string): Promise<BilliardsRoomRecord> {
    const record = roomIdValidator.safeParse(id).ok ? await this.deps.store.get(id) : null;
    if (!record) throw new NotFoundError('billiardsRoom', id);
    return record;
  }

  private touch(ids: string[]): void {
    if (ids.length === 0) return;
    this.deps.store.touch(ids).catch((error: unknown) => {
      this.deps.log.error('billiards room touch failed', { error: String(error) });
    });
  }

  /** Arms the at-rest check for a room this instance just left running. */
  private scheduleRest(record: BilliardsRoomRecord): void {
    const existing = this.restTimers.get(record.id);
    if (existing) clearTimeout(existing);
    this.restTimers.delete(record.id);
    const restAt = restAtMs(record);
    if (restAt === null || this.disposed) return;
    const timer = setTimeout(
      () => {
        this.restTimers.delete(record.id);
        void this.settle(record.id);
      },
      Math.max(0, restAt - this.now()) + REST_SLACK_MS,
    );
    // Never keep the process alive just for a rolling ball.
    timer.unref?.();
    this.restTimers.set(record.id, timer);
  }

  /** Writes and announces the at-rest state, unless another instance already did. */
  private async settle(id: string): Promise<void> {
    try {
      for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS && !this.disposed; attempt += 1) {
        const stored = await this.deps.store.get(id);
        if (stored?.timeline.phase !== 'running') return; // gone, paused or already settled
        const nowMs = this.now();
        const next = materialize(stored, nowMs);
        if (next.timeline.phase === 'running') {
          this.scheduleRest(next); // woke a little early
          return;
        }
        next.version = stored.version + 1;
        if (await this.deps.store.replace(next, stored.version)) {
          this.deps.publish({ roomId: id, snapshot: toSnapshot(next, nowMs) });
          return;
        }
      }
    } catch (error) {
      this.deps.log.error('billiards room settle failed', { roomId: id, error: String(error) });
    }
  }
}
