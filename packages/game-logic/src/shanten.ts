import type { RuleConfig } from './state.js';
import type { Honor, Tile } from './tiles.js';

/**
 * Shanten = minimum number of tile swaps needed to reach a winning shape.
 *  -1 → already winning (the hand is complete with 14 effective tiles).
 *   0 → "tenpai" (one tile away from winning).
 *
 * Three winning shapes are considered:
 *   - Standard: 4 groups + 1 pair.
 *   - Seven pairs (七對): 7 distinct pairs.
 *   - Thirteen orphans (十三幺): one of each terminal/honor + a pair on any one of them.
 */

type Counts = number[]; // length 9 (suit) or 7 (honors)

interface BlockResult {
  /** Complete groups (triplet or run). */
  g: number;
  /** Non-pair partials (ryanmen, penchan, kanchan, or unused pair). */
  p: number;
  /** Whether the decomposition has selected a pair as THE pair. */
  pair: boolean;
}

const HONOR_INDEX: Record<Honor, number> = {
  E: 0,
  S: 1,
  W: 2,
  N: 3,
  Z: 4,
  F: 5,
  B: 6,
};

function bucket(tiles: readonly Tile[]): { suits: Counts[]; honors: Counts } {
  const suits: Counts[] = [new Array(9).fill(0), new Array(9).fill(0), new Array(9).fill(0)];
  const honors: Counts = new Array(7).fill(0);
  for (const t of tiles) {
    if (t.kind === 'suit') {
      const sIdx = t.suit === 'man' ? 0 : t.suit === 'pin' ? 1 : 2;
      suits[sIdx]![t.rank - 1]!++;
    } else {
      honors[HONOR_INDEX[t.honor]]!++;
    }
  }
  return { suits, honors };
}

function dedupe(arr: BlockResult[]): BlockResult[] {
  const seen = new Map<string, BlockResult>();
  for (const r of arr) {
    const k = `${r.g}:${r.p}:${r.pair ? 1 : 0}`;
    if (!seen.has(k)) seen.set(k, r);
  }
  return [...seen.values()];
}

const SUIT_MELDS_CACHE_MAX = 50_000;
const suitMeldsCache = new Map<number, readonly BlockResult[]>();

/** Encode a 9-rank suit count vector (each entry 0..4) into a base-5 integer,
 *  or return -1 if any count exceeds 4 (synthetic inputs). */
function encodeSuitCounts(counts: Counts): number {
  let key = 0;
  for (let i = 0; i < 9; i++) {
    const v = counts[i]!;
    if (v > 4) return -1;
    key = key * 5 + v;
  }
  return key;
}

/** Enumerate all shanten-relevant decompositions of one suit block.
 *  Uses in-place backtracking with `g + p <= 4` partial pruning and
 *  per-call state memoization, plus a bounded module-level cache keyed
 *  by the 9-rank base-5 count vector. */
