/**
 * The shot deck: everything a shot needs, on one card under the view.
 *
 *   ┌──────────┐ ╭────╮  ┃
 *   │   spin   │ │dial│  ┃ power
 *   │   pad    │ ╰────╯  ┃ rail
 *   │          │ power   ┃
 *   │          │ [Strike]┃
 *   └──────────┘
 *
 * The spin pad is the largest control because a point inside it is picked;
 * the dial only says which way, so it is smaller; the power rail runs the
 * deck's full height so power has fine resolution; Strike is a small, flat
 * button whose bottom edge shows the power colour.
 *
 * The deck sits in its own row under the canvas (in its own columns either
 * side of it on a phone held sideways), so it never covers a ball, and it
 * stays put whoever's turn it is — the controls dim and Strike says why it
 * can't strike (their turn, pick a seat, the ball is rolling).
 *
 * Every control works the same way (see ui/fine-drag): press and drag to
 * set, hold still first and drag to fine-adjust — the "fine" chip shows
 * while that is happening.
 */
import { useState, type CSSProperties } from 'react';

import type { MessageKey } from '@shared/i18n';

import { useI18n } from '../i18n/locale-context';
import { TESTID } from '../testing/testids';
import { DirectionDial } from './aim/direction-dial';
import { powerColor, powerToSpeed, speedToPower } from './aim/model';
import { PowerRail } from './aim/power-rail';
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
          <DirectionDial
            directionDeg={shot.directionDeg}
            onChange={(directionDeg) => setShot({ ...shot, directionDeg })}
            label={t('billiards.deck.direction')}
            disabled={!canShoot}
            onFineChange={setFine}
          />
          <p className="shot-deck__speed" aria-hidden>
            <span>{t('billiards.deck.powerShort')}</span>
            <strong>{shot.speed.toFixed(1)} m/s</strong>
          </p>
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
          </button>
          <PowerRail
            power={power}
            speed={shot.speed}
            onChange={(next) => setShot({ ...shot, speed: powerToSpeed(next) })}
            label={t('billiards.deck.power')}
            disabled={!canShoot}
            onFineChange={setFine}
          />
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
