import { describe, expect, test } from 'bun:test';

import type { CollisionEvent } from './physics';
import { cueBallIdFor } from './game-state';
import {
  foldShotEvents,
  initialMatchRules,
  judgeShot,
  poolGroupOf,
  startShotLog,
  type MatchRules,
  type PoolGroup,
  type ShotLog,
} from './rules';
import type { PlayerSeat } from './room';

const hit = (ballId: string, otherId: string): CollisionEvent => ({
  type: 'ball',
  ballId,
  otherId,
});
const cushion = (ballId: string): CollisionEvent => ({ type: 'cushion', ballId });
const pocket = (ballId: string): CollisionEvent => ({ type: 'pocket', ballId });

function logOf(seat: PlayerSeat, cueBallId: string, events: CollisionEvent[]): ShotLog {
  const log = startShotLog(seat, cueBallId);
  foldShotEvents(log, events);
  return log;
}

describe('cue balls', () => {
  test('4-ball: seat 1 strikes white, seat 2 yellow; pool shares the cue ball', () => {
    expect(cueBallIdFor('carom', 1)).toBe('white');
    expect(cueBallIdFor('carom', 2)).toBe('yellow');
    expect(cueBallIdFor('carom', null)).toBe('white');
    expect(cueBallIdFor('pool', 2)).toBe('cue');
  });
});

describe('the shot log', () => {
  test('keeps the cue ball’s contacts, the first one, and cushions only after it', () => {
    const log = logOf(1, 'white', [
      cushion('white'),
      hit('redA', 'yellow'), // not the cue ball
      hit('white', 'redB'),
      hit('redA', 'white'),
      hit('white', 'redB'),
      cushion('redB'),
    ]);
    expect(log.firstContact).toBe('redB');
    expect(log.contacts).toEqual(['redB', 'redA']);
    expect(log.cushionAfterContact).toBe(true);
  });

  test('a cushion before any contact does not count', () => {
    expect(logOf(1, 'white', [cushion('white'), hit('white', 'redA')]).cushionAfterContact).toBe(
      false,
    );
  });
});

describe('4-ball', () => {
  const judge = (rules: MatchRules, seat: PlayerSeat, events: CollisionEvent[]) =>
    judgeShot('carom', rules, logOf(seat, cueBallIdFor('carom', seat), events), {
      pottedAfter: new Set(),
      opponentBallId: cueBallIdFor('carom', seat === 1 ? 2 : 1),
    });

  test('both reds score a point and keep the table', () => {
    const j = judge(initialMatchRules(1), 1, [hit('white', 'redA'), hit('white', 'redB')]);
    expect(j.keepTurn).toBe(true);
    expect(j.rules.scores).toEqual({ 1: 1, 2: 0 });
    expect(j.rules.lastShot).toMatchObject({ seat: 1, call: 'carom.score', points: 1 });
  });

  test('seat 2 scores with the yellow ball', () => {
    const j = judge(initialMatchRules(1), 2, [hit('yellow', 'redA'), hit('redB', 'yellow')]);
    expect(j.rules.scores).toEqual({ 1: 0, 2: 1 });
  });

  test('touching the opponent’s ball is a foul, even with both reds', () => {
    const rules = { ...initialMatchRules(1), scores: { 1: 3, 2: 0 } };
    const j = judge(rules, 1, [hit('white', 'redA'), hit('white', 'redB'), hit('white', 'yellow')]);
    expect(j.keepTurn).toBe(false);
    expect(j.rules.scores[1]).toBe(2);
    expect(j.rules.lastShot?.call).toBe('carom.foulOpponentBall');
  });

  test('touching nothing costs a point, but never below zero', () => {
    const j = judge(initialMatchRules(1), 1, [cushion('white')]);
    expect(j.rules.lastShot).toMatchObject({ call: 'carom.foulNoContact', points: -1 });
    expect(j.rules.scores[1]).toBe(0);
  });

  test('one red is a miss: no score, the turn passes', () => {
    const j = judge(initialMatchRules(1), 1, [hit('white', 'redA')]);
    expect(j.keepTurn).toBe(false);
    expect(j.rules.lastShot?.call).toBe('carom.miss');
  });

  test('reaching the target wins and ends the game', () => {
    const rules = { ...initialMatchRules(1), scores: { 1: 9, 2: 4 } };
    const j = judge(rules, 1, [hit('white', 'redA'), hit('white', 'redB')]);
    expect(j.rules.winner).toBe(1);
    expect(j.rules.lastShot?.call).toBe('win.target');
    expect(j.keepTurn).toBe(false);
  });
});

