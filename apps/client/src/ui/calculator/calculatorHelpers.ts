import {
  type BlessingContext,
  buildScoringRulePlaygroundPreset,
  type CustomHandEvaluation,
  DEFAULT_RULES,
  type DecomposedGroup,
  type DiscardOutcomeSimulation,
  describeHandStructure,
  emptyState,
  evaluateCustomHand,
  FAAN_OPTIONS,
  FAAN_UNCAPPED,
  faanCapOf,
  faceKey,
  formatHandNotation,
  type GameState,
  gradeTenpaiHand,
  type HandNotationError,
  type HandNotationErrorCode,
  type HandStructureBreakdown,
  type HandUpgradeSuggestion,
  HONORS,
  type Meld,
  normalizeHandNotation,
  type ParseHandNotationResult,
  parseHandNotation,
  type RuleConfig,
  type Seat,
  SUITS,
  type SuitRank,
  sameTile,
  seatWindFor,
  simulateDiscardOutcome,
  type TaatsuKind,
  type TenpaiQualityGrade,
  type Tile,
  WINDS,
  type Wind,
} from '@mahjong/game-logic';
import type { Locale } from '../../i18n';
import { tileName } from '../../i18n/tiles';
import { shareOrigin } from '../../net/origin';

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

const GROUP_LABELS: Record<
  Locale,
  Record<'run' | 'triplet' | 'gang-open' | 'gang-concealed', string>
> = {
  en: {
    run: 'Run',
    triplet: 'Triplet',
    'gang-open': 'Open gang',
    'gang-concealed': 'Concealed gang',
  },
  'zh-HK': {
    run: '順子',
    triplet: '刻子',
    'gang-open': '明槓',
    'gang-concealed': '暗槓',
  },
  'zh-Hans': {
    run: '顺子',
    triplet: '刻子',
    'gang-open': '明杠',
    'gang-concealed': '暗杠',
  },
};

export function formatDecomposedGroupLabel(group: DecomposedGroup, locale: Locale): string {
  if (group.type === 'gang') {
    return GROUP_LABELS[locale][group.concealedGang ? 'gang-concealed' : 'gang-open'];
  }
  const base = GROUP_LABELS[locale][group.type];
  if (!group.open) return base;
  return locale === 'en' ? `Open ${base.toLowerCase()}` : `${base}（副露）`;
}

const TAATSU_LABELS: Record<Locale, Record<TaatsuKind, string>> = {
  en: { ryanmen: 'Two-sided', kanchan: 'Middle', penchan: 'Edge' },
  'zh-HK': { ryanmen: '兩面搭', kanchan: '嵌張搭', penchan: '邊張搭' },
  'zh-Hans': { ryanmen: '两面搭', kanchan: '嵌张搭', penchan: '边张搭' },
};

export function formatTaatsuKindLabel(kind: TaatsuKind, locale: Locale): string {
  return TAATSU_LABELS[locale][kind];
}

