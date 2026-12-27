import {
  analyzeDiscardDecision,
  type DiscardAnalysis,
  type DiscardOutcomeSimulation,
  simulateDiscardOutcome,
} from './analysis.js';
import { suggestYakuTargets, type YakuTarget } from './coaching.js';
import { decomposeWinningHand, type WinningHandDecomposition } from './decomposition.js';
import type { Meld } from './hand.js';
import { removeFirstFace } from './hand.js';
import { ALL_FACES, ukeire, waitTiles } from './heuristic.js';
import { formatHandNotation } from './notation.js';
import {
  classifyWaitShape,
  scoreHand,
  type TenpaiWaitEntry,
  tenpaiWaitBreakdown,
  type WaitShapeInfo,
} from './scoring.js';
import { EXTENDED_YAKU_RULE_NAMES, findScoringRule } from './scoring-catalog.js';
import { isWinning, sevenPairsShanten, shanten, specialShapeOptionsFromRules } from './shanten.js';
import {
  computeHandPayout,
  DEFAULT_RULES,
  emptyState,
  type FaanBreakdown,
  type GameState,
  type RuleConfig,
  type Seat,
} from './state.js';
import {
  DRAGONS,
  faceKey,
  HONORS,
  type Honor,
  SUITS,
  type Suit,
  sameFace,
  type Tile,
  WINDS,
  type Wind,
} from './tiles.js';

export type BlessingContext = 'heaven' | 'earth' | 'man';

export interface CustomHandInput {
  /** Concealed tiles in hand (13 tiles for waiting/with `winningTile`, or 14 tiles directly). */
  concealed: readonly Tile[];
  /** Optional exposed or concealed melds. Defaults to `[]`. */
  melds?: readonly Meld[];
  /** Optional explicit winning tile. If omitted on a 14-effective-tile hand, uses the last concealed tile. */
  winningTile?: Tile;
  /** True for self-draw (自摸), false for discard win (榮和). Defaults to `true`. */
  selfDraw?: boolean;
  /** Optional robbing-kong flag (搶槓). Defaults to `false`. */
  robbingKong?: boolean;
  /** Seat wind of the evaluated player. Defaults to `'E'` (dealer). */
  seatWind?: Wind;
  /** Prevailing round wind. Defaults to `'E'`. */
  prevailingWind?: Wind;
  /** Optional table rule overrides merged onto `DEFAULT_RULES`. */
  rules?: Partial<RuleConfig>;
  /** Optional public visible tiles outside the hand for live-copy wait discounting. */
  visible?: readonly Tile[];
  /** When true, models an empty wall so last-tile `海底撈月` (+1) applies. Defaults to `false`. */
  lastTile?: boolean;
  /** Consecutive kong-replacement draws (`1` = 槓上開花, `2` = 槓上槓). Defaults to `0`. */
  gangReplacementCount?: number;
  /**
   * Optional opening-turn blessing context for modeling `天糊` (`'heaven'`),
   * `地糊` (`'earth'`), or `人糊` (`'man'`). Omitted by default so regular
   * calculator hands never pick up spurious opening-turn blessings.
   */
  blessing?: BlessingContext;
}

export interface HandUpgradeInput {
  /** Concealed tiles in hand (`13 - melds.length * 3` tiles). */
  concealed: readonly Tile[];
  /** Optional exposed or concealed melds. Defaults to `[]`. */
  melds?: readonly Meld[];
  /** Optional table rule overrides merged onto `DEFAULT_RULES`. */
  rules?: Partial<RuleConfig>;
  /** Optional public visible tiles outside the hand (enforces 4-copy limit & live ukeire). */
  visible?: readonly Tile[];
  /** Maximum suggestions to return. Defaults to `3`. */
  maxSuggestions?: number;
}

export interface HandUpgradeSuggestion {
  dropTile: Tile;
  addFace: Tile;
  beforeShanten: number;
  afterShanten: number;
  beforeUkeire: number;
  afterUkeire: number;
  reachesTenpai: boolean;
}