describe('8-ball', () => {
  const afterBreak = (groups: Record<PlayerSeat, PoolGroup | null> = { 1: null, 2: null }) => ({
    ...initialMatchRules(1),
    breakShot: false,
    groups,
  });
  const judge = (
    rules: MatchRules,
    seat: PlayerSeat,
    events: CollisionEvent[],
    pottedBefore: string[] = [],
  ) => {
    const log = logOf(seat, 'cue', events);
    return judgeShot('pool', rules, log, {
      pottedAfter: new Set([...pottedBefore, ...log.potted]),
      opponentBallId: 'cue',
    });
  };
  const solids = ['1', '2', '3', '4', '5', '6', '7'];

  test('groups', () => {
    expect(poolGroupOf('3')).toBe('solids');
    expect(poolGroupOf('12')).toBe('stripes');
    expect(poolGroupOf('8')).toBeNull();
    expect(poolGroupOf('cue')).toBeNull();
  });

  test('a break that pots a ball keeps the table, open', () => {
    const j = judge(initialMatchRules(1), 1, [hit('cue', '1'), pocket('3'), cushion('9')]);
    expect(j.keepTurn).toBe(true);
    expect(j.rules.breakShot).toBe(false);
    expect(j.rules.groups).toEqual({ 1: null, 2: null });
    expect(j.rules.lastShot?.call).toBe('pool.breakPot');
  });

  test('the 8 on the break is spotted, not lost', () => {
    const j = judge(initialMatchRules(1), 1, [hit('cue', '1'), pocket('8')]);
    expect(j.spotEight).toBe(true);
    expect(j.rules.winner).toBeNull();
    expect(j.rules.lastShot?.eightSpotted).toBe(true);
  });

  test('a scratch on the break: ball in hand for the other player', () => {
    const j = judge(initialMatchRules(1), 1, [hit('cue', '1'), pocket('cue')]);
    expect(j).toMatchObject({ keepTurn: false, ballInHand: true });
    expect(j.rules.lastShot?.call).toBe('pool.foulScratch');
  });

  test('potting only one group on an open table assigns it', () => {
    const j = judge(afterBreak(), 2, [hit('cue', '11'), pocket('11')]);
    expect(j.keepTurn).toBe(true);
    expect(j.rules.groups).toEqual({ 1: 'solids', 2: 'stripes' });
    expect(j.rules.lastShot).toMatchObject({ call: 'pool.group', group: 'stripes' });
  });

  test('potting both groups keeps the table open', () => {
    const j = judge(afterBreak(), 1, [hit('cue', '2'), pocket('2'), pocket('10')]);
    expect(j.keepTurn).toBe(true);
    expect(j.rules.groups).toEqual({ 1: null, 2: null });
  });

  test('hitting the other group first is a foul, even if your ball drops', () => {
    const j = judge(afterBreak({ 1: 'solids', 2: 'stripes' }), 1, [hit('cue', '12'), pocket('3')]);
    expect(j).toMatchObject({ keepTurn: false, ballInHand: true });
    expect(j.rules.lastShot?.call).toBe('pool.foulWrongBall');
  });

  test('no cushion and nothing potted after contact is a foul', () => {
    const j = judge(afterBreak({ 1: 'solids', 2: 'stripes' }), 1, [hit('cue', '3')]);
    expect(j.rules.lastShot?.call).toBe('pool.foulNoCushion');
    expect(j.ballInHand).toBe(true);
  });

  test('a legal shot that pots nothing of yours passes the turn without a foul', () => {
    const j = judge(afterBreak({ 1: 'solids', 2: 'stripes' }), 1, [hit('cue', '3'), cushion('3')]);
    expect(j).toMatchObject({ keepTurn: false, ballInHand: false });
    expect(j.rules.lastShot?.call).toBe('pool.miss');
  });

  test('the 8 before your group is cleared loses', () => {
    const j = judge(afterBreak({ 1: 'solids', 2: 'stripes' }), 1, [hit('cue', '3'), pocket('8')]);
    expect(j.rules.winner).toBe(2);
    expect(j.rules.lastShot?.call).toBe('lose.eightEarly');
  });

  test('clearing the last of your group and the 8 in one shot still loses', () => {
    const j = judge(
      afterBreak({ 1: 'solids', 2: 'stripes' }),
      1,
      [hit('cue', '7'), pocket('7'), pocket('8')],
      solids.slice(0, 6),
    );
    expect(j.rules.winner).toBe(2);
  });

  test('the 8 after clearing your group, legally, wins', () => {
    const j = judge(
      afterBreak({ 1: 'solids', 2: 'stripes' }),
      1,
      [hit('cue', '8'), pocket('8')],
      solids,
    );
    expect(j.rules.winner).toBe(1);
    expect(j.rules.lastShot?.call).toBe('win.eight');
  });

  test('the 8 with a scratch loses', () => {
    const j = judge(
      afterBreak({ 1: 'solids', 2: 'stripes' }),
      1,
      [hit('cue', '8'), pocket('8'), pocket('cue')],
      solids,
    );
    expect(j.rules.winner).toBe(2);
    expect(j.rules.lastShot?.call).toBe('lose.eightFoul');
  });
});
