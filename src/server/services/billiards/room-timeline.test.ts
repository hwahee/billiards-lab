import { describe, expect, test } from 'bun:test';

import {
  advanceGameState,
  advanceUntilRest,
  createInitialGameState,
  strikeBall,
  type BilliardsGameState,
} from '@shared/billiards/game-state';
import { CAROM_TABLE, DEFAULT_PARAMS, SIM_DT } from '@shared/billiards/physics';
import type { LabCommand } from '@shared/billiards/room';

import { ForbiddenError } from '../../lib/errors';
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

const T0 = 1_000_000;
const SHOT = { speed: 1.5, directionRad: 0.3, topspin: 30, sidespin: -20 };

function lab(): BilliardsRoomRecord {
  return createRoomRecord({
    id: 'aaaaaaaaaa',
    kind: 'lab',
    variant: 'carom',
    ownerId: 'alice',
    nowMs: T0,
  });
}

function game(): BilliardsRoomRecord {
  return createRoomRecord({
    id: 'bbbbbbbbbb',
    kind: 'game',
    variant: 'carom',
    ownerId: null,
    nowMs: T0,
  });
}

/** Applies a lab command the way the service does: materialize to `nowMs`, then apply. */
function labAt(record: BilliardsRoomRecord, command: LabCommand, nowMs: number) {
  const next = materialize(record, nowMs);
  applyLabCommand(next, command, nowMs);
  return next;
}

/** The reference: the same shot run one plain step at a time. */
function struckReference(): BilliardsGameState {
  const state = createInitialGameState();
  strikeBall(state, 'white', SHOT);
  return state;
}

const stepsIn = (ms: number, speed = 1) => Math.floor(((ms / 1000) * speed) / SIM_DT + 1e-6);

describe('materialize', () => {
  test('idle rooms do not move, and the input record is never mutated', () => {
    const record = lab();
    const before = structuredClone(record);
    expect(materialize(record, T0 + 5000)).toEqual(record);
    labAt(record, { type: 'strike', shot: SHOT }, T0);
    expect(record).toEqual(before);
  });

  test('a running room at any instant equals the step-by-step run, bit for bit', () => {
    const struck = labAt(lab(), { type: 'strike', shot: SHOT }, T0);
    expect(struck.timeline.phase).toBe('running');
    for (const ms of [1, 16, 137, 999]) {
      const reference = struckReference();
      advanceGameState(reference, CAROM_TABLE, DEFAULT_PARAMS, stepsIn(ms));
      expect(materialize(struck, T0 + ms).table.game).toEqual(reference);
    }
  });

  test('re-anchoring along the way lands on the same trajectory', () => {
    const struck = labAt(lab(), { type: 'strike', shot: SHOT }, T0);
    let chained = struck;
    for (const ms of [40, 95, 260, 300]) chained = materialize(chained, T0 + ms);
    const direct = materialize(struck, T0 + 300);
    expect(chained.table.game.simTime).toBeCloseTo(direct.table.game.simTime, 9);
    expect(chained.table.game.balls).toEqual(direct.table.game.balls);
  });

  test('playback speed scales the sim clock', () => {
    const struck = labAt(
      labAt(lab(), { type: 'simSpeed', simSpeed: 2 }, T0),
      { type: 'strike', shot: SHOT },
      T0,
    );
    const reference = struckReference();
    advanceGameState(reference, CAROM_TABLE, DEFAULT_PARAMS, stepsIn(100, 2));
    expect(materialize(struck, T0 + 100).table.game).toEqual(reference);
  });

  test('stops on the first step at rest and goes idle at restAtMs', () => {
    const struck = labAt(lab(), { type: 'strike', shot: SHOT }, T0);
    const reference = struckReference();
    const { steps } = advanceUntilRest(reference, CAROM_TABLE, DEFAULT_PARAMS, 1_000_000);

    const restAt = restAtMs(struck)!;
    expect(restAt).toBeCloseTo(T0 + steps * SIM_DT * 1000, 3);
    expect(materialize(struck, restAt - 5).timeline.phase).toBe('running');
    const rested = materialize(struck, restAt + 1);
    expect(rested.timeline.phase).toBe('idle');
    expect(rested.table.game).toEqual(reference);
    // Long after the end, nothing more happens.
    expect(materialize(struck, T0 + 600_000).table.game).toEqual(reference);
  });

  test('restAtMs is null unless running', () => {
    expect(restAtMs(lab())).toBeNull();
  });
});