export interface CustomHandWaitingResult {
  mode: 'waiting';
  isWinning: false;
  shanten: number;
  waits: Tile[];
  waitShape: WaitShapeInfo | null;
  waitBreakdown: TenpaiWaitEntry[];
  yakuTargets: YakuTarget[];
  /** Optional top one-tile swap upgrades when `shanten >= 1` on a 13-effective-tile hand. */
  upgrades?: HandUpgradeSuggestion[];
}

export interface CustomHandWinResult {
  mode: 'win';
  isWinning: true;
  winningTile: Tile;
  faan: number;
  meetsFaanMin: boolean;
  faanMin: number;
  entries: FaanBreakdown[];
  /** Per-seat net point transfer (zeroed when `!meetsFaanMin`). */
  payout: Record<Seat, number>;
  /** Winner's net point gain (`payout[winnerSeat]`, `0` when `!meetsFaanMin`). */
  winnerPoints: number;
  /** Optimal visual group decomposition of this winning hand. */
  decomposition?: WinningHandDecomposition;
}

export interface CustomHandDiscardResult {
  mode: 'discard';
  isWinning: false;
  shanten: number;
  bestDiscards: Tile[];
  ranked: DiscardAnalysis['ranked'];
  yakuTargets: YakuTarget[];
  /** Percentage (`0..100`, 1 decimal) of drawing an improving/winning tile after `bestDiscards[0]`. */
  nextDrawImprovePct?: number;
  /** Next-draw improvement simulation for `bestDiscards[0]`. */
  bestDiscardOutcome?: DiscardOutcomeSimulation;
}

export type CustomHandEvaluation =
  CustomHandWaitingResult | CustomHandWinResult | CustomHandDiscardResult;

/**
 * Evaluate any custom Hong Kong Mahjong hand for a Hand Calculator / Scoring
 * Sandbox:
 *   - 13-effective-tile hand (no `winningTile`): returns `'waiting'` with
 *     `shanten`, `waits`, `waitShape`, `waitBreakdown`, and `yakuTargets`.
 *   - 14-effective-tile winning hand (or 13 + `winningTile`): returns `'win'`
 *     with exact `faan`, `meetsFaanMin`, `entries`, and `payout`.
 *   - 14-effective-tile non-winning hand: returns `'discard'` with `shanten`,
 *     `bestDiscards`, full `ranked` scores, and `yakuTargets`.
 * Throws when the hand has more than 14 effective tiles.
 */
