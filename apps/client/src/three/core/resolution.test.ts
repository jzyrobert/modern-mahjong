import { describe, expect, test } from 'vitest';
import { MIN_DPR, RESOLUTION_STEPS, ResolutionGovernor } from './resolution';

/** Run `n` frames whose length follows from the resolution in use. */
function play(g: ResolutionGovernor, n: number, ms: (scale: number) => number, dpr = 2): number[] {
  const scales: number[] = [];
  for (let i = 0; i < n; i++) if (g.frame(ms(g.scale), dpr)) scales.push(g.scale);
  return scales;
}

describe('ResolutionGovernor', () => {
  test('leaves a table alone that keeps up, a stall on each move included', () => {
    const g = new ResolutionGovernor();
    let i = 0;
    expect(play(g, 2000, () => (i++ % 12 === 0 ? 80 : 16.7))).toEqual([]);
    expect(g.scale).toBe(1);
  });

  test('a short rough patch, such as a deal, changes nothing', () => {
    const g = new ResolutionGovernor();
    play(g, 100, () => 50);
    play(g, 600, () => 16.7);
    expect(g.scale).toBe(1);
  });

  test('steps down until frames are on time, then stays', () => {
    const g = new ResolutionGovernor();
    // The chip needs 28 ms at full resolution, in proportion to the pixels.
    const scales = play(g, 3000, (s) => (28 * s * s > 16.7 ? 33.3 : 16.7));
    expect(scales).toEqual([RESOLUTION_STEPS[1], RESOLUTION_STEPS[2]]);
  });

  test('a display that only ever draws 30 frames a second gets its sharp picture back', () => {
    const g = new ResolutionGovernor();
    play(g, 3000, () => 33.3);
    expect(g.scale).toBe(1);
    expect(play(g, 3000, () => 33.3)).toEqual([]);
  });

  test('keeps the lowest step when it helped, even if frames are still late', () => {
    const g = new ResolutionGovernor();
    play(g, 3000, (s) => 60 * s * s);
    expect(g.scale).toBe(RESOLUTION_STEPS.at(-1));
  });

  test('never goes below the least sharpness a screen needs', () => {
    const g = new ResolutionGovernor();
    play(g, 3000, (s) => 60 * s * s, 1.5);
    expect(1.5 * g.scale).toBeGreaterThanOrEqual(MIN_DPR);
    const coarse = new ResolutionGovernor();
    expect(play(coarse, 3000, () => 60, 1)).toEqual([]);
  });
});