const NOTATION_ERROR_MESSAGES: Record<Locale, Record<HandNotationErrorCode, string>> = {
  en: {
    EMPTY_INPUT: 'Enter tiles using notation like 123m 456p 789s EE.',
    UNEXPECTED_TOKEN: 'Invalid character or mismatched bracket in hand notation.',
    UNTERMINATED_GROUP: 'Unclosed meld bracket — close every [...] or (...) group.',
    NESTED_GROUP: 'Nested brackets are not allowed inside a meld group.',
    INVALID_HONOR_DIGIT: 'Numeric honor shorthand only accepts 1z through 7z.',
    DANGLING_DIGITS: 'Add a suit letter (m, p, s, or z) after every group of digits.',
    INVALID_MELD: 'Invalid meld — use 3-tile chi/peng or 4-tile kong inside brackets.',
    INVALID_WINNING_TILE: 'Write exactly one winning tile after "+".',
    TOO_MANY_COPIES: 'A tile face can appear at most 4 times in a hand.',
  },
  'zh-HK': {
    EMPTY_INPUT: '請輸入牌型簡寫，例如 123m 456p 789s EE。',
    UNEXPECTED_TOKEN: '牌型簡寫包含無效字元或括號不配對。',
    UNTERMINATED_GROUP: '副露括號未閉合，請補齊對應的括號。',
    NESTED_GROUP: '副露括號內不可再嵌套括號。',
    INVALID_HONOR_DIGIT: '數字番子只接受 1z 至 7z。',
    DANGLING_DIGITS: '每組數字後面必須加上花色字母（m、p、s 或 z）。',
    INVALID_MELD: '副露格式錯誤，括號內需為 3 隻順子／刻子或 4 隻槓牌。',
    INVALID_WINNING_TILE: '「+」號後面只可填寫 1 隻食糊牌。',
    TOO_MANY_COPIES: '同一牌面最多只能出現 4 隻。',
  },
  'zh-Hans': {
    EMPTY_INPUT: '请输入牌型简写，例如 123m 456p 789s EE。',
    UNEXPECTED_TOKEN: '牌型简写包含无效字符或括号不匹配。',
    UNTERMINATED_GROUP: '副露括号未闭合，请补全对应的括号。',
    NESTED_GROUP: '副露括号内不能嵌套其他括号。',
    INVALID_HONOR_DIGIT: '数字字牌只接受 1z 至 7z。',
    DANGLING_DIGITS: '每组数字后面必须加上花色字母（m、p、s 或 z）。',
    INVALID_MELD: '副露格式无效，括号内需为 3 张顺子或刻子，或 4 张杠牌。',
    INVALID_WINNING_TILE: '“+”号后面只能填写 1 张和牌张。',
    TOO_MANY_COPIES: '同一牌面最多只能出现 4 张。',
  },
};

/** Localize a `parseHandNotation` error code into user-facing copy for the active locale. */
export function formatNotationError(
  error: Pick<HandNotationError, 'code'> | HandNotationErrorCode,
  locale: Locale,
): string {
  const code = typeof error === 'string' ? error : error.code;
  return NOTATION_ERROR_MESSAGES[locale][code];
}

