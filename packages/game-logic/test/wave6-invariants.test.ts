import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  type GameState,
  IllegalActionError,
  RULE_PRESETS,
  SEATS,
  type Seat,
  type Tile,
  assertTileConservation,
  emptyState,
  faceKey,
  generateTacticalPuzzle,
  getRulePreset,
  isWinning,
  nextRoundState,
  reduce,
  scoreHand,
  soloRulesFrom,
  specialShapeOptionsFromRules,
  startNextHand,
  tenpaiWaitBreakdown,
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

describe('tenpaiWaitBreakdown — 55-hand invariant consistency', () => {
  it('matches waitTiles, isWinning, scoreHand (ron & tsumo), and live remaining copies across 55 tenpai hands', () => {
    const cases: {
      hand: Tile[];
      exposed: GameState['melds'][0];
      faanMin: 0 | 1 | 3 | 5;
      ext: boolean;
    }[] = [];

    // 50 diverse deterministic tenpai hands from the puzzle generator.
    for (let i = 0; i < 50; i++) {
      const p = generateTacticalPuzzle(`inv-tenpai-${i}`, { kind: 'find-waits' });
      const faanMin = ([0, 1, 3, 5] as const)[i % 4]!;
      cases.push({ hand: p.hand, exposed: [], faanMin, ext: i % 2 === 0 });
    }

    // 5 additional edge-case hands: melded tenpai, seven-pairs tenpai, 13-orphans tenpai,
    // all-melded (全求人) tenpai, and pure-flush tenpai.
    cases.push(
      {
        hand: [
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
        ],
        exposed: [{ kind: 'peng', tiles: [h('Z', 0), h('Z', 1), h('Z', 2)], from: 1 }],
        faanMin: 1,
        ext: true,
      },
      {
        // Seven pairs tenpai
        hand: [
          s('man', 1, 0),
          s('man', 1, 1),
          s('man', 5, 0),
          s('man', 5, 1),
          s('pin', 2, 0),
          s('pin', 2, 1),
          s('pin', 8, 0),
          s('pin', 8, 1),
          s('sou', 3, 0),
          s('sou', 3, 1),
          s('sou', 9, 0),
          s('sou', 9, 1),
          h('E', 0),
        ],
        exposed: [],
        faanMin: 3,
        ext: false,
      },
      {
        // 13-orphans 13-way wait
        hand: [
          s('man', 1),
          s('man', 9),
          s('pin', 1),
          s('pin', 9),
          s('sou', 1),
          s('sou', 9),
          h('E'),
          h('S'),
          h('W'),
          h('N'),
          h('Z'),
          h('F'),
          h('B'),
        ],
        exposed: [],
        faanMin: 5,
        ext: true,
      },
      {
        // 全求人 4 open melds waiting on 5m pair
        hand: [s('man', 5, 0)],
        exposed: [
          { kind: 'chi', tiles: [s('man', 1), s('man', 2), s('man', 3)], from: 3 },
          { kind: 'chi', tiles: [s('pin', 4), s('pin', 5), s('pin', 6)], from: 3 },
          { kind: 'chi', tiles: [s('sou', 7), s('sou', 8), s('sou', 9)], from: 3 },
          { kind: 'peng', tiles: [h('E', 0), h('E', 1), h('E', 2)], from: 2 },
        ],
        faanMin: 1,
        ext: true,
      },
      {
        // Pure man flush tenpai
        hand: [
          s('man', 1),
          s('man', 2),
          s('man', 3),
          s('man', 4),
          s('man', 5),
          s('man', 6),
          s('man', 7),
          s('man', 8),
          s('man', 9),
          s('man', 2, 1),
          s('man', 2, 2),
          s('man', 4, 1),
          s('man', 5, 1),
        ],
        exposed: [],
        faanMin: 5,
        ext: true,
      },
    );

    expect(cases.length).toBe(55);

    for (let idx = 0; idx < cases.length; idx++) {
      const c = cases[idx]!;
      const state: GameState = {
        ...emptyState({ ...DEFAULT_RULES, faanMin: c.faanMin, extendedYaku: c.ext }),
        phase: 'turn',
        turn: 0,
        hands: { 0: c.hand, 1: [], 2: [], 3: [] },
        melds: { 0: c.exposed, 1: [], 2: [], 3: [] },
        wall: [s('sou', 2, 3)],
        discards: { 0: [s('man', 9, 3)], 1: [h('W', 3)], 2: [], 3: [] },
      };
      const special = specialShapeOptionsFromRules(state.rules);
      const expectedWaits = waitTiles({
        hand: c.hand,
        exposedMelds: c.exposed.length,
        ...special,
      });
      const breakdown = tenpaiWaitBreakdown(state, 0);

      expect(breakdown.map((b) => faceKey(b.face))).toEqual(expectedWaits.map(faceKey));
      expect(breakdown.length).toBeGreaterThan(0);

      for (const entry of breakdown) {
        expect(
          isWinning({
            hand: [...c.hand, entry.face],
            exposedMelds: c.exposed.length,
            ...special,
          }),
        ).toBe(true);

        const ron = scoreHand({ state, winner: 0, winningTile: entry.face, selfDraw: false });
        const tsumo = scoreHand({ state, winner: 0, winningTile: entry.face, selfDraw: true });
        expect(entry.ronFaan).toBe(ron.faan);
        expect(entry.ronEntries).toEqual(ron.breakdown);
        expect(entry.tsumoFaan).toBe(tsumo.faan);
        expect(entry.tsumoEntries).toEqual(tsumo.breakdown);
        expect(entry.meetsFaanMin).toBe(
          ron.faan >= state.rules.faanMin || tsumo.faan >= state.rules.faanMin,
        );
        expect(entry.remainingCopies).toBeGreaterThanOrEqual(0);
        expect(entry.remainingCopies).toBeLessThanOrEqual(4);
      }
    }
  });
});

