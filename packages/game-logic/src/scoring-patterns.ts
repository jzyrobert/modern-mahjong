import type { Meld } from './hand.js';
import { shanten } from './shanten.js';
import { SUITS, faceKey, isDragon, isTerminalOrHonor, sameFace } from './tiles.js';
import type { Suit, Tile, Wind } from './tiles.js';

type HonorFace = Extract<Tile, { kind: 'honor' }>['honor'];

type PairFace =
  | { kind: 'honor'; honor: HonorFace }
  | { kind: 'suit'; suit: 'man' | 'pin' | 'sou'; rank: number };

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
 * Exact concealed all-triplets check: every face in `concealed` must form
 * either a triplet (count 3) or the single pair (count 2). Unlike a naive
 * consecutive-rank scan, this correctly recognizes adjacent triplets such
 * as `111m 222m 333m 555p 99s`.
 */
export function isAllTripletsConcealed(concealed: readonly Tile[]): boolean {
  const counts = countFaces(concealed);
  let pairs = 0;
  for (const c of counts.values()) {
    if (c === 2) pairs++;
    else if (c !== 3) return false;
  }
  return pairs === 1;
}

/**
 * 平和 (all sequences) requires the concealed tiles to decompose as
 * (some number of chi runs) + (exactly one pair), with no triplets
 * or gangs concealed.
 */
export function hasOnlyRunsConcealed(concealed: readonly Tile[]): boolean {
  const honorCounts = new Map<HonorFace, number>();
  const suitCounts: Record<'man' | 'pin' | 'sou', number[]> = {
    man: new Array(9).fill(0),
    pin: new Array(9).fill(0),
    sou: new Array(9).fill(0),
  };
  for (const t of concealed) {
    if (t.kind === 'honor') {
      honorCounts.set(t.honor, (honorCounts.get(t.honor) ?? 0) + 1);
    } else {
      suitCounts[t.suit][t.rank - 1]!++;
    }
  }
  for (const [honor, count] of honorCounts) {
    if (count !== 2) continue;
    if (decomposesIntoRunsAndOnePair(suitCounts, honorCounts, { kind: 'honor', honor })) {
      return true;
    }
  }
  for (const suit of ['man', 'pin', 'sou'] as const) {
    for (let i = 0; i < 9; i++) {
      if (suitCounts[suit][i]! < 2) continue;
      if (
        decomposesIntoRunsAndOnePair(suitCounts, honorCounts, { kind: 'suit', suit, rank: i + 1 })
      ) {
        return true;
      }
    }
  }
  return false;
}

