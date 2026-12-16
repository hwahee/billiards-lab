/**
 * A billiards room as stored data, and the pure rules that move it along.
 *
 * No timer drives a room. Because the engine is deterministic, a room only
 * stores its ANCHOR — the table at one wall-clock instant, plus the phase,
 * the playback speed and the leftover sub-step time — and the state at any
 * later instant is computed on demand ({@link materialize}): elapsed wall
 * time × speed → whole SIM_DT steps from the anchor, stopping at the first
 * step at rest (`advanceUntilRest`, the same rule the clients' replay uses).
 *
 * That is what lets every server instance share a room through a plain
 * key-value store: whichever instance handles a request loads the record,
 * materializes it to "now", applies the command, re-anchors at "now" and
 * writes it back (compare-and-set on `version`). Nobody has to own the room
 * or keep ticking it, and an instance dying mid-shot loses nothing.
 *
 * Everything here is synchronous and side-effect free apart from mutating
 * the record it is handed (materialize returns a fresh copy first).
 */
import {
  advanceUntilRest,
  cueBallIdFor,
  GAME_PRESETS,
  placeBall,
  settleBallIntoTray,
  spotBall,
  strikeBall,
  type BilliardsVariant,
} from '@shared/billiards/game-state';
import { DEFAULT_PARAMS, SIM_DT, type PhysicsParams } from '@shared/billiards/physics';
import {
  STRIKE_WINDUP_MS,
  type BilliardsMatch,
  type BilliardsRoomSnapshot,
  type BilliardsRoomSummary,
  type GameCommand,
  type LabCommand,
  type RoomKind,
  type RoomPhase,
} from '@shared/billiards/room';
import {
  foldShotEvents,
  initialMatchRules,
  judgeShot,
  otherSeat,
  startShotLog,
  type ShotLog,
} from '@shared/billiards/rules';
import { createTableState, type TableState } from '@shared/billiards/table-state';

import { ForbiddenError } from '../../lib/errors';

/** One room, exactly as the shared store keeps it (JSON-serializable). */
export interface BilliardsRoomRecord {
  id: string;
  kind: RoomKind;
  /** Bumped by every write; the store's compare-and-set checks it. */
  version: number;
  /** Wall clock (ms) at creation. */
  createdAt: number;
  /** A lab's owner (member userId); null = anyone (labs made with AUTH_DRIVER=none, and games). */
  ownerId: string | null;
  /** A game's settings are fixed at creation; a lab's change by command. */
  settings: { variant: BilliardsVariant; params: PhysicsParams; simSpeed: number };
  /** The table at `timeline.anchorAtMs` — the anchor every later state is computed from. */
  table: TableState;
  timeline: {
    phase: RoomPhase;
    /** Wall clock (ms) the table was anchored at. */
    anchorAtMs: number;
    /** Sim time (s) already owed to the anchor but less than one step. */
    anchorAccumulatorS: number;
  };
  /** Bumped whenever the game is replaced (reset / variant switch). */
  generation: number;
  /** Game rooms only. */
  match: BilliardsMatch | null;
  /**
   * The shot in flight, as far as the rules care (game rooms): collisions
   * are folded in as the room is materialized, and it is judged when the
   * shot comes to rest. Server-only; never in a snapshot.
   */
  shot: ShotLog | null;
}

/** One UI "step" while paused: 1/60 s of simulation. */
const PAUSE_STEP_STEPS = Math.round(1 / 60 / SIM_DT);
/** The longest shot the server simulates (sim seconds); every real shot rests long before. */
const MAX_SHOT_STEPS = Math.round(120 / SIM_DT);
/**
 * Whole steps in `seconds` of sim time. The epsilon keeps an exact multiple
 * (0.3 s = 180 steps) from flooring one short through float error, so the
 * step count does not depend on how the time was split up.
 */
const wholeSteps = (seconds: number) => Math.floor(seconds / SIM_DT + 1e-6);

export function createRoomRecord(input: {
  id: string;
  kind: RoomKind;
  variant: BilliardsVariant;
  ownerId: string | null;
  nowMs: number;
}): BilliardsRoomRecord {
  return {
    id: input.id,
    kind: input.kind,
    version: 1,
    createdAt: input.nowMs,
    ownerId: input.ownerId,
    settings: { variant: input.variant, params: DEFAULT_PARAMS, simSpeed: 1 },
    table: createTableState(input.variant),
    timeline: { phase: 'idle', anchorAtMs: input.nowMs, anchorAccumulatorS: 0 },
    generation: 0,
    match: input.kind === 'game' ? newMatch([], 1) : null,
    shot: null,
  };
}

function newMatch(players: BilliardsMatch['players'], startingSeat: 1 | 2): BilliardsMatch {
  return {
    players,
    activeSeat: startingSeat,
    ballInHand: false,
    ...initialMatchRules(startingSeat),
  };
}

