import { type ClaimAnalysis, analyzeClaimDecision } from './analysis.js';
import { canScoredHu, legalClaimsFor } from './claims.js';
import { type DiscardScore, rankDiscards, ukeire, waitTiles } from './heuristic.js';
import { mulberry32 } from './rng.js';
import { shanten } from './shanten.js';
import {
  type Claim,
  DEFAULT_RULES,
  type GameState,
  type RuleConfig,
  type Seat,
  emptyState,
} from './state.js';
import {
  DRAGONS,
  HONORS,
  type Honor,
  SUITS,
  type Suit,
  type SuitRank,
  type Tile,
  buildWall,
  sameFace,
  sortHand,
  tileLabel,
} from './tiles.js';

export type PuzzleKind = 'best-discard' | 'find-waits' | 'claim-or-pass';

export interface BestDiscardPuzzle {
  kind: 'best-discard';
  seedKey: string;
  /** 14 sorted tiles in the player's concealed hand. */
  hand: Tile[];
  /** Distinct tile faces tied for the optimal discard. */
  optimalTiles: Tile[];
  /** Resulting optimal shanten (0 or 1). */
  shanten: number;
  /** Resulting optimal live-copy ukeire. */
  ukeire: number;
  /** Live-copy ukeire of the best non-optimal discard (or 0 if it worsens shanten). */
  secondBestUkeire: number;
  ranked: DiscardScore[];
  explanation: string;
}

export interface FindWaitsPuzzle {
  kind: 'find-waits';
  seedKey: string;
  /** 13 sorted tiles in a tenpai hand (`shanten === 0`). */
  hand: Tile[];
  /** All distinct winning wait tile faces. */
  waits: Tile[];
  shanten: 0;
  /** Total remaining live copies across all waits. */
  ukeire: number;
  explanation: string;
}

export interface ClaimOrPassPuzzle {
  kind: 'claim-or-pass';
  seedKey: string;
  /** 13 sorted tiles in the player's concealed hand. */
  hand: Tile[];
  /** Opponent's discarded tile triggering the claim window. */
  discardedTile: Tile;
  /** Opponent seat that discarded (`3` = left neighbor allowing chi, `1`/`2` for peng/hu). */
  discardFrom: Seat;
  /** Table rules active for this scenario (controls `faanMin` / `extendedYaku`). */
  rules: RuleConfig;
  /** All legal claim kinds available to the player (including `'hu'` when scorable). */
  legalClaims: Claim['kind'][];
  /** Engine-verified optimal claim choice (`hu` / `peng` / `chi` / `gang` / `pass`). */
  optimalClaim: Claim;
  /** Full `analyzeClaimDecision` evaluation for `optimalClaim`. */
  analysis: ClaimAnalysis;
  explanation: string;
}

export type TacticalPuzzle = BestDiscardPuzzle | FindWaitsPuzzle | ClaimOrPassPuzzle;

export interface PuzzleOptions {
  kind?: PuzzleKind;
}

/**
 * Generate a fast (<5ms), deterministic, verified HK mahjong tactical puzzle
 * from any string date key (e.g. `'2026-12-22'`) or integer seed.
 *
 *   - `'best-discard'`: 14-tile hand with a clear shanten/live-ukeire optimal discard.
 *   - `'find-waits'`: 13-tile tenpai hand asking the player to identify all winning waits.
 *   - `'claim-or-pass'`: 13-tile `awaitingClaims` scenario choosing optimal claim vs pass.
 */
