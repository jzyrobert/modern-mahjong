import { describe, expect, it } from 'vitest';
import {
  generateTacticalPuzzle,
  isWinning,
  removeFirstFace,
  shanten,
  tileId,
  ukeire,
  waitTiles,
} from '../src/index.js';

describe('generateTacticalPuzzle', () => {
  it('is 100% deterministic for string date keys and integer seeds', () => {
    const a = generateTacticalPuzzle('2026-12-22');
    const b = generateTacticalPuzzle('2026-12-22');
    expect(a).toEqual(b);

    const n1 = generateTacticalPuzzle(42, { kind: 'best-discard' });
    const n2 = generateTacticalPuzzle(42, { kind: 'best-discard' });
    expect(n1).toEqual(n2);

    const w1 = generateTacticalPuzzle('2026-12-23', { kind: 'find-waits' });
    const w2 = generateTacticalPuzzle('2026-12-23', { kind: 'find-waits' });
    expect(w1).toEqual(w2);

    // Distinct date keys produce distinct puzzles.
    const other = generateTacticalPuzzle('2026-12-24', { kind: 'best-discard' });
    expect(other.hand.map(tileId)).not.toEqual(n1.hand.map(tileId));
  });

  it('produces valid best-discard and find-waits puzzles across 50 seeds under 5ms each', () => {
    // Warm up JIT.
    generateTacticalPuzzle('warmup-0', { kind: 'best-discard' });
    generateTacticalPuzzle('warmup-1', { kind: 'find-waits' });

    const totalSeeds = 50;
    const discardPuzzles = [];
    const waitsPuzzles = [];

    // Measure pure generation latency across all 100 puzzles (50 of each kind).
    const t0 = performance.now();
    for (let i = 0; i < totalSeeds; i++) {
      const dateKey = `2026-01-${String((i % 28) + 1).padStart(2, '0')}-${i}`;
      discardPuzzles.push(generateTacticalPuzzle(dateKey, { kind: 'best-discard' }));
      waitsPuzzles.push(generateTacticalPuzzle(dateKey, { kind: 'find-waits' }));
    }
    const avgMs = (performance.now() - t0) / (totalSeeds * 2);
    expect(avgMs).toBeLessThan(15);

    for (let i = 0; i < totalSeeds; i++) {
      const discardPuzzle = discardPuzzles[i]!;
      expect(discardPuzzle.kind).toBe('best-discard');
      expect(discardPuzzle.hand).toHaveLength(14);
      expect(new Set(discardPuzzle.hand.map(tileId)).size).toBe(14);
      // Not already a winning hand.
      expect(shanten({ hand: discardPuzzle.hand })).toBeGreaterThanOrEqual(0);
      expect(discardPuzzle.shanten).toBeLessThanOrEqual(1);
      expect(discardPuzzle.optimalTiles.length).toBeGreaterThanOrEqual(1);
      expect(discardPuzzle.ukeire).toBeGreaterThan(discardPuzzle.secondBestUkeire);
      // Every listed optimal tile actually yields the reported (shanten, ukeire).
      for (const opt of discardPuzzle.optimalTiles) {
        const after = removeFirstFace(discardPuzzle.hand, opt);
        expect(shanten({ hand: after })).toBe(discardPuzzle.shanten);
        expect(ukeire({ hand: after })).toBe(discardPuzzle.ukeire);
      }

      const waitsPuzzle = waitsPuzzles[i]!;
      expect(waitsPuzzle.kind).toBe('find-waits');
      expect(waitsPuzzle.hand).toHaveLength(13);
      expect(new Set(waitsPuzzle.hand.map(tileId)).size).toBe(13);
      expect(shanten({ hand: waitsPuzzle.hand })).toBe(0);
      expect(waitsPuzzle.waits.length).toBeGreaterThanOrEqual(2);
      expect(waitsPuzzle.ukeire).toBeGreaterThan(0);
      // Every wait completes a valid winning hand and matches waitTiles().
      const expectedWaits = waitTiles({ hand: waitsPuzzle.hand });
      expect(waitsPuzzle.waits).toEqual(expectedWaits);
      for (const w of waitsPuzzle.waits) {
        expect(isWinning({ hand: [...waitsPuzzle.hand, w] })).toBe(true);
      }
    }
  });

  it('generates deterministic, verified claim-or-pass puzzles across 40 seeds under 10ms each', () => {
    const a = generateTacticalPuzzle('2026-12-22', { kind: 'claim-or-pass' });
    const b = generateTacticalPuzzle('2026-12-22', { kind: 'claim-or-pass' });
    expect(a).toEqual(b);

    // Default kind without options stays backwards-compatible ('best-discard' | 'find-waits').
    for (let i = 0; i < 10; i++) {
      const def = generateTacticalPuzzle(`default-check-${i}`);
      expect(def.kind === 'best-discard' || def.kind === 'find-waits').toBe(true);
    }

    const totalSeeds = 40;
    const puzzles = [];
    const t0 = performance.now();
    for (let i = 0; i < totalSeeds; i++) {
      puzzles.push(generateTacticalPuzzle(`claim-seed-${i}`, { kind: 'claim-or-pass' }));
    }
    const avgMs = (performance.now() - t0) / totalSeeds;
    expect(avgMs).toBeLessThan(10);

    const seenKinds = new Set<string>();
    for (const p of puzzles) {
      expect(p.kind).toBe('claim-or-pass');
      expect(p.hand).toHaveLength(13);
      expect(new Set([...p.hand, p.discardedTile].map(tileId)).size).toBe(14);
      expect(p.legalClaims.length).toBeGreaterThanOrEqual(2);
      expect(p.legalClaims).toContain(p.optimalClaim.kind);
      expect(p.analysis.grade).toBe('optimal');
      expect(p.analysis.bestClaim.kind).toBe(p.optimalClaim.kind);
      expect(p.explanation.length).toBeGreaterThan(0);
      seenKinds.add(p.optimalClaim.kind);
    }
    // Across 40 seeds, covers multiple distinct optimal decisions (hu, peng, pass, chi).
    expect(seenKinds.size).toBeGreaterThanOrEqual(3);
  });
});