describe('lab commands', () => {
  test('pause freezes the clock and resume continues where it stopped', () => {
    let record = labAt(lab(), { type: 'strike', shot: SHOT }, T0);
    record = labAt(record, { type: 'togglePause' }, T0 + 100);
    expect(record.timeline.phase).toBe('paused');
    const pausedTime = record.table.game.simTime;
    expect(materialize(record, T0 + 9000).table.game.simTime).toBe(pausedTime);

    record = labAt(record, { type: 'togglePause' }, T0 + 9000);
    expect(record.timeline.phase).toBe('running');
    const resumed = materialize(record, T0 + 9100);

    const straight = materialize(labAt(lab(), { type: 'strike', shot: SHOT }, T0), T0 + 200);
    expect(resumed.table.game.simTime).toBeCloseTo(straight.table.game.simTime, 9);
    expect(resumed.table.game.balls).toEqual(straight.table.game.balls);
  });

  test('stepOnce advances 1/60 s while paused, and only then', () => {
    let record = labAt(lab(), { type: 'strike', shot: SHOT }, T0);
    expect(labAt(record, { type: 'stepOnce' }, T0).table.game.simTime).toBe(0);
    record = labAt(record, { type: 'togglePause' }, T0);
    record = labAt(record, { type: 'stepOnce' }, T0 + 50);
    expect(record.table.game.simTime).toBeCloseTo(1 / 60, 9);
    expect(record.timeline.phase).toBe('paused');
  });

  test('stepping a paused shot to rest ends it', () => {
    let record = labAt(lab(), { type: 'strike', shot: { ...SHOT, speed: 0.02 } }, T0);
    record = labAt(record, { type: 'togglePause' }, T0);
    for (let i = 0; i < 2000 && record.timeline.phase === 'paused'; i += 1) {
      record = labAt(record, { type: 'stepOnce' }, T0);
    }
    expect(record.timeline.phase).toBe('idle');
  });

  test('a mid-shot params change applies from that instant on', () => {
    const slippery = { ...DEFAULT_PARAMS, slidingFriction: 0.05 };
    let record = labAt(lab(), { type: 'strike', shot: SHOT }, T0);
    record = labAt(record, { type: 'params', params: slippery }, T0 + 100);
    const after = materialize(record, T0 + 300);

    const reference = struckReference();
    advanceGameState(reference, CAROM_TABLE, DEFAULT_PARAMS, stepsIn(100));
    advanceGameState(reference, CAROM_TABLE, slippery, stepsIn(300) - stepsIn(100));
    expect(after.table.game.simTime).toBeCloseTo(reference.simTime, 9);
    expect(after.table.game.balls).toEqual(reference.balls);
  });

  test('a second strike while running is a no-op', () => {
    const record = labAt(lab(), { type: 'strike', shot: SHOT }, T0);
    const again = labAt(record, { type: 'strike', shot: { ...SHOT, speed: 8 } }, T0);
    expect(again).toEqual(materialize(record, T0));
  });

  test('variant switch re-racks on the other table and bumps the generation', () => {
    const record = labAt(lab(), { type: 'variant', variant: 'pool' }, T0);
    expect(record.settings.variant).toBe('pool');
    expect(record.table.table).toBe('pocket');
    expect(record.table.game.balls).toHaveLength(16);
    expect(record.generation).toBe(1);
    expect(labAt(record, { type: 'reset' }, T0).generation).toBe(2);
  });

  test('placeBall works only while idle', () => {
    const moved = labAt(lab(), { type: 'placeBall', ballId: 'yellow', x: 0.1, y: 0.1 }, T0);
    expect(moved.table.game.balls.find((b) => b.id === 'yellow')!.position).toEqual({
      x: 0.1,
      y: 0.1,
    });
    const running = labAt(lab(), { type: 'strike', shot: SHOT }, T0);
    const refused = labAt(running, { type: 'placeBall', ballId: 'yellow', x: 0.1, y: 0.1 }, T0);
    expect(refused.table.game.balls.find((b) => b.id === 'yellow')!.position).not.toEqual({
      x: 0.1,
      y: 0.1,
    });
  });
});

