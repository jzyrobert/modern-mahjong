import { type UkeireInput, waitTiles } from './heuristic.js';
import { type ScoringInput, scoreHand } from './scoring-core.js';
import {
  isWinning,
  resolveSpecialShapeOptions,
  sevenPairsShanten,
  shanten,
  specialShapeOptionsFromRules,
  thirteenOrphansShanten,
} from './shanten.js';
import { type FaanBreakdown, type GameState, SEATS, type Seat } from './state.js';
import { faceKey, type Suit, sameFace, type Tile } from './tiles.js';

export interface TenpaiWaitEntry {
  face: Tile;
  /** Remaining copies of `face` out of 4 after discounting own hand, discards, and visible melds. */
  remainingCopies: number;
  ronFaan: number;
  ronEntries: FaanBreakdown[];
  tsumoFaan: number;
  tsumoEntries: FaanBreakdown[];
  /** True when at least one of ron or tsumo on `face` satisfies `state.rules.faanMin`. */
  meetsFaanMin: boolean;
}

export type WaitShapeKind =
  | 'ryanmen'
  | 'kanchan'
  | 'penchan'
  | 'shanpon'
  | 'tanki'
  | 'multi'
  | 'seven-pairs'
  | 'thirteen-orphans';

export interface WaitShapeInfo {
  kind: WaitShapeKind;
  /** Other standard ways to complete these same waits, in priority order. */
  alternates?: readonly WaitShapeKind[];
  chinese: string;
  english: string;
  waits: Tile[];
}

const WAIT_SHAPE_LABELS: Record<WaitShapeKind, { chinese: string; english: string }> = {
  ryanmen: { chinese: '兩面', english: 'Two-sided' },
  kanchan: { chinese: '嵌張', english: 'Middle' },
  penchan: { chinese: '邊張', english: 'Edge' },
  shanpon: { chinese: '雙碰', english: 'Dual-pair' },
  tanki: { chinese: '單釣', english: 'Single' },
  multi: { chinese: '多面', english: 'Multi-way' },
  'seven-pairs': { chinese: '七對子', english: 'Seven pairs' },
  'thirteen-orphans': { chinese: '十三幺', english: 'Thirteen orphans' },
};

/**
 * Preview every winning wait tile for `seat` when in tenpai, including live
 * remaining copies (respecting opponent fog-of-war on concealed gangs) and
 * exact ron / tsumo faan breakdowns under the table's current `RuleConfig`.
 * Returns `[]` when `seat` is not in tenpai (`shanten !== 0`).
 *
 * The wins are still to come, so they are scored `onLaterTurn`. Pass `false` when
 * `state` describes the winning moment itself.
 */
export function tenpaiWaitBreakdown(
  state: GameState,
  seat: Seat,
  {
    onLaterTurn = true,
    robbingKong = false,
  }: Pick<ScoringInput, 'onLaterTurn' | 'robbingKong'> = {},
): TenpaiWaitEntry[] {
  const hand = state.hands[seat];
  const exposedMelds = state.melds[seat].length;
  const special = specialShapeOptionsFromRules(state.rules);
  const waits = waitTiles({ hand, exposedMelds, ...special });
  if (waits.length === 0) return [];

  const visibleCounts = new Uint8Array(34);
  for (const t of hand) visibleCounts[faceKey(t)]!++;
  for (const s of SEATS) {
    for (const d of state.discards[s]) visibleCounts[faceKey(d)]!++;
    for (const m of state.melds[s]) {
      if (m.kind === 'gang-concealed' && s !== seat) continue;
      for (const t of m.tiles) visibleCounts[faceKey(t)]!++;
    }
  }

  return waits.map((face) => {
    const remainingCopies = Math.max(0, 4 - visibleCounts[faceKey(face)]!);
    const win = { state, winner: seat, winningTile: face, onLaterTurn };
    const ron = scoreHand({ ...win, selfDraw: false, robbingKong });
    const tsumo = scoreHand({ ...win, selfDraw: true });
    return {
      face,
      remainingCopies,
      ronFaan: ron.faan,
      ronEntries: ron.breakdown,
      tsumoFaan: tsumo.faan,
      tsumoEntries: tsumo.breakdown,
      meetsFaanMin: ron.faan >= state.rules.faanMin || tsumo.faan >= state.rules.faanMin,
    };
  });
}

/**
 * Classify a tenpai hand's wait structure into standard mahjong wait types:
 * `'ryanmen'` (兩面), `'kanchan'` (嵌張), `'penchan'` (邊張), `'shanpon'` (雙碰),
 * `'tanki'` (單釣), `'multi'` (多面), `'seven-pairs'` (七對子), or
 * `'thirteen-orphans'` (十三幺). Returns `null` when the hand is not tenpai.
 */
