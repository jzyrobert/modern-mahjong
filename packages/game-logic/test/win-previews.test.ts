import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  type GameState,
  type Tile,
  analyzeDiscardDecision,
  emptyState,
  getTurnCoachingHint,
  parseHandNotation,
  tenpaiWaitBreakdown,
} from '../src/index.js';

const FILLER: Tile = { kind: 'suit', suit: 'man', rank: 9, copy: 0 };

/** Seat 0 deals, holds `notation` and is on turn with nothing discarded, unless `table` differs. */
function tableWith(notation: string, table: Partial<GameState> = {}): GameState {
  const parsed = parseHandNotation(notation);
  if (!parsed.ok) throw new Error(`bad test hand: ${notation}`);
  return {
    ...emptyState(DEFAULT_RULES),
    phase: 'turn',
    hasDrawn: true,
    drewThisTurn: true,
    hands: { 0: parsed.concealed, 1: [], 2: [], 3: [] },
    melds: { 0: parsed.melds, 1: [], 2: [], 3: [] },
    wall: [FILLER],
    ...table,
  };
}

describe('previews of a win on a later turn', () => {
  const RON = ['門前清', '平和'];
  const SELF_DRAW = ['自摸', '門前清', '平和'];
  const firstDiscard = { 0: [], 1: [FILLER], 2: [], 3: [] };
  it.each<[string, Partial<GameState>, string[]]>([
    ['the dealer has not discarded yet (天糊)', {}, RON],
    ['only the dealer has discarded (地糊, 人糊)', { dealer: 1, discards: firstDiscard }, RON],
    ['an opponent holds a kong replacement', { turn: 2, gangReplacementCount: 1 }, RON],
    ['an opponent holds a second one', { turn: 2, gangReplacementCount: 2 }, RON],
    // Nobody can draw from an empty wall, but the last discard can still be claimed.
    ['the wall is empty', { turn: 2, wall: [] }, ['門前清', '海底撈月', '平和']],
  ])('count only what that win can have when %s', (_, table, ron) => {
    const waits = tenpaiWaitBreakdown(tableWith('123m456p78s234s55p', table), 0);
    expect(waits).toHaveLength(2);
    for (const wait of waits) {
      expect(wait.ronEntries.map((e) => e.name)).toEqual(ron);
      expect(wait.tsumoEntries.map((e) => e.name)).toEqual(SELF_DRAW);
    }
  });

  it("shows the real value of the waits behind the dealer's first discard", () => {
    const hint = getTurnCoachingHint(tableWith('123m456p78s234s55pE'), 0);
    expect(hint.kind).toBe('tenpai');
    expect(hint.waits.map((w) => [w.ronFaan, w.tsumoFaan])).toEqual([
      [2, 3],
      [2, 3],
    ]);
  });

  it('advises the same discard with and without a kong replacement in hand', () => {
    const advice = (gangReplacementCount: number) => {
      const state = tableWith('123m456s45p88pN[2222s]', {
        rules: { ...DEFAULT_RULES, faanMin: 3 },
        gangReplacementCount,
      });
      const { grade, reasons } = analyzeDiscardDecision(state, 0, state.hands[0].at(-1)!);
      return { hint: getTurnCoachingHint(state, 0), grade, reasons };
    };
    // Discarding N is tenpai on 3p/6p, worth at most 1 faan.
    expect(advice(0)).toMatchObject({
      hint: { kind: 'discard', shanten: 1 },
      grade: 'mistake',
      reasons: ['unscorable-tenpai'],
    });
    expect(advice(1)).toEqual(advice(0));
    expect(advice(2)).toEqual(advice(0));
  });
});
