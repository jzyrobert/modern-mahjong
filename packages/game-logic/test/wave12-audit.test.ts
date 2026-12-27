import { describe, expect, it } from 'vitest';
import {
  type Claim,
  type ClaimAnalysis,
  DEFAULT_RULES,
  DRILL_CATEGORIES,
  type GameState,
  type ReplayFrameLike,
  type Seat,
  type Tile,
  analyzeClaimDecision,
  analyzeDiscardDecision,
  analyzeHandTrajectory,
  buildDecisionHeatmap,
  canScoredHu,
  classifyWaitShape,
  compareSeatAccuracy,
  emptyState,
  evaluateHandEfficiency,
  faceKey,
  generateCategoryDrill,
  generateTacticalPuzzle,
  getTurnCoachingHint,
  legalClaimsFor,
  reduce,
  sameFace,
  shanten,
  sortHand,
  tileId,
  waitTiles,
} from '../src/index.js';

const s = (
  suit: 'man' | 'pin' | 'sou',
  rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
  copy: 0 | 1 | 2 | 3 = 0,
): Tile => ({ kind: 'suit', suit, rank, copy });

const h = (honor: 'E' | 'S' | 'W' | 'N' | 'Z' | 'F' | 'B', copy: 0 | 1 | 2 | 3 = 0): Tile => ({
  kind: 'honor',
  honor,
  copy,
});

function makeTurnState(hand: Tile[], overrides?: Partial<GameState>): GameState {
  return {
    ...emptyState(DEFAULT_RULES),
    phase: 'turn',
    turn: 0,
    hasDrawn: true,
    drewThisTurn: true,
    hands: { 0: hand, 1: [], 2: [], 3: [] },
    wall: new Array(28).fill(s('sou', 1, 3)),
    deadWall: new Array(14).fill(s('pin', 9, 3)),
    ...overrides,
  };
}

