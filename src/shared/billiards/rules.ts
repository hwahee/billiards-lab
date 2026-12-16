/**
 * The rules of a game room: who scores, who fouls, who keeps the table and
 * who wins — for 4-ball carom and 8-ball pool.
 *
 * A shot is judged once, when it comes to rest, from a {@link ShotLog}: the
 * collisions it produced, folded in as the simulation runs (the server keeps
 * the log next to the room's anchor, so it survives being split across
 * requests and instances). Everything here is pure and side-effect free;
 * the room timeline applies the judgement.
 *
 * 4-ball (carom), each player striking their own ball — white for seat 1,
 * yellow for seat 2:
 *   - the cue ball touches both reds and not the opponent's ball: +1, and
 *     the same player shoots again;
 *   - it touches the opponent's ball, or no ball at all: −1 (never below 0);
 *   - anything else: no score. Either way the turn passes;
 *   - the first to {@link CAROM_TARGET_SCORE} wins.
 *
 * 8-ball (pool), no called shots:
 *   - the break is the first shot; the table stays open after it. An 8-ball
 *     potted on the break is spotted again. Potting any ball without a
 *     scratch keeps the table;
 *   - on an open table, a legal shot potting only solids (1–7) or only
 *     stripes (9–15) gives the shooter that group;
 *   - a legal shot hits a ball of the shooter's group first (open table:
 *     anything but the 8; group cleared: the 8), and after that contact a
 *     ball is potted or some ball reaches a cushion; the cue ball must stay
 *     on the table. Anything else is a foul: the turn passes and the
 *     opponent gets ball in hand. Balls potted on a foul stay down;
 *   - potting one of your own group on a legal shot keeps the table;
 *   - potting the 8 on a legal shot with your group already cleared wins;
 *     potting it at any other time (group not cleared, or on a foul) loses.
 */
import type { CollisionEvent } from './physics';
import type { BilliardsVariant } from './game-state';
import type { PlayerSeat } from './room';

/** Points that win a 4-ball game. */
const CAROM_TARGET_SCORE = 10;

export type PoolGroup = 'solids' | 'stripes';

/** What a judged shot amounted to, for the players to read. */
type ShotCall =
  | 'carom.score'
  | 'carom.miss'
  | 'carom.foulOpponentBall'
  | 'carom.foulNoContact'
  | 'pool.breakPot'
  | 'pool.breakDry'
  | 'pool.group'
  | 'pool.pot'
  | 'pool.miss'
  | 'pool.foulScratch'
  | 'pool.foulNoContact'
  | 'pool.foulWrongBall'
  | 'pool.foulNoCushion'
  | 'win.target'
  | 'win.eight'
  | 'lose.eightEarly'
  | 'lose.eightFoul';

/** The last judged shot. */
export interface ShotVerdict {
  /** Who shot it. */
  seat: PlayerSeat;
  call: ShotCall;
  /** Points it changed (4-ball): +1, −1 or 0. */
  points: number;
  /** The group it gave the shooter (pool), when it did. */
  group: PoolGroup | null;
  /** The 8-ball went down on the break and was put back on the foot spot. */
  eightSpotted: boolean;
}

/** The scoring state of a game room, besides seats and turns. */
export interface MatchRules {
  /** The seat that took the first shot of this game; rematches alternate it. */
  startingSeat: PlayerSeat;
  /** 4-ball points per seat. */
  scores: Record<PlayerSeat, number>;
  /** 4-ball points that win. */
  targetScore: number;
  /** Pool groups per seat; both null while the table is open. */
  groups: Record<PlayerSeat, PoolGroup | null>;
  /** Pool: the next shot is the break. */
  breakShot: boolean;
  lastShot: ShotVerdict | null;
  /** Set once the game is over; nothing can be struck after that. */
  winner: PlayerSeat | null;
}

