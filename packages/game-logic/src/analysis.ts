import type { Event } from './actions-types.js';
import { canScoredHu, chiOptions, legalClaimsFor } from './claims.js';
import { type TenpaiGrade, type TenpaiQualityGrade, gradeTenpaiHand } from './coaching.js';
import {
  type TileDangerAssessment,
  createDangerEvaluationCache,
  dangerContextFromState,
  evaluateTileDangerWithCache,
} from './danger.js';
import { type Meld, removeFirstFace } from './hand.js';
import {
  ALL_FACES,
  type DiscardScore,
  isYakuhaiFace,
  rankDiscards,
  ukeire,
  waitTiles,
  yakuhaiPairCount,
} from './heuristic.js';
import {
  type WaitShapeInfo,
  type WaitShapeKind,
  classifyWaitShape,
  tenpaiWaitBreakdown,
} from './scoring-tenpai.js';
import { shanten, specialShapeOptionsFromRules } from './shanten.js';
import {
  type Claim,
  DEFAULT_RULES,
  type GameState,
  type RuleConfig,
  SEATS,
  type Seat,
  seatWindFor,
} from './state.js';
import { type Suit, type Tile, faceKey, sameFace, sortHand, tileLabel } from './tiles.js';

export type DecisionGrade = 'optimal' | 'good' | 'inaccuracy' | 'mistake';

export type DecisionReason =
  | 'optimal-efficiency'
  | 'preserves-tenpai'
  | 'breaks-tenpai'
  | 'increases-shanten'
  | 'drops-live-waits'
  | 'dead-wait'
  | 'unscorable-tenpai'
  | 'breaks-yakuhai-pair'
  | 'breaks-flush';

export type ClaimDecisionReason =
  | 'takes-win'
  | 'missed-win'
  | 'improves-shanten'
  | 'improves-waits'
  | 'worsens-shanten'
  | 'opens-into-low-faan'
  | 'dead-wait'
  | 'disciplined-pass'
  | 'missed-strong-claim';

export interface DiscardAnalysis {
  seat: Seat;
  actualDiscard: Tile;
  /** All distinct tile faces tied for the best discard (lowest shanten, highest live ukeire). */
  bestDiscards: Tile[];
  /** Full discard ranking with live-copy ukeire populated for competitive & actual candidates. */
  ranked: DiscardScore[];
  actualScore: DiscardScore;
  bestScore: DiscardScore;
  /** 1-indexed rank of `actualDiscard` (ties for optimal share rank 1). */
  actualRank: number;
  /** `actualScore.shanten - bestScore.shanten` (0 = optimal shanten; >0 = worsened). */
  shantenDelta: number;
  /** `bestScore.ukeire - actualScore.ukeire` (0 = equal live copies; >0 = lost live waits). */
  ukeireDelta: number;
  grade: DecisionGrade;
  reasons: DecisionReason[];
}

export interface ClaimOptionScore {
  claim: Claim;
  shanten: number;
  ukeire: number;
  utility: number;
  fitsFaanStrategy: boolean;
}

export interface ClaimAnalysis {
  seat: Seat;
  discardedTile: Tile;
  actualClaim: Claim;
  bestClaim: Claim;
  options: ClaimOptionScore[];
  grade: DecisionGrade;
  reasons: ClaimDecisionReason[];
}

export interface ClaimOutcomeSnapshot {
  action: Claim;
  /** Resulting shanten (`-1` for winning `hu`, `0` for tenpai, `>= 1` otherwise). */
  shanten: number;
  /** Remaining live accepting copies after the action (and best follow-up discard for `chi`/`peng`). */
  ukeire: number;
  /** Optimal follow-up discard for `chi`/`peng`, or `null` for `pass`/`gang`/`hu`. */
  bestDiscard: Tile | null;
  /** Tenpai quality grade via `gradeTenpaiHand` when `shanten === 0`, or `null` otherwise. */
  tenpaiGrade: TenpaiQualityGrade | null;
  /** True when `seat` has no open claimed melds (concealed gangs keep the hand concealed). */
  isConcealed: boolean;
  /** True when the resulting hand stays compatible with `state.rules.faanMin`. */
  fitsFaanStrategy: boolean;
}

export interface ClaimComparisonReport {
  seat: Seat;
  discardedTile: Tile;
  chosen: ClaimOutcomeSnapshot;
  optimal: ClaimOutcomeSnapshot;
  /** True when `chosenAction` and `optimalAction` represent the same claim. */
  isSameAction: boolean;
  /** `optimal.shanten - chosen.shanten` (`< 0` means optimal achieves better/lower shanten). */
  shantenDelta: number;
  /** `optimal.ukeire - chosen.ukeire` (`> 0` means optimal keeps more live accepting copies). */
  ukeireDelta: number;
  /** Deterministic human-readable explanations of why `optimal` outperforms `chosen`. */
  reasons: string[];
}

export interface ReplayFrameLike {
  seq: number;
  state: GameState;
  events: readonly Event[];
}

export interface TrajectoryDecision {
  seq: number;
  analysis: DiscardAnalysis;
}

export interface TrajectoryClaimDecision {
  seq: number;
  analysis: ClaimAnalysis;
}

export interface KeyMoment {
  seq: number;
  kind: 'discard-mistake' | 'claim-mistake' | 'tenpai-reached';
  grade: DecisionGrade;
  summary: string;
}

export interface TrajectoryOptions {
  /** When true, also analyze non-trivial claim windows for `seat`. Defaults to `false`. */
  includeClaims?: boolean;
}

export interface HandTrajectorySummary {
  seat: Seat;
  decisions: TrajectoryDecision[];
  /** Populated when `options.includeClaims === true`; empty array otherwise. */
  claimDecisions: TrajectoryClaimDecision[];
  counts: Record<DecisionGrade, number>;
  /** Weighted 0..100 accuracy score (`optimal=1`, `good=0.75`, `inaccuracy=0.35`, `mistake=0`). */
  accuracyPct: number;
  /** All `'mistake'` discard decisions ordered worst-first (`shantenDelta` desc, `ukeireDelta` desc). */
  blunders: TrajectoryDecision[];
  /** Top replay jump-to moments (worst mistakes & first tenpai pivot). */
  keyMoments: KeyMoment[];
}

/**
 * Analyze a single discard decision against the live table state (prior to
 * the discard committing). Uses `rankDiscards` with live-copy `ukeire`
 * discounted by all publicly visible discards and exposed melds.
 */
export function analyzeDiscardDecision(
  state: GameState,
  seat: Seat,
  actualDiscard: Tile,
): DiscardAnalysis {
  const hand = state.hands[seat];
  if (hand.length === 0) {
    throw new Error('analyzeDiscardDecision: seat hand is empty');
  }
  const exposedMelds = state.melds[seat].length;
  const special = specialShapeOptionsFromRules(state.rules);
  const visible = collectPublicVisibleTiles(state, seat);
  const discardCounts = buildDiscardCounts(state);

  const ranked = rankDiscards({
    hand,
    exposedMelds,
    ...special,
    yakuhai: {
      dealer: state.dealer,
      prevailingWind: state.prevailingWind,
      seat,
    },
    visible,
    safety: (face) => discardCounts[faceKey(face)]!,
  });

  // Under `faanMin > 0`, verify live tenpai discards actually have at least one
  // live wait that meets `faanMin` so an unscorable 0-faan tenpai cannot
  // outrank a `faanMin`-qualifying tenpai or a live 1-shanten pivot.
  const tenpaiQualifies = new Map<number, boolean>();
  if (state.rules.faanMin > 0) {
    let anyTenpai = false;
    let anyQualifyingTenpai = false;
    let anyUnscorableTenpai = false;
    for (const r of ranked) {
      if (r.shanten === 0 && r.ukeire > 0) {
        anyTenpai = true;
        const postHand = removeFirstFace(hand, r.tile);
        const qualifies = hasQualifyingLiveTenpaiWait(state, seat, postHand);
        tenpaiQualifies.set(faceKey(r.tile), qualifies);
        if (qualifies) anyQualifyingTenpai = true;
        else anyUnscorableTenpai = true;
      }
    }
    if (anyTenpai && anyUnscorableTenpai) {
      if (!anyQualifyingTenpai) {
        for (let i = 0; i < ranked.length; i++) {
          const r = ranked[i]!;
          if (r.shanten === 1 && r.ukeire === 0) {
            const postHand = removeFirstFace(hand, r.tile);
            ranked[i] = {
              ...r,
              ukeire: ukeire({ hand: postHand, exposedMelds, ...special, visible }),
            };
          }
        }
      }
      ranked.sort((a, b) => compareFaanAwareDiscardScore(a, b, tenpaiQualifies));
    }
  }

  const bestScore = ranked[0]!;
  const actualIdx = ranked.findIndex((r) => sameFace(r.tile, actualDiscard));
  if (actualIdx < 0) {
    throw new Error('analyzeDiscardDecision: actualDiscard not found in seat hand');
  }

  // Ensure the actual discard has its exact live-copy ukeire computed even if
  // it had worse shanten than minShanten (where `rankDiscards` leaves ukeire=0).
  const rawActual = ranked[actualIdx]!;
  let actualScore = rawActual;
  if (rawActual.shanten !== bestScore.shanten && rawActual.ukeire === 0) {
    const remainingAfterActual = removeFirstFace(hand, actualDiscard);
    const exactUkeire = ukeire({
      hand: remainingAfterActual,
      exposedMelds,
      ...special,
      visible,
    });
    actualScore = { ...rawActual, ukeire: exactUkeire };
    ranked[actualIdx] = actualScore;
  }

  const bestQualifies = tenpaiQualifies.get(faceKey(bestScore.tile)) ?? true;
  const actualQualifies = tenpaiQualifies.get(faceKey(actualScore.tile)) ?? true;

  const bestDiscards = ranked
    .filter(
      (r) =>
        r.shanten === bestScore.shanten &&
        r.ukeire === bestScore.ukeire &&
        (tenpaiQualifies.get(faceKey(r.tile)) ?? true) === bestQualifies,
    )
    .map((r) => r.tile);

  const shantenDelta = actualScore.shanten - bestScore.shanten;
  const ukeireDelta = bestScore.ukeire - actualScore.ukeire;
  const walkedIntoDeadWait = actualScore.ukeire === 0 && bestScore.ukeire > 0;
  const walkedIntoUnscorableTenpai =
    state.rules.faanMin > 0 &&
    actualScore.shanten === 0 &&
    actualScore.ukeire > 0 &&
    !actualQualifies &&
    (bestScore.shanten !== 0 || bestQualifies);
  const isTiedOptimal =
    shantenDelta === 0 && ukeireDelta === 0 && !walkedIntoDeadWait && !walkedIntoUnscorableTenpai;
  const actualRank = isTiedOptimal ? 1 : actualIdx + 1;

  let grade: DecisionGrade;
  if (shantenDelta > 0 || walkedIntoDeadWait || walkedIntoUnscorableTenpai) {
    grade = 'mistake';
  } else if (ukeireDelta <= 0) {
    grade = 'optimal';
  } else if (ukeireDelta <= 2) {
    grade = 'good';
  } else {
    grade = 'inaccuracy';
  }

  const reasons: DecisionReason[] = [];
  if (bestScore.shanten === 0 && bestQualifies && actualScore.shanten > 0) {
    reasons.push('breaks-tenpai');
  } else if (
    bestScore.shanten === 0 &&
    actualScore.shanten === 0 &&
    actualScore.ukeire > 0 &&
    !walkedIntoUnscorableTenpai
  ) {
    reasons.push('preserves-tenpai');
  }
  if (shantenDelta > 0) reasons.push('increases-shanten');
  if (walkedIntoDeadWait) reasons.push('dead-wait');
  if (walkedIntoUnscorableTenpai) reasons.push('unscorable-tenpai');
  if (shantenDelta === 0 && ukeireDelta > 0 && !walkedIntoUnscorableTenpai) {
    reasons.push('drops-live-waits');
  }
  if (actualScore.yakuhaiPairs < bestScore.yakuhaiPairs) {
    reasons.push('breaks-yakuhai-pair');
  }
  if (brokeFlushConcentration(hand, actualDiscard, bestScore.tile)) {
    reasons.push('breaks-flush');
  }
  if (grade === 'optimal' && !reasons.includes('preserves-tenpai')) {
    reasons.push('optimal-efficiency');
  }

  return {
    seat,
    actualDiscard,
    bestDiscards,
    ranked,
    actualScore,
    bestScore,
    actualRank,
    shantenDelta,
    ukeireDelta,
    grade,
    reasons,
  };
}

