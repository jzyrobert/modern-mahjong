import { describe, expect, test } from 'vitest';
import { resolveDiscardTap } from './confirmDiscard';

describe('resolveDiscardTap', () => {
  test('discards immediately on first tap when confirmDiscard is false', () => {
    expect(resolveDiscardTap(false, null, 42)).toEqual({
      action: 'discard',
      nextSelectedId: null,
    });
    expect(resolveDiscardTap(false, 99, 42)).toEqual({
      action: 'discard',
      nextSelectedId: null,
    });
  });

  test('first tap selects and raises the tile when confirmDiscard is true', () => {
    expect(resolveDiscardTap(true, null, 42)).toEqual({
      action: 'select',
      nextSelectedId: 42,
    });
  });

  test('tapping a different tile switches selection without discarding', () => {
    expect(resolveDiscardTap(true, 42, 77)).toEqual({
      action: 'select',
      nextSelectedId: 77,
    });
  });

  test('tapping the already-selected tile confirms the discard and clears selection', () => {
    expect(resolveDiscardTap(true, 42, 42)).toEqual({
      action: 'discard',
      nextSelectedId: null,
    });
  });
});
