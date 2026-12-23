import { type ClaimAnalysis, analyzeClaimDecision } from './analysis.js';
import { canScoredHu, legalClaimsFor } from './claims.js';
import type { Meld } from './hand.js';
import { rankDiscards, ukeire } from './heuristic.js';
import { type PuzzleDifficulty, generateTacticalPuzzle } from './puzzle.js';
import { mulberry32 } from './rng.js';
import { type WaitShapeInfo, classifyWaitShape } from './scoring-tenpai.js';
import { sevenPairsShanten, shanten } from './shanten.js';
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
  type Tile,
  buildWall,
  faceKey,
  sameFace,
  sortHand,
  tileLabel,
} from './tiles.js';

export type DrillCategoryId =
  | 'wait-reading'
  | 'flush-building'
  | 'yakuhai-timing'
  | 'seven-pairs'
  | 'defense-folding';

export interface DrillCategoryMeta {
  id: DrillCategoryId;
  title: string;
  description: string;
}

export const DRILL_CATEGORIES: readonly DrillCategoryMeta[] = [
  {
    id: 'wait-reading',
    title: 'Wait Reading',
    description:
      'Identify every winning wait tile and wait shape on complex multi-way tenpai hands.',
  },
  {
    id: 'flush-building',
    title: 'Flush Building',
    description:
      'Spot off-suit floaters to preserve half-flush (混一色) and full-flush (清一色) paths.',
  },
  {
    id: 'yakuhai-timing',
    title: 'Yakuhai & Claim Timing',
    description:
      'Decide when to call a value dragon/wind peng versus passing low-faan open claims.',
  },
  {
    id: 'seven-pairs',
    title: 'Seven Pairs Efficiency',
    description: 'Keep pairs intact and shed singletons to reach 七對子 cleanly.',
  },
  {
    id: 'defense-folding',
    title: 'Defense & Folding',
    description:
      'Choose safe genbutsu discards against a threatening opponent showing an exposed flush.',
  },
] as const;

export interface WaitReadingDrill {
  kind: 'find-waits';
  category: 'wait-reading';
  seedKey: string;
  prompt: string;
  /** 13 sorted tiles in a tenpai hand. */
  hand: Tile[];
  waits: Tile[];
  waitShape: WaitShapeInfo;
  ukeire: number;
  explanation: string;
  difficulty?: PuzzleDifficulty;
  tacticalTag?: string;
}

export interface DiscardDrill {
  kind: 'discard';
  category: 'flush-building' | 'seven-pairs' | 'defense-folding';
  seedKey: string;
  prompt: string;
  /** 14 sorted tiles in the player's hand. */
  hand: Tile[];
  /** Exposed melds held by the threatening opponent (populated for `'defense-folding'`). */
  opponentMelds?: Meld[];
  /** Known discards of the threatening opponent (safe genbutsu for `'defense-folding'`). */
  opponentDiscards?: Tile[];
  /** Verified optimal discard face(s). */
  optimalTiles: Tile[];
  explanation: string;
  difficulty?: PuzzleDifficulty;
  tacticalTag?: string;
}

export interface YakuhaiTimingDrill {
  kind: 'claim-or-pass';
  category: 'yakuhai-timing';
  seedKey: string;
  prompt: string;
  /** 13 sorted tiles in the player's concealed hand. */
  hand: Tile[];
  discardedTile: Tile;
  discardFrom: Seat;
  rules: RuleConfig;
  legalClaims: Claim['kind'][];
  optimalClaim: Claim;
  analysis: ClaimAnalysis;
  explanation: string;
  difficulty?: PuzzleDifficulty;
  tacticalTag?: string;
}

export type CategoryDrill = WaitReadingDrill | DiscardDrill | YakuhaiTimingDrill;