/** Accessible label for removing an added meld chip in the calculator hand strip. */
export function formatRemoveMeldLabel(meld: Meld, locale: Locale): string {
  const sep = locale === 'en' ? ', ' : '、';
  const tiles = meld.tiles.map((t) => tileName(t, locale)).join(sep);
  if (locale === 'en') {
    return meld.kind === 'gang-concealed'
      ? `Remove concealed gang: ${tiles}`
      : `Remove meld: ${tiles}`;
  }
  if (locale === 'zh-HK') {
    return meld.kind === 'gang-concealed' ? `移除暗槓：${tiles}` : `移除副露：${tiles}`;
  }
  return meld.kind === 'gang-concealed' ? `移除暗杠：${tiles}` : `移除副露：${tiles}`;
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

export type KongReplacementCount = 0 | 1 | 2;

export interface CalculatorContext {
  selfDraw: boolean;
  seatWind: Wind;
  prevailingWind: Wind;
  /** Table minimum needed to declare a win. */
  faanMin: RuleConfig['faanMin'];
  /** Table faan cap, or `null` when uncapped. */
  faanCap: number | null;
  extendedYaku: boolean;
  hkExponential: boolean;
  lastTile: boolean;
  robbingKong: boolean;
  gangReplacementCount: KongReplacementCount;
  /** Limit win only the first turns of a hand allow, or `null` for any later win. */
  openingWin: BlessingContext | null;
}

export const DEFAULT_CALCULATOR_CONTEXT: CalculatorContext = {
  selfDraw: true,
  seatWind: 'E',
  prevailingWind: 'E',
  faanMin: 0,
  faanCap: null,
  extendedYaku: false,
  hkExponential: false,
  lastTile: false,
  robbingKong: false,
  gangReplacementCount: 0,
  openingWin: null,
};

/** The opening wins, each with the scoring rule it earns. */
export const OPENING_WINS: readonly { id: BlessingContext; rule: string; english: string }[] = [
  { id: 'heaven', rule: '天糊', english: 'Dealer’s opening hand' },
  { id: 'earth', rule: '地糊', english: 'Dealer’s first discard' },
  { id: 'man', rule: '人糊', english: 'First self-draw' },
];

/** Pick an opening win together with the one situation it can happen in. */
export function withOpeningWin(
  ctx: CalculatorContext,
  openingWin: BlessingContext | null,
  hasMelds = false,
): CalculatorContext {
  if (openingWin === null || hasMelds) return { ...ctx, openingWin: null };
  const nonDealerSeat = ctx.seatWind === 'E' ? 'S' : ctx.seatWind;
  return {
    ...ctx,
    openingWin,
    selfDraw: openingWin !== 'earth',
    seatWind: openingWin === 'heaven' ? 'E' : nonDealerSeat,
    lastTile: false,
    robbingKong: false,
    gangReplacementCount: 0,
  };
}

/** Clear an opening win that another choice (or any meld on the hand) has ruled out. */
export function dropImpossibleOpeningWin(
  ctx: CalculatorContext,
  hasMelds = false,
): CalculatorContext {
  if (ctx.openingWin === null) return ctx;
  if (hasMelds) return { ...ctx, openingWin: null };
  const required = withOpeningWin(ctx, ctx.openingWin);
  const keys = Object.keys(required) as (keyof CalculatorContext)[];
  return keys.every((key) => required[key] === ctx[key]) ? ctx : { ...ctx, openingWin: null };
}

/** Toggle self-draw vs ron while clearing incompatible situational flags. */
export function withSelfDraw(
  ctx: CalculatorContext,
  selfDraw: boolean,
  hasMelds = false,
): CalculatorContext {
  return dropImpossibleOpeningWin(
    {
      ...ctx,
      selfDraw,
      robbingKong: selfDraw ? false : ctx.robbingKong,
      gangReplacementCount: selfDraw ? ctx.gangReplacementCount : 0,
    },
    hasMelds,
  );
}

/** Toggle last-tile (`海底撈月`) while clearing mutually exclusive kong/robbing/opening flags. */
export function withLastTile(
  ctx: CalculatorContext,
  lastTile: boolean,
  hasMelds = false,
): CalculatorContext {
  return dropImpossibleOpeningWin(
    {
      ...ctx,
      lastTile,
      ...(lastTile ? { robbingKong: false, gangReplacementCount: 0 } : {}),
    },
    hasMelds,
  );
}

/** Toggle robbing-the-kong (`搶槓`) — strictly a ron win, mutually exclusive with last-tile, kong replacement, and opening blessings. */
export function withRobbingKong(
  ctx: CalculatorContext,
  robbingKong: boolean,
  hasMelds = false,
): CalculatorContext {
  return dropImpossibleOpeningWin(
    {
      ...ctx,
      robbingKong,
      ...(robbingKong ? { selfDraw: false, lastTile: false, gangReplacementCount: 0 } : {}),
    },
    hasMelds,
  );
}

/** Set kong-replacement count (`0`, `1` = 槓上開花, `2` = 槓上槓) while clearing mutually exclusive flags. */
export function withKongReplacement(
  ctx: CalculatorContext,
  gangReplacementCount: KongReplacementCount,
  hasMelds = false,
): CalculatorContext {
  return dropImpossibleOpeningWin(
    {
      ...ctx,
      gangReplacementCount,
      ...(gangReplacementCount > 0 ? { selfDraw: true, lastTile: false, robbingKong: false } : {}),
    },
    hasMelds,
  );
}

const STANDARD_FAAN_CAPS: readonly (number | null)[] = [null, 8, 10, 13];

/** Cap choices to offer: the lobby's standard set plus an unusual cap carried in by a deep link. */
export function calculatorFaanCapOptions(current: number | null): readonly (number | null)[] {
  return STANDARD_FAAN_CAPS.includes(current)
    ? STANDARD_FAAN_CAPS
    : [...STANDARD_FAAN_CAPS, current];
}

export type ParsedHandOk = Extract<ParseHandNotationResult, { ok: true }>;

export type CalculatorEvaluation =
  | { kind: 'empty' }
  | { kind: 'error'; reason: 'notation'; code: HandNotationErrorCode; message: string }
  | { kind: 'error'; reason: 'too-many-tiles'; parsed: ParsedHandOk }
  | {
      kind: 'ok';
      parsed: ParsedHandOk;
      canonical: string;
      result: CustomHandEvaluation;
      /** Shanten structure breakdown for non-winning ('waiting' / 'discard') hands. */
      structure?: HandStructureBreakdown;
      /** Tenpai quality grade for 13-tile tenpai hands (`mode === 'waiting' && shanten === 0`). */
      tenpaiGrade?: TenpaiQualityGrade;
    };

/** Count copies of each tile face across concealed tiles, exposed melds, and optional winning tile. */
export function countTileFaceCopies(
  concealed: readonly Tile[],
  melds: readonly Meld[],
  winningTile?: Tile,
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
  if (winningTile !== undefined) bump(winningTile);
  return counts;
}

/** Effective hand size (each meld counts as 3 toward the 13/14-tile standard). */
export function effectiveHandTileCount(
  concealed: readonly Tile[],
  melds: readonly Meld[],
  winningTile?: Tile,
): number {
  return concealed.length + melds.length * 3 + (winningTile !== undefined ? 1 : 0);
}

/** True iff another copy of `face` can legally be appended without exceeding 4 copies or 14 tiles. */
export function canAddTileFace(
  concealed: readonly Tile[],
  melds: readonly Meld[],
  face: Tile,
  winningTile?: Tile,
): boolean {
  if (effectiveHandTileCount(concealed, melds, winningTile) >= 14) return false;
  const counts = countTileFaceCopies(concealed, melds, winningTile);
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
  winningTile?: Tile,
): Tile[] | null {
  if (effectiveHandTileCount(concealed, melds, winningTile) >= 14) return null;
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
  if (winningTile !== undefined && faceKey(winningTile) === targetKey) {
    usedCopies.add(winningTile.copy);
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

/** Remove the meld at `index`, returning a new array. */
export function removeMeldAt(melds: readonly Meld[], index: number): Meld[] {
  if (index < 0 || index >= melds.length) return [...melds];
  return [...melds.slice(0, index), ...melds.slice(index + 1)];
}

/**
 * Apply a one-tile hand upgrade swap (`dropTile` -> `addFace`) to a concealed hand.
 * Removes the first concealed tile matching `dropTile`'s face and appends one copy
 * of `addFace` using the lowest unused copy index (`0..3`), returning `null` if
 * `dropTile` is absent or `addFace` would exceed the 4-copy / 14-tile cap.
 */
export function applyHandUpgradeSwap(
  concealed: readonly Tile[],
  melds: readonly Meld[],
  upgrade: Pick<HandUpgradeSuggestion, 'dropTile' | 'addFace'>,
): Tile[] | null {
  const dropKey = faceKey(upgrade.dropTile);
  const idx = concealed.findIndex((t) => faceKey(t) === dropKey);
  if (idx < 0) return null;
  const remaining = removeConcealedTileAt(concealed, idx);
  return appendTileToHand(remaining, melds, upgrade.addFace);
}

type CalculatorTableRules = Pick<
  CalculatorContext,
  'faanMin' | 'faanCap' | 'extendedYaku' | 'hkExponential'
>;

/** Build the `@mahjong/game-logic` `RuleConfig` from calculator context toggles. */
export function buildCalculatorRules(ctx: CalculatorTableRules): RuleConfig {
  return {
    ...DEFAULT_RULES,
    faanMin: ctx.faanMin,
    ...(ctx.faanCap !== null ? { faanMax: ctx.faanCap } : {}),
    extendedYaku: ctx.extendedYaku,
    payoutMode: ctx.hkExponential ? 'hk-exponential' : 'linear',
  };
}

/** Inverse of `buildCalculatorRules`: the calculator toggles matching a table's rules. */
function tableRulesFrom(rules: RuleConfig): CalculatorTableRules {
  return {
    faanMin: rules.faanMin,
    faanCap: faanCapOf(rules),
    extendedYaku: rules.extendedYaku === true,
    hkExponential: rules.payoutMode === 'hk-exponential',
  };
}

/**
 * Parse compact hand notation (including optional `+ <tile>` winning-tile suffix)
 * and evaluate it through `evaluateCustomHand`.
 * Handles blank strings, invalid notation, waiting (<=13), winning (14), and discard (14) states,
 * and rejects anything longer.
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
    return {
      kind: 'error',
      reason: 'notation',
      code: parsed.error.code,
      message: parsed.error.message,
    };
  }
  if (effectiveHandTileCount(parsed.concealed, parsed.melds, parsed.winningTile) > 14) {
    return { kind: 'error', reason: 'too-many-tiles', parsed };
  }
  const rules = buildCalculatorRules(ctx);
  const result = evaluateCustomHand({
    concealed: parsed.concealed,
    melds: parsed.melds,
    ...(parsed.winningTile !== undefined ? { winningTile: parsed.winningTile } : {}),
    selfDraw: ctx.selfDraw,
    seatWind: ctx.seatWind,
    prevailingWind: ctx.prevailingWind,
    lastTile: ctx.lastTile,
    robbingKong: ctx.robbingKong,
    gangReplacementCount: ctx.gangReplacementCount,
    ...(ctx.openingWin !== null ? { blessing: ctx.openingWin } : {}),
    rules,
  });
  const fullConcealed =
    parsed.winningTile !== undefined ? [...parsed.concealed, parsed.winningTile] : parsed.concealed;
  const structure =
    result.mode !== 'win' && fullConcealed.length > 0
      ? describeHandStructure(fullConcealed, parsed.melds.length)
      : undefined;
  const tenpaiGrade =
    result.mode === 'waiting' && result.shanten === 0
      ? (gradeTenpaiHand({
          concealed: fullConcealed,
          melds: parsed.melds,
          rules,
          seatWind: ctx.seatWind,
          prevailingWind: ctx.prevailingWind,
          lastTile: ctx.lastTile,
          robbingKong: ctx.robbingKong,
          gangReplacementCount: ctx.gangReplacementCount,
          ...(ctx.openingWin !== null ? { blessing: ctx.openingWin } : {}),
        }) ?? undefined)
      : undefined;
  return {
    kind: 'ok',
    parsed,
    canonical: formatHandNotation(parsed.concealed, parsed.melds, parsed.winningTile),
    result,
    ...(structure !== undefined ? { structure } : {}),
    ...(tenpaiGrade !== undefined ? { tenpaiGrade } : {}),
  };
}

/**
 * Simulate the next-draw improvement probability (`simulateDiscardOutcome`) for
 * discarding `discardTile` from a parsed 14-effective-tile calculator hand.
 */
export function simulateCalculatorDiscard(
  parsed: ParsedHandOk,
  ctx: CalculatorContext,
  discardTile: Tile,
): DiscardOutcomeSimulation | null {
  const fullConcealed =
    parsed.winningTile !== undefined
      ? [...parsed.concealed, parsed.winningTile]
      : [...parsed.concealed];
  if (fullConcealed.length === 0) return null;
  const rules = buildCalculatorRules(ctx);
  const seatIdx = WINDS.indexOf(ctx.seatWind);
  const seat = Math.max(0, seatIdx) as Seat;
  const base = emptyState(rules);
  const state: GameState = {
    ...base,
    phase: 'turn',
    turn: seat,
    dealer: 0,
    prevailingWind: ctx.prevailingWind,
    hasDrawn: true,
    drewThisTurn: true,
    hands: {
      ...base.hands,
      [seat]: fullConcealed,
    },
    melds: {
      ...base.melds,
      [seat]: [...parsed.melds],
    },
  };
  try {
    return simulateDiscardOutcome(state, seat, discardTile);
  } catch {
    return null;
  }
}

function parseWindParam(raw: string | null | undefined): Wind | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  if (upper === 'E' || upper === 'S' || upper === 'W' || upper === 'N') return upper;
  return null;
}

function parseBoolParam(raw: string | null | undefined): boolean | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  if (lower === '1' || lower === 'true') return true;
  if (lower === '0' || lower === 'false') return false;
  return null;
}

function parseFaanMinParam(raw: string | null): RuleConfig['faanMin'] | null {
  if (!raw) return null;
  const faan = Number(raw);
  return FAAN_OPTIONS.find((option) => option === faan) ?? null;
}

function parseFaanCapParam(raw: string | null): number | null {
  if (!raw) return null;
  const cap = Number(raw);
  return Number.isInteger(cap) && cap >= 1 && cap < FAAN_UNCAPPED ? cap : null;
}

function normalizeKongReplacementCount(count: number): KongReplacementCount {
  if (count >= 2) return 2;
  if (count >= 1) return 1;
  return 0;
}

function parseKongParam(raw: string | null | undefined): KongReplacementCount | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  if (lower === '0' || lower === 'false') return 0;
  if (lower === '1' || lower === 'true') return 1;
  if (lower === '2') return 2;
  const num = Number.parseInt(lower, 10);
  if (Number.isFinite(num) && num >= 0) {
    return normalizeKongReplacementCount(num);
  }
  return null;
}

