import { describe, expect, test } from 'bun:test';

import { createTableState, fitsVariant } from './table-state';

describe('table state', () => {
  test('is tagged with the table its variant is played on', () => {
    expect(createTableState('carom').table).toBe('carom');
    expect(createTableState('pool').table).toBe('pocket');
    expect(createTableState('pool').game.balls).toHaveLength(16);
  });

  test('fits only the variants played on the same table', () => {
    expect(fitsVariant(createTableState('carom'), 'carom')).toBe(true);
    expect(fitsVariant(createTableState('pool'), 'pool')).toBe(true);
    expect(fitsVariant(createTableState('pool'), 'carom')).toBe(false);
    expect(fitsVariant(createTableState('carom'), 'pool')).toBe(false);
  });

  test('is plain JSON data', () => {
    const state = createTableState('pool');
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });
});
