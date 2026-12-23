import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  type GameState,
  RULE_PRESETS,
  type ReplayFrameLike,
  SEATS,
  type Seat,
  analyzeDiscardDecision,
  analyzeMatchFrames,
  assertTileConservation,
  buildDecisionHeatmap,
  canScoredHu,
  compareSeatAccuracy,
  emptyState,
  legalClaimsFor,
  nextRoundState,
  rankDiscards,
  reduce,
  scoredTsumoFaan,
  soloRulesFrom,
  specialShapeOptionsFromRules,
  startNextHand,
  suggestYakuTargets,
  summarizeFrameDanger,
} from '../src/index.js';

/**
 * Drive a deterministic multi-hand match recording every replay frame (including
 * concealed gangs when held, optimal discards with optional injected blunder on
 * a chosen hand/seat, and legal claims).
 */
function recordMultiHandMatch(opts: {
  rules: GameState['rules'];
  baseSeed: number;
  handCount: number;
  injectBlunderOnHand?: number;
}): ReplayFrameLike[] {
  const frames: ReplayFrameLike[] = [];
  let seq = 0;

  let startRes = reduce(
    emptyState(opts.rules),
    { t: 'startHand', seed: opts.baseSeed, dealer: 0 },
    1_700_000_000_000,
  );
  let state = startRes.state;
  frames.push({ seq: seq++, state, events: startRes.events });

  for (let h = 0; h < opts.handCount; h++) {
    let steps = 0;
    let blunderInjected = false;

    while (state.phase !== 'resolved' && steps < 420) {
      steps++;
      const nowMs = 1_700_000_000_000 + seq * 100;

      if (state.phase === 'turn') {
        const seat = state.turn;
        if (!state.hasDrawn) {
          const r = reduce(state, { t: 'draw', seat }, nowMs);
          state = r.state;
          frames.push({ seq: seq++, state, events: r.events });
          continue;
        }
        if (scoredTsumoFaan(state, seat) !== null) {
          const r = reduce(state, { t: 'declareWin', seat, selfDraw: true }, nowMs);
          state = r.state;
          frames.push({ seq: seq++, state, events: r.events });
          continue;
        }
        // Declare concealed gang when holding 4 of a kind and deadWall > 0.
        if (state.deadWall.length > 0) {
          const counts = new Map<string, number>();
          let gangTile = null;
          for (const t of state.hands[seat]) {
            const key = t.kind === 'suit' ? `${t.suit}-${t.rank}` : t.honor;
            const n = (counts.get(key) ?? 0) + 1;
            counts.set(key, n);
            if (n === 4) {
              gangTile = t;
              break;
            }
          }
          if (gangTile) {
            const r = reduce(state, { t: 'declareGangConcealed', seat, tile: gangTile }, nowMs);
            state = r.state;
            frames.push({ seq: seq++, state, events: r.events });
            continue;
          }
        }

        const special = specialShapeOptionsFromRules(state.rules);
        const ranked = rankDiscards({
          hand: state.hands[seat],
          exposedMelds: state.melds[seat].length,
          ...special,
          yakuhai: { dealer: state.dealer, prevailingWind: state.prevailingWind, seat },
        });
        let pick = ranked[0]!.tile;
        if (seat === 0 && opts.injectBlunderOnHand === h && !blunderInjected && ranked.length > 1) {
          const probe = analyzeDiscardDecision(state, 0, ranked[ranked.length - 1]!.tile);
          if (probe.grade === 'mistake') {
            pick = ranked[ranked.length - 1]!.tile;
            blunderInjected = true;
          }
        }

        const r = reduce(state, { t: 'discard', seat, tile: pick }, nowMs);
        state = r.state;
        frames.push({ seq: seq++, state, events: r.events });
      } else if (state.phase === 'awaitingClaims' && state.pendingClaims && state.lastDiscard) {
        let acted = false;
        for (const seat of SEATS) {
          if (state.phase !== 'awaitingClaims' || !state.pendingClaims || !state.lastDiscard) break;
          if (seat === state.lastDiscard.from) continue;
          if (state.pendingClaims.submitted[seat] !== undefined) continue;
          const claim = canScoredHu(state, seat, state.lastDiscard.tile)
            ? ({ kind: 'hu' } as const)
            : legalClaimsFor(state, seat).includes('peng') && seat === 2
              ? ({ kind: 'peng' } as const)
              : ({ kind: 'pass' } as const);
          const r = reduce(state, { t: 'declareClaim', seat, claim }, nowMs);
          state = r.state;
          frames.push({ seq: seq++, state, events: r.events });
          acted = true;
        }
        if (!acted && state.phase === 'awaitingClaims') {
          const r = reduce(state, { t: 'resolveClaims', nowMs: nowMs + 10_000 });
          state = r.state;
          frames.push({ seq: seq++, state, events: r.events });
        }
      }
    }

    expect(state.phase).toBe('resolved');
    assertTileConservation(state);

    if (h + 1 < opts.handCount) {
      const next = nextRoundState(state);
      if (next.matchComplete) break;
      startRes = startNextHand(state, opts.baseSeed + h + 1, 1_700_000_000_000 + (h + 1) * 90_000);
      state = startRes.state;
      frames.push({ seq: seq++, state, events: startRes.events });
    }
  }

  return frames;
}

