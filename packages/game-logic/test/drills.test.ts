import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  DRILL_CATEGORIES,
  buildWall,
  classifyWaitShape,
  evaluateHandEfficiency,
  faceKey,
  generateCategoryDrill,
  isWinning,
  sameFace,
  shanten,
  shuffle,
  tileId,
  waitTiles,
} from '../src/index.js';

describe('DRILL_CATEGORIES & generateCategoryDrill', () => {
  it('defines all 5 canonical drill categories and verifies 30 deterministic seeds per category (<10ms avg)', () => {
    expect(DRILL_CATEGORIES.map((c) => c.id)).toEqual([
      'wait-reading',
      'flush-building',
      'yakuhai-timing',
      'seven-pairs',
      'defense-folding',
    ]);

    // Warm up JIT across all 5 categories.
    for (const cat of DRILL_CATEGORIES) {
      generateCategoryDrill(cat.id, 'warmup');
    }

    const seedsPerCategory = 30;
    const t0 = performance.now();

    for (const cat of DRILL_CATEGORIES) {
      for (let i = 0; i < seedsPerCategory; i++) {
        const seed = `seed-${i}`;
        const d1 = generateCategoryDrill(cat.id, seed);
        const d2 = generateCategoryDrill(cat.id, seed);
        expect(d1).toEqual(d2);
        expect(d1.category).toBe(cat.id);
        expect(d1.prompt.length).toBeGreaterThan(0);
        expect(d1.explanation.length).toBeGreaterThan(0);

        if (d1.category === 'wait-reading') {
          expect(d1.kind).toBe('find-waits');
          expect(d1.hand).toHaveLength(13);
          expect(new Set(d1.hand.map(tileId)).size).toBe(13);
          expect(shanten({ hand: d1.hand })).toBe(0);
          expect(d1.waits.length).toBeGreaterThanOrEqual(2);
          expect(d1.ukeire).toBeGreaterThan(0);
          expect(d1.waitShape.waits).toEqual(d1.waits);
          for (const w of d1.waits) {
            expect(isWinning({ hand: [...d1.hand, w] })).toBe(true);
          }
        } else if (d1.category === 'yakuhai-timing') {
          expect(d1.kind).toBe('claim-or-pass');
          expect(d1.hand).toHaveLength(13);
          expect(new Set([...d1.hand, d1.discardedTile].map(tileId)).size).toBe(14);
          expect(d1.legalClaims.length).toBeGreaterThanOrEqual(2);
          expect(d1.legalClaims).toContain(d1.optimalClaim.kind);
          expect(d1.analysis.grade).toBe('optimal');
          expect(d1.analysis.bestClaim.kind).toBe(d1.optimalClaim.kind);
        } else {
          expect(d1.kind).toBe('discard');
          expect(d1.hand).toHaveLength(14);
          expect(new Set(d1.hand.map(tileId)).size).toBe(14);
          expect(d1.optimalTiles.length).toBeGreaterThanOrEqual(1);

          if (d1.category === 'flush-building') {
            // Removing the optimal off-suit tile reaches tenpai with <= 1 suit remaining.
            const opt = d1.optimalTiles[0]!;
            const after = d1.hand.filter((t) => !sameFace(t, opt));
            const suits = new Set(after.filter((t) => t.kind === 'suit').map((t) => t.suit));
            expect(suits.size).toBe(1);
            expect(shanten({ hand: after })).toBe(0);
          } else if (d1.category === 'seven-pairs') {
            // Every optimal discard must be a singleton (count === 1), never breaking a pair.
            const counts = new Map<number, number>();
            for (const t of d1.hand) counts.set(faceKey(t), (counts.get(faceKey(t)) ?? 0) + 1);
            for (const opt of d1.optimalTiles) {
              expect(counts.get(faceKey(opt))).toBe(1);
            }
          } else if (d1.category === 'defense-folding') {
            expect(d1.opponentMelds?.length).toBe(3);
            expect(d1.opponentDiscards?.length).toBeGreaterThanOrEqual(1);
            // Every optimal tile must match an opponent's safe genbutsu discard.
            for (const opt of d1.optimalTiles) {
              expect(d1.opponentDiscards?.some((d) => sameFace(d, opt))).toBe(true);
            }
          }
        }
      }
    }

    const avgMs = (performance.now() - t0) / (DRILL_CATEGORIES.length * seedsPerCategory);
    expect(avgMs).toBeLessThan(10);
  });

  it('maintains high 365-day diversity, balanced yakuhai actions, metadata, and fast generation across all 5 drill categories', () => {
    const dates: string[] = [];
    const d = new Date('2026-01-01T00:00:00Z');
    for (let i = 0; i < 365; i++) {
      dates.push(d.toISOString().slice(0, 10));
      d.setUTCDate(d.getUTCDate() + 1);
    }

    const validDiffs = new Set(['club', 'parlor', 'master']);
    const uniqueHands: Record<string, Set<string>> = {};
    for (const cat of DRILL_CATEGORIES) uniqueHands[cat.id] = new Set();
    const yakuhaiActions: Record<string, number> = { pass: 0, peng: 0 };

    // Warm up JIT.
    for (const cat of DRILL_CATEGORIES) generateCategoryDrill(cat.id, '2026-01-01');

    const t0 = performance.now();
    for (const date of dates) {
      for (const cat of DRILL_CATEGORIES) {
        const drill = generateCategoryDrill(cat.id, date);
        expect(validDiffs.has(drill.difficulty ?? '')).toBe(true);
        expect((drill.tacticalTag ?? '').length).toBeGreaterThan(0);
        uniqueHands[cat.id]!.add(drill.hand.map(tileId).join(','));

        if (drill.category === 'yakuhai-timing') {
          yakuhaiActions[drill.optimalClaim.kind] =
            (yakuhaiActions[drill.optimalClaim.kind] ?? 0) + 1;
        } else if (drill.category === 'defense-folding') {
          expect(drill.opponentMelds?.length).toBe(3);
          expect(drill.opponentDiscards?.length).toBeGreaterThanOrEqual(2);
          for (const opt of drill.optimalTiles) {
            expect(drill.opponentDiscards?.some((disc) => sameFace(disc, opt))).toBe(true);
          }
        }
      }
    }
    const avgMs = (performance.now() - t0) / (dates.length * DRILL_CATEGORIES.length);
    expect(avgMs).toBeLessThan(10);

    // Every drill category generates >= 300 distinct hands across 365 calendar days.
    for (const cat of DRILL_CATEGORIES) {
      expect(uniqueHands[cat.id]!.size, `${cat.id} unique 365-day hands`).toBeGreaterThanOrEqual(
        300,
      );
    }
    // Yakuhai timing drill balances peng vs pass without skewing to one answer.
    expect(yakuhaiActions.peng).toBeGreaterThanOrEqual(120);
    expect(yakuhaiActions.pass).toBeGreaterThanOrEqual(120);
  });
});