export type DiscardComparisonReason =
  | 'identical-face'
  | 'avoids-dead-wait'
  | 'better-shanten'
  | 'meets-faan-min'
  | 'more-live-waits'
  | 'better-wait-shape'
  | 'safer-discard'
  | 'keeps-yakuhai-pair';

export interface DiscardCandidateMetrics {
  tile: Tile;
  shanten: number;
  ukeire: number;
  waits: Tile[];
  waitShape: WaitShapeInfo | null;
  danger: TileDangerAssessment;
  /** True when tenpai has >= 1 live wait meeting `state.rules.faanMin`, or `null` if not tenpai. */
  meetsFaanMin: boolean | null;
  yakuhaiPairs: number;
  /** Percentage (`0..100`, 1 decimal) of drawing an improving/winning tile on the next turn. */
  nextDrawImprovePct?: number;
}

export interface ImprovingDrawFace {
  face: Tile;
  /** Remaining unseen copies of `face` out of 4 (`0` when all 4 copies are already visible). */
  remainingCopies: number;
  /** Resulting shanten immediately after drawing `face` (`-1` means winning draw). */
  nextShanten: number;
  /** Best follow-up live ukeire after drawing `face` and discarding optimally (`0` if `nextShanten === -1`). */
  nextUkeire: number;
}

export interface DiscardOutcomeSimulation {
  seat: Seat;
  discardTile: Tile;
  /** Resulting shanten of `seat`'s hand after discarding `discardTile`. */
  shanten: number;
  /** Distinct tile faces that strictly reduce shanten (or win if tenpai), sorted by `nextShanten` asc then `remainingCopies` desc. */
  improvingFaces: ImprovingDrawFace[];
  /** Sum of live `remainingCopies` across all `improvingFaces`. */
  totalImprovingCopies: number;
  /** Total unseen tiles remaining across wall and hidden hands (`136 - visibleCount`, respecting concealed-gang fog-of-war). */
  totalUnseenTiles: number;
  /** Percentage (`0..100`, rounded to 1 decimal) of drawing an improving/winning tile next turn. */
  improvePct: number;
}

export interface DiscardComparisonResult {
  seat: Seat;
  a: DiscardCandidateMetrics;
  b: DiscardCandidateMetrics;
  /** `a.shanten - b.shanten` (`< 0` means `a` has better/lower shanten). */
  shantenDelta: number;
  /** `a.ukeire - b.ukeire` (`> 0` means `a` keeps more live accepting tiles). */
  ukeireDelta: number;
  /** `a.danger.score - b.danger.score` (`< 0` means `a` is safer to discard). */
  dangerScoreDelta: number;
  preferred: 'a' | 'b' | 'tie';
  reasons: DiscardComparisonReason[];
}

const WAIT_SHAPE_RANK: Readonly<Record<WaitShapeKind, number>> = {
  multi: 6,
  ryanmen: 5,
  'seven-pairs': 4,
  'thirteen-orphans': 4,
  shanpon: 3,
  tanki: 2,
  kanchan: 1,
  penchan: 0,
};

/**
 * Compare two candidate discards (`tileA` vs `tileB`) side-by-side from `seat`'s
 * hand across shanten, live ukeire, tenpai waits & wait shape, `faanMin`
 * scorable-wait status, deal-in danger (`assessTileDanger`), and yakuhai pair
 * retention. Copy-safe (`faceKey`/`sameFace`).
 */
export function compareDiscardCandidates(
  state: GameState,
  seat: Seat,
  tileA: Tile,
  tileB: Tile,
): DiscardComparisonResult {
  const hand = state.hands[seat];
  if (hand.length === 0) {
    throw new Error('compareDiscardCandidates: seat hand is empty');
  }
  if (!hand.some((t) => sameFace(t, tileA))) {
    throw new Error('compareDiscardCandidates: tileA not found in seat hand');
  }
  if (!hand.some((t) => sameFace(t, tileB))) {
    throw new Error('compareDiscardCandidates: tileB not found in seat hand');
  }

  const exposedMelds = state.melds[seat].length;
  const special = specialShapeOptionsFromRules(state.rules);
  const visible = collectPublicVisibleTiles(state, seat);
  const yakuhai = {
    dealer: state.dealer,
    prevailingWind: state.prevailingWind,
    seat,
  };
  const dangerCtx = dangerContextFromState(state, seat);
  const dangerCache = createDangerEvaluationCache(dangerCtx);
  const seenCounts = new Uint8Array(34);
  for (const t of hand) seenCounts[faceKey(t)]!++;
  for (const t of visible) seenCounts[faceKey(t)]!++;
  let totalUnseenTiles = 0;
  for (let k = 0; k < 34; k++) {
    totalUnseenTiles += Math.max(0, 4 - seenCounts[k]!);
  }

  const evalCandidate = (tile: Tile): DiscardCandidateMetrics => {
    const remaining = removeFirstFace(hand, tile);
    const sh = shanten({ hand: remaining, exposedMelds, ...special });
    const uk = ukeire({ hand: remaining, exposedMelds, ...special, visible });
    const liveImprovingAfterDiscard = ukeire({
      hand: remaining,
      exposedMelds,
      ...special,
      visible: [...visible, tile],
    });
    const nextDrawImprovePct =
      totalUnseenTiles === 0
        ? 0
        : Math.round((liveImprovingAfterDiscard / totalUnseenTiles) * 1000) / 10;
    const waits = sh === 0 ? waitTiles({ hand: remaining, exposedMelds, ...special }) : [];
    const waitShape =
      sh === 0 ? classifyWaitShape({ hand: remaining, exposedMelds, ...special }) : null;
    const danger = evaluateTileDangerWithCache(tile, dangerCtx, dangerCache);
    const meetsFaanMin =
      sh === 0
        ? state.rules.faanMin === 0
          ? uk > 0
          : hasQualifyingLiveTenpaiWait(state, seat, remaining)
        : null;
    return {
      tile,
      shanten: sh,
      ukeire: uk,
      waits,
      waitShape,
      danger,
      meetsFaanMin,
      yakuhaiPairs: yakuhaiPairCount(remaining, yakuhai),
      nextDrawImprovePct,
    };
  };

  const a = evalCandidate(tileA);
  const b = evalCandidate(tileB);
  const shantenDelta = a.shanten - b.shanten;
  const ukeireDelta = a.ukeire - b.ukeire;
  const dangerScoreDelta = a.danger.score - b.danger.score;

  if (sameFace(tileA, tileB)) {
    return {
      seat,
      a,
      b,
      shantenDelta: 0,
      ukeireDelta: 0,
      dangerScoreDelta: 0,
      preferred: 'tie',
      reasons: ['identical-face'],
    };
  }

  const reasons: DiscardComparisonReason[] = [];
  let preferred: 'a' | 'b' | 'tie' = 'tie';

  const aDead = a.shanten >= 0 && a.ukeire === 0;
  const bDead = b.shanten >= 0 && b.ukeire === 0;
  const aUnscorable = state.rules.faanMin > 0 && a.shanten === 0 && a.meetsFaanMin === false;
  const bUnscorable = state.rules.faanMin > 0 && b.shanten === 0 && b.meetsFaanMin === false;

  if (aDead !== bDead) {
    preferred = aDead ? 'b' : 'a';
    reasons.push('avoids-dead-wait');
  } else if (aUnscorable !== bUnscorable) {
    preferred = aUnscorable ? 'b' : 'a';
    reasons.push('meets-faan-min');
  } else if (a.shanten !== b.shanten) {
    preferred = a.shanten < b.shanten ? 'a' : 'b';
    reasons.push('better-shanten');
  } else if (a.ukeire !== b.ukeire) {
    preferred = a.ukeire > b.ukeire ? 'a' : 'b';
    reasons.push('more-live-waits');
  } else if (
    a.waitShape &&
    b.waitShape &&
    WAIT_SHAPE_RANK[a.waitShape.kind] !== WAIT_SHAPE_RANK[b.waitShape.kind]
  ) {
    preferred = WAIT_SHAPE_RANK[a.waitShape.kind] > WAIT_SHAPE_RANK[b.waitShape.kind] ? 'a' : 'b';
    reasons.push('better-wait-shape');
  } else if (a.danger.score !== b.danger.score) {
    preferred = a.danger.score < b.danger.score ? 'a' : 'b';
    reasons.push('safer-discard');
  } else if (a.yakuhaiPairs !== b.yakuhaiPairs) {
    preferred = a.yakuhaiPairs > b.yakuhaiPairs ? 'a' : 'b';
    reasons.push('keeps-yakuhai-pair');
  }

  // Append supporting advantages for the preferred discard (without duplicating primary reason).
  if (preferred !== 'tie') {
    const win = preferred === 'a' ? a : b;
    const lose = preferred === 'a' ? b : a;
    if (win.shanten < lose.shanten && !reasons.includes('better-shanten')) {
      reasons.push('better-shanten');
    }
    if (win.ukeire > lose.ukeire && !reasons.includes('more-live-waits')) {
      reasons.push('more-live-waits');
    }
    if (win.danger.score < lose.danger.score && !reasons.includes('safer-discard')) {
      reasons.push('safer-discard');
    }
    if (win.yakuhaiPairs > lose.yakuhaiPairs && !reasons.includes('keeps-yakuhai-pair')) {
      reasons.push('keeps-yakuhai-pair');
    }
  }

  return {
    seat,
    a,
    b,
    shantenDelta,
    ukeireDelta,
    dangerScoreDelta,
    preferred,
    reasons,
  };
}

