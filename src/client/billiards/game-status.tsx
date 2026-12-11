/**
 * The game room's status bar: whose turn it is, the two seats, and leaving
 * a seat. It sits above the table so that on a phone it is the first thing
 * a visitor sees: pick a seat, then play.
 *
 * Seats are named by this tab's `playerId` (sessionStorage) — it says which
 * seat is "you" and is not proof of who someone is (CLAUDE.md).
 */
import type { PlayerSeat } from '@shared/billiards/room';
import type { MessageKey } from '@shared/i18n';

import { useI18n } from '../i18n/locale-context';
import { TESTID } from '../testing/testids';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import type { BilliardsSim } from './use-billiards';

const SEATS: readonly PlayerSeat[] = [1, 2];

/** One line saying what this tab can do right now. */
function turnMessage(sim: BilliardsSim): {
  key: MessageKey;
  tone: 'neutral' | 'success' | 'warning';
} {
  if (sim.mySeat === null) {
    return sim.players.length < 2
      ? { key: 'billiards.turn.pickSeat', tone: 'neutral' }
      : { key: 'billiards.turn.watching', tone: 'neutral' };
  }
  if (!sim.matchActive) return { key: 'billiards.turn.waiting', tone: 'neutral' };
  return sim.isMyTurn
    ? { key: 'billiards.turn.mine', tone: 'success' }
    : { key: 'billiards.turn.opponent', tone: 'warning' };
}

export function GameStatus({ sim }: { sim: BilliardsSim }) {
  const { t } = useI18n();
  const turn = turnMessage(sim);

  return (
    <section className="billiards-game-status" aria-label={t('billiards.seat.group')}>
      {/* Turn and "leave" share one row, so the seats stay close to the table. */}
      <div className="billiards-game-status__row">
        <p className="billiards-game-status__turn" aria-live="polite">
          <Badge tone={turn.tone} testId={TESTID.billiards.turnIndicator}>
            {t(turn.key)}
          </Badge>
        </p>
        {sim.mySeat !== null && (
          <Button variant="ghost" testId={TESTID.billiards.leaveSeat} onClick={sim.leave}>
            {t('billiards.seat.leave')}
          </Button>
        )}
      </div>
      <div className="billiards-seats">
        {SEATS.map((seat) => {
          const occupant = sim.players.find((player) => player.seat === seat);
          const mine = sim.mySeat === seat;
          const free = occupant === undefined;
          const active = sim.matchActive && sim.activeSeat === seat;
          // A free seat is open to anyone not already seated; switching
          // seats means leaving first, the same as the server sees it.
          const canTake = free && sim.mySeat === null;
          return (
            <button
              key={seat}
              type="button"
              className={[
                'billiards-seat',
                mine ? 'billiards-seat--mine' : '',
                free ? 'billiards-seat--free' : '',
                active ? 'billiards-seat--active' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              disabled={!canTake}
              aria-pressed={mine}
              onClick={() => sim.join(seat)}
              data-testid={TESTID.billiards.seat(seat)}
            >
              <span className="billiards-seat__label">{t('billiards.seat.label', { seat })}</span>
              <span className="billiards-seat__state">
                {mine
                  ? t('billiards.seat.you')
                  : free
                    ? t('billiards.seat.take')
                    : t('billiards.seat.taken')}
              </span>
              {/* The seat to play is marked by its accent stripe; this says it aloud. */}
              {active && <span className="visually-hidden">{t('billiards.seat.toPlay')}</span>}
            </button>
          );
        })}
      </div>
    </section>
  );
}
