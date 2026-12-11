/**
 * Spin, set in the view: a cue-ball hit-point pad and a curve track, on the
 * HUD layer's bottom-left anchor.
 *
 * Direction and power are already set in the view by the aim scheme and
 * the shot is taken with the in-scene Strike; this is the third and last
 * thing a shot needs, so nothing about taking a shot is ever more than a
 * touch away from the table. Every change goes straight to the shot, so the
 * prediction overlay redraws while the finger moves.
 *
 *   - The PAD is the cue ball's face seen from behind the cue: touch or drag
 *     where the tip should meet the ball. Above the centre is follow, below
 *     is draw, either side is english. Double-tap (or the reset button)
 *     returns to the centre.
 *   - The CURVE track bends the ball while it slides: further left curves
 *     further left.
 *
 * Like the screen-HUD aim scheme this is ordinary DOM, so both controls are
 * focusable ARIA sliders: arrows nudge, shift+arrows jump, Home/0 centre.
 * The HUD layer is transparent to the pointer outside its panels, so the
 * table underneath keeps orbiting and dragging everywhere else.
 */
import { RotateCcw } from 'lucide-react';
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';

import { useI18n } from '../../i18n/locale-context';
import { TESTID } from '../../testing/testids';
import { Button } from '../../ui/button';
import type { ShotSettings } from '../config';
import { HudPanel } from '../ui';
import {
  boxOffsetToPadPoint,
  CURVE_LIMIT,
  curveToTrack,
  nudgePadPoint,
  padPointToSpin,
  SPIN_LIMIT,
  SPIN_STEP,
  spinToPadPoint,
  trackToCurve,
  type FaceSpin,
} from './model';

type Translate = ReturnType<typeof useI18n>['t'];

/** "Follow 120, left english 40" — the pad's value in words, for screen readers. */
function describeFace(t: Translate, { topspin, sidespin }: FaceSpin): string {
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

function describeCurve(t: Translate, rollspin: number): string {
  if (rollspin === 0) return t('billiards.spin.curveNone');
  return t(rollspin > 0 ? 'billiards.spin.curveLeft' : 'billiards.spin.curveRight', {
    value: Math.abs(rollspin),
  });
}

/** Compact visual readout: an arrow for direction, the rad/s for size. */
function arrow(value: number, positive: string, negative: string): string {
  return `${value > 0 ? positive : negative}${Math.abs(value)}`;
}

/** Captures the pointer and reports positions relative to the element's box. */
function pointerHandlers(
  apply: (offsetX: number, offsetY: number, width: number, height: number) => void,
) {
  const fromEvent = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    apply(event.clientX - rect.left, event.clientY - rect.top, rect.width, rect.height);
  };
  return {
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      fromEvent(event);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) fromEvent(event);
    },
  };
}

function HitPointPad({
  spin,
  onChange,
  label,
  valueText,
}: {
  spin: FaceSpin;
  onChange: (spin: FaceSpin) => void;
  label: string;
  valueText: string;
}) {
  const point = spinToPadPoint(spin);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? SPIN_STEP.coarse : SPIN_STEP.fine;
    const nudge = (dx: number, dy: number) =>
      onChange(padPointToSpin(nudgePadPoint(point, dx, dy)));
    if (event.key === 'ArrowUp') nudge(0, step);
    else if (event.key === 'ArrowDown') nudge(0, -step);
    else if (event.key === 'ArrowLeft') nudge(-step, 0);
    else if (event.key === 'ArrowRight') nudge(step, 0);
    else if (event.key === 'Home' || event.key === '0') onChange({ topspin: 0, sidespin: 0 });
    else return;
    event.preventDefault();
  };

  // The marker: where the cue tip meets the ball (pad y is up, SVG y down).
  const mx = 50 + point.x * 40;
  const my = 50 - point.y * 40;

  return (
    <div
      className="spin-hud__pad"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={-SPIN_LIMIT}
      aria-valuemax={SPIN_LIMIT}
      aria-valuenow={spin.topspin}
      aria-valuetext={valueText}
      data-testid={TESTID.billiards.spinPad}
      {...pointerHandlers((x, y, width, height) =>
        onChange(padPointToSpin(boxOffsetToPadPoint(x, y, width, height))),
      )}
      onDoubleClick={() => onChange({ topspin: 0, sidespin: 0 })}
      onKeyDown={onKeyDown}
    >
      <svg viewBox="0 0 100 100" aria-hidden focusable="false">
        <circle className="spin-hud__face" cx="50" cy="50" r="40" />
        <circle className="spin-hud__guide" cx="50" cy="50" r="20" />
        <line className="spin-hud__guide" x1="50" y1="12" x2="50" y2="88" />
        <line className="spin-hud__guide" x1="12" y1="50" x2="88" y2="50" />
        <line className="spin-hud__offset" x1="50" y1="50" x2={mx} y2={my} />
        <circle className="spin-hud__tip" cx={mx} cy={my} r="7" />
      </svg>
    </div>
  );
}