/** Records stored before the rules existed get a fresh scoring state. */
function upgrade(record: BilliardsRoomRecord): void {
  if (record.match && record.match.scores === undefined) {
    const { players, activeSeat, ballInHand } = record.match;
    record.match = { ...newMatch(players, activeSeat), ballInHand };
  }
  record.shot ??= null;
}

function tableOf(record: BilliardsRoomRecord) {
  return GAME_PRESETS[record.settings.variant].table;
}

/** The ball the active seat strikes (a lab: seat 1's). */
function cueBallOf(record: BilliardsRoomRecord) {
  const cueBallId = cueBallIdFor(record.settings.variant, record.match?.activeSeat ?? null);
  return record.table.game.balls.find((b) => b.id === cueBallId);
}

/**
 * The shot just came to rest: go idle and, in a game, judge it — the rules
 * decide the score, who shoots next, ball in hand and whether it is over.
 */
function endShot(record: BilliardsRoomRecord, nowMs: number): void {
  record.timeline = { phase: 'idle', anchorAtMs: nowMs, anchorAccumulatorS: 0 };
  const { match, shot } = record;
  record.shot = null;
  if (!match || !shot) return;
  const { variant, params } = record.settings;
  const game = record.table.game;
  const judgement = judgeShot(variant, match, shot, {
    pottedAfter: new Set(game.balls.filter((b) => b.potted).map((b) => b.id)),
    opponentBallId: cueBallIdFor(variant, otherSeat(shot.seat)),
  });
  if (judgement.spotEight) spotBall(game, params, '8');
  Object.assign(match, judgement.rules);
  match.activeSeat = judgement.keepTurn ? shot.seat : otherSeat(shot.seat);
  match.ballInHand = judgement.ballInHand;
}

/**
 * The room as it is at `nowMs`: a fresh copy, re-anchored at `nowMs` (so a
 * command can be applied to it and the result stored as the new anchor).
 * Only a `running` room moves; idle and paused rooms come back unchanged.
 */
export function materialize(record: BilliardsRoomRecord, nowMs: number): BilliardsRoomRecord {
  const next = structuredClone(record);
  upgrade(next);
  const { timeline } = next;
  if (timeline.phase !== 'running') return next;
  // A game's strike: the cue is still on its stroke, nothing moves yet.
  if (nowMs < timeline.anchorAtMs) return next;

  const elapsedS = Math.max(0, nowMs - timeline.anchorAtMs) / 1000;
  const owedS = timeline.anchorAccumulatorS + elapsedS * next.settings.simSpeed;
  const owedSteps = wholeSteps(owedS);
  const steps = Math.min(owedSteps, MAX_SHOT_STEPS);
  const result =
    steps > 0
      ? advanceUntilRest(next.table.game, tableOf(next), next.settings.params, steps)
      : { rested: false, logged: [] };
  if (next.shot)
    foldShotEvents(
      next.shot,
      result.logged.map((entry) => entry.event),
    );

  if (result.rested) {
    endShot(next, nowMs);
  } else {
    timeline.anchorAtMs = nowMs;
    timeline.anchorAccumulatorS = steps === owedSteps ? Math.max(0, owedS - steps * SIM_DT) : 0;
  }
  return next;
}

/**
 * Wall clock (ms) at which a running room comes to rest, assuming nothing
 * else happens; null when it is not running. Simulates a copy to rest.
 */
export function restAtMs(record: BilliardsRoomRecord): number | null {
  if (record.timeline.phase !== 'running') return null;
  const game = structuredClone(record.table.game);
  const { steps } = advanceUntilRest(game, tableOf(record), record.settings.params, MAX_SHOT_STEPS);
  const owedS = steps * SIM_DT - record.timeline.anchorAccumulatorS;
  return record.timeline.anchorAtMs + (Math.max(0, owedS) / record.settings.simSpeed) * 1000;
}

function strikeCue(
  record: BilliardsRoomRecord,
  shot: Extract<LabCommand, { type: 'strike' }>['shot'],
  nowMs: number,
): void {
  if (record.timeline.phase !== 'idle') return;
  const cue = cueBallOf(record);
  if (!cue || cue.potted) return; // must be placed back onto the table first
  strikeBall(record.table.game, cue.id, shot);
  // Games give every screen the cue's stroke before the balls move.
  const windupMs = record.kind === 'game' ? STRIKE_WINDUP_MS : 0;
  record.timeline = { phase: 'running', anchorAtMs: nowMs + windupMs, anchorAccumulatorS: 0 };
  if (record.match) record.shot = startShotLog(record.match.activeSeat, cue.id);
}

function replaceGame(record: BilliardsRoomRecord, variant: BilliardsVariant, nowMs: number): void {
  record.settings.variant = variant;
  record.table = createTableState(variant);
  record.timeline = { phase: 'idle', anchorAtMs: nowMs, anchorAccumulatorS: 0 };
  record.generation += 1;
}

/**
 * Applies a lab command to a record already materialized at `nowMs`
 * (mutates it). Commands illegal in the current phase are no-ops.
 */