function suitMelds(counts: Counts): readonly BlockResult[] {
  const cacheKey = encodeSuitCounts(counts);
  if (cacheKey >= 0) {
    const cached = suitMeldsCache.get(cacheKey);
    if (cached) return cached;
  }

  const c = counts.slice();
  const fastKeyAllowed = cacheKey >= 0;
  const seenInt = new Set<number>();
  const seenStr = new Set<string>();
  const seenOut = new Map<number, BlockResult>();

  function dfs(startIdx: number, g: number, p: number, pair: boolean): void {
    let idx = startIdx;
    while (idx < 9 && c[idx] === 0) idx++;
    const maxP = Math.max(0, 4 - g);
    const cappedP = p > maxP ? maxP : p;
    if (idx === 9) {
      const outKey = (g << 4) | (cappedP << 1) | (pair ? 1 : 0);
      if (!seenOut.has(outKey)) seenOut.set(outKey, { g, p: cappedP, pair });
      return;
    }

    if (fastKeyAllowed && g <= 4) {
      let rem = 0;
      for (let i = idx; i < 9; i++) rem = rem * 5 + c[i]!;
      const stateKey = (((rem * 10 + idx) * 5 + g) * 5 + cappedP) * 2 + (pair ? 1 : 0);
      if (seenInt.has(stateKey)) return;
      seenInt.add(stateKey);
    } else {
      const stateKey = `${idx}:${c.slice(idx).join(',')}:${g}:${cappedP}:${pair ? 1 : 0}`;
      if (seenStr.has(stateKey)) return;
      seenStr.add(stateKey);
    }

    // Branch: triplet
    if (c[idx]! >= 3) {
      c[idx]! -= 3;
      dfs(idx, g + 1, cappedP, pair);
      c[idx]! += 3;
    }
    // Branch: run
    if (idx + 2 < 9 && c[idx]! >= 1 && c[idx + 1]! >= 1 && c[idx + 2]! >= 1) {
      c[idx]!--;
      c[idx + 1]!--;
      c[idx + 2]!--;
      dfs(idx, g + 1, cappedP, pair);
      c[idx]!++;
      c[idx + 1]!++;
      c[idx + 2]!++;
    }
    // Branch: pair as THE pair (if we don't already have one)
    if (!pair && c[idx]! >= 2) {
      c[idx]! -= 2;
      dfs(idx, g, cappedP, true);
      c[idx]! += 2;
    }
    // Partial branches can only improve shanten when g + p < 4.
    if (g + cappedP < 4) {
      // Branch: pair as a non-pair partial (counts toward p)
      if (c[idx]! >= 2) {
        c[idx]! -= 2;
        dfs(idx, g, cappedP + 1, pair);
        c[idx]! += 2;
      }
      // Branch: ryanmen/penchan partial
      if (idx + 1 < 9 && c[idx]! >= 1 && c[idx + 1]! >= 1) {
        c[idx]!--;
        c[idx + 1]!--;
        dfs(idx, g, cappedP + 1, pair);
        c[idx]!++;
        c[idx + 1]!++;
      }
      // Branch: kanchan partial
      if (idx + 2 < 9 && c[idx]! >= 1 && c[idx + 2]! >= 1) {
        c[idx]!--;
        c[idx + 2]!--;
        dfs(idx, g, cappedP + 1, pair);
        c[idx]!++;
        c[idx + 2]!++;
      }
    }
    // Branch: floater (skip this tile)
    c[idx]!--;
    dfs(idx, g, cappedP, pair);
    c[idx]!++;
  }

  dfs(0, 0, 0, false);
  const result = [...seenOut.values()];
  if (cacheKey >= 0) {
    if (suitMeldsCache.size >= SUIT_MELDS_CACHE_MAX) {
      suitMeldsCache.clear();
    }
    suitMeldsCache.set(cacheKey, result);
  }
  return result;
}

/** Honors decompose as triplets, pairs, or floaters — no runs. */
function honorMelds(counts: Counts): BlockResult[] {
  let frontier: BlockResult[] = [{ g: 0, p: 0, pair: false }];
  for (let i = 0; i < 7; i++) {
    const c = counts[i] ?? 0;
    const next: BlockResult[] = [];
    for (const f of frontier) {
      // skip
      next.push(f);
      if (c >= 3) next.push({ g: f.g + 1, p: f.p, pair: f.pair });
      if (!f.pair && c >= 2) next.push({ g: f.g, p: f.p, pair: true });
      if (c >= 2) next.push({ g: f.g, p: f.p + 1, pair: f.pair });
    }
    frontier = dedupe(next);
  }
  return frontier;
}

function combineBlocks(blocks: readonly (readonly BlockResult[])[]): BlockResult[] {
  let acc: BlockResult[] = [{ g: 0, p: 0, pair: false }];
  for (const block of blocks) {
    const next: BlockResult[] = [];
    for (const a of acc) {
      for (const b of block) {
        // Pair from at most one block.
        if (a.pair && b.pair) continue;
        next.push({ g: a.g + b.g, p: a.p + b.p, pair: a.pair || b.pair });
      }
    }
    acc = dedupe(next);
  }
  return acc;
}

