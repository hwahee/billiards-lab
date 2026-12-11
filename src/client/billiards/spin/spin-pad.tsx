/**
 * The spin pad: the shot deck's largest control, at its left end.
 *
 * A square face, cue-ball cream: up is follow, down is draw, left and right
 * are side spin (which also swerves the ball, see ./model). The pad needs
 * room because a point INSIDE it is picked, so nothing else shares its box —
 * the value is not printed beside it but floats above the finger while the
 * pad is held, and returning to the centre is a badge on its corner (shown
 * only while there is spin) or a double tap.
 *
 * Press and drag: the marker follows the finger; a tap sets it where the
 * finger is. Hold still first, then drag: the marker moves by a quarter of
 * the finger's travel. Keyboard: arrows by 10 rad/s, shift+arrows by 50,
 * Home/0 to the centre.
 */
import { RotateCcw } from 'lucide-react';
import type { KeyboardEvent } from 'react';

import { useI18n } from '../../i18n/locale-context';
import { TESTID } from '../../testing/testids';
import { fineDragClass, FINE_DRAG, useFineDrag } from '../ui';
import {
  boxOffsetToPadPoint,
  dragToPadDelta,
  nudgePadPoint,
  PAD_FACE_SPAN,
  padPointToSpin,
  SPIN_LIMIT,
  SPIN_STEP,
  spinToPadPoint,
  type FaceSpin,
  type PadPoint,
} from './model';

type Translate = ReturnType<typeof useI18n>['t'];

const NO_SPIN: FaceSpin = { topspin: 0, sidespin: 0 };

/** "Follow 120, left side spin 40" — for screen readers. */
function describeSpin(t: Translate, { topspin, sidespin }: FaceSpin): string {
  if (topspin === 0 && sidespin === 0) return t('billiards.spin.centre');
  const parts: string[] = [];
  if (topspin !== 0) {
    parts.push(
      t(topspin > 0 ? 'billiards.spin.follow' : 'billiards.spin.draw', {
        value: Math.abs(topspin),
      }),
    );
  }
  if (sidespin !== 0) {
    parts.push(
      t(sidespin > 0 ? 'billiards.spin.left' : 'billiards.spin.right', {
        value: Math.abs(sidespin),
      }),
    );
  }
  return parts.join(', ');
}

/** "Top 120 · L 40" — the bubble over the finger. */
function shortSpin(t: Translate, { topspin, sidespin }: FaceSpin): string {
  if (topspin === 0 && sidespin === 0) return t('billiards.spin.short.none');
  const parts: string[] = [];
  if (topspin !== 0) {
    parts.push(
      t(topspin > 0 ? 'billiards.spin.short.top' : 'billiards.spin.short.back', {
        value: Math.abs(topspin),
      }),
    );
  }
  if (sidespin !== 0) {
    parts.push(
      t(sidespin > 0 ? 'billiards.spin.short.left' : 'billiards.spin.short.right', {
        value: Math.abs(sidespin),
      }),
    );
  }
  return parts.join(' · ');
}

/** Where the face's edge is drawn, in the SVG's 0…100 box. */
const FACE_HALF = 50 * PAD_FACE_SPAN;

