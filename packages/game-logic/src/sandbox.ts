import {
  type DiscardOutcomeSimulation,
  analyzeDiscardDecision,
  simulateDiscardOutcome,
} from './analysis.js';
import { type YakuTarget, suggestYakuTargets } from './coaching.js';
import { type WinningHandDecomposition, decomposeWinningHand } from './decomposition.js';
import type { Meld } from './hand.js';
import { removeFirstFace } from './hand.js';
import { ALL_FACES, type DiscardScore, ukeire, waitTiles } from './heuristic.js';
import {
  type TenpaiWaitEntry,
  type WaitShapeInfo,
  classifyWaitShape,
  scoreHand,
  tenpaiWaitBreakdown,
} from './scoring.js';
import { isWinning, shanten, specialShapeOptionsFromRules } from './shanten.js';
import {
  DEFAULT_RULES,
  type FaanBreakdown,
  type GameState,
  type RuleConfig,
  type Seat,
  computeHandPayout,
  emptyState,
} from './state.js';
import { type Tile, WINDS, type Wind, faceKey } from './tiles.js';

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
  ranked: DiscardScore[];
  yakuTargets: YakuTarget[];
  /** Percentage (`0..100`, 1 decimal) of drawing an improving/winning tile after `bestDiscards[0]`. */
  nextDrawImprovePct?: number;
  /** Next-draw improvement simulation for `bestDiscards[0]`. */
  bestDiscardOutcome?: DiscardOutcomeSimulation;
}

export type CustomHandEvaluation =
  | CustomHandWaitingResult
  | CustomHandWinResult
  | CustomHandDiscardResult;

/**
 * Evaluate any custom Hong Kong Mahjong hand for a Hand Calculator / Scoring
 * Sandbox:
 *   - 13-effective-tile hand (no `winningTile`): returns `'waiting'` with
 *     `shanten`, `waits`, `waitShape`, `waitBreakdown`, and `yakuTargets`.
 *   - 14-effective-tile winning hand (or 13 + `winningTile`): returns `'win'`
 *     with exact `faan`, `meetsFaanMin`, `entries`, and `payout`.
 *   - 14-effective-tile non-winning hand: returns `'discard'` with `shanten`,
 *     `bestDiscards`, full `ranked` scores, and `yakuTargets`.
 */
export function evaluateCustomHand(input: CustomHandInput): CustomHandEvaluation {
  const rules: RuleConfig = { ...DEFAULT_RULES, ...input.rules };
  const melds: Meld[] = [...(input.melds ?? [])];
  const selfDraw = input.selfDraw ?? true;
  const robbingKong = input.robbingKong ?? false;
  const seatWind: Wind = input.seatWind ?? 'E';
  const prevailingWind: Wind = input.prevailingWind ?? 'E';
  const winnerSeat = WINDS.indexOf(seatWind) as Seat;
  const otherSeat = ((winnerSeat + 3) % 4) as Seat;
  const special = specialShapeOptionsFromRules(rules);

  const baseEffectiveLen = input.concealed.length + melds.length * 3;
  const hasSeparateWinTile = input.winningTile !== undefined && baseEffectiveLen <= 13;
  const fullConcealed: Tile[] = hasSeparateWinTile
    ? [...input.concealed, input.winningTile!]
    : [...input.concealed];
  const effectiveLen = fullConcealed.length + melds.length * 3;

  // Build a mid-hand synthetic state (2 neutral non-wait discards in `winnerSeat`'s
  // river prevent spurious 天糊/地糊/人糊 bonuses without affecting any wait's live copies).
  const buildSyntheticState = (
    concealedTiles: readonly Tile[],
    excludeFaces: Set<number>,
  ): GameState => {
    const filler = pickFillerFace(excludeFaces);
    const discards: Record<Seat, Tile[]> = { 0: [], 1: [], 2: [], 3: [] };
    discards[winnerSeat] = [filler, { ...filler, copy: 1 }];
    if (input.visible && input.visible.length > 0) {
      discards[otherSeat] = [...input.visible];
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

    const waitBreakdown = sh === 0 ? tenpaiWaitBreakdown(state, winnerSeat) : [];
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

    const decomposition = decomposeWinningHand(fullConcealed, melds, rules);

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
  const analysis = analyzeDiscardDecision(state, winnerSeat, fullConcealed[0]!);
  const yakuTargets = suggestYakuTargets(state, winnerSeat);
  const bestDiscard = analysis.bestDiscards[0];
  let bestDiscardOutcome: DiscardOutcomeSimulation | undefined;
  if (bestDiscard) {
    // Strip the 2 synthetic 天糊-guard filler discards so unseen-tile counts reflect `input.visible` accurately.
    const cleanDiscards: Record<Seat, Tile[]> = {
      ...state.discards,
      [winnerSeat]: [],
    };
    bestDiscardOutcome = simulateDiscardOutcome(
      { ...state, discards: cleanDiscards },
      winnerSeat,
      bestDiscard,
    );
  }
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