/**
 * Simulate the exact next-draw improvement distribution after `seat` discards
 * `discardTile` from their active hand. Evaluates all 34 tile faces against
 * public visible tiles, `seat`'s own hand, and concealed-gang fog-of-war
 * (copy-safe via `faceKey`/`sameFace`).
 */
export function simulateDiscardOutcome(
  state: GameState,
  seat: Seat,
  discardTile: Tile,
): DiscardOutcomeSimulation {
  const hand = state.hands[seat];
  if (hand.length === 0) {
    throw new Error('simulateDiscardOutcome: seat hand is empty');
  }
  if (!hand.some((t) => sameFace(t, discardTile))) {
    throw new Error('simulateDiscardOutcome: discardTile not found in seat hand');
  }

  const exposedMelds = state.melds[seat].length;
  const special = specialShapeOptionsFromRules(state.rules);
  const publicVisible = collectPublicVisibleTiles(state, seat);
  const remaining = removeFirstFace(hand, discardTile);
  const baseShanten = shanten({ hand: remaining, exposedMelds, ...special });

  const seenCounts = new Uint8Array(34);
  for (const t of hand) seenCounts[faceKey(t)]!++;
  for (const t of publicVisible) seenCounts[faceKey(t)]!++;

  const remainingCounts = new Uint8Array(34);
  for (const t of remaining) remainingCounts[faceKey(t)]!++;

  let totalUnseenTiles = 0;
  for (let k = 0; k < 34; k++) {
    totalUnseenTiles += Math.max(0, 4 - seenCounts[k]!);
  }

  const improvingFaces: ImprovingDrawFace[] = [];
  if (baseShanten >= 0) {
    const yakuhai = {
      dealer: state.dealer,
      prevailingWind: state.prevailingWind,
      seat,
    };
    const visibleAfterDiscard = [...publicVisible, discardTile];
    const testHand = [...remaining, ALL_FACES[0]!];
    const lastIdx = remaining.length;

    for (let k = 0; k < ALL_FACES.length; k++) {
      if (remainingCounts[k]! >= 4) continue;
      const face = ALL_FACES[k]!;
      testHand[lastIdx] = face;
      const nextShanten = shanten({ hand: testHand, exposedMelds, ...special });
      if (nextShanten >= baseShanten) continue;

      const remainingCopies = Math.max(0, 4 - seenCounts[k]!);
      let nextUkeire = 0;
      if (nextShanten >= 0) {
        const rankedNext = rankDiscards({
          hand: testHand,
          exposedMelds,
          ...special,
          yakuhai,
          visible: visibleAfterDiscard,
        });
        for (const r of rankedNext) {
          if (r.shanten === nextShanten && r.ukeire > nextUkeire) {
            nextUkeire = r.ukeire;
          }
        }
      }

      improvingFaces.push({
        face,
        remainingCopies,
        nextShanten,
        nextUkeire,
      });
    }
  }

  improvingFaces.sort((a, b) => {
    if (a.nextShanten !== b.nextShanten) return a.nextShanten - b.nextShanten;
    if (b.remainingCopies !== a.remainingCopies) return b.remainingCopies - a.remainingCopies;
    if (b.nextUkeire !== a.nextUkeire) return b.nextUkeire - a.nextUkeire;
    return faceKey(a.face) - faceKey(b.face);
  });

  let totalImprovingCopies = 0;
  for (const entry of improvingFaces) {
    totalImprovingCopies += entry.remainingCopies;
  }

  const improvePct =
    totalUnseenTiles === 0 ? 0 : Math.round((totalImprovingCopies / totalUnseenTiles) * 1000) / 10;

  return {
    seat,
    discardTile,
    shanten: baseShanten,
    improvingFaces,
    totalImprovingCopies,
    totalUnseenTiles,
    improvePct,
  };
}

/**
 * Analyze a claim decision (`chi` / `peng` / `gang` / `hu` / `pass`) made by
 * `seat` during an `awaitingClaims` window.
 */