function firstParamValue(
  input: Record<string, string | string[] | undefined> | URLSearchParams,
  key: string,
): string | null {
  if (input instanceof URLSearchParams) {
    return input.get(key);
  }
  const value = input[key];
  if (Array.isArray(value)) return value[0] ?? null;
  return typeof value === 'string' ? value : null;
}

/**
 * Parse `/calculator?h=...&selfDraw=...&seat=...&prev=...&min=...&cap=...&ext=...&exp=...` query
 * parameters from Expo Router's `useLocalSearchParams()`, a `URLSearchParams`
 * instance, or a raw URL search string.
 */
export function parseCalculatorSearchParams(
  source: Record<string, string | string[] | undefined> | URLSearchParams | string,
): { notation: string | null; context: CalculatorContext } {
  const bag: Record<string, string | string[] | undefined> | URLSearchParams =
    typeof source === 'string'
      ? new URLSearchParams(source.startsWith('?') ? source.slice(1) : source)
      : source;

  const rawHand = firstParamValue(bag, 'h')?.trim() ?? '';
  let notation: string | null = null;
  if (rawHand.length > 0) {
    notation = normalizeHandNotation(rawHand) ?? rawHand;
  }

  const selfDraw = parseBoolParam(firstParamValue(bag, 'selfDraw'));
  const seatWind = parseWindParam(firstParamValue(bag, 'seat'));
  const prevailingWind = parseWindParam(firstParamValue(bag, 'prev'));
  const faanMin = parseFaanMinParam(firstParamValue(bag, 'min'));
  const extendedYaku = parseBoolParam(firstParamValue(bag, 'ext'));
  const hkExponential = parseBoolParam(firstParamValue(bag, 'exp'));
  const lastTile = parseBoolParam(firstParamValue(bag, 'last'));
  const robbingKong = parseBoolParam(firstParamValue(bag, 'rob'));
  const gangReplacementCount = parseKongParam(firstParamValue(bag, 'kong'));
  const openingWin = firstParamValue(bag, 'open');

  const parsedHand = notation !== null ? parseHandNotation(notation) : null;
  const hasMelds = Boolean(parsedHand?.ok && parsedHand.melds.length > 0);

  return {
    notation,
    context: dropImpossibleOpeningWin(
      {
        selfDraw: selfDraw ?? DEFAULT_CALCULATOR_CONTEXT.selfDraw,
        seatWind: seatWind ?? DEFAULT_CALCULATOR_CONTEXT.seatWind,
        prevailingWind: prevailingWind ?? DEFAULT_CALCULATOR_CONTEXT.prevailingWind,
        faanMin: faanMin ?? DEFAULT_CALCULATOR_CONTEXT.faanMin,
        faanCap: parseFaanCapParam(firstParamValue(bag, 'cap')),
        extendedYaku: extendedYaku ?? DEFAULT_CALCULATOR_CONTEXT.extendedYaku,
        hkExponential: hkExponential ?? DEFAULT_CALCULATOR_CONTEXT.hkExponential,
        lastTile: lastTile ?? DEFAULT_CALCULATOR_CONTEXT.lastTile,
        robbingKong: robbingKong ?? DEFAULT_CALCULATOR_CONTEXT.robbingKong,
        gangReplacementCount:
          gangReplacementCount ?? DEFAULT_CALCULATOR_CONTEXT.gangReplacementCount,
        openingWin: OPENING_WINS.find((win) => win.id === openingWin)?.id ?? null,
      },
      hasMelds,
    ),
  };
}

