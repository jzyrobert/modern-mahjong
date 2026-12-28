import { describe, expect, it, vi } from 'vitest';
import * as dangerModule from '../src/danger.js';
import * as heuristicModule from '../src/heuristic.js';
import {
  analyzeClaimDecision,
  analyzeDiscardDecision,
  analyzeHandTrajectory,
  analyzeMatchFrames,
  buildDecisionHeatmap,
  buildPlayerReportCard,
  canScoredHu,
  chiOptions,
  compareClaimDecision,
  compareDiscardCandidates,
  compareSeatAccuracy,
  createReplayAnalysisContext,
  DEFAULT_RULES,
  type Event,
  emptyState,
  extractMatchHighlights,
  type GameState,
  getRulePreset,
  legalClaimsFor,
  type ReplayFrameLike,
  rankDiscards,
  reduce,
  removeFirstFace,
  SEATS,
  sameFace,
  scoredTsumoFaan,
  shanten,
  simulateDiscardOutcome,
  soloRulesFrom,
  specialShapeOptionsFromRules,
  startNextHand,
  type Tile,
  tileLabel,
} from '../src/index.js';
import * as replayFramesModule from '../src/replay-frames.js';
import { countHandEvaluations } from './count-hand-evaluations.js';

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

function turnState(hand: Tile[], overrides?: Partial<GameState>): GameState {
  return {
    ...emptyState(DEFAULT_RULES),
    phase: 'turn',
    turn: 0,
    hasDrawn: true,
    drewThisTurn: true,
    hands: { 0: hand, 1: [], 2: [], 3: [] },
    wall: new Array(30).fill(s('sou', 1)),
    ...overrides,
  };
}

describe('analyzeDiscardDecision', () => {
  it('grades an optimal tenpai-preserving discard as optimal with preserves-tenpai', () => {
    // 123m 456p 789s 45s 88p + 1p -> discarding 1p reaches tenpai waiting on 3s/6s (8 live copies).
    const hand = [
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
      s('pin', 1),
    ];
    const state = turnState(hand);
    const analysis = analyzeDiscardDecision(state, 0, s('pin', 1));
    expect(analysis.grade).toBe('optimal');
    expect(analysis.actualRank).toBe(1);
    expect(analysis.shantenDelta).toBe(0);
    expect(analysis.ukeireDelta).toBe(0);
    expect(analysis.bestScore.shanten).toBe(0);
    expect(analysis.bestScore.ukeire).toBe(8);
    expect(analysis.reasons).toContain('preserves-tenpai');
  });

  it('grades breaking tenpai as mistake with breaks-tenpai and increases-shanten', () => {
    const hand = [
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
      s('pin', 1),
    ];
    const state = turnState(hand);
    // Discarding 4s breaks tenpai (1-shanten instead of tenpai).
    const analysis = analyzeDiscardDecision(state, 0, s('sou', 4));
    expect(analysis.grade).toBe('mistake');
    expect(analysis.shantenDelta).toBeGreaterThan(0);
    expect(analysis.reasons).toContain('breaks-tenpai');
    expect(analysis.reasons).toContain('increases-shanten');
    expect(analysis.bestDiscards.some((t) => sameFace(t, s('pin', 1)))).toBe(true);
  });

  it('detects inaccuracy/good when shanten holds but live waits drop, discounting visible discards', () => {
    // 123m 456p 789s 45s 88p 7p ->
    //   discard 7p: tenpai waiting 3s/6s (8 live copies)
    //   discard 8p: tenpai waiting on single-tile tanki? No, 8p leaves 45s + 78p (not tenpai).
    // Instead use a choice between ryanmen wait (3s/6s = 8) and kanchan wait (2m = 4):
    // 13m + 45s + 234p + 789p + 99s + 4s? Wait: 13m (2) + 45s (2) + 234p (3) + 789p (3) + 99s (2) + 1m + 3m?
    // Even simpler: 3456m + 456p + 789s + 88p + 1s? No, use 2345m + 123p + 789s + 99s + 5p?
    // Use 456s + 123p + 789p + 55m + 23m + 4m = 14 tiles? Count: 3+3+3+2+2+1 = 14!
    // Wait: 55m + 234m is winning. Use 23m + 567m + 88p + 123p + 45s + 7s?
    // Wait: 123p (3) + 789p (3) + 456s (3) + 55m (2) + 345m ->
    // 123p(3) + 789p(3) + 456s(3) + 88s(2) + 3m + 5m + 6m (3):
    //   discard 3m -> 56m ryanmen (4m/7m = 8 live tiles)
    //   discard 6m -> 35m kanchan (4m = 4 live tiles) -> shantenDelta=0, ukeireDelta=4 -> inaccuracy!
    const hand = [
      s('pin', 1),
      s('pin', 2),
      s('pin', 3),
      s('pin', 7),
      s('pin', 8),
      s('pin', 9),
      s('sou', 4),
      s('sou', 5),
      s('sou', 6),
      s('sou', 8, 0),
      s('sou', 8, 1),
      s('man', 3),
      s('man', 5),
      s('man', 6),
    ];
    const state = turnState(hand);
    const inaccuracy = analyzeDiscardDecision(state, 0, s('man', 6));
    expect(inaccuracy.shantenDelta).toBe(0);
    expect(inaccuracy.ukeireDelta).toBe(4);
    expect(inaccuracy.grade).toBe('inaccuracy');
    expect(inaccuracy.reasons).toContain('drops-live-waits');

    // Now place all 4 copies of 4m into table discards -> discarding 6m walks into a dead wait!
    const deadWaitState = turnState(hand, {
      discards: {
        0: [s('man', 4, 0)],
        1: [s('man', 4, 1)],
        2: [s('man', 4, 2)],
        3: [s('man', 4, 3)],
      },
    });
    const dead = analyzeDiscardDecision(deadWaitState, 0, s('man', 6));
    expect(dead.bestScore.ukeire).toBe(4); // only 7m remains live
    expect(dead.actualScore.ukeire).toBe(0); // 4m completely dead
    expect(dead.grade).toBe('mistake');
    expect(dead.reasons).toContain('dead-wait');
  });

  it('flags breaks-yakuhai-pair and breaks-flush reasons appropriately', () => {
    // Yakuhai pair (Z Z) vs non-yakuhai tile:
    // 123m 456p 789s 45s Z Z + 1p -> discarding Z breaks yakuhai pair.
    const yakuhaiHand = [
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
      h('Z', 0),
      h('Z', 1),
      s('pin', 1),
    ];
    const yRes = analyzeDiscardDecision(turnState(yakuhaiHand), 0, h('Z', 0));
    expect(yRes.reasons).toContain('breaks-yakuhai-pair');

    // Flush concentration: 11 man + 2 honors + 1 lone 5p -> discarding 1m breaks flush concentration.
    const flushHand = [
      s('man', 1),
      s('man', 2),
      s('man', 3),
      s('man', 4),
      s('man', 5),
      s('man', 6),
      s('man', 7),
      s('man', 8),
      s('man', 8, 1),
      s('man', 9),
      s('man', 9, 1),
      h('Z', 0),
      h('Z', 1),
      s('pin', 5),
    ];
    const fRes = analyzeDiscardDecision(turnState(flushHand), 0, s('man', 1));
    expect(fRes.reasons).toContain('breaks-flush');
  });
});