export function evaluateCustomHand(input: CustomHandInput): CustomHandEvaluation {
  const rules: RuleConfig = { ...DEFAULT_RULES, ...input.rules };
  const melds: Meld[] = [...(input.melds ?? [])];
  const robbingKong = input.robbingKong ?? false;
  // Robbing a kong (搶槓) is strictly a ron win, never a self-draw.
  const selfDraw = robbingKong ? false : (input.selfDraw ?? true);
  const seatWind: Wind = input.seatWind ?? 'E';
  const prevailingWind: Wind = input.prevailingWind ?? 'E';
  const winnerSeat = WINDS.indexOf(seatWind) as Seat;
  const otherSeat = ((winnerSeat + 3) % 4) as Seat;
  const special = specialShapeOptionsFromRules(rules);

  const baseEffectiveLen = input.concealed.length + melds.length * 3;
  const hasSeparateWinTile =
    input.winningTile !== undefined &&
    (baseEffectiveLen <= 13 || !input.concealed.some((t) => sameFace(t, input.winningTile!)));
  const fullConcealed: Tile[] = hasSeparateWinTile
    ? [...input.concealed, input.winningTile!]
    : [...input.concealed];
  const effectiveLen = fullConcealed.length + melds.length * 3;
  if (effectiveLen > 14) throw new Error(`a hand has at most 14 tiles, got ${effectiveLen}`);

  // Build a mid-hand synthetic state (2 neutral non-wait discards in `winnerSeat`'s
  // river prevent spurious 天糊/地糊/人糊 bonuses without affecting any wait's live copies,
  // unless an explicit `input.blessing` context is requested).
  const buildSyntheticState = (
    concealedTiles: readonly Tile[],
    excludeFaces: Set<number>,
  ): GameState => {
    const filler = pickFillerFace(excludeFaces);
    const discards: Record<Seat, Tile[]> = { 0: [], 1: [], 2: [], 3: [] };
    if (input.blessing === 'heaven') {
      // Dealer wins on opening draw with zero discards on table.
    } else if (input.blessing === 'earth') {
      discards[0] = [input.winningTile ?? filler];
    } else if (input.blessing === 'man') {
      discards[0] = [filler];
    } else {
      discards[winnerSeat] = [filler, { ...filler, copy: 1 }];
      if (input.visible && input.visible.length > 0) {
        discards[otherSeat] = [...input.visible];
      }
    }
    const hands: Record<Seat, Tile[]> = { 0: [], 1: [], 2: [], 3: [] };
    hands[winnerSeat] = [...concealedTiles];
    const allMelds: Record<Seat, Meld[]> = { 0: [], 1: [], 2: [], 3: [] };
    allMelds[winnerSeat] = melds;
    return {
      ...emptyState(rules),
      phase: 'turn',
      dealer: 0,
      prevailingWind,
      turn: winnerSeat,
      hasDrawn: true,
      drewThisTurn: selfDraw,
      hands,
      melds: allMelds,
      discards,
      wall: input.lastTile ? [] : [filler],
      deadWall: [{ ...filler, copy: 2 }],
      gangReplacementCount: input.gangReplacementCount ?? 0,
    };
  };

  // Mode 1: 13-effective-tile (or shorter) waiting evaluation.
  if (effectiveLen <= 13) {
    const sh = shanten({ hand: fullConcealed, exposedMelds: melds.length, ...special });
    const waits =
      sh === 0 ? waitTiles({ hand: fullConcealed, exposedMelds: melds.length, ...special }) : [];
    const waitShape =
      sh === 0
        ? classifyWaitShape({ hand: fullConcealed, exposedMelds: melds.length, ...special })
        : null;

    const excluded = new Set<number>();
    for (const t of fullConcealed) excluded.add(faceKey(t));
    for (const m of melds) for (const t of m.tiles) excluded.add(faceKey(t));
    for (const w of waits) excluded.add(faceKey(w));
    const state = buildSyntheticState(fullConcealed, excluded);

    // Situational win flags (`lastTile`, `gangReplacementCount`, `blessing`, `robbingKong`)
    // describe the win, so every wait is scored with them.
    const waitBreakdown =
      sh === 0 ? tenpaiWaitBreakdown(state, winnerSeat, { onLaterTurn: false, robbingKong }) : [];
    const yakuTargets = suggestYakuTargets(state, winnerSeat);
    const upgrades =
      effectiveLen === 13 && sh >= 1
        ? suggestHandUpgrades({
            concealed: fullConcealed,
            melds,
            rules,
            ...(input.visible !== undefined ? { visible: input.visible } : {}),
          })
        : [];

    return {
      mode: 'waiting',
      isWinning: false,
      shanten: sh,
      waits,
      waitShape,
      waitBreakdown,
      yakuTargets,
      ...(upgrades.length > 0 ? { upgrades } : {}),
    };
  }

  // 14-effective-tile evaluation (win vs discard).
  const excluded = new Set<number>();
  for (const t of fullConcealed) excluded.add(faceKey(t));
  for (const m of melds) for (const t of m.tiles) excluded.add(faceKey(t));
  const state = buildSyntheticState(fullConcealed, excluded);

  if (isWinning({ hand: fullConcealed, exposedMelds: melds.length, ...special })) {
    const winningTile = input.winningTile ?? fullConcealed[fullConcealed.length - 1]!;
    const scored = scoreHand({
      state,
      winner: winnerSeat,
      winningTile,
      selfDraw,
      robbingKong,
    });
    const meetsFaanMin = scored.faan >= rules.faanMin;
    const payout: Record<Seat, number> = meetsFaanMin
      ? computeHandPayout(
          {
            winner: winnerSeat,
            from: selfDraw ? winnerSeat : otherSeat,
            selfDraw,
            faan: scored.faan,
          },
          rules,
        )
      : { 0: 0, 1: 0, 2: 0, 3: 0 };

    const decomposition = decomposeWinningHand(fullConcealed, melds, rules, {
      winningTile,
      selfDraw,
      seatWind,
      prevailingWind,
    });

    return {
      mode: 'win',
      isWinning: true,
      winningTile,
      faan: scored.faan,
      meetsFaanMin,
      faanMin: rules.faanMin,
      entries: scored.breakdown,
      payout,
      winnerPoints: payout[winnerSeat],
      ...(decomposition !== null ? { decomposition } : {}),
    };
  }

  // Non-winning 14-effective-tile hand -> discard recommendations + yaku targets.
  const sh = shanten({ hand: fullConcealed, exposedMelds: melds.length, ...special });
  // The filler discards are for scoring only; live copies are counted against `input.visible`.
  const turnState: GameState = {
    ...state,
    discards: { 0: [], 1: [], 2: [], 3: [], [otherSeat]: [...(input.visible ?? [])] },
  };
  // The calculator shows alternatives too. Compute their live counts before
  // ranking, so faan qualification and open melds are respected for every row.
  const analysis = analyzeDiscardDecision(turnState, winnerSeat, fullConcealed[0]!, {
    fullRanking: true,
  });
  const yakuTargets = suggestYakuTargets(turnState, winnerSeat);
  const bestDiscard = analysis.bestDiscards[0];
  const bestDiscardOutcome = bestDiscard
    ? simulateDiscardOutcome(turnState, winnerSeat, bestDiscard)
    : undefined;
  return {
    mode: 'discard',
    isWinning: false,
    shanten: sh,
    bestDiscards: analysis.bestDiscards,
    ranked: analysis.ranked,
    yakuTargets,
    ...(bestDiscardOutcome !== undefined
      ? {
          nextDrawImprovePct: bestDiscardOutcome.improvePct,
          bestDiscardOutcome,
        }
      : {}),
  };
}

