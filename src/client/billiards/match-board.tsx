/**
 * The rules, in the view of a game room (see @shared/billiards/rules):
 *
 *   - `ScoreBoard`, at the top under the turn: 4-ball points per player
 *     (named by their ball) and the target; in pool each seat's group and
 *     how many of it are left, or that the table is still open;
 *   - `ShotCallLine`: what the last shot amounted to — a point, a foul, the
 *     group it settled — until the next shot is struck;
 *   - `GameOver`: who won and why, over the view, with "play again" for the
 *     seated players and a way back to the lobby.
 */
import { Trophy } from 'lucide-react';

import { cueBallIdFor } from '@shared/billiards/game-state';
import type { PlayerSeat } from '@shared/billiards/room';
import { poolGroupOf, type PoolGroup, type ShotVerdict } from '@shared/billiards/rules';
import type { MessageKey } from '@shared/i18n';

import { useI18n } from '../i18n/locale-context';
import { TESTID } from '../testing/testids';
import { Button } from '../ui/button';
import { ballLabel, ballSpec } from './config';
import type { BilliardsSim } from './use-billiards';

const SEATS: readonly PlayerSeat[] = [1, 2];

const CALL_KEY: Record<ShotVerdict['call'], MessageKey> = {
  'carom.score': 'billiards.call.caromScore',
  'carom.miss': 'billiards.call.caromMiss',
  'carom.foulOpponentBall': 'billiards.call.caromFoulOpponentBall',
  'carom.foulNoContact': 'billiards.call.caromFoulNoContact',
  'pool.breakPot': 'billiards.call.poolBreakPot',
  'pool.breakDry': 'billiards.call.poolBreakDry',
  'pool.group': 'billiards.call.poolGroup',
  'pool.pot': 'billiards.call.poolPot',
  'pool.miss': 'billiards.call.poolMiss',
  'pool.foulScratch': 'billiards.call.poolFoulScratch',
  'pool.foulNoContact': 'billiards.call.poolFoulNoContact',
  'pool.foulWrongBall': 'billiards.call.poolFoulWrongBall',
  'pool.foulNoCushion': 'billiards.call.poolFoulNoCushion',
  'win.target': 'billiards.call.winTarget',
  'win.eight': 'billiards.call.winEight',
  'lose.eightEarly': 'billiards.call.loseEightEarly',
  'lose.eightFoul': 'billiards.call.loseEightFoul',
};

const GROUP_KEY: Record<PoolGroup, MessageKey> = {
  solids: 'billiards.poolGroup.solids',
  stripes: 'billiards.poolGroup.stripes',
};

type Translate = ReturnType<typeof useI18n>['t'];

/** A seat as the players know it: "you", or its ball in 4-ball, or "Seat n". */
function seatName(t: Translate, sim: BilliardsSim, seat: PlayerSeat): string {
  if (sim.mySeat === seat) return t('billiards.seat.you');
  if (sim.variant === 'carom') return ballLabel(t, cueBallIdFor('carom', seat));
  return t('billiards.seat.label', { seat });
}

function callText(t: Translate, sim: BilliardsSim, verdict: ShotVerdict): string {
  const rules = sim.rules!;
  const text = t(CALL_KEY[verdict.call], {
    target: rules.targetScore,
    group: verdict.group ? t(GROUP_KEY[verdict.group]) : '',
  });
  return verdict.eightSpotted ? `${text} · ${t('billiards.call.eightSpotted')}` : text;
}

/** A small swatch of a ball's colour. */
function BallDot({ ballId }: { ballId: string }) {
  return (
    <span className="match-board__dot" style={{ background: ballSpec(ballId).color }} aria-hidden />
  );
}

export function ScoreBoard({ sim }: { sim: BilliardsSim }) {
  const { t } = useI18n();
  const rules = sim.rules;
  if (!rules) return null;

  const left = (group: PoolGroup) =>
    sim.snapshot.filter((ball) => !ball.potted && poolGroupOf(ball.id) === group).length;

  return (
    <ul className="match-board" data-testid={TESTID.billiards.scoreboard}>
      {SEATS.map((seat) => {
        const group = rules.groups[seat];
        const active = sim.players.length === 2 && rules.winner === null && sim.activeSeat === seat;
        return (
          <li
            key={seat}
            className={active ? 'match-board__seat match-board__seat--active' : 'match-board__seat'}
            data-testid={TESTID.billiards.scoreSeat(seat)}
          >
            {sim.variant === 'carom' ? (
              <>
                <BallDot ballId={cueBallIdFor('carom', seat)} />
                <span className="match-board__name">{seatName(t, sim, seat)}</span>
                <strong className="match-board__score">{rules.scores[seat]}</strong>
              </>
            ) : (
              <>
                <span className="match-board__name">{seatName(t, sim, seat)}</span>
                <span className="match-board__group">
                  {group
                    ? t('billiards.poolGroup.left', {
                        group: t(GROUP_KEY[group]),
                        left: left(group),
                      })
                    : t('billiards.poolGroup.open')}
                </span>
              </>
            )}
          </li>
        );
      })}
      {sim.variant === 'carom' && (
        <li className="match-board__target">
          {t('billiards.score.target', { target: rules.targetScore })}
        </li>
      )}
    </ul>
  );
}

/** The last shot's verdict, while the table waits for the next one. */
export function ShotCallLine({ sim }: { sim: BilliardsSim }) {
  const { t } = useI18n();
  const verdict = sim.rules?.lastShot;
  if (!verdict || sim.phase !== 'idle' || sim.rules?.winner != null) return null;
  return (
    <p className="match-call" role="status" data-testid={TESTID.billiards.shotCall}>
      <span className="match-call__who">{seatName(t, sim, verdict.seat)}</span>
      {callText(t, sim, verdict)}
    </p>
  );
}

export function GameOver({ sim }: { sim: BilliardsSim }) {
  const { t } = useI18n();
  const rules = sim.rules;
  if (rules?.winner == null || sim.phase !== 'idle') return null;
  const winner = rules.winner;
  const title =
    sim.mySeat === null
      ? t('billiards.over.winner', { name: seatName(t, sim, winner) })
      : sim.mySeat === winner
        ? t('billiards.over.won')
        : t('billiards.over.lost');

  return (
    <div
      className="match-over"
      role="dialog"
      aria-labelledby="match-over-title"
      data-testid={TESTID.billiards.gameOver}
    >
      <Trophy className="match-over__icon" aria-hidden size="2rem" />
      <h3 id="match-over-title" className="match-over__title">
        {title}
      </h3>
      {rules.lastShot && (
        <p className="match-over__reason">
          {seatName(t, sim, rules.lastShot.seat)} · {callText(t, sim, rules.lastShot)}
        </p>
      )}
      {sim.variant === 'carom' && (
        <p className="match-over__score">
          {rules.scores[1]} : {rules.scores[2]}
        </p>
      )}
      <div className="match-over__actions">
        {sim.mySeat !== null && (
          <Button variant="primary" onClick={sim.rematch} testId={TESTID.billiards.rematch}>
            {t('billiards.over.rematch')}
          </Button>
        )}
        <Button variant="secondary" to="/billiards" testId={TESTID.billiards.gameOverLobby}>
          {t('billiards.room.backToLobby')}
        </Button>
      </div>
    </div>
  );
}