export function analyzeClaimDecision(
  state: GameState,
  seat: Seat,
  actualClaim: Claim,
): ClaimAnalysis {
  if (state.phase !== 'awaitingClaims' || !state.lastDiscard || state.lastDiscard.from === seat) {
    throw new Error('analyzeClaimDecision: state must be in awaitingClaims for another seat');
  }

  const discardedTile = state.lastDiscard.tile;
  const hand = state.hands[seat];
  const exposed = state.melds[seat].length;
  const special = specialShapeOptionsFromRules(state.rules);
  const visible = collectPublicVisibleTiles(state, seat);
  const yakuhai = {
    dealer: state.dealer,
    prevailingWind: state.prevailingWind,
    seat,
  };
  const legal = legalClaimsFor(state, seat);

  const passShanten = shanten({ hand, exposedMelds: exposed, ...special });
  const passUkeire = ukeire({ hand, exposedMelds: exposed, ...special, visible });
  const passOption: ClaimOptionScore = {
    claim: { kind: 'pass' },
    shanten: passShanten,
    ukeire: passUkeire,
    // Modest bonus for preserving a concealed hand when no claim strictly helps.
    utility: -passShanten * 30 + Math.min(passUkeire, 24) * 1.2 + (exposed === 0 ? 4 : 0),
    fitsFaanStrategy: true,
  };

  // Immediate win check (`hu`).
  if (canScoredHu(state, seat, discardedTile)) {
    const huOption: ClaimOptionScore = {
      claim: { kind: 'hu' },
      shanten: -1,
      ukeire: 0,
      utility: 1_000,
      fitsFaanStrategy: true,
    };
    const options = [huOption, passOption];
    if (actualClaim.kind === 'hu') {
      return {
        seat,
        discardedTile,
        actualClaim,
        bestClaim: { kind: 'hu' },
        options,
        grade: 'optimal',
        reasons: ['takes-win'],
      };
    }
    return {
      seat,
      discardedTile,
      actualClaim,
      bestClaim: { kind: 'hu' },
      options,
      grade: 'mistake',
      reasons: ['missed-win'],
    };
  }

  const options: ClaimOptionScore[] = [passOption];

  if (legal.includes('gang') && state.deadWall.length > 0) {
    const after = removeFirstFace(
      removeFirstFace(removeFirstFace(hand, discardedTile), discardedTile),
      discardedTile,
    );
    const sh = shanten({ hand: after, exposedMelds: exposed + 1, ...special });
    const uk = ukeire({ hand: after, exposedMelds: exposed + 1, ...special, visible });
    const fits = claimFitsFaanTarget(state, seat, 'gang', discardedTile, after);
    const deadPenalty = sh >= 0 && uk === 0 ? -40 : 0;
    const yakuhaiBonus = isYakuhaiFace(discardedTile, yakuhai) ? 10 : 0;
    options.push({
      claim: { kind: 'gang' },
      shanten: sh,
      ukeire: uk,
      utility:
        -sh * 30 + Math.min(uk, 24) * 1.2 + yakuhaiBonus + 2 + (fits ? 0 : -24) + deadPenalty,
      fitsFaanStrategy: fits,
    });
  }

  if (legal.includes('peng')) {
    const after = removeFirstFace(removeFirstFace(hand, discardedTile), discardedTile);
    const ranked = rankDiscards({
      hand: after,
      exposedMelds: exposed + 1,
      ...special,
      yakuhai,
      visible,
    });
    const top = ranked[0];
    if (top) {
      const afterDiscard = removeFirstFace(after, top.tile);
      const fits = claimFitsFaanTarget(state, seat, 'peng', discardedTile, afterDiscard);
      const deadPenalty = top.shanten >= 0 && top.ukeire === 0 ? -40 : 0;
      const yakuhaiBonus = isYakuhaiFace(discardedTile, yakuhai) ? 10 : 0;
      options.push({
        claim: { kind: 'peng' },
        shanten: top.shanten,
        ukeire: top.ukeire,
        utility:
          -top.shanten * 30 +
          Math.min(top.ukeire, 24) * 1.2 +
          yakuhaiBonus +
          (fits ? 0 : -24) +
          deadPenalty,
        fitsFaanStrategy: fits,
      });
    }
  }

  if (legal.includes('chi')) {
    for (const [a, b] of chiOptions(hand, discardedTile)) {
      const after = removeFirstFace(removeFirstFace(hand, a), b);
      const ranked = rankDiscards({
        hand: after,
        exposedMelds: exposed + 1,
        ...special,
        yakuhai,
        visible,
      });
      const top = ranked[0];
      if (!top) continue;
      const afterDiscard = removeFirstFace(after, top.tile);
      const fits = claimFitsFaanTarget(state, seat, 'chi', discardedTile, afterDiscard);
      const deadPenalty = top.shanten >= 0 && top.ukeire === 0 ? -40 : 0;
      options.push({
        claim: { kind: 'chi', with: [a, b] },
        shanten: top.shanten,
        ukeire: top.ukeire,
        utility:
          -top.shanten * 30 + Math.min(top.ukeire, 24) * 1.2 + (fits ? 0 : -26) + deadPenalty,
        fitsFaanStrategy: fits,
      });
    }
  }

  options.sort((a, b) => b.utility - a.utility);
  const bestOpt = options[0]!;
  const actualOpt =
    options.find((o) => claimsMatch(o.claim, actualClaim)) ??
    options.find((o) => o.claim.kind === actualClaim.kind) ??
    passOption;

  const gap = bestOpt.utility - actualOpt.utility;
  const reasons: ClaimDecisionReason[] = [];
  let grade: DecisionGrade;

  if (actualClaim.kind === 'pass') {
    if (bestOpt.claim.kind === 'pass' || gap <= 4) {
      grade = 'optimal';
      reasons.push('disciplined-pass');
    } else if (gap <= 14) {
      grade = 'good';
      reasons.push('disciplined-pass');
    } else if (gap <= 28) {
      grade = 'inaccuracy';
      reasons.push('missed-strong-claim');
    } else {
      grade = 'mistake';
      reasons.push('missed-strong-claim');
    }
  } else {
    const deadWait = actualOpt.shanten >= 0 && actualOpt.ukeire === 0 && passUkeire > 0;
    const worsensShanten = actualOpt.shanten > passShanten;
    if (deadWait) reasons.push('dead-wait');
    if (worsensShanten) reasons.push('worsens-shanten');
    if (!actualOpt.fitsFaanStrategy) reasons.push('opens-into-low-faan');

    if (deadWait || worsensShanten) {
      grade = 'mistake';
    } else if (!actualOpt.fitsFaanStrategy) {
      grade = gap >= 18 ? 'mistake' : 'inaccuracy';
    } else if (gap <= 2) {
      grade = 'optimal';
      reasons.push(actualOpt.shanten < passShanten ? 'improves-shanten' : 'improves-waits');
    } else if (gap <= 10) {
      grade = 'good';
      reasons.push(actualOpt.shanten < passShanten ? 'improves-shanten' : 'improves-waits');
    } else {
      grade = 'inaccuracy';
    }
  }

  return {
    seat,
    discardedTile,
    actualClaim,
    bestClaim: bestOpt.claim,
    options,
    grade,
    reasons,
  };
}

const TENPAI_GRADE_RANK: Readonly<Record<TenpaiGrade, number>> = {
  dead: 0,
  weak: 1,
  playable: 2,
  strong: 3,
  elite: 4,
};

/**
 * Fog-of-war-safe side-by-side comparison between a `chosenAction` and an
 * `optimalAction` (`pass` / `chi` / `peng` / `gang` / `hu`) on `discardedTile`
 * for `seat`. Never inspects hidden wall tiles, opponents' hands, or opponents'
 * concealed gangs.
 */
export function compareClaimDecision(
  state: GameState,
  seat: Seat,
  discardedTile: Tile,
  chosenAction: Claim,
  optimalAction: Claim,
): ClaimComparisonReport {
  const chosen = evaluateClaimSnapshot(state, seat, discardedTile, chosenAction);
  const isSameAction = claimsMatch(chosenAction, optimalAction);
  const optimal = isSameAction
    ? chosen
    : evaluateClaimSnapshot(state, seat, discardedTile, optimalAction);

  const shantenDelta = optimal.shanten - chosen.shanten;
  const ukeireDelta = optimal.ukeire - chosen.ukeire;
  const reasons: string[] = [];

  if (isSameAction) {
    reasons.push('Matches the optimal claim decision.');
  } else {
    if (optimal.action.kind === 'hu') {
      reasons.push('Takes an immediate winning hand (Hu) instead of passing up the win.');
    }

    if (chosen.tenpaiGrade?.grade === 'dead' && optimal.tenpaiGrade?.grade !== 'dead') {
      if (chosen.tenpaiGrade.reasons.includes('below-faan-min')) {
        reasons.push(
          `Avoids opening into an unscorable tenpai trap below the ${state.rules.faanMin}-faan minimum.`,
        );
      } else {
        reasons.push('Avoids locking into a dead tenpai with 0 live winning tiles remaining.');
      }
    }

    if (optimal.shanten === 0 && optimal.tenpaiGrade && optimal.tenpaiGrade.grade !== 'dead') {
      if (chosen.shanten > 0) {
        reasons.push(
          `Enters ${optimal.tenpaiGrade.grade} tenpai (${optimal.tenpaiGrade.scorableLiveCopies} live outs) instead of staying ${chosen.shanten}-shanten.`,
        );
      } else if (
        chosen.tenpaiGrade &&
        TENPAI_GRADE_RANK[optimal.tenpaiGrade.grade] > TENPAI_GRADE_RANK[chosen.tenpaiGrade.grade]
      ) {
        reasons.push(
          `Reaches stronger ${optimal.tenpaiGrade.grade} tenpai (${optimal.tenpaiGrade.scorableLiveCopies} live outs) over ${chosen.tenpaiGrade.grade} tenpai.`,
        );
      }
    } else if (optimal.shanten >= 0 && optimal.shanten < chosen.shanten) {
      reasons.push(
        `Improves hand speed to ${optimal.shanten}-shanten (vs ${chosen.shanten}-shanten).`,
      );
    }

    if (optimal.isConcealed && !chosen.isConcealed) {
      reasons.push(
        'Preserves concealed-hand bonus (門前清) and defensive flexibility instead of opening early.',
      );
    }

    if (!chosen.fitsFaanStrategy && optimal.fitsFaanStrategy) {
      reasons.push(
        `Keeps a viable path to the ${state.rules.faanMin}-faan minimum instead of opening into low faan.`,
      );
    }

    if (optimal.ukeire > chosen.ukeire && optimal.shanten <= chosen.shanten) {
      reasons.push(
        `Keeps more live accepting tiles (${optimal.ukeire} vs ${chosen.ukeire} live copies).`,
      );
    }

    if (reasons.length === 0) {
      reasons.push(
        `Prefer ${optimal.action.kind} over ${chosen.action.kind} for stronger overall hand efficiency.`,
      );
    }
  }

  return {
    seat,
    discardedTile,
    chosen,
    optimal,
    isSameAction,
    shantenDelta,
    ukeireDelta,
    reasons,
  };
}

