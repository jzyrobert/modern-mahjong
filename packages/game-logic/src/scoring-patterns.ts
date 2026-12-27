import type { Meld } from './hand.js';
import type { RuleConfig } from './state.js';
import { DRAGONS, HONORS, RANKS, SUITS, faceKey, isTerminalOrHonor, sameFace } from './tiles.js';
import type { Honor, Tile, Wind } from './tiles.js';

/** Return the first `n` same-face tiles matching `pred`, or [] if not enough exist. */
export function findN(tiles: readonly Tile[], pred: (t: Tile) => boolean, n: number): Tile[] {
  let target: Tile | undefined;
  const collected: Tile[] = [];
  for (const t of tiles) {
    if (!pred(t)) continue;
    if (!target) {
      target = t;
      collected.push(t);
    } else if (sameFace(t, target)) {
      collected.push(t);
      if (collected.length === n) return collected;
    }
  }
  return [];
}

export function countFaces(tiles: readonly Tile[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const t of tiles) {
    const key = faceKey(t);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * 九蓮寶燈 detection: a single-suit, fully-concealed hand with rank
 * counts that include 3+ copies of rank 1, 3+ copies of rank 9, and
 * at least one of every rank 2-8.
 */
export function isNineGatesShape(
  concealed: readonly Tile[],
  exposedLen: number,
  suits: ReadonlySet<string>,
  hasHonors: boolean,
): boolean {
  if (exposedLen !== 0) return false;
  if (hasHonors) return false;
  if (suits.size !== 1) return false;
  if (concealed.length !== 14) return false;
  const counts = new Array(9).fill(0);
  for (const t of concealed) {
    if (t.kind !== 'suit') return false;
    counts[t.rank - 1]!++;
  }
  if (counts[0]! < 3 || counts[8]! < 3) return false;
  for (let i = 1; i <= 7; i++) if (counts[i]! < 1) return false;
  return true;
}

/**
 * 十三幺 detection: 13 distinct terminal-or-honor faces with one
 * appearing twice (the pair) and the others once each.
 */
export function detectThirteenOrphans(concealed: readonly Tile[]): boolean {
  if (concealed.length !== 14) return false;
  if (!concealed.every(isTerminalOrHonor)) return false;
  const counts = countFaces(concealed);
  if (counts.size !== 13) return false;
  let pairs = 0;
  for (const c of counts.values()) {
    if (c === 2) pairs++;
    else if (c !== 1) return false;
  }
  return pairs === 1;
}

/**
 * 七對子 detection: exactly seven distinct face-pairs in the concealed hand.
 */
export function detectSevenPairs(concealed: readonly Tile[]): boolean {
  if (concealed.length !== 14) return false;
  const counts = countFaces(concealed);
  if (counts.size !== 7) return false;
  for (const c of counts.values()) if (c !== 2) return false;
  return true;
}

/** One tile per rank of the suit a 一條龍 hand runs through; no hand has room for two. */
export function pureStraightTiles(tiles: readonly Tile[]): Tile[] {
  const byRank = SUITS.map((suit) =>
    RANKS.flatMap(
      (rank) => tiles.find((t) => t.kind === 'suit' && t.suit === suit && t.rank === rank) ?? [],
    ),
  );
  return byRank.find((run) => run.length === RANKS.length) ?? [];
}

/** Faan of the patterns that depend on how the tiles are split into sets and a pair. */
export const SHAPE_FAAN = {
  全帶么: 2,
  對對和: 3,
  四暗刻: 8,
  三暗刻: 2,
  一條龍: 2,
  平和: 1,
} as const;

export type ShapePattern = keyof typeof SHAPE_FAAN;

/** How a hand was won, as far as it decides which reading is worth the most. */
export interface WinContext {
  winningTile: Tile;
  selfDraw: boolean;
  seatWind: Wind;
  prevailingWind: Wind;
}

interface TileSet {
  type: 'run' | 'triplet';
  /** `faceKey` of the set's lowest tile. */
  face: number;
}

/** One way to split the concealed tiles of a standard hand into sets and a pair. */
interface Split {
  sets: TileSet[];
  /** `faceKey` of the pair. */
  pair: number;
}

interface HandReading extends Split {
  patterns: ShapePattern[];
}

/**
 * The split of a standard winning hand that is worth the most faan, or `null` when the
 * concealed tiles do not form sets and a pair. `111222333` is three triplets or three
 * `123` runs; a hand is paid for one of them, never for both.
 */
export function bestReading(
  concealed: readonly Tile[],
  melds: readonly Meld[],
  win: WinContext,
  rules: Pick<RuleConfig, 'extendedYaku'>,
): HandReading | null {
  const meldSets = melds.map(
    (m): TileSet => ({
      type: m.kind === 'chi' ? 'run' : 'triplet',
      face: Math.min(...m.tiles.map(faceKey)),
    }),
  );
  const concealedGangs = melds.filter((m) => m.kind === 'gang-concealed').length;

  let best: HandReading | null = null;
  let bestFaan = -1;
  for (const split of splitsOf(concealed)) {
    const patterns = shapePatterns(split, meldSets, concealedGangs, win, rules);
    const faan = patterns.reduce((sum, name) => sum + SHAPE_FAAN[name], 0);
    if (faan > bestFaan) {
      best = { ...split, patterns };
      bestFaan = faan;
    }
  }
  return best;
}

/** Every split of `tiles`, triplets first. */
function splitsOf(tiles: readonly Tile[]): Split[] {
  const counts = new Uint8Array(34);
  for (const t of tiles) counts[faceKey(t)]!++;
  const found: Split[] = [];
  const sets: TileSet[] = [];
  let pair = -1;

  const walk = (from: number): void => {
    let face = from;
    while (face < 34 && counts[face] === 0) face++;
    if (face === 34) {
      if (pair >= 0) found.push({ sets: [...sets], pair });
      return;
    }
    // Every lower tile is placed, so copies outside a triplet or the pair each start a run.
    for (const block of [3, 2, 0]) {
      const runs = counts[face]! - block;
      if (runs < 0 || (block === 2 && pair >= 0)) continue;
      if (runs > 0) {
        if (face >= 27 || face % 9 > 6) continue;
        if (counts[face + 1]! < runs || counts[face + 2]! < runs) continue;
        counts[face + 1]! -= runs;
        counts[face + 2]! -= runs;
      }
      const placed = sets.length;
      if (block === 3) sets.push({ type: 'triplet', face });
      if (block === 2) pair = face;
      for (let i = 0; i < runs; i++) sets.push({ type: 'run', face });

      walk(face + 1);

      sets.length = placed;
      if (block === 2) pair = -1;
      if (runs > 0) {
        counts[face + 1]! += runs;
        counts[face + 2]! += runs;
      }
    }
  };
  walk(0);
  return found;
}

function shapePatterns(
  { sets: concealedSets, pair }: Split,
  meldSets: readonly TileSet[],
  concealedGangs: number,
  win: WinContext,
  rules: Pick<RuleConfig, 'extendedYaku'>,
): ShapePattern[] {
  const sets = [...concealedSets, ...meldSets];
  const runs = sets.filter((s) => s.type === 'run');
  const patterns: ShapePattern[] = [];

  const outside = (face: number) => face >= 27 || face % 9 === 0 || face % 9 === 8;
  if (
    outside(pair) &&
    sets.every((s) => outside(s.face) || (s.type === 'run' && outside(s.face + 2)))
  ) {
    patterns.push('全帶么');
  }

  // A discard that fits neither the pair nor a run completed a triplet, which is then exposed.
  const winFace = faceKey(win.winningTile);
  const claimedTriplet =
    !win.selfDraw &&
    winFace !== pair &&
    !concealedSets.some((s) => s.type === 'run' && s.face <= winFace && winFace <= s.face + 2);
  const concealedTriplets =
    concealedSets.filter((s) => s.type === 'triplet').length +
    concealedGangs -
    (claimedTriplet ? 1 : 0);
  if (concealedTriplets === 4) patterns.push('四暗刻');
  else if (runs.length === 0) patterns.push('對對和');

  if (rules.extendedYaku) {
    if (concealedTriplets === 3) patterns.push('三暗刻');
    const hasRun = (face: number) => runs.some((s) => s.face === face);
    if ([0, 9, 18].some((suit) => hasRun(suit) && hasRun(suit + 3) && hasRun(suit + 6))) {
      patterns.push('一條龍');
    }
  }

  const valueHonors: Honor[] = [...DRAGONS, win.seatWind, win.prevailingWind];
  const pairHonor = HONORS[pair - 27];
  if (runs.length === sets.length && !(pairHonor && valueHonors.includes(pairHonor))) {
    patterns.push('平和');
  }

  return patterns;
}
