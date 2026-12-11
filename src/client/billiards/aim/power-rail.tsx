/**
 * The power rail of the shot deck: a tall vertical rail along the deck's
 * right edge, soft at the bottom, hard at the top. Its length is the point:
 * a long rail gives power fine resolution under the thumb.
 *
 * Press and drag: the thumb follows the finger. Hold still first, then
 * drag: the thumb moves by a quarter of the finger's travel.
 * Keyboard: arrows by 2 %, shift+arrows by 10 %, Home/End to the ends.
 */
import type { CSSProperties, KeyboardEvent } from 'react';

import { TESTID } from '../../testing/testids';
import { fineDragClass, FINE_DRAG, useFineDrag } from '../ui';
import { clamp01, STEP } from './model';

/**
 * The thumb's centre stops half the rail's width short of either end, so
 * the thumb never hangs over the rail.
 */
const travelOf = (rect: DOMRect) => {
  const inset = rect.width / 2;
  return { bottom: rect.bottom - inset, length: Math.max(1, rect.height - 2 * inset) };
};

export function PowerRail({
  power,
  speed,
  onChange,
  label,
  disabled,
  onFineChange,
}: {
  /** 0…1 */
  power: number;
  /** m/s, for screen readers. */
  speed: number;
  onChange: (power: number) => void;
  label: string;
  disabled: boolean;
  onFineChange: (fine: boolean) => void;
}) {
  const { mode, handlers } = useFineDrag<number>({
    enabled: !disabled,
    read: () => power,
    absolute: (at, rect) => {
      const travel = travelOf(rect);
      onChange(clamp01((travel.bottom - at.y) / travel.length));
    },
    fine: ({ start, from, to, rect }) => {
      const travel = travelOf(rect);
      onChange(clamp01(start + ((from.y - to.y) / travel.length) * FINE_DRAG.gain));
    },
    onFineChange,
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const step = event.shiftKey ? STEP.coarsePower : STEP.power;
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') onChange(clamp01(power + step));
    else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft')
      onChange(clamp01(power - step));
    else if (event.key === 'Home') onChange(0);
    else if (event.key === 'End') onChange(1);
    else return;
    event.preventDefault();
  };

  return (
    <div
      className={fineDragClass('deck-rail', mode)}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-disabled={disabled || undefined}
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(power * 100)}
      aria-valuetext={`${speed.toFixed(1)} m/s`}
      data-testid={TESTID.billiards.deckPower}
      style={{ '--deck-power': power } as CSSProperties}
      {...handlers}
      onKeyDown={onKeyDown}
    >
      <span className="deck-rail__track" aria-hidden>
        <span className="deck-rail__fill" />
      </span>
      <span className="deck-rail__thumb" aria-hidden />
    </div>
  );
}
