import {
  type DiscardOutcomeSimulation,
  analyzeDiscardDecision,
  simulateDiscardOutcome,
} from './analysis.js';
import { type YakuTarget, suggestYakuTargets } from './coaching.js';
import { type WinningHandDecomposition, decomposeWinningHand } from './decomposition.js';
import type { Meld } from './hand.js';
import { ALL_FACES, type DiscardScore, waitTiles } from './heuristic.js';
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
}

export interface CustomHandWaitingResult {
  mode: 'waiting';
  isWinning: false;
  shanten: number;
  waits: Tile[];
  waitShape: WaitShapeInfo | null;
  waitBreakdown: TenpaiWaitEntry[];
  yakuTargets: YakuTarget[];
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

    return {
      mode: 'waiting',
      isWinning: false,
      shanten: sh,
      waits,
      waitShape,
      waitBreakdown,
      yakuTargets,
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