function standardShanten(suits: Counts[], honors: Counts, alreadyGroups: number): number {
  const blocks = [
    suitMelds(suits[0]!),
    suitMelds(suits[1]!),
    suitMelds(suits[2]!),
    honorMelds(honors),
  ];
  const combos = combineBlocks(blocks);

  let best = Number.POSITIVE_INFINITY;
  for (const { g, p, pair } of combos) {
    const totalGroups = alreadyGroups + g;
    const usablePartials = Math.max(0, Math.min(p, 4 - totalGroups));
    const sh = 8 - 2 * totalGroups - usablePartials - (pair ? 1 : 0);
    if (sh < best) best = sh;
  }
  return best;
}

function sevenPairsShanten(tiles: readonly Tile[]): number {
  const { suits, honors } = bucket(tiles);
  let pairs = 0;
  let kinds = 0;
  for (const block of suits) {
    for (const c of block) {
      if (c >= 2) pairs++;
      if (c >= 1) kinds++;
    }
  }
  for (const c of honors) {
    if (c >= 2) pairs++;
    if (c >= 1) kinds++;
  }
  pairs = Math.min(pairs, 7);
  const missingKinds = Math.max(0, 7 - kinds);
  return 6 - pairs + missingKinds;
}

function thirteenOrphansShanten(tiles: readonly Tile[]): number {
  const { suits, honors } = bucket(tiles);
  const targets: number[] = [
    suits[0]![0]!,
    suits[0]![8]!,
    suits[1]![0]!,
    suits[1]![8]!,
    suits[2]![0]!,
    suits[2]![8]!,
    ...honors,
  ];
  let kinds = 0;
  let hasPair = false;
  for (const c of targets) {
    if (c >= 1) kinds++;
    if (c >= 2) hasPair = true;
  }
  return 13 - kinds - (hasPair ? 1 : 0);
}

export interface SpecialShapeOptions {
  /** Shorthand default for both `allowSevenPairs` and `allowThirteenOrphans` (defaults to `true`). */
  allowSpecial?: boolean;
  /** Allow seven-pairs (七對子) shape. Defaults to `allowSpecial` (true). */
  allowSevenPairs?: boolean;
  /** Allow thirteen-orphans (十三幺) shape. Defaults to `allowSpecial` (true). */
  allowThirteenOrphans?: boolean;
}

export function resolveSpecialShapeOptions(input: SpecialShapeOptions): {
  allowSevenPairs: boolean;
  allowThirteenOrphans: boolean;
} {
  const fallback = input.allowSpecial ?? true;
  return {
    allowSevenPairs: input.allowSevenPairs ?? fallback,
    allowThirteenOrphans: input.allowThirteenOrphans ?? fallback,
  };
}

export function specialShapeOptionsFromRules(
  rules: Pick<RuleConfig, 'allowSevenPairs' | 'allowThirteenOrphans'>,
): { allowSevenPairs: boolean; allowThirteenOrphans: boolean } {
  return {
    allowSevenPairs: rules.allowSevenPairs,
    allowThirteenOrphans: rules.allowThirteenOrphans,
  };
}

export interface ShantenInput extends SpecialShapeOptions {
  hand: readonly Tile[];
  exposedMelds?: number;
}

export function shanten(input: ShantenInput): number {
  const { hand, exposedMelds = 0 } = input;
  const { allowSevenPairs, allowThirteenOrphans } = resolveSpecialShapeOptions(input);
  const { suits, honors } = bucket(hand);

  let best = standardShanten(suits, honors, exposedMelds);
  if (exposedMelds > 0) return best;

  if (allowSevenPairs) best = Math.min(best, sevenPairsShanten(hand));
  if (allowThirteenOrphans) best = Math.min(best, thirteenOrphansShanten(hand));
  return best;
}

export function isWinning(input: ShantenInput): boolean {
  return shanten(input) === -1;
}
