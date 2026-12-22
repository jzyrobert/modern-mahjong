import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  type GameState,
  type ReplayFrameLike,
  type Tile,
  analyzeDiscardDecision,
  analyzeHandTrajectory,
  emptyState,
  reduce,
  sameFace,
  soloRulesFrom,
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
  });
});
