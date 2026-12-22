import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  type GameState,
  RULE_PRESETS,
  type Tile,
  emptyState,
  getRulePreset,
  getTurnCoachingHint,
  reduce,
  sameFace,
} from '../src/index.js';

const s = (
  suit: 'man' | 'pin' | 'sou',
  rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
  copy: 0 | 1 | 2 | 3 = 0,
): Tile => ({ kind: 'suit', suit, rank, copy });

describe('RULE_PRESETS', () => {
  it('defines all four canonical HK presets and every preset passes setRules validation', () => {
    const ids = RULE_PRESETS.map((p) => p.id);
    expect(ids).toEqual(['casual', 'classic-3faan', 'competitive-east', 'full-4wind-hk']);
    expect(new Set(ids).size).toBe(RULE_PRESETS.length);

    for (const preset of RULE_PRESETS) {
      expect(preset.name.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
      expect(getRulePreset(preset.id)).toBe(preset);

      const { state } = reduce(emptyState(DEFAULT_RULES), {
        t: 'setRules',
        rules: preset.rules,
      });
      for (const [k, v] of Object.entries(preset.rules)) {
        expect(state.rules[k as keyof typeof state.rules]).toBe(v);
      }
    }

    const comp = getRulePreset('competitive-east');
    expect(comp.rules.matchLength).toBe('east');
    expect(comp.rules.payoutMode).toBe('hk-exponential');
    expect(comp.rules.extendedYaku).toBe(true);

    const full = getRulePreset('full-4wind-hk');
    expect(full.rules.matchLength).toBe('full');
    expect(full.rules.faanMax).toBe(13);
  });
});

describe('getTurnCoachingHint', () => {
  function baseTurn(hand: Tile[], overrides?: Partial<GameState>): GameState {
    return {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand, 1: [], 2: [], 3: [] },
      wall: new Array(30).fill(s('sou', 1)),
      discards: { 0: [s('man', 9, 3)], 1: [], 2: [], 3: [] },
      ...overrides,
    };
  }

  it('recommends tsumo when holding a winning self-draw meeting faanMin', () => {
    // 123m 456p 789s 345s 88p -> 自摸 (1) + 門前清 (1) + 平和 (1) = 3 faan!
    const winningHand = [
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
      s('sou', 3), // drawn winning tile
    ];
    const hint = getTurnCoachingHint(baseTurn(winningHand), 0);
    expect(hint.kind).toBe('tsumo');
    expect(hint.shanten).toBe(-1);
    expect(hint.recommendedTiles).toHaveLength(1);
    expect(sameFace(hint.recommendedTiles[0]!, s('sou', 3))).toBe(true);
    expect(hint.summary).toContain('Tsumo');

    // If faanMin is raised to 5, tsumo is illegal so hint must fall back to discard/tenpai.
    const highMinHint = getTurnCoachingHint(
      baseTurn(winningHand, { rules: { ...DEFAULT_RULES, faanMin: 5 } }),
      0,
    );
    expect(highMinHint.kind).not.toBe('tsumo');
  });

  it('recommends tenpai discard with sorted wait breakdown when 1 tile away from tenpai', () => {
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
    const hint = getTurnCoachingHint(baseTurn(hand), 0);
    expect(hint.kind).toBe('tenpai');
    expect(hint.shanten).toBe(0);
    expect(hint.ukeire).toBe(8);
    expect(hint.recommendedTiles.some((t) => sameFace(t, s('pin', 1)))).toBe(true);
    expect(hint.waits).toHaveLength(2);
    expect(hint.waits.every((w) => w.tsumoFaan >= 3)).toBe(true);
  });

  it('returns discard hint for 1+-shanten hands and wait hint off-turn', () => {
    // 1-shanten hand
    const oneShanten14 = [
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
      s('pin', 9),
    ];
    const discardHint = getTurnCoachingHint(baseTurn(oneShanten14), 0);
    expect(discardHint.kind).toBe('discard');
    expect(discardHint.shanten).toBe(1);
    expect(discardHint.recommendedTiles.length).toBeGreaterThanOrEqual(1);
    expect(discardHint.ukeire).toBeGreaterThan(0);

    // Off-turn tenpai wait hint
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
    const waitHint = getTurnCoachingHint(
      baseTurn(tenpai13, { turn: 2, hasDrawn: false, drewThisTurn: false }),
      0,
    );
    expect(waitHint.kind).toBe('wait');
    expect(waitHint.shanten).toBe(0);
    expect(waitHint.waits).toHaveLength(2);
    expect(waitHint.ukeire).toBe(8);
  });
});