export function applyLabCommand(
  record: BilliardsRoomRecord,
  command: LabCommand,
  nowMs: number,
): void {
  const { timeline } = record;
  switch (command.type) {
    case 'strike':
      strikeCue(record, command.shot, nowMs);
      break;
    case 'reset':
      replaceGame(record, record.settings.variant, nowMs);
      break;
    case 'variant':
      replaceGame(record, command.variant, nowMs);
      break;
    case 'params':
      record.settings.params = command.params;
      break;
    case 'simSpeed':
      record.settings.simSpeed = command.simSpeed;
      break;
    case 'togglePause':
      if (timeline.phase === 'running') timeline.phase = 'paused';
      else if (timeline.phase === 'paused') {
        timeline.phase = 'running';
        timeline.anchorAtMs = nowMs;
      }
      break;
    case 'stepOnce':
      if (timeline.phase === 'paused') {
        const { rested } = advanceUntilRest(
          record.table.game,
          tableOf(record),
          record.settings.params,
          PAUSE_STEP_STEPS,
        ); // labs keep no shot log: no rules there
        if (rested) endShot(record, nowMs);
      }
      break;
    case 'placeBall':
      if (timeline.phase === 'idle') {
        placeBall(
          record.table.game,
          tableOf(record),
          record.settings.params,
          command.ballId,
          command.x,
          command.y,
        );
      }
      break;
    case 'settleIntoTray':
      settleBallIntoTray(record.table.game, tableOf(record), command.ballId);
      break;
  }
}

/**
 * Applies a game command to a record already materialized at `nowMs`
 * (mutates it). A strike out of turn — or before both seats are taken —
 * throws ForbiddenError (403), as does a rematch by someone not seated;
 * other illegal commands (anything but a rematch once the game is over)
 * are no-ops.
 */
export function applyGameCommand(
  record: BilliardsRoomRecord,
  command: GameCommand,
  nowMs: number,
): void {
  const match = record.match;
  if (!match) throw new Error(`room ${record.id} is not a game`);
  const assertTurn = (playerId: string) => {
    const player = match.players.find((p) => p.playerId === playerId);
    if (match.players.length < 2 || player?.seat !== match.activeSeat) {
      throw new ForbiddenError('not this player’s turn');
    }
  };
  const over = match.winner !== null;
  switch (command.type) {
    case 'strike':
      if (over) break;
      assertTurn(command.playerId);
      strikeCue(record, command.shot, nowMs);
      if (record.timeline.phase === 'running') match.ballInHand = false;
      break;
    case 'placeCueBall': {
      if (over) break;
      assertTurn(command.playerId);
      const cue = cueBallOf(record);
      if (match.ballInHand && record.timeline.phase === 'idle' && cue) {
        placeBall(
          record.table.game,
          tableOf(record),
          record.settings.params,
          cue.id,
          command.x,
          command.y,
        );
      }
      break;
    }
    case 'join': {
      const seated = match.players.some((p) => p.playerId === command.playerId);
      const taken = match.players.some((p) => p.seat === command.seat);
      if (!seated && !taken) {
        match.players.push({ playerId: command.playerId, seat: command.seat });
        match.players.sort((a, b) => a.seat - b.seat);
      }
      break;
    }
    case 'leave':
      match.players = match.players.filter((p) => p.playerId !== command.playerId);
      break;
    case 'rematch': {
      if (!match.players.some((p) => p.playerId === command.playerId)) {
        throw new ForbiddenError('only a seated player can start the next game');
      }
      if (!over || record.timeline.phase !== 'idle') break;
      record.table = createTableState(record.settings.variant);
      record.generation += 1;
      record.shot = null;
      record.match = newMatch(match.players, otherSeat(match.startingSeat));
      break;
    }
    case 'settleIntoTray':
      settleBallIntoTray(record.table.game, tableOf(record), command.ballId);
      break;
  }
}

/** What clients see: the room at the instant `record` was materialized. */
/** The record as clients see it, taken at `nowMs` (for {@link BilliardsRoomSnapshot.windupMs}). */
export function toSnapshot(record: BilliardsRoomRecord, nowMs: number): BilliardsRoomSnapshot {
  const { timeline } = record;
  return structuredClone({
    room: { id: record.id, kind: record.kind },
    variant: record.settings.variant,
    phase: record.timeline.phase,
    generation: record.generation,
    simSpeed: record.settings.simSpeed,
    params: record.settings.params,
    table: record.table,
    match: record.match,
    windupMs: timeline.phase === 'running' ? Math.max(0, timeline.anchorAtMs - nowMs) : 0,
  });
}

export function toSummary(record: BilliardsRoomRecord): BilliardsRoomSummary {
  return {
    id: record.id,
    kind: record.kind,
    variant: record.settings.variant,
    takenSeats: record.match?.players.map((p) => p.seat) ?? [],
    createdAt: new Date(record.createdAt).toISOString(),
  };
}
