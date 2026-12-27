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

/**
 * One way to split a block of tiles: complete groups (triplet or run), partials (ryanmen, penchan,
 * kanchan, or unused pair), and whether a pair is set aside as THE pair. Packed into one number, so
 * that adding the splits of two blocks adds up each of the three.
 */
type Split = number;

const GROUP = 1 << 8;
const PARTIAL = 1 << 3;
const PAIR = 1;

const groupsOf = (split: Split): number => split >> 8;
const partialsOf = (split: Split): number => (split >> 3) & 31;
const pairsOf = (split: Split): number => split & 7;

/**
 * Whether `a` serves every hand at least as well as `b`. A group is worth two partials and is never
 * one too many, and a pair set aside can always be left unused.
 */
function atLeastAsGood(a: Split, b: Split): boolean {
  return (
    groupsOf(a) >= groupsOf(b) &&
    2 * groupsOf(a) + partialsOf(a) >= 2 * groupsOf(b) + partialsOf(b) &&
    pairsOf(a) >= pairsOf(b)
  );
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

const SUIT_MELDS_CACHE_MAX = 50_000;
const suitMeldsCache = new Map<number, readonly Split[]>();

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

/** The splits of one suit block that no other split of it beats.
 *  Uses in-place backtracking with `g + p <= 4` partial pruning and
 *  per-call state memoization, plus a bounded module-level cache keyed
 *  by the 9-rank base-5 count vector. */
function suitMelds(counts: Counts): readonly Split[] {
  const cacheKey = encodeSuitCounts(counts);
  if (cacheKey >= 0) {
    const cached = suitMeldsCache.get(cacheKey);
    if (cached) return cached;
  }

  const c = counts.slice();
  const fastKeyAllowed = cacheKey >= 0;
  const seenInt = new Set<number>();
  const seenStr = new Set<string>();
  const found = new Set<Split>();

  function dfs(startIdx: number, g: number, p: number, pair: boolean): void {
    let idx = startIdx;
    while (idx < 9 && c[idx] === 0) idx++;
    const maxP = Math.max(0, 4 - g);
    const cappedP = p > maxP ? maxP : p;
    if (idx === 9) {
      found.add(g * GROUP + cappedP * PARTIAL + (pair ? PAIR : 0));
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
  const all = [...found];
  const result = all.filter((split) => !all.some((o) => o !== split && atLeastAsGood(o, split)));
  if (cacheKey >= 0) {
    if (suitMeldsCache.size >= SUIT_MELDS_CACHE_MAX) {
      suitMeldsCache.clear();
    }
    suitMeldsCache.set(cacheKey, result);
  }
  return result;
}

/** Honors decompose as triplets, pairs, or floaters — no runs. */
function honorMelds(counts: Counts): readonly Split[] {
  let triplets = 0;
  let pairs = 0;
  for (let i = 0; i < 7; i++) {
    const c = counts[i]!;
    if (c >= 3) triplets++;
    else if (c === 2) pairs++;
  }
  const whole = triplets * GROUP + pairs * PARTIAL;
  if (pairs > 0) return [whole, whole - PARTIAL + PAIR];
  // Without a pair, a triplet can stand in for one.
  return triplets > 0 ? [whole, whole - GROUP + PAIR] : [whole];
}

function standardShanten(suits: Counts[], honors: Counts, alreadyGroups: number): number {
  const blocks = [suitMelds(suits[0]!), suitMelds(suits[1]!), suitMelds(suits[2]!)];
  let hands = honorMelds(honors);
  for (const block of blocks) {
    if (block.length === 1 && block[0] === 0) continue;
    const next: Split[] = [];
    for (const a of hands) {
      for (const b of block) {
        // The pair comes from one block at most.
        if (pairsOf(a + b) <= 1) next.push(a + b);
      }
    }
    hands = next;
  }

  let best = Number.POSITIVE_INFINITY;
  for (const split of hands) {
    const groups = alreadyGroups + groupsOf(split);
    const usablePartials = Math.max(0, Math.min(partialsOf(split), 4 - groups));
    best = Math.min(best, 8 - 2 * groups - usablePartials - pairsOf(split));
  }
  return best;
}

function sevenPairsShantenFromBuckets(suits: Counts[], honors: Counts): number {
  let pairs = 0;
  let kinds = 0;
  for (let s = 0; s < 3; s++) {
    const block = suits[s]!;
    for (let i = 0; i < 9; i++) {
      const c = block[i]!;
      if (c >= 2) pairs++;
      if (c >= 1) kinds++;
    }
  }
  for (let i = 0; i < 7; i++) {
    const c = honors[i]!;
    if (c >= 2) pairs++;
    if (c >= 1) kinds++;
  }
  pairs = Math.min(pairs, 7);
  const missingKinds = Math.max(0, 7 - kinds);
  return 6 - pairs + missingKinds;
}

export function sevenPairsShanten(tiles: readonly Tile[]): number {
  const { suits, honors } = bucket(tiles);
  return sevenPairsShantenFromBuckets(suits, honors);
}

function thirteenOrphansShantenFromBuckets(suits: Counts[], honors: Counts): number {
  let kinds = 0;
  let hasPair = false;
  for (let s = 0; s < 3; s++) {
    const c0 = suits[s]![0]!;
    if (c0 >= 1) kinds++;
    if (c0 >= 2) hasPair = true;
    const c8 = suits[s]![8]!;
    if (c8 >= 1) kinds++;
    if (c8 >= 2) hasPair = true;
  }
  for (let i = 0; i < 7; i++) {
    const c = honors[i]!;
    if (c >= 1) kinds++;
    if (c >= 2) hasPair = true;
  }
  return 13 - kinds - (hasPair ? 1 : 0);
}

export function thirteenOrphansShanten(tiles: readonly Tile[]): number {
  const { suits, honors } = bucket(tiles);
  return thirteenOrphansShantenFromBuckets(suits, honors);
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

  if (allowSevenPairs) best = Math.min(best, sevenPairsShantenFromBuckets(suits, honors));
  if (allowThirteenOrphans) best = Math.min(best, thirteenOrphansShantenFromBuckets(suits, honors));
  return best;
}

export function isWinning(input: ShantenInput): boolean {
  return shanten(input) === -1;
}