export function generateCategoryDrill(
  category: 'wait-reading',
  seedOrKey: string | number,
): WaitReadingDrill;
export function generateCategoryDrill(
  category: 'flush-building' | 'seven-pairs' | 'defense-folding',
  seedOrKey: string | number,
): DiscardDrill;
export function generateCategoryDrill(
  category: 'yakuhai-timing',
  seedOrKey: string | number,
): YakuhaiTimingDrill;
export function generateCategoryDrill(
  category: DrillCategoryId,
  seedOrKey: string | number,
): CategoryDrill;
export function generateCategoryDrill(
  category: DrillCategoryId,
  seedOrKey: string | number,
): CategoryDrill {
  const seedKey = `${category}:${String(seedOrKey)}`;
  const rand = mulberry32(fnv1a32(seedKey));

  switch (category) {
    case 'wait-reading':
      return buildWaitReadingDrill(seedKey);
    case 'flush-building':
      return buildFlushBuildingDrill(seedKey, rand);
    case 'yakuhai-timing':
      return buildYakuhaiTimingDrill(seedKey, rand);
    case 'seven-pairs':
      return buildSevenPairsDrill(seedKey, rand);
    case 'defense-folding':
      return buildDefenseFoldingDrill(seedKey, rand);
  }
}

class DrillTileBag {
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
  takeSuitGroup(suit: Suit, rand: () => number): Tile[] | null {
    if (rand() < 0.72) {
      const start = 1 + Math.floor(rand() * 7);
      const a = this.takeSuit(suit, start);
      const b = this.takeSuit(suit, start + 1);
      const c = this.takeSuit(suit, start + 2);
      return a && b && c ? [a, b, c] : null;
    }
    const r = 1 + Math.floor(rand() * 9);
    const a = this.takeSuit(suit, r);
    const b = this.takeSuit(suit, r);
    const c = this.takeSuit(suit, r);
    return a && b && c ? [a, b, c] : null;
  }
}

function buildWaitReadingDrill(seedKey: string): WaitReadingDrill {
  const base = generateTacticalPuzzle(seedKey, { kind: 'find-waits' });
  const waitShape = classifyWaitShape({ hand: base.hand }) ?? {
    kind: 'multi' as const,
    chinese: '多面',
    english: 'Multi-way',
    waits: base.waits,
  };
  return {
    kind: 'find-waits',
    category: 'wait-reading',
    seedKey,
    prompt: `Find all winning wait tiles (${waitShape.chinese} · ${waitShape.english}).`,
    hand: base.hand,
    waits: base.waits,
    waitShape,
    ukeire: base.ukeire,
    explanation: `${waitShape.chinese} (${waitShape.english}): ${base.explanation}`,
    ...(base.difficulty !== undefined ? { difficulty: base.difficulty } : {}),
    ...(base.tacticalTag !== undefined ? { tacticalTag: base.tacticalTag } : {}),
  };
}

function buildFlushBuildingDrill(seedKey: string, rand: () => number): DiscardDrill {
  for (let attempt = 0; attempt < 20; attempt++) {
    const bag = new DrillTileBag();
    const targetSuit = SUITS[Math.floor(rand() * 3)]!;
    const offSuit = SUITS[(SUITS.indexOf(targetSuit) + 1 + Math.floor(rand() * 2)) % 3]!;
    const dragon = DRAGONS[Math.floor(rand() * DRAGONS.length)]!;

    // 3 groups in targetSuit (9) + dragon pair (2) + ryanmen in targetSuit (2) + 1 off-suit floater = 14 tiles.
    const g1 = bag.takeSuitGroup(targetSuit, rand);
    const g2 = bag.takeSuitGroup(targetSuit, rand);
    const g3 = bag.takeSuitGroup(targetSuit, rand);
    const p1 = bag.takeHonor(dragon);
    const p2 = bag.takeHonor(dragon);
    const rBase = 2 + Math.floor(rand() * 6);
    const r1 = bag.takeSuit(targetSuit, rBase);
    const r2 = bag.takeSuit(targetSuit, rBase + 1);
    const offRank = 2 + Math.floor(rand() * 7);
    const floater = bag.takeSuit(offSuit, offRank);

    if (!g1 || !g2 || !g3 || !p1 || !p2 || !r1 || !r2 || !floater) continue;
    const hand = sortHand([...g1, ...g2, ...g3, p1, p2, r1, r2, floater]);
    if (shanten({ hand }) < 0) continue;

    // Removing the off-suit tile must put the hand cleanly into tenpai with a pure half-flush.
    const afterOff = hand.filter((t) => !sameFace(t, floater));
    if (afterOff.length !== 13 || shanten({ hand: afterOff }) !== 0) continue;
    const live = ukeire({ hand: afterOff });
    if (live < 4) continue;

    return {
      kind: 'discard',
      category: 'flush-building',
      seedKey,
      prompt: 'Under 3-faan minimum, choose the discard that locks in your half-flush tenpai.',
      hand,
      optimalTiles: [floater],
      explanation: `Discard off-suit ${tileLabel(floater)} to reach 混一色 (half-flush) tenpai with ${live} live winning tiles.`,
      difficulty: live >= 7 ? 'club' : 'parlor',
      tacticalTag: 'half-flush-cut',
    };
  }

  // Deterministic guaranteed fallback.
  const bag = new DrillTileBag();
  const floater = bag.takeSuit('pin', 5)!;
  const hand = sortHand([
    bag.takeSuit('man', 1)!,
    bag.takeSuit('man', 2)!,
    bag.takeSuit('man', 3)!,
    bag.takeSuit('man', 4)!,
    bag.takeSuit('man', 5)!,
    bag.takeSuit('man', 6)!,
    bag.takeSuit('man', 7)!,
    bag.takeSuit('man', 8)!,
    bag.takeSuit('man', 9)!,
    bag.takeSuit('man', 4)!,
    bag.takeSuit('man', 5)!,
    bag.takeHonor('Z')!,
    bag.takeHonor('Z')!,
    floater,
  ]);
  return {
    kind: 'discard',
    category: 'flush-building',
    seedKey,
    prompt: 'Under 3-faan minimum, choose the discard that locks in your half-flush tenpai.',
    hand,
    optimalTiles: [floater],
    explanation: `Discard off-suit ${tileLabel(floater)} to lock in 混一色 tenpai.`,
    difficulty: 'club',
    tacticalTag: 'half-flush-cut',
  };
}