describe('Wave 12 audit — analysis.ts edge cases', () => {
  it('throws a descriptive error on an empty seat hand', () => {
    const st = makeTurnState([]);
    expect(() => analyzeDiscardDecision(st, 0, s('man', 1))).toThrow(/empty/i);
  });

  it('handles empty and 1-frame trajectories across trajectory, heatmap, and seat comparison', () => {
    const emptyTraj = analyzeHandTrajectory([], 0, { includeClaims: true });
    expect(emptyTraj.accuracyPct).toBe(100);
    expect(emptyTraj.decisions).toEqual([]);
    expect(emptyTraj.claimDecisions).toEqual([]);
    expect(emptyTraj.blunders).toEqual([]);
    expect(emptyTraj.keyMoments).toEqual([]);
    expect(buildDecisionHeatmap(emptyTraj, [])).toEqual([]);

    expect(compareSeatAccuracy([], { includeClaims: true })).toEqual([]);

    const start = reduce(emptyState(DEFAULT_RULES), { t: 'startHand', seed: 99, dealer: 0 });
    const oneFrame: ReplayFrameLike[] = [{ seq: 0, state: start.state, events: start.events }];
    const singleTraj = analyzeHandTrajectory(oneFrame, 0, { includeClaims: true });
    expect(singleTraj.accuracyPct).toBe(100);
    expect(singleTraj.decisions).toEqual([]);
    expect(singleTraj.claimDecisions).toEqual([]);
    expect(buildDecisionHeatmap(singleTraj, oneFrame)).toEqual([]);

    const singleSeats = compareSeatAccuracy(oneFrame, { includeClaims: true });
    expect(singleSeats.every((e) => e.decisions === 0 && e.accuracyPct === 100)).toBe(true);
  });

  it('handles concealed gangs cleanly while preserving opponent concealed-gang fog-of-war', () => {
    // Seat 0 holds 1 concealed gang of 9m + 11 concealed tiles:
    //   123p 456s 45s 88p + 1p -> discard 1p for tenpai on 3s/6s.
    // Opponent seat 1 has a concealed gang of 3s (fog-of-war hidden from seat 0 -> still counted as 4 live 3s!).
    const hand11 = [
      s('pin', 1),
      s('pin', 2),
      s('pin', 3),
      s('sou', 4),
      s('sou', 5),
      s('sou', 6),
      s('sou', 4, 1),
      s('sou', 5, 1),
      s('pin', 8, 0),
      s('pin', 8, 1),
      s('pin', 1, 1),
    ];
    const st = makeTurnState(hand11, {
      melds: {
        0: [
          {
            kind: 'gang-concealed',
            tiles: [s('man', 9, 0), s('man', 9, 1), s('man', 9, 2), s('man', 9, 3)],
          },
        ],
        1: [
          {
            kind: 'gang-concealed',
            tiles: [s('sou', 3, 0), s('sou', 3, 1), s('sou', 3, 2), s('sou', 3, 3)],
          },
        ],
        2: [],
        3: [],
      },
    });
    const res = analyzeDiscardDecision(st, 0, s('pin', 1, 1));
    expect(res.grade).toBe('optimal');
    expect(res.bestScore.shanten).toBe(0);
    // Opponent's concealed gang of 3s is NOT publicly visible to seat 0 -> 3s(4) + 6s(3) = 7 live waits.
    expect(res.bestScore.ukeire).toBe(7);

    // 4 concealed gangs + 2-tile hand (tanki wait choice):
    //   own concealed gangs visible, discarding 2m leaves 5p tanki (3 live copies).
    const stFourGangs = makeTurnState([s('man', 2), s('pin', 5)], {
      melds: {
        0: [
          {
            kind: 'gang-concealed',
            tiles: [s('man', 1, 0), s('man', 1, 1), s('man', 1, 2), s('man', 1, 3)],
          },
          {
            kind: 'gang-concealed',
            tiles: [s('man', 9, 0), s('man', 9, 1), s('man', 9, 2), s('man', 9, 3)],
          },
          {
            kind: 'gang-concealed',
            tiles: [s('pin', 1, 0), s('pin', 1, 1), s('pin', 1, 2), s('pin', 1, 3)],
          },
          {
            kind: 'gang-concealed',
            tiles: [s('sou', 9, 0), s('sou', 9, 1), s('sou', 9, 2), s('sou', 9, 3)],
          },
        ],
        1: [],
        2: [],
        3: [],
      },
    });
    const res4 = analyzeDiscardDecision(stFourGangs, 0, s('man', 2));
    expect(res4.grade).toBe('optimal');
    expect(res4.bestScore.shanten).toBe(0);
    expect(res4.bestScore.ukeire).toBe(3);
  });

  it('ranks a faanMin-qualifying tenpai above a higher-ukeire unscorable 0-faan tenpai', () => {
    // Open hand (chi 123m) under faanMin: 3:
    //   Concealed (11 tiles): 456m 789m 222m + 5m + 5p (already holds 2 copies of 5m!)
    //   With 1 additional copy of 5m in discards (3 total visible -> 1 live copy of 5m left):
    //     - discard 5p -> 5m tanki (1 live copy), 清一色 = 7 faan (QUALIFIES!)
    //     - discard 5m -> 5p tanki (3 live copies), 0 faan (UNSCORABLE under faanMin: 3!)
    const hand11 = [
      s('man', 4),
      s('man', 5),
      s('man', 6),
      s('man', 7),
      s('man', 8),
      s('man', 9),
      s('man', 2, 0),
      s('man', 2, 1),
      s('man', 2, 2),
      s('man', 5, 1),
      s('pin', 5, 0),
    ];
    const st = makeTurnState(hand11, {
      rules: { ...DEFAULT_RULES, faanMin: 3 },
      melds: {
        0: [{ kind: 'chi', tiles: [s('man', 1), s('man', 2, 3), s('man', 3)], from: 3 }],
        1: [],
        2: [],
        3: [],
      },
      discards: {
        0: [s('man', 5, 2)],
        1: [],
        2: [],
        3: [],
      },
    });

    const flushPick = analyzeDiscardDecision(st, 0, s('pin', 5, 0));
    expect(flushPick.grade).toBe('optimal');
    expect(flushPick.actualRank).toBe(1);
    expect(flushPick.bestDiscards.every((t) => sameFace(t, s('pin', 5)))).toBe(true);

    const unscorablePick = analyzeDiscardDecision(st, 0, s('man', 5, 1));
    expect(unscorablePick.grade).toBe('mistake');
    expect(unscorablePick.reasons).toContain('unscorable-tenpai');
  });

  it('prefers a live 1-shanten pivot over an unscorable 0-faan tenpai when no qualifying tenpai exists', () => {
    // Open hand (chi 123m) under faanMin: 3:
    //   Concealed (11 tiles): 456p 789s 45s 88p + 1p
    //   Discarding 1p reaches mixed-suit open tenpai on 3s/6s (max 1 faan 平和/自摸 = 2 faan < 3 -> UNSCORABLE!).
    //   Keeping a live 1-shanten pivot outranks walking into an unwinnable 0-qualifying-wait tenpai.
    const hand11 = [
      s('pin', 4),
      s('pin', 5),
      s('pin', 6),
      s('sou', 7),
      s('sou', 8),
      s('sou', 9),
      s('sou', 4),
      s('sou', 5),
      s('pin', 8, 0),
      s('pin', 8, 1),
      s('pin', 1),
    ];
    const st = makeTurnState(hand11, {
      rules: { ...DEFAULT_RULES, faanMin: 3 },
      melds: {
        0: [{ kind: 'chi', tiles: [s('man', 1), s('man', 2), s('man', 3)], from: 3 }],
        1: [],
        2: [],
        3: [],
      },
    });

    const trap = analyzeDiscardDecision(st, 0, s('pin', 1));
    expect(trap.bestScore.shanten).toBe(1);
    expect(trap.grade).toBe('mistake');
    expect(trap.reasons).toContain('unscorable-tenpai');
  });

  it('handles copy-less synthetic tiles cleanly in sortHand, analyzeDiscardDecision, and evaluateHandEfficiency', () => {
    const copyless = (suit: 'man' | 'pin' | 'sou', rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9): Tile =>
      ({ kind: 'suit', suit, rank }) as unknown as Tile;

    const hand14 = [
      copyless('sou', 9),
      copyless('man', 1),
      copyless('man', 2),
      copyless('man', 3),
      copyless('pin', 4),
      copyless('pin', 5),
      copyless('pin', 6),
      copyless('sou', 7),
      copyless('sou', 8),
      copyless('sou', 4),
      copyless('sou', 5),
      copyless('pin', 8),
      copyless('pin', 8),
      copyless('pin', 1),
    ];

    const sorted = sortHand(hand14);
    for (let i = 1; i < sorted.length; i++) {
      expect(faceKey(sorted[i - 1]!)).toBeLessThanOrEqual(faceKey(sorted[i]!));
    }

    const st = makeTurnState(hand14);
    const analysis = analyzeDiscardDecision(st, 0, copyless('pin', 1));
    expect(analysis.grade).toBe('optimal');
    expect(analysis.bestScore.shanten).toBe(0);

    const eff = evaluateHandEfficiency({
      hand: hand14.slice(0, 13),
      wall: [copyless('sou', 3), copyless('pin', 2)],
    });
    expect(eff.finalHand).toHaveLength(13);
    for (let i = 1; i < eff.finalHand.length; i++) {
      expect(faceKey(eff.finalHand[i - 1]!)).toBeLessThanOrEqual(faceKey(eff.finalHand[i]!));
    }
  });

  it('handles evaluateHandEfficiency with empty wall, maxDraws: 0, and already-tenpai hands', () => {
    const oneShanten13 = [
      s('man', 1),
      s('man', 2),
      s('man', 3),
      s('pin', 4),
      s('pin', 5),
      s('pin', 6),
      s('sou', 4),
      s('sou', 5),
      s('pin', 8, 0),
      s('pin', 8, 1),
      s('man', 7),
      s('man', 8),
      s('sou', 1),
    ];
    const emptyWallRes = evaluateHandEfficiency({ hand: oneShanten13, wall: [] });
    expect(emptyWallRes.optimalDrawsToTenpai).toBeNull();
    expect(emptyWallRes.tenpaiTurn).toBeNull();
    expect(emptyWallRes.steps).toEqual([]);
    expect(emptyWallRes.finalShanten).toBe(emptyWallRes.initialShanten);

    const zeroDrawsRes = evaluateHandEfficiency({
      hand: oneShanten13,
      wall: [s('man', 9), s('sou', 3)],
      maxDraws: 0,
    });
    expect(zeroDrawsRes.optimalDrawsToTenpai).toBeNull();
    expect(zeroDrawsRes.steps).toEqual([]);

    const tenpai13 = [
      s('man', 1),
      s('man', 2),
      s('man', 3),
      s('pin', 4),
      s('pin', 5),
      s('pin', 6),
      s('sou', 7),
      s('sou', 8),
      s('sou', 9),
      s('sou', 4),
      s('sou', 5),
      s('pin', 8, 0),
      s('pin', 8, 1),
    ];
    const alreadyTenpai = evaluateHandEfficiency({ hand: tenpai13, wall: [] });
    expect(alreadyTenpai.optimalDrawsToTenpai).toBe(0);
    expect(alreadyTenpai.tenpaiTurn).toBe(0);
    expect(alreadyTenpai.finalWaits).toHaveLength(2);
    expect(alreadyTenpai.finalWaitShape?.kind).toBe('ryanmen');
  });

  it('recognizes double-wind yakuhai (2 faan) and extendedYaku 一條龍 in analyzeClaimDecision', () => {
    // Dealer seat 0 in prevailingWind 'E' already holds 1 exposed dragon peng (Z = 1 faan)
    // and claims double-wind 'E' peng (圈風 + 門風 = 2 faan) -> total 3 guaranteed faan meets faanMin: 3!
    // (If double-wind were miscounted as 1 faan, guaranteedFaan would be 2 < 3 and fitsFaanStrategy would fail.)
    const handDoubleWind = [
      s('pin', 4),
      s('pin', 5),
      s('pin', 6),
      s('sou', 4),
      s('sou', 5),
      s('pin', 8, 0),
      s('pin', 8, 1),
      h('E', 0),
      h('E', 1),
      s('man', 9),
    ];
    const st: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3 }),
      phase: 'awaitingClaims',
      dealer: 0,
      prevailingWind: 'E',
      turn: 2,
      hands: { 0: handDoubleWind, 1: [], 2: [], 3: [] },
      melds: {
        0: [{ kind: 'peng', tiles: [h('Z', 0), h('Z', 1), h('Z', 2)], from: 1 }],
        1: [],
        2: [],
        3: [],
      },
      lastDiscard: { tile: h('E', 2), from: 2 },
      pendingClaims: {
        discard: { tile: h('E', 2), from: 2 },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
      wall: new Array(20).fill(s('sou', 1)),
      deadWall: new Array(14).fill(s('pin', 9)),
    };
    const res = analyzeClaimDecision(st, 0, { kind: 'peng' });
    const pengOpt = res.options.find((o) => o.claim.kind === 'peng');
    expect(pengOpt?.fitsFaanStrategy).toBe(true);
    expect(res.grade).toBe('optimal');

    // Degenerate 2-tile hand peng (leaves 0 tiles after claim) must not crash.
    const tinyState: GameState = {
      ...st,
      hands: { 0: [h('E', 0), h('E', 1)], 1: [], 2: [], 3: [] },
    };
    expect(() => analyzeClaimDecision(tinyState, 0, { kind: 'pass' })).not.toThrow();
  });
});