describe('analyzeMatchFrames — multi-hand match replay analyzer', () => {
  it('handles empty, waiting-only, and single-frame sequences cleanly', () => {
    const emptyRes = analyzeMatchFrames([], 0);
    expect(emptyRes.hands).toEqual([]);
    expect(emptyRes.overallAccuracyPct).toBe(100);
    expect(emptyRes.totalDecisions).toBe(0);
    expect(emptyRes.totalBlunders).toBe(0);
    expect(emptyRes.biggestTurningPoint).toBeNull();
    expect(emptyRes.avgOptimalDrawsToTenpai).toBeNull();

    const waitingOnly: ReplayFrameLike[] = [
      { seq: 0, state: emptyState(DEFAULT_RULES), events: [] },
    ];
    expect(analyzeMatchFrames(waitingOnly, 0).hands).toEqual([]);

    const start = reduce(emptyState(DEFAULT_RULES), { t: 'startHand', seed: 11, dealer: 0 });
    const singleFrame = analyzeMatchFrames(
      [{ seq: 0, state: start.state, events: start.events }],
      1,
    );
    expect(singleFrame.hands).toHaveLength(1);
    expect(singleFrame.overallAccuracyPct).toBe(100);
    expect(singleFrame.totalDecisions).toBe(0);
    expect(singleFrame.hands[0]?.openingEfficiency).toBeDefined();
  });

  it('splits multi-hand replays cleanly, aggregates accuracy/blunders, and locates biggestTurningPoint', () => {
    const frames = recordMultiHandMatch({
      rules: soloRulesFrom({ ...DEFAULT_RULES, faanMin: 0 }),
      baseSeed: 3100,
      handCount: 3,
      injectBlunderOnHand: 1,
    });

    const summary = analyzeMatchFrames(frames, 0);
    expect(summary.seat).toBe(0);
    expect(summary.hands).toHaveLength(3);
    expect(summary.totalDecisions).toBeGreaterThan(0);
    expect(summary.overallAccuracyPct).toBeGreaterThanOrEqual(0);
    expect(summary.overallAccuracyPct).toBeLessThanOrEqual(100);
    expect(Number.isNaN(summary.overallAccuracyPct)).toBe(false);

    let sumDecisions = 0;
    let sumBlunders = 0;
    for (let i = 0; i < summary.hands.length; i++) {
      const h = summary.hands[i]!;
      expect(h.handIndex).toBe(i);
      expect(h.startSeq).toBeLessThanOrEqual(h.endSeq);
      expect(h.accuracyPct).toBeGreaterThanOrEqual(0);
      expect(h.accuracyPct).toBeLessThanOrEqual(100);
      expect(h.openingEfficiency).toBeDefined();
      sumDecisions += h.decisions;
      sumBlunders += h.blunders;
    }
    expect(summary.totalDecisions).toBe(sumDecisions);
    expect(summary.totalBlunders).toBe(sumBlunders);
    expect(summary.totalBlunders).toBeGreaterThanOrEqual(1);
    expect(summary.biggestTurningPoint).not.toBeNull();
    expect(summary.biggestTurningPoint?.grade).toBe('mistake');

    if (summary.avgOptimalDrawsToTenpai !== null) {
      expect(Number.isFinite(summary.avgOptimalDrawsToTenpai)).toBe(true);
      expect(summary.avgOptimalDrawsToTenpai).toBeGreaterThanOrEqual(0);
    }
  });

  it('returns null avgOptimalDrawsToTenpai and omits openingEfficiency on wall-redacted replays', () => {
    const rawFrames = recordMultiHandMatch({
      rules: soloRulesFrom(DEFAULT_RULES),
      baseSeed: 4200,
      handCount: 2,
    });
    const redactedFrames: ReplayFrameLike[] = rawFrames.map((f) => ({
      ...f,
      state: { ...f.state, wall: [] },
    }));

    const summary = analyzeMatchFrames(redactedFrames, 0);
    expect(summary.hands).toHaveLength(2);
    expect(summary.avgOptimalDrawsToTenpai).toBeNull();
    for (const h of summary.hands) {
      expect(h.openingEfficiency).toBeUndefined();
    }
  });
});