describe('evaluateHandEfficiency & classifyWaitShape 50-seed fuzz', () => {
  it('simulates optimal shanten/ukeire draws consistently across 50 random shuffled walls', () => {
    let reachedTenpaiCount = 0;

    for (let seed = 1; seed <= 50; seed++) {
      const deck = shuffle(buildWall(), 20_000 + seed);
      const initialHand = deck.slice(0, 13);
      const drawWall = deck.slice(13, 31); // 18 solo draws (typical full hand)

      const res = evaluateHandEfficiency({
        hand: initialHand,
        wall: drawWall,
        rules: DEFAULT_RULES,
      });

      expect(res.initialShanten).toBe(shanten({ hand: initialHand }));
      expect(res.optimalDrawsToTenpai).toBe(res.tenpaiTurn);
      expect(res.finalShanten).toBeLessThanOrEqual(res.initialShanten);

      // Verify shanten is non-increasing across optimal steps.
      let prevSh = res.initialShanten;
      for (const step of res.steps) {
        expect(step.shantenAfter).toBeLessThanOrEqual(prevSh);
        prevSh = step.shantenAfter;
      }

      if (res.tenpaiTurn !== null) {
        reachedTenpaiCount++;
        expect(res.finalShanten).toBe(0);
        expect(res.finalHand).toHaveLength(13);
        const expectedWaits = waitTiles({ hand: res.finalHand });
        expect(res.finalWaits).toEqual(expectedWaits);
        expect(res.finalWaits.length).toBeGreaterThan(0);
        expect(res.finalWaitShape).not.toBeNull();
        expect(res.finalWaitShape?.waits).toEqual(expectedWaits);
        expect(classifyWaitShape({ hand: res.finalHand })).toEqual(res.finalWaitShape);
      } else if (res.winTurn === null) {
        expect(res.finalWaits).toEqual([]);
        expect(res.finalWaitShape).toBeNull();
      }
    }

    // With 18 optimal draws, a substantial fraction of random hands reach tenpai.
    expect(reachedTenpaiCount).toBeGreaterThan(20);
  });
});
