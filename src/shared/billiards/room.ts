/**
 * Billiards room wire protocol — the shared contract between the
 * server-authoritative room service and its clients.
 *
 * Every game of billiards runs in a ROOM, and a server holds many of them.
 * Rooms come in two kinds:
 *
 *   - `lab`  — a personal practice room. Its settings (variant, physics
 *              coefficients, playback speed) can be changed at any time, and
 *              only the member who created it may see or touch it.
 *   - `game` — a 2-player match. Settings are fixed when it is created;
 *              players pick a free seat and take turns.
 *
 * Room records live in a store shared by every server instance (redis in
 * production), so players connected to different instances share a room.
 * Clients send commands (validated here, at the boundary; which commands a
 * room accepts depends on its kind) and receive {@link BilliardsRoomSnapshot}s
 * back — over REST and over the `/ws` live feed. Everything in a snapshot is
 * plain JSON data.
 *
 * HTTP (src/server/routes/billiards.ts):
 *   GET  /api/billiards/rooms      → BilliardsLobby
 *   POST /api/billiards/rooms      CreateRoomInput → 201 BilliardsRoomSnapshot
 *                                  (lab: members only → 401 for a guest)
 *   GET  /api/billiards/rooms/:id  → BilliardsRoomSnapshot | 404 | 403 (someone else's lab)
 *   POST /api/billiards/rooms/:id  LabCommand | GameCommand (by the room's kind)
 *                                  → BilliardsRoomSnapshot | 400 | 403 | 404
 * WebSocket: on `/ws`, send a {@link WsSubscription} for one room; frames
 * arrive as {@link BilliardsLiveMessage}.
 */
import { s, toValidator, type Infer } from '../validation';
import type { BilliardsVariant } from './game-state';
import type { PhysicsParams } from './physics';
import type { MatchRules } from './rules';
import type { TableState } from './table-state';

export type RoomKind = 'lab' | 'game';

export type RoomPhase = 'idle' | 'running' | 'paused';

export type PlayerSeat = 1 | 2;

/** One seated player of a game room, named by their tab's `playerId`. */
export interface BilliardsPlayer {
  playerId: string;
  seat: PlayerSeat;
}

/** The turn and scoring state of a game room (the rules: ./rules). */
export interface BilliardsMatch extends MatchRules {
  /** Seated players (0–2). Striking needs both seats taken. */
  players: BilliardsPlayer[];
  /**
   * Whose turn it is. When a shot comes to rest the rules decide whether
   * the shooter plays again or the turn passes.
   */
  activeSeat: PlayerSeat;
  /**
   * Ball in hand: the last shot was a foul (pool), so the active seat's
   * player may place the cue ball anywhere on the table (`placeCueBall`)
   * until they strike.
   */
  ballInHand: boolean;
}

/** The full authoritative room state, as shipped to clients. */
/**
 * In a game, a strike sets the balls moving this long after it is accepted,
 * so every screen can play the cue's stroke first (labs strike at once).
 */
export const STRIKE_WINDUP_MS = 700;

export interface BilliardsRoomSnapshot {
  room: { id: string; kind: RoomKind };
  variant: BilliardsVariant;
  phase: RoomPhase;
  /** Bumped whenever the game is replaced (reset / variant switch), so clients drop per-game local state. */
  generation: number;
  /** Playback speed multiplier (always 1 in a game room). */
  simSpeed: number;
  params: PhysicsParams;
  /** What is on the table, at the moment this snapshot was taken. */
  table: TableState;
  /** Game rooms only; null in a lab. */
  match: BilliardsMatch | null;
  /**
   * While running: how long until the balls start moving (the cue's stroke,
   * {@link STRIKE_WINDUP_MS}), counted from when this snapshot was taken.
   * 0 once they move, and whenever the room is not running.
   */
  windupMs: number;
}

/** One room as the lobby lists it. */
export interface BilliardsRoomSummary {
  id: string;
  kind: RoomKind;
  variant: BilliardsVariant;
  /** Seats already taken (game rooms; empty for a lab). */
  takenSeats: PlayerSeat[];
  /** UTC ISO timestamp. */
  createdAt: string;
}

