/**
 * The value model of the spin pad.
 *
 * Spin is set on one square pad, the way a player thinks about it: up is
 * follow (topspin), down is draw (backspin), left and right are side spin.
 * The pad is square on purpose — every corner is reachable, so full follow
 * and full side combine — and points outside it are pulled back onto its
 * edge.
 *
 * Side spin also bends the path: a ball struck off-centre swerves while it
 * slides. The engine already curves a sliding ball that spins around its
 * travel axis (rollspin, see physics.ts), so the shot couples a fixed share
 * of the side spin into rollspin (`SWERVE_RATIO`). How far the ball bends
 * then follows from the engine itself: follow shortens the sliding phase and
 * with it the bend, draw lengthens both.
 *
 * Everything here is a pure conversion, tested once, so the pad's painter,
 * its pointer handling and its keyboard handling cannot disagree.
 */

/** Largest |topspin| and |sidespin| the pad reaches (rad/s). */
export const SPIN_LIMIT = 250;

/**
 * Share of the side spin that becomes swerve (rollspin per sidespin). At
 * 1.5 m/s with full left spin the ball bends about 33 cm over its first
 * metre without follow, about 8 cm with follow 200.
 */
const SWERVE_RATIO = 0.2;

/**
 * Keyboard increments in pad units (1 = the pad's edge): 10 and 50 rad/s,
 * whole numbers so repeated presses don't accumulate rounding.
 */
export const SPIN_STEP = { fine: 0.04, coarse: 0.2 } as const;

/**
 * The share of the pad's box the face spans; the margin around it holds the
 * follow/draw/left/right labels, so a finger on a label still means "the
 * edge".
 */
export const PAD_FACE_SPAN = 0.84;

/** A point on the pad: x to the right, y UP, the pad's edges at ±1. */
export interface PadPoint {
  x: number;
  y: number;
}

export interface FaceSpin {
  /** rad/s; > 0 follow, < 0 draw. */
  topspin: number;
  /** rad/s; > 0 left side spin (bends left of travel), < 0 right. */
  sidespin: number;
}

const clampUnit = (value: number) => Math.min(1, Math.max(-1, value));

/** Pulls a point outside the square back onto its edge. */
export function clampToPad({ x, y }: PadPoint): PadPoint {
  return { x: clampUnit(x), y: clampUnit(y) };
}

/**
 * Where on the pad → the spin it puts on. Left of centre is left side spin,
 * which the engine counts as positive sidespin. Rounded to whole rad/s so a
 * resting finger doesn't jitter the preview.
 */
export function padPointToSpin(point: PadPoint): FaceSpin {
  const { x, y } = clampToPad(point);
  return {
    topspin: Math.round(y * SPIN_LIMIT) || 0,
    sidespin: Math.round(-x * SPIN_LIMIT) || 0,
  };
}

/** The spin → where on the pad it is drawn. */
export function spinToPadPoint({ topspin, sidespin }: FaceSpin): PadPoint {
  return clampToPad({ x: -sidespin / SPIN_LIMIT, y: topspin / SPIN_LIMIT });
}

/** The swerve (rollspin, rad/s) that goes with a side spin: same sign, same side. */
export function swerveFor(sidespin: number): number {
  return sidespin * SWERVE_RATIO;
}

/**
 * A pointer position inside the pad's box → a pad point. `width`/`height`
 * are the box's size, (offsetX, offsetY) the pointer from its top-left;
 * screen y grows downward, pad y upward.
 */
export function boxOffsetToPadPoint(
  offsetX: number,
  offsetY: number,
  width: number,
  height: number,
): PadPoint {
  const halfX = (width * PAD_FACE_SPAN) / 2;
  const halfY = (height * PAD_FACE_SPAN) / 2;
  if (halfX <= 0 || halfY <= 0) return { x: 0, y: 0 };
  return clampToPad({
    x: (offsetX - width / 2) / halfX,
    y: (height / 2 - offsetY) / halfY,
  });
}

/**
 * A drag of (dx, dy) screen pixels on a box `width` × `height` → the same
 * drag in pad units, scaled by `gain` (1 = the face follows the finger;
 * fine adjustment uses less).
 */
export function dragToPadDelta(
  dx: number,
  dy: number,
  width: number,
  height: number,
  gain: number,
): PadPoint {
  const halfX = (width * PAD_FACE_SPAN) / 2;
  const halfY = (height * PAD_FACE_SPAN) / 2;
  if (halfX <= 0 || halfY <= 0) return { x: 0, y: 0 };
  return { x: (dx / halfX) * gain, y: (-dy / halfY) * gain };
}

/** Moves the point by (dx, dy) pad units, staying on the pad. */
export function nudgePadPoint(point: PadPoint, dx: number, dy: number): PadPoint {
  return clampToPad({ x: point.x + dx, y: point.y + dy });
}
