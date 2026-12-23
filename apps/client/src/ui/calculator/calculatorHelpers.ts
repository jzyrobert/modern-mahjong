import {
  type CustomHandEvaluation,
  DEFAULT_RULES,
  HONORS,
  type Meld,
  type ParseHandNotationResult,
  type RuleConfig,
  SUITS,
  type SuitRank,
  type Tile,
  WINDS,
  type Wind,
  evaluateCustomHand,
  faceKey,
  formatHandNotation,
  parseHandNotation,
} from '@mahjong/game-logic';
import type { Locale } from '../../i18n';

export interface CalculatorPreset {
  id: 'full-flush' | 'small-three-dragons' | 'big-three-dragons' | 'thirteen-orphans';
  labelZh: string;
  labelEn: string;
  notation: string;
}

/** Four classic Hong Kong Mahjong presets that parse & score cleanly out of the box. */
export const CALCULATOR_PRESETS: readonly CalculatorPreset[] = [
  {
    id: 'full-flush',
    labelZh: '清一色',
    labelEn: 'Full Flush',
    notation: '123m 456m 789m 222m 55m',
  },
  {
    id: 'small-three-dragons',
    labelZh: '小三元',
    labelEn: 'Small 3 Dragons',
    notation: '123m 456p CCC FFF BB',
  },
  {
    id: 'big-three-dragons',
    labelZh: '大三元',
    labelEn: 'Big 3 Dragons',
    notation: '123m CCC FFF BBB 55p',
  },
  {
    id: 'thirteen-orphans',
    labelZh: '十三幺',
    labelEn: '13 Orphans',
    notation: '19m 19p 19s ESWNCFB 1m',
  },
] as const;

export const CALCULATOR_WINDS: readonly Wind[] = WINDS;

const WIND_LABELS: Record<Locale, Record<Wind, string>> = {
  en: { E: 'East 東', S: 'South 南', W: 'West 西', N: 'North 北' },
  'zh-HK': { E: '東', S: '南', W: '西', N: '北' },
  'zh-Hans': { E: '东', S: '南', W: '西', N: '北' },
};

export function formatCalculatorWind(wind: Wind, locale: Locale): string {
  return WIND_LABELS[locale][wind];
}

const RANKS: readonly SuitRank[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];

export interface PaletteGroup {
  id: 'man' | 'pin' | 'sou' | 'honors';
  tiles: readonly Tile[];
}

export const CALCULATOR_PALETTE_GROUPS: readonly PaletteGroup[] = [
  ...SUITS.map((suit) => ({
    id: suit,
    tiles: RANKS.map((rank) => ({ kind: 'suit' as const, suit, rank, copy: 0 as const })),
  })),
  {
    id: 'honors',
    tiles: HONORS.map((honor) => ({ kind: 'honor' as const, honor, copy: 0 as const })),
  },
];

export interface CalculatorContext {
  selfDraw: boolean;
  seatWind: Wind;
  prevailingWind: Wind;
  extendedYaku: boolean;
  hkExponential: boolean;
}

export const DEFAULT_CALCULATOR_CONTEXT: CalculatorContext = {
  selfDraw: true,
  seatWind: 'E',
  prevailingWind: 'E',
  extendedYaku: false,
  hkExponential: false,
};

export type ParsedHandOk = Extract<ParseHandNotationResult, { ok: true }>;

export type CalculatorEvaluation =
  | { kind: 'empty' }
  | { kind: 'error'; message: string }
  | {
      kind: 'ok';
      parsed: ParsedHandOk;
      canonical: string;
      result: CustomHandEvaluation;
    };

/** Count copies of each tile face across concealed tiles and exposed melds. */
export function countTileFaceCopies(
  concealed: readonly Tile[],
  melds: readonly Meld[],
): Map<number, number> {
  const counts = new Map<number, number>();
  const bump = (t: Tile) => {
    const k = faceKey(t);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  };
  for (const t of concealed) bump(t);
  for (const m of melds) {
    for (const t of m.tiles) bump(t);
  }
  return counts;
}