export interface BilliardsLobby {
  /** Every live game room, newest first. */
  games: BilliardsRoomSummary[];
  /** The caller's own labs (members only; empty otherwise), newest first. */
  labs: BilliardsRoomSummary[];
}

const finite = (min: number, max: number) => s.number().check(s.gte(min), s.lte(max));

const VARIANT = s.enum(['carom', 'pool']);

const BALL_ID = s.string().check(s.minLength(1), s.maxLength(16));

/** Server-generated room id: 10 lowercase hex characters. */
const ROOM_ID = s.string().check(s.regex(/^[0-9a-f]{10}$/));
export const roomIdValidator = toValidator(ROOM_ID);

/** Client-generated identity (per browser tab); long enough to not collide by accident. Not proof of identity. */
const PLAYER_ID = s.string().check(s.minLength(8), s.maxLength(64));

const SEAT = s.union([s.literal(1), s.literal(2)]);

/** Strike variables as accepted from the network — every field bounded. */
const strikeShotSchema = s.strictObject({
  speed: finite(0, 10),
  directionRad: finite(-2 * Math.PI, 2 * Math.PI),
  lateralSpeed: s.optional(finite(-5, 5)),
  topspin: finite(-500, 500),
  sidespin: finite(-500, 500),
  rollspin: s.optional(finite(-500, 500)),
});

/** Full physics-coefficient set (matches PhysicsParams), bounded per field. */
const paramsSchema = s.strictObject({
  ballRadius: finite(0.01, 0.1),
  ballMass: finite(0.05, 1),
  gravity: finite(1, 30),
  slidingFriction: finite(0, 1),
  rollingFriction: finite(0, 0.2),
  spinFriction: finite(0, 0.5),
  cushionRestitution: finite(0.1, 1),
  cushionFriction: finite(0, 1),
  ballRestitution: finite(0.1, 1),
  ballFriction: finite(0, 1),
  stopSpeed: finite(0.001, 0.1),
  stopSpin: finite(0.01, 2),
  pocketCaptureSpeed: finite(0, 5),
});

/** `POST /api/billiards/rooms` body. A game's settings are fixed from here on. */
export const createRoomValidator = toValidator(
  s.discriminatedUnion('kind', [
    s.strictObject({ kind: s.literal('game'), variant: VARIANT }),
    s.strictObject({ kind: s.literal('lab'), variant: s.optional(VARIANT) }),
  ]),
);
export type CreateRoomInput = Infer<typeof createRoomValidator>;

/** Move a potted ball into the holding tray (client pot animation finished). Both kinds. */
const settleIntoTraySchema = s.strictObject({
  type: s.literal('settleIntoTray'),
  ballId: BALL_ID,
});

/**
 * Everything the owner of a lab may do. The room's settings stay changeable
 * for its whole life. Commands illegal in the current phase (strike while
 * running, …) are no-ops that still return the authoritative state.
 */
export const labCommandValidator = toValidator(
  s.discriminatedUnion('type', [
    /** Strike the active preset's cue ball (idle only; refused while it is potted). */
    s.strictObject({ type: s.literal('strike'), shot: strikeShotSchema }),
    /** Re-rack the current variant; bumps `generation`. */
    s.strictObject({ type: s.literal('reset') }),
    /** Switch carom ↔ pool (re-racks); bumps `generation`. */
    s.strictObject({ type: s.literal('variant'), variant: VARIANT }),
    /** Replace the physics coefficients (applies live, even mid-shot). */
    s.strictObject({ type: s.literal('params'), params: paramsSchema }),
    /** Playback speed multiplier. */
    s.strictObject({ type: s.literal('simSpeed'), simSpeed: finite(0.1, 3) }),
    /** running → paused, paused → running. */
    s.strictObject({ type: s.literal('togglePause') }),
    /** Advance exactly 1/60 s while paused. */
    s.strictObject({ type: s.literal('stepOnce') }),
    /** Freely reposition a resting ball (idle only). */
    s.strictObject({
      type: s.literal('placeBall'),
      ballId: BALL_ID,
      x: finite(-5, 5),
      y: finite(-5, 5),
    }),
    settleIntoTraySchema,
  ]),
);
export type LabCommand = Infer<typeof labCommandValidator>;