describe('Wave 12 audit — drills.ts & puzzle.ts alignment & non-triviality', () => {
  /** A claim question marks every other kind of answer wrong, so none may grade as optimal. */
  function expectOneRightAnswer(state: GameState, analysis: ClaimAnalysis, answer: Claim) {
    const rivals = analysis.options.filter((o) => o.claim.kind !== answer.kind);
    expect(rivals.length).toBeGreaterThan(0);
    for (const { claim } of rivals) {
      expect(analyzeClaimDecision(state, 0, claim).grade).not.toBe('optimal');
    }
  }

  it('verifies 40 claim-or-pass puzzles align 100% with legalClaimsFor + canScoredHu and are non-trivial', () => {
    for (let seed = 0; seed < 40; seed++) {
      const p = generateTacticalPuzzle(`w12-claim-${seed}`, { kind: 'claim-or-pass' });
      const state: GameState = {
        ...emptyState(p.rules),
        phase: 'awaitingClaims',
        dealer: 0,
        turn: p.discardFrom,
        hands: { 0: p.hand, 1: [], 2: [], 3: [] },
        melds: { 0: p.melds ?? [], 1: [], 2: [], 3: [] },
        lastDiscard: { tile: p.discardedTile, from: p.discardFrom },
        pendingClaims: {
          discard: { tile: p.discardedTile, from: p.discardFrom },
          deadlineMs: 1_700_000_010_000,
          submitted: {},
        },
        wall: [s('sou', 1, 3), s('pin', 9, 3)],
        deadWall: [h('N', 3)],
      };
      const expectedLegal = legalClaimsFor(state, 0);
      const canHu = canScoredHu(state, 0, p.discardedTile);
      const expectedSet = new Set(canHu ? ['hu', ...expectedLegal] : expectedLegal);
      expect(new Set(p.legalClaims)).toEqual(expectedSet);
      expect(p.legalClaims).toContain(p.optimalClaim.kind);
      expect(p.analysis.grade).toBe('optimal');
      expectOneRightAnswer(state, p.analysis, p.optimalClaim);

      // Every tile in hand + discardedTile must have a distinct 136-tile ID.
      const called = (p.melds ?? []).flatMap((m) => m.tiles);
      const ids = [...p.hand, ...called, p.discardedTile].map(tileId);
      expect(new Set(ids).size).toBe(14);
    }
  });

  it('verifies all 5 drill categories across 30 seeds for legality, wait-shape match, and non-triviality', () => {
    for (const meta of DRILL_CATEGORIES) {
      for (let seed = 0; seed < 30; seed++) {
        const drill = generateCategoryDrill(meta.id, `w12-${seed}`);
        if (drill.kind === 'find-waits') {
          const shape = classifyWaitShape({ hand: drill.hand });
          expect(shape).not.toBeNull();
          expect(drill.waitShape.kind).toBe(shape?.kind);
          expect(drill.waits.map(faceKey)).toEqual(waitTiles({ hand: drill.hand }).map(faceKey));
          expect(new Set(drill.hand.map(tileId)).size).toBe(13);
        } else if (drill.kind === 'claim-or-pass') {
          const state: GameState = {
            ...emptyState(drill.rules),
            phase: 'awaitingClaims',
            dealer: 0,
            turn: drill.discardFrom,
            hands: { 0: drill.hand, 1: [], 2: [], 3: [] },
            lastDiscard: { tile: drill.discardedTile, from: drill.discardFrom },
            pendingClaims: {
              discard: { tile: drill.discardedTile, from: drill.discardFrom },
              deadlineMs: 1_700_000_010_000,
              submitted: {},
            },
            wall: [s('sou', 1, 3), s('pin', 9, 3)],
            deadWall: [h('N', 3)],
          };
          const rawLegal = legalClaimsFor(state, 0);
          const canHu = canScoredHu(state, 0, drill.discardedTile);
          const expectedSet = new Set(canHu ? ['hu', ...rawLegal] : rawLegal);
          expect(new Set(drill.legalClaims)).toEqual(expectedSet);
          expect(drill.analysis.grade).toBe('optimal');

          expectOneRightAnswer(state, drill.analysis, drill.optimalClaim);
          expect(new Set([...drill.hand, drill.discardedTile].map(tileId)).size).toBe(14);
        } else {
          // Discard drills (`flush-building`, `seven-pairs`, `defense-folding`).
          expect(drill.hand).toHaveLength(14);
          const uniqueFaces = new Set(drill.hand.map(faceKey));
          expect(drill.optimalTiles.length).toBeGreaterThanOrEqual(1);
          expect(drill.optimalTiles.length).toBeLessThan(uniqueFaces.size);

          if (drill.category === 'defense-folding') {
            expect(shanten({ hand: drill.hand })).toBeGreaterThanOrEqual(2);
            const allTiles: Tile[] = [
              ...drill.hand,
              ...(drill.opponentMelds ?? []).flatMap((m) => m.tiles),
              ...(drill.opponentDiscards ?? []),
            ];
            expect(new Set(allTiles.map(tileId)).size).toBe(allTiles.length);
            // Optimal tile must be opponent genbutsu.
            for (const opt of drill.optimalTiles) {
              expect((drill.opponentDiscards ?? []).some((d) => sameFace(d, opt))).toBe(true);
            }
          } else {
            expect(new Set(drill.hand.map(tileId)).size).toBe(14);
          }
        }
      }
    }
  });
});