/** Effective hand size (each meld counts as 3 toward the 13/14-tile standard). */
export function effectiveHandTileCount(concealed: readonly Tile[], melds: readonly Meld[]): number {
  return concealed.length + melds.length * 3;
}

/** True iff another copy of `face` can legally be appended without exceeding 4 copies or 14 tiles. */
export function canAddTileFace(
  concealed: readonly Tile[],
  melds: readonly Meld[],
  face: Tile,
): boolean {
  if (effectiveHandTileCount(concealed, melds) >= 14) return false;
  const counts = countTileFaceCopies(concealed, melds);
  return (counts.get(faceKey(face)) ?? 0) < 4;
}

/**
 * Append one copy of `face` to `concealed` with the lowest unused `copy` index (`0..3`),
 * returning `null` if 4 copies already exist or the hand already has 14 effective tiles.
 */
export function appendTileToHand(
  concealed: readonly Tile[],
  melds: readonly Meld[],
  face: Tile,
): Tile[] | null {
  if (effectiveHandTileCount(concealed, melds) >= 14) return null;
  const targetKey = faceKey(face);
  const usedCopies = new Set<number>();
  for (const t of concealed) {
    if (faceKey(t) === targetKey) usedCopies.add(t.copy);
  }
  for (const m of melds) {
    for (const t of m.tiles) {
      if (faceKey(t) === targetKey) usedCopies.add(t.copy);
    }
  }
  let nextCopy: 0 | 1 | 2 | 3 | null = null;
  for (const c of [0, 1, 2, 3] as const) {
    if (!usedCopies.has(c)) {
      nextCopy = c;
      break;
    }
  }
  if (nextCopy === null) return null;
  const created: Tile =
    face.kind === 'suit'
      ? { kind: 'suit', suit: face.suit, rank: face.rank, copy: nextCopy }
      : { kind: 'honor', honor: face.honor, copy: nextCopy };
  return [...concealed, created];
}

/** Remove the concealed tile at `index`, returning a new array. */
export function removeConcealedTileAt(concealed: readonly Tile[], index: number): Tile[] {
  if (index < 0 || index >= concealed.length) return [...concealed];
  return [...concealed.slice(0, index), ...concealed.slice(index + 1)];
}

/** Build the `@mahjong/game-logic` `RuleConfig` from calculator context toggles. */
export function buildCalculatorRules(opts: {
  extendedYaku: boolean;
  hkExponential: boolean;
}): RuleConfig {
  return {
    ...DEFAULT_RULES,
    extendedYaku: opts.extendedYaku,
    payoutMode: opts.hkExponential ? 'hk-exponential' : 'linear',
  };
}

/**
 * Parse compact hand notation and evaluate it through `evaluateCustomHand`.
 * Handles blank strings, invalid notation, waiting (<=13), winning (14), and discard (14) states.
 */
export function evaluateCalculatorNotation(
  input: string,
  ctx: CalculatorContext,
): CalculatorEvaluation {
  if (input.trim().length === 0) {
    return { kind: 'empty' };
  }
  const parsed = parseHandNotation(input);
  if (!parsed.ok) {
    return { kind: 'error', message: parsed.error.message };
  }
  const rules = buildCalculatorRules({
    extendedYaku: ctx.extendedYaku,
    hkExponential: ctx.hkExponential,
  });
  const result = evaluateCustomHand({
    concealed: parsed.concealed,
    melds: parsed.melds,
    selfDraw: ctx.selfDraw,
    seatWind: ctx.seatWind,
    prevailingWind: ctx.prevailingWind,
    rules,
  });
  return {
    kind: 'ok',
    parsed,
    canonical: formatHandNotation(parsed.concealed, parsed.melds),
    result,
  };
}
