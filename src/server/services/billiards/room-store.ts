/**
 * Where billiards rooms live — shared by every server instance.
 *
 * A room is one JSON record ({@link BilliardsRoomRecord}); writes are
 * compare-and-set on its `version`, so two instances applying commands to
 * the same room at once never lose one (the loser reloads and retries).
 * Rooms are not kept forever: every record expires `ROOM_TTL_MS` after its
 * last write or touch, and instances touch the rooms their sockets are
 * watching, so a room disappears once nobody has been in it for that long.
 * Like presence, the driver follows PUBSUB_DRIVER (chosen in the container):
 *
 *   - `memory` — this process only (one instance, local dev, tests).
 *   - `redis`  — one key per room plus lobby indexes, shared by all instances.
 */
import type { BilliardsRoomRecord } from './room-timeline';

/** An empty room disappears this long after it was last written or watched. */
export const ROOM_TTL_MS = 30 * 60_000;

export interface BilliardsRoomStore {
  /** Stores a new room; false when the id is already taken. */
  create(record: BilliardsRoomRecord): Promise<boolean>;
  /** The room, or null when it never existed or has expired. */
  get(id: string): Promise<BilliardsRoomRecord | null>;
  /**
   * Replaces the room only if its stored version is still `expectedVersion`
   * (and refreshes its expiry); false when someone else wrote first or the
   * room is gone.
   */
  replace(record: BilliardsRoomRecord, expectedVersion: number): Promise<boolean>;
  /** Keeps these rooms from expiring (ids that are gone are ignored). */
  touch(ids: readonly string[]): Promise<void>;
  /** Live game rooms, newest first. */
  listGames(limit: number): Promise<BilliardsRoomRecord[]>;
  /** Live labs of one owner ({@link ownerKeyOf}), newest first. */
  listLabs(ownerKey: string): Promise<BilliardsRoomRecord[]>;
  close(): Promise<void>;
}

/** The lab index key of an owner: members by id; ownerless labs (AUTH_DRIVER=none) share one. */
export function ownerKeyOf(ownerId: string | null): string {
  return ownerId === null ? 'anyone' : `member:${ownerId}`;
}

/** Newest first, ties broken by id so listings are stable. */
export function newestFirst(a: BilliardsRoomRecord, b: BilliardsRoomRecord): number {
  return b.createdAt - a.createdAt || a.id.localeCompare(b.id);
}
