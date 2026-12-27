import { type ClaimAnalysis, analyzeClaimDecision } from './analysis.js';
import { canScoredHu, legalClaimsFor } from './claims.js';
import { type WinningHandDecomposition, decomposeWinningHand } from './decomposition.js';
import { type Meld, removeFirstFace } from './hand.js';
import { type DiscardScore, isYakuhaiFace, rankDiscards, ukeire, waitTiles } from './heuristic.js';
import { mulberry32 } from './rng.js';
import {
  EXTENDED_YAKU_RULE_NAMES,
  SCORING_RULES,
  type ScoringRule,
  type ScoringRuleCategory,
} from './scoring-catalog.js';
import { scoreHand } from './scoring-core.js';
import { classifyWaitShape } from './scoring-tenpai.js';
import { shanten } from './shanten.js';
import {
  type Claim,
  DEFAULT_RULES,
  type FaanBreakdown,
  type GameState,
  HK_LIMIT_FAAN,
  type RuleConfig,
  type Seat,
  emptyState,
  faanCapOf,
} from './state.js';
import {
  type Copy,
  DRAGONS,
  type Dragon,
  HONORS,
  type Honor,
  SUITS,
  type Suit,
  type SuitRank,
  type Tile,
  WINDS,
  type Wind,
  buildWall,
  faceKey,
  sameFace,
  sortHand,
  tileLabel,
} from './tiles.js';

export type PuzzleKind = 'best-discard' | 'find-waits' | 'claim-or-pass';

export type PuzzleDifficulty = 'club' | 'parlor' | 'master';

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
  /** Deterministic difficulty tier derived from shanten stage and decision margin. */
  difficulty?: PuzzleDifficulty;
  /** Short deterministic tactical concept tag (e.g. `'tenpai-entry'`, `'wait-upgrade'`). */
  tacticalTag?: string;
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
  /** Deterministic difficulty tier derived from wait count and shape complexity. */
  difficulty?: PuzzleDifficulty;
  /** Short deterministic tactical concept tag (e.g. `'two-sided-wait'`, `'complex-multi-wait'`). */
  tacticalTag?: string;
}

