import type { Meld } from './hand.js';
import {
  type WinContext,
  bestReading,
  detectSevenPairs,
  detectThirteenOrphans,
} from './scoring-patterns.js';
import { shanten } from './shanten.js';
import { DEFAULT_RULES, type RuleConfig } from './state.js';
import { type Tile, faceKey, sortHand } from './tiles.js';

export type { WinContext };

export interface DecomposedGroup {
  type: 'run' | 'triplet' | 'gang';
  tiles: Tile[];
  open: boolean;
  /** True when this group came from a concealed gang (`gang-concealed`). */
  concealedGang?: boolean;
}

export interface StandardWinningDecomposition {
  kind: 'standard';
  groups: DecomposedGroup[];
  pair: [Tile, Tile];
}

export interface SevenPairsDecomposition {
  kind: 'seven-pairs';
  pairs: [Tile, Tile][];
}

export interface ThirteenOrphansDecomposition {
  kind: 'thirteen-orphans';
  singles: Tile[];
  pair: [Tile, Tile];
}

export type WinningHandDecomposition =
  | StandardWinningDecomposition
  | SevenPairsDecomposition
  | ThirteenOrphansDecomposition;

export type TaatsuKind = 'ryanmen' | 'kanchan' | 'penchan';

export interface TaatsuBlock {
  kind: TaatsuKind;
  tiles: [Tile, Tile];
}

export interface HandStructureGroup {
  type: 'run' | 'triplet';
  tiles: [Tile, Tile, Tile];
}

export interface HandStructureBreakdown {
  /** Standard shanten of the hand (`-1` = winning, `0` = tenpai, `1+` = tiles from tenpai). */
  shanten: number;
  /** Completed concealed groups (runs and triplets) in the optimal shanten partition. */
  groups: HandStructureGroup[];
  /** Distinct pairs in the optimal shanten partition. */
  pairs: [Tile, Tile][];
  /** Proto-melds (`ryanmen`, `kanchan`, `penchan`) in the optimal partition. */
  taatsu: TaatsuBlock[];
  /** Remaining unconnected floating tiles. */
  isolated: Tile[];
}

interface RawGroupSpec {
  type: 'run' | 'triplet';
  faces: [number, number, number];
}

/**
 * Decompose a winning Hong Kong Mahjong hand (`concealed` + `melds`) into its
 * optimal visual group structure (`standard`, `seven-pairs`, or
 * `thirteen-orphans`), preserving exact input `Tile` instances (100% tile
 * conservation). Returns `null` when the hand is not a winning shape.
 *
 * A hand that splits several ways (e.g. `111222333m` as 3 triplets or 3 runs) is shown
 * the way `scoreHand` scores it. That can depend on `win`, which defaults to a self-draw
 * by the dealer in the East round.
 */
export function decomposeWinningHand(
  concealed: readonly Tile[],
  melds: readonly Meld[] = [],
  rulesOverride?: Partial<RuleConfig>,
  win: WinContext = {
    winningTile: concealed[concealed.length - 1]!,
    selfDraw: true,
    seatWind: 'E',
    prevailingWind: 'E',
  },
): WinningHandDecomposition | null {
  const rules: RuleConfig = { ...DEFAULT_RULES, ...rulesOverride };
  if (concealed.length + melds.length * 3 !== 14 || concealed.length < 2) {
    return null;
  }

  const buckets = buildTileBuckets(concealed);

  // 1. 十三幺 (Thirteen Orphans, 13 faan).
  if (melds.length === 0 && rules.allowThirteenOrphans && detectThirteenOrphans(concealed)) {
    const singles: Tile[] = [];
    let pair: [Tile, Tile] | null = null;
    for (let k = 0; k < 34; k++) {
      const b = buckets[k]!;
      if (b.length === 2) {
        pair = [b[0]!, b[1]!];
      } else if (b.length === 1) {
        singles.push(b[0]!);
      }
    }
    if (pair && singles.length === 12) {
      return { kind: 'thirteen-orphans', singles, pair };
    }
  }

  // 2. 七對子 (Seven Pairs, 4 faan — strictly dominates any standard decomposition
  //    of 7 distinct pairs, matching `scoring-core.ts`).
  if (melds.length === 0 && rules.allowSevenPairs && detectSevenPairs(concealed)) {
    const pairs: [Tile, Tile][] = [];
    for (let k = 0; k < 34; k++) {
      const b = buckets[k]!;
      if (b.length === 2) {
        pairs.push([b[0]!, b[1]!]);
      }
    }
    if (pairs.length === 7) {
      return { kind: 'seven-pairs', pairs };
    }
  }

  // 3. Standard: four sets and a pair.
  const reading = bestReading(concealed, melds, win, rules);
  if (!reading) return null;

  const take = (face: number): Tile => buckets[face]!.shift()!;
  const concealedGroups = reading.sets.map(
    ({ type, face }): DecomposedGroup => ({
      type,
      tiles: (type === 'run' ? [face, face + 1, face + 2] : [face, face, face]).map(take),
      open: false,
    }),
  );
  return {
    kind: 'standard',
    groups: [...concealedGroups, ...melds.map(meldToDecomposedGroup)],
    pair: [take(reading.pair), take(reading.pair)],
  };
}