describe('game commands', () => {
  const at = (
    record: BilliardsRoomRecord,
    command: Parameters<typeof applyGameCommand>[1],
    nowMs = T0,
  ) => {
    const next = materialize(record, nowMs);
    applyGameCommand(next, command, nowMs);
    return next;
  };
  const seated = () =>
    at(at(game(), { type: 'join', playerId: 'player-one', seat: 1 }), {
      type: 'join',
      playerId: 'player-two',
      seat: 2,
    });

  test('players pick free seats; a taken seat or a second seat is refused', () => {
    let record = at(game(), { type: 'join', playerId: 'player-two', seat: 2 });
    record = at(record, { type: 'join', playerId: 'player-xxx', seat: 2 });
    record = at(record, { type: 'join', playerId: 'player-two', seat: 1 });
    expect(record.match!.players).toEqual([{ playerId: 'player-two', seat: 2 }]);
    record = at(record, { type: 'leave', playerId: 'player-two' });
    expect(record.match!.players).toEqual([]);
  });

  test('striking needs both seats and the active seat', () => {
    const alone = at(game(), { type: 'join', playerId: 'player-one', seat: 1 });
    expect(() => at(alone, { type: 'strike', playerId: 'player-one', shot: SHOT })).toThrow(
      ForbiddenError,
    );
    expect(() => at(seated(), { type: 'strike', playerId: 'player-two', shot: SHOT })).toThrow(
      ForbiddenError,
    );
    expect(() => at(seated(), { type: 'strike', playerId: 'stranger1', shot: SHOT })).toThrow(
      ForbiddenError,
    );
    expect(
      at(seated(), { type: 'strike', playerId: 'player-one', shot: SHOT }).timeline.phase,
    ).toBe('running');
  });

  test('the turn passes when the shot comes to rest', () => {
    const struck = at(seated(), { type: 'strike', playerId: 'player-one', shot: SHOT });
    expect(materialize(struck, T0 + 100).match!.activeSeat).toBe(1);
    const rested = materialize(struck, restAtMs(struck)! + 1);
    expect(rested.timeline.phase).toBe('idle');
    expect(rested.match!.activeSeat).toBe(2);
    expect(() => at(rested, { type: 'strike', playerId: 'player-one', shot: SHOT })).toThrow(
      ForbiddenError,
    );
  });

  test('a potted cue ball gives the next player ball in hand, until they strike', () => {
    const pool = () =>
      createRoomRecord({
        id: 'cccccccccc',
        kind: 'game',
        variant: 'pool',
        ownerId: null,
        nowMs: T0,
      });
    let record = at(at(pool(), { type: 'join', playerId: 'player-one', seat: 1 }), {
      type: 'join',
      playerId: 'player-two',
      seat: 2,
    });
    // Nothing to place while the cue ball is on the table.
    const unmoved = at(record, { type: 'placeCueBall', playerId: 'player-one', x: 0.3, y: 0.3 });
    expect(unmoved.table.game).toEqual(record.table.game);

    // Seat 1 sinks the cue ball straight into the bottom-left corner pocket.
    const cue = record.table.game.balls.find((b) => b.id === 'cue')!;
    cue.position = { x: -1.1, y: -0.48 };
    record = at(record, {
      type: 'strike',
      playerId: 'player-one',
      shot: { speed: 1.2, directionRad: Math.atan2(-0.155, -0.17), topspin: 0, sidespin: 0 },
    });
    record = materialize(record, restAtMs(record)! + 1);
    expect(record.table.game.balls.find((b) => b.id === 'cue')!.potted).toBe(true);
    expect(record.match).toMatchObject({ activeSeat: 2, ballInHand: true });

    // Only the player whose turn it now is may place it — as often as they like.
    expect(() =>
      at(record, { type: 'placeCueBall', playerId: 'player-one', x: -0.7, y: 0 }),
    ).toThrow(ForbiddenError);
    record = at(record, { type: 'placeCueBall', playerId: 'player-two', x: -0.7, y: 0 });
    record = at(record, { type: 'placeCueBall', playerId: 'player-two', x: -0.6, y: 0.1 });
    const placed = record.table.game.balls.find((b) => b.id === 'cue')!;
    expect(placed).toMatchObject({ potted: false, position: { x: -0.6, y: 0.1 } });
    expect(record.match!.ballInHand).toBe(true);

    // The strike ends ball in hand.
    record = at(record, { type: 'strike', playerId: 'player-two', shot: SHOT });
    expect(record.timeline.phase).toBe('running');
    expect(record.match!.ballInHand).toBe(false);
  });

  test('games keep their fixed settings', () => {
    const record = game();
    expect(record.settings).toEqual({ variant: 'carom', params: DEFAULT_PARAMS, simSpeed: 1 });
    expect(record.match).toEqual({ players: [], activeSeat: 1, ballInHand: false });
  });
});

describe('views', () => {
  test('snapshot and summary', () => {
    const record = seated();
    const snap = toSnapshot(record);
    expect(snap.room).toEqual({ id: 'bbbbbbbbbb', kind: 'game' });
    expect(snap.table.table).toBe('carom');
    expect(snap.match!.players).toHaveLength(2);
    expect(toSummary(record)).toEqual({
      id: 'bbbbbbbbbb',
      kind: 'game',
      variant: 'carom',
      takenSeats: [1, 2],
      createdAt: new Date(T0).toISOString(),
    });
    expect(toSummary(lab()).takenSeats).toEqual([]);
  });

  function seated() {
    let record = game();
    for (const [playerId, seat] of [
      ['player-one', 1],
      ['player-two', 2],
    ] as const) {
      record = materialize(record, T0);
      applyGameCommand(record, { type: 'join', playerId, seat }, T0);
    }
    return record;
  }
});