function pickFillerFace(excluded: ReadonlySet<number>): Tile {
  for (const face of ALL_FACES) {
    if (!excluded.has(faceKey(face))) return face;
  }
  return ALL_FACES[0]!;
}

/**
 * Evaluate single-tile swaps (`dropTile` → `addFace`) on a 13-effective-tile
 * hand, strictly enforcing the 4-copy limit against own hand + melds + visible
 * tiles. Uses a two-pass exact shanten-then-ukeire search to return the top
 * `maxSuggestions` (default `3`) upgrades that strictly improve shanten (or
 * strictly increase live ukeire at equal shanten) in `<10ms`.
 */
export function suggestHandUpgrades(input: HandUpgradeInput): HandUpgradeSuggestion[] {
  const maxSuggestions = input.maxSuggestions ?? 3;
  if (maxSuggestions <= 0) return [];

  const melds = input.melds ?? [];
  const concealed = input.concealed;
  const effectiveLen = concealed.length + melds.length * 3;
  if (concealed.length === 0 || effectiveLen !== 13) return [];

  const rules: RuleConfig = { ...DEFAULT_RULES, ...input.rules };
  const special = specialShapeOptionsFromRules(rules);
  const exposedMelds = melds.length;

  const beforeShanten = shanten({ hand: concealed, exposedMelds, ...special });
  if (beforeShanten < 0) return [];

  const outsideVisible: Tile[] = [];
  for (const m of melds) {
    for (const t of m.tiles) outsideVisible.push(t);
  }
  if (input.visible) {
    for (const t of input.visible) outsideVisible.push(t);
  }

  const usedCounts = new Uint8Array(34);
  for (const t of concealed) usedCounts[faceKey(t)]!++;
  for (const t of outsideVisible) usedCounts[faceKey(t)]!++;

  const beforeUkeire = ukeire({
    hand: concealed,
    exposedMelds,
    ...special,
    visible: outsideVisible,
  });

  // Pass 1: enumerate distinct drop faces × live add faces, keeping only swaps
  // that achieve <= beforeShanten and tracking the tightest achievable shanten.
  interface CandidateSwap {
    dropTile: Tile;
    addFace: Tile;
    afterShanten: number;
  }
  const candidates: CandidateSwap[] = [];
  let bestAfterShanten = beforeShanten;
  const seenDrops = new Set<number>();

  for (const dropTile of concealed) {
    const dropKey = faceKey(dropTile);
    if (seenDrops.has(dropKey)) continue;
    seenDrops.add(dropKey);

    const base12 = removeFirstFace(concealed, dropTile);
    const test13 = [...base12, ALL_FACES[0]!];
    const lastIdx = base12.length;

    for (let k = 0; k < ALL_FACES.length; k++) {
      if (k === dropKey) continue;
      if (usedCounts[k]! >= 4) continue;
      const addFace = ALL_FACES[k]!;
      test13[lastIdx] = addFace;
      const afterSh = shanten({ hand: test13, exposedMelds, ...special });
      if (afterSh > bestAfterShanten) continue;
      if (afterSh < bestAfterShanten) {
        bestAfterShanten = afterSh;
      }
      candidates.push({
        dropTile,
        addFace,
        afterShanten: afterSh,
      });
    }
  }

  if (candidates.length === 0) return [];

  // Pass 2: compute exact live ukeire only for swaps in the winning shanten tier.
  const upgrades: HandUpgradeSuggestion[] = [];
  for (const c of candidates) {
    if (c.afterShanten !== bestAfterShanten) continue;
    const swapped = [...removeFirstFace(concealed, c.dropTile), c.addFace];
    const afterUkeire = ukeire({
      hand: swapped,
      exposedMelds,
      ...special,
      visible: outsideVisible,
    });
    const strictlyBetterShanten = c.afterShanten < beforeShanten;
    if (strictlyBetterShanten) {
      // Never suggest swapping into a dead-wait shape when a live wait exists.
      if (afterUkeire <= 0) continue;
    } else if (afterUkeire <= beforeUkeire) {
      continue;
    }
    upgrades.push({
      dropTile: c.dropTile,
      addFace: c.addFace,
      beforeShanten,
      afterShanten: c.afterShanten,
      beforeUkeire,
      afterUkeire,
      reachesTenpai: c.afterShanten === 0,
    });
  }

  upgrades.sort((a, b) => {
    if (a.afterShanten !== b.afterShanten) return a.afterShanten - b.afterShanten;
    if (b.afterUkeire !== a.afterUkeire) return b.afterUkeire - a.afterUkeire;
    const dropDiff = faceKey(a.dropTile) - faceKey(b.dropTile);
    if (dropDiff !== 0) return dropDiff;
    return faceKey(a.addFace) - faceKey(b.addFace);
  });

  return upgrades.slice(0, maxSuggestions);
}