export function generateTacticalPuzzle(
  seedOrDateKey: string | number,
  options: { kind: 'best-discard' },
): BestDiscardPuzzle;
export function generateTacticalPuzzle(
  seedOrDateKey: string | number,
  options: { kind: 'find-waits' },
): FindWaitsPuzzle;
export function generateTacticalPuzzle(
  seedOrDateKey: string | number,
  options: { kind: 'claim-or-pass' },
): ClaimOrPassPuzzle;
export function generateTacticalPuzzle(
  seedOrDateKey: string | number,
  options?: PuzzleOptions,
): TacticalPuzzle;
export function generateTacticalPuzzle(
  seedOrDateKey: string | number,
  options?: PuzzleOptions,
): TacticalPuzzle {
  const seedKey = String(seedOrDateKey);
  const hash = fnv1a32(seedKey);
  const kind: PuzzleKind = options?.kind ?? ((hash & 1) === 0 ? 'best-discard' : 'find-waits');
  const rand = mulberry32(hash);

  if (kind === 'find-waits') {
    return buildFindWaitsPuzzle(seedKey, rand);
  }
  if (kind === 'claim-or-pass') {
    return buildClaimOrPassPuzzle(seedKey, rand);
  }
  return buildBestDiscardPuzzle(seedKey, rand);
}

class TileBag {
  private pool: Tile[];
  constructor() {
    this.pool = buildWall();
  }
  takeSuit(suit: Suit, rank: number): Tile | null {
    if (rank < 1 || rank > 9) return null;
    const i = this.pool.findIndex((t) => t.kind === 'suit' && t.suit === suit && t.rank === rank);
    if (i < 0) return null;
    return this.pool.splice(i, 1)[0]!;
  }
  takeHonor(honor: Honor): Tile | null {
    const i = this.pool.findIndex((t) => t.kind === 'honor' && t.honor === honor);
    if (i < 0) return null;
    return this.pool.splice(i, 1)[0]!;
  }
  takeGroup(suit: Suit, rand: () => number): Tile[] | null {
    if (rand() < 0.72) {
      const start = 1 + Math.floor(rand() * 7);
      const a = this.takeSuit(suit, start);
      const b = this.takeSuit(suit, start + 1);
      const c = this.takeSuit(suit, start + 2);
      if (a && b && c) return [a, b, c];
      return null;
    }
    const rank = (1 + Math.floor(rand() * 9)) as SuitRank;
    const a = this.takeSuit(suit, rank);
    const b = this.takeSuit(suit, rank);
    const c = this.takeSuit(suit, rank);
    if (a && b && c) return [a, b, c];
    return null;
  }
  takeRandomFloater(excludeSuit: Suit | null, rand: () => number): Tile | null {
    for (let tries = 0; tries < 20; tries++) {
      const idx = Math.floor(rand() * this.pool.length);
      const t = this.pool[idx];
      if (!t) continue;
      if (excludeSuit && t.kind === 'suit' && t.suit === excludeSuit) continue;
      return this.pool.splice(idx, 1)[0]!;
    }
    return this.pool.pop() ?? null;
  }
}

