import { describe, expect, it } from 'vitest';
import { rackLayout } from './puzzleLayout';

describe('felt rack', () => {
  it.each([300, 320, 330, 350, 374, 505, 587, 588, 900])('fits complete rows at %i px', (width) => {
    for (const picker of [false, true]) {
      const { columns, gap, tileWidth } = rackLayout(width, picker);
      expect(columns).toBe(picker ? 9 : width < 588 ? 7 : 14);
      expect((tileWidth + 4 + gap) * columns - gap).toBeLessThanOrEqual(width);
      expect(tileWidth).toBeGreaterThanOrEqual(picker ? 28 : 35);
    }
  });
});