export type OpeningPlanKind =
  | 'flush-push'
  | 'seven-pairs'
  | 'yakuhai-speed'
  | 'pinfu-flow'
  | 'all-triplets'
  | 'flexible-standard';

export interface OpeningHandOptions {
  /** Player's seat wind (defaults to `'E'`). */
  seatWind?: Wind;
  /** Prevailing round wind (defaults to `'E'`). */
  roundWind?: Wind;
  /** Optional table rule overrides merged onto `DEFAULT_RULES`. */
  rules?: Partial<RuleConfig>;
}

export interface OpeningHandPlan {
  /** Shanten of the opening hand under `rules`. */
  shanten: number;
  /** Distinct tile faces appearing 2+ times (pairs, triplets, or quads). */
  pairCount: number;
  /** Suit with the most tiles in hand, or `null` when the hand contains no suit tiles. */
  dominantSuit: Suit | null;
  /** Count of tiles in `dominantSuit` (`0` when `dominantSuit === null`). */
  dominantSuitCount: number;
  /** Total honor tiles (`E/S/W/N/Z/F/B`) in hand. */
  honorCount: number;
  /** Distinct value honors (dragons, `seatWind`, `roundWind`) held as pairs or triplets. */
  yakuhaiPairs: Honor[];
  /** Recommended opening game plan for this starting hand. */
  recommendedPlan: OpeningPlanKind;
  /** Short strategic headline for the opening hand. */
  headline: string;
  /** 2–3 deterministic tactical tips tailored to the opening hand. */
  tips: string[];
  /** Realistic faan ceiling achievable along the recommended plan. */
  estimatedFaanCeiling: number;
}

const DRAGON_SET: ReadonlySet<Honor> = new Set(DRAGONS);

const SUIT_LABEL: Readonly<Record<Suit, string>> = {
  man: 'Characters (萬)',
  pin: 'Dots (筒)',
  sou: 'Bamboo (索)',
};