describe('Wave 12 audit — coaching.ts edge cases', () => {
  it('returns clean wait summaries on resolved phase and empty hands', () => {
    const tenpai13 = [
      s('man', 1),
      s('man', 2),
      s('man', 3),
      s('pin', 4),
      s('pin', 5),
      s('pin', 6),
      s('sou', 7),
      s('sou', 8),
      s('sou', 9),
      s('sou', 4),
      s('sou', 5),
      s('pin', 8, 0),
      s('pin', 8, 1),
    ];
    const resolvedState: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'resolved',
      hands: { 0: tenpai13, 1: [], 2: [], 3: [] },
    };
    const resolvedHint = getTurnCoachingHint(resolvedState, 0 as Seat);
    expect(resolvedHint.kind).toBe('wait');
    expect(resolvedHint.summary).toBe('Hand complete.');
    expect(resolvedHint.ukeire).toBe(0);
    expect(resolvedHint.waits).toEqual([]);

    const lobbyHint = getTurnCoachingHint(emptyState(DEFAULT_RULES), 0 as Seat);
    expect(lobbyHint.kind).toBe('wait');
    expect(lobbyHint.summary).toBe('Waiting for hand to start.');
    expect(lobbyHint.ukeire).toBe(0);
  });

  it('recommends tsumo when 海底撈月 (+1 on empty wall) unlocks a faanMin-eligible win', () => {
    // 123m 456p 789s 45s 99p + drawn 3s -> with 1 exposed chi? No, concealed with non-平和 (triplet 111m):
    //   自摸 (+1) + 門前清 (+1) = 2 faan normally (< faanMin: 3),
    //   plus 海底撈月 (+1 when wall is empty) = 3 faan (>= faanMin: 3)!
    const winningHand = [
      s('man', 1, 0),
      s('man', 1, 1),
      s('man', 1, 2),
      s('pin', 4),
      s('pin', 5),
      s('pin', 6),
      s('sou', 7),
      s('sou', 8),
      s('sou', 9),
      s('sou', 4),
      s('sou', 5),
      s('pin', 8, 0),
      s('pin', 8, 1),
      s('sou', 3),
    ];
    const emptyWallState = makeTurnState(winningHand, {
      rules: { ...DEFAULT_RULES, faanMin: 3 },
      wall: [],
      discards: { 0: [s('man', 9, 3)], 1: [], 2: [], 3: [] },
    });
    const hint = getTurnCoachingHint(emptyWallState, 0);
    expect(hint.kind).toBe('tsumo');
    expect(hint.summary).toContain('3 faan');
    expect(hint.summary).toContain('海底撈月');
  });
});