export interface ClaimOrPassPuzzle {
  kind: 'claim-or-pass';
  seedKey: string;
  /** The player's sorted concealed tiles: 13, less 3 for each set in `melds`. */
  hand: Tile[];
  /** Sets the player has already called, if any. */
  melds?: Meld[];
  /** Opponent's discarded tile triggering the claim window. */
  discardedTile: Tile;
  /** Opponent seat that discarded (`3` = left neighbor allowing chi, `1`/`2` for peng/hu/gang). */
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
  /** Deterministic difficulty tier derived from claim margin and faan rules. */
  difficulty?: PuzzleDifficulty;
  /** Short deterministic tactical concept tag (e.g. `'yakuhai-peng'`, `'exposed-kong'`, `'faan-discipline-pass'`). */
  tacticalTag?: string;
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
    const { difficulty, tacticalTag } = classifyFindWaitsMeta(sorted, waits);
    return {
      kind: 'find-waits',
      seedKey,
      hand: sorted,
      waits,
      shanten: 0,
      ukeire: uk,
      explanation: `Tenpai with ${waits.length} waits (${waitList}) — ${uk} live winning tiles.`,
      difficulty,
      tacticalTag,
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
  const { difficulty, tacticalTag } = classifyFindWaitsMeta(fallbackHand, waits);
  return {
    kind: 'find-waits',
    seedKey,
    hand: fallbackHand,
    waits,
    shanten: 0,
    ukeire: uk,
    explanation: `Tenpai with ${waits.length} waits (${waits.map(tileLabel).join(', ')}) — ${uk} live winning tiles.`,
    difficulty,
    tacticalTag,
  };
}

function populateFullDiscardUkeire(
  hand: readonly Tile[],
  ranked: readonly DiscardScore[],
): DiscardScore[] {
  const bestShanten = ranked[0]?.shanten ?? Number.POSITIVE_INFINITY;
  const filled = ranked.map((entry) => {
    if (entry.shanten === bestShanten) return entry;
    const remaining = removeFirstFace(hand, entry.tile);
    return {
      ...entry,
      ukeire: ukeire({ hand: remaining, visible: [entry.tile] }),
    };
  });
  filled.sort((a, b) => {
    if (a.shanten !== b.shanten) return a.shanten - b.shanten;
    if (a.ukeire !== b.ukeire) return b.ukeire - a.ukeire;
    if (a.yakuhaiPairs !== b.yakuhaiPairs) return b.yakuhaiPairs - a.yakuhaiPairs;
    return b.safety - a.safety;
  });
  return filled;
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
    const fullRanked = populateFullDiscardUkeire(sorted, ranked);
    const optLabels = optimalTiles.map(tileLabel).join(' / ');
    const stage = best.shanten === 0 ? 'tenpai' : `${best.shanten}-shanten`;
    const { difficulty, tacticalTag } = classifyBestDiscardMeta(best, nonOptimal, margin);
    return {
      kind: 'best-discard',
      seedKey,
      hand: sorted,
      optimalTiles,
      shanten: best.shanten,
      ukeire: best.ukeire,
      secondBestUkeire: nonOptimal.shanten === best.shanten ? nonOptimal.ukeire : 0,
      ranked: fullRanked,
      explanation: `Discard ${optLabels} to reach ${stage} with ${best.ukeire} live accepting tiles.`,
      difficulty,
      tacticalTag,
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
  const ranked = populateFullDiscardUkeire(
    fallbackHand,
    rankDiscards({ hand: fallbackHand, yakuhai }),
  );
  const best = ranked[0]!;
  const optimalTiles = ranked
    .filter((r) => r.shanten === best.shanten && r.ukeire === best.ukeire)
    .map((r) => r.tile);
  const nonOptimal = ranked.find((r) => !optimalTiles.some((o) => sameFace(o, r.tile)));
  const fallbackMargin =
    nonOptimal && nonOptimal.shanten === best.shanten
      ? best.ukeire - nonOptimal.ukeire
      : best.ukeire;
  const { difficulty, tacticalTag } = classifyBestDiscardMeta(best, nonOptimal, fallbackMargin);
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
    difficulty,
    tacticalTag,
  };
}

function buildClaimPuzzleState(
  hand: Tile[],
  melds: Meld[],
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
    melds: { 0: melds, 1: [], 2: [], 3: [] },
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

const NON_EAST_WINDS: readonly Wind[] = ['S', 'W', 'N'] as const;

function buildClaimOrPassPuzzle(seedKey: string, rand: () => number): ClaimOrPassPuzzle {
  const targetScenario = Math.floor(rand() * 5);

  for (let attempt = 0; attempt < 25; attempt++) {
    const bag = new TileBag();
    const s1 = SUITS[Math.floor(rand() * 3)]!;
    const s2 = SUITS[(SUITS.indexOf(s1) + 1) % 3]!;
    const s3 = SUITS[(SUITS.indexOf(s1) + 2) % 3]!;
    // Keep retrying the primary target scenario first so all 5 optimal actions stay balanced.
    const scenario = attempt < 8 ? targetScenario : (targetScenario + attempt) % 5;

    let hand: Tile[] | null = null;
    let melds: Meld[] = [];
    let discardedTile: Tile | null = null;
    let discardFrom: Seat = 3;
    let rules: RuleConfig = { ...DEFAULT_RULES };
    let expectedKind: Claim['kind'] = 'pass';

    if (scenario === 0) {
      // Winning ron (`hu`): 3 groups + pair + ryanmen waiting on discardedTile under faanMin: 1.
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
      const flRank = rand() < 0.5 ? 1 : 9;
      const fl = bag.takeSuit(s1, flRank);
      if (g1 && g2 && r1 && r2 && p1 && p2 && d1 && d2 && d3 && fl) {
        hand = [...g1, ...g2, r1, r2, p1, p2, d1, d2, fl];
        discardedTile = d3;
        discardFrom = 2;
        rules = { ...DEFAULT_RULES, faanMin: 1 };
        expectedKind = 'peng';
      }
    } else if (scenario === 2) {
      // Disciplined `pass` under faanMin: 3 — left neighbor offers low-faan off-suit chi.
      const offWind = NON_EAST_WINDS[Math.floor(rand() * NON_EAST_WINDS.length)]!;
      const shift1 = Math.floor(rand() * 2); // 0 or 1
      const chiBase = 2 + Math.floor(rand() * 5); // 2..6
      const s3Base = 2 + Math.floor(rand() * 5); // 2..6
      const s3Tail = s3Base <= 4 ? 8 + Math.floor(rand() * 2) : 1 + Math.floor(rand() * 2);
      const t1 = bag.takeSuit(s1, 1 + shift1);
      const t2 = bag.takeSuit(s1, 2 + shift1);
      const t3 = bag.takeSuit(s1, 4 + shift1);
      const t4 = bag.takeSuit(s1, 5 + shift1);
      const t5 = bag.takeSuit(s1, 7 + shift1);
      const t6 = bag.takeSuit(s1, 8 + shift1);
      const c1 = bag.takeSuit(s2, chiBase);
      const c2 = bag.takeSuit(s2, chiBase + 1);
      const disc = bag.takeSuit(s2, chiBase + 2);
      const t7 = bag.takeSuit(s3, s3Base);
      const t8 = bag.takeSuit(s3, s3Base + 1);
      const t9 = bag.takeSuit(s3, s3Tail);
      const w1 = bag.takeHonor(offWind);
      const w2 = bag.takeHonor(offWind);
      if (t1 && t2 && t3 && t4 && t5 && t6 && c1 && c2 && disc && t7 && t8 && t9 && w1 && w2) {
        hand = [t1, t2, t3, t4, t5, t6, c1, c2, t7, t8, t9, w1, w2];
        discardedTile = disc;
        discardFrom = 3;
        rules = { ...DEFAULT_RULES, faanMin: 3 };
        expectedKind = 'pass';
      }
    } else if (scenario === 3) {
      // Flush-compatible `chi` into tenpai under faanMin: 3 (half flush 混一色). One set is called
      // already: from a closed hand the lost 門前清 would cost as much as the speed gains.
      const dragon = DRAGONS[Math.floor(rand() * DRAGONS.length)]!;
      const lowGroupStart = 1 + Math.floor(rand() * 2); // 1 or 2
      const highGroupStart = 6 + Math.floor(rand() * 2); // 6 or 7
      const chiStart = 3 + Math.floor(rand() * 3); // 3, 4, or 5
      const waitBase = 2 + Math.floor(rand() * 5); // 2..6
      const offSuit = rand() < 0.5 ? s2 : s3;
      const offRank = rand() < 0.5 ? 1 : 9;
      const g1 = bag.takeSuit(s1, lowGroupStart);
      const g2 = bag.takeSuit(s1, lowGroupStart + 1);
      const g3 = bag.takeSuit(s1, lowGroupStart + 2);
      const g4 = bag.takeSuit(s1, highGroupStart);
      const g5 = bag.takeSuit(s1, highGroupStart + 1);
      const g6 = bag.takeSuit(s1, highGroupStart + 2);
      const c1 = bag.takeSuit(s1, chiStart);
      const c2 = bag.takeSuit(s1, chiStart + 1);
      const disc = bag.takeSuit(s1, chiStart + 2);
      const z1 = bag.takeHonor(dragon);
      const z2 = bag.takeHonor(dragon);
      const f1 = bag.takeSuit(s1, waitBase);
      const f2 = bag.takeSuit(s1, waitBase + 1);
      const f3 = bag.takeSuit(offSuit, offRank);
      if (g1 && g2 && g3 && g4 && g5 && g6 && c1 && c2 && disc && z1 && z2 && f1 && f2 && f3) {
        hand = [g4, g5, g6, c1, c2, z1, z2, f1, f2, f3];
        melds = [{ kind: 'chi', tiles: [g1, g2, g3], from: 3 }];
        discardedTile = disc;
        discardFrom = 3;
        rules = { ...DEFAULT_RULES, faanMin: 3 };
        expectedKind = 'chi';
      }
    } else {
      // The fourth dragon turns up while a ready hand holds the other three. With a set already
      // called, the kong costs nothing and draws a tile that may win. From a closed hand it gives up
      // 門前清 for a triplet that already counts, so the answer is to pass.
      const closed = rand() < 0.35;
      const dragon = DRAGONS[Math.floor(rand() * DRAGONS.length)]!;
      const halfFlushKong = rand() < 0.45;
      const g1 = bag.takeGroup(s1, rand);
      const g2 = bag.takeGroup(halfFlushKong ? s1 : s2, rand);
      const waitSuit = halfFlushKong ? s1 : s3;
      const rBase = 3 + Math.floor(rand() * 4);
      const r1 = bag.takeSuit(waitSuit, rBase);
      const r2 = bag.takeSuit(waitSuit, rBase + 1);
      const pairSuit = halfFlushKong ? s1 : s2;
      const pRank = 2 + Math.floor(rand() * 7);
      const p1 = bag.takeSuit(pairSuit, pRank);
      const p2 = bag.takeSuit(pairSuit, pRank);
      const d1 = bag.takeHonor(dragon);
      const d2 = bag.takeHonor(dragon);
      const d3 = bag.takeHonor(dragon);
      const d4 = bag.takeHonor(dragon);
      if (g1 && g2 && r1 && r2 && p1 && p2 && d1 && d2 && d3 && d4) {
        hand = [...g2, r1, r2, p1, p2, d1, d2, d3];
        if (closed) hand.push(...g1);
        else melds = [{ kind: sameFace(g1[0]!, g1[1]!) ? 'peng' : 'chi', tiles: g1, from: 3 }];
        discardedTile = d4;
        discardFrom = rand() < 0.5 ? 1 : 2;
        rules = { ...DEFAULT_RULES, faanMin: halfFlushKong ? 3 : 1 };
        expectedKind = closed ? 'pass' : 'gang';
      }
    }

    if (!hand || hand.length + melds.length * 3 !== 13 || !discardedTile) continue;
    const sorted = sortHand(hand);
    const state = buildClaimPuzzleState(sorted, melds, discardedTile, discardFrom, rules);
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
    // Every other kind of answer must grade worse, or the question has two right answers.
    const rivals = probe.options.filter((o) => o.claim.kind !== probe.bestClaim.kind);
    if (rivals.some((o) => analyzeClaimDecision(state, 0, o.claim).grade === 'optimal')) continue;

    const explanation = formatClaimExplanation(probe.bestClaim, discardedTile, rules, legalClaims);
    const { difficulty, tacticalTag } = classifyClaimPuzzleMeta(
      probe.bestClaim,
      discardedTile,
      rules,
      analysis,
    );
    return {
      kind: 'claim-or-pass',
      seedKey,
      hand: sorted,
      ...(melds.length > 0 ? { melds } : {}),
      discardedTile,
      discardFrom,
      rules,
      legalClaims,
      optimalClaim: probe.bestClaim,
      analysis,
      explanation,
      difficulty,
      tacticalTag,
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
  const state = buildClaimPuzzleState(fallbackHand, [], discardedTile, 2, rules);
  const analysis = analyzeClaimDecision(state, 0, { kind: 'hu' });
  const { difficulty, tacticalTag } = classifyClaimPuzzleMeta(
    { kind: 'hu' },
    discardedTile,
    rules,
    analysis,
  );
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
    explanation: formatClaimExplanation({ kind: 'hu' }, discardedTile, rules, ['hu', 'pass']),
    difficulty,
    tacticalTag,
  };
}

function formatClaimExplanation(
  bestClaim: Claim,
  tile: Tile,
  rules: RuleConfig,
  legalClaims: readonly Claim['kind'][],
): string {
  const label = tileLabel(tile);
  if (bestClaim.kind === 'hu') {
    return `Declare Hu on ${label} for an immediate winning hand.`;
  }
  if (bestClaim.kind === 'pass') {
    if (legalClaims.includes('gang')) {
      return `Pass on ${label}: the three you hold already count, and a kong would open your closed hand and lose its extra faan.`;
    }
    return `Pass on ${label}: opening here breaks your closed hand without a clean ${rules.faanMin}-faan path.`;
  }
  if (bestClaim.kind === 'peng') {
    return `Call Peng on ${label} to lock value and advance your hand.`;
  }
  if (bestClaim.kind === 'chi') {
    const withStr = bestClaim.with.map(tileLabel).join('+');
    return `Call Chi on ${label} (with ${withStr}) to advance cleanly toward a qualifying hand.`;
  }
  return `Call Gang on ${label}: your hand is open already, so it costs nothing and draws one more tile that may win.`;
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

export interface PatternQuiz {
  kind: 'score-faan';
  seedKey: string;
  /** Featured catalog pattern name (e.g. `'混一色'`, `'對對和'`, `'七對子'`). */
  featuredRule: string;
  /** Concealed tiles prior to the winning tile (`13 - melds.length * 3` sorted tiles). */
  concealed: Tile[];
  /** Exposed or concealed melds belonging to the winning seat. */
  melds: Meld[];
  /** The tile that completed the winning hand. */
  winningTile: Tile;
  /** Complete concealed hand including `winningTile` (sorted). */
  fullConcealed: Tile[];
  /** True for self-draw (自摸), false for discard win (榮和). */
  selfDraw: boolean;
  /** True when winning by robbing an opponent's promoted kong (搶槓). */
  robbingKong: boolean;
  /** True when winning on the last live wall tile (海底撈月). */
  lastTile: boolean;
  /** Consecutive kong-replacement draws (`0`, `1` = 槓上開花, `2` = 槓上槓). */
  gangReplacementCount: number;
  /** Winning player's seat wind. */
  seatWind: Wind;
  /** Prevailing round wind. */
  prevailingWind: Wind;
  /** Rule configuration active for scoring this hand. */
  rules: RuleConfig;
  /** Exact ground-truth faan computed by `scoreHand`. */
  correctFaan: number;
  /** Exact `scoreHand` faan breakdown. */
  breakdown: FaanBreakdown[];
  /** Optimal visual group decomposition from `decomposeWinningHand`. */
  decomposition: WinningHandDecomposition;
  /** 4 sorted unique non-negative multiple-choice faan options containing `correctFaan`. */
  choices: number[];
  /** Concise explanation summarizing the scored patterns and total faan. */
  explanation: string;
  /** Deterministic difficulty tier derived from faan richness, pattern count, and situational rules. */
  difficulty?: PuzzleDifficulty;
  /** Short deterministic tactical concept tag (e.g. `'limit-hand'`, `'flush-composition'`, `'honor-scoring'`). */
  tacticalTag?: string;
}

const QUIZ_ELIGIBLE_RULES: readonly ScoringRule[] = SCORING_RULES.filter(
  (r) => r.category !== 'blessing',
);

function permuteList<T>(items: readonly T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

function remapTile(
  tile: Tile,
  suitMap: Readonly<Record<Suit, Suit>>,
  dragonMap: Readonly<Record<Dragon, Dragon>>,
  windMap: Readonly<Record<Wind, Wind>>,
  copyCounts: Uint8Array,
): Tile {
  let mapped: Tile;
  if (tile.kind === 'suit') {
    mapped = { kind: 'suit', suit: suitMap[tile.suit], rank: tile.rank, copy: 0 };
  } else if (tile.honor === 'Z' || tile.honor === 'F' || tile.honor === 'B') {
    mapped = { kind: 'honor', honor: dragonMap[tile.honor], copy: 0 };
  } else {
    mapped = { kind: 'honor', honor: windMap[tile.honor], copy: 0 };
  }
  const k = faceKey(mapped);
  const copy = Math.min(3, copyCounts[k]!) as Copy;
  copyCounts[k] = copy + 1;
  return { ...mapped, copy };
}

function buildPlausibleFaanChoices(
  correctFaan: number,
  faanMin: number,
  faanMax: number,
  rand: () => number,
): number[] {
  const minChoice = Math.min(correctFaan, Math.max(1, faanMin));
  const maxChoice = Math.max(faanMax, correctFaan);
  const offsets =
    correctFaan >= maxChoice - 1
      ? [-5, -4, -3, -2, -1, 1]
      : correctFaan <= minChoice + 1
        ? [1, 2, 3, 4, -1]
        : [-2, -1, 1, 2, -3, 3, -4, 4];
  const shuffled = permuteList(offsets, rand);
  const picked = new Set<number>([correctFaan]);
  for (const delta of shuffled) {
    if (picked.size >= 4) break;
    const candidate = correctFaan + delta;
    if (candidate >= minChoice && candidate <= maxChoice) {
      picked.add(candidate);
    }
  }
  for (let v = minChoice; picked.size < 4 && v <= maxChoice; v++) {
    picked.add(v);
  }
  return [...picked].sort((a, b) => a - b);
}

function classifyBestDiscardMeta(
  best: DiscardScore,
  nonOptimal: DiscardScore | undefined,
  margin: number,
): { difficulty: PuzzleDifficulty; tacticalTag: string } {
  const worsensShanten = nonOptimal !== undefined && nonOptimal.shanten > best.shanten;
  let difficulty: PuzzleDifficulty;
  if (best.shanten === 0 && (worsensShanten || margin >= 6)) {
    difficulty = 'club';
  } else if (
    (best.shanten === 1 && margin <= 4) ||
    (best.shanten === 0 && !worsensShanten && margin <= 3)
  ) {
    difficulty = 'master';
  } else {
    difficulty = 'parlor';
  }

  const tacticalTag =
    best.shanten === 0 ? (worsensShanten ? 'tenpai-entry' : 'wait-upgrade') : 'shanten-efficiency';

  return { difficulty, tacticalTag };
}

function classifyFindWaitsMeta(
  hand: readonly Tile[],
  waits: readonly Tile[],
): { difficulty: PuzzleDifficulty; tacticalTag: string } {
  const difficulty: PuzzleDifficulty =
    waits.length >= 4 ? 'master' : waits.length === 3 ? 'parlor' : 'club';
  const shape = classifyWaitShape({ hand });
  let tacticalTag: string;
  if (shape?.kind === 'ryanmen') tacticalTag = 'two-sided-wait';
  else if (shape?.kind === 'shanpon') tacticalTag = 'dual-pair-wait';
  else if (shape?.kind === 'multi') {
    tacticalTag = waits.length >= 4 ? 'complex-multi-wait' : 'three-way-wait';
  } else {
    tacticalTag = 'tenpai-waits';
  }
  return { difficulty, tacticalTag };
}

function classifyClaimPuzzleMeta(
  bestClaim: Claim,
  discardedTile: Tile,
  rules: RuleConfig,
  analysis: ClaimAnalysis,
): { difficulty: PuzzleDifficulty; tacticalTag: string } {
  const topUtility = analysis.options[0]?.utility ?? 0;
  const secondUtility = analysis.options[1]?.utility ?? topUtility;
  const utilityGap = topUtility - secondUtility;

  let difficulty: PuzzleDifficulty;
  if (bestClaim.kind === 'hu') {
    difficulty = 'club';
  } else if (
    rules.faanMin >= 3 ||
    (bestClaim.kind !== 'gang' && bestClaim.kind !== 'peng' && utilityGap <= 8)
  ) {
    difficulty = 'master';
  } else {
    difficulty = 'parlor';
  }

  const isYakuhai = isYakuhaiFace(discardedTile, { dealer: 0, prevailingWind: 'E', seat: 0 });
  let tacticalTag: string;
  switch (bestClaim.kind) {
    case 'hu':
      tacticalTag = 'winning-ron';
      break;
    case 'gang':
      tacticalTag = rules.faanMin >= 3 ? 'flush-kong' : 'exposed-kong';
      break;
    case 'peng':
      tacticalTag = isYakuhai ? 'yakuhai-peng' : 'tempo-peng';
      break;
    case 'chi':
      tacticalTag = rules.faanMin >= 3 ? 'flush-chi' : 'tempo-chi';
      break;
    case 'pass': {
      const kongOffered = analysis.options.some((o) => o.claim.kind === 'gang');
      tacticalTag = rules.faanMin >= 3 && !kongOffered ? 'faan-discipline-pass' : 'concealed-pass';
      break;
    }
  }

  return { difficulty, tacticalTag };
}

function classifyPatternQuizMeta(
  ruleCategory: ScoringRuleCategory,
  correctFaan: number,
  breakdownCount: number,
  opts: { robbingKong: boolean; lastTile: boolean; gangReplacementCount: number },
): { difficulty: PuzzleDifficulty; tacticalTag: string } {
  const hasSituational = opts.robbingKong || opts.lastTile || opts.gangReplacementCount > 0;
  let difficulty: PuzzleDifficulty;
  if (
    correctFaan >= 8 ||
    breakdownCount >= 4 ||
    opts.robbingKong ||
    opts.gangReplacementCount >= 2
  ) {
    difficulty = 'master';
  } else if (correctFaan <= 3 && breakdownCount <= 2 && !hasSituational) {
    difficulty = 'club';
  } else {
    difficulty = 'parlor';
  }

  let tacticalTag: string;
  if (correctFaan >= 10) {
    tacticalTag = 'limit-hand';
  } else {
    switch (ruleCategory) {
      case 'win-condition':
        tacticalTag = 'situational-scoring';
        break;
      case 'composition':
        tacticalTag = 'flush-composition';
        break;
      case 'honors':
        tacticalTag = 'honor-scoring';
        break;
      case 'shape':
        tacticalTag = 'hand-shape-scoring';
        break;
      case 'blessing':
        tacticalTag = 'blessing-scoring';
        break;
    }
  }

  return { difficulty, tacticalTag };
}

/**
 * Generate a fast (<5ms), deterministic HK Mahjong winning-hand scoring quiz
 * (`kind: 'score-faan'`) from any date key or numeric seed. Draws from
 * `SCORING_RULES`, applies deterministic suit/dragon/wind permutations and
 * realistic win-condition context, verifies exact ground-truth faan via
 * `scoreHand` and structure via `decomposeWinningHand`, and returns 4 distinct
 * plausible faan multiple-choice options.
 */
export function generatePatternQuiz(seedOrDateKey: string | number): PatternQuiz {
  const seedKey = String(seedOrDateKey);
  const hash = fnv1a32(`pattern-quiz:${seedKey}`);
  const rand = mulberry32(hash);

  const rule = QUIZ_ELIGIBLE_RULES[Math.floor(rand() * QUIZ_ELIGIBLE_RULES.length)]!;
  const permSuits = permuteList(SUITS, rand);
  const suitMap: Record<Suit, Suit> = {
    man: permSuits[0]!,
    pin: permSuits[1]!,
    sou: permSuits[2]!,
  };
  const permDragons = permuteList(DRAGONS, rand);
  const dragonMap: Record<Dragon, Dragon> = {
    Z: permDragons[0]!,
    F: permDragons[1]!,
    B: permDragons[2]!,
  };
  const permWinds = permuteList(WINDS, rand);
  const windMap: Record<Wind, Wind> = {
    E: permWinds[0]!,
    S: permWinds[1]!,
    W: permWinds[2]!,
    N: permWinds[3]!,
  };

  const copyCounts = new Uint8Array(34);
  const concealed = sortHand(
    rule.example.concealed.map((t) => remapTile(t, suitMap, dragonMap, windMap, copyCounts)),
  );
  const melds: Meld[] = rule.example.melds.map((m) => ({
    kind: m.kind,
    tiles: m.tiles.map((t) => remapTile(t, suitMap, dragonMap, windMap, copyCounts)),
    ...(m.kind !== 'gang-concealed' ? { from: 3 as const } : {}),
  }));
  const winningTile = remapTile(rule.example.winningTile, suitMap, dragonMap, windMap, copyCounts);
  const fullConcealed = sortHand([...concealed, winningTile]);

  let selfDraw = rand() < 0.5;
  let robbingKong = false;
  let lastTile = false;
  let gangReplacementCount = 0;
  let prevailingWind: Wind = windMap.E;
  let seatWind: Wind = windMap.E;

  switch (rule.name) {
    case '自摸':
    case '四暗刻':
      selfDraw = true;
      break;
    case '搶槓':
      selfDraw = false;
      robbingKong = true;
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
    case '全求人':
      selfDraw = false;
      break;
    case '圈風':
      prevailingWind = windMap.E;
      seatWind = rand() < 0.35 ? windMap.E : windMap.S;
      break;
    case '門風':
      prevailingWind = rand() < 0.35 ? windMap.S : windMap.E;
      seatWind = windMap.S;
      break;
    default: {
      prevailingWind = WINDS[Math.floor(rand() * 4)]!;
      seatWind = WINDS[Math.floor(rand() * 4)]!;
      break;
    }
  }

  const extendedYaku = EXTENDED_YAKU_RULE_NAMES.has(rule.name);
  const rules: RuleConfig = {
    ...DEFAULT_RULES,
    faanMin: 0,
    faanMax: HK_LIMIT_FAAN,
    allowSevenPairs: true,
    allowThirteenOrphans: true,
    extendedYaku,
  };

  const winner = WINDS.indexOf(seatWind) as Seat;
  const filler: Tile = { kind: 'suit', suit: 'sou', rank: 1, copy: 3 };
  const hands: Record<Seat, Tile[]> = { 0: [], 1: [], 2: [], 3: [] };
  hands[winner] = concealed;
  const allMelds: Record<Seat, Meld[]> = { 0: [], 1: [], 2: [], 3: [] };
  allMelds[winner] = melds;
  const discards: Record<Seat, Tile[]> = { 0: [], 1: [], 2: [], 3: [] };
  // Non-empty discard river prevents spurious 天糊/地糊/人糊 bonuses.
  discards[winner] = [filler];

  const state: GameState = {
    ...emptyState(rules),
    phase: 'turn',
    dealer: 0,
    prevailingWind,
    turn: winner,
    hasDrawn: true,
    drewThisTurn: selfDraw,
    hands,
    melds: allMelds,
    discards,
    wall: lastTile ? [] : [filler],
    deadWall: [filler],
    gangReplacementCount,
  };

  const scored = scoreHand({
    state,
    winner,
    winningTile,
    selfDraw,
    ...(robbingKong ? { robbingKong: true } : {}),
  });
  const win = { winningTile, selfDraw, seatWind, prevailingWind };
  const decomposition = decomposeWinningHand(fullConcealed, melds, rules, win);
  if (!decomposition) {
    throw new Error(`generatePatternQuiz: failed to decompose winning hand for ${rule.name}`);
  }
  const choices = buildPlausibleFaanChoices(
    scored.faan,
    rules.faanMin,
    faanCapOf(rules) ?? HK_LIMIT_FAAN,
    rand,
  );
  const summary = scored.breakdown.map((b) => `${b.name} (+${b.faan})`).join(' · ');
  const explanation = `${scored.faan} faan: ${summary}`;
  const { difficulty, tacticalTag } = classifyPatternQuizMeta(
    rule.category,
    scored.faan,
    scored.breakdown.length,
    { robbingKong, lastTile, gangReplacementCount },
  );

  return {
    kind: 'score-faan',
    seedKey,
    featuredRule: rule.name,
    concealed,
    melds,
    winningTile,
    fullConcealed,
    selfDraw,
    robbingKong,
    lastTile,
    gangReplacementCount,
    seatWind,
    prevailingWind,
    rules,
    correctFaan: scored.faan,
    breakdown: scored.breakdown,
    decomposition,
    choices,
    explanation,
    difficulty,
    tacticalTag,
  };
}