export function initialMatchRules(startingSeat: PlayerSeat): MatchRules {
  return {
    startingSeat,
    scores: { 1: 0, 2: 0 },
    targetScore: CAROM_TARGET_SCORE,
    groups: { 1: null, 2: null },
    breakShot: true,
    lastShot: null,
    winner: null,
  };
}

export const otherSeat = (seat: PlayerSeat): PlayerSeat => (seat === 1 ? 2 : 1);

/** What one shot did, as far as the rules care. */
export interface ShotLog {
  seat: PlayerSeat;
  cueBallId: string;
  /** The first ball the cue ball touched. */
  firstContact: string | null;
  /** Every ball the cue ball touched, in order, once each. */
  contacts: string[];
  /** Some ball reached a cushion after the cue ball's first contact. */
  cushionAfterContact: boolean;
  /** Balls potted, in order, once each. */
  potted: string[];
}

export function startShotLog(seat: PlayerSeat, cueBallId: string): ShotLog {
  return {
    seat,
    cueBallId,
    firstContact: null,
    contacts: [],
    cushionAfterContact: false,
    potted: [],
  };
}

/** Folds collisions, in the order they happened, into the log (mutates it). */
export function foldShotEvents(log: ShotLog, events: readonly CollisionEvent[]): void {
  for (const event of events) {
    if (event.type === 'ball') {
      const other =
        event.ballId === log.cueBallId
          ? event.otherId
          : event.otherId === log.cueBallId
            ? event.ballId
            : null;
      if (other === null) continue;
      log.firstContact ??= other;
      if (!log.contacts.includes(other)) log.contacts.push(other);
    } else if (event.type === 'cushion') {
      if (log.firstContact !== null) log.cushionAfterContact = true;
    } else if (!log.potted.includes(event.ballId)) {
      log.potted.push(event.ballId);
    }
  }
}

/** The judgement of one shot: the new rules state and what happens next. */
export interface ShotJudgement {
  rules: MatchRules;
  /** The shooter plays again. */
  keepTurn: boolean;
  /** The next player may place the cue ball anywhere. */
  ballInHand: boolean;
  /** Put the 8-ball back on the foot spot. */
  spotEight: boolean;
}

const CAROM_REDS = ['redA', 'redB'] as const;

function judgeCarom(rules: MatchRules, log: ShotLog, opponentBallId: string): ShotJudgement {
  const seat = log.seat;
  const verdict = (call: ShotCall, points: number): ShotVerdict => ({
    seat,
    call,
    points,
    group: null,
    eightSpotted: false,
  });
  const next: MatchRules = { ...rules, scores: { ...rules.scores } };
  const pass = (call: ShotCall, points: number): ShotJudgement => {
    next.scores[seat] = Math.max(0, next.scores[seat] + points);
    next.lastShot = verdict(call, points);
    return { rules: next, keepTurn: false, ballInHand: false, spotEight: false };
  };

  if (log.contacts.length === 0) return pass('carom.foulNoContact', -1);
  if (log.contacts.includes(opponentBallId)) return pass('carom.foulOpponentBall', -1);
  if (!CAROM_REDS.every((red) => log.contacts.includes(red))) return pass('carom.miss', 0);

  next.scores[seat] += 1;
  const won = next.scores[seat] >= rules.targetScore;
  next.lastShot = verdict(won ? 'win.target' : 'carom.score', 1);
  if (won) next.winner = seat;
  return { rules: next, keepTurn: !won, ballInHand: false, spotEight: false };
}

/** A pool ball's group, or null for the cue ball and the 8. */
export function poolGroupOf(ballId: string): PoolGroup | null {
  const n = Number(ballId);
  if (!Number.isInteger(n) || n < 1 || n > 15 || n === 8) return null;
  return n < 8 ? 'solids' : 'stripes';
}

const POOL_GROUP_BALLS: Record<PoolGroup, readonly string[]> = {
  solids: ['1', '2', '3', '4', '5', '6', '7'],
  stripes: ['9', '10', '11', '12', '13', '14', '15'],
};