export function SpinPad({
  spin,
  onChange,
  disabled,
  onFineChange,
}: {
  spin: FaceSpin;
  onChange: (spin: FaceSpin) => void;
  disabled: boolean;
  onFineChange: (fine: boolean) => void;
}) {
  const { t } = useI18n();
  const point = spinToPadPoint(spin);

  const { mode, handlers } = useFineDrag<PadPoint>({
    enabled: !disabled,
    read: () => spinToPadPoint(spin),
    absolute: (at, rect) =>
      onChange(
        padPointToSpin(
          boxOffsetToPadPoint(at.x - rect.left, at.y - rect.top, rect.width, rect.height),
        ),
      ),
    fine: ({ start, from, to, rect }) => {
      const delta = dragToPadDelta(
        to.x - from.x,
        to.y - from.y,
        rect.width,
        rect.height,
        FINE_DRAG.gain,
      );
      onChange(padPointToSpin(nudgePadPoint(start, delta.x, delta.y)));
    },
    onFineChange,
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const step = event.shiftKey ? SPIN_STEP.coarse : SPIN_STEP.fine;
    const nudge = (dx: number, dy: number) =>
      onChange(padPointToSpin(nudgePadPoint(point, dx, dy)));
    if (event.key === 'ArrowUp') nudge(0, step);
    else if (event.key === 'ArrowDown') nudge(0, -step);
    else if (event.key === 'ArrowLeft') nudge(-step, 0);
    else if (event.key === 'ArrowRight') nudge(step, 0);
    else if (event.key === 'Home' || event.key === '0') onChange(NO_SPIN);
    else return;
    event.preventDefault();
  };

  // The marker, in the SVG's box (pad y is up, SVG y down).
  const mx = 50 + point.x * FACE_HALF;
  const my = 50 - point.y * FACE_HALF;
  const spinning = spin.topspin !== 0 || spin.sidespin !== 0;
  const held = mode !== 'idle';
  const lo = 50 - FACE_HALF;
  const hi = 50 + FACE_HALF;
  const third = FACE_HALF / 2;

  return (
    <div className="spin-pad">
      <div
        className={fineDragClass('spin-pad__face', mode)}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={t('billiards.spin.pad')}
        aria-disabled={disabled || undefined}
        aria-valuemin={-SPIN_LIMIT}
        aria-valuemax={SPIN_LIMIT}
        aria-valuenow={spin.topspin}
        aria-valuetext={describeSpin(t, spin)}
        data-testid={TESTID.billiards.spinPad}
        {...handlers}
        onDoubleClick={() => {
          if (!disabled) onChange(NO_SPIN);
        }}
        onKeyDown={onKeyDown}
      >
        <svg viewBox="0 0 100 100" aria-hidden focusable="false">
          <rect className="spin-pad__bg" x="1" y="1" width="98" height="98" rx="11" />
          <path
            className="spin-pad__grid spin-pad__grid--third"
            d={`M${50 - third} ${lo}V${hi}M${50 + third} ${lo}V${hi}M${lo} ${50 - third}H${hi}M${lo} ${50 + third}H${hi}`}
          />
          <path className="spin-pad__grid" d={`M50 ${lo}V${hi}M${lo} 50H${hi}`} />
          <text className="spin-pad__label" x="50" y="6.5" dominantBaseline="middle">
            {t('billiards.spin.label.top')}
          </text>
          <text className="spin-pad__label" x="50" y="94" dominantBaseline="middle">
            {t('billiards.spin.label.back')}
          </text>
          <text className="spin-pad__label" x="5" y="50" dominantBaseline="middle">
            {t('billiards.spin.label.left')}
          </text>
          <text className="spin-pad__label" x="95" y="50" dominantBaseline="middle">
            {t('billiards.spin.label.right')}
          </text>
          <line className="spin-pad__offset" x1="50" y1="50" x2={mx} y2={my} />
          <circle className="spin-pad__tip" cx={mx} cy={my} r="4.5" />
        </svg>
      </div>
      {held && (
        <span className="spin-pad__bubble" style={{ left: `${mx}%`, top: `${my}%` }} aria-hidden>
          {shortSpin(t, spin)}
        </span>
      )}
      {spinning && !disabled && (
        <button
          type="button"
          className="spin-pad__reset"
          onClick={() => onChange(NO_SPIN)}
          aria-label={t('billiards.spin.reset')}
          title={t('billiards.spin.reset')}
          data-testid={TESTID.billiards.spinReset}
        >
          <RotateCcw aria-hidden size={14} />
        </button>
      )}
    </div>
  );
}