/**
 * Build a clean relative `/calculator?h=...` route path with canonicalized hand
 * notation and compact context parameters.
 */
export function buildCalculatorPath(
  notation: string,
  context?: Partial<CalculatorContext>,
): string {
  const trimmed = notation.trim();
  const normalized = trimmed.length > 0 ? (normalizeHandNotation(trimmed) ?? trimmed) : '';
  const params = new URLSearchParams();
  if (normalized.length > 0) {
    params.set('h', normalized);
  }
  const merged: CalculatorContext = { ...DEFAULT_CALCULATOR_CONTEXT, ...context };
  if (merged.selfDraw !== DEFAULT_CALCULATOR_CONTEXT.selfDraw) {
    params.set('selfDraw', merged.selfDraw ? '1' : '0');
  }
  if (merged.seatWind !== DEFAULT_CALCULATOR_CONTEXT.seatWind) {
    params.set('seat', merged.seatWind);
  }
  if (merged.prevailingWind !== DEFAULT_CALCULATOR_CONTEXT.prevailingWind) {
    params.set('prev', merged.prevailingWind);
  }
  if (merged.faanMin > 0) {
    params.set('min', String(merged.faanMin));
  }
  if (merged.faanCap !== null) {
    params.set('cap', String(merged.faanCap));
  }
  if (merged.extendedYaku) {
    params.set('ext', '1');
  }
  if (merged.hkExponential) {
    params.set('exp', '1');
  }
  if (merged.lastTile) {
    params.set('last', '1');
  }
  if (merged.robbingKong) {
    params.set('rob', '1');
  }
  if (merged.gangReplacementCount > 0) {
    params.set('kong', String(normalizeKongReplacementCount(merged.gangReplacementCount)));
  }
  if (merged.openingWin !== null) {
    params.set('open', merged.openingWin);
  }
  const qs = params.toString();
  return qs.length > 0 ? `/calculator?${qs}` : '/calculator';
}

