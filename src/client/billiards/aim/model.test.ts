import { describe, expect, test } from 'bun:test';

import {
  aimZone,
  clamp01,
  dragPower,
  MAX_SPEED,
  MIN_SPEED,
  normaliseDeg,
  powerColor,
  powerToSpeed,
  screenBearingDeg,
  speedToPower,
  trackWheelTurn,
  turnDeg,
  WHEEL_TURN_START,
} from './model';

describe('power ↔ speed', () => {
  test('round-trips across the usable range', () => {
    for (const speed of [MIN_SPEED, 1, 2.5, 4, MAX_SPEED]) {
      expect(powerToSpeed(speedToPower(speed))).toBeCloseTo(speed, 9);
    }
  });

  test('clamps out-of-range input to the endpoints', () => {
    expect(speedToPower(-5)).toBe(0);
    expect(speedToPower(999)).toBe(1);
    expect(powerToSpeed(-1)).toBeCloseTo(MIN_SPEED, 9);
    expect(powerToSpeed(2)).toBeCloseTo(MAX_SPEED, 9);
  });

  test('clamp01 keeps values inside the unit interval', () => {
    expect(clamp01(-0.2)).toBe(0);
    expect(clamp01(0.35)).toBe(0.35);
    expect(clamp01(4)).toBe(1);
  });
});

describe('powerColor', () => {
  test('ramps through three bands and is stable within each', () => {
    expect(powerColor(0)).toBe(powerColor(0.39));
    expect(powerColor(0.4)).toBe(powerColor(0.74));
    expect(powerColor(0.75)).toBe(powerColor(1));
    expect(new Set([powerColor(0), powerColor(0.5), powerColor(1)]).size).toBe(3);
  });
});

describe('normaliseDeg', () => {
  test('wraps into (-180, 180]', () => {
    expect(normaliseDeg(0)).toBe(0);
    expect(normaliseDeg(190)).toBeCloseTo(-170, 9);
    expect(normaliseDeg(-190)).toBeCloseTo(170, 9);
    expect(normaliseDeg(540)).toBeCloseTo(180, 9);
    expect(normaliseDeg(405)).toBeCloseTo(45, 9);
  });
});

describe('screen bearings', () => {
  test('screen y grows down, bearings grow counter-clockwise', () => {
    const centre = { x: 50, y: 50 };
    expect(screenBearingDeg(centre, { x: 90, y: 50 })).toBeCloseTo(0, 9);
    expect(screenBearingDeg(centre, { x: 50, y: 10 })).toBeCloseTo(90, 9);
    expect(screenBearingDeg(centre, { x: 50, y: 90 })).toBeCloseTo(-90, 9);
  });

  test('turns take the short way across ±180°', () => {
    expect(turnDeg(170, -170)).toBeCloseTo(20, 9);
    expect(turnDeg(-170, 170)).toBeCloseTo(-20, 9);
    expect(turnDeg(10, 40)).toBeCloseTo(30, 9);
  });
});

describe('aim pad', () => {
  const box = { left: 0, top: 0, width: 100, height: 100 };

  test('the outer band is the wheel, the inside is the hub', () => {
    expect(aimZone(box, { x: 50, y: 50 })).toBe('hub');
    expect(aimZone(box, { x: 50, y: 25 })).toBe('hub');
    expect(aimZone(box, { x: 50, y: 15 })).toBe('wheel');
    expect(aimZone(box, { x: 98, y: 50 })).toBe('wheel');
  });

  test('turning the wheel sums the turn, past half a turn and beyond', () => {
    let turn = trackWheelTurn(WHEEL_TURN_START, box, { x: 90, y: 50 }); // 0°
    for (const deg of [60, 120, 180, 240, 300, 360, 400]) {
      const a = (deg * Math.PI) / 180;
      turn = trackWheelTurn(turn, box, { x: 50 + Math.cos(a) * 40, y: 50 - Math.sin(a) * 40 });
    }
    expect(turn.totalDeg).toBeCloseTo(400, 6);
  });

  test('crossing the centre does not flip the direction', () => {
    let turn = trackWheelTurn(WHEEL_TURN_START, box, { x: 90, y: 50 });
    turn = trackWheelTurn(turn, box, { x: 52, y: 50 }); // dead zone
    expect(turn.last).toBeNull();
    turn = trackWheelTurn(turn, box, { x: 10, y: 50 }); // opposite side
    expect(turn.totalDeg).toBe(0);
  });

  test('dragging the hub up is harder, down is softer, and it clamps', () => {
    expect(dragPower(0.5, 100, 50, 100)).toBeCloseTo(1, 9);
    expect(dragPower(0.5, 100, 125, 100)).toBeCloseTo(0.25, 9);
    expect(dragPower(0.5, 100, 125, 100, 0.25)).toBeCloseTo(0.4375, 9);
    expect(dragPower(0.9, 100, 0, 100)).toBe(1);
    expect(dragPower(0.1, 0, 100, 100)).toBe(0);
  });
});
