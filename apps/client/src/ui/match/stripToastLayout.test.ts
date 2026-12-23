import { describe, expect, it } from 'vitest';
import { COMPACT_STRIP_TOAST_MAX_WIDTH, computeStripToastLayout } from './stripToastLayout';

describe('stripToastLayout', () => {
  it('reserves wind-disc clearance on narrow <= 380px portrait phones when parked in strip', () => {
    const small = computeStripToastLayout(360, true);
    expect(small.compact).toBe(true);
    // Left disc (12..35) + 4px gap + far disc (39..62) stays clear of insetLeft (66).
    expect(small.insetLeft).toBeGreaterThanOrEqual(66);
    // Right disc (325..348) stays clear of 360 - insetRight (320).
    expect(360 - small.insetRight).toBeLessThanOrEqual(322);
    // Remaining span still comfortably holds the compact claim toast.
    expect(360 - small.insetLeft - small.insetRight).toBeGreaterThanOrEqual(240);
  });

  it('keeps wider phones (412px) and non-strip toasts at full width / non-compact', () => {
    expect(computeStripToastLayout(412, true)).toEqual({
      compact: false,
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