function evaluateClaimSnapshot(
  state: GameState,
  seat: Seat,
  discardedTile: Tile,
  action: Claim,
): ClaimOutcomeSnapshot {
  const hand = state.hands[seat];
  const existingMelds = state.melds[seat];
  const special = specialShapeOptionsFromRules(state.rules);
  const yakuhai = {
    dealer: state.dealer,
    prevailingWind: state.prevailingWind,
    seat,
  };
  const seatWind = seatWindFor(state.dealer, seat);
  const discardFrom: Seat = state.lastDiscard?.from ?? (((seat + 3) % 4) as Seat);

  const publicVisible = collectPublicVisibleTiles(state, seat);
  const externalVisible = collectExternalVisibleTiles(state, seat);
  const discardAlreadyInPile =
    state.lastDiscard !== undefined &&
    sameFace(state.lastDiscard.tile, discardedTile) &&
    state.discards[state.lastDiscard.from].some((d) => sameFace(d, discardedTile));

  const passVisible = discardAlreadyInPile ? publicVisible : [...publicVisible, discardedTile];
  const passExternalVisible = discardAlreadyInPile
    ? externalVisible
    : [...externalVisible, discardedTile];
  const claimVisible = passVisible;
  const claimExternalVisible = discardAlreadyInPile
    ? removeFirstFace(externalVisible, discardedTile)
    : externalVisible;

  if (action.kind === 'hu') {
    return {
      action,
      shanten: -1,
      ukeire: 0,
      bestDiscard: null,
      tenpaiGrade: null,
      isConcealed: existingMelds.every((m) => m.kind === 'gang-concealed'),
      fitsFaanStrategy: true,
    };
  }

  if (action.kind === 'pass') {
    const isConcealed = existingMelds.every((m) => m.kind === 'gang-concealed');
    const sh = shanten({ hand, exposedMelds: existingMelds.length, ...special });
    const uk = ukeire({
      hand,
      exposedMelds: existingMelds.length,
      ...special,
      visible: passVisible,
    });
    const tenpaiGrade =
      sh === 0
        ? gradeTenpaiHand({
            concealed: hand,
            melds: existingMelds,
            rules: state.rules,
            visible: passExternalVisible,
            seatWind,
            prevailingWind: state.prevailingWind,
          })
        : null;
    return {
      action,
      shanten: sh,
      ukeire: uk,
      bestDiscard: null,
      tenpaiGrade,
      isConcealed,
      fitsFaanStrategy: tenpaiGrade ? !tenpaiGrade.reasons.includes('below-faan-min') : true,
    };
  }

  if (action.kind === 'gang') {
    const after = removeFirstFace(
      removeFirstFace(removeFirstFace(hand, discardedTile), discardedTile),
      discardedTile,
    );
    const claimedMeld: Meld = {
      kind: 'gang-exposed',
      tiles: [discardedTile, discardedTile, discardedTile, discardedTile],
      from: discardFrom,
    };
    const meldsAfter: Meld[] = [...existingMelds, claimedMeld];
    const sh = shanten({ hand: after, exposedMelds: meldsAfter.length, ...special });
    const uk = ukeire({
      hand: after,
      exposedMelds: meldsAfter.length,
      ...special,
      visible: claimVisible,
    });
    const tenpaiGrade =
      sh === 0
        ? gradeTenpaiHand({
            concealed: after,
            melds: meldsAfter,
            rules: state.rules,
            visible: claimExternalVisible,
            seatWind,
            prevailingWind: state.prevailingWind,
          })
        : null;
    const fits =
      claimFitsFaanTarget(state, seat, 'gang', discardedTile, after) &&
      (tenpaiGrade ? !tenpaiGrade.reasons.includes('below-faan-min') : true);
    return {
      action,
      shanten: sh,
      ukeire: uk,
      bestDiscard: null,
      tenpaiGrade,
      isConcealed: false,
      fitsFaanStrategy: fits,
    };
  }

  // `peng` or `chi`: remove matched hand tiles, add the open meld, then choose best follow-up discard.
  const isPeng = action.kind === 'peng';
  const after = isPeng
    ? removeFirstFace(removeFirstFace(hand, discardedTile), discardedTile)
    : removeFirstFace(removeFirstFace(hand, action.with[0]), action.with[1]);
  const claimedMeld: Meld = isPeng
    ? { kind: 'peng', tiles: [discardedTile, discardedTile, discardedTile], from: discardFrom }
    : {
        kind: 'chi',
        tiles: sortHand([action.with[0], action.with[1], discardedTile]),
        from: discardFrom,
      };
  const meldsAfter: Meld[] = [...existingMelds, claimedMeld];

  const ranked = rankDiscards({
    hand: after,
    exposedMelds: meldsAfter.length,
    ...special,
    yakuhai,
    visible: claimVisible,
  });

  // If any post-claim discard reaches tenpai, prefer the highest-graded scorable tenpai discard.
  let chosenDiscard = ranked[0]?.tile ?? null;
  let chosenShanten =
    ranked[0]?.shanten ?? shanten({ hand: after, exposedMelds: meldsAfter.length, ...special });
  let chosenUkeire = ranked[0]?.ukeire ?? 0;
  let chosenGrade: TenpaiQualityGrade | null = null;

  if (ranked.some((r) => r.shanten === 0)) {
    let bestTenpaiRank = Number.NEGATIVE_INFINITY;
    for (const r of ranked) {
      if (r.shanten !== 0) continue;
      const post = removeFirstFace(after, r.tile);
      const grade = gradeTenpaiHand({
        concealed: post,
        melds: meldsAfter,
        rules: state.rules,
        visible: [...claimExternalVisible, r.tile],
        seatWind,
        prevailingWind: state.prevailingWind,
      });
      const rank = grade
        ? TENPAI_GRADE_RANK[grade.grade] * 100 + grade.scorableLiveCopies * 4 + grade.maxFaan
        : -1;
      if (rank > bestTenpaiRank) {
        bestTenpaiRank = rank;
        chosenDiscard = r.tile;
        chosenShanten = 0;
        chosenUkeire = grade ? grade.totalLiveCopies : r.ukeire;
        chosenGrade = grade;
      }
    }
  }

  const remainingAfterDiscard = chosenDiscard ? removeFirstFace(after, chosenDiscard) : after;
  const fits =
    claimFitsFaanTarget(
      state,
      seat,
      isPeng ? 'peng' : 'chi',
      discardedTile,
      remainingAfterDiscard,
    ) && (chosenGrade ? !chosenGrade.reasons.includes('below-faan-min') : true);

  return {
    action,
    shanten: chosenShanten,
    ukeire: chosenUkeire,
    bestDiscard: chosenDiscard,
    tenpaiGrade: chosenGrade,
    isConcealed: false,
    fitsFaanStrategy: fits,
  };
}

/**
 * Analyze every discard (and optionally every non-trivial claim window) made
 * by `seat` across a sequence of replay frames, returning per-decision grades,
 * weighted accuracy %, worst-first blunders, and top replay `keyMoments`.
 */
export function analyzeHandTrajectory(
  frames: readonly ReplayFrameLike[],
  seat: Seat,
  options?: TrajectoryOptions,
): HandTrajectorySummary {
  const includeClaims = options?.includeClaims === true;
  const decisions: TrajectoryDecision[] = [];
  const claimDecisions: TrajectoryClaimDecision[] = [];
  const counts: Record<DecisionGrade, number> = {
    optimal: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
  };
  const analyzedClaimWindows = new Set<number>();
  let firstTenpaiMoment: KeyMoment | null = null;

  for (let i = 1; i < frames.length; i++) {
    const prev = frames[i - 1]!;
    const curr = frames[i]!;

    // 1. Discard decision analysis.
    if (prev.state.phase === 'turn' && prev.state.turn === seat && prev.state.hasDrawn) {
      const discarded = curr.events.find((e) => e.t === 'discarded' && e.seat === seat);
      if (
        discarded &&
        discarded.t === 'discarded' &&
        prev.state.hands[seat].some((t) => sameFace(t, discarded.tile))
      ) {
        const analysis = analyzeDiscardDecision(prev.state, seat, discarded.tile);
        decisions.push({ seq: curr.seq, analysis });
        counts[analysis.grade]++;
        if (
          !firstTenpaiMoment &&
          analysis.actualScore.shanten === 0 &&
          analysis.actualScore.ukeire > 0
        ) {
          firstTenpaiMoment = {
            seq: curr.seq,
            kind: 'tenpai-reached',
            grade: analysis.grade,
            summary: `Reached tenpai discarding ${tileLabel(analysis.actualDiscard)} (${analysis.actualScore.ukeire} live waits)`,
          };
        }
      }
    }

    // 2. Optional claim decision analysis.
    if (
      includeClaims &&
      prev.state.phase === 'awaitingClaims' &&
      prev.state.lastDiscard &&
      prev.state.lastDiscard.from !== seat
    ) {
      const windowId = prev.state.discardOrder.length;
      if (
        !analyzedClaimWindows.has(windowId) &&
        prev.state.pendingClaims?.submitted[seat] === undefined
      ) {
        const legal = legalClaimsFor(prev.state, seat);
        const canWin = canScoredHu(prev.state, seat, prev.state.lastDiscard.tile);
        if (canWin || legal.length > 1) {
          let actualClaim: Claim | null = null;
          const newlySubmitted = curr.state.pendingClaims?.submitted[seat];
          if (newlySubmitted) {
            actualClaim = newlySubmitted;
          } else if (curr.state.phase !== 'awaitingClaims') {
            const wonEvt = curr.events.find((e) => e.t === 'won' && e.seat === seat && !e.selfDraw);
            const resolvedEvt = curr.events.find((e) => e.t === 'claimsResolved');
            if (wonEvt) {
              actualClaim = { kind: 'hu' };
            } else if (
              resolvedEvt &&
              resolvedEvt.t === 'claimsResolved' &&
              resolvedEvt.result.kind === 'win' &&
              resolvedEvt.result.seat === seat
            ) {
              actualClaim = resolvedEvt.result.claim;
            } else {
              actualClaim = { kind: 'pass' };
            }
          }
          if (actualClaim) {
            analyzedClaimWindows.add(windowId);
            const analysis = analyzeClaimDecision(prev.state, seat, actualClaim);
            claimDecisions.push({ seq: curr.seq, analysis });
            counts[analysis.grade]++;
          }
        }
      }
    }
  }

  const total = decisions.length + claimDecisions.length;
  const weighted =
    counts.optimal * 1 + counts.good * 0.75 + counts.inaccuracy * 0.35 + counts.mistake * 0;
  const accuracyPct = total === 0 ? 100 : Math.round((weighted / total) * 100);

  const blunders = decisions
    .filter((d) => d.analysis.grade === 'mistake')
    .sort((a, b) => {
      if (b.analysis.shantenDelta !== a.analysis.shantenDelta) {
        return b.analysis.shantenDelta - a.analysis.shantenDelta;
      }
      return b.analysis.ukeireDelta - a.analysis.ukeireDelta;
    });

  // Build top keyMoments for replay jump-to UX: worst claim/discard mistakes + tenpai pivot.
  const keyMoments: KeyMoment[] = [];
  for (const cd of claimDecisions) {
    if (cd.analysis.grade !== 'mistake') continue;
    const reason = cd.analysis.reasons[0] ?? 'missed-strong-claim';
    const tile = tileLabel(cd.analysis.discardedTile);
    keyMoments.push({
      seq: cd.seq,
      kind: 'claim-mistake',
      grade: 'mistake',
      summary:
        reason === 'missed-win'
          ? `Missed winning claim on ${tile}`
          : `Suboptimal ${cd.analysis.actualClaim.kind} on ${tile} (best: ${cd.analysis.bestClaim.kind})`,
    });
  }
  for (const b of blunders) {
    const a = b.analysis;
    keyMoments.push({
      seq: b.seq,
      kind: 'discard-mistake',
      grade: 'mistake',
      summary: a.reasons.includes('breaks-tenpai')
        ? `Broke tenpai discarding ${tileLabel(a.actualDiscard)} (best: ${tileLabel(a.bestScore.tile)})`
        : a.reasons.includes('dead-wait')
          ? `Walked into dead wait discarding ${tileLabel(a.actualDiscard)}`
          : `Discarded ${tileLabel(a.actualDiscard)} (+${a.shantenDelta} shanten; best: ${tileLabel(a.bestScore.tile)})`,
    });
  }
  if (firstTenpaiMoment) {
    keyMoments.push(firstTenpaiMoment);
  }

  return {
    seat,
    decisions,
    claimDecisions,
    counts,
    accuracyPct,
    blunders,
    keyMoments: keyMoments.slice(0, 5),
  };
}