function CurveTrack({
  rollspin,
  onChange,
  label,
  valueText,
}: {
  rollspin: number;
  onChange: (rollspin: number) => void;
  label: string;
  valueText: string;
}) {
  const position = curveToTrack(rollspin);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? SPIN_STEP.coarse : SPIN_STEP.fine;
    // In track units (0…1 spans the whole range), so halve the pad's step.
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown')
      onChange(trackToCurve(position - step / 2));
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp')
      onChange(trackToCurve(position + step / 2));
    else if (event.key === 'Home' || event.key === '0') onChange(0);
    else return;
    event.preventDefault();
  };

  return (
    <div
      className="spin-hud__curve"
      role="slider"
      tabIndex={0}
      aria-label={label}
      // Announced as "how far right": the track's left end is +CURVE_LIMIT.
      aria-valuemin={-CURVE_LIMIT}
      aria-valuemax={CURVE_LIMIT}
      aria-valuenow={-rollspin}
      aria-valuetext={valueText}
      data-testid={TESTID.billiards.spinCurve}
      {...pointerHandlers((x, _y, width) => {
        if (width > 0) onChange(trackToCurve(x / width));
      })}
      onDoubleClick={() => onChange(0)}
      onKeyDown={onKeyDown}
    >
      <div className="spin-hud__curve-track" aria-hidden>
        <span className="spin-hud__curve-mid" />
        <span className="spin-hud__curve-thumb" style={{ left: `${position * 100}%` }} />
      </div>
    </div>
  );
}

/** The panel. Mount it only while a shot can be taken (activeAimCue). */
export function SpinHud({
  shot,
  onShotChange,
}: {
  shot: ShotSettings;
  onShotChange: (shot: ShotSettings) => void;
}) {
  const { t } = useI18n();
  const face: FaceSpin = { topspin: shot.topspin, sidespin: shot.sidespin };
  const faceText = describeFace(t, face);
  const curveText = describeCurve(t, shot.rollspin);
  const spinning = shot.topspin !== 0 || shot.sidespin !== 0 || shot.rollspin !== 0;
  // One short line per non-zero component, so it fits beside the reset button.
  const readout = [
    shot.topspin !== 0 && arrow(shot.topspin, '↑', '↓'),
    shot.sidespin !== 0 && arrow(shot.sidespin, '←', '→'),
    shot.rollspin !== 0 && arrow(shot.rollspin, '↶', '↷'),
  ].filter((line) => line !== false);

  return (
    <HudPanel anchor="bottom-left" testId={TESTID.billiards.spinHud} className="spin-hud">
      <HitPointPad
        spin={face}
        label={t('billiards.spin.pad')}
        valueText={faceText}
        onChange={(next) => onShotChange({ ...shot, ...next })}
      />
      <div className="spin-hud__side">
        <span className="spin-hud__caption" aria-hidden>
          {t('billiards.spin.curve')}
        </span>
        <CurveTrack
          rollspin={shot.rollspin}
          label={t('billiards.spin.curve')}
          valueText={curveText}
          onChange={(rollspin) => onShotChange({ ...shot, rollspin })}
        />
        <div className="spin-hud__footer">
          <p className="spin-hud__readout" aria-hidden>
            {readout.length === 0 ? (
              <span>·</span>
            ) : (
              readout.map((line) => <span key={line}>{line}</span>)
            )}
          </p>
          <Button
            variant="secondary"
            testId={TESTID.billiards.spinReset}
            onClick={() => onShotChange({ ...shot, topspin: 0, sidespin: 0, rollspin: 0 })}
            disabled={!spinning}
            aria-label={t('billiards.spin.reset')}
            title={t('billiards.spin.reset')}
          >
            <RotateCcw aria-hidden size="1.1em" />
          </Button>
        </div>
      </div>
    </HudPanel>
  );
}