function buildFindWaitsPuzzle(seedKey: string, rand: () => number): FindWaitsPuzzle {
  for (let attempt = 0; attempt < 24; attempt++) {
    const bag = new TileBag();
    const primarySuit = SUITS[Math.floor(rand() * 3)]!;
    const secondarySuit = SUITS[(SUITS.indexOf(primarySuit) + 1 + Math.floor(rand() * 2)) % 3]!;
    const hand: Tile[] = [];

    // Build 2-3 complete groups + a rich multi-wait complex (13 tiles total).
    const pattern = Math.floor(rand() * 4);
    let ok = true;

    if (pattern === 0) {
      // Sanmenchan / 5-tile complex (e.g. 23456) + 2 groups + pair = 13 tiles.
      const g1 = bag.takeGroup(secondarySuit, rand);
      const g2 = bag.takeGroup(primarySuit, rand);
      const pHonor = HONORS[Math.floor(rand() * HONORS.length)]!;
      const p1 = bag.takeHonor(pHonor);
      const p2 = bag.takeHonor(pHonor);
      const base = 2 + Math.floor(rand() * 3); // 2..4 -> 2..6, 3..7, 4..8
      const complex = [
        bag.takeSuit(primarySuit, base),
        bag.takeSuit(primarySuit, base + 1),
        bag.takeSuit(primarySuit, base + 2),
        bag.takeSuit(primarySuit, base + 3),
        bag.takeSuit(primarySuit, base + 4),
      ];
      if (!g1 || !g2 || !p1 || !p2 || complex.some((x) => !x)) {
        ok = false;
      } else {
        hand.push(...g1, ...g2, p1, p2, ...(complex as Tile[]));
      }
    } else if (pattern === 1) {
      // Nobetan / 4-tile complex (e.g. 3456) + 3 groups = 13 tiles.
      const g1 = bag.takeGroup(primarySuit, rand);
      const g2 = bag.takeGroup(secondarySuit, rand);
      const g3 = bag.takeGroup(primarySuit, rand);
      const base = 2 + Math.floor(rand() * 5); // 2..6 -> 2..5 through 6..9
      const complex = [
        bag.takeSuit(primarySuit, base),
        bag.takeSuit(primarySuit, base + 1),
        bag.takeSuit(primarySuit, base + 2),
        bag.takeSuit(primarySuit, base + 3),
      ];
      if (!g1 || !g2 || !g3 || complex.some((x) => !x)) {
        ok = false;
      } else {
        hand.push(...g1, ...g2, ...g3, ...(complex as Tile[]));
      }
    } else if (pattern === 2) {
      // Triplet + adjacent tile (ankou tanki / ryanmen: e.g. 4445) + 3 groups = 13 tiles.
      const g1 = bag.takeGroup(secondarySuit, rand);
      const g2 = bag.takeGroup(primarySuit, rand);
      const g3 = bag.takeGroup(secondarySuit, rand);
      const r = 2 + Math.floor(rand() * 6); // 2..7
      const complex = [
        bag.takeSuit(primarySuit, r),
        bag.takeSuit(primarySuit, r),
        bag.takeSuit(primarySuit, r),
        bag.takeSuit(primarySuit, r + 1),
      ];
      if (!g1 || !g2 || !g3 || complex.some((x) => !x)) {
        ok = false;
      } else {
        hand.push(...g1, ...g2, ...g3, ...(complex as Tile[]));
      }
    } else {
      // Shanpon (two pairs) + 3 groups = 13 tiles.
      const g1 = bag.takeGroup(primarySuit, rand);
      const g2 = bag.takeGroup(secondarySuit, rand);
      const g3 = bag.takeGroup(primarySuit, rand);
      const r1 = 1 + Math.floor(rand() * 9);
      const r2 = ((r1 + 2) % 9) + 1;
      const pairs = [
        bag.takeSuit(primarySuit, r1),
        bag.takeSuit(primarySuit, r1),
        bag.takeSuit(secondarySuit, r2),
        bag.takeSuit(secondarySuit, r2),
      ];
      if (!g1 || !g2 || !g3 || pairs.some((x) => !x)) {
        ok = false;
      } else {
        hand.push(...g1, ...g2, ...g3, ...(pairs as Tile[]));
      }
    }

    if (!ok || hand.length !== 13) continue;
    if (shanten({ hand }) !== 0) continue;
    const waits = waitTiles({ hand });
    if (waits.length < 2) continue;
    let uk = 0;
    for (const w of waits) {
      let inHand = 0;
      for (const t of hand) if (sameFace(t, w)) inHand++;
      uk += Math.max(0, 4 - inHand);
    }
    if (uk <= 0) continue;

    const sorted = sortHand(hand);
    const waitList = waits.map(tileLabel).join(', ');
    return {
      kind: 'find-waits',
      seedKey,
      hand: sorted,
      waits,
      shanten: 0,
      ukeire: uk,
      explanation: `Tenpai with ${waits.length} waits (${waitList}) — ${uk} live winning tiles.`,
    };
  }

  // Deterministic guaranteed fallback (sanmenchan 23456m + 123p + 456p + 789s + EE -> waits 1m, 4m, 7m).
  const bag = new TileBag();
  const fallbackHand = sortHand([
    bag.takeSuit('man', 2)!,
    bag.takeSuit('man', 3)!,
    bag.takeSuit('man', 4)!,
    bag.takeSuit('man', 5)!,
    bag.takeSuit('man', 6)!,
    bag.takeSuit('pin', 1)!,
    bag.takeSuit('pin', 2)!,
    bag.takeSuit('pin', 3)!,
    bag.takeSuit('pin', 4)!,
    bag.takeSuit('pin', 5)!,
    bag.takeSuit('pin', 6)!,
    bag.takeHonor('E')!,
    bag.takeHonor('E')!,
  ]);
  const waits = waitTiles({ hand: fallbackHand });
  const uk = ukeire({ hand: fallbackHand });
  return {
    kind: 'find-waits',
    seedKey,
    hand: fallbackHand,
    waits,
    shanten: 0,
    ukeire: uk,
    explanation: `Tenpai with ${waits.length} waits (${waits.map(tileLabel).join(', ')}) — ${uk} live winning tiles.`,
  };
}