export type HeatmapSeverity = 0 | 1 | 2 | 3;

export interface DecisionHeatmapMarker {
  /** 0-indexed position in `frames` when supplied, or `seq` fallback. */
  frameIndex: number;
  seq: number;
  kind: 'discard' | 'claim';
  /** 0 = optimal, 1 = good, 2 = inaccuracy, 3 = mistake. */
  severity: HeatmapSeverity;
  grade: DecisionGrade;
  label: string;
}

export interface SeatAccuracyEntry {
  seat: Seat;
  decisions: number;
  optimal: number;
  good: number;
  inaccuracy: number;
  blunders: number;
  accuracyPct: number;
}

const GRADE_SEVERITY: Record<DecisionGrade, HeatmapSeverity> = {
  optimal: 0,
  good: 1,
  inaccuracy: 2,
  mistake: 3,
};

/**
 * Convert a `HandTrajectorySummary` into a chronological timeline scrubber
 * heatmap (`severity` 0..3) suitable for replay timeline visualization.
 * Pass `frames` when available to map each marker to its exact 0-indexed frame
 * slot; otherwise `frameIndex` falls back to `seq`.
 */
export function buildDecisionHeatmap(
  trajectory: HandTrajectorySummary,
  frames?: readonly ReplayFrameLike[],
): DecisionHeatmapMarker[] {
  const seqToIndex = new Map<number, number>();
  if (frames) {
    for (let i = 0; i < frames.length; i++) {
      seqToIndex.set(frames[i]!.seq, i);
    }
  }

  const markers: DecisionHeatmapMarker[] = [];
  for (const d of trajectory.decisions) {
    const a = d.analysis;
    const label =
      a.grade === 'optimal'
        ? `Optimal: discarded ${tileLabel(a.actualDiscard)}`
        : `${capitalizeGrade(a.grade)}: discarded ${tileLabel(a.actualDiscard)} (best: ${tileLabel(a.bestScore.tile)})`;
    markers.push({
      frameIndex: seqToIndex.get(d.seq) ?? d.seq,
      seq: d.seq,
      kind: 'discard',
      severity: GRADE_SEVERITY[a.grade],
      grade: a.grade,
      label,
    });
  }
  for (const c of trajectory.claimDecisions) {
    const a = c.analysis;
    const tile = tileLabel(a.discardedTile);
    const label =
      a.grade === 'optimal'
        ? `Optimal claim: ${a.actualClaim.kind} on ${tile}`
        : `Claim ${a.grade}: ${a.actualClaim.kind} on ${tile} (best: ${a.bestClaim.kind})`;
    markers.push({
      frameIndex: seqToIndex.get(c.seq) ?? c.seq,
      seq: c.seq,
      kind: 'claim',
      severity: GRADE_SEVERITY[a.grade],
      grade: a.grade,
      label,
    });
  }

  markers.sort((a, b) => a.seq - b.seq);
  return markers;
}

/**
 * Compute per-seat decision accuracy across all 4 seats in a single pass over
 * `frames` so replay viewers can compare every player's play quality at once.
 */
export function compareSeatAccuracy(
  frames: readonly ReplayFrameLike[],
  options?: TrajectoryOptions,
): SeatAccuracyEntry[] {
  const includeClaims = options?.includeClaims === true;
  const perSeat: Record<Seat, Record<DecisionGrade, number>> = {
    0: { optimal: 0, good: 0, inaccuracy: 0, mistake: 0 },
    1: { optimal: 0, good: 0, inaccuracy: 0, mistake: 0 },
    2: { optimal: 0, good: 0, inaccuracy: 0, mistake: 0 },
    3: { optimal: 0, good: 0, inaccuracy: 0, mistake: 0 },
  };
  const analyzedClaimWindows: Record<Seat, Set<number>> = {
    0: new Set(),
    1: new Set(),
    2: new Set(),
    3: new Set(),
  };

  for (let i = 1; i < frames.length; i++) {
    const prev = frames[i - 1]!;
    const curr = frames[i]!;

    // 1. Discard decision for the active turn seat.
    if (prev.state.phase === 'turn' && prev.state.hasDrawn) {
      const seat = prev.state.turn;
      const discarded = curr.events.find((e) => e.t === 'discarded' && e.seat === seat);
      if (
        discarded &&
        discarded.t === 'discarded' &&
        prev.state.hands[seat].some((t) => sameFace(t, discarded.tile))
      ) {
        const analysis = analyzeDiscardDecision(prev.state, seat, discarded.tile);
        perSeat[seat][analysis.grade]++;
      }
    }

    // 2. Optional claim decisions for non-discarder seats.
    if (includeClaims && prev.state.phase === 'awaitingClaims' && prev.state.lastDiscard) {
      const windowId = prev.state.discardOrder.length;
      const discardFrom = prev.state.lastDiscard.from;
      const discardTile = prev.state.lastDiscard.tile;
      for (const seat of SEATS) {
        if (seat === discardFrom) continue;
        if (analyzedClaimWindows[seat].has(windowId)) continue;
        if (prev.state.pendingClaims?.submitted[seat] !== undefined) continue;

        const legal = legalClaimsFor(prev.state, seat);
        const canWin = canScoredHu(prev.state, seat, discardTile);
        if (!canWin && legal.length <= 1) continue;

        let actualClaim: Claim | null = null;
        const newlySubmitted = curr.state.pendingClaims?.submitted[seat];
        if (newlySubmitted) {
          actualClaim = newlySubmitted;
        } else if (curr.state.phase !== 'awaitingClaims') {
          const wonEvt = curr.events.find((e) => e.t === 'won' && e.seat === seat && !e.selfDraw);
          const resolvedEvt = curr.events.find((e) => e.t === 'claimsResolved');
          if (wonEvt) {
            actualClaim = { kind: 'hu' };
          } else if (
            resolvedEvt &&
            resolvedEvt.t === 'claimsResolved' &&
            resolvedEvt.result.kind === 'win' &&
            resolvedEvt.result.seat === seat
          ) {
            actualClaim = resolvedEvt.result.claim;
          } else {
            actualClaim = { kind: 'pass' };
          }
        }
        if (actualClaim) {
          analyzedClaimWindows[seat].add(windowId);
          const analysis = analyzeClaimDecision(prev.state, seat, actualClaim);
          perSeat[seat][analysis.grade]++;
        }
      }
    }
  }

  return SEATS.map((seat) => {
    const c = perSeat[seat];
    const total = c.optimal + c.good + c.inaccuracy + c.mistake;
    const weighted = c.optimal * 1 + c.good * 0.75 + c.inaccuracy * 0.35;
    const accuracyPct = total === 0 ? 100 : Math.round((weighted / total) * 100);
    return {
      seat,
      decisions: total,
      optimal: c.optimal,
      good: c.good,
      inaccuracy: c.inaccuracy,
      blunders: c.mistake,
      accuracyPct,
    };
  });
}

function capitalizeGrade(grade: DecisionGrade): string {
  return `${grade[0]!.toUpperCase()}${grade.slice(1)}`;
}

function claimsMatch(a: Claim, b: Claim): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'chi' && b.kind === 'chi') {
    const [a0, a1] = a.with;
    const [b0, b1] = b.with;
    return (sameFace(a0, b0) && sameFace(a1, b1)) || (sameFace(a0, b1) && sameFace(a1, b0));
  }
  return true;
}

function hasQualifyingLiveTenpaiWait(
  state: GameState,
  seat: Seat,
  postHand: readonly Tile[],
): boolean {
  const previewState: GameState = {
    ...state,
    hands: { ...state.hands, [seat]: [...postHand] },
  };
  const waits = tenpaiWaitBreakdown(previewState, seat);
  return waits.some((w) => w.remainingCopies > 0 && w.meetsFaanMin);
}

function compareFaanAwareDiscardScore(
  a: DiscardScore,
  b: DiscardScore,
  tenpaiQualifies: ReadonlyMap<number, boolean>,
): number {
  const aUnscorable = a.shanten === 0 && tenpaiQualifies.get(faceKey(a.tile)) === false;
  const bUnscorable = b.shanten === 0 && tenpaiQualifies.get(faceKey(b.tile)) === false;
  const aDead = (a.shanten >= 0 && a.ukeire === 0) || aUnscorable;
  const bDead = (b.shanten >= 0 && b.ukeire === 0) || bUnscorable;
  if (aDead !== bDead) return aDead ? 1 : -1;
  if (a.shanten !== b.shanten) return a.shanten - b.shanten;
  if (a.ukeire !== b.ukeire) return b.ukeire - a.ukeire;
  if (a.yakuhaiPairs !== b.yakuhaiPairs) return b.yakuhaiPairs - a.yakuhaiPairs;
  return b.safety - a.safety;
}

