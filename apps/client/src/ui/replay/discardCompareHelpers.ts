import {
  compareDiscardCandidates,
  DEFAULT_RULES,
  type DiscardComparisonReason,
  type DiscardComparisonResult,
  type DrillCategoryId,
  emptyState,
  type GameState,
  type Meld,
  type Seat,
  sameFace,
  type Tile,
} from '@mahjong/game-logic';
import type { Locale } from '../../i18n';

const REASON_LABELS: Record<Locale, Record<DiscardComparisonReason, string>> = {
  en: {
    'identical-face': 'Same tile face',
    'avoids-dead-wait': 'Avoids a dead wait (0 unseen copies)',
    'better-shanten': 'Closer to tenpai (lower shanten)',
    'meets-faan-min': 'Keeps a scorable tenpai wait',
    'more-live-waits': 'More unseen improving copies',
    'better-wait-shape': 'Stronger tenpai wait shape',
    'safer-discard': 'Safer discard against table threats',
    'keeps-yakuhai-pair': 'Preserves a value honor pair',
  },
  'zh-HK': {
    'identical-face': '相同牌面',
    'avoids-dead-wait': '避免絕張叫糊（0 隻未見）',
    'better-shanten': '向聽數更少，更接近叫糊',
    'meets-faan-min': '保留符合起糊番數的叫糊',
    'more-live-waits': '未見進張更多',
    'better-wait-shape': '叫糊牌型更佳',
    'safer-discard': '較安全，減低出沖風險',
    'keeps-yakuhai-pair': '保留番子對子價值',
  },
  'zh-Hans': {
    'identical-face': '相同牌面',
    'avoids-dead-wait': '避免绝张死听（0 张未见）',
    'better-shanten': '向听数更低，更接近听牌',
    'meets-faan-min': '保留符合起和番数的听牌',
    'more-live-waits': '未见进张更多',
    'better-wait-shape': '听牌牌型更好',
    'safer-discard': '更安全，降低点炮风险',
    'keeps-yakuhai-pair': '保留字牌对子的番数',
  },
};

export function formatComparisonReason(reason: DiscardComparisonReason, locale: Locale): string {
  return REASON_LABELS[locale][reason];
}

/**
 * Compare `optimalTile` (candidate A) against `chosenTile` (candidate B) on `state`
 * for `seat`. Returns `null` when both tiles share the same face or when comparison
 * cannot be evaluated cleanly.
 */
export function buildDiscardComparison(
  state: GameState,
  seat: Seat,
  optimalTile: Tile,
  chosenTile: Tile,
): DiscardComparisonResult | null {
  if (sameFace(optimalTile, chosenTile)) return null;
  try {
    return compareDiscardCandidates(state, seat, optimalTile, chosenTile);
  } catch {
    return null;
  }
}

function applyDefenseFirstPreference(cmp: DiscardComparisonResult): DiscardComparisonResult {
  if (cmp.a.danger.score === cmp.b.danger.score) return cmp;
  const preferred: 'a' | 'b' = cmp.a.danger.score < cmp.b.danger.score ? 'a' : 'b';
  const win = preferred === 'a' ? cmp.a : cmp.b;
  const lose = preferred === 'a' ? cmp.b : cmp.a;
  const reasons: DiscardComparisonReason[] = ['safer-discard'];
  if (win.shanten < lose.shanten) {
    reasons.push('better-shanten');
  }
  if (win.shanten <= lose.shanten && win.ukeire > lose.ukeire) {
    reasons.push('more-live-waits');
  }
  if (win.yakuhaiPairs > lose.yakuhaiPairs) {
    reasons.push('keeps-yakuhai-pair');
  }
  return {
    ...cmp,
    preferred,
    reasons,
  };
}

/**
 * Construct a clean mid-hand synthetic `GameState` from a Best-Discard puzzle or
 * Discard Skill Drill so `compareDiscardCandidates` can evaluate shanten, live
 * ukeire, wait shape, and defense danger (including opponent melds/discards on
 * folding drills).
 */
export function buildPuzzleDiscardComparison(opts: {
  hand: readonly Tile[];
  optimalTile: Tile;
  chosenTile: Tile;
  category?: DrillCategoryId | undefined;
  opponentMelds?: readonly Meld[] | undefined;
  opponentDiscards?: readonly Tile[] | undefined;
}): DiscardComparisonResult | null {
  if (sameFace(opts.optimalTile, opts.chosenTile)) return null;
  const rules =
    opts.category === 'flush-building' ? { ...DEFAULT_RULES, faanMin: 3 as const } : DEFAULT_RULES;
  const base = emptyState(rules);
  const oppDiscards = opts.opponentDiscards ? [...opts.opponentDiscards] : [];
  const oppMelds = opts.opponentMelds ? [...opts.opponentMelds] : [];
  const state: GameState = {
    ...base,
    phase: 'turn',
    turn: 0,
    hasDrawn: true,
    drewThisTurn: true,
    // Keep wall > 20 when no defense threat is present so neutral puzzles don't
    // trigger late-wall penalties; drop to 16 on folding drills with opponent melds.
    wall: Array.from({ length: oppMelds.length > 0 ? 16 : 36 }, (_, i) => ({
      kind: 'suit' as const,
      suit: 'sou' as const,
      rank: ((i % 9) + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
      copy: 0 as const,
    })),
    hands: {
      0: [...opts.hand],
      1: [],
      2: [],
      3: [],
    },
    melds: {
      0: [],
      1: oppMelds,
      2: [],
      3: [],
    },
    discards: {
      0: [],
      1: oppDiscards,
      2: [],
      3: [],
    },
    discardOrder: oppDiscards.map((tile) => ({ tile, from: 1 as const })),
  };
  const cmp = buildDiscardComparison(state, 0, opts.optimalTile, opts.chosenTile);
  if (!cmp) return null;
  if (opts.category === 'defense-folding') {
    return applyDefenseFirstPreference(cmp);
  }
  return cmp;
}
