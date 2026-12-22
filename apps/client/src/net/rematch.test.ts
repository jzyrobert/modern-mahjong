import { describe, expect, it } from 'vitest';
import { buildRematchAction } from './rematch';

describe('rematch helper', () => {
  it('builds a startHand wire action with resetMatch: true and dealer 0', () => {
    expect(buildRematchAction(123456)).toEqual({
      t: 'startHand',
      seed: 123456,
      dealer: 0,
      resetMatch: true,
    });
  });
});