/**
 * Analyze a 13- or 14-tile opening hand and recommend a clear Hong Kong Mahjong
 * game plan (`flush-push`, `seven-pairs`, `yakuhai-speed`, `pinfu-flow`,
 * `all-triplets`, or `flexible-standard`) with actionable opening tips and
 * estimated faan ceiling.
 */
export function analyzeOpeningHand(
  hand: readonly Tile[],
  options?: OpeningHandOptions,
): OpeningHandPlan {
  const rules: RuleConfig = { ...DEFAULT_RULES, ...options?.rules };
  const seatWind: Wind = options?.seatWind ?? 'E';
  const roundWind: Wind = options?.roundWind ?? 'E';
  const special = specialShapeOptionsFromRules(rules);

  const counts = new Uint8Array(34);
  const suitCounts: Record<Suit, number> = { man: 0, pin: 0, sou: 0 };
  let honorCount = 0;

  for (const t of hand) {
    counts[faceKey(t)]!++;
    if (t.kind === 'suit') suitCounts[t.suit]++;
    else honorCount++;
  }

  let dominantSuit: Suit | null = null;
  let dominantSuitCount = 0;
  for (const s of SUITS) {
    if (suitCounts[s] > dominantSuitCount) {
      dominantSuitCount = suitCounts[s];
      dominantSuit = s;
    }
  }

  let pairCount = 0;
  let tripletCount = 0;
  for (let k = 0; k < 34; k++) {
    const c = counts[k]!;
    if (c >= 2) pairCount++;
    if (c >= 3) tripletCount++;
  }

  const yakuhaiPairs: Honor[] = [];
  for (const honor of HONORS) {
    const isValue = DRAGON_SET.has(honor) || honor === seatWind || honor === roundWind;
    if (!isValue) continue;
    const k = faceKey({ kind: 'honor', honor, copy: 0 });
    if (counts[k]! >= 2) {
      yakuhaiPairs.push(honor);
    }
  }

  // Count adjacent suit connectors (e.g. 2-3, 5-6) to recognize sequence-heavy pinfu shapes.
  let connectedSuitPairs = 0;
  for (let suitIdx = 0; suitIdx < 3; suitIdx++) {
    const base = suitIdx * 9;
    for (let r = 0; r < 8; r++) {
      if (counts[base + r]! > 0 && counts[base + r + 1]! > 0) {
        connectedSuitPairs++;
      }
    }
  }

  const handShanten = hand.length > 0 ? shanten({ hand, ...special }) : 8;
  const stdShanten = hand.length > 0 ? shanten({ hand, allowSpecial: false }) : 8;
  const spShanten = rules.allowSevenPairs && hand.length >= 13 ? sevenPairsShanten(hand) : 8;
  const halfFlushCount = dominantSuitCount + honorCount;
  const isFullFlushLean = dominantSuit !== null && honorCount === 0 && dominantSuitCount >= 9;
  const isHalfFlushLean = dominantSuit !== null && dominantSuitCount >= 7 && halfFlushCount >= 10;

  let recommendedPlan: OpeningPlanKind;
  let headline: string;
  let tips: string[];
  let estimatedFaanCeiling: number;

  if (hand.length === 0) {
    recommendedPlan = 'flexible-standard';
    headline = 'Deal a 13- or 14-tile hand to plan your opening';
    tips = [
      'Add tiles to evaluate shanten, suit balance, and value honor pairs.',
      'Start by shedding isolated terminals and non-value winds once dealt.',
    ];
    estimatedFaanCeiling = 3;
  } else if (isFullFlushLean || isHalfFlushLean) {
    const suitName = SUIT_LABEL[dominantSuit!];
    recommendedPlan = 'flush-push';
    if (isFullFlushLean) {
      headline = `Push for Full Flush (清一色) in ${suitName}`;
      estimatedFaanCeiling = dominantSuitCount >= 11 ? 10 : 8;
      tips = [
        `Shed all off-suit tiles first to lock in ${suitName} (${dominantSuitCount} tiles already aligned).`,
        'Avoid calling off-suit melds; keep flexible middle shapes to build multi-way waits.',
        'If honors arrive later, pivot cleanly to Half Flush (混一色) without losing tempo.',
      ];
    } else {
      headline = `Push for Half Flush (混一色) in ${suitName}`;
      estimatedFaanCeiling = yakuhaiPairs.length > 0 ? 7 : 6;
      tips = [
        `Discard off-suit floaters early while keeping ${suitName} tiles and honors (${halfFlushCount}/${hand.length} on-plan).`,
        yakuhaiPairs.length > 0
          ? `Call Peng on value honor ${yakuhaiPairs.join('/')} to combine guaranteed yakuhai faan with 混一色.`
          : 'Hold honor pairs as eyes or peng targets while developing sequences in your main suit.',
        'Open selectively in your main suit once off-suit tiles are cleared.',
      ];
    }
  } else if (
    rules.allowSevenPairs &&
    pairCount >= 5 &&
    tripletCount <= 1 &&
    spShanten <= stdShanten
  ) {
    recommendedPlan = 'seven-pairs';
    headline = 'Build Seven Pairs (七對子)';
    estimatedFaanCeiling = halfFlushCount >= 10 ? 8 : 6;
    tips = [
      `Stay completely concealed — you already hold ${pairCount} pairs (${spShanten}-shanten to 七對子).`,
      'Pass all Chi and Peng calls; shed connected middle singletons first to keep safer terminal/honor pair-waits.',
      'Wait on live honors or edge tiles when reaching tenpai to maximize ron probability.',
    ];
  } else if (tripletCount >= 2 || (tripletCount >= 1 && pairCount >= 4 && stdShanten <= 3)) {
    recommendedPlan = 'all-triplets';
    headline = 'Play for All Triplets (對對和)';
    estimatedFaanCeiling = yakuhaiPairs.length > 0 ? 7 : 5;
    tips = [
      `Lean into your ${tripletCount} triplet${tripletCount === 1 ? '' : 's'} and ${pairCount} paired faces with aggressive Peng calls.`,
      'Shed disconnected singletons early and keep edge/honor pairs that opponents discard freely.',
      rules.extendedYaku
        ? 'If you stay concealed with 3 triplets, 三暗刻 adds +2 faan on top of your hand.'
        : 'Keep a clean pair eye so your final dual-pair (雙碰) wait stays live.',
    ];
  } else if (yakuhaiPairs.length >= 1) {
    recommendedPlan = 'yakuhai-speed';
    headline = `Fast Yakuhai Attack (${yakuhaiPairs.join('/')})`;
    estimatedFaanCeiling = yakuhaiPairs.length >= 2 ? 6 : 4;
    tips = [
      `Call Peng on ${yakuhaiPairs.join('/')} to lock guaranteed yakuhai faan and accelerate toward tenpai.`,
      rules.faanMin >= 3
        ? `Under ${rules.faanMin}-faan minimum, combine your yakuhai with a flush or triplets path before opening low-value chi.`
        : 'Cut isolated terminals and non-value winds first while building two-sided sequences.',
      'Hold your value pair intact instead of breaking it for marginal side draws.',
    ];
  } else if (honorCount <= 2 && tripletCount === 0 && pairCount <= 2 && connectedSuitPairs >= 3) {
    recommendedPlan = 'pinfu-flow';
    headline = 'Smooth Sequence Flow (平和 · 門前清)';
    estimatedFaanCeiling = rules.extendedYaku ? 5 : 3;
    tips = [
      'Stay concealed to stack 門前清 (+1), 平和 (+1), and 自摸 (+1) cleanly.',
      'Discard isolated honors and outer terminals first to maximize two-sided (兩面) sequence draws.',
      rules.faanMin >= 3
        ? `Under ${rules.faanMin}-faan minimum, watch for a pure straight or flush pivot if you need extra faan.`
        : 'Keep middle tiles (3–7) connected for fast, high-ukeire tenpai entry.',
    ];
  } else {
    recommendedPlan = 'flexible-standard';
    headline = 'Stay Flexible & Build Tile Efficiency';
    estimatedFaanCeiling = rules.faanMin >= 3 ? 5 : 4;
    tips = [
      'Discard isolated non-value winds and terminals first before committing to a single yaku.',
      'Keep middle connectors (3–7) and natural pairs while watching your next 2–3 draws.',
      rules.faanMin >= 3
        ? `With ${rules.faanMin}-faan minimum, keep an eye on flush or pair development before opening your hand.`
        : 'Maximize live tile acceptance (ukeire) to reach tenpai ahead of the table.',
    ];
  }

  return {
    shanten: handShanten,
    pairCount,
    dominantSuit,
    dominantSuitCount,
    honorCount,
    yakuhaiPairs,
    recommendedPlan,
    headline,
    tips,
    estimatedFaanCeiling,
  };
}