function yakuhaiTripletFaan(
  tile: Tile,
  yakuhai: { dealer: Seat; prevailingWind: GameState['prevailingWind']; seat: Seat },
): number {
  if (!isYakuhaiFace(tile, yakuhai) || tile.kind !== 'honor') return 0;
  const sWind = seatWindFor(yakuhai.dealer, yakuhai.seat);
  if (tile.honor === yakuhai.prevailingWind && tile.honor === sWind) return 2;
  return 1;
}

function popcount9(mask: number): number {
  let n = 0;
  let v = mask & 0x1ff;
  while (v !== 0) {
    v &= v - 1;
    n++;
  }
  return n;
}

function claimFitsFaanTarget(
  state: GameState,
  seat: Seat,
  claimKind: 'chi' | 'peng' | 'gang',
  claimedTile: Tile,
  remainingHand: readonly Tile[],
): boolean {
  const faanMin = state.rules.faanMin;
  if (faanMin === 0) return true;

  const yakuhai = {
    dealer: state.dealer,
    prevailingWind: state.prevailingWind,
    seat,
  };
  const melds = state.melds[seat];
  let guaranteedFaan = 0;
  for (const m of melds) {
    if (m.kind !== 'chi' && m.tiles[0]) {
      guaranteedFaan += yakuhaiTripletFaan(m.tiles[0], yakuhai);
    }
  }
  if (claimKind !== 'chi') {
    guaranteedFaan += yakuhaiTripletFaan(claimedTile, yakuhai);
  }
  if (state.rules.extendedYaku) {
    const allSuited =
      claimedTile.kind === 'suit' &&
      remainingHand.every((t) => t.kind === 'suit') &&
      melds.every((m) => m.tiles.every((t) => t.kind === 'suit'));
    if (allSuited) guaranteedFaan += 1; // 無字
    const claimedCount = melds.filter((m) => m.kind !== 'gang-concealed').length + 1;
    if (claimedCount === 4) guaranteedFaan += 1; // 全求人 potential
    if (claimKind === 'chi' && claimedTile.kind === 'suit') {
      let mask = 1 << (claimedTile.rank - 1);
      for (const t of remainingHand) {
        if (t.kind === 'suit' && t.suit === claimedTile.suit) mask |= 1 << (t.rank - 1);
      }
      for (const m of melds) {
        if (m.kind !== 'chi') continue;
        for (const t of m.tiles) {
          if (t.kind === 'suit' && t.suit === claimedTile.suit) mask |= 1 << (t.rank - 1);
        }
      }
      if (popcount9(mask) >= 7) guaranteedFaan += 2; // 一條龍 potential
    }
  }
  if (guaranteedFaan >= faanMin) return true;

  // Flush compatibility (混一色 / 清一色).
  const meldTiles = [...melds.flatMap((m) => m.tiles), claimedTile];
  const meldSuits = new Set<Suit>();
  for (const t of meldTiles) if (t.kind === 'suit') meldSuits.add(t.suit);
  if (meldSuits.size <= 1) {
    const targetSuit = [...meldSuits][0];
    const suitMatches = remainingHand.filter(
      (t) => t.kind === 'honor' || (targetSuit !== undefined && t.suit === targetSuit),
    ).length;
    if (
      remainingHand.length === 0 ||
      (targetSuit !== undefined && suitMatches >= Math.ceil(remainingHand.length * 0.72)) ||
      (targetSuit === undefined && remainingHand.every((t) => t.kind === 'honor'))
    ) {
      return true;
    }
  }

  // 對對和 (3 faan).
  if (claimKind !== 'chi' && melds.every((m) => m.kind !== 'chi') && faanMin <= 3) {
    const counts = new Map<number, number>();
    for (const t of remainingHand) {
      const k = faceKey(t);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    let pairsOrTrips = 0;
    for (const c of counts.values()) if (c >= 2) pairsOrTrips++;
    if (melds.length > 0 || pairsOrTrips >= 2) return true;
  }

  // 平和 (1 faan).
  if (claimKind === 'chi' && faanMin === 1 && melds.every((m) => m.kind === 'chi')) {
    return true;
  }

  return false;
}

function collectPublicVisibleTiles(state: GameState, seat: Seat): Tile[] {
  const visible: Tile[] = [];
  for (const s of SEATS) {
    for (const d of state.discards[s]) visible.push(d);
    for (const m of state.melds[s]) {
      if (m.kind === 'gang-concealed' && s !== seat) continue;
      for (const t of m.tiles) visible.push(t);
    }
  }
  return visible;
}

function collectExternalVisibleTiles(state: GameState, seat: Seat): Tile[] {
  const visible: Tile[] = [];
  for (const s of SEATS) {
    for (const d of state.discards[s]) visible.push(d);
    if (s === seat) continue;
    for (const m of state.melds[s]) {
      if (m.kind === 'gang-concealed') continue;
      for (const t of m.tiles) visible.push(t);
    }
  }
  return visible;
}

function buildDiscardCounts(state: GameState): Uint8Array {
  const counts = new Uint8Array(34);
  for (const s of SEATS) {
    for (const d of state.discards[s]) counts[faceKey(d)]!++;
  }
  return counts;
}

function flushConcentration(tiles: readonly Tile[]): number {
  const counts: Record<Suit, number> = { man: 0, pin: 0, sou: 0 };
  let honors = 0;
  for (const t of tiles) {
    if (t.kind === 'suit') counts[t.suit]++;
    else honors++;
  }
  return Math.max(counts.man, counts.pin, counts.sou) + honors;
}

function brokeFlushConcentration(
  hand: readonly Tile[],
  actualDiscard: Tile,
  bestDiscard: Tile,
): boolean {
  if (sameFace(actualDiscard, bestDiscard)) return false;
  const afterBest = removeFirstFace(hand, bestDiscard);
  const afterActual = removeFirstFace(hand, actualDiscard);
  const bestConc = flushConcentration(afterBest);
  const actualConc = flushConcentration(afterActual);
  return bestConc >= Math.max(10, afterBest.length - 1) && actualConc < bestConc;
}

export interface HandEfficiencyInput {
  /** Initial 13-tile concealed hand. */
  hand: readonly Tile[];
  /** Ordered draw wall to pull from turn by turn. */
  wall: readonly Tile[];
  /** Optional rule config (defaults to `DEFAULT_RULES`). */
  rules?: RuleConfig;
  /** Optional cap on simulated draws (defaults to `wall.length`). */
  maxDraws?: number;
}

export interface HandEfficiencyStep {
  turn: number;
  drawn: Tile;
  discarded: Tile;
  shantenAfter: number;
  ukeireAfter: number;
}

export interface HandEfficiencyResult {
  initialShanten: number;
  /** Number of draws needed to reach tenpai (`0` if already tenpai, `null` if never reached). */
  optimalDrawsToTenpai: number | null;
  /** 1-indexed draw turn when tenpai was first reached (`0` if already tenpai, `null` if never reached). */
  tenpaiTurn: number | null;
  /** 1-indexed draw turn if a draw jumped directly into a winning hand (`null` otherwise). */
  winTurn: number | null;
  finalShanten: number;
  finalHand: Tile[];
  finalWaits: Tile[];
  finalWaitShape: WaitShapeInfo | null;
  steps: HandEfficiencyStep[];
}

/**
 * Simulate optimal solo shanten/ukeire discard play from a dealt 13-tile hand
 * against an ordered draw wall, reporting how many draws are needed to reach
 * tenpai along with the resulting waits and wait-shape classification.
 */
export function evaluateHandEfficiency(input: HandEfficiencyInput): HandEfficiencyResult {
  const rules = input.rules ?? DEFAULT_RULES;
  const special = specialShapeOptionsFromRules(rules);
  const yakuhai = { dealer: 0 as const, prevailingWind: 'E' as const, seat: 0 as const };
  let current = [...input.hand];
  const initialShanten = shanten({ hand: current, ...special });

  if (initialShanten <= 0) {
    const sorted = sortHand(current);
    const finalWaits = initialShanten === 0 ? waitTiles({ hand: sorted, ...special }) : [];
    const finalWaitShape =
      initialShanten === 0 ? classifyWaitShape({ hand: sorted, ...special }) : null;
    return {
      initialShanten,
      optimalDrawsToTenpai: initialShanten === 0 ? 0 : null,
      tenpaiTurn: initialShanten === 0 ? 0 : null,
      winTurn: initialShanten < 0 ? 0 : null,
      finalShanten: initialShanten,
      finalHand: sorted,
      finalWaits,
      finalWaitShape,
      steps: [],
    };
  }

  const limit = Math.min(input.wall.length, input.maxDraws ?? input.wall.length);
  const visible: Tile[] = [];
  const steps: HandEfficiencyStep[] = [];
  let finalShanten = initialShanten;
  let tenpaiTurn: number | null = null;
  let winTurn: number | null = null;

  for (let turn = 1; turn <= limit; turn++) {
    const drawn = input.wall[turn - 1]!;
    const hand14 = [...current, drawn];
    if (shanten({ hand: hand14, ...special }) === -1) {
      current = hand14;
      finalShanten = -1;
      winTurn = turn;
      break;
    }

    const best = rankDiscards({
      hand: hand14,
      ...special,
      yakuhai,
      visible,
    })[0]!;
    current = removeFirstFace(hand14, best.tile);
    visible.push(best.tile);
    finalShanten = best.shanten;
    steps.push({
      turn,
      drawn,
      discarded: best.tile,
      shantenAfter: best.shanten,
      ukeireAfter: best.ukeire,
    });

    if (best.shanten === 0) {
      tenpaiTurn = turn;
      break;
    }
  }

  const sortedFinal = sortHand(current);
  const finalWaits = finalShanten === 0 ? waitTiles({ hand: sortedFinal, ...special }) : [];
  const finalWaitShape =
    finalShanten === 0 ? classifyWaitShape({ hand: sortedFinal, ...special }) : null;

  return {
    initialShanten,
    optimalDrawsToTenpai: tenpaiTurn,
    tenpaiTurn,
    winTurn,
    finalShanten,
    finalHand: sortedFinal,
    finalWaits,
    finalWaitShape,
    steps,
  };
}

export interface MatchTurningPoint {
  /** 0-indexed hand number within the match replay. */
  handIndex: number;
  /** Replay frame sequence number where the turning point occurred. */
  seq: number;
  kind: KeyMoment['kind'];
  grade: DecisionGrade;
  summary: string;
}

export interface MatchHandSummary {
  /** 0-indexed hand number within the match replay. */
  handIndex: number;
  startSeq: number;
  endSeq: number;
  accuracyPct: number;
  /** Total analyzed decisions (discards + non-trivial claims) in this hand. */
  decisions: number;
  /** Total `'mistake'` decisions (discards + claims) in this hand. */
  blunders: number;
  counts: Record<DecisionGrade, number>;
  trajectory: HandTrajectorySummary;
  /** Opening-hand solo efficiency benchmark when an unredacted 13-tile hand + non-empty wall exist. */
  openingEfficiency?: HandEfficiencyResult;
}

export interface MatchAnalysisSummary {
  seat: Seat;
  hands: MatchHandSummary[];
  /** Weighted overall accuracy % (`0..100`) aggregated across every decision in the match. */
  overallAccuracyPct: number;
  totalDecisions: number;
  totalBlunders: number;
  counts: Record<DecisionGrade, number>;
  /** Worst mistake (or primary tenpai pivot if blunder-free) across the entire match. */
  biggestTurningPoint: MatchTurningPoint | null;
  /** Mean `optimalDrawsToTenpai` across hands with unredacted walls & reachable tenpai, or `null`. */
  avgOptimalDrawsToTenpai: number | null;
}

const MATCH_EFFICIENCY_MAX_DRAWS = 18;

/**
 * Split a multi-hand replay frame stream across hand boundaries, run full
 * discard + claim trajectory analysis (`includeClaims: true`) and opening-hand
 * efficiency evaluation per hand, and compute match-level accuracy, turning
 * point, and average optimal draws to tenpai for `seat`.
 */
export function analyzeMatchFrames(
  frames: readonly ReplayFrameLike[],
  seat: Seat,
): MatchAnalysisSummary {
  const handSlices = splitFramesByHand(frames);
  const hands: MatchHandSummary[] = [];
  const totalCounts: Record<DecisionGrade, number> = {
    optimal: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
  };

  let biggestTurningPoint: MatchTurningPoint | null = null;
  let worstSeverity = Number.NEGATIVE_INFINITY;
  let drawsSum = 0;
  let drawsCount = 0;

  for (let handIndex = 0; handIndex < handSlices.length; handIndex++) {
    const slice = handSlices[handIndex]!;
    const trajectory = analyzeHandTrajectory(slice, seat, { includeClaims: true });
    const openingEfficiency = extractHandOpeningEfficiency(slice, seat);

    const decisionCount = trajectory.decisions.length + trajectory.claimDecisions.length;
    const blunderCount = trajectory.counts.mistake;

    totalCounts.optimal += trajectory.counts.optimal;
    totalCounts.good += trajectory.counts.good;
    totalCounts.inaccuracy += trajectory.counts.inaccuracy;
    totalCounts.mistake += trajectory.counts.mistake;

    if (openingEfficiency && openingEfficiency.optimalDrawsToTenpai !== null) {
      drawsSum += openingEfficiency.optimalDrawsToTenpai;
      drawsCount++;
    }

    // Track worst mistake (or fallback tenpai pivot) across all hands.
    for (const cd of trajectory.claimDecisions) {
      if (cd.analysis.grade !== 'mistake') continue;
      const missedWin = cd.analysis.reasons.includes('missed-win');
      const severity = missedWin ? 1_000 : 120;
      if (severity > worstSeverity) {
        worstSeverity = severity;
        const tile = tileLabel(cd.analysis.discardedTile);
        biggestTurningPoint = {
          handIndex,
          seq: cd.seq,
          kind: 'claim-mistake',
          grade: 'mistake',
          summary: missedWin
            ? `Missed winning claim on ${tile}`
            : `Suboptimal ${cd.analysis.actualClaim.kind} on ${tile} (best: ${cd.analysis.bestClaim.kind})`,
        };
      }
    }
    for (const b of trajectory.blunders) {
      const a = b.analysis;
      const critical =
        a.reasons.includes('breaks-tenpai') ||
        a.reasons.includes('dead-wait') ||
        a.reasons.includes('unscorable-tenpai');
      const severity =
        (critical ? 200 : 100) + Math.max(0, a.shantenDelta) * 50 + Math.max(0, a.ukeireDelta);
      if (severity > worstSeverity) {
        worstSeverity = severity;
        biggestTurningPoint = {
          handIndex,
          seq: b.seq,
          kind: 'discard-mistake',
          grade: 'mistake',
          summary: a.reasons.includes('breaks-tenpai')
            ? `Broke tenpai discarding ${tileLabel(a.actualDiscard)} (best: ${tileLabel(a.bestScore.tile)})`
            : a.reasons.includes('dead-wait')
              ? `Walked into dead wait discarding ${tileLabel(a.actualDiscard)}`
              : a.reasons.includes('unscorable-tenpai')
                ? `Entered unscorable tenpai discarding ${tileLabel(a.actualDiscard)}`
                : `Discarded ${tileLabel(a.actualDiscard)} (+${a.shantenDelta} shanten; best: ${tileLabel(a.bestScore.tile)})`,
        };
      }
    }
    if (worstSeverity < 10) {
      const pivot = trajectory.keyMoments.find((km) => km.kind === 'tenpai-reached');
      if (pivot) {
        worstSeverity = 10;
        biggestTurningPoint = {
          handIndex,
          seq: pivot.seq,
          kind: pivot.kind,
          grade: pivot.grade,
          summary: pivot.summary,
        };
      }
    }

    hands.push({
      handIndex,
      startSeq: slice[0]!.seq,
      endSeq: slice[slice.length - 1]!.seq,
      accuracyPct: trajectory.accuracyPct,
      decisions: decisionCount,
      blunders: blunderCount,
      counts: { ...trajectory.counts },
      trajectory,
      ...(openingEfficiency !== undefined ? { openingEfficiency } : {}),
    });
  }

  const totalDecisions =
    totalCounts.optimal + totalCounts.good + totalCounts.inaccuracy + totalCounts.mistake;
  const weighted =
    totalCounts.optimal * 1 + totalCounts.good * 0.75 + totalCounts.inaccuracy * 0.35;
  const overallAccuracyPct =
    totalDecisions === 0 ? 100 : Math.round((weighted / totalDecisions) * 100);
  const avgOptimalDrawsToTenpai =
    drawsCount === 0 ? null : Math.round((drawsSum / drawsCount) * 10) / 10;

  return {
    seat,
    hands,
    overallAccuracyPct,
    totalDecisions,
    totalBlunders: totalCounts.mistake,
    counts: totalCounts,
    biggestTurningPoint,
    avgOptimalDrawsToTenpai,
  };
}

function splitFramesByHand(frames: readonly ReplayFrameLike[]): ReplayFrameLike[][] {
  const hands: ReplayFrameLike[][] = [];
  let current: ReplayFrameLike[] = [];

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]!;
    const prev = i > 0 ? frames[i - 1]! : null;
    if (frame.state.phase === 'waiting') {
      if (current.length > 0) {
        hands.push(current);
        current = [];
      }
      continue;
    }

    const startsNewHand =
      current.length > 0 &&
      prev !== null &&
      (frame.events.some((e) => e.t === 'handStarted') ||
        (prev.state.phase === 'resolved' && frame.state.phase !== 'resolved') ||
        (frame.state.seed !== prev.state.seed &&
          frame.state.discardOrder.length < prev.state.discardOrder.length));

    if (startsNewHand) {
      hands.push(current);
      current = [frame];
    } else {
      current.push(frame);
    }
  }

  if (current.length > 0) {
    hands.push(current);
  }
  return hands;
}