describe('analyzeHandTrajectory', () => {
  it('scores a sequence of replay frames with accuracy % and worst-first blunders', () => {
    const start = reduce(
      emptyState(soloRulesFrom(DEFAULT_RULES)),
      { t: 'startHand', seed: 12, dealer: 0 },
      1_700_000_000_000,
    );
    const frames: ReplayFrameLike[] = [{ seq: 0, state: start.state, events: start.events }];

    let state = start.state;
    let seq = 1;
    let madeBlunder = false;

    for (let step = 0; step < 30 && state.phase !== 'resolved'; step++) {
      if (state.phase === 'turn') {
        if (!state.hasDrawn) {
          const r = reduce(state, { t: 'draw', seat: state.turn }, 1_700_000_000_000 + seq * 100);
          state = r.state;
          frames.push({ seq: seq++, state, events: r.events });
          continue;
        }
        const seat = state.turn;
        let tileToDiscard = state.hands[seat][0]!;
        if (seat === 0) {
          const probe = analyzeDiscardDecision(state, 0, state.hands[0][0]!);
          if (!madeBlunder) {
            // Pick the worst discard on turn 1 so we guarantee a recorded mistake/blunder.
            const worst = probe.ranked[probe.ranked.length - 1]!;
            tileToDiscard = worst.tile;
            madeBlunder = true;
          } else {
            tileToDiscard = probe.bestScore.tile;
          }
        }
        const r = reduce(
          state,
          { t: 'discard', seat, tile: tileToDiscard },
          1_700_000_000_000 + seq * 100,
        );
        state = r.state;
        frames.push({ seq: seq++, state, events: r.events });
      } else if (state.phase === 'awaitingClaims') {
        const r = reduce(state, { t: 'resolveClaims', nowMs: 1_700_000_999_000 });
        state = r.state;
        frames.push({ seq: seq++, state, events: r.events });
      }
    }

    const summary = analyzeHandTrajectory(frames, 0);
    expect(summary.seat).toBe(0);
    expect(summary.decisions.length).toBeGreaterThanOrEqual(2);
    expect(
      summary.counts.optimal +
        summary.counts.good +
        summary.counts.inaccuracy +
        summary.counts.mistake,
    ).toBe(summary.decisions.length);
    expect(summary.accuracyPct).toBeGreaterThanOrEqual(0);
    expect(summary.accuracyPct).toBeLessThanOrEqual(100);
    // Subsequent turns used optimal discards, so at least one optimal decision exists.
    expect(summary.counts.optimal).toBeGreaterThanOrEqual(1);
    // Blunders are strictly `'mistake'` grade and sorted worst-first.
    for (let i = 0; i < summary.blunders.length; i++) {
      expect(summary.blunders[i]!.analysis.grade).toBe('mistake');
      if (i > 0) {
        const prev = summary.blunders[i - 1]!.analysis;
        const curr = summary.blunders[i]!.analysis;
        expect(
          prev.shantenDelta > curr.shantenDelta ||
            (prev.shantenDelta === curr.shantenDelta && prev.ukeireDelta >= curr.ukeireDelta),
        ).toBe(true);
      }
    }
    // Backwards-compatible default: claimDecisions stays empty unless includeClaims is true.
    expect(summary.claimDecisions).toEqual([]);
    expect(summary.keyMoments.length).toBeLessThanOrEqual(5);
  });
});