/**
 * Partition a concealed hand into its optimal standard-shanten structure:
 * completed `groups` (runs & triplets), `pairs`, proto-melds (`taatsu`:
 * `ryanmen`, `kanchan`, `penchan`), and remaining `isolated` floating tiles.
 * Preserves every exact input `Tile` instance exactly once.
 */
export function describeHandStructure(
  concealed: readonly Tile[],
  exposedMelds = 0,
): HandStructureBreakdown {
  const targetShanten = shanten({
    hand: concealed,
    exposedMelds,
    allowSpecial: false,
  });

  if (concealed.length === 0) {
    return {
      shanten: targetShanten,
      groups: [],
      pairs: [],
      taatsu: [],
      isolated: [],
    };
  }

  const buckets = buildTileBuckets(concealed);
  const counts = new Uint8Array(34);
  for (let k = 0; k < 34; k++) counts[k] = buckets[k]!.length;

  // Honors have a single deterministic optimal partition: greedily take triplets, then pairs.
  const honorPart: SuitPartition = {
    groups: [],
    pairs: [],
    taatsu: [],
    isolated: [],
    ryanmenCount: 0,
  };
  for (let k = 27; k < 34; k++) {
    let c = counts[k]!;
    if (c >= 3) {
      honorPart.groups.push({ type: 'triplet', faces: [k, k, k] });
      c -= 3;
    }
    if (c >= 2) {
      honorPart.pairs.push(k);
      c -= 2;
    }
    while (c > 0) {
      honorPart.isolated.push(k);
      c--;
    }
  }

  const suit0 = enumerateSuitPartitions(counts, 0);
  const suit1 = enumerateSuitPartitions(counts, 9);
  const suit2 = enumerateSuitPartitions(counts, 18);

  let bestCombo: [SuitPartition, SuitPartition, SuitPartition] = [suit0[0]!, suit1[0]!, suit2[0]!];
  let bestShanten = Number.POSITIVE_INFINITY;
  let bestTieScore = Number.NEGATIVE_INFINITY;

  const hGroups = honorPart.groups.length;
  const hPairs = honorPart.pairs.length;
  const hIso = honorPart.isolated.length;

  for (const p0 of suit0) {
    for (const p1 of suit1) {
      for (const p2 of suit2) {
        const totalGroups =
          exposedMelds + hGroups + p0.groups.length + p1.groups.length + p2.groups.length;
        const totalPairs = hPairs + p0.pairs.length + p1.pairs.length + p2.pairs.length;
        const totalTaatsu = p0.taatsu.length + p1.taatsu.length + p2.taatsu.length;
        const hasEye = totalPairs > 0 ? 1 : 0;
        const extraPairs = Math.max(0, totalPairs - 1);
        const usableBlocks = Math.min(4 - totalGroups, totalTaatsu + extraPairs);
        const sh = 8 - 2 * totalGroups - usableBlocks - hasEye;

        const ryanmen = p0.ryanmenCount + p1.ryanmenCount + p2.ryanmenCount;
        const isolated = hIso + p0.isolated.length + p1.isolated.length + p2.isolated.length;
        const tieScore =
          totalGroups * 100 + ryanmen * 12 + (totalPairs + totalTaatsu) * 3 - isolated * 2;

        if (sh < bestShanten || (sh === bestShanten && tieScore > bestTieScore)) {
          bestShanten = sh;
          bestTieScore = tieScore;
          bestCombo = [p0, p1, p2];
        }
      }
    }
  }

  // Materialize exact Tile instances across all 4 parts (100% tile conservation).
  const pools: Tile[][] = buckets.map((b) => [...b]);
  const take = (face: number): Tile => pools[face]!.shift()!;
  const parts = [bestCombo[0], bestCombo[1], bestCombo[2], honorPart];

  const groups: HandStructureGroup[] = [];
  const pairs: [Tile, Tile][] = [];
  const taatsu: TaatsuBlock[] = [];
  const isolated: Tile[] = [];

  for (const part of parts) {
    for (const g of part.groups) {
      groups.push({
        type: g.type,
        tiles: [take(g.faces[0]), take(g.faces[1]), take(g.faces[2])],
      });
    }
    for (const pf of part.pairs) {
      pairs.push([take(pf), take(pf)]);
    }
    for (const tb of part.taatsu) {
      taatsu.push({
        kind: tb.kind,
        tiles: [take(tb.faces[0]), take(tb.faces[1])],
      });
    }
    for (const iso of part.isolated) {
      isolated.push(take(iso));
    }
  }

  return {
    shanten: targetShanten,
    groups,
    pairs,
    taatsu,
    isolated,
  };
}

