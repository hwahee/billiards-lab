/**
 * The value model of aiming: a bearing and a power.
 *
 * The direction dial, the power rail, the strike button and the sightline
 * all read and nudge these the same way; keeping the conversions here means
 * they are tested once.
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
