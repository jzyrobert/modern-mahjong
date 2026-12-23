import { describe, expect, it } from 'vitest';
import {
  TOTAL_TILES,
  buildWall,
  faceKey,
  mulberry32,
  rollDice,
  shuffle,
  tileId,
} from '../src/index.js';

describe('PRNG & wall shuffle fairness (500-seed suite)', () => {
  it('produces exact 136-tile bijections, determinism, and uniform first-tile distribution across 500 seeds', () => {
    const seeds = 500;
    const classCounts = { man: 0, pin: 0, sou: 0, honor: 0 };
    const firstFaceSeen = new Uint32Array(34);
    let prevDealSig = '';

    for (let seed = 1; seed <= seeds; seed++) {
      const deck = shuffle(buildWall(), seed);
      expect(deck).toHaveLength(TOTAL_TILES);

      // Exact bijection over tileId 0..135.
      const seen = new Uint8Array(TOTAL_TILES);
      for (let i = 0; i < deck.length; i++) {
        const id = tileId(deck[i]!);
        expect(seen[id]).toBe(0);
        seen[id] = 1;
      }

      // Adjacent seeds never produce identical deals.
      const sig = deck.slice(0, 14).map(tileId).join(',');
      expect(sig).not.toBe(prevDealSig);
      prevDealSig = sig;

      // Track first-tile class & face distribution.
      const first = deck[0]!;
      if (first.kind === 'honor') classCounts.honor++;
      else classCounts[first.suit]++;
      firstFaceSeen[faceKey(first)]!++;
    }

    // Spot-check determinism.
    expect(shuffle(buildWall(), 250).map(tileId)).toEqual(shuffle(buildWall(), 250).map(tileId));

    // Chi-squared uniformity sanity check across the 4 tile classes (df = 3, p = 0.001 critical = 16.27).
    const expected = {
      man: (seeds * 36) / TOTAL_TILES,
      pin: (seeds * 36) / TOTAL_TILES,
      sou: (seeds * 36) / TOTAL_TILES,
      honor: (seeds * 28) / TOTAL_TILES,
    };
    const chi2 =
      (classCounts.man - expected.man) ** 2 / expected.man +
      (classCounts.pin - expected.pin) ** 2 / expected.pin +
      (classCounts.sou - expected.sou) ** 2 / expected.sou +
      (classCounts.honor - expected.honor) ** 2 / expected.honor;
    expect(chi2).toBeLessThan(16.27);

    // Every one of the 34 distinct tile faces appears in deck[0] at least once across 500 seeds.
    for (let k = 0; k < 34; k++) {
      expect(firstFaceSeen[k]).toBeGreaterThan(0);
    }
  });

  it('mulberry32 stays in [0, 1) and rollDice stays balanced in [1, 6] across 500 seeds', () => {
    const rng = mulberry32(12345);
    let sum = 0;
    const samples = 2000;
    for (let i = 0; i < samples; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      sum += v;
    }
    const mean = sum / samples;
    expect(mean).toBeGreaterThan(0.45);
    expect(mean).toBeLessThan(0.55);

    let dieSum = 0;
    for (let seed = 1; seed <= 500; seed++) {
      const [d1, d2] = rollDice(seed, 1);
      expect(d1).toBeGreaterThanOrEqual(1);
      expect(d1).toBeLessThanOrEqual(6);
      expect(d2).toBeGreaterThanOrEqual(1);
      expect(d2).toBeLessThanOrEqual(6);
      dieSum += d1 + d2;
    }
    const dieMean = dieSum / 1000;
    expect(dieMean).toBeGreaterThan(3.2);
    expect(dieMean).toBeLessThan(3.8);
  });
});
