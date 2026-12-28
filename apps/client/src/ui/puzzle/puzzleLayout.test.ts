import { describe, expect, it } from 'vitest';
import { puzzleLayout, rackLayout } from './puzzleLayout';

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

describe('puzzle layout', () => {
  it.each([
    [568, 320],
    [740, 360],
    [844, 390],
    [915, 412],
  ])('fits the selector beside the challenge at %i × %i', (width, height) => {
    const { side, rail, padding, gap, tableWidth } = puzzleLayout(width, height);
    expect(side).toBe(true);
    expect(rail).toBeGreaterThanOrEqual(240);
    expect(tableWidth).toBeGreaterThanOrEqual(300);
    expect(rail + padding * 2 + gap + tableWidth).toBe(width);
  });
  it.each([
    [320, 568],
    [390, 844],
    [1280, 800],
  ])('keeps a single column at %i × %i', (width, height) => {
    const { side, padding, tableWidth } = puzzleLayout(width, height);
    expect(side).toBe(false);
    expect(tableWidth + padding * 2).toBe(Math.min(width, 1000));
  });
});