function buildTileBuckets(tiles: readonly Tile[]): Tile[][] {
  const buckets: Tile[][] = Array.from({ length: 34 }, () => []);
  for (const t of sortHand(tiles)) {
    buckets[faceKey(t)]!.push(t);
  }
  return buckets;
}

function meldToDecomposedGroup(meld: Meld): DecomposedGroup {
  const sorted = sortHand(meld.tiles);
  if (meld.kind === 'chi') {
    return { type: 'run', tiles: sorted, open: true };
  }
  if (meld.kind === 'peng') {
    return { type: 'triplet', tiles: sorted, open: true };
  }
  if (meld.kind === 'gang-concealed') {
    return { type: 'gang', tiles: sorted, open: false, concealedGang: true };
  }
  return { type: 'gang', tiles: sorted, open: true };
}

interface RawTaatsuSpec {
  kind: TaatsuKind;
  faces: [number, number];
}

interface SuitPartition {
  groups: RawGroupSpec[];
  pairs: number[];
  taatsu: RawTaatsuSpec[];
  isolated: number[];
  ryanmenCount: number;
}

/**
 * Enumerate Pareto-optimal `(groups, pairs, taatsu)` partitions for one 9-rank
 * suit. Keeps only the best partition for each `(groups, pairs, taatsu)` count
 * triple so combining all 3 suits stays sub-millisecond.
 */
function enumerateSuitPartitions(counts: Uint8Array, base: number): SuitPartition[] {
  const c = new Int8Array(9);
  for (let i = 0; i < 9; i++) c[i] = counts[base + i]!;

  const bestByKey = new Map<string, { part: SuitPartition; quality: number }>();
  const groups: RawGroupSpec[] = [];
  const pairs: number[] = [];
  const taatsu: RawTaatsuSpec[] = [];
  const isolated: number[] = [];

  function record() {
    const key = `${groups.length}:${pairs.length}:${taatsu.length}`;
    let ryanmenCount = 0;
    for (const tb of taatsu) if (tb.kind === 'ryanmen') ryanmenCount++;
    const quality = ryanmenCount * 10 - isolated.length;
    const prev = bestByKey.get(key);
    if (!prev || quality > prev.quality) {
      bestByKey.set(key, {
        part: {
          groups: [...groups],
          pairs: [...pairs],
          taatsu: [...taatsu],
          isolated: [...isolated],
          ryanmenCount,
        },
        quality,
      });
    }
  }

  function dfs(start: number) {
    let idx = start;
    while (idx < 9 && c[idx] === 0) idx++;
    if (idx === 9) {
      record();
      return;
    }

    const f = base + idx;

    // 1. Triplet.
    if (c[idx]! >= 3) {
      c[idx]! -= 3;
      groups.push({ type: 'triplet', faces: [f, f, f] });
      dfs(idx);
      groups.pop();
      c[idx]! += 3;
    }

    // 2. Run.
    if (idx <= 6 && c[idx]! >= 1 && c[idx + 1]! >= 1 && c[idx + 2]! >= 1) {
      c[idx]!--;
      c[idx + 1]!--;
      c[idx + 2]!--;
      groups.push({ type: 'run', faces: [f, f + 1, f + 2] });
      dfs(idx);
      groups.pop();
      c[idx]!++;
      c[idx + 1]!++;
      c[idx + 2]!++;
    }

    // 3. Pair.
    if (c[idx]! >= 2) {
      c[idx]! -= 2;
      pairs.push(f);
      dfs(idx);
      pairs.pop();
      c[idx]! += 2;
    }

    // 4. Adjacent taatsu (ryanmen or penchan).
    if (idx <= 7 && c[idx]! >= 1 && c[idx + 1]! >= 1) {
      c[idx]!--;
      c[idx + 1]!--;
      const kind: TaatsuKind = idx === 0 || idx === 7 ? 'penchan' : 'ryanmen';
      taatsu.push({ kind, faces: [f, f + 1] });
      dfs(idx);
      taatsu.pop();
      c[idx]!++;
      c[idx + 1]!++;
    }

    // 5. Gapped taatsu (kanchan).
    if (idx <= 6 && c[idx]! >= 1 && c[idx + 2]! >= 1) {
      c[idx]!--;
      c[idx + 2]!--;
      taatsu.push({ kind: 'kanchan', faces: [f, f + 2] });
      dfs(idx);
      taatsu.pop();
      c[idx]!++;
      c[idx + 2]!++;
    }

    // 6. Leave 1 copy isolated.
    c[idx]!--;
    isolated.push(f);
    dfs(idx);
    isolated.pop();
    c[idx]!++;
  }

  dfs(0);
  return [...bestByKey.values()].map((v) => v.part);
}