/**
 * Everything anyone in a game room may do. There is no reset, no settings
 * change, no pause and no free placement (only the cue ball, with ball in
 * hand): the game plays out as created, until someone wins — then a seated
 * player may start the next one (`rematch`).
 */
export const gameCommandValidator = toValidator(
  s.discriminatedUnion('type', [
    /**
     * Strike the active seat's cue ball. Only with both seats taken, and
     * only by the active seat's player — anyone else gets 403 FORBIDDEN.
     * A no-op once the game is over.
     */
    s.strictObject({ type: s.literal('strike'), shot: strikeShotSchema, playerId: PLAYER_ID }),
    /** Sit in a free seat. A taken seat, or a caller already seated, is a no-op. */
    s.strictObject({ type: s.literal('join'), playerId: PLAYER_ID, seat: SEAT }),
    /** Give up the caller's seat. */
    s.strictObject({ type: s.literal('leave'), playerId: PLAYER_ID }),
    /**
     * Ball in hand: put the cue ball anywhere on the table (idle, while
     * `ballInHand`; may be repeated until the strike). Only the active
     * seat's player — anyone else gets 403 FORBIDDEN.
     */
    s.strictObject({
      type: s.literal('placeCueBall'),
      playerId: PLAYER_ID,
      x: finite(-5, 5),
      y: finite(-5, 5),
    }),
    /**
     * Once the game is over: re-rack and play again, same seats, the other
     * seat starting. Only a seated player — anyone else gets 403 FORBIDDEN.
     */
    s.strictObject({ type: s.literal('rematch'), playerId: PLAYER_ID }),
    settleIntoTraySchema,
  ]),
);
export type GameCommand = Infer<typeof gameCommandValidator>;

export type BilliardsCommand = LabCommand | GameCommand;

/**
 * Inbound `/ws` control message: a socket asks to join/leave one room's
 * feed. Sockets get todo events by default but billiards snapshots only on
 * request, and only for the room they asked for. A socket follows at most
 * one room: subscribing to another replaces the previous one.
 */
export const wsSubscriptionValidator = toValidator(
  s.strictObject({
    type: s.enum(['subscribe', 'unsubscribe']),
    channel: s.literal('billiards'),
    roomId: ROOM_ID,
  }),
);
export type WsSubscription = Infer<typeof wsSubscriptionValidator>;

/** The shot as it is being lined up (the shot deck's settings), shared live. */
const AIM = s.strictObject({
  /** Degrees; 0 = +x, counter-clockwise seen from above. */
  directionDeg: finite(-720, 720),
  /** m/s. */
  speed: finite(0, 10),
  /** rad/s, as in the strike. */
  topspin: finite(-500, 500),
  sidespin: finite(-500, 500),
});
export interface BilliardsAim {
  directionDeg: number;
  speed: number;
  topspin: number;
  sidespin: number;
}

/**
 * Inbound `/ws` message: the shooter's aim while lining up a game shot, so
 * the other screens can follow it. Relayed to the room's followers as a
 * {@link BilliardsAimMessage}, never stored. The socket must follow the room;
 * `playerId` is not checked here — receivers only use the aim of the player
 * whose turn it is (it names a seat, it does not prove who sent it).
 */
export const wsAimValidator = toValidator(
  s.strictObject({
    type: s.literal('aim'),
    channel: s.literal('billiards'),
    roomId: ROOM_ID,
    playerId: PLAYER_ID,
    aim: AIM,
  }),
);
export type WsAim = Infer<typeof wsAimValidator>;

/** Outbound `/ws` frame carrying one authoritative room snapshot. */
export interface BilliardsSnapshotMessage {
  channel: 'billiards';
  roomId: string;
  snapshot: BilliardsRoomSnapshot;
}

/** Outbound `/ws` frame: a player's aim, relayed as it changes (see {@link wsAimValidator}). */
export interface BilliardsAimMessage {
  channel: 'billiards';
  roomId: string;
  aim: BilliardsAim & { playerId: string };
}

export type BilliardsLiveMessage = BilliardsSnapshotMessage | BilliardsAimMessage;