function judgePool(
  rules: MatchRules,
  log: ShotLog,
  /** Every ball potted once this shot has come to rest (this shot's included). */
  pottedAfter: ReadonlySet<string>,
): ShotJudgement {
  const seat = log.seat;
  const next: MatchRules = { ...rules, groups: { ...rules.groups }, breakShot: false };
  const scratch = log.potted.includes(log.cueBallId);
  const eightDown = log.potted.includes('8');
  const objects = log.potted.filter((id) => poolGroupOf(id) !== null);
  const verdict = (call: ShotCall, extra: Partial<ShotVerdict> = {}): ShotVerdict => ({
    seat,
    call,
    points: 0,
    group: null,
    eightSpotted: false,
    ...extra,
  });
  const result = (
    call: ShotCall,
    keepTurn: boolean,
    extra: Partial<ShotVerdict> & { ballInHand?: boolean; spotEight?: boolean } = {},
  ): ShotJudgement => {
    const { ballInHand = false, spotEight = false, ...rest } = extra;
    next.lastShot = verdict(call, { eightSpotted: spotEight, ...rest });
    return { rules: next, keepTurn, ballInHand, spotEight };
  };

  if (rules.breakShot) {
    if (scratch || log.firstContact === null) {
      return result(scratch ? 'pool.foulScratch' : 'pool.foulNoContact', false, {
        ballInHand: true,
        spotEight: eightDown,
      });
    }
    return objects.length > 0 || eightDown
      ? result('pool.breakPot', true, { spotEight: eightDown })
      : result('pool.breakDry', false, { spotEight: eightDown });
  }

  const group = rules.groups[seat];
  // Cleared BEFORE this shot: the 8 is only the right ball once the group is gone.
  const cleared =
    group !== null &&
    POOL_GROUP_BALLS[group].every((id) => pottedAfter.has(id) && !log.potted.includes(id));
  const first = log.firstContact;
  const rightBall =
    first !== null &&
    (group === null ? first !== '8' : cleared ? first === '8' : poolGroupOf(first) === group);
  const cushionOk = log.potted.some((id) => id !== log.cueBallId) || log.cushionAfterContact;
  const foul: ShotCall | null = scratch
    ? 'pool.foulScratch'
    : first === null
      ? 'pool.foulNoContact'
      : !rightBall
        ? 'pool.foulWrongBall'
        : !cushionOk
          ? 'pool.foulNoCushion'
          : null;

  if (eightDown) {
    if (foul === null && cleared) {
      next.winner = seat;
      return result('win.eight', false);
    }
    next.winner = otherSeat(seat);
    return result(foul === null ? 'lose.eightEarly' : 'lose.eightFoul', false);
  }
  if (foul !== null) return result(foul, false, { ballInHand: true });

  if (group === null) {
    const solids = objects.filter((id) => poolGroupOf(id) === 'solids').length;
    const stripes = objects.length - solids;
    if (solids > 0 !== stripes > 0) {
      const mine: PoolGroup = solids > 0 ? 'solids' : 'stripes';
      const theirs: PoolGroup = mine === 'solids' ? 'stripes' : 'solids';
      next.groups = seat === 1 ? { 1: mine, 2: theirs } : { 1: theirs, 2: mine };
      return result('pool.group', true, { group: mine });
    }
    return objects.length > 0 ? result('pool.pot', true) : result('pool.miss', false);
  }
  return objects.some((id) => poolGroupOf(id) === group)
    ? result('pool.pot', true)
    : result('pool.miss', false);
}

/**
 * Judges a shot that has come to rest. `pottedAfter` is every ball potted
 * at rest (this shot's included); `opponentBallId` is the other seat's ball.
 */
export function judgeShot(
  variant: BilliardsVariant,
  rules: MatchRules,
  log: ShotLog,
  context: { pottedAfter: ReadonlySet<string>; opponentBallId: string },
): ShotJudgement {
  return variant === 'carom'
    ? judgeCarom(rules, log, context.opponentBallId)
    : judgePool(rules, log, context.pottedAfter);
}