function buildYakuhaiTimingDrill(seedKey: string, rand: () => number): YakuhaiTimingDrill {
  for (let attempt = 0; attempt < 20; attempt++) {
    const bag = new DrillTileBag();
    const s1 = SUITS[Math.floor(rand() * 3)]!;
    const s2 = SUITS[(SUITS.indexOf(s1) + 1) % 3]!;
    const s3 = SUITS[(SUITS.indexOf(s1) + 2) % 3]!;
    const wantPeng = (attempt + Math.floor(rand() * 2)) % 2 === 0;

    let hand: Tile[] | null = null;
    let discardedTile: Tile | null = null;
    let discardFrom: Seat = 2;
    let rules: RuleConfig = { ...DEFAULT_RULES, faanMin: 1 };

    if (wantPeng) {
      // Strong dragon peng under faanMin: 1 advancing shanten into tenpai.
      const dragon = DRAGONS[Math.floor(rand() * DRAGONS.length)]!;
      const g1 = bag.takeSuitGroup(s1, rand);
      const g2 = bag.takeSuitGroup(s2, rand);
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
      }
    } else {
      // Disciplined pass under faanMin: 3 when left neighbor offers an off-suit non-yakuhai chi.
      const nonValueWinds: readonly Honor[] = ['S', 'W', 'N'];
      const offWind = nonValueWinds[Math.floor(rand() * nonValueWinds.length)]!;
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
      }
    }

    if (!hand || hand.length !== 13 || !discardedTile) continue;
    const sorted = sortHand(hand);
    const state = makeClaimState(sorted, discardedTile, discardFrom, rules);
    const rawLegal = legalClaimsFor(state, 0);
    const canHu = canScoredHu(state, 0, discardedTile);
    const legalClaims: Claim['kind'][] = canHu
      ? ['hu', ...rawLegal.filter((k) => k !== 'hu')]
      : rawLegal;
    if (legalClaims.length < 2) continue;

    const expectedKind = wantPeng ? 'peng' : 'pass';
    const probe = analyzeClaimDecision(state, 0, { kind: 'pass' });
    if (probe.bestClaim.kind !== expectedKind) continue;
    const analysis = analyzeClaimDecision(state, 0, probe.bestClaim);
    if (analysis.grade !== 'optimal') continue;
    const altClaim: Claim =
      probe.bestClaim.kind === 'pass'
        ? (probe.options.find((o) => o.claim.kind !== 'pass')?.claim ?? { kind: 'pass' })
        : { kind: 'pass' };
    if (altClaim.kind === probe.bestClaim.kind) continue;
    const altEval = analyzeClaimDecision(state, 0, altClaim);
    if (altEval.grade === 'optimal') continue;

    return {
      kind: 'claim-or-pass',
      category: 'yakuhai-timing',
      seedKey,
      prompt: `Opponent discarded ${tileLabel(discardedTile)} (${rules.faanMin}-faan minimum). Call or pass?`,
      hand: sorted,
      discardedTile,
      discardFrom,
      rules,
      legalClaims,
      optimalClaim: probe.bestClaim,
      analysis,
      explanation:
        probe.bestClaim.kind === 'peng'
          ? `Call Peng on ${tileLabel(discardedTile)} to lock a 1-faan yakuhai triplet and advance toward tenpai.`
          : `Pass on ${tileLabel(discardedTile)}: opening a non-yakuhai chi breaks your concealed hand under ${rules.faanMin}-faan minimum.`,
      difficulty: probe.bestClaim.kind === 'pass' ? 'master' : 'parlor',
      tacticalTag: probe.bestClaim.kind === 'peng' ? 'yakuhai-peng' : 'faan-discipline-pass',
    };
  }

  // Deterministic guaranteed fallback: strong dragon Z peng under faanMin: 1.
  const bag = new DrillTileBag();
  const hand = sortHand([
    bag.takeSuit('man', 1)!,
    bag.takeSuit('man', 2)!,
    bag.takeSuit('man', 3)!,
    bag.takeSuit('pin', 4)!,
    bag.takeSuit('pin', 5)!,
    bag.takeSuit('pin', 6)!,
    bag.takeSuit('sou', 4)!,
    bag.takeSuit('sou', 5)!,
    bag.takeSuit('pin', 8)!,
    bag.takeSuit('pin', 8)!,
    bag.takeHonor('Z')!,
    bag.takeHonor('Z')!,
    bag.takeSuit('man', 9)!,
  ]);
  const discardedTile = bag.takeHonor('Z')!;
  const rules: RuleConfig = { ...DEFAULT_RULES, faanMin: 1 };
  const state = makeClaimState(hand, discardedTile, 2, rules);
  const analysis = analyzeClaimDecision(state, 0, { kind: 'peng' });
  return {
    kind: 'claim-or-pass',
    category: 'yakuhai-timing',
    seedKey,
    prompt: `Opponent discarded ${tileLabel(discardedTile)} (1-faan minimum). Call or pass?`,
    hand,
    discardedTile,
    discardFrom: 2,
    rules,
    legalClaims: ['pass', 'peng'],
    optimalClaim: { kind: 'peng' },
    analysis,
    explanation: 'Call Peng on Z to secure a 1-faan dragon triplet and advance into tenpai.',
    difficulty: 'parlor',
    tacticalTag: 'yakuhai-peng',
  };
}

