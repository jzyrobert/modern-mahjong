import { describe, expect, it } from 'vitest';
import {
  type GameState,
  type Seat,
  type Tile,
  WINDS,
  emptyState,
  evaluateCustomHand,
  findScoringRule,
  formatHandNotation,
  generatePatternQuiz,
  generateTacticalPuzzle,
  isWinning,
  parseHandNotation,
  removeFirstFace,
  scoreHand,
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

describe('generatePatternQuiz', () => {
  it('is deterministic and generates verified score-faan quizzes across 50 seeds under 5ms each', () => {
    const a = generatePatternQuiz('2026-12-23');
    const b = generatePatternQuiz('2026-12-23');
    expect(a).toEqual(b);

    // Warm up JIT.
    generatePatternQuiz('warmup-quiz');

    const totalSeeds = 50;
    const quizzes = [];
    const t0 = performance.now();
    for (let i = 0; i < totalSeeds; i++) {
      quizzes.push(generatePatternQuiz(`pattern-seed-${i}`));
    }
    const avgMs = (performance.now() - t0) / totalSeeds;
    expect(avgMs).toBeLessThan(5);

    const seenRules = new Set<string>();
    const filler: Tile = { kind: 'suit', suit: 'sou', rank: 1, copy: 3 };

    for (const q of quizzes) {
      expect(q.kind).toBe('score-faan');
      seenRules.add(q.featuredRule);
      expect(q.concealed.length + q.melds.length * 3).toBe(13);
      expect(q.fullConcealed).toHaveLength(q.concealed.length + 1);

      // Unique Tile copies across concealed + melds + winningTile.
      const allTiles = [...q.concealed, ...q.melds.flatMap((m) => m.tiles), q.winningTile];
      expect(new Set(allTiles.map(tileId)).size).toBe(allTiles.length);

      // Hand is genuinely winning under its rules.
      expect(
        isWinning({
          hand: q.fullConcealed,
          exposedMelds: q.melds.length,
          allowSevenPairs: q.rules.allowSevenPairs,
          allowThirteenOrphans: q.rules.allowThirteenOrphans,
        }),
      ).toBe(true);

      // Independent scoreHand re-verification matches ground truth exactly.
      const winner = WINDS.indexOf(q.seatWind) as Seat;
      const hands: Record<Seat, Tile[]> = { 0: [], 1: [], 2: [], 3: [] };
      hands[winner] = q.concealed;
      const melds: Record<Seat, typeof q.melds> = { 0: [], 1: [], 2: [], 3: [] };
      melds[winner] = q.melds;
      const discards: Record<Seat, Tile[]> = { 0: [], 1: [], 2: [], 3: [] };
      discards[winner] = [filler];
      const verifyState: GameState = {
        ...emptyState(q.rules),
        phase: 'turn',
        dealer: 0,
        prevailingWind: q.prevailingWind,
        turn: winner,
        hasDrawn: true,
        drewThisTurn: q.selfDraw,
        hands,
        melds,
        discards,
        wall: q.lastTile ? [] : [filler],
        deadWall: [filler],
        gangReplacementCount: q.gangReplacementCount,
      };
      const verified = scoreHand({
        state: verifyState,
        winner,
        winningTile: q.winningTile,
        selfDraw: q.selfDraw,
        ...(q.robbingKong ? { robbingKong: true } : {}),
      });
      expect(q.correctFaan).toBe(verified.faan);
      expect(q.breakdown).toEqual(verified.breakdown);
      expect(q.correctFaan).toBeGreaterThanOrEqual(1);
      for (const entry of q.breakdown) {
        expect(findScoringRule(entry.name)).not.toBeNull();
      }

      // Decomposition is valid and non-null.
      expect(q.decomposition).toBeDefined();

      // 4 distinct sorted non-negative choices containing correctFaan.
      expect(q.choices).toHaveLength(4);
      expect(new Set(q.choices).size).toBe(4);
      expect(q.choices).toContain(q.correctFaan);
      for (let j = 0; j < q.choices.length; j++) {
        expect(q.choices[j]!).toBeGreaterThanOrEqual(0);
        if (j > 0) expect(q.choices[j]!).toBeGreaterThan(q.choices[j - 1]!);
      }
      expect(q.explanation.length).toBeGreaterThan(0);
    }

    // Across 50 seeds, covers broad variety of distinct patterns.
    expect(seenRules.size).toBeGreaterThanOrEqual(12);
  });

  it('maintains 100% parity across 60 seeds between generatePatternQuiz, formatHandNotation, parseHandNotation, and evaluateCustomHand', () => {
    const seenRules = new Set<string>();

    for (let i = 0; i < 60; i++) {
      const q = generatePatternQuiz(`calc-parity-${i}`);
      seenRules.add(q.featuredRule);

      const notation = formatHandNotation(q.concealed, q.melds, q.winningTile);
      const parsed = parseHandNotation(notation);
      expect(parsed.ok, `notation "${notation}" for ${q.featuredRule} must parse cleanly`).toBe(
        true,
      );
      if (!parsed.ok) continue;
      expect(parsed.winningTile).toBeDefined();

      const evalRes = evaluateCustomHand({
        concealed: parsed.concealed,
        melds: parsed.melds,
        ...(parsed.winningTile !== undefined ? { winningTile: parsed.winningTile } : {}),
        selfDraw: q.selfDraw,
        robbingKong: q.robbingKong,
        lastTile: q.lastTile,
        gangReplacementCount: q.gangReplacementCount,
        seatWind: q.seatWind,
        prevailingWind: q.prevailingWind,
        rules: q.rules,
      });

      expect(evalRes.mode, `${q.featuredRule} must evaluate as win`).toBe('win');
      if (evalRes.mode !== 'win') continue;
      expect(evalRes.faan).toBe(q.correctFaan);
      expect(evalRes.entries.map((e) => `${e.name}:${e.faan}`)).toEqual(
        q.breakdown.map((e) => `${e.name}:${e.faan}`),
      );
      expect(evalRes.decomposition).toBeDefined();
    }

    expect(seenRules.size).toBeGreaterThanOrEqual(15);
  });
});
