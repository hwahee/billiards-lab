/**
 * The value model of the in-view spin controls.
 *
 * Spin is set the way a player thinks about it: WHERE ON THE CUE BALL the
 * cue tip meets it. The hit-point pad is the ball's face seen from behind
 * the cue — above the centre is follow (topspin), below is draw (backspin),
 * left or right of it is side (english). The contact point must lie on the
 * ball, so the pad is a disc: points outside it are pulled back onto its
 * edge. Curve (roll spin around the travel axis) has no place on the face
 * and gets its own left/right control.
 *
 * Everything here is a pure conversion, tested once, so the pad's painter,
 * its pointer handling and its keyboard handling cannot disagree.
 */

/** Largest |topspin| and |sidespin| the pad reaches (rad/s) — the old sliders' range. */
export const SPIN_LIMIT = 250;
/** Largest |rollspin| the curve control reaches (rad/s). */
export const CURVE_LIMIT = 250;

/**
 * Keyboard increments in pad units (1 = the ball's edge): 10 and 50 rad/s,
 * whole numbers so repeated presses don't accumulate rounding.
 */
export const SPIN_STEP = { fine: 0.04, coarse: 0.2 } as const;

/** A point on the pad: x to the right, y UP, the ball's edge at radius 1. */
export interface PadPoint {
  x: number;
  y: number;
}

export interface FaceSpin {
  /** rad/s; > 0 follow, < 0 draw. */
  topspin: number;
  /** rad/s; > 0 left english (bends left of travel), < 0 right english. */
  sidespin: number;
}

/** Pulls a point outside the ball's face back onto its edge. */
export function clampToFace({ x, y }: PadPoint): PadPoint {
  const r = Math.hypot(x, y);
  return r > 1 ? { x: x / r, y: y / r } : { x, y };
}

/**
 * Where the cue meets the ball → the spin it puts on. Hitting left of
 * centre is left english, which the engine counts as positive sidespin.
 * Rounded to whole rad/s so a resting finger doesn't jitter the preview.
 */
export function padPointToSpin(point: PadPoint): FaceSpin {
  const { x, y } = clampToFace(point);
  return {
    topspin: Math.round(y * SPIN_LIMIT) || 0,
    sidespin: Math.round(-x * SPIN_LIMIT) || 0,
  };
}

/** The spin → where on the face it is drawn (clamped onto the face). */
export function spinToPadPoint({ topspin, sidespin }: FaceSpin): PadPoint {
  return clampToFace({ x: -sidespin / SPIN_LIMIT, y: topspin / SPIN_LIMIT });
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
  const radius = Math.min(width, height) / 2;
  if (radius <= 0) return { x: 0, y: 0 };
  return clampToFace({
    x: (offsetX - width / 2) / radius,
    y: (height / 2 - offsetY) / radius,
  });
}

/** Moves the hit point by (dx, dy) pad units, staying on the face. */
export function nudgePadPoint(point: PadPoint, dx: number, dy: number): PadPoint {
  return clampToFace({ x: point.x + dx, y: point.y + dy });
}

/**
 * Curve ↔ position on its track, 0 = far left … 1 = far right. The track
 * reads the way the ball bends: further left curves further left, which the
 * engine counts as positive roll spin.
 */
export function curveToTrack(rollspin: number): number {
  return Math.min(1, Math.max(0, 0.5 - rollspin / (2 * CURVE_LIMIT)));
}

export function trackToCurve(position: number): number {
  const clamped = Math.min(1, Math.max(0, position));
  return Math.round((0.5 - clamped) * 2 * CURVE_LIMIT) || 0;
}
