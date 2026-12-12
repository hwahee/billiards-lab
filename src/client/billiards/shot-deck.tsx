/**
 * The shot deck: everything a shot needs, on one card under the view.
 *
 *   ┌──────────┐  ╭──────╮
 *   │   spin   │  │wheel │  aim pad: the wheel turns the direction,
 *   │   pad    │  │ (2.5)│  the hub sets the power
 *   │          │  ╰──────╯
 *   │          │ [Strike 2.5]
 *   └──────────┘
 *
 * The spin pad is the largest control because a point inside it is picked.
 * The aim pad sets direction and power in one circle (see aim/aim-pad).
 * Strike is a small, flat button under it whose bottom edge shows the power
 * colour.
 *
 * The deck sits in its own row under the canvas (in its own columns either
 * side of it on a phone held sideways), so it never covers a ball, and it
 * stays put whoever's turn it is — the controls dim and Strike says why it
 * can't strike (their turn, pick a seat, the ball is rolling).
 *
 * Both pads work the same way (see ui/fine-drag): press and drag to set,
 * hold still first and drag to fine-adjust — the "fine" chip shows
 * while that is happening.
 */
import { useState, type CSSProperties } from 'react';

import type { MessageKey } from '@shared/i18n';

import { useI18n } from '../i18n/locale-context';
import { TESTID } from '../testing/testids';
import { AimPad } from './aim/aim-pad';
import { powerColor, powerToSpeed, speedToPower } from './aim/model';
import { turnMessage } from './game-status';
import { SpinPad } from './spin/spin-pad';
import { activeAimCue, type BilliardsSim } from './use-billiards';

/** What the Strike button says and does when pressed. */
function strikeAction(
  sim: BilliardsSim,
  canShoot: boolean,
): { key: MessageKey; action: 'strike' | 'seat' | null } {
  if (canShoot) return { key: 'billiards.strike', action: 'strike' };
  if (sim.phase !== 'idle') return { key: 'billiards.deck.rolling', action: null };
  // This tab may shoot but the cue ball is off the cloth (lab: in the tray;
  // game: ball in hand) — it has to be placed first.
  if (sim.isMyTurn) return { key: 'billiards.deck.placeCue', action: null };
  const turn = turnMessage(sim);
  return { key: turn.key, action: turn.tone === 'call' ? 'seat' : null };
}

export function ShotDeck({ sim, onPickSeat }: { sim: BilliardsSim; onPickSeat: () => void }) {
  const { t } = useI18n();
  const [fine, setFine] = useState(false);
  const { shot, setShot } = sim;
  const canShoot = activeAimCue(sim) !== null;
  const power = speedToPower(shot.speed);
  const strike = strikeAction(sim, canShoot);

  return (
    <div
      className={canShoot ? 'shot-deck' : 'shot-deck shot-deck--idle'}
      data-testid={TESTID.billiards.deck}
      // A long press must never open the browser's menu over the controls.
      onContextMenu={(event) => event.preventDefault()}
      style={{ '--deck-power-color': powerColor(power) } as CSSProperties}
    >
      <div className="shot-deck__dock shot-deck__dock--spin">
        <SpinPad
          spin={{ topspin: shot.topspin, sidespin: shot.sidespin }}
          onChange={(spin) => setShot({ ...shot, ...spin })}
          disabled={!canShoot}
          onFineChange={setFine}
        />
      </div>
      <div className="shot-deck__dock shot-deck__dock--stroke">
        <div className="shot-deck__stroke">
          <AimPad
            directionDeg={shot.directionDeg}
            power={power}
            speed={shot.speed}
            onChange={(next) =>
              setShot({ ...shot, directionDeg: next.directionDeg, speed: powerToSpeed(next.power) })
            }
            label={t('billiards.deck.aim')}
            disabled={!canShoot}
            onFineChange={setFine}
          />
          <button
            type="button"
            className={
              strike.action === 'strike'
                ? 'shot-deck__strike'
                : strike.action === 'seat'
                  ? 'shot-deck__strike shot-deck__strike--call'
                  : 'shot-deck__strike shot-deck__strike--wait'
            }
            disabled={strike.action === null}
            onClick={strike.action === 'seat' ? onPickSeat : sim.strikeCue}
            aria-haspopup={strike.action === 'seat' ? 'dialog' : undefined}
            data-testid={TESTID.billiards.strike}
          >
            {t(strike.key)}
            {strike.action === 'strike' && (
              <small className="shot-deck__strike-speed">{shot.speed.toFixed(1)} m/s</small>
            )}
          </button>
        </div>
      </div>
      {fine && (
        <p className="shot-deck__chip" role="status" data-testid={TESTID.billiards.deckFine}>
          {t('billiards.deck.fine')}
        </p>
      )}
    </div>
  );
}
