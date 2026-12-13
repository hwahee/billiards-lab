import { describe, expect, test } from 'bun:test';

import {
  CAROM_TABLE,
  DEFAULT_PARAMS,
  identityQuat,
  SIM_DT,
  stepPhysics,
  strike,
  type BallState,
} from '@shared/billiards/physics';

import {
  boxOffsetToPadPoint,
  clampToPad,
  dragToPadDelta,
  nudgePadPoint,
  PAD_FACE_SPAN,
  padPointToSpin,
  SPIN_LIMIT,
  spinToPadPoint,
  swerveFor,
} from './model';

describe('pad point ↔ spin', () => {
  test('the centre is no spin', () => {
    expect(padPointToSpin({ x: 0, y: 0 })).toEqual({ topspin: 0, sidespin: 0 });
  });

  test('up is follow, down is draw', () => {
    expect(padPointToSpin({ x: 0, y: 1 })).toEqual({ topspin: SPIN_LIMIT, sidespin: 0 });
    expect(padPointToSpin({ x: 0, y: -0.5 })).toEqual({ topspin: -125, sidespin: 0 });
  });

  test('left of the centre is left side spin (positive sidespin)', () => {
    expect(padPointToSpin({ x: -1, y: 0 })).toEqual({ topspin: 0, sidespin: SPIN_LIMIT });
    expect(padPointToSpin({ x: 0.4, y: 0 })).toEqual({ topspin: 0, sidespin: -100 });
  });

  test('the pad is square: its corners are full follow and full side at once', () => {
    expect(padPointToSpin({ x: -1, y: 1 })).toEqual({ topspin: SPIN_LIMIT, sidespin: SPIN_LIMIT });
    expect(spinToPadPoint({ topspin: -SPIN_LIMIT, sidespin: -SPIN_LIMIT })).toEqual({
      x: 1,
      y: -1,
    });
  });

  test('points off the pad are pulled onto its edge, per axis', () => {
    expect(clampToPad({ x: 3, y: -0.5 })).toEqual({ x: 1, y: -0.5 });
    expect(padPointToSpin({ x: 3, y: 4 })).toEqual({ topspin: SPIN_LIMIT, sidespin: -SPIN_LIMIT });
  });

  test('round-trips through the drawn point', () => {
    for (const spin of [
      { topspin: 120, sidespin: -40 },
      { topspin: -200, sidespin: 100 },
      { topspin: SPIN_LIMIT, sidespin: SPIN_LIMIT },
      { topspin: 0, sidespin: 0 },
    ]) {
      expect(padPointToSpin(spinToPadPoint(spin))).toEqual(spin);
    }
  });
});

describe('pointer and keyboard', () => {
  test('box offsets map with screen y flipped, labels margin counting as the edge', () => {
    expect(boxOffsetToPadPoint(50, 50, 100, 100)).toEqual({ x: 0, y: 0 });
    expect(boxOffsetToPadPoint(50, 50 - 50 * PAD_FACE_SPAN, 100, 100)).toEqual({ x: 0, y: 1 });
    expect(boxOffsetToPadPoint(100, 50, 100, 100)).toEqual({ x: 1, y: 0 });
    expect(boxOffsetToPadPoint(0, 100, 100, 100)).toEqual({ x: -1, y: -1 });
  });

  test('an empty box is the centre', () => {
    expect(boxOffsetToPadPoint(5, 5, 0, 0)).toEqual({ x: 0, y: 0 });
    expect(dragToPadDelta(5, 5, 0, 0, 1)).toEqual({ x: 0, y: 0 });
  });

  test('a drag across the face is the whole pad; gain scales it', () => {
    const face = 100 * PAD_FACE_SPAN;
    expect(dragToPadDelta(face, 0, 100, 100, 1).x).toBeCloseTo(2, 12);
    expect(dragToPadDelta(0, face / 2, 100, 100, 0.25).y).toBeCloseTo(-0.25, 12);
  });

  test('nudges stay on the pad', () => {
    expect(nudgePadPoint({ x: 0, y: 0 }, 0, 0.25)).toEqual({ x: 0, y: 0.25 });
    expect(nudgePadPoint({ x: 0.9, y: 1 }, 0.25, 0.25)).toEqual({ x: 1, y: 1 });
  });
});

describe('swerve', () => {
  /** Lateral offset (m, + = left of travel) after a 1.5 m/s shot along +x. */
  const sideways = (topspin: number, sidespin: number) => {
    const ball: BallState = {
      id: 'cue',
      position: { x: -1.2, y: 0 },
      velocity: { x: 0, y: 0 },
      spin: { x: 0, y: 0, z: 0 },
      orientation: identityQuat(),
    };
    strike(ball, {
      speed: 1.5,
      directionRad: 0,
      topspin,
      sidespin,
      rollspin: swerveFor(sidespin),
    });
    // Mid-flight, well before any cushion.
    for (let i = 0; i < Math.round(0.6 / SIM_DT); i += 1) {
      stepPhysics([ball], CAROM_TABLE, DEFAULT_PARAMS, SIM_DT);
    }
    return ball.position.y;
  };

  test('swerve has the side spin’s sign', () => {
    expect(swerveFor(0)).toBe(0);
    expect(swerveFor(100)).toBeGreaterThan(0);
    expect(swerveFor(-100)).toBeLessThan(0);
  });

  test('left side spin bends the path left, right side spin right', () => {
    expect(sideways(0, 0)).toBeCloseTo(0, 6);
    expect(sideways(0, SPIN_LIMIT)).toBeGreaterThan(0.01);
    expect(sideways(0, -SPIN_LIMIT)).toBeLessThan(-0.01);
  });

  test('follow shortens the slide and with it the bend', () => {
    expect(sideways(200, SPIN_LIMIT)).toBeLessThan(sideways(0, SPIN_LIMIT));
  });
});