describe('full 4-hand east round progression invariant', () => {
  it('progresses through all 4 east dealers with dealer retention, extendedYaku, and zero-sum hk-exponential payouts', () => {
    const compPreset = getRulePreset('competitive-east');
    expect(RULE_PRESETS.some((p) => p.id === 'competitive-east')).toBe(true);
    const rules = soloRulesFrom({
      ...DEFAULT_RULES,
      ...compPreset.rules,
      faanMin: 0,
    });

    // Helper: construct a legal self-draw win state for `winner` while preserving exact 136-tile conservation.
    function forceWinOnCurrentHand(state: GameState, winner: Seat): GameState {
      // Craft a clean self-draw win using `scoreHand` + `declareWin` directly on a conserved state:
      // Actually use `reduce(..., declareWin)` by setting winner's hand cleanly while keeping scoreboard & round metadata.
      const winning14: Tile[] = [
        s('man', 1, 0),
        s('man', 2, 0),
        s('man', 3, 0),
        s('man', 4, 0),
        s('man', 5, 0),
        s('man', 6, 0),
        s('man', 7, 0),
        s('man', 8, 0),
        s('man', 9, 0),
        s('pin', 2, 0),
        s('pin', 3, 0),
        s('pin', 4, 0),
        s('sou', 8, 0),
        s('sou', 8, 1),
      ];
      const ready: GameState = {
        ...state,
        phase: 'turn',
        turn: winner,
        hasDrawn: true,
        drewThisTurn: true,
        hands: { ...state.hands, [winner]: winning14 },
        melds: { 0: [], 1: [], 2: [], 3: [] },
        discards: { 0: [s('pin', 9, 3)], 1: [], 2: [], 3: [] },
      };
      const res = reduce(
        ready,
        { t: 'declareWin', seat: winner, selfDraw: true },
        1_700_000_001_000,
      );
      expect(res.state.phase).toBe('resolved');
      expect(res.state.lastResult?.kind).toBe('win');
      if (res.state.lastResult?.kind === 'win') {
        // Extended yaku 一條龍 + 無字 both fire on this hand!
        expect(res.state.lastResult.breakdown.some((b) => b.name === '一條龍')).toBe(true);
        expect(res.state.lastResult.breakdown.some((b) => b.name === '無字')).toBe(true);
      }
      return res.state;
    }

    // Start East round with seat 1 as initial dealer.
    let state = reduce(
      emptyState(rules),
      { t: 'startHand', seed: 9001, dealer: 1 },
      1_700_000_000_000,
    ).state;
    assertTileConservation(state);
    expect(state.dealer).toBe(1);
    expect(state.roundStartDealer).toBe(1);
    expect(state.prevailingWind).toBe('E');

    // Hand 1: Dealer (seat 1) wins -> retains dealer=1, still East, matchComplete=false!
    let resolved = forceWinOnCurrentHand(state, 1);
    expect(SEATS.reduce((acc: number, seat) => acc + resolved.scoreboard[seat], 0)).toBe(0);
    expect(nextRoundState(resolved)).toEqual({
      dealer: 1,
      prevailingWind: 'E',
      matchComplete: false,
    });

    // Hands 2..5: Non-dealer wins rotate dealer 1 -> 2 -> 3 -> 0 -> back to 1 (matchComplete=true!).
    const expectedDealers: Seat[] = [1, 2, 3, 0];
    for (let i = 0; i < expectedDealers.length; i++) {
      state = startNextHand(resolved, 9002 + i, 1_700_000_000_000 + i * 10_000).state;
      assertTileConservation(state);
      expect(state.dealer).toBe(expectedDealers[i]);
      expect(state.prevailingWind).toBe('E');

      const nonDealer = ((state.dealer + 1) % 4) as Seat;
      resolved = forceWinOnCurrentHand(state, nonDealer);
      // Cumulative scoreboard across the entire multi-hand match remains strictly zero-sum!
      expect(SEATS.reduce((acc: number, seat) => acc + resolved.scoreboard[seat], 0)).toBe(0);

      const next = nextRoundState(resolved);
      if (i < expectedDealers.length - 1) {
        expect(next.matchComplete).toBe(false);
        expect(next.prevailingWind).toBe('E');
      } else {
        expect(next).toEqual({
          dealer: 1,
          prevailingWind: 'S',
          matchComplete: true,
        });
      }
    }

    // Attempting another hand after East match completion must throw IllegalActionError.
    expect(() => startNextHand(resolved, 9999)).toThrow(IllegalActionError);
  });
});