describe('Full-stack engine feature fuzz across all 4 RULE_PRESETS', () => {
  it('runs analyzeMatchFrames, suggestYakuTargets, summarizeFrameDanger, buildDecisionHeatmap, and compareSeatAccuracy cleanly across all 4 presets', () => {
    const t0 = performance.now();
    let totalAnalyzedHands = 0;
    let totalSampledFrames = 0;

    for (let pIdx = 0; pIdx < RULE_PRESETS.length; pIdx++) {
      const preset = RULE_PRESETS[pIdx]!;
      const rules = soloRulesFrom({ ...DEFAULT_RULES, ...preset.rules });
      const frames = recordMultiHandMatch({
        rules,
        baseSeed: 9100 + pIdx * 25,
        handCount: 2,
      });

      expect(frames.length).toBeGreaterThan(20);

      // 1. Multi-hand match analyzer for seat 0.
      const matchSummary = analyzeMatchFrames(frames, 0);
      expect(matchSummary.hands.length).toBeGreaterThanOrEqual(1);
      expect(matchSummary.overallAccuracyPct).toBeGreaterThanOrEqual(0);
      expect(matchSummary.overallAccuracyPct).toBeLessThanOrEqual(100);
      expect(Number.isNaN(matchSummary.overallAccuracyPct)).toBe(false);
      totalAnalyzedHands += matchSummary.hands.length;

      // 2. Per-hand decision heatmap + 4-seat accuracy comparison.
      for (const h of matchSummary.hands) {
        const heatmap = buildDecisionHeatmap(h.trajectory, frames);
        expect(heatmap.length).toBe(h.decisions);
        for (const m of heatmap) {
          expect(m.severity).toBeGreaterThanOrEqual(0);
          expect(m.severity).toBeLessThanOrEqual(3);
        }
      }
      const seatComparison = compareSeatAccuracy(frames, { includeClaims: true });
      expect(seatComparison).toHaveLength(4);
      for (const entry of seatComparison) {
        expect(entry.accuracyPct).toBeGreaterThanOrEqual(0);
        expect(entry.accuracyPct).toBeLessThanOrEqual(100);
        expect(Number.isNaN(entry.accuracyPct)).toBe(false);
      }

      // 3. Sample every 5th frame for suggestYakuTargets + summarizeFrameDanger across all 4 seats.
      for (let i = 0; i < frames.length; i += 5) {
        const st = frames[i]!.state;
        for (const seat of SEATS as readonly Seat[]) {
          const targets = suggestYakuTargets(st, seat);
          expect(targets.length).toBeLessThanOrEqual(3);
          for (const yt of targets) {
            expect(yt.progressPct).toBeGreaterThanOrEqual(0);
            expect(yt.progressPct).toBeLessThanOrEqual(100);
            expect(yt.tilesNeeded).toBeGreaterThanOrEqual(0);
            expect(yt.fitsOpenMelds).toBe(true);
            expect(Number.isNaN(yt.progressPct)).toBe(false);
          }

          const danger = summarizeFrameDanger(st, seat);
          expect(danger.highestRiskFaces.length).toBeLessThanOrEqual(5);
          expect(danger.safestFaces.length).toBeLessThanOrEqual(5);
          for (const d of [...danger.highestRiskFaces, ...danger.safestFaces]) {
            expect(d.score).toBeGreaterThanOrEqual(0);
            expect(d.score).toBeLessThanOrEqual(100);
            expect(Number.isNaN(d.score)).toBe(false);
          }
        }
        totalSampledFrames++;
      }
    }

    expect(totalAnalyzedHands).toBeGreaterThanOrEqual(8);
    expect(totalSampledFrames).toBeGreaterThan(20);
    // Entire 4-preset × 2-hand full-stack analytics fuzz stays snappy even on shared CI runners.
    expect(performance.now() - t0).toBeLessThan(15_000);
  });
});