export function classifyWaitShape(input: UkeireInput): WaitShapeInfo | null {
  const { hand, exposedMelds = 0 } = input;
  const special = resolveSpecialShapeOptions(input);
  const waits = waitTiles({ hand, exposedMelds, ...special });
  if (waits.length === 0) return null;

  const make = (kind: WaitShapeKind): WaitShapeInfo => ({
    kind,
    ...WAIT_SHAPE_LABELS[kind],
    waits,
  });

  if (exposedMelds === 0) {
    if (special.allowThirteenOrphans && thirteenOrphansShanten(hand) === 0) {
      return make('thirteen-orphans');
    }
    if (
      special.allowSevenPairs &&
      sevenPairsShanten(hand) === 0 &&
      shanten({ hand, exposedMelds: 0, allowSpecial: false }) !== 0
    ) {
      return make('seven-pairs');
    }
  }

  if (waits.length >= 3) {
    return make('multi');
  }

  // A hand can have more than one valid decomposition. Keep the historical
  // first reading for coaching while explaining alternatives in the calculator.
  const readings: WaitShapeKind[] = [];
  const result = (fallback: WaitShapeKind): WaitShapeInfo => ({
    ...make(readings[0] ?? fallback),
    ...(readings.length > 1 ? { alternates: readings.slice(1) } : {}),
  });
  if (waits.length === 2) {
    const [w0, w1] = [waits[0]!, waits[1]!];
    // Ryanmen (兩面): two waits in the same suit separated by 3 ranks, formed by (lo+1, lo+2).
    if (
      w0.kind === 'suit' &&
      w1.kind === 'suit' &&
      w0.suit === w1.suit &&
      Math.abs(w1.rank - w0.rank) === 3
    ) {
      const lo = Math.min(w0.rank, w1.rank);
      const rem = removeSuitRanks(hand, w0.suit, [lo + 1, lo + 2]);
      if (rem && isWinning({ hand: rem, exposedMelds: exposedMelds + 1, allowSpecial: false })) {
        readings.push('ryanmen');
      }
    }
    // Shanpon (雙碰): two pairs in hand; removing both pairs leaves purely complete groups.
    const remShanpon = removeFaces(hand, [w0, w0, w1, w1]);
    if (remShanpon && canDecomposeIntoExactGroups(remShanpon)) {
      readings.push('shanpon');
    }
    // Two-way non-ryanmen/non-shanpon complex (e.g. nobetan 2-3-4-5 waiting 2/5).
    return result('multi');
  }

  // Single wait (`waits.length === 1`).
  const w = waits[0]!;
  if (w.kind === 'suit') {
    // Penchan (邊張): 1-2 waiting on 3, or 8-9 waiting on 7.
    if (w.rank === 3) {
      const rem = removeSuitRanks(hand, w.suit, [1, 2]);
      if (rem && isWinning({ hand: rem, exposedMelds: exposedMelds + 1, allowSpecial: false })) {
        readings.push('penchan');
      }
    } else if (w.rank === 7) {
      const rem = removeSuitRanks(hand, w.suit, [8, 9]);
      if (rem && isWinning({ hand: rem, exposedMelds: exposedMelds + 1, allowSpecial: false })) {
        readings.push('penchan');
      }
    }
    // Kanchan (嵌張): (r-1, r+1) waiting on r.
    if (w.rank >= 2 && w.rank <= 8) {
      const rem = removeSuitRanks(hand, w.suit, [w.rank - 1, w.rank + 1]);
      if (rem && isWinning({ hand: rem, exposedMelds: exposedMelds + 1, allowSpecial: false })) {
        readings.push('kanchan');
      }
    }
  }

  // Tanki (單釣): single tile waiting to complete the pair.
  const remainingGroups = removeFaces(hand, [w]);
  if (remainingGroups && canDecomposeIntoExactGroups(remainingGroups)) readings.push('tanki');
  return result('tanki');
}

function removeSuitRanks(
  hand: readonly Tile[],
  suit: Suit,
  ranks: readonly number[],
): Tile[] | null {
  const out = [...hand];
  for (const r of ranks) {
    const idx = out.findIndex((t) => t.kind === 'suit' && t.suit === suit && t.rank === r);
    if (idx < 0) return null;
    out.splice(idx, 1);
  }
  return out;
}

function removeFaces(hand: readonly Tile[], faces: readonly Tile[]): Tile[] | null {
  const out = [...hand];
  for (const f of faces) {
    const idx = out.findIndex((t) => sameFace(t, f));
    if (idx < 0) return null;
    out.splice(idx, 1);
  }
  return out;
}

function canDecomposeIntoExactGroups(tiles: readonly Tile[]): boolean {
  if (tiles.length % 3 !== 0) return false;
  const suits: [number[], number[], number[]] = [
    new Array(9).fill(0),
    new Array(9).fill(0),
    new Array(9).fill(0),
  ];
  const honors = new Uint8Array(7);
  for (const t of tiles) {
    if (t.kind === 'suit') {
      const sIdx = t.suit === 'man' ? 0 : t.suit === 'pin' ? 1 : 2;
      suits[sIdx]![t.rank - 1]!++;
    } else {
      honors[faceKey(t) - 27]!++;
    }
  }
  for (let i = 0; i < 7; i++) {
    if (honors[i] !== 0 && honors[i] !== 3) return false;
  }
  return suits.every(suitDecomposesIntoGroups);
}

function suitDecomposesIntoGroups(counts: number[]): boolean {
  const c = counts.slice();
  function dfs(startIdx: number): boolean {
    let idx = startIdx;
    while (idx < 9 && c[idx] === 0) idx++;
    if (idx === 9) return true;
    if (c[idx]! >= 3) {
      c[idx]! -= 3;
      if (dfs(idx)) return true;
      c[idx]! += 3;
    }
    if (idx + 2 < 9 && c[idx]! >= 1 && c[idx + 1]! >= 1 && c[idx + 2]! >= 1) {
      c[idx]!--;
      c[idx + 1]!--;
      c[idx + 2]!--;
      if (dfs(idx)) return true;
      c[idx]!++;
      c[idx + 1]!++;
      c[idx + 2]!++;
    }
    return false;
  }
  return dfs(0);
}