/**
 * Build an absolute shareable URL (`https://<origin>/calculator?h=...`) for copying
 * or sharing a hand setup.
 */
export function buildCalculatorShareUrl(
  notation: string,
  context?: Partial<CalculatorContext>,
  origin?: string,
): string {
  return `${shareOrigin(origin)}${buildCalculatorPath(notation, context)}`;
}

/**
 * Build a `/calculator?h=...` deep-link path directly from an in-match or replay hand.
 * When `winningTile` is already present inside `concealed` (as in resolved `GameState.hands`),
 * strips that single copy first so `formatHandNotation(remaining, melds, winningTile)`
 * emits the exact `+ <tile>` suffix without duplicating the winning tile.
 */
export function buildCalculatorPathFromHand(opts: {
  concealed: readonly Tile[];
  melds?: readonly Meld[];
  winningTile?: Tile;
  selfDraw?: boolean;
  seatWind?: Wind;
  prevailingWind?: Wind;
  /** Rules of the table the hand was played or scored under. */
  rules?: RuleConfig;
  lastTile?: boolean;
  robbingKong?: boolean;
  gangReplacementCount?: number;
  openingWin?: BlessingContext | null;
}): string {
  let concealed = [...opts.concealed];
  if (opts.winningTile !== undefined) {
    const idx = concealed.findIndex((t) => sameTile(t, opts.winningTile!));
    if (idx >= 0) {
      concealed = [...concealed.slice(0, idx), ...concealed.slice(idx + 1)];
    }
  }
  const notation = formatHandNotation(concealed, opts.melds ?? [], opts.winningTile);
  return buildCalculatorPath(notation, {
    ...(opts.selfDraw !== undefined ? { selfDraw: opts.selfDraw } : {}),
    ...(opts.seatWind !== undefined ? { seatWind: opts.seatWind } : {}),
    ...(opts.prevailingWind !== undefined ? { prevailingWind: opts.prevailingWind } : {}),
    ...(opts.rules !== undefined ? tableRulesFrom(opts.rules) : {}),
    ...(opts.lastTile !== undefined ? { lastTile: opts.lastTile } : {}),
    ...(opts.robbingKong !== undefined ? { robbingKong: opts.robbingKong } : {}),
    ...(opts.gangReplacementCount !== undefined
      ? { gangReplacementCount: normalizeKongReplacementCount(opts.gangReplacementCount) }
      : {}),
    ...(opts.openingWin !== undefined ? { openingWin: opts.openingWin } : {}),
  });
}

