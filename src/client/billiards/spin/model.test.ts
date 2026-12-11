import { describe, expect, test } from 'bun:test';

import {
  boxOffsetToPadPoint,
  clampToFace,
  CURVE_LIMIT,
  curveToTrack,
  nudgePadPoint,
  padPointToSpin,
  SPIN_LIMIT,
  spinToPadPoint,
  trackToCurve,
} from './model';

describe('hit point ↔ spin', () => {
  test('the centre is no spin', () => {
    expect(padPointToSpin({ x: 0, y: 0 })).toEqual({ topspin: 0, sidespin: 0 });
  });

  test('above the centre is follow, below is draw', () => {
    expect(padPointToSpin({ x: 0, y: 1 })).toEqual({ topspin: SPIN_LIMIT, sidespin: 0 });
    expect(padPointToSpin({ x: 0, y: -0.5 })).toEqual({ topspin: -125, sidespin: 0 });
  });

  test('left of the centre is left english (positive sidespin)', () => {
    expect(padPointToSpin({ x: -1, y: 0 })).toEqual({ topspin: 0, sidespin: SPIN_LIMIT });
    expect(padPointToSpin({ x: 0.4, y: 0 })).toEqual({ topspin: 0, sidespin: -100 });
  });

  test('points off the ball are pulled onto its edge', () => {
    expect(clampToFace({ x: 3, y: 4 })).toEqual({ x: 0.6, y: 0.8 });
    expect(padPointToSpin({ x: 3, y: 4 })).toEqual({ topspin: 200, sidespin: -150 });
  });

  test('round-trips through the drawn point', () => {
    for (const spin of [
      { topspin: 120, sidespin: -40 },
      { topspin: -200, sidespin: 100 },
      { topspin: 0, sidespin: 0 },
    ]) {
      expect(padPointToSpin(spinToPadPoint(spin))).toEqual(spin);
    }
  });

  test('spin beyond the face (old slider corners) is drawn on the edge', () => {
    const point = spinToPadPoint({ topspin: SPIN_LIMIT, sidespin: SPIN_LIMIT });
    expect(Math.hypot(point.x, point.y)).toBeCloseTo(1, 12);
    expect(point.x).toBeLessThan(0);
    expect(point.y).toBeGreaterThan(0);
  });
});

describe('pointer and keyboard', () => {
  test('box offsets map with screen y flipped', () => {
    expect(boxOffsetToPadPoint(40, 40, 80, 80)).toEqual({ x: 0, y: 0 });
    expect(boxOffsetToPadPoint(40, 0, 80, 80)).toEqual({ x: 0, y: 1 });
    expect(boxOffsetToPadPoint(80, 40, 80, 80)).toEqual({ x: 1, y: 0 });
    // A corner of the box is off the ball.
    const corner = boxOffsetToPadPoint(0, 80, 80, 80);
    expect(Math.hypot(corner.x, corner.y)).toBeCloseTo(1, 12);
  });

  test('an empty box is the centre', () => {
    expect(boxOffsetToPadPoint(5, 5, 0, 0)).toEqual({ x: 0, y: 0 });
  });

  test('nudges stay on the face', () => {
    expect(nudgePadPoint({ x: 0, y: 0 }, 0, 0.25)).toEqual({ x: 0, y: 0.25 });
    const pushed = nudgePadPoint({ x: 0, y: 1 }, 0, 0.25);
    expect(pushed).toEqual({ x: 0, y: 1 });
  });
});

describe('curve track', () => {
  test('left of the middle curves left (positive roll spin)', () => {
    expect(curveToTrack(0)).toBe(0.5);
    expect(curveToTrack(CURVE_LIMIT)).toBe(0);
    expect(curveToTrack(-CURVE_LIMIT)).toBe(1);
    expect(trackToCurve(0)).toBe(CURVE_LIMIT);
    expect(trackToCurve(1)).toBe(-CURVE_LIMIT);
    expect(trackToCurve(0.5)).toBe(0);
  });

  test('clamps and round-trips', () => {
    expect(curveToTrack(10_000)).toBe(0);
    expect(trackToCurve(-3)).toBe(CURVE_LIMIT);
    for (const rollspin of [-180, -5, 0, 75, 250]) {
      expect(trackToCurve(curveToTrack(rollspin))).toBe(rollspin);
    }
  });
});