describe('analyzeClaimDecision & trajectory includeClaims/keyMoments', () => {
  function claimState(
    hand: Tile[],
    discardedTile: Tile,
    from: 0 | 1 | 2 | 3 = 3,
    overrides?: Partial<GameState>,
  ): GameState {
    return {
      ...emptyState(DEFAULT_RULES),
      phase: 'awaitingClaims',
      turn: from,
      hasDrawn: false,
      drewThisTurn: false,
      hands: { 0: hand, 1: [], 2: [], 3: [] },
      lastDiscard: { tile: discardedTile, from },
      pendingClaims: {
        discard: { tile: discardedTile, from },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
      wall: new Array(30).fill(s('sou', 1)),
      deadWall: new Array(14).fill(s('sou', 2)),
      ...overrides,
    };
  }

  it('grades taking hu as optimal and passing a legal hu as mistake (missed-win)', () => {
    // Seat 0 waits on 3s/6s (門前清 + 平和 = 2 faan; under faanMin: 0 -> legal hu).
    const tenpaiHand = [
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
    const st = claimState(tenpaiHand, s('sou', 3), 3, {
      rules: { ...DEFAULT_RULES, faanMin: 0 },
    });

    const took = analyzeClaimDecision(st, 0, { kind: 'hu' });
    expect(took.grade).toBe('optimal');
    expect(took.reasons).toContain('takes-win');
    expect(took.bestClaim.kind).toBe('hu');

    const passed = analyzeClaimDecision(st, 0, { kind: 'pass' });
    expect(passed.grade).toBe('mistake');
    expect(passed.reasons).toContain('missed-win');
    expect(passed.bestClaim.kind).toBe('hu');
  });

  it('rewards disciplined pass over low-faan chi under faanMin: 3 and rewards strong yakuhai peng', () => {
    // Under faanMin: 3, seat 0 holds a concealed half-flush-leaning mixed hand where a random
    // off-suit chi opens the hand into low faan (no flush, no yakuhai, no all-triplets).
    const mixedHand = [
      s('man', 1),
      s('man', 2),
      s('man', 4),
      s('man', 5),
      s('man', 7),
      s('man', 8),
      s('pin', 2),
      s('pin', 3),
      s('sou', 5),
      s('sou', 6),
      s('sou', 8),
      h('W', 0),
      h('W', 1),
    ];
    const chiSt = claimState(mixedHand, s('pin', 4), 3, {
      rules: { ...DEFAULT_RULES, faanMin: 3 },
    });
    const badChi = analyzeClaimDecision(chiSt, 0, {
      kind: 'chi',
      with: [s('pin', 2), s('pin', 3)],
    });
    expect(badChi.reasons).toContain('opens-into-low-faan');
    expect(badChi.grade === 'inaccuracy' || badChi.grade === 'mistake').toBe(true);

    const goodPass = analyzeClaimDecision(chiSt, 0, { kind: 'pass' });
    expect(goodPass.grade === 'optimal' || goodPass.grade === 'good').toBe(true);
    expect(goodPass.reasons).toContain('disciplined-pass');

    // Strong yakuhai peng (Z) that strictly improves shanten -> optimal!
    const yakuhaiHand = [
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
      h('Z', 0),
      h('Z', 1),
      s('man', 9),
    ];
    const pengSt = claimState(yakuhaiHand, h('Z', 2), 2, {
      rules: { ...DEFAULT_RULES, faanMin: 1 },
    });
    const tookPeng = analyzeClaimDecision(pengSt, 0, { kind: 'peng' });
    expect(tookPeng.grade).toBe('optimal');
    expect(tookPeng.reasons).toContain('improves-shanten');
  });

  it('advises the fourth dragon only when the hand is open already', () => {
    const rest = [
      ...[s('man', 7), s('man', 8), s('man', 9)],
      ...[s('sou', 4), s('sou', 5), s('pin', 6, 0), s('pin', 6, 1)],
      ...[h('Z', 0), h('Z', 1), h('Z', 2)],
    ];
    const set = [s('pin', 1), s('pin', 2), s('pin', 3)];
    const rules = { ...DEFAULT_RULES, faanMin: 1 as const };
    const closed = claimState([...set, ...rest], h('Z', 3), 2, { rules });
    const open = claimState(rest, h('Z', 3), 2, {
      rules,
      melds: { 0: [{ kind: 'chi', tiles: set, from: 3 }], 1: [], 2: [], 3: [] },
    });
    const grades = (state: GameState) =>
      (['pass', 'gang', 'peng'] as const).map(
        (kind) => analyzeClaimDecision(state, 0, { kind }).grade,
      );
    // Three in hand score as they are, and calling the fourth would give up 門前清.
    expect(grades(closed)).toEqual(['optimal', 'inaccuracy', 'inaccuracy']);
    // Nothing left to give up, and the replacement tile may win.
    expect(grades(open)).toEqual(['good', 'optimal', 'good']);
  });

  it('captures claim decisions and keyMoments when includeClaims is true', () => {
    const tenpaiHand = [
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
    const st0 = claimState(tenpaiHand, s('sou', 3), 3, {
      rules: { ...DEFAULT_RULES, faanMin: 0 },
    });
    const res = reduce(
      st0,
      { t: 'declareClaim', seat: 0, claim: { kind: 'pass' } },
      1_700_000_000_500,
    );
    const frames: ReplayFrameLike[] = [
      { seq: 0, state: st0, events: [] },
      {
        seq: 1,
        state: res.state,
        events: res.events,
      },
    ];

    const withoutClaims = analyzeHandTrajectory(frames, 0);
    expect(withoutClaims.claimDecisions).toHaveLength(0);

    const withClaims = analyzeHandTrajectory(frames, 0, { includeClaims: true });
    expect(withClaims.claimDecisions).toHaveLength(1);
    expect(withClaims.claimDecisions[0]?.analysis.grade).toBe('mistake');
    expect(withClaims.claimDecisions[0]?.analysis.reasons).toContain('missed-win');
    expect(withClaims.keyMoments.some((m) => m.kind === 'claim-mistake' && m.seq === 1)).toBe(true);
  });

  it('grades a whole hand for the cost of its parts, with one look-ahead per decision', () => {
    const start = reduce(
      emptyState(soloRulesFrom(DEFAULT_RULES)),
      { t: 'startHand', seed: 77, dealer: 0 },
      1_700_000_000_000,
    );
    const frames: ReplayFrameLike[] = [{ seq: 0, state: start.state, events: start.events }];
    let state = start.state;
    let seq = 1;

    while (frames.length < 200 && state.phase !== 'resolved') {
      if (state.phase === 'turn') {
        if (!state.hasDrawn) {
          const r = reduce(state, { t: 'draw', seat: state.turn }, 1_700_000_000_000 + seq * 100);
          state = r.state;
          frames.push({ seq: seq++, state, events: r.events });
        } else {
          const tile = state.hands[state.turn][state.hands[state.turn].length - 1]!;
          const r = reduce(
            state,
            { t: 'discard', seat: state.turn, tile },
            1_700_000_000_000 + seq * 100,
          );
          state = r.state;
          frames.push({ seq: seq++, state, events: r.events });
        }
      } else if (state.phase === 'awaitingClaims') {
        const r = reduce(state, { t: 'resolveClaims', nowMs: 1_700_000_999_000 });
        state = r.state;
        frames.push({ seq: seq++, state, events: r.events });
      }
    }
    expect(state.phase).toBe('resolved');

    const analyze = (part: ReplayFrameLike[]) =>
      countHandEvaluations(() => analyzeHandTrajectory(part, 0, { includeClaims: true }));
    const { result: summary, evaluations } = analyze(frames);
    const quarter = Math.ceil(frames.length / 4);
    const inQuarters = [0, 1, 2, 3].reduce(
      // One frame of overlap, because a decision spans two frames.
      // Copies, because a move that has been graded is not graded again.
      (sum, i) =>
        sum +
        analyze(structuredClone(frames.slice(i * quarter, (i + 1) * quarter + 1))).evaluations,
      0,
    );
    expect(evaluations).toBeLessThan(1.5 * inQuarters);

    const decisions = summary.decisions.length + summary.claimDecisions.length;
    // One decision takes about 90, so doing the work twice is over the limit.
    expect(evaluations / decisions).toBeLessThan(150);

    const again = analyze([...frames]);
    // Only which claims were legal is looked at again.
    expect(again.evaluations).toBeLessThan(evaluations / 50);
    expect(again.result).toEqual(summary);
    expect(analyze(structuredClone(frames)).result).toEqual(summary);
  });
});

describe('buildDecisionHeatmap & compareSeatAccuracy', () => {
  it('builds chronological timeline heatmap markers and matches per-seat analyzeHandTrajectory', () => {
    const start = reduce(
      emptyState(soloRulesFrom(DEFAULT_RULES)),
      { t: 'startHand', seed: 33, dealer: 0 },
      1_700_000_000_000,
    );
    const frames: ReplayFrameLike[] = [{ seq: 0, state: start.state, events: start.events }];
    let state = start.state;
    let seq = 1;

    while (frames.length < 48 && state.phase !== 'resolved') {
      if (state.phase === 'turn') {
        if (!state.hasDrawn) {
          const r = reduce(state, { t: 'draw', seat: state.turn }, 1_700_000_000_000 + seq * 100);
          state = r.state;
          frames.push({ seq: seq++, state, events: r.events });
        } else {
          const tile = state.hands[state.turn][0]!;
          const r = reduce(
            state,
            { t: 'discard', seat: state.turn, tile },
            1_700_000_000_000 + seq * 100,
          );
          state = r.state;
          frames.push({ seq: seq++, state, events: r.events });
        }
      } else if (state.phase === 'awaitingClaims') {
        const r = reduce(state, { t: 'resolveClaims', nowMs: 1_700_000_999_000 });
        state = r.state;
        frames.push({ seq: seq++, state, events: r.events });
      }
    }

    // 1. Verify compareSeatAccuracy agrees 100% with per-seat analyzeHandTrajectory across all 4 seats.
    const comparison = compareSeatAccuracy(frames, { includeClaims: true });
    expect(comparison).toHaveLength(4);
    for (const seat of SEATS) {
      const entry = comparison[seat]!;
      const single = analyzeHandTrajectory(frames, seat, { includeClaims: true });
      expect(entry.seat).toBe(seat);
      expect(entry.decisions).toBe(single.decisions.length + single.claimDecisions.length);
      expect(entry.optimal).toBe(single.counts.optimal);
      expect(entry.good).toBe(single.counts.good);
      expect(entry.inaccuracy).toBe(single.counts.inaccuracy);
      expect(entry.blunders).toBe(single.counts.mistake);
      expect(entry.accuracyPct).toBe(single.accuracyPct);
    }

    // 2. Verify buildDecisionHeatmap maps seq -> exact frameIndex, sorted ascending, valid severity.
    const traj0 = analyzeHandTrajectory(frames, 0, { includeClaims: true });
    const heatmap = buildDecisionHeatmap(traj0, frames);
    expect(heatmap.length).toBe(traj0.decisions.length + traj0.claimDecisions.length);
    for (let i = 0; i < heatmap.length; i++) {
      const m = heatmap[i]!;
      expect(frames[m.frameIndex]?.seq).toBe(m.seq);
      expect(m.severity).toBeGreaterThanOrEqual(0);
      expect(m.severity).toBeLessThanOrEqual(3);
      expect(m.label.length).toBeGreaterThan(0);
      if (i > 0) {
        expect(m.seq).toBeGreaterThanOrEqual(heatmap[i - 1]!.seq);
      }
    }
  });
});

describe('compareDiscardCandidates', () => {
  it('compares shanten, ukeire, faanMin scorable tenpai, safety tie-breaking, identical-face ties, and copy-less tiles', () => {
    // 1. Shanten advantage: 123m 456p 789s 45s 88p + 1p -> 1p (tenpai) beats 4s (1-shanten).
    const tenpaiChoice = [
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
      s('pin', 1),
    ];
    const st1 = turnState(tenpaiChoice);
    const cmpSh = compareDiscardCandidates(st1, 0, s('pin', 1), s('sou', 4));
    expect(cmpSh.preferred).toBe('a');
    expect(cmpSh.shantenDelta).toBe(-1);
    expect(cmpSh.reasons).toContain('better-shanten');
    expect(cmpSh.a.waitShape?.kind).toBe('ryanmen');
    expect(cmpSh.a.waits).toHaveLength(2);
    expect(cmpSh.b.waits).toEqual([]);

    // Identical face tie (including copy-less synthetic tiles).
    const copyless1p = { kind: 'suit', suit: 'pin', rank: 1 } as unknown as Tile;
    const cmpTie = compareDiscardCandidates(st1, 0, s('pin', 1), copyless1p);
    expect(cmpTie.preferred).toBe('tie');
    expect(cmpTie.reasons).toEqual(['identical-face']);

    // 2. Ukeire advantage at equal shanten: 123p 789p 456s 88s 3m 5m 6m -> 3m (8 live) beats 6m (4 live).
    const ukeireHand = [
      s('pin', 1),
      s('pin', 2),
      s('pin', 3),
      s('pin', 7),
      s('pin', 8),
      s('pin', 9),
      s('sou', 4),
      s('sou', 5),
      s('sou', 6),
      s('sou', 8, 0),
      s('sou', 8, 1),
      s('man', 3),
      s('man', 5),
      s('man', 6),
    ];
    const cmpUk = compareDiscardCandidates(turnState(ukeireHand), 0, s('man', 6), s('man', 3));
    expect(cmpUk.preferred).toBe('b');
    expect(cmpUk.shantenDelta).toBe(0);
    expect(cmpUk.ukeireDelta).toBe(-4);
    expect(cmpUk.reasons).toContain('more-live-waits');

    // 3. faanMin scorable-tenpai preference: open chi(123m), 456m 789m 222m 5m 5p under faanMin: 3
    //    with 1 copy of 5m in discards -> 5p (清一色, 1 live copy, qualifies!) beats 5m (0 faan, 3 live copies!).
    const faanHand = [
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
    const faanState = turnState(faanHand, {
      rules: { ...DEFAULT_RULES, faanMin: 3 },
      melds: {
        0: [{ kind: 'chi', tiles: [s('man', 1), s('man', 2, 3), s('man', 3)], from: 3 }],
        1: [],
        2: [],
        3: [],
      },
      discards: { 0: [s('man', 5, 2)], 1: [], 2: [], 3: [] },
    });
    const cmpFaan = compareDiscardCandidates(faanState, 0, s('pin', 5), s('man', 5));
    expect(cmpFaan.preferred).toBe('a');
    expect(cmpFaan.a.meetsFaanMin).toBe(true);
    expect(cmpFaan.b.meetsFaanMin).toBe(false);
    expect(cmpFaan.reasons[0]).toBe('meets-faan-min');

    // 4. Danger tie-breaking when shanten/ukeire/waitShape tie:
    //    123m 456p 789s 45s 88p + stray 1p vs stray 9p (actually make 2 isolated floaters: 1p and 5m):
    //    Both discarding 1p (leaves 1-shanten? Use 123m 456p 45s 78s 88p + 1p + 5m -> wait, both leave identical shanten & ukeire!).
    //    Use two non-yakuhai honors W vs N where W is genbutsu to all opponents and N is live -> W wins via safer-discard!
    const safeHand = [
      s('man', 1),
      s('man', 2),
      s('man', 3),
      s('pin', 4),
      s('pin', 5),
      s('pin', 6),
      s('sou', 4),
      s('sou', 5),
      s('sou', 7),
      s('sou', 8),
      s('pin', 8, 0),
      s('pin', 8, 1),
      h('W', 0),
      h('N', 0),
    ];
    const safeState = turnState(safeHand, {
      discards: {
        0: [],
        1: [h('W', 1)],
        2: [h('W', 2)],
        3: [h('W', 3)],
      },
    });
    const cmpSafe = compareDiscardCandidates(safeState, 0, h('W', 0), h('N', 0));
    expect(cmpSafe.preferred).toBe('a');
    expect(cmpSafe.dangerScoreDelta).toBeLessThan(0);
    expect(cmpSafe.reasons).toContain('safer-discard');
    expect(cmpSafe.a.nextDrawImprovePct).toBe(
      simulateDiscardOutcome(safeState, 0, h('W', 0)).improvePct,
    );
    expect(cmpSafe.b.nextDrawImprovePct).toBe(
      simulateDiscardOutcome(safeState, 0, h('N', 0)).improvePct,
    );
  });
});

describe('simulateDiscardOutcome', () => {
  it('computes exact winning draw probability on a tenpai hand', () => {
    // 123m 456p 789s 45s 88p + 1p -> discarding 1p reaches tenpai waiting on 3s/6s (8 live copies out of 122 unseen).
    const hand = [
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
      s('pin', 1),
    ];
    const state = turnState(hand);
    const sim = simulateDiscardOutcome(state, 0, s('pin', 1));

    expect(sim.seat).toBe(0);
    expect(sim.shanten).toBe(0);
    expect(sim.totalImprovingCopies).toBe(8);
    expect(sim.totalUnseenTiles).toBe(122);
    expect(sim.improvePct).toBe(6.6); // round(8 / 122 * 100, 1) = 6.6
    expect(sim.improvingFaces.map((f) => tileLabel(f.face))).toEqual(['3s', '6s']);
    for (const f of sim.improvingFaces) {
      expect(f.remainingCopies).toBe(4);
      expect(f.nextShanten).toBe(-1);
      expect(f.nextUkeire).toBe(0);
    }
    expect(sim.totalImprovingCopies).toBeLessThanOrEqual(sim.totalUnseenTiles);
  });

  it('evaluates 1-shanten hands with follow-up nextUkeire and sorts by nextShanten asc then remainingCopies desc', () => {
    // 123m 456p 45s 78s 88p 2m + 9p -> discarding 9p leaves 1-shanten improving on 3s, 6s, 9s.
    // Put 2 copies of 3s in discards so 3s has 2 remaining copies while 6s and 9s have 4 each.
    // Among 6s and 9s (both 4 copies, nextShanten=0), 6s completes 45678s (nextUkeire=11) vs 9s (nextUkeire=6 after 2x 3s dead).
    const hand = [
      s('man', 1),
      s('man', 2),
      s('man', 3),
      s('pin', 4),
      s('pin', 5),
      s('pin', 6),
      s('sou', 4),
      s('sou', 5),
      s('sou', 7),
      s('sou', 8),
      s('pin', 8, 0),
      s('pin', 8, 1),
      s('man', 2, 1),
      s('pin', 9),
    ];
    const state = turnState(hand, {
      discards: { 0: [], 1: [s('sou', 3, 0), s('sou', 3, 1)], 2: [], 3: [] },
    });
    const sim = simulateDiscardOutcome(state, 0, s('pin', 9));

    expect(sim.shanten).toBe(1);
    expect(sim.totalUnseenTiles).toBe(136 - 14 - 2);
    expect(sim.improvingFaces.map((f) => tileLabel(f.face))).toEqual(['6s', '9s', '3s']);
    expect(sim.improvingFaces[0]).toMatchObject({
      remainingCopies: 4,
      nextShanten: 0,
      nextUkeire: 9, // 3s (2 live) + 6s (3 live) + 9s (4 live) = 9
    });
    expect(sim.improvingFaces[1]).toMatchObject({
      remainingCopies: 4,
      nextShanten: 0,
      nextUkeire: 6, // 3s (2 live) + 6s (4 live) = 6
    });
    expect(sim.improvingFaces[2]).toMatchObject({
      remainingCopies: 2,
      nextShanten: 0,
      nextUkeire: 8, // 6s (4 live) + 9s (4 live) = 8
    });
    expect(sim.totalImprovingCopies).toBe(10);
    expect(sim.improvePct).toBe(8.3); // round(10 / 120 * 100, 1) = 8.3
    expect(sim.totalImprovingCopies).toBeLessThanOrEqual(sim.totalUnseenTiles);
  });

  it('reports 4-copy exhausted faces with remainingCopies === 0 and 0% when all waits are dead', () => {
    // 123p 789p 456s 88s 3m 5m 6m with all 4 copies of 4m in discards.
    const hand = [
      s('pin', 1),
      s('pin', 2),
      s('pin', 3),
      s('pin', 7),
      s('pin', 8),
      s('pin', 9),
      s('sou', 4),
      s('sou', 5),
      s('sou', 6),
      s('sou', 8, 0),
      s('sou', 8, 1),
      s('man', 3),
      s('man', 5),
      s('man', 6),
    ];
    const state = turnState(hand, {
      discards: {
        0: [s('man', 4, 0)],
        1: [s('man', 4, 1)],
        2: [s('man', 4, 2)],
        3: [s('man', 4, 3)],
      },
    });

    // Discard 3m -> tenpai on 7m (4 live) and 4m (0 live).
    const simLive = simulateDiscardOutcome(state, 0, s('man', 3));
    expect(simLive.shanten).toBe(0);
    expect(simLive.improvingFaces.map((f) => tileLabel(f.face))).toEqual(['7m', '4m']);
    expect(simLive.improvingFaces[0]?.remainingCopies).toBe(4);
    expect(simLive.improvingFaces[1]?.remainingCopies).toBe(0);
    expect(simLive.totalImprovingCopies).toBe(4);
    expect(simLive.totalUnseenTiles).toBe(118);
    expect(simLive.improvePct).toBe(3.4);

    // Discard 6m -> dead kanchan wait on 4m (0 live).
    const simDead = simulateDiscardOutcome(state, 0, s('man', 6));
    expect(simDead.shanten).toBe(0);
    expect(simDead.improvingFaces).toHaveLength(1);
    expect(simDead.improvingFaces[0]?.remainingCopies).toBe(0);
    expect(simDead.totalImprovingCopies).toBe(0);
    expect(simDead.improvePct).toBe(0);
  });

  it('respects concealed-gang fog-of-war for opponents while counting own concealed gangs', () => {
    const hand = [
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
      s('pin', 1),
    ];
    // Seat 0 holds 11 concealed tiles + own concealed gang of 7s (4 tiles, visible to seat 0).
    // Opponent seat 1 has a concealed gang of 3s (4 tiles, hidden under fog-of-war!).
    const state = turnState(hand, {
      melds: {
        0: [
          {
            kind: 'gang-concealed',
            tiles: [s('sou', 7, 0), s('sou', 7, 1), s('sou', 7, 2), s('sou', 7, 3)],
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
    const sim = simulateDiscardOutcome(state, 0, s('pin', 1));

    expect(sim.shanten).toBe(0);
    // Own concealed gang (4 tiles) + 11-tile hand = 15 visible tiles -> 136 - 15 = 121 unseen.
    // Opponent's concealed gang of 3s MUST NOT be leaked into 3s remainingCopies or unseen count!
    expect(sim.totalUnseenTiles).toBe(121);
    const wait3s = sim.improvingFaces.find((f) => sameFace(f.face, s('sou', 3)));
    const wait6s = sim.improvingFaces.find((f) => sameFace(f.face, s('sou', 6)));
    expect(wait3s?.remainingCopies).toBe(4);
    expect(wait6s?.remainingCopies).toBe(4);
    expect(sim.totalImprovingCopies).toBe(8);
    expect(sim.totalImprovingCopies).toBeLessThanOrEqual(sim.totalUnseenTiles);
  });

  it('handles copy-less synthetic tiles and maintains totalImprovingCopies <= totalUnseenTiles across real hands', () => {
    const handCopyless = [
      { kind: 'suit', suit: 'man', rank: 1 },
      { kind: 'suit', suit: 'man', rank: 2 },
      { kind: 'suit', suit: 'man', rank: 3 },
      { kind: 'suit', suit: 'pin', rank: 4 },
      { kind: 'suit', suit: 'pin', rank: 5 },
      { kind: 'suit', suit: 'pin', rank: 6 },
      { kind: 'suit', suit: 'sou', rank: 7 },
      { kind: 'suit', suit: 'sou', rank: 8 },
      { kind: 'suit', suit: 'sou', rank: 9 },
      { kind: 'suit', suit: 'sou', rank: 4 },
      { kind: 'suit', suit: 'sou', rank: 5 },
      { kind: 'suit', suit: 'pin', rank: 8 },
      { kind: 'suit', suit: 'pin', rank: 8 },
      { kind: 'suit', suit: 'pin', rank: 1 },
    ] as unknown as Tile[];
    const discardCopyless = { kind: 'suit', suit: 'pin', rank: 1 } as unknown as Tile;
    const sim = simulateDiscardOutcome(turnState(handCopyless), 0, discardCopyless);

    expect(sim.shanten).toBe(0);
    expect(sim.totalImprovingCopies).toBe(8);
    expect(sim.totalUnseenTiles).toBe(122);
    expect(sim.improvePct).toBe(6.6);

    // Check invariants across every distinct discard on a fresh dealt hand.
    const dealt = reduce(
      emptyState(DEFAULT_RULES),
      { t: 'startHand', seed: 42, dealer: 0 },
      1_700_000_000_000,
    ).state;
    for (const tile of dealt.hands[0]) {
      const out = simulateDiscardOutcome(dealt, 0, tile);
      expect(out.totalUnseenTiles).toBe(136 - 14);
      expect(out.totalImprovingCopies).toBeGreaterThanOrEqual(0);
      expect(out.totalImprovingCopies).toBeLessThanOrEqual(out.totalUnseenTiles);
      expect(out.improvePct).toBeGreaterThanOrEqual(0);
      expect(out.improvePct).toBeLessThanOrEqual(100);
      const summed = out.improvingFaces.reduce((acc, f) => acc + f.remainingCopies, 0);
      expect(summed).toBe(out.totalImprovingCopies);
    }
  });
});

describe('compareClaimDecision', () => {
  function claimState(
    hand: Tile[],
    discardedTile: Tile,
    from: 0 | 1 | 2 | 3 = 3,
    overrides?: Partial<GameState>,
  ): GameState {
    return {
      ...emptyState(DEFAULT_RULES),
      phase: 'awaitingClaims',
      turn: from,
      hasDrawn: false,
      drewThisTurn: false,
      hands: { 0: hand, 1: [], 2: [], 3: [] },
      lastDiscard: { tile: discardedTile, from },
      pendingClaims: {
        discard: { tile: discardedTile, from },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
      discards: { 0: [], 1: [], 2: [], 3: [discardedTile] },
      wall: new Array(30).fill(s('sou', 1)),
      deadWall: new Array(14).fill(s('sou', 2)),
      ...overrides,
    };
  }

  it('compares peng/chi/gang vs pass, surfacing tenpai grade, concealed preservation, and shanten improvements', () => {
    // 1. Strong yakuhai peng into tenpai vs pass:
    //    123m 456p 45s 88p ZZ 9m -> peng Z + discard 9m enters strong tenpai (8 live outs on 3s/6s)!
    const yakuhaiHand = [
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
      h('Z', 0),
      h('Z', 1),
      s('man', 9),
    ];
    const pengSt = claimState(yakuhaiHand, h('Z', 2), 2, {
      rules: { ...DEFAULT_RULES, faanMin: 1 },
      discards: { 0: [], 1: [], 2: [h('Z', 2)], 3: [] },
    });
    const cmpPeng = compareClaimDecision(pengSt, 0, h('Z', 2), { kind: 'pass' }, { kind: 'peng' });
    expect(cmpPeng.isSameAction).toBe(false);
    expect(cmpPeng.chosen.isConcealed).toBe(true);
    expect(cmpPeng.optimal.isConcealed).toBe(false);
    expect(cmpPeng.chosen.shanten).toBe(1);
    expect(cmpPeng.optimal.shanten).toBe(0);
    expect(cmpPeng.shantenDelta).toBe(-1);
    expect(cmpPeng.optimal.tenpaiGrade?.grade).toBe('strong');
    expect(cmpPeng.optimal.bestDiscard).not.toBeNull();
    expect(cmpPeng.reasons.some((r) => /strong tenpai/i.test(r))).toBe(true);

    // 2. Exposed gang vs pass on yakuhai dragon Z:
    const gangHand = [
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
      h('Z', 0),
      h('Z', 1),
      h('Z', 2),
    ];
    const gangSt = claimState(gangHand, h('Z', 3), 2, {
      rules: { ...DEFAULT_RULES, faanMin: 1 },
      discards: { 0: [], 1: [], 2: [h('Z', 3)], 3: [] },
    });
    const cmpGang = compareClaimDecision(gangSt, 0, h('Z', 3), { kind: 'gang' }, { kind: 'pass' });
    expect(cmpGang.chosen.action.kind).toBe('gang');
    expect(cmpGang.chosen.isConcealed).toBe(false);
    expect(cmpGang.optimal.isConcealed).toBe(true);
    expect(cmpGang.chosen.tenpaiGrade?.grade).toBe('strong');
    expect(cmpGang.reasons.some((r) => /門前清|concealed/i.test(r))).toBe(true);

    // 3. Matching action returns isSameAction: true.
    const same = compareClaimDecision(pengSt, 0, h('Z', 2), { kind: 'peng' }, { kind: 'peng' });
    expect(same.isSameAction).toBe(true);
    expect(same.shantenDelta).toBe(0);
    expect(same.ukeireDelta).toBe(0);
    expect(same.reasons).toEqual(['Matches the optimal claim decision.']);
  });

  it('flags dead / below-faan-min tenpai traps when opening chi and preserves concealed bonus when passing', () => {
    // 1. Below-faan-min trap under faanMin: 3:
    //    456p 789s 45s 88p 23m 9p -> chi [123m] on 1m + discard 9p enters open 0-faan tenpai ('dead')!
    const chiTrapHand = [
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
      s('man', 2),
      s('man', 3),
      s('pin', 9),
    ];
    const chiTrapSt = claimState(chiTrapHand, s('man', 1), 3, {
      rules: { ...DEFAULT_RULES, faanMin: 3 },
    });
    const cmpTrap = compareClaimDecision(
      chiTrapSt,
      0,
      s('man', 1),
      { kind: 'chi', with: [s('man', 2), s('man', 3)] },
      { kind: 'pass' },
    );
    expect(cmpTrap.chosen.shanten).toBe(0);
    expect(cmpTrap.chosen.tenpaiGrade?.grade).toBe('dead');
    expect(cmpTrap.chosen.tenpaiGrade?.reasons).toContain('below-faan-min');
    expect(cmpTrap.optimal.isConcealed).toBe(true);
    expect(cmpTrap.reasons.some((r) => /3-faan minimum/i.test(r))).toBe(true);
    expect(cmpTrap.reasons.some((r) => /門前清|concealed/i.test(r))).toBe(true);

    // 2. 0-live-copy dead tenpai trap: chi completes 123m into kanchan 4m (35m) when all 4x 4m are discarded.
    const deadWaitHand = [
      s('pin', 4),
      s('pin', 5),
      s('pin', 6),
      s('sou', 7),
      s('sou', 8),
      s('sou', 9),
      s('man', 3),
      s('man', 5),
      s('pin', 8, 0),
      s('pin', 8, 1),
      s('sou', 1),
      s('sou', 2),
      s('pin', 9),
    ];
    const deadWaitSt = claimState(deadWaitHand, s('sou', 3), 3, {
      rules: { ...DEFAULT_RULES, faanMin: 0 },
      discards: {
        0: [s('man', 4, 0)],
        1: [s('man', 4, 1)],
        2: [s('man', 4, 2)],
        3: [s('man', 4, 3), s('sou', 3)],
      },
    });
    const cmpDead = compareClaimDecision(
      deadWaitSt,
      0,
      s('sou', 3),
      { kind: 'chi', with: [s('sou', 1), s('sou', 2)] },
      { kind: 'pass' },
    );
    expect(cmpDead.chosen.tenpaiGrade?.grade).toBe('dead');
    expect(cmpDead.chosen.tenpaiGrade?.totalLiveCopies).toBe(0);
    expect(cmpDead.reasons.some((r) => /no unseen winning tiles/i.test(r))).toBe(true);
  });

  it('is strictly fog-of-war invariant and looks no further ahead than one draw', () => {
    const hand = [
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
      h('Z', 0),
      h('Z', 1),
      s('man', 9),
    ];
    const baseState = claimState(hand, h('Z', 2), 2, {
      rules: { ...DEFAULT_RULES, faanMin: 1 },
      discards: { 0: [], 1: [], 2: [h('Z', 2)], 3: [] },
    });

    // Mutate hidden wall, opponent hands, and opponent concealed gang with seat 0's wait tiles (3s/6s)!
    // Fog-of-war invariance requires byte-for-byte identical ClaimComparisonReport output!
    const mutatedHiddenState: GameState = {
      ...baseState,
      wall: [s('sou', 3, 0), s('sou', 3, 1), s('sou', 6, 0)],
      hands: {
        ...baseState.hands,
        1: [s('sou', 3, 2), s('sou', 3, 3), s('sou', 6, 1), s('sou', 6, 2)],
        2: [s('sou', 6, 3)],
      },
      melds: {
        ...baseState.melds,
        1: [
          {
            kind: 'gang-concealed',
            tiles: [s('sou', 3, 0), s('sou', 3, 1), s('sou', 3, 2), s('sou', 3, 3)],
          },
        ],
      },
    };

    const { result: r1, evaluations } = countHandEvaluations(() =>
      compareClaimDecision(baseState, 0, h('Z', 2), { kind: 'pass' }, { kind: 'peng' }),
    );
    const r2 = compareClaimDecision(
      mutatedHiddenState,
      0,
      h('Z', 2),
      { kind: 'pass' },
      { kind: 'peng' },
    );
    expect(r2).toEqual(r1);
    expect(r1.optimal.tenpaiGrade?.totalLiveCopies).toBe(8);

    // The shanten of 14 discards and of 34 draws after each. A second draw would multiply it by 34.
    expect(evaluations).toBeLessThan(14 * 35);
  });
});

describe('ReplayAnalysisContext — unified single-pass parity & deduplication', () => {
  function recordMultiHandReplay(opts: {
    rules: GameState['rules'];
    baseSeed: number;
    handCount: number;
  }): ReplayFrameLike[] {
    const frames: ReplayFrameLike[] = [];
    let seq = 0;
    let state = emptyState(opts.rules);
    frames.push({ seq: seq++, state, events: [] });

    const push = (res: { state: GameState; events: Event[] }) => {
      state = res.state;
      frames.push({ seq: seq++, state, events: res.events });
    };

    push(reduce(state, { t: 'startHand', seed: opts.baseSeed, dealer: 0 }, 1_700_000_000_000));

    for (let handIdx = 0; handIdx < opts.handCount; handIdx++) {
      let steps = 0;
      while (state.phase !== 'resolved' && steps < 420) {
        steps++;
        const nowMs = 1_700_000_000_000 + handIdx * 150_000 + steps * 100;
        if (state.phase === 'turn') {
          const seat = state.turn;
          if (!state.hasDrawn) {
            push(reduce(state, { t: 'draw', seat }, nowMs));
            continue;
          }
          if (state.drewThisTurn && scoredTsumoFaan(state, seat) !== null) {
            push(reduce(state, { t: 'declareWin', seat, selfDraw: true }, nowMs));
            continue;
          }
          const special = specialShapeOptionsFromRules(state.rules);
          const ranked = rankDiscards({
            hand: state.hands[seat],
            exposedMelds: state.melds[seat].length,
            ...special,
            yakuhai: { dealer: state.dealer, prevailingWind: state.prevailingWind, seat },
          });
          // Mix suboptimal seat 0 discards with optimal play on other seats so blunders,
          // report cards, and turning-point highlights are all exercised across hands.
          const chosen =
            seat === 0 && steps % 4 === 0 ? ranked[ranked.length - 1]!.tile : ranked[0]!.tile;
          push(reduce(state, { t: 'discard', seat, tile: chosen }, nowMs));
        } else if (state.phase === 'awaitingClaims' && state.pendingClaims && state.lastDiscard) {
          let acted = false;
          for (const seat of SEATS) {
            if (state.phase !== 'awaitingClaims' || !state.pendingClaims || !state.lastDiscard) {
              break;
            }
            if (seat === state.lastDiscard.from) continue;
            if (state.pendingClaims.submitted[seat] !== undefined) continue;
            const tile = state.lastDiscard.tile;
            const legal = legalClaimsFor(state, seat);
            const special = specialShapeOptionsFromRules(state.rules);
            const curSh = shanten({
              hand: state.hands[seat],
              exposedMelds: state.melds[seat].length,
              ...special,
            });
            let claim:
              | { kind: 'pass' | 'peng' | 'gang' | 'hu' }
              | { kind: 'chi'; with: [Tile, Tile] } = { kind: 'pass' };
            if (canScoredHu(state, seat, tile)) {
              claim = { kind: 'hu' };
            } else if (legal.includes('peng')) {
              const after = removeFirstFace(removeFirstFace(state.hands[seat], tile), tile);
              const nextSh = shanten({
                hand: after,
                exposedMelds: state.melds[seat].length + 1,
                ...special,
              });
              if (nextSh < curSh) claim = { kind: 'peng' };
            } else if (legal.includes('chi')) {
              for (const pair of chiOptions(state.hands[seat], tile)) {
                const after = removeFirstFace(removeFirstFace(state.hands[seat], pair[0]), pair[1]);
                const nextSh = shanten({
                  hand: after,
                  exposedMelds: state.melds[seat].length + 1,
                  ...special,
                });
                if (nextSh < curSh) {
                  claim = { kind: 'chi', with: pair };
                  break;
                }
              }
            }
            push(reduce(state, { t: 'declareClaim', seat, claim }, nowMs));
            acted = true;
          }
          if (!acted && state.phase === 'awaitingClaims') {
            push(reduce(state, { t: 'resolveClaims', nowMs: nowMs + 20_000 }, nowMs + 20_000));
          }
        }
      }
      if (handIdx + 1 < opts.handCount && state.phase === 'resolved') {
        const nextNow = 1_700_000_000_000 + (handIdx + 1) * 150_000;
        push(startNextHand(state, opts.baseSeed + handIdx + 1, nextNow));
      }
    }

    return frames;
  }

  it('produces bit-for-bit identical trajectories, match summaries, report cards, and highlights across all 4 seats under casual and 3-faan rules', () => {
    const ruleSets = [
      soloRulesFrom({ ...DEFAULT_RULES, ...getRulePreset('casual').rules }),
      soloRulesFrom({ ...DEFAULT_RULES, ...getRulePreset('classic-3faan').rules }),
    ];

    for (let rIdx = 0; rIdx < ruleSets.length; rIdx++) {
      const frames = recordMultiHandReplay({
        rules: ruleSets[rIdx]!,
        baseSeed: 210 + rIdx * 37,
        handCount: 3,
      });

      const ctx = createReplayAnalysisContext(frames);
      const sharedSeats = compareSeatAccuracy(frames, { includeClaims: true, context: ctx });
      const standaloneSeats = compareSeatAccuracy(structuredClone(frames), { includeClaims: true });
      expect(sharedSeats).toEqual(standaloneSeats);

      for (const seat of SEATS) {
        const sharedTraj = analyzeHandTrajectory(frames, seat, {
          includeClaims: true,
          context: ctx,
        });
        const standaloneTraj = analyzeHandTrajectory(structuredClone(frames), seat, {
          includeClaims: true,
        });
        expect(sharedTraj).toEqual(standaloneTraj);

        const sharedMatch = analyzeMatchFrames(frames, seat, { context: ctx });
        const standaloneMatch = analyzeMatchFrames(structuredClone(frames), seat);
        expect(sharedMatch).toEqual(standaloneMatch);

        const sharedCard = buildPlayerReportCard(frames, seat, { context: ctx });
        const standaloneCard = buildPlayerReportCard(structuredClone(frames), seat);
        expect(sharedCard).toEqual(standaloneCard);

        const sharedPovHighlights = extractMatchHighlights(frames, {
          povSeat: seat,
          context: ctx,
        });
        const standalonePovHighlights = extractMatchHighlights(structuredClone(frames), {
          povSeat: seat,
        });
        expect(sharedPovHighlights).toEqual(standalonePovHighlights);
      }

      const sharedOmniscient = extractMatchHighlights(frames, { context: ctx });
      const standaloneOmniscient = extractMatchHighlights(structuredClone(frames));
      expect(sharedOmniscient).toEqual(standaloneOmniscient);
    }
  });

  it('eliminates redundant discard/claim grading, claim-window lookups, and frame-danger work across the full Replay Review pipeline', () => {
    const frames = recordMultiHandReplay({
      rules: soloRulesFrom({ ...DEFAULT_RULES, ...getRulePreset('casual').rules }),
      baseSeed: 315,
      handCount: 3,
    });

    const rankSpy = vi.spyOn(heuristicModule, 'rankDiscards');
    const claimAnswerSpy = vi.spyOn(replayFramesModule, 'claimAnswerBetween');
    const dangerSpy = vi.spyOn(dangerModule, 'summarizeFrameDanger');

    try {
      const ctx = createReplayAnalysisContext(frames);

      // Pass 1: grade all 4 seats once via compareSeatAccuracy (exact ReplayAnalysisPanel order).
      const seatAccuracy = compareSeatAccuracy(frames, { includeClaims: true, context: ctx });
      expect(seatAccuracy).toHaveLength(4);
      const rankCallsAfterSeatPass = rankSpy.mock.calls.length;
      const claimCallsAfterSeatPass = claimAnswerSpy.mock.calls.length;
      expect(rankCallsAfterSeatPass).toBeGreaterThan(0);
      expect(claimCallsAfterSeatPass).toBeGreaterThan(0);

      // Pass 2: analyzeHandTrajectory for every seat reuses cached decisions with 0 re-grading.
      for (const seat of SEATS) {
        analyzeHandTrajectory(frames, seat, { includeClaims: true, context: ctx });
      }
      expect(rankSpy.mock.calls.length).toBe(rankCallsAfterSeatPass);
      expect(claimAnswerSpy.mock.calls.length).toBe(claimCallsAfterSeatPass);

      // Pass 3: buildPlayerReportCard for every seat reuses cached decisions with 0 re-grading.
      for (const seat of SEATS) {
        buildPlayerReportCard(frames, seat, { context: ctx });
      }
      expect(rankSpy.mock.calls.length).toBe(rankCallsAfterSeatPass);
      expect(claimAnswerSpy.mock.calls.length).toBe(claimCallsAfterSeatPass);
      const dangerCallsAfterReportCards = dangerSpy.mock.calls.length;
      expect(dangerCallsAfterReportCards).toBeGreaterThan(0);

      // Pass 4: extractMatchHighlights (omniscient + all 4 POV seats) reuses cached grades &
      // cached frame danger with 0 re-grading, 0 claimAnswerBetween, and 0 summarizeFrameDanger!
      extractMatchHighlights(frames, { context: ctx });
      for (const seat of SEATS) {
        extractMatchHighlights(frames, { povSeat: seat, context: ctx });
      }
      expect(rankSpy.mock.calls.length).toBe(rankCallsAfterSeatPass);
      expect(claimAnswerSpy.mock.calls.length).toBe(claimCallsAfterSeatPass);
      expect(dangerSpy.mock.calls.length).toBe(dangerCallsAfterReportCards);

      // Pass 5: analyzeMatchFrames for every seat incurs 0 claimAnswerBetween calls and
      // re-running analyzeMatchFrames a second time incurs 0 additional rankDiscards calls.
      for (const seat of SEATS) {
        analyzeMatchFrames(frames, seat, { context: ctx });
      }
      expect(claimAnswerSpy.mock.calls.length).toBe(claimCallsAfterSeatPass);
      const rankCallsAfterMatchBreakdown = rankSpy.mock.calls.length;
      for (const seat of SEATS) {
        analyzeMatchFrames(frames, seat, { context: ctx });
      }
      expect(rankSpy.mock.calls.length).toBe(rankCallsAfterMatchBreakdown);
    } finally {
      rankSpy.mockRestore();
      claimAnswerSpy.mockRestore();
      dangerSpy.mockRestore();
    }

    // End-to-end shanten/isWinning evaluation comparison:
    // 1) Decision-grading suite for seat 0 (trajectory + reportCard + POV highlights):
    //    grades seat 0 once; follow-up reportCard + POV highlights add < 15% of one pass.
    const freshSingle = structuredClone(frames);
    const singleCtx = createReplayAnalysisContext(freshSingle);
    const singlePass = countHandEvaluations(() =>
      analyzeHandTrajectory(freshSingle, 0, { includeClaims: true, context: singleCtx }),
    );
    const followUp = countHandEvaluations(() => {
      buildPlayerReportCard(freshSingle, 0, { context: singleCtx });
      extractMatchHighlights(freshSingle, { povSeat: 0, context: singleCtx });
    });

    const redundantDecisionGrading =
      countHandEvaluations(() =>
        analyzeHandTrajectory(structuredClone(frames), 0, { includeClaims: true }),
      ).evaluations +
      countHandEvaluations(() => buildPlayerReportCard(structuredClone(frames), 0)).evaluations +
      countHandEvaluations(() => extractMatchHighlights(structuredClone(frames), { povSeat: 0 }))
        .evaluations;

    expect(followUp.evaluations).toBeLessThan(singlePass.evaluations * 0.15);
    expect(singlePass.evaluations + followUp.evaluations).toBeLessThan(
      redundantDecisionGrading * 0.5,
    );

    // 2) Full 4-seat Replay Review pipeline (compareSeatAccuracy + per-seat trajectory,
    //    matchBreakdown, reportCard + omniscient highlights): grades every seat once instead of 4x-5x.
    const unifiedAllSeats = countHandEvaluations(() => {
      const fresh = structuredClone(frames);
      const ctx = createReplayAnalysisContext(fresh);
      compareSeatAccuracy(fresh, { includeClaims: true, context: ctx });
      for (const seat of SEATS) {
        analyzeHandTrajectory(fresh, seat, { includeClaims: true, context: ctx });
        analyzeMatchFrames(fresh, seat, { context: ctx });
        buildPlayerReportCard(fresh, seat, { context: ctx });
      }
      extractMatchHighlights(fresh, { context: ctx });
    });

    let redundantAllSeats =
      countHandEvaluations(() =>
        compareSeatAccuracy(structuredClone(frames), { includeClaims: true }),
      ).evaluations +
      countHandEvaluations(() => extractMatchHighlights(structuredClone(frames))).evaluations;
    for (const seat of SEATS) {
      redundantAllSeats +=
        countHandEvaluations(() =>
          analyzeHandTrajectory(structuredClone(frames), seat, { includeClaims: true }),
        ).evaluations +
        countHandEvaluations(() => analyzeMatchFrames(structuredClone(frames), seat)).evaluations +
        countHandEvaluations(() => buildPlayerReportCard(structuredClone(frames), seat))
          .evaluations;
    }

    expect(unifiedAllSeats.evaluations).toBeLessThan(redundantAllSeats * 0.55);
  });

  it('invalidates WeakMap-cached context when frames array grows in place', () => {
    const full = recordMultiHandReplay({
      rules: soloRulesFrom({ ...DEFAULT_RULES, ...getRulePreset('casual').rules }),
      baseSeed: 405,
      handCount: 2,
    });
    const splitAt = Math.floor(full.length / 2);
    const growing = full.slice(0, splitAt);
    const firstSummary = analyzeMatchFrames(growing, 0);
    growing.push(...full.slice(splitAt));
    const secondSummary = analyzeMatchFrames(growing, 0);
    expect(secondSummary).toEqual(analyzeMatchFrames(structuredClone(full), 0));
    expect(secondSummary.totalDecisions).toBeGreaterThanOrEqual(firstSummary.totalDecisions);
  });
});

describe('tile accounting regressions (claim & discard visibility)', () => {
  it('accounts for claimed meld tiles in analyzeClaimDecision and compareClaimDecision so dead-wait exposed gang/peng are rejected', () => {
    // 1. Dead-wait exposed gang trap:
    //    Hand: 111m 23m 456p 789s 88p (13 tiles). All 4 copies of 4m are in discards;
    //    seat 3 just discarded the 4th 1m. Calling gang puts all 4x 1m into the open gang,
    //    leaving 23m tenpai on 1m/4m with 0 live waits!
    const gangHand: Tile[] = [
      s('man', 1, 0),
      s('man', 1, 1),
      s('man', 1, 2),
      s('man', 2, 0),
      s('man', 3, 0),
      s('pin', 4, 0),
      s('pin', 5, 0),
      s('pin', 6, 0),
      s('sou', 7, 0),
      s('sou', 8, 0),
      s('sou', 9, 0),
      s('pin', 8, 0),
      s('pin', 8, 1),
    ];
    const gangDiscard = s('man', 1, 3);
    // Use faanMin: 3 so hu on 1m (1 faan) is illegal and gang vs pass is evaluated directly.
    const gangState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3 }),
      phase: 'awaitingClaims',
      turn: 3,
      hasDrawn: false,
      drewThisTurn: false,
      hands: { 0: gangHand, 1: [], 2: [], 3: [] },
      discards: {
        0: [s('man', 4, 0), s('man', 4, 1)],
        1: [s('man', 4, 2)],
        2: [s('man', 4, 3)],
        3: [gangDiscard],
      },
      lastDiscard: { tile: gangDiscard, from: 3 },
      pendingClaims: {
        discard: { tile: gangDiscard, from: 3 },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
      wall: new Array(30).fill(s('sou', 1, 3)),
      deadWall: new Array(14).fill(s('sou', 2, 3)),
    };

    const gangAnalysis = analyzeClaimDecision(gangState, 0, { kind: 'gang' });
    const gangOpt = gangAnalysis.options.find((o) => o.claim.kind === 'gang')!;
    expect(gangOpt.shanten).toBe(0);
    expect(gangOpt.ukeire).toBe(0);
    expect(gangAnalysis.bestClaim.kind).toBe('pass');
    expect(gangAnalysis.grade).not.toBe('optimal');

    const gangCmp = compareClaimDecision(
      gangState,
      0,
      gangDiscard,
      { kind: 'gang' },
      { kind: 'pass' },
    );
    expect(gangCmp.chosen.ukeire).toBe(0);
    expect(gangCmp.chosen.tenpaiGrade?.grade).toBe('dead');

    // 2. Live peng & chi tile accounting:
    //    Hand: 11m 23m 456p 789s 88p 9p (13 tiles). Seat 3 discards 1m.
    //    After peng 1m + discard 9p -> 23m tenpai on 1m (1 copy left, NOT 3!) and 4m (4 copies) = 5 live.
    const pengHand: Tile[] = [
      s('man', 1, 0),
      s('man', 1, 1),
      s('man', 2, 0),
      s('man', 3, 0),
      s('pin', 4, 0),
      s('pin', 5, 0),
      s('pin', 6, 0),
      s('sou', 7, 0),
      s('sou', 8, 0),
      s('sou', 9, 0),
      s('pin', 8, 0),
      s('pin', 8, 1),
      s('pin', 9, 0),
    ];
    const pengDiscard = s('man', 1, 2);
    const pengState: GameState = {
      ...gangState,
      rules: { ...DEFAULT_RULES, faanMin: 0 },
      hands: { 0: pengHand, 1: [], 2: [], 3: [] },
      discards: { 0: [], 1: [], 2: [], 3: [pengDiscard] },
      lastDiscard: { tile: pengDiscard, from: 3 },
      pendingClaims: {
        discard: { tile: pengDiscard, from: 3 },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
    };
    const pengAnalysis = analyzeClaimDecision(pengState, 0, { kind: 'peng' });
    const pengOpt = pengAnalysis.options.find((o) => o.claim.kind === 'peng')!;
    expect(pengOpt.shanten).toBe(0);
    expect(pengOpt.ukeire).toBe(5);

    //    Chi accounting: hand 13m 24m 456p 789s 88p 9p, seat 3 discards 2m.
    //    Chi [1m, 3m] + discard 9p leaves 24m waiting on 3m (3 copies left, NOT 4!).
    const chiHand: Tile[] = [
      s('man', 1, 0),
      s('man', 3, 0),
      s('man', 2, 0),
      s('man', 4, 0),
      s('pin', 4, 0),
      s('pin', 5, 0),
      s('pin', 6, 0),
      s('sou', 7, 0),
      s('sou', 8, 0),
      s('sou', 9, 0),
      s('pin', 8, 0),
      s('pin', 8, 1),
      s('pin', 9, 0),
    ];
    const chiDiscard = s('man', 2, 1);
    const chiState: GameState = {
      ...gangState,
      rules: { ...DEFAULT_RULES, faanMin: 0 },
      hands: { 0: chiHand, 1: [], 2: [], 3: [] },
      discards: { 0: [], 1: [], 2: [], 3: [chiDiscard] },
      lastDiscard: { tile: chiDiscard, from: 3 },
      pendingClaims: {
        discard: { tile: chiDiscard, from: 3 },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
    };
    const chiAnalysis = analyzeClaimDecision(chiState, 0, {
      kind: 'chi',
      with: [s('man', 1, 0), s('man', 3, 0)],
    });
    const chiOpt = chiAnalysis.options.find((o) => o.claim.kind === 'chi')!;
    expect(chiOpt.shanten).toBe(0);
    expect(chiOpt.ukeire).toBe(3);

    const chiCmp = compareClaimDecision(
      chiState,
      0,
      chiDiscard,
      { kind: 'chi', with: [s('man', 1, 0), s('man', 3, 0)] },
      { kind: 'pass' },
    );
    expect(chiCmp.chosen.ukeire).toBe(3);
  });

  it('includes discarded tile in visible across analyzeDiscardDecision and compareDiscardCandidates (no phantom +1 copy)', () => {
    // 1111m 23m 456p 789s 88p (forced discard with all 4x 4m already discarded):
    // Discarding 1m leaves 111m 23m waiting on 1m (0 live!) and 4m (0 live!) -> dead wait!
    const hand: Tile[] = [
      s('man', 1, 0),
      s('man', 1, 1),
      s('man', 1, 2),
      s('man', 1, 3),
      s('man', 2, 0),
      s('man', 3, 0),
      s('pin', 4, 0),
      s('pin', 5, 0),
      s('pin', 6, 0),
      s('sou', 7, 0),
      s('sou', 8, 0),
      s('sou', 9, 0),
      s('pin', 8, 0),
      s('pin', 8, 1),
    ];
    const st = turnState(hand, {
      rules: { ...DEFAULT_RULES, faanMin: 0 },
      drewThisTurn: false,
      discards: {
        0: [s('man', 4, 0), s('pin', 8, 2)],
        1: [s('man', 4, 1), s('pin', 8, 3)],
        2: [s('man', 4, 2)],
        3: [s('man', 4, 3)],
      },
    });

    const discardAnalysis = analyzeDiscardDecision(st, 0, s('man', 1, 0));
    expect(discardAnalysis.actualScore.shanten).toBe(0);
    expect(discardAnalysis.actualScore.ukeire).toBe(0);
    expect(discardAnalysis.grade).toBe('mistake');
    expect(discardAnalysis.reasons).toContain('dead-wait');

    const cmp = compareDiscardCandidates(st, 0, s('man', 1, 0), s('man', 2, 0));
    expect(cmp.a.ukeire).toBe(0);
    expect(cmp.a.nextDrawImprovePct).toBe(0);
    expect(cmp.preferred).toBe('b');
    expect(cmp.reasons).toContain('avoids-dead-wait');

    // Breaking tenpai by discarding 4s from 123m 456p 789s 45s 88p 1p when 3x 4s are already in discards:
    // actualScore.ukeire must NOT phantom-count the just-discarded 4th copy of 4s!
    const tenpaiHand: Tile[] = [
      s('man', 1, 0),
      s('man', 2, 0),
      s('man', 3, 0),
      s('pin', 4, 0),
      s('pin', 5, 0),
      s('pin', 6, 0),
      s('sou', 7, 0),
      s('sou', 8, 0),
      s('sou', 9, 0),
      s('sou', 4, 0),
      s('sou', 5, 0),
      s('pin', 8, 0),
      s('pin', 8, 1),
      s('pin', 1, 0),
    ];
    const breakSt = turnState(tenpaiHand, {
      rules: { ...DEFAULT_RULES, faanMin: 0 },
      discards: {
        0: [s('sou', 4, 1)],
        1: [s('sou', 4, 2)],
        2: [s('sou', 4, 3)],
        3: [],
      },
    });
    const breakAnalysis = analyzeDiscardDecision(breakSt, 0, s('sou', 4, 0));
    const sim = simulateDiscardOutcome(breakSt, 0, s('sou', 4, 0));
    expect(breakAnalysis.actualScore.ukeire).toBe(sim.totalImprovingCopies);
  });
});
