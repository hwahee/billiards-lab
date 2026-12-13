import { describe, expect, test } from 'bun:test';

import { fineDragClass, FINE_DRAG, modeAfterHold, modeAfterMove } from './fine-drag';

describe('fine drag modes', () => {
  test('moving within the slop keeps waiting', () => {
    expect(modeAfterMove('waiting', 0)).toBe('waiting');
    expect(modeAfterMove('waiting', FINE_DRAG.slopPx - 0.5)).toBe('waiting');
  });

  test('moving past the slop before the hold is an absolute drag', () => {
    expect(modeAfterMove('waiting', FINE_DRAG.slopPx)).toBe('absolute');
  });

  test('holding still first is a fine drag, and moving no longer changes that', () => {
    const fine = modeAfterHold('waiting');
    expect(fine).toBe('fine');
    expect(modeAfterMove(fine, 200)).toBe('fine');
  });

  test('the hold does nothing once a drag has begun', () => {
    expect(modeAfterHold('absolute')).toBe('absolute');
    expect(modeAfterHold('idle')).toBe('idle');
  });

  test('fine moves are a fraction of the drag', () => {
    expect(FINE_DRAG.gain).toBeGreaterThan(0);
    expect(FINE_DRAG.gain).toBeLessThan(1);
    expect(FINE_DRAG.dialGain).toBeLessThan(1);
  });

  test('class names follow the mode', () => {
    expect(fineDragClass('pad', 'idle')).toBe('pad');
    expect(fineDragClass('pad', 'absolute')).toBe('pad');
    expect(fineDragClass('pad', 'waiting')).toBe('pad pad--pressed');
    expect(fineDragClass('pad', 'fine')).toBe('pad pad--fine');
  });
});