export interface ScoringRulePlaygroundContext {
  selfDraw: boolean;
  robbingKong: boolean;
  lastTile: boolean;
  gangReplacementCount: number;
  seatWind: Wind;
  prevailingWind: Wind;
  rules: Partial<RuleConfig>;
  blessing?: BlessingContext;
}

export interface ScoringRulePlaygroundPreset {
  /** Canonical catalog pattern name from `SCORING_RULES` (e.g. `'混一色'`, `'搶槓'`, `'天糊'`). */
  expectedRuleName: string;
  /** Short English gloss from `SCORING_RULES`. */
  english: string;
  /** Documented catalog faan value for this pattern. */
  ruleFaan: number;
  /** Compact hand notation string (`parseHandNotation`-compatible, including melds & `+ winningTile`). */
  notation: string;
  /** Melds for the preset hand. */
  melds: Meld[];
  /** Ready-to-spread `evaluateCustomHand` context flags for scoring this rule cleanly. */
  context: ScoringRulePlaygroundContext;
}

/**
 * Convert any of the 33 scoring patterns in `SCORING_RULES` (or a dynamic
 * honor/wind entry name like `'三元牌 Z'` / `'門風 S'`) into a ready-to-evaluate
 * Hand Calculator preset `{ notation, melds, context, expectedRuleName }`.
 * Returns `null` when `ruleName` is not recognized.
 */
