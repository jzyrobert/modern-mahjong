import { describe, expect, it } from 'vitest';
import {
  compareDiscardCandidates,
  DEFAULT_RULES,
  emptyState,
  evaluateCustomHand,
  findScoringRule,
  formatHandNotation,
  type GameState,
  generatePatternQuiz,
  generateTacticalPuzzle,
  isWinning,
  parseHandNotation,
  removeFirstFace,
  type Seat,
  sameFace,
  scoreHand,
  shanten,
  type Tile,
  tileId,
  tileLabel,
  ukeire,
  WINDS,
  waitTiles,
} from '../src/index.js';
import { countHandEvaluations } from './count-hand-evaluations.js';

describe('generateTacticalPuzzle', () => {
  it('keeps tied recommendations in the same order when opening the calculator', () => {
    const puzzle = generateTacticalPuzzle('2026-12-20:discard', { kind: 'best-discard' });
    expect(puzzle.optimalTiles.map(tileLabel)).toEqual(['1m', '4m']);
    for (const concealed of [puzzle.hand, [...puzzle.hand].reverse()]) {
      const answer = evaluateCustomHand({ concealed });
      if (answer.mode !== 'discard') throw new Error('expected discard recommendations');
      const rows = (ranked: typeof puzzle.ranked) =>
        ranked.map(({ tile, shanten, ukeire }) => [tileLabel(tile), shanten, ukeire]);
      expect(rows(answer.ranked)).toEqual(rows(puzzle.ranked));
    }
  });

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

  it('produces valid best-discard and find-waits puzzles across 50 seeds', () => {
    for (let i = 0; i < 50; i++) {
      const dateKey = `2026-01-${String((i % 28) + 1).padStart(2, '0')}-${i}`;
      const discardPuzzle = generateTacticalPuzzle(dateKey, { kind: 'best-discard' });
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

      const waitsPuzzle = generateTacticalPuzzle(dateKey, { kind: 'find-waits' });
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

  it('generates deterministic, verified claim-or-pass puzzles across 40 seeds', () => {
    const a = generateTacticalPuzzle('2026-12-22', { kind: 'claim-or-pass' });
    const b = generateTacticalPuzzle('2026-12-22', { kind: 'claim-or-pass' });
    expect(a).toEqual(b);

    // Default kind without options stays backwards-compatible ('best-discard' | 'find-waits').
    for (let i = 0; i < 10; i++) {
      const def = generateTacticalPuzzle(`default-check-${i}`);
      expect(def.kind === 'best-discard' || def.kind === 'find-waits').toBe(true);
    }

    const seenKinds = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const p = generateTacticalPuzzle(`claim-seed-${i}`, { kind: 'claim-or-pass' });
      expect(p.kind).toBe('claim-or-pass');
      const own = [...p.hand, ...(p.melds ?? []).flatMap((m) => m.tiles)];
      expect(own).toHaveLength(13);
      expect(new Set([...own, p.discardedTile].map(tileId)).size).toBe(14);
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

  it('populates true live ukeire (including discarded tile in visible) sorted by (shanten asc, ukeire desc) matching compareDiscardCandidates 1:1', () => {
    let sawNonMinShantenInTop4 = false;

    for (let i = 0; i < 60; i++) {
      const puzzle = generateTacticalPuzzle(
        `2026-03-${String((i % 28) + 1).padStart(2, '0')}-${i}`,
        {
          kind: 'best-discard',
        },
      );
      const best = puzzle.ranked[0]!;
      const base = emptyState(DEFAULT_RULES);
      const state: GameState = {
        ...base,
        phase: 'turn',
        turn: 0,
        hasDrawn: true,
        drewThisTurn: true,
        hands: { ...base.hands, 0: [...puzzle.hand] },
        wall: Array.from({ length: 36 }, (_, j) => ({
          kind: 'suit' as const,
          suit: 'sou' as const,
          rank: ((j % 9) + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
          copy: 0 as const,
        })),
      };

      // Every entry in ranked is sorted by (shanten asc, ukeire desc) with true live ukeire.
      for (let idx = 0; idx < puzzle.ranked.length; idx++) {
        const entry = puzzle.ranked[idx]!;
        const after = removeFirstFace(puzzle.hand, entry.tile);
        expect(entry.shanten).toBe(shanten({ hand: after }));
        expect(entry.ukeire).toBe(ukeire({ hand: after, visible: [entry.tile] }));
        if (idx > 0) {
          const prev = puzzle.ranked[idx - 1]!;
          expect(entry.shanten).toBeGreaterThanOrEqual(prev.shanten);
          if (entry.shanten === prev.shanten) {
            expect(entry.ukeire).toBeLessThanOrEqual(prev.ukeire);
          }
        }
      }

      // Every top-4 candidate matches compareDiscardCandidates 1:1.
      for (const candidate of puzzle.ranked.slice(0, 4)) {
        if (candidate.shanten > best.shanten) {
          sawNonMinShantenInTop4 = true;
          expect(candidate.ukeire).toBeGreaterThan(0);
        }
        if (sameFace(candidate.tile, best.tile)) continue;
        const cmp = compareDiscardCandidates(state, 0, best.tile, candidate.tile);
        expect(candidate.shanten).toBe(cmp.b.shanten);
        expect(candidate.ukeire).toBe(cmp.b.ukeire);
      }
    }

    expect(sawNonMinShantenInTop4).toBe(true);
  });
});

describe('generatePatternQuiz', () => {
  it('is deterministic and generates verified score-faan quizzes across 50 seeds', () => {
    const a = generatePatternQuiz('2026-12-23');
    const b = generatePatternQuiz('2026-12-23');
    expect(a).toEqual(b);

    const seenRules = new Set<string>();
    const filler: Tile = { kind: 'suit', suit: 'sou', rank: 1, copy: 3 };

    for (let i = 0; i < 50; i++) {
      const q = generatePatternQuiz(`pattern-seed-${i}`);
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

describe('365-day calendar diversity, difficulty tiers, tactical tags & search-cost audit (2026)', () => {
  const DATES_2026: string[] = (() => {
    const out: string[] = [];
    const d = new Date('2026-01-01T00:00:00Z');
    for (let i = 0; i < 365; i++) {
      out.push(d.toISOString().slice(0, 10));
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return out;
  })();

  const VALID_DIFFICULTIES = new Set(['club', 'parlor', 'master']);

  it('produces balanced claim-or-pass optimal actions (pass/chi/peng/gang/hu), valid metadata, and a bounded search across all 365 days', () => {
    const generate = <T>(make: () => T): T => {
      const { result, evaluations } = countHandEvaluations(make);
      // The costliest puzzle of the year takes about 650.
      expect(evaluations).toBeLessThan(2_000);
      return result;
    };

    const claimCounts: Record<string, number> = { pass: 0, chi: 0, peng: 0, gang: 0, hu: 0 };
    const discardDiffs = new Set<string>();
    const waitsDiffs = new Set<string>();
    const claimDiffs = new Set<string>();
    const quizDiffs = new Set<string>();
    const discardHands = new Set<string>();
    const waitsHands = new Set<string>();
    const claimHands = new Set<string>();
    const quizRules = new Set<string>();

    for (const date of DATES_2026) {
      const bd = generate(() => generateTacticalPuzzle(date, { kind: 'best-discard' }));
      expect(VALID_DIFFICULTIES.has(bd.difficulty ?? '')).toBe(true);
      expect((bd.tacticalTag ?? '').length).toBeGreaterThan(0);
      discardDiffs.add(bd.difficulty!);
      discardHands.add(bd.hand.map(tileId).join(','));

      const fw = generate(() => generateTacticalPuzzle(date, { kind: 'find-waits' }));
      expect(VALID_DIFFICULTIES.has(fw.difficulty ?? '')).toBe(true);
      expect((fw.tacticalTag ?? '').length).toBeGreaterThan(0);
      waitsDiffs.add(fw.difficulty!);
      waitsHands.add(fw.hand.map(tileId).join(','));

      const cp = generate(() => generateTacticalPuzzle(date, { kind: 'claim-or-pass' }));
      expect(VALID_DIFFICULTIES.has(cp.difficulty ?? '')).toBe(true);
      expect((cp.tacticalTag ?? '').length).toBeGreaterThan(0);
      expect(cp.legalClaims).toContain(cp.optimalClaim.kind);
      expect(cp.analysis.grade).toBe('optimal');
      claimDiffs.add(cp.difficulty!);
      claimCounts[cp.optimalClaim.kind] = (claimCounts[cp.optimalClaim.kind] ?? 0) + 1;
      claimHands.add(`${cp.hand.map(tileId).join(',')}|${cp.optimalClaim.kind}`);

      const pq = generatePatternQuiz(date);
      expect(VALID_DIFFICULTIES.has(pq.difficulty ?? '')).toBe(true);
      expect((pq.tacticalTag ?? '').length).toBeGreaterThan(0);
      quizDiffs.add(pq.difficulty!);
      quizRules.add(pq.featuredRule);

      // Score-faan distractors must be strictly unique, sorted, plausible, and within [faanMin, faanMax].
      const fMin = pq.rules.faanMin;
      const fMax = pq.rules.faanMax ?? 13;
      expect(pq.choices).toHaveLength(4);
      expect(new Set(pq.choices).size).toBe(4);
      expect(pq.choices).toContain(pq.correctFaan);
      for (let j = 0; j < pq.choices.length; j++) {
        const val = pq.choices[j]!;
        expect(val).toBeGreaterThanOrEqual(fMin);
        expect(val).toBeLessThanOrEqual(fMax);
        expect(Math.abs(val - pq.correctFaan)).toBeLessThanOrEqual(6);
        if (j > 0) expect(val).toBeGreaterThan(pq.choices[j - 1]!);
      }
    }

    // Every optimal claim action appears in a healthy share (no single-answer skew).
    for (const kind of ['pass', 'chi', 'peng', 'gang', 'hu'] as const) {
      expect(claimCounts[kind], `claim kind "${kind}" count`).toBeGreaterThanOrEqual(30);
      expect(claimCounts[kind], `claim kind "${kind}" max skew`).toBeLessThanOrEqual(140);
    }

    // All 3 difficulty tiers ('club' | 'parlor' | 'master') are represented for every puzzle mode.
    expect(discardDiffs.size).toBe(3);
    expect(waitsDiffs.size).toBe(3);
    expect(claimDiffs.size).toBe(3);
    expect(quizDiffs.size).toBe(3);

    // High calendar uniqueness across all 365 dates.
    expect(discardHands.size).toBeGreaterThanOrEqual(350);
    expect(waitsHands.size).toBeGreaterThanOrEqual(350);
    expect(claimHands.size).toBeGreaterThanOrEqual(320);
    expect(quizRules.size).toBeGreaterThanOrEqual(25);

    // Determinism spot-check across start/mid/end of year.
    for (const sampleDate of ['2026-01-01', '2026-06-15', '2026-12-31']) {
      expect(generateTacticalPuzzle(sampleDate, { kind: 'claim-or-pass' })).toEqual(
        generateTacticalPuzzle(sampleDate, { kind: 'claim-or-pass' }),
      );
      expect(generatePatternQuiz(sampleDate)).toEqual(generatePatternQuiz(sampleDate));
    }
  });
});
