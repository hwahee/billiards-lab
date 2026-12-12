/**
 * The aim pad of the shot deck: one circle that sets both direction and
 * power, in two parts.
 *
 *   - The outer **wheel** turns the direction (seen from above the table,
 *     0° = the table's +x, counter-clockwise). Grab it anywhere and turn:
 *     the direction turns by as much, it never jumps to the finger. A tap
 *     on the wheel points the shot that way.
 *   - The **hub** inside sets the power. Grab it and drag up for harder,
 *     down for softer; the circle's height covers the whole range. It shows
 *     the speed and fills from the bottom as power grows.
 *
 * Where the press lands decides which part it drives, for the whole press,
 * so turning never changes power and vice versa. Hold still first, then
 * drag (see ui/fine-drag): the wheel turns by a fifth, the hub by a quarter.
 * Keyboard: ←/→ turn (shift: 15°), ↑/↓ power (shift: 10 %), Home/End.
 */
import { useId, useRef, useState, type KeyboardEvent } from 'react';

import { TESTID } from '../../testing/testids';
import { fineDragClass, FINE_DRAG, useFineDrag } from '../ui';
import {
  aimBearingDeg,
  aimZone,
  clamp01,
  dragPower,
  normaliseDeg,
  powerColor,
  STEP,
  trackWheelTurn,
  WHEEL_TURN_START,
  type AimZone,
  type WheelTurn,
} from './model';

const TICKS = 24;
/** The wheel band in the 100×100 drawing: centre line radius and width. */
const WHEEL_R = 39.5;
const WHEEL_W = 17;
const HUB_R = 29;

interface Press {
  zone: AimZone;
  down: { x: number; y: number };
  directionDeg: number;
  power: number;
  turn: WheelTurn;
}

export function AimPad({
  directionDeg,
  power,
  speed,
  onChange,
  label,
  disabled,
  onFineChange,
}: {
  directionDeg: number;
  /** 0…1 */
  power: number;
  /** m/s, shown in the hub. */
  speed: number;
  onChange: (next: { directionDeg: number; power: number }) => void;
  label: string;
  disabled: boolean;
  onFineChange: (fine: boolean) => void;
}) {
  const clipId = useId();
  const press = useRef<Press | null>(null);
  const [zone, setZone] = useState<AimZone | null>(null);

  const drive = (
    at: { x: number; y: number },
    rect: DOMRect,
    turnGain: number,
    powerGain: number,
  ) => {
    const current = press.current;
    if (!current) return;
    if (current.zone === 'wheel') {
      current.turn = trackWheelTurn(current.turn, rect, at);
      onChange({
        directionDeg: normaliseDeg(current.directionDeg + current.turn.totalDeg * turnGain),
        power: current.power,
      });
    } else {
      onChange({
        directionDeg: current.directionDeg,
        power: dragPower(current.power, current.down.y, at.y, rect.height, powerGain),
      });
    }
  };

  const { mode, handlers } = useFineDrag<number>({
    enabled: !disabled,
    read: () => power,
    begin: (at, rect) => {
      const grabbed = aimZone(rect, at);
      press.current = {
        zone: grabbed,
        down: at,
        directionDeg,
        power,
        turn: trackWheelTurn(WHEEL_TURN_START, rect, at),
      };
      setZone(grabbed);
    },
    absolute: (at, rect) => drive(at, rect, 1, 1),
    fine: ({ to, rect }) => drive(to, rect, FINE_DRAG.dialGain, FINE_DRAG.gain),
    tap: (at, rect) => {
      if (press.current?.zone === 'wheel') {
        onChange({ directionDeg: normaliseDeg(aimBearingDeg(rect, at)), power });
      }
    },
    onFineChange,
  });
  const held = mode !== 'idle' ? zone : null;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const turn = event.shiftKey ? STEP.coarseDirectionDeg : STEP.directionDeg;
    const step = event.shiftKey ? STEP.coarsePower : STEP.power;
    let next = { directionDeg, power };
    if (event.key === 'ArrowLeft')
      next = { ...next, directionDeg: normaliseDeg(directionDeg + turn) };
    else if (event.key === 'ArrowRight')
      next = { ...next, directionDeg: normaliseDeg(directionDeg - turn) };
    else if (event.key === 'ArrowUp') next = { ...next, power: clamp01(power + step) };
    else if (event.key === 'ArrowDown') next = { ...next, power: clamp01(power - step) };
    else if (event.key === 'Home') next = { ...next, power: 0 };
    else if (event.key === 'End') next = { ...next, power: 1 };
    else return;
    event.preventDefault();
    onChange(next);
  };

  const rad = (directionDeg * Math.PI) / 180;
  const colour = powerColor(power);
  const fill = HUB_R * 2 * power;
  const className = [
    fineDragClass('aim-pad', mode),
    held === 'wheel' ? 'aim-pad--wheel' : held === 'hub' ? 'aim-pad--hub' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="aim-pad__frame">
      <div
        className={className}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-disabled={disabled || undefined}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(power * 100)}
        aria-valuetext={`${Math.round(directionDeg)}°, ${speed.toFixed(1)} m/s`}
        data-testid={TESTID.billiards.deckAim}
        {...handlers}
        onKeyDown={onKeyDown}
      >
        <svg viewBox="0 0 100 100" aria-hidden focusable="false">
          <circle className="aim-pad__wheel" cx="50" cy="50" r={WHEEL_R} strokeWidth={WHEEL_W} />
          {/* The ticks turn with the direction, so turning feels like turning. */}
          {Array.from({ length: TICKS }, (_, i) => {
            const a = rad + (i / TICKS) * Math.PI * 2;
            const major = i % 6 === 0;
            return (
              <line
                key={i}
                className={major ? 'aim-pad__tick aim-pad__tick--major' : 'aim-pad__tick'}
                x1={50 + Math.cos(a) * (WHEEL_R - 6)}
                y1={50 - Math.sin(a) * (WHEEL_R - 6)}
                x2={50 + Math.cos(a) * (WHEEL_R + 6)}
                y2={50 - Math.sin(a) * (WHEEL_R + 6)}
              />
            );
          })}
          <circle
            className="aim-pad__marker"
            cx={50 + Math.cos(rad) * WHEEL_R}
            cy={50 - Math.sin(rad) * WHEEL_R}
            r="5.6"
            style={{ fill: colour }}
          />
          <clipPath id={clipId}>
            <circle cx="50" cy="50" r={HUB_R - 0.6} />
          </clipPath>
          <circle className="aim-pad__hub" cx="50" cy="50" r={HUB_R} />
          <rect
            className="aim-pad__fill"
            x={50 - HUB_R}
            y={50 + HUB_R - fill}
            width={HUB_R * 2}
            height={fill}
            clipPath={`url(#${clipId})`}
            style={{ fill: colour }}
          />
          <path className="aim-pad__arrows" d="M45 31.5L50 26.5L55 31.5M45 68.5L50 73.5L55 68.5" />
          <text className="aim-pad__speed" x="50" y="53.5">
            {speed.toFixed(1)}
          </text>
          <text className="aim-pad__unit" x="50" y="61.5">
            m/s
          </text>
        </svg>
      </div>
      {/* The finger covers the hub's number while it drags; repeat it above. */}
      {held === 'hub' && <span className="aim-pad__bubble">{speed.toFixed(1)} m/s</span>}
    </div>
  );
}