function buildBestDiscardPuzzle(seedKey: string, rand: () => number): BestDiscardPuzzle {
  const yakuhai = { dealer: 0 as const, prevailingWind: 'E' as const, seat: 0 as const };

  for (let attempt = 0; attempt < 24; attempt++) {
    const bag = new TileBag();
    const s1 = SUITS[Math.floor(rand() * 3)]!;
    const s2 = SUITS[(SUITS.indexOf(s1) + 1) % 3]!;
    const s3 = SUITS[(SUITS.indexOf(s1) + 2) % 3]!;
    const hand: Tile[] = [];

    const variant = Math.floor(rand() * 3);
    if (variant === 0) {
      // Tenpai wait-choice: 3 complete groups + pair + 3-tile wait complex (e.g. 3-5-6 -> cut 3 for ryanmen vs cut 6 for kanchan).
      const g1 = bag.takeGroup(s1, rand);
      const g2 = bag.takeGroup(s2, rand);
      const g3 = bag.takeGroup(s3, rand);
      const pairRank = 2 + Math.floor(rand() * 7);
      const p1 = bag.takeSuit(s3, pairRank);
      const p2 = bag.takeSuit(s3, pairRank);
      const mid = 3 + Math.floor(rand() * 3); // 3..5 -> (mid-2, mid, mid+1) or (mid, mid+1, mid+3)
      const highGap = rand() < 0.5;
      const c1 = bag.takeSuit(s1, highGap ? mid : mid - 2);
      const c2 = bag.takeSuit(s1, mid);
      const c3 = bag.takeSuit(s1, mid + 1);
      const c4 = highGap ? bag.takeSuit(s1, mid + 3) : null;
      const complex = highGap ? [c2, c3, c4] : [c1, c2, c3];
      if (!g1 || !g2 || !g3 || !p1 || !p2 || complex.some((x) => !x)) continue;
      hand.push(...g1, ...g2, ...g3, p1, p2, ...(complex as Tile[]));
    } else if (variant === 1) {
      // Tenpai floater cut: 3 complete groups + pair + ryanmen + 1 isolated floater.
      const g1 = bag.takeGroup(s1, rand);
      const g2 = bag.takeGroup(s2, rand);
      const g3 = bag.takeGroup(s3, rand);
      const pairRank = 1 + Math.floor(rand() * 9);
      const p1 = bag.takeSuit(s2, pairRank);
      const p2 = bag.takeSuit(s2, pairRank);
      const ryanBase = 3 + Math.floor(rand() * 4);
      const r1 = bag.takeSuit(s1, ryanBase);
      const r2 = bag.takeSuit(s1, ryanBase + 1);
      const f1 = bag.takeRandomFloater(s1, rand);
      if (!g1 || !g2 || !g3 || !p1 || !p2 || !r1 || !r2 || !f1) continue;
      hand.push(...g1, ...g2, ...g3, p1, p2, r1, r2, f1);
    } else {
      // 1-shanten efficiency puzzle: 2 groups + pair + ryanmen + penchan + 1 floater + 1 overlapping tile.
      const g1 = bag.takeGroup(s1, rand);
      const g2 = bag.takeGroup(s2, rand);
      const pairRank = 2 + Math.floor(rand() * 7);
      const p1 = bag.takeSuit(s3, pairRank);
      const p2 = bag.takeSuit(s3, pairRank);
      const ryanBase = 3 + Math.floor(rand() * 4);
      const r1 = bag.takeSuit(s1, ryanBase);
      const r2 = bag.takeSuit(s1, ryanBase + 1);
      const penLow = rand() < 0.5;
      const w1 = bag.takeSuit(s2, penLow ? 1 : 8);
      const w2 = bag.takeSuit(s2, penLow ? 2 : 9);
      const kBase = 2 + Math.floor(rand() * 5);
      const k1 = bag.takeSuit(s3, kBase);
      const f1 = bag.takeRandomFloater(s1, rand);
      if (!g1 || !g2 || !p1 || !p2 || !r1 || !r2 || !w1 || !w2 || !k1 || !f1) continue;
      hand.push(...g1, ...g2, p1, p2, r1, r2, w1, w2, k1, f1);
    }

    if (hand.length !== 14) continue;
    // Must not already be a winning 14-tile hand.
    if (shanten({ hand }) < 0) continue;

    const ranked = rankDiscards({ hand, yakuhai });
    const best = ranked[0];
    if (!best || best.shanten > 1 || best.ukeire < 4) continue;

    const optimalTiles = ranked
      .filter((r) => r.shanten === best.shanten && r.ukeire === best.ukeire)
      .map((r) => r.tile);
    const nonOptimal = ranked.find((r) => !optimalTiles.some((o) => sameFace(o, r.tile)));
    if (!nonOptimal) continue;
    const margin =
      nonOptimal.shanten > best.shanten ? best.ukeire : best.ukeire - nonOptimal.ukeire;
    if (optimalTiles.length > 3 || margin < 2) continue;

    const sorted = sortHand(hand);
    const optLabels = optimalTiles.map(tileLabel).join(' / ');
    const stage = best.shanten === 0 ? 'tenpai' : `${best.shanten}-shanten`;
    return {
      kind: 'best-discard',
      seedKey,
      hand: sorted,
      optimalTiles,
      shanten: best.shanten,
      ukeire: best.ukeire,
      secondBestUkeire: nonOptimal.shanten === best.shanten ? nonOptimal.ukeire : 0,
      ranked,
      explanation: `Discard ${optLabels} to reach ${stage} with ${best.ukeire} live accepting tiles.`,
    };
  }

  // Deterministic guaranteed fallback: 123m 456p 789s 45s 88p 1p -> discard 1p for tenpai (45s ryanmen = 8 live tiles).
  const bag = new TileBag();
  const fallbackHand = sortHand([
    bag.takeSuit('man', 1)!,
    bag.takeSuit('man', 2)!,
    bag.takeSuit('man', 3)!,
    bag.takeSuit('pin', 4)!,
    bag.takeSuit('pin', 5)!,
    bag.takeSuit('pin', 6)!,
    bag.takeSuit('sou', 7)!,
    bag.takeSuit('sou', 8)!,
    bag.takeSuit('sou', 9)!,
    bag.takeSuit('sou', 4)!,
    bag.takeSuit('sou', 5)!,
    bag.takeSuit('pin', 8)!,
    bag.takeSuit('pin', 8)!,
    bag.takeSuit('pin', 1)!,
  ]);
  const ranked = rankDiscards({ hand: fallbackHand, yakuhai });
  const best = ranked[0]!;
  const optimalTiles = ranked
    .filter((r) => r.shanten === best.shanten && r.ukeire === best.ukeire)
    .map((r) => r.tile);
  const nonOptimal = ranked.find((r) => !optimalTiles.some((o) => sameFace(o, r.tile)));
  return {
    kind: 'best-discard',
    seedKey,
    hand: fallbackHand,
    optimalTiles,
    shanten: best.shanten,
    ukeire: best.ukeire,
    secondBestUkeire: nonOptimal && nonOptimal.shanten === best.shanten ? nonOptimal.ukeire : 0,
    ranked,
    explanation: `Discard ${optimalTiles.map(tileLabel).join(' / ')} to reach tenpai with ${best.ukeire} live accepting tiles.`,
  };
}

