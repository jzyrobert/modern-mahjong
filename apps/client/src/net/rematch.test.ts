import { describe, expect, it } from 'vitest';
import { buildRematchAction } from './rematch';

describe('rematch helper', () => {
  it('builds a startHand wire action with resetMatch: true and leaves the dealer to the dice', () => {
    expect(buildRematchAction(123456)).toEqual({
      t: 'startHand',
      seed: 123456,
      resetMatch: true,
    });
  });
});