function buildSevenPairsDrill(seedKey: string, rand: () => number): DiscardDrill {
  for (let attempt = 0; attempt < 20; attempt++) {
    const bag = new DrillTileBag();
    const hand: Tile[] = [];
    const usedFaces = new Set<number>();

    // Pick 6 distinct non-adjacent faces as pairs (12 tiles) + 2 isolated singletons = 14 tiles.
    const candidates: Tile[] = [];
    for (const suit of SUITS) {
      for (const r of [1, 3, 5, 7, 9] as const) {
        candidates.push({ kind: 'suit', suit, rank: r, copy: 0 });
      }
    }
    for (const h of HONORS) {
      candidates.push({ kind: 'honor', honor: h, copy: 0 });
    }
    // Fisher-Yates shuffle deterministically with `rand`.
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = candidates[i]!;
      candidates[i] = candidates[j]!;
      candidates[j] = tmp;
    }

    let ok = true;
    for (let i = 0; i < 6; i++) {
      const c = candidates[i]!;
      const a = c.kind === 'suit' ? bag.takeSuit(c.suit, c.rank) : bag.takeHonor(c.honor);
      const b = c.kind === 'suit' ? bag.takeSuit(c.suit, c.rank) : bag.takeHonor(c.honor);
      if (!a || !b) {
        ok = false;
        break;
      }
      hand.push(a, b);
      usedFaces.add(faceKey(a));
    }
    const sA = candidates[6]!;
    const sB = candidates[7]!;
    const single1 = sA.kind === 'suit' ? bag.takeSuit(sA.suit, sA.rank) : bag.takeHonor(sA.honor);
    const single2 = sB.kind === 'suit' ? bag.takeSuit(sB.suit, sB.rank) : bag.takeHonor(sB.honor);
    if (!ok || !single1 || !single2) continue;
    hand.push(single1, single2);

    const sorted = sortHand(hand);
    if (shanten({ hand: sorted, allowSevenPairs: true }) < 0) continue;
    if (sevenPairsShanten(sorted) !== 0) continue;

    const ranked = rankDiscards({
      hand: sorted,
      allowSevenPairs: true,
      allowThirteenOrphans: false,
      yakuhai: { dealer: 0, prevailingWind: 'E', seat: 0 },
    });
    const best = ranked[0];
    if (!best || best.shanten !== 0) continue;

    // Optimal tiles must be singletons (never breaking any of the 6 pairs).
    const optimalTiles = ranked
      .filter((r) => r.shanten === 0 && r.ukeire === best.ukeire && !usedFaces.has(faceKey(r.tile)))
      .map((r) => r.tile);
    if (optimalTiles.length === 0) continue;

    const optNames = optimalTiles.map(tileLabel).join(' or ');
    return {
      kind: 'discard',
      category: 'seven-pairs',
      seedKey,
      prompt: 'Hold your six pairs intact — choose the discard that reaches 七對子 tenpai.',
      hand: sorted,
      optimalTiles,
      explanation: `Discard singleton ${optNames} to keep all 6 pairs and reach 七對子 tenpai (${best.ukeire} live copies).`,
      difficulty: optimalTiles.length === 1 ? 'parlor' : 'club',
      tacticalTag: 'seven-pairs-tenpai',
    };
  }

  // Deterministic guaranteed fallback.
  const bag = new DrillTileBag();
  const s1 = bag.takeSuit('man', 1)!;
  const s2 = bag.takeSuit('sou', 9)!;
  const hand = sortHand([
    bag.takeSuit('man', 3)!,
    bag.takeSuit('man', 3)!,
    bag.takeSuit('man', 7)!,
    bag.takeSuit('man', 7)!,
    bag.takeSuit('pin', 2)!,
    bag.takeSuit('pin', 2)!,
    bag.takeSuit('pin', 6)!,
    bag.takeSuit('pin', 6)!,
    bag.takeSuit('sou', 4)!,
    bag.takeSuit('sou', 4)!,
    bag.takeHonor('W')!,
    bag.takeHonor('W')!,
    s1,
    s2,
  ]);
  return {
    kind: 'discard',
    category: 'seven-pairs',
    seedKey,
    prompt: 'Hold your six pairs intact — choose the discard that reaches 七對子 tenpai.',
    hand,
    optimalTiles: [s1, s2],
    explanation: `Discard singleton ${tileLabel(s1)} or ${tileLabel(s2)} to reach 七對子 tenpai.`,
    difficulty: 'club',
    tacticalTag: 'seven-pairs-tenpai',
  };
}