function decomposesIntoRunsAndOnePair(
  suitCounts: Record<'man' | 'pin' | 'sou', number[]>,
  honorCounts: Map<HonorFace, number>,
  pair: PairFace,
): boolean {
  for (const [honor, c] of honorCounts) {
    const isPair = pair.kind === 'honor' && pair.honor === honor;
    if (c !== (isPair ? 2 : 0)) return false;
  }
  for (const suit of ['man', 'pin', 'sou'] as const) {
    const c = [...suitCounts[suit]];
    if (pair.kind === 'suit' && pair.suit === suit) c[pair.rank - 1]! -= 2;
    for (let i = 0; i < 7; i++) {
      const runs = c[i]!;
      if (runs === 0) continue;
      c[i + 1]! -= runs;
      c[i + 2]! -= runs;
      c[i]! = 0;
      if (c[i + 1]! < 0 || c[i + 2]! < 0) return false;
    }
    if (c[7]! !== 0 || c[8]! !== 0) return false;
  }
  return true;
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
 * Exact O(1) detector for 全帶么 (Mixed Outside Hand): every exposed meld
 * must contain a terminal or honor, and concealed tiles must decompose into
 * terminal/honor triplets + `1-2-3` / `7-8-9` runs + one terminal/honor pair.
 */
export function isMixedOutsideHand(concealed: readonly Tile[], exposed: readonly Meld[]): boolean {
  for (const m of exposed) {
    if (!m.tiles.some(isTerminalOrHonor)) return false;
  }
  const suitCounts: Record<'man' | 'pin' | 'sou', number[]> = {
    man: new Array(9).fill(0),
    pin: new Array(9).fill(0),
    sou: new Array(9).fill(0),
  };
  const honorCounts = new Map<HonorFace, number>();
  for (const t of concealed) {
    if (t.kind === 'honor') {
      honorCounts.set(t.honor, (honorCounts.get(t.honor) ?? 0) + 1);
    } else {
      if (t.rank >= 4 && t.rank <= 6) return false;
      suitCounts[t.suit][t.rank - 1]!++;
    }
  }
  let pairs = 0;
  for (const c of honorCounts.values()) {
    if (c === 2) pairs++;
    else if (c !== 3) return false;
  }
  for (const suit of ['man', 'pin', 'sou'] as const) {
    const c = suitCounts[suit];
    if (c[1] !== c[2]) return false;
    const lowRem = c[0]! - c[1]!;
    if (lowRem < 0) return false;
    if (lowRem === 2) pairs++;
    else if (lowRem !== 0 && lowRem !== 3) return false;
    if (c[6] !== c[7]) return false;
    const highRem = c[8]! - c[7]!;
    if (highRem < 0) return false;
    if (highRem === 2) pairs++;
    else if (highRem !== 0 && highRem !== 3) return false;
  }
  return pairs === 1;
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

export function pairIsYakuhai(
  concealed: readonly Tile[],
  prevailing: Wind,
  seatWind: Wind,
): boolean {
  const seen = new Map<string, Tile>();
  for (const t of concealed) {
    const key = t.kind === 'suit' ? `s:${t.suit}:${t.rank}` : `h:${t.honor}`;
    if (seen.has(key)) {
      const pair = seen.get(key)!;
      if (isDragon(pair)) return true;
      if (pair.kind === 'honor' && (pair.honor === prevailing || pair.honor === seatWind)) {
        return true;
      }
    }
    seen.set(key, t);
  }
  return false;
}

/**
 * Exact count of maximum concealed triplets (including `gang-concealed` melds)
 * achievable across all valid standard decompositions of `concealed`.
 */
export function maxConcealedTriplets(
  concealed: readonly Tile[],
  exposed: readonly Meld[],
  winningTile: Tile,
  selfDraw: boolean,
): number {
  const concealedGangs = exposed.filter((m) => m.kind === 'gang-concealed').length;
  const neededGroups = 4 - exposed.length;
  const suitCounts: Record<Suit, number[]> = {
    man: new Array(9).fill(0),
    pin: new Array(9).fill(0),
    sou: new Array(9).fill(0),
  };
  const honorCounts = new Map<HonorFace, number>();
  for (const t of concealed) {
    if (t.kind === 'honor') {
      honorCounts.set(t.honor, (honorCounts.get(t.honor) ?? 0) + 1);
    } else {
      suitCounts[t.suit][t.rank - 1]!++;
    }
  }

  let best = -1;

  function evaluateWithPair(pair: PairFace): void {
    let honorTrips = 0;
    let ronHonorTriplet = false;
    for (const [h, raw] of honorCounts) {
      const rem = pair.kind === 'honor' && pair.honor === h ? raw - 2 : raw;
      if (rem !== 0 && rem !== 3) return;
      if (rem === 3) {
        honorTrips++;
        if (!selfDraw && winningTile.kind === 'honor' && winningTile.honor === h) {
          ronHonorTriplet = true;
        }
      }
    }

    const suitResults: { trips: number; ronInRun: boolean }[][] = [];
    for (const suit of SUITS) {
      const c = [...suitCounts[suit]];
      if (pair.kind === 'suit' && pair.suit === suit) c[pair.rank - 1]! -= 2;
      const winRank =
        !selfDraw && winningTile.kind === 'suit' && winningTile.suit === suit
          ? winningTile.rank - 1
          : -1;
      const res = decomposeSuitExact(c, winRank);
      if (res.length === 0) return;
      suitResults.push(res);
    }

    for (const r0 of suitResults[0]!) {
      for (const r1 of suitResults[1]!) {
        for (const r2 of suitResults[2]!) {
          const totalConcealedTrips = honorTrips + r0.trips + r1.trips + r2.trips;
          const totalConcealedGroups = (concealed.length - 2) / 3;
          if (totalConcealedGroups !== neededGroups) continue;

          let penalty = 0;
          if (!selfDraw) {
            const winInPair =
              (pair.kind === 'honor' &&
                winningTile.kind === 'honor' &&
                pair.honor === winningTile.honor) ||
              (pair.kind === 'suit' &&
                winningTile.kind === 'suit' &&
                pair.suit === winningTile.suit &&
                pair.rank === winningTile.rank);
            const winInRun = r0.ronInRun || r1.ronInRun || r2.ronInRun;
            if (!winInPair && !winInRun) {
              if (ronHonorTriplet || winningTile.kind === 'suit') {
                penalty = 1;
              }
            }
          }
          const score = concealedGangs + totalConcealedTrips - penalty;
          if (score > best) best = score;
        }
      }
    }
  }

  for (const [honor, count] of honorCounts) {
    if (count >= 2) evaluateWithPair({ kind: 'honor', honor });
  }
  for (const suit of SUITS) {
    for (let i = 0; i < 9; i++) {
      if (suitCounts[suit][i]! >= 2) {
        evaluateWithPair({ kind: 'suit', suit, rank: i + 1 });
      }
    }
  }
  return Math.max(0, best);
}

function decomposeSuitExact(
  counts: number[],
  winRankIdx: number,
): { trips: number; ronInRun: boolean }[] {
  const c = counts.slice();
  const out = new Map<string, { trips: number; ronInRun: boolean }>();

  function dfs(startIdx: number, trips: number, ronInRun: boolean): void {
    let idx = startIdx;
    while (idx < 9 && c[idx] === 0) idx++;
    if (idx === 9) {
      const k = `${trips}:${ronInRun ? 1 : 0}`;
      if (!out.has(k)) out.set(k, { trips, ronInRun });
      return;
    }
    if (c[idx]! >= 3) {
      c[idx]! -= 3;
      dfs(idx, trips + 1, ronInRun);
      c[idx]! += 3;
    }
    if (idx + 2 < 9 && c[idx]! >= 1 && c[idx + 1]! >= 1 && c[idx + 2]! >= 1) {
      c[idx]!--;
      c[idx + 1]!--;
      c[idx + 2]!--;
      const coversWin = winRankIdx >= idx && winRankIdx <= idx + 2;
      dfs(idx, trips, ronInRun || coversWin);
      c[idx]!++;
      c[idx + 1]!++;
      c[idx + 2]!++;
    }
  }

  dfs(0, 0, false);
  return [...out.values()];
}

/**
 * Exact detector for 一條龍 (Pure Straight): 1-2-3, 4-5-6, 7-8-9 of a single
 * suit across exposed chi melds and concealed tiles, with the remaining
 * concealed tiles still forming a valid standard hand.
 */
export function findPureStraightTiles(
  concealed: readonly Tile[],
  exposed: readonly Meld[],
): Tile[] | null {
  const segments: readonly [number, number, number][] = [
    [1, 2, 3],
    [4, 5, 6],
    [7, 8, 9],
  ];
  for (const suit of SUITS) {
    const usedExposedIdx = new Set<number>();
    const straightTiles: Tile[] = [];
    const remainingConcealed = [...concealed];
    let concealedRunsUsed = 0;
    let ok = true;

    for (const seg of segments) {
      const meldIdx = exposed.findIndex((m, idx) => {
        if (usedExposedIdx.has(idx) || m.kind !== 'chi' || m.tiles.length !== 3) return false;
        const ranks = m.tiles
          .map((t) => (t.kind === 'suit' && t.suit === suit ? t.rank : -1))
          .sort((a, b) => a - b);
        return ranks[0] === seg[0] && ranks[1] === seg[1] && ranks[2] === seg[2];
      });
      if (meldIdx >= 0) {
        usedExposedIdx.add(meldIdx);
        straightTiles.push(...exposed[meldIdx]!.tiles);
        continue;
      }

      const pulled: Tile[] = [];
      for (const r of seg) {
        const i = remainingConcealed.findIndex(
          (t) => t.kind === 'suit' && t.suit === suit && t.rank === r,
        );
        if (i < 0) {
          ok = false;
          break;
        }
        pulled.push(remainingConcealed.splice(i, 1)[0]!);
      }
      if (!ok) break;
      straightTiles.push(...pulled);
      concealedRunsUsed++;
    }

    if (!ok) continue;
    const remShanten = shanten({
      hand: remainingConcealed,
      exposedMelds: exposed.length + concealedRunsUsed,
      allowSpecial: false,
    });
    if (remShanten === -1) return straightTiles;
  }
  return null;
}
