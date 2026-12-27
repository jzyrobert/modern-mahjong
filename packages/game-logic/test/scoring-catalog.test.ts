import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  EXTENDED_YAKU_RULE_NAMES,
  type GameState,
  SCORING_RULES,
  type ScoringInput,
  type ScoringRule,
  emptyState,
  findScoringRule,
  isWinning,
  scoreHand,
  searchScoringRules,
} from '../src/index.js';

/**
 * The scoring catalog (`SCORING_RULES`) is the source of truth for the
 * in-app "Scoring rules" sheet. Every entry's example hand must:
 *   1. Contain 13 effective tiles in `concealed + melds` (excluding `winningTile`),
 *   2. Form a structurally winning 14-effective-tile shape with `winningTile`, and
 *   3. Actually score the rule's documented name + faan via `scoreHand` under
 *      matching runtime context.
 */
function buildScoringInput(rule: ScoringRule): ScoringInput {
  const base = emptyState({ ...DEFAULT_RULES, faanMin: 0 });
  const filler = {
    kind: 'suit' as const,
    suit: 'sou' as const,
    rank: 1 as const,
    copy: 3 as const,
  };
  let state: GameState = {
    ...base,
    phase: 'turn',
    dealer: 0,
    turn: 0,
    prevailingWind: 'E',
    hands: { 0: rule.example.concealed, 1: [], 2: [], 3: [] },
    melds: { 0: rule.example.melds, 1: [], 2: [], 3: [] },
    wall: [filler],
    discards: { 0: [filler], 1: [], 2: [], 3: [] },
    hasDrawn: true,
    drewThisTurn: true,
  };
  let winner: 0 | 1 | 2 | 3 = 0;
  let selfDraw = true;
  let robbingKong = false;

  switch (rule.name) {
    case '搶槓':
      selfDraw = false;
      robbingKong = true;
      break;
    case '天糊':
      state = { ...state, discards: { 0: [], 1: [], 2: [], 3: [] } };
      break;
    case '地糊':
      winner = 1;
      selfDraw = false;
      state = {
        ...state,
        hands: { 0: [], 1: rule.example.concealed, 2: [], 3: [] },
        melds: { 0: [], 1: rule.example.melds, 2: [], 3: [] },
        discards: { 0: [rule.example.winningTile], 1: [], 2: [], 3: [] },
      };
      break;
    case '人糊':
      winner = 1;
      selfDraw = true;
      state = {
        ...state,
        hands: { 0: [], 1: rule.example.concealed, 2: [], 3: [] },
        melds: { 0: [], 1: rule.example.melds, 2: [], 3: [] },
        discards: { 0: [filler], 1: [], 2: [], 3: [] },
      };
      break;
    case '海底撈月':
      state = { ...state, wall: [] };
      break;
    case '槓上開花':
      state = { ...state, gangReplacementCount: 1 };
      break;
    case '槓上槓':
      state = { ...state, gangReplacementCount: 2 };
      break;
    case '門風':
      // Example holds a South triplet; seat 1 with dealer 0 has seat wind South.
      winner = 1;
      state = {
        ...state,
        hands: { 0: [], 1: rule.example.concealed, 2: [], 3: [] },
        melds: { 0: [], 1: rule.example.melds, 2: [], 3: [] },
      };
      break;
    case '全求人':
      selfDraw = false;
      state = {
        ...state,
        rules: { ...state.rules, extendedYaku: true },
      };
      break;
    case '三暗刻':
    case '一條龍':
    case '無字':
      state = {
        ...state,
        rules: { ...state.rules, extendedYaku: true },
      };
      break;
    default:
      break;
  }

  return {
    state,
    winner,
    winningTile: rule.example.winningTile,
    selfDraw,
    ...(robbingKong ? { robbingKong: true } : {}),
  };
}