function buildDefenseFoldingDrill(seedKey: string, rand: () => number): DiscardDrill {
  for (let attempt = 0; attempt < 20; attempt++) {
    const bag = new DrillTileBag();
    const threatSuit = SUITS[Math.floor(rand() * 3)]!;
    const safeSuit1 = SUITS[(SUITS.indexOf(threatSuit) + 1) % 3]!;
    const safeSuit2 = SUITS[(SUITS.indexOf(threatSuit) + 2) % 3]!;

    // Build 3 varied exposed melds in `threatSuit` (unmistakable flush threat) while leaving
    // live middle tiles available for the player's dangerous hand tiles.
    const lowChiStart = 1 + Math.floor(rand() * 2); // 123 or 234
    const highChiStart = 6 + Math.floor(rand() * 2); // 678 or 789
    const tripRank = ([1, 2, 8, 9] as const)[Math.floor(rand() * 4)]!;
    const m1 = [
      bag.takeSuit(threatSuit, lowChiStart),
      bag.takeSuit(threatSuit, lowChiStart + 1),
      bag.takeSuit(threatSuit, lowChiStart + 2),
    ];
    const m2 = [
      bag.takeSuit(threatSuit, highChiStart),
      bag.takeSuit(threatSuit, highChiStart + 1),
      bag.takeSuit(threatSuit, highChiStart + 2),
    ];
    const m3 = [
      bag.takeSuit(threatSuit, tripRank),
      bag.takeSuit(threatSuit, tripRank),
      bag.takeSuit(threatSuit, tripRank),
    ];
    if (m1.some((t) => !t) || m2.some((t) => !t) || m3.some((t) => !t)) continue;
    const opponentMelds: Meld[] = [
      { kind: 'chi', tiles: m1 as Tile[], from: 0 },
      { kind: 'chi', tiles: m2 as Tile[], from: 0 },
      { kind: 'peng', tiles: m3 as Tile[], from: 2 },
    ];

    // Pick a single 100% safe terminal genbutsu face shared between `opponentDiscards` and `hand`
    // so it is strictly the global lowest-danger tile against all 3 seats simultaneously.
    const genbutsuSuit = rand() < 0.5 ? safeSuit1 : safeSuit2;
    const otherSafeSuit = genbutsuSuit === safeSuit1 ? safeSuit2 : safeSuit1;
    const safeRanks = [1, 9] as const;
    const safeRank = safeRanks[Math.floor(rand() * safeRanks.length)]!;
    const genbutsuDiscard = bag.takeSuit(genbutsuSuit, safeRank);
    const genbutsuInHand = bag.takeSuit(genbutsuSuit, safeRank);
    if (!genbutsuDiscard || !genbutsuInHand) continue;

    // Additional opponent discards that will NOT appear in the player's hand so `genbutsuInHand`
    // remains the unique 100% safe genbutsu answer.
    const extraRanks: number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    for (let i = extraRanks.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = extraRanks[i]!;
      extraRanks[i] = extraRanks[j]!;
      extraRanks[j] = tmp;
    }
    const oppExtra1 = bag.takeSuit(otherSafeSuit, extraRanks[0]!);
    const oppExtra2 = bag.takeSuit(otherSafeSuit, extraRanks[1]!);
    if (!oppExtra1 || !oppExtra2) continue;
    const opponentDiscards = [genbutsuDiscard, oppExtra1, oppExtra2];
    const oppDiscardKeys = new Set(opponentDiscards.map(faceKey));

    // Player's disconnected >= 2-shanten hand: 1 safe genbutsu + 3 live threatSuit middle tiles
    // + 7 varied off-suit tiles + 3 honors = 14 tiles.
    const threatRanks = [3, 4, 5, 6, 7];
    for (let i = threatRanks.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = threatRanks[i]!;
      threatRanks[i] = threatRanks[j]!;
      threatRanks[j] = tmp;
    }
    const handTiles: Tile[] = [genbutsuInHand];
    let ok = true;
    for (let i = 0; i < 3; i++) {
      const t = bag.takeSuit(threatSuit, threatRanks[i]!);
      if (!t) {
        ok = false;
        break;
      }
      handTiles.push(t);
    }

    const genSuitPool = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter(
      (r) =>
        Math.abs(r - safeRank) >= 2 &&
        !oppDiscardKeys.has(faceKey({ kind: 'suit', suit: genbutsuSuit, rank: r as 1, copy: 0 })),
    );
    for (let i = genSuitPool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = genSuitPool[i]!;
      genSuitPool[i] = genSuitPool[j]!;
      genSuitPool[j] = tmp;
    }
    for (let i = 0; i < 3; i++) {
      const t = bag.takeSuit(genbutsuSuit, genSuitPool[i]!);
      if (!t || oppDiscardKeys.has(faceKey(t))) {
        ok = false;
        break;
      }
      handTiles.push(t);
    }

    // Avoid tiles in `otherSafeSuit` that are suji (`±3`) to opponent's extra discards so
    // `genbutsuInHand` remains unambiguously the safest tile in hand.
    const oppExtraRanks = new Set([extraRanks[0]!, extraRanks[1]!]);
    const otherSuitPool = extraRanks
      .slice(2)
      .filter((r) => !oppExtraRanks.has(r - 3) && !oppExtraRanks.has(r + 3));
    if (otherSuitPool.length < 4) continue;
    for (let i = 0; i < 4; i++) {
      const t = bag.takeSuit(otherSafeSuit, otherSuitPool[i]!);
      if (!t || oppDiscardKeys.has(faceKey(t))) {
        ok = false;
        break;
      }
      handTiles.push(t);
    }

    const honorPool = [...HONORS];
    for (let i = honorPool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = honorPool[i]!;
      honorPool[i] = honorPool[j]!;
      honorPool[j] = tmp;
    }
    for (let i = 0; i < 3; i++) {
      const t = bag.takeHonor(honorPool[i]!);
      if (!t) {
        ok = false;
        break;
      }
      handTiles.push(t);
    }

    if (!ok || handTiles.length !== 14) continue;
    const sorted = sortHand(handTiles);
    const handShanten = shanten({ hand: sorted });
    if (handShanten < 3) continue;

    return {
      kind: 'discard',
      category: 'defense-folding',
      seedKey,
      prompt: `Opponent shows 3 exposed ${threatSuit} melds late in the hand. Pick the 100% safe genbutsu discard to fold.`,
      hand: sorted,
      opponentMelds,
      opponentDiscards,
      optimalTiles: [genbutsuInHand],
      explanation: `Fold with ${tileLabel(genbutsuInHand)} (100% safe genbutsu already discarded by the threatening ${threatSuit}-flush opponent) instead of feeding live ${threatSuit} tiles.`,
      difficulty: handShanten === 3 ? 'parlor' : 'club',
      tacticalTag: 'genbutsu-fold',
    };
  }

  // Deterministic guaranteed fallback.
  const bag = new DrillTileBag();
  const threatSuit: Suit = 'man';
  const opponentMelds: Meld[] = [
    {
      kind: 'chi',
      tiles: [
        bag.takeSuit(threatSuit, 1)!,
        bag.takeSuit(threatSuit, 2)!,
        bag.takeSuit(threatSuit, 3)!,
      ],
      from: 0,
    },
    {
      kind: 'chi',
      tiles: [
        bag.takeSuit(threatSuit, 7)!,
        bag.takeSuit(threatSuit, 8)!,
        bag.takeSuit(threatSuit, 9)!,
      ],
      from: 0,
    },
    {
      kind: 'peng',
      tiles: [
        bag.takeSuit(threatSuit, 9)!,
        bag.takeSuit(threatSuit, 9)!,
        bag.takeSuit(threatSuit, 9)!,
      ],
      from: 2,
    },
  ];
  const genbutsuDiscard = bag.takeSuit('pin', 9)!;
  const genbutsuInHand = bag.takeSuit('pin', 9)!;
  const opponentDiscards = [genbutsuDiscard, bag.takeSuit('sou', 2)!];
  const hand = sortHand([
    genbutsuInHand,
    bag.takeSuit(threatSuit, 4)!,
    bag.takeSuit(threatSuit, 5)!,
    bag.takeSuit(threatSuit, 6)!,
    bag.takeSuit('pin', 3)!,
    bag.takeSuit('pin', 5)!,
    bag.takeSuit('pin', 7)!,
    bag.takeSuit('sou', 1)!,
    bag.takeSuit('sou', 4)!,
    bag.takeSuit('sou', 6)!,
    bag.takeSuit('sou', 9)!,
    bag.takeHonor('E')!,
    bag.takeHonor('S')!,
    bag.takeHonor('W')!,
  ]);
  return {
    kind: 'discard',
    category: 'defense-folding',
    seedKey,
    prompt: `Opponent shows 3 exposed ${threatSuit} melds late in the hand. Pick the 100% safe genbutsu discard to fold.`,
    hand,
    opponentMelds,
    opponentDiscards,
    optimalTiles: [genbutsuInHand],
    explanation: `Fold with ${tileLabel(genbutsuInHand)} (100% safe genbutsu already discarded by the threatening ${threatSuit}-flush opponent) instead of feeding live ${threatSuit} tiles.`,
    difficulty: 'club',
    tacticalTag: 'genbutsu-fold',
  };
}

function makeClaimState(
  hand: Tile[],
  discardedTile: Tile,
  discardFrom: Seat,
  rules: RuleConfig,
): GameState {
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
    wall: [
      { kind: 'suit', suit: 'sou', rank: 1, copy: 3 },
      { kind: 'suit', suit: 'pin', rank: 9, copy: 3 },
    ],
    deadWall: [{ kind: 'honor', honor: 'N', copy: 3 }],
    discards: { 0: [], 1: [], 2: [], 3: [] },
  };
}

function fnv1a32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
