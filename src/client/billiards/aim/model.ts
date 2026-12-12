/**
 * The value model of aiming: a bearing and a power.
 *
 * The aim pad, the strike button and the sightline all read and nudge these
 * the same way; keeping the conversions here means they are tested once.
 */

/** Shot speeds the widgets map onto, matching the engine's usable range (m/s). */
export const MIN_SPEED = 0.2;
export const MAX_SPEED = 6;

/** Keyboard increments, shared so every control nudges by the same amount. */
export const STEP = {
  directionDeg: 1,
  coarseDirectionDeg: 15,
  power: 0.02,
  coarsePower: 0.1,
} as const;

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function speedToPower(speed: number): number {
  return clamp01((speed - MIN_SPEED) / (MAX_SPEED - MIN_SPEED));
}

export function powerToSpeed(power: number): number {
  return MIN_SPEED + clamp01(power) * (MAX_SPEED - MIN_SPEED);
}

const LOW_COLOR = '#63d2a4';
const MID_COLOR = '#f2c14e';
const HIGH_COLOR = '#e8623c';

/** Shared power ramp, so the rail, the strike button and the sightline read alike. */
export function powerColor(power: number): string {
  if (power < 0.4) return LOW_COLOR;
  if (power < 0.75) return MID_COLOR;
  return HIGH_COLOR;
}

/** Degrees, normalised to (-180, 180]. */
export function normaliseDeg(deg: number): number {
  const wrapped = ((((deg + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 ? 180 : wrapped;
}

/**
 * The bearing (degrees, table convention: counter-clockwise, 0 = +x) of a
 * screen point seen from a screen centre. Screen y grows downward.
 */
export function screenBearingDeg(
  centre: { x: number; y: number },
  point: { x: number; y: number },
): number {
  return (Math.atan2(centre.y - point.y, point.x - centre.x) * 180) / Math.PI;
}

/** The shortest signed turn from bearing `from` to bearing `to`, in (-180, 180]. */
export function turnDeg(from: number, to: number): number {
  return normaliseDeg(to - from);
}

interface Point {
  x: number;
  y: number;
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The aim pad is one circle with two parts: an outer wheel that turns the
 * direction, and a hub inside it that sets the power. The wheel begins at
 * this share of the circle's radius.
 */
const AIM_WHEEL_INNER = 0.62;

/**
 * Closer to the centre than this share of the radius, a finger's bearing
 * swings wildly for a tiny movement, so it does not turn the wheel.
 */
const TURN_DEAD_ZONE = 0.3;

export type AimZone = 'wheel' | 'hub';

const centreOf = (box: Box): Point => ({
  x: box.left + box.width / 2,
  y: box.top + box.height / 2,
});

/** Which part of the aim pad a press at `at` grabbed. */
export function aimZone(box: Box, at: Point): AimZone {
  const centre = centreOf(box);
  const r = Math.hypot(at.x - centre.x, at.y - centre.y) / (box.width / 2);
  return r >= AIM_WHEEL_INNER ? 'wheel' : 'hub';
}

/** The bearing of `at` seen from the pad's centre. */
export function aimBearingDeg(box: Box, at: Point): number {
  return screenBearingDeg(centreOf(box), at);
}

/**
 * How far a finger has turned the wheel, summed move by move so a long
 * drag can go round more than once. `last` is null while the finger is in
 * the dead zone around the centre (and before the first point).
 */
export interface WheelTurn {
  last: number | null;
  totalDeg: number;
}

export const WHEEL_TURN_START: WheelTurn = { last: null, totalDeg: 0 };

export function trackWheelTurn(turn: WheelTurn, box: Box, at: Point): WheelTurn {
  const centre = centreOf(box);
  const r = Math.hypot(at.x - centre.x, at.y - centre.y) / (box.width / 2);
  if (r < TURN_DEAD_ZONE) return { last: null, totalDeg: turn.totalDeg };
  const bearing = screenBearingDeg(centre, at);
  return {
    last: bearing,
    totalDeg: turn.last === null ? turn.totalDeg : turn.totalDeg + turnDeg(turn.last, bearing),
  };
}

/**
 * Power after dragging the hub from `fromY` to `toY` (screen y grows
 * down): up is harder, and `span` px of travel (times `gain`) covers the
 * whole range.
 */
export function dragPower(
  start: number,
  fromY: number,
  toY: number,
  span: number,
  gain = 1,
): number {
  return clamp01(start + ((fromY - toY) / Math.max(1, span)) * gain);
}