describe('scoring catalog', () => {
  it('lists every entry with a valid 13-tile pre-win example that wins on winningTile', () => {
    expect(SCORING_RULES.length).toBeGreaterThan(0);
    for (const r of SCORING_RULES) {
      expect(r.name.length).toBeGreaterThan(0);
      expect(r.english.length).toBeGreaterThan(0);
      expect(r.faan).toBeGreaterThan(0);
      expect(
        r.example.concealed.length + r.example.melds.length * 3,
        `${r.name} example must have 13 effective tiles before winningTile`,
      ).toBe(13);
      expect(r.example.winningTile).toBeDefined();
      expect(
        isWinning({
          hand: [...r.example.concealed, r.example.winningTile],
          exposedMelds: r.example.melds.length,
          allowSpecial: true,
        }),
        `${r.name} example + winningTile must be a winning shape`,
      ).toBe(true);
    }
  });

  it('has unique (name, english) pairs', () => {
    const seen = new Set<string>();
    for (const r of SCORING_RULES) {
      const key = `${r.name}::${r.english}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it("every catalog example actually scores its rule's fan via scoreHand", () => {
    for (const r of SCORING_RULES) {
      const result = scoreHand(buildScoringInput(r));
      // 三元牌 / 圈風 / 門風 entries in the breakdown carry the
      // specific honor face appended (e.g. "三元牌 Z"); allow that
      // suffixed form as well as the bare catalog name.
      const entry = result.breakdown.find(
        (b) => b.name === r.name || b.name.startsWith(`${r.name} `),
      );
      expect(entry, `expected scoreHand to credit ${r.name} on its catalog example`).toBeDefined();
      expect(entry?.faan).toBe(r.faan);
    }
  });

  it('describes 四暗刻 as what it scores when a discard completes one of its triplets', () => {
    const rule = findScoringRule('四暗刻')!;
    const { state } = buildScoringInput(rule);
    const { concealed, winningTile } = rule.example;
    const hand = [...concealed.slice(1), winningTile];
    const names = (extendedYaku: boolean) =>
      scoreHand({
        state: {
          ...state,
          rules: { ...state.rules, extendedYaku },
          hands: { ...state.hands, 0: hand },
        },
        winner: 0,
        winningTile: concealed[0]!,
        selfDraw: false,
      }).breakdown.map((e) => e.name);
    expect(rule.description).toContain('對對和, plus 三暗刻 when extended yaku is on');
    expect(names(false)).toContain('對對和');
    expect(names(false)).not.toContain('三暗刻');
    expect(names(true)).toEqual(expect.arrayContaining(['對對和', '三暗刻']));
    expect(names(true)).not.toContain('四暗刻');
  });

  it('searchScoringRules filters accurately across Chinese, English, pinyin, category, faan bounds, and includeExtended', () => {
    // Empty query returns entire catalog by default, or excludes extended yaku when includeExtended: false.
    expect(searchScoringRules('')).toHaveLength(SCORING_RULES.length);
    const baseOnly = searchScoringRules('', { includeExtended: false });
    expect(baseOnly.length).toBe(SCORING_RULES.length - EXTENDED_YAKU_RULE_NAMES.size);
    expect(baseOnly.every((r) => !EXTENDED_YAKU_RULE_NAMES.has(r.name))).toBe(true);

    // Chinese name search.
    const flushZh = searchScoringRules('清一色');
    expect(flushZh.map((r) => r.name)).toContain('清一色');

    // Pinyin / Cantonese / common English alias searches.
    expect(searchScoringRules('kokushi').map((r) => r.name)).toContain('十三幺');
    expect(searchScoringRules('chiitoi').map((r) => r.name)).toContain('七對子');
    expect(searchScoringRules('tsumo').map((r) => r.name)).toContain('自摸');
    expect(searchScoringRules('ittsu').map((r) => r.name)).toContain('一條龍');
    expect(searchScoringRules('ching yat sik').map((r) => r.name)).toContain('清一色');
    expect(searchScoringRules('big three dragons').map((r) => r.name)).toEqual(['大三元']);

    // Category + faan range filters.
    const limitHands = searchScoringRules('', { minFaan: 13 });
    expect(limitHands.length).toBeGreaterThanOrEqual(7);
    expect(limitHands.every((r) => r.faan >= 13)).toBe(true);

    const lowShape = searchScoringRules('', {
      category: 'shape',
      minFaan: 1,
      maxFaan: 3,
      includeExtended: false,
    });
    expect(lowShape.every((r) => r.category === 'shape' && r.faan >= 1 && r.faan <= 3)).toBe(true);
    expect(lowShape.map((r) => r.name)).toContain('對對和');
    expect(lowShape.map((r) => r.name)).not.toContain('一條龍');
  });

  it('findScoringRule resolves every catalog pattern, dynamic dragon/wind scoreHand entry, and returns null for unknown names', () => {
    // 1. Every catalog rule resolves by its exact name, and every runtime entry emitted by scoreHand resolves cleanly.
    for (const r of SCORING_RULES) {
      expect(findScoringRule(r.name)).toBe(r);
      const scored = scoreHand(buildScoringInput(r));
      for (const entry of scored.breakdown) {
        const found = findScoringRule(entry.name);
        expect(found, `findScoringRule(${entry.name}) must resolve`).not.toBeNull();
        expect(found?.faan).toBe(entry.faan);
      }
    }

    // 2. All dynamic dragon and wind variants emitted by scoreHand.
    for (const d of ['Z', 'F', 'B'] as const) {
      const rule = findScoringRule(`三元牌 ${d}`);
      expect(rule?.name).toBe('三元牌');
      expect(rule?.english).toBe('Dragon triplet');
      expect(rule?.category).toBe('honors');
      expect(rule?.faan).toBe(1);
    }
    for (const w of ['E', 'S', 'W', 'N'] as const) {
      const prevRule = findScoringRule(`圈風 ${w}`);
      expect(prevRule?.name).toBe('圈風');
      expect(prevRule?.english).toBe('Prevailing-wind triplet');
      expect(prevRule?.faan).toBe(1);

      const seatRule = findScoringRule(`門風 ${w}`);
      expect(seatRule?.name).toBe('門風');
      expect(seatRule?.english).toBe('Seat-wind triplet');
      expect(seatRule?.faan).toBe(1);
    }

    // 3. Trimming / internal whitespace normalization works cleanly.
    expect(findScoringRule('  清一色  ')?.name).toBe('清一色');
    expect(findScoringRule('  門風   W ')?.name).toBe('門風');

    // 4. Unknown names & bogus suffixes return null.
    expect(findScoringRule('')).toBeNull();
    expect(findScoringRule('   ')).toBeNull();
    expect(findScoringRule('不存在的番種')).toBeNull();
    expect(findScoringRule('三元牌 X')).toBeNull();
    expect(findScoringRule('圈風 Z')).toBeNull();
    expect(findScoringRule('門風 F')).toBeNull();
    expect(findScoringRule('自摸 2')).toBeNull();
  });
});
