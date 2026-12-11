/**
 * The direction dial of the shot deck: the needle points where the cue ball
 * will go, seen from above the table (0° = the table's +x, counter-clockwise).
 * It only says which way — there is no angle readout.
 *
 * Press and drag: the needle follows the finger around the centre. Hold
 * still first, then drag: the needle turns by a fifth of the finger's turn.
 * Keyboard: arrows turn by 1°, shift+arrows by 15°.
 */
import type { KeyboardEvent } from 'react';

import { TESTID } from '../../testing/testids';
import { fineDragClass, FINE_DRAG, useFineDrag } from '../ui';
import { normaliseDeg, screenBearingDeg, STEP, turnDeg } from './model';

const TICKS = 24;

const centreOf = (rect: DOMRect) => ({
  x: rect.left + rect.width / 2,
  y: rect.top + rect.height / 2,
});

export function DirectionDial({
  directionDeg,
  onChange,
  label,
  disabled,
  onFineChange,
}: {
  directionDeg: number;
  onChange: (deg: number) => void;
  label: string;
  disabled: boolean;
  onFineChange: (fine: boolean) => void;
}) {
  const { mode, handlers } = useFineDrag<number>({
    enabled: !disabled,
    read: () => directionDeg,
    absolute: (at, rect) => {
      const centre = centreOf(rect);
      // Too close to the hub to say which way the finger means.
      if (Math.hypot(at.x - centre.x, at.y - centre.y) < rect.width * 0.08) return;
      onChange(normaliseDeg(screenBearingDeg(centre, at)));
    },
    fine: ({ start, from, to, rect }) => {
      const centre = centreOf(rect);
      const turn = turnDeg(screenBearingDeg(centre, from), screenBearingDeg(centre, to));
      onChange(normaliseDeg(start + turn * FINE_DRAG.dialGain));
    },
    onFineChange,
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const step = event.shiftKey ? STEP.coarseDirectionDeg : STEP.directionDeg;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
      onChange(normaliseDeg(directionDeg + step));
    else if (event.key === 'ArrowRight' || event.key === 'ArrowDown')
      onChange(normaliseDeg(directionDeg - step));
    else return;
    event.preventDefault();
  };

  const rad = (directionDeg * Math.PI) / 180;
  const nx = 50 + Math.cos(rad) * 31;
  const ny = 50 - Math.sin(rad) * 31;

  return (
    <div
      className={fineDragClass('deck-dial', mode)}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-disabled={disabled || undefined}
      aria-valuemin={-180}
      aria-valuemax={180}
      aria-valuenow={Math.round(directionDeg)}
      aria-valuetext={`${Math.round(directionDeg)}°`}
      data-testid={TESTID.billiards.deckDial}
      {...handlers}
      onKeyDown={onKeyDown}
    >
      <svg viewBox="0 0 100 100" aria-hidden focusable="false">
        <circle className="deck-dial__face" cx="50" cy="50" r="47" />
        {Array.from({ length: TICKS }, (_, i) => {
          const a = (i / TICKS) * Math.PI * 2;
          const major = i % 6 === 0;
          const inner = major ? 35 : 39;
          return (
            <line
              key={i}
              className={major ? 'deck-dial__tick deck-dial__tick--major' : 'deck-dial__tick'}
              x1={50 + Math.cos(a) * inner}
              y1={50 - Math.sin(a) * inner}
              x2={50 + Math.cos(a) * 43}
              y2={50 - Math.sin(a) * 43}
            />
          );
        })}
        <line className="deck-dial__needle" x1="50" y1="50" x2={nx} y2={ny} />
        <circle className="deck-dial__knob" cx={nx} cy={ny} r="7" />
        <circle className="deck-dial__hub" cx="50" cy="50" r="5" />
      </svg>
    </div>
  );
}