/**
 * Build a `/calculator?h=...` deep link to the example hand of a scoring rule, set
 * up so the calculator awards that rule. `null` when no rule has that name.
 */
export function buildCalculatorPathForRule(ruleName: string): string | null {
  const preset = buildScoringRulePlaygroundPreset(ruleName);
  if (!preset) return null;
  const { rules, gangReplacementCount, blessing, ...context } = preset.context;
  return buildCalculatorPath(preset.notation, {
    ...context,
    extendedYaku: rules.extendedYaku === true,
    gangReplacementCount: normalizeKongReplacementCount(gangReplacementCount),
    openingWin: blessing ?? null,
  });
}

/**
 * Build a `/calculator?h=...` deep link for `seat`'s hand in a live or replayed
 * `GameState`. When that seat just won, the winning tile and every situational
 * bonus the engine awarded travel too, so the calculator scores the same total.
 */
export function buildCalculatorPathFromState(state: GameState, seat: Seat): string {
  const result = state.lastResult;
  const win = result?.kind === 'win' && result.winner === seat ? result : undefined;
  const scored = new Set(win?.breakdown.map((entry) => entry.name));
  return buildCalculatorPathFromHand({
    concealed: state.hands[seat],
    melds: state.melds[seat],
    seatWind: seatWindFor(state.dealer, seat),
    prevailingWind: state.prevailingWind,
    rules: state.rules,
    ...(win !== undefined
      ? {
          winningTile: win.tile,
          selfDraw: win.selfDraw,
          lastTile: scored.has('海底撈月'),
          robbingKong: scored.has('搶槓'),
          gangReplacementCount: scored.has('槓上槓') ? 2 : scored.has('槓上開花') ? 1 : 0,
          openingWin: OPENING_WINS.find((opening) => scored.has(opening.rule))?.id ?? null,
        }
      : {}),
  });
}
