import { describe, expect, it } from 'vitest';
import { COMPACT_STRIP_TOAST_MAX_WIDTH, computeStripToastLayout } from './stripToastLayout';

describe('stripToastLayout', () => {
  it('reserves wind-disc clearance on narrow <= 380px portrait phones when parked in strip', () => {
    const small = computeStripToastLayout(360, true);
    expect(small.compact).toBe(true);
    // Left marker (12..32) + 4px gap + far marker (36..56) stays clear of insetLeft (66).
    expect(small.insetLeft).toBeGreaterThanOrEqual(66);
    // Right marker (328..348) stays clear of 360 - insetRight (320).
    expect(360 - small.insetRight).toBeLessThanOrEqual(322);
    // Remaining span still comfortably holds the compact claim toast.
    expect(360 - small.insetLeft - small.insetRight).toBeGreaterThanOrEqual(240);
  });

  it('gives wider phones (412px) no insets, and a toast outside the strip its full size', () => {
    expect(computeStripToastLayout(412, true)).toEqual({
      compact: true,
      insetLeft: 0,
      insetRight: 0,
    });
    expect(computeStripToastLayout(COMPACT_STRIP_TOAST_MAX_WIDTH, false)).toEqual({
      compact: false,
      insetLeft: 0,
      insetRight: 0,
    });
  });
});