function buildClaimPuzzleState(
  hand: Tile[],
  discardedTile: Tile,
  discardFrom: Seat,
  rules: RuleConfig,
): GameState {
  const dummyWall: Tile[] = [
    { kind: 'suit', suit: 'sou', rank: 1, copy: 3 },
    { kind: 'suit', suit: 'pin', rank: 9, copy: 3 },
  ];
  const dummyDead: Tile[] = [{ kind: 'honor', honor: 'N', copy: 3 }];
  return {
    ...emptyState(rules),
    phase: 'awaitingClaims',
    dealer: 0,
    turn: discardFrom,
    hasDrawn: false,
    drewThisTurn: false,
    hands: { 0: hand, 1: [], 2: [], 3: [] },
    lastDiscard: { tile: discardedTile, from: discardFrom },
    pendingClaims: {
      discard: { tile: discardedTile, from: discardFrom },
      deadlineMs: 1_700_000_010_000,
      submitted: {},
    },
    wall: dummyWall,
    deadWall: dummyDead,
    discards: { 0: [], 1: [], 2: [], 3: [] },
  };
}

function buildClaimOrPassPuzzle(seedKey: string, rand: () => number): ClaimOrPassPuzzle {
  for (let attempt = 0; attempt < 20; attempt++) {
    const bag = new TileBag();
    const s1 = SUITS[Math.floor(rand() * 3)]!;
    const s2 = SUITS[(SUITS.indexOf(s1) + 1) % 3]!;
    const s3 = SUITS[(SUITS.indexOf(s1) + 2) % 3]!;
    const scenario = (attempt + Math.floor(rand() * 4)) % 4;

    let hand: Tile[] | null = null;
    let discardedTile: Tile | null = null;
    let discardFrom: Seat = 3;
    let rules: RuleConfig = { ...DEFAULT_RULES };
    let expectedKind: Claim['kind'] = 'pass';

    if (scenario === 0) {
      // Winning ron (`hu`): 3 runs + pair + ryanmen waiting on discardedTile under faanMin: 1.
      const g1 = bag.takeGroup(s1, rand);
      const g2 = bag.takeGroup(s2, rand);
      const g3 = bag.takeGroup(s3, rand);
      const pairRank = 2 + Math.floor(rand() * 7);
      const p1 = bag.takeSuit(s2, pairRank);
      const p2 = bag.takeSuit(s2, pairRank);
      const rBase = 3 + Math.floor(rand() * 4);
      const r1 = bag.takeSuit(s1, rBase);
      const r2 = bag.takeSuit(s1, rBase + 1);
      const winTile = bag.takeSuit(s1, rand() < 0.5 ? rBase - 1 : rBase + 2);
      if (g1 && g2 && g3 && p1 && p2 && r1 && r2 && winTile) {
        hand = [...g1, ...g2, ...g3, p1, p2, r1, r2];
        discardedTile = winTile;
        discardFrom = 2;
        rules = { ...DEFAULT_RULES, faanMin: 1 };
        expectedKind = 'hu';
      }
    } else if (scenario === 1) {
      // Strong yakuhai `peng` (dragon) advancing shanten under faanMin: 1.
      const dragon = DRAGONS[Math.floor(rand() * DRAGONS.length)]!;
      const g1 = bag.takeGroup(s1, rand);
      const g2 = bag.takeGroup(s2, rand);
      const rBase = 3 + Math.floor(rand() * 4);
      const r1 = bag.takeSuit(s3, rBase);
      const r2 = bag.takeSuit(s3, rBase + 1);
      const pRank = 2 + Math.floor(rand() * 7);
      const p1 = bag.takeSuit(s2, pRank);
      const p2 = bag.takeSuit(s2, pRank);
      const d1 = bag.takeHonor(dragon);
      const d2 = bag.takeHonor(dragon);
      const d3 = bag.takeHonor(dragon);
      const fl = bag.takeSuit(s1, 9);
      if (g1 && g2 && r1 && r2 && p1 && p2 && d1 && d2 && d3 && fl) {
        hand = [...g1, ...g2, r1, r2, p1, p2, d1, d2, fl];
        discardedTile = d3;
        discardFrom = 2;
        rules = { ...DEFAULT_RULES, faanMin: 1 };
        expectedKind = 'peng';
      }
    } else if (scenario === 2) {
      // Disciplined `pass` under faanMin: 3 — left neighbor offers low-faan off-suit chi.
      const t1 = bag.takeSuit(s1, 1);
      const t2 = bag.takeSuit(s1, 2);
      const t3 = bag.takeSuit(s1, 4);
      const t4 = bag.takeSuit(s1, 5);
      const t5 = bag.takeSuit(s1, 7);
      const t6 = bag.takeSuit(s1, 8);
      const c1 = bag.takeSuit(s2, 2);
      const c2 = bag.takeSuit(s2, 3);
      const disc = bag.takeSuit(s2, 4);
      const t7 = bag.takeSuit(s3, 5);
      const t8 = bag.takeSuit(s3, 6);
      const w1 = bag.takeHonor('W');
      const w2 = bag.takeHonor('W');
      const t9 = bag.takeSuit(s3, 8);
      if (t1 && t2 && t3 && t4 && t5 && t6 && c1 && c2 && disc && t7 && t8 && t9 && w1 && w2) {
        hand = [t1, t2, t3, t4, t5, t6, c1, c2, t7, t8, t9, w1, w2];
        discardedTile = disc;
        discardFrom = 3;
        rules = { ...DEFAULT_RULES, faanMin: 3 };
        expectedKind = 'pass';
      }
    } else {
      // Flush-compatible `chi` into tenpai under faanMin: 3 (half flush 混一色).
      const g1 = bag.takeSuit(s1, 1);
      const g2 = bag.takeSuit(s1, 2);
      const g3 = bag.takeSuit(s1, 3);
      const g4 = bag.takeSuit(s1, 7);
      const g5 = bag.takeSuit(s1, 8);
      const g6 = bag.takeSuit(s1, 9);
      const c1 = bag.takeSuit(s1, 4);
      const c2 = bag.takeSuit(s1, 5);
      const disc = bag.takeSuit(s1, 6);
      const z1 = bag.takeHonor('Z');
      const z2 = bag.takeHonor('Z');
      const f1 = bag.takeSuit(s1, 2);
      const f2 = bag.takeSuit(s1, 3);
      const f3 = bag.takeSuit(s2, 9);
      if (g1 && g2 && g3 && g4 && g5 && g6 && c1 && c2 && disc && z1 && z2 && f1 && f2 && f3) {
        hand = [g1, g2, g3, g4, g5, g6, c1, c2, z1, z2, f1, f2, f3];
        discardedTile = disc;
        discardFrom = 3;
        rules = { ...DEFAULT_RULES, faanMin: 3 };
        expectedKind = 'chi';
      }
    }

    if (!hand || hand.length !== 13 || !discardedTile) continue;
    const sorted = sortHand(hand);
    const state = buildClaimPuzzleState(sorted, discardedTile, discardFrom, rules);
    const rawLegal = legalClaimsFor(state, 0);
    const canHu = canScoredHu(state, 0, discardedTile);
    const legalClaims: Claim['kind'][] = canHu
      ? ['hu', ...rawLegal.filter((k) => k !== 'hu')]
      : rawLegal;
    if (legalClaims.length < 2) continue;

    // Evaluate pass first to get the engine-verified `bestClaim`.
    const probe = analyzeClaimDecision(state, 0, { kind: 'pass' });
    if (probe.bestClaim.kind !== expectedKind) continue;
    const analysis = analyzeClaimDecision(state, 0, probe.bestClaim);
    if (analysis.grade !== 'optimal') continue;
    // Verify at least one alternative legal claim is strictly worse.
    const altClaim: Claim =
      probe.bestClaim.kind === 'pass'
        ? (probe.options.find((o) => o.claim.kind !== 'pass')?.claim ?? { kind: 'pass' })
        : { kind: 'pass' };
    if (altClaim.kind === probe.bestClaim.kind) continue;
    const altEval = analyzeClaimDecision(state, 0, altClaim);
    if (altEval.grade === 'optimal') continue;

    const explanation = formatClaimExplanation(probe.bestClaim, discardedTile, rules, analysis);
    return {
      kind: 'claim-or-pass',
      seedKey,
      hand: sorted,
      discardedTile,
      discardFrom,
      rules,
      legalClaims,
      optimalClaim: probe.bestClaim,
      analysis,
      explanation,
    };
  }

  // Deterministic guaranteed fallback: tenpai hand winning on 3s under faanMin: 1 -> `hu`.
  const bag = new TileBag();
  const fallbackHand = sortHand([
    bag.takeSuit('man', 1)!,
    bag.takeSuit('man', 2)!,
    bag.takeSuit('man', 3)!,
    bag.takeSuit('pin', 4)!,
    bag.takeSuit('pin', 5)!,
    bag.takeSuit('pin', 6)!,
    bag.takeSuit('sou', 7)!,
    bag.takeSuit('sou', 8)!,
    bag.takeSuit('sou', 9)!,
    bag.takeSuit('sou', 4)!,
    bag.takeSuit('sou', 5)!,
    bag.takeSuit('pin', 8)!,
    bag.takeSuit('pin', 8)!,
  ]);
  const discardedTile = bag.takeSuit('sou', 3)!;
  const rules: RuleConfig = { ...DEFAULT_RULES, faanMin: 1 };
  const state = buildClaimPuzzleState(fallbackHand, discardedTile, 2, rules);
  const analysis = analyzeClaimDecision(state, 0, { kind: 'hu' });
  return {
    kind: 'claim-or-pass',
    seedKey,
    hand: fallbackHand,
    discardedTile,
    discardFrom: 2,
    rules,
    legalClaims: ['hu', 'pass'],
    optimalClaim: { kind: 'hu' },
    analysis,
    explanation: formatClaimExplanation({ kind: 'hu' }, discardedTile, rules, analysis),
  };
}

function formatClaimExplanation(
  bestClaim: Claim,
  tile: Tile,
  rules: RuleConfig,
  analysis: ClaimAnalysis,
): string {
  const label = tileLabel(tile);
  if (bestClaim.kind === 'hu') {
    return `Declare Hu on ${label} for an immediate winning hand.`;
  }
  if (bestClaim.kind === 'pass') {
    return `Pass on ${label}: opening here breaks your closed hand without a clean ${rules.faanMin}-faan path.`;
  }
  if (bestClaim.kind === 'peng') {
    return `Call Peng on ${label} to lock value and advance your hand (${analysis.reasons.join(', ')}).`;
  }
  if (bestClaim.kind === 'chi') {
    const withStr = bestClaim.with.map(tileLabel).join('+');
    return `Call Chi on ${label} (with ${withStr}) to advance cleanly toward a qualifying hand.`;
  }
  return `Call Gang on ${label} to advance your hand and draw a replacement tile.`;
}

/** Deterministic 32-bit FNV-1a string hash. */
function fnv1a32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