function extractHandOpeningEfficiency(
  handFrames: readonly ReplayFrameLike[],
  seat: Seat,
): HandEfficiencyResult | undefined {
  for (const frame of handFrames) {
    const state = frame.state;
    const hand = state.hands[seat];
    const melds = state.melds[seat];
    if (hand.length !== 13 || melds.length > 0 || state.wall.length === 0) continue;
    // Engine draws from the tail of `state.wall` (`wall.pop()`), while
    // `evaluateHandEfficiency` consumes `wall[0], wall[1], ...`.
    const orderedDrawWall = [...state.wall].reverse();
    return evaluateHandEfficiency({
      hand,
      wall: orderedDrawWall,
      rules: state.rules,
      maxDraws: Math.min(MATCH_EFFICIENCY_MAX_DRAWS, orderedDrawWall.length),
    });
  }
  // Fallback for a dealer who opens with a concealed gang or 天糊 on turn 1
  // (holding 14 tiles on frame 0 and never passing through a 13-tile 0-meld frame).
  for (const frame of handFrames) {
    const state = frame.state;
    const hand = state.hands[seat];
    const melds = state.melds[seat];
    if (hand.length !== 14 || melds.length > 0 || state.wall.length === 0) continue;
    const orderedDrawWall = [hand[13]!, ...[...state.wall].reverse()];
    return evaluateHandEfficiency({
      hand: hand.slice(0, 13),
      wall: orderedDrawWall,
      rules: state.rules,
      maxDraws: Math.min(MATCH_EFFICIENCY_MAX_DRAWS, orderedDrawWall.length),
    });
  }
  return undefined;
}
