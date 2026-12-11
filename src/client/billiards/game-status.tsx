/**
 * A game room's turn and seats, in the view.
 *
 * `TurnButton` is the HUD pill (bottom-right, under the thumb): it always
 * says what this tab can do now — pick a seat, wait, play, watch — and opens
 * `SeatPicker` in a bottom sheet, where the seats are taken and left.
 *
 * Seats are named by this tab's `playerId` (sessionStorage) — it says which
 * seat is "you" and is not proof of who someone is (CLAUDE.md).
 */
import { LogOut, Users } from 'lucide-react';

import type { PlayerSeat } from '@shared/billiards/room';
import type { MessageKey } from '@shared/i18n';

import { useI18n } from '../i18n/locale-context';
import { TESTID } from '../testing/testids';
import { Button } from '../ui/button';
import type { BilliardsSim } from './use-billiards';

const SEATS: readonly PlayerSeat[] = [1, 2];

type TurnTone = 'call' | 'neutral' | 'success' | 'warning';

/** One line saying what this tab can do right now. */
function turnMessage(sim: BilliardsSim): { key: MessageKey; tone: TurnTone } {
  if (sim.mySeat === null) {
    return sim.players.length < 2
      ? { key: 'billiards.turn.pickSeat', tone: 'call' }
      : { key: 'billiards.turn.watching', tone: 'neutral' };
  }
  if (!sim.matchActive) return { key: 'billiards.turn.waiting', tone: 'neutral' };
  return sim.isMyTurn
    ? { key: 'billiards.turn.mine', tone: 'success' }
    : { key: 'billiards.turn.opponent', tone: 'warning' };
}

/**
 * The turn, as a button. While a seat is free and this tab has none it is
 * the call to action ("Pick a seat"); otherwise a status pill whose colour
 * follows the turn.
 */
export function TurnButton({ sim, onOpen }: { sim: BilliardsSim; onOpen: () => void }) {
  const { t } = useI18n();
  const turn = turnMessage(sim);
  return (
    <button
      type="button"
      className={`hud-turn hud-turn--${turn.tone}`}
      onClick={onOpen}
      aria-haspopup="dialog"
      data-testid={TESTID.billiards.seatsButton}
    >
      <Users aria-hidden size="1.15em" />
      <span aria-live="polite" data-testid={TESTID.billiards.turnIndicator}>
        {t(turn.key)}
      </span>
    </button>
  );
}

/**
 * The two seats and leaving yours. `onDone` runs after a seat is taken or
 * left, so the sheet can get out of the way of the table.
 */
export function SeatPicker({ sim, onDone }: { sim: BilliardsSim; onDone: () => void }) {
  const { t } = useI18n();
  return (
    <div className="billiards-seat-picker">
      <div className="billiards-seats" role="group" aria-label={t('billiards.seat.group')}>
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
              onClick={() => {
                sim.join(seat);
                onDone();
              }}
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
      {sim.mySeat !== null && (
        <Button
          variant="secondary"
          testId={TESTID.billiards.leaveSeat}
          onClick={() => {
            sim.leave();
            onDone();
          }}
        >
          <LogOut aria-hidden size="1em" />
          {t('billiards.seat.leave')}
        </Button>
      )}
    </div>
  );
}