export function buildScoringRulePlaygroundPreset(
  ruleName: string,
): ScoringRulePlaygroundPreset | null {
  const rule = findScoringRule(ruleName);
  if (!rule) return null;

  const melds: Meld[] = rule.example.melds.map((m) => ({
    kind: m.kind,
    tiles: [...m.tiles],
    ...(m.kind !== 'gang-concealed' ? { from: 3 as const } : {}),
  }));
  const notation = formatHandNotation(rule.example.concealed, melds, rule.example.winningTile);

  let selfDraw = true;
  let robbingKong = false;
  let lastTile = false;
  let gangReplacementCount = 0;
  let seatWind: Wind = 'E';
  const prevailingWind: Wind = 'E';
  let extendedYaku = EXTENDED_YAKU_RULE_NAMES.has(rule.name);
  let blessing: BlessingContext | undefined;

  switch (rule.name) {
    case '搶槓':
      selfDraw = false;
      robbingKong = true;
      break;
    case '天糊':
      selfDraw = true;
      seatWind = 'E';
      blessing = 'heaven';
      break;
    case '地糊':
      selfDraw = false;
      seatWind = 'S';
      blessing = 'earth';
      break;
    case '人糊':
      selfDraw = true;
      seatWind = 'S';
      blessing = 'man';
      break;
    case '海底撈月':
      lastTile = true;
      break;
    case '槓上開花':
      selfDraw = true;
      gangReplacementCount = 1;
      break;
    case '槓上槓':
      selfDraw = true;
      gangReplacementCount = 2;
      break;
    case '門風':
      // Catalog example holds a South triplet; seat wind South with prevailing wind East scores 門風 S.
      seatWind = 'S';
      break;
    case '全求人':
      selfDraw = false;
      extendedYaku = true;
      break;
    default:
      break;
  }

  const context: ScoringRulePlaygroundContext = {
    selfDraw,
    robbingKong,
    lastTile,
    gangReplacementCount,
    seatWind,
    prevailingWind,
    rules: {
      faanMin: 0,
      allowSevenPairs: true,
      allowThirteenOrphans: true,
      extendedYaku,
    },
    ...(blessing !== undefined ? { blessing } : {}),
  };

  return {
    expectedRuleName: rule.name,
    english: rule.english,
    ruleFaan: rule.faan,
    notation,
    melds,
    context,
  };
}
