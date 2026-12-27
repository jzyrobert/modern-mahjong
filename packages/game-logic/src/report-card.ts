import {
  type DecisionGrade,
  postDiscardShantenFromAnalysis,
  type ReplayAnalysisContext,
  type ReplayFrameLike,
  resolveReplayAnalysisContext,
} from './analysis.js';
import { gradeTenpaiHand, type TenpaiGrade } from './coaching.js';
import type { DrillCategoryId } from './drills.js';
import { removeFirstFace } from './hand.js';
import { sevenPairsShanten, shanten, specialShapeOptionsFromRules } from './shanten.js';
import type { GameState, Seat } from './state.js';
import { faceKey, sameFace, type Tile } from './tiles.js';

export type ReportCardGrade = 'S' | 'A' | 'B' | 'C' | 'D';

export type DrillCategory = DrillCategoryId;

export type ReportCardPillarId = 'efficiency' | 'claims' | 'defense' | 'tenpai';

export interface PlayerReportCardOptions {
  /**
   * Minimum opponent `estimatedTenpaiPct` to classify a discard turn as under
   * elevated defensive pressure. When omitted, any opponent with
   * `pressureLevel === 'elevated' || pressureLevel === 'critical'` triggers
   * defensive evaluation.
   */
  elevatedThreatPctThreshold?: number;
  /** Maximum number of strings emitted in `strengths` and `focusAreas` (default `3`). */
  maxInsights?: number;
  /** Optional shared replay analysis context to avoid redundant re-grading across analyzers. */
  context?: ReplayAnalysisContext;
}

export interface EfficiencyPillar {
  grade: ReportCardGrade;
  /** Normalized 0..100 score for discard efficiency. */
  score: number;
  /** Total discard decisions evaluated for `seat`. */
  totalDiscards: number;
  /** Count of exact optimal discards (`grade === 'optimal'`). */
  optimalDiscards: number;
  /** Exact optimal discard rate (`0..100`, 1 decimal). */
  exactOptimalRatePct: number;
  /** Weighted discard accuracy (`0..100`, matching `analyzeHandTrajectory`). */
  accuracyPct: number;
  /** Average shanten penalty per discard (`0` = never worsened shanten). */
  avgShantenCost: number;
  /** Average live-ukeire lost per discard (`0` = always kept maximum waits). */
  avgUkeireCost: number;
  /** Count of `'mistake'` discard blunders. */
  blunderCount: number;
  /** Count of discards that broke an active flush path. */
  flushBreakCount: number;
}

export interface ClaimDisciplinePillar {
  grade: ReportCardGrade;
  /** Normalized 0..100 score for claim discipline. */
  score: number;
  /** Total non-trivial claim windows evaluated for `seat`. */
  totalWindows: number;
  /** Weighted claim-or-pass accuracy (`0..100`). */
  accuracyPct: number;
  /** Count of exact optimal claim/pass decisions. */
  optimalClaims: number;
  /** Count of suboptimal open calls (low-faan opens, dead waits, or shanten-worsening claims). */
  overCallCount: number;
  /** Count of passed windows where calling would have reached tenpai or won. */
  missedTenpaiCount: number;
  /** Count of missed winning (`hu`) claims. */
  missedWinCount: number;
}

export interface DefensePillar {
  grade: ReportCardGrade;
  /** Normalized 0..100 score for defensive awareness. */
  score: number;
  /** Discards made while at least one opponent showed elevated/critical tenpai threat. */
  threatenedDiscards: number;
  /** Threatened discards that were safe (`danger === 0` or best available low-danger tile). */
  safeDiscardsUnderThreat: number;
  /** Safe-discard percentage under elevated threat (`0..100`, 1 decimal). */
  safeDiscardRatePct: number;
  /** High-danger (`danger >= 2`) discards thrown under threat when a safer tile existed in hand. */
  highDangerDiscardsMade: number;
  /** Threatened turns holding a high-danger (`danger >= 2`) tile where `seat` avoided throwing it. */
  highDangerDiscardsAvoided: number;
  /** Number of times `seat` dealt into an opponent's ron win. */
  dealInCount: number;
  /** Average danger score (`0..100`, 1 decimal) of discards thrown under elevated threat. */
  avgThreatDiscardDanger: number;
}

export interface TenpaiExecutionPillar {
  grade: ReportCardGrade;
  /** Normalized 0..100 score for tenpai quality and win execution. */
  score: number;
  /** Number of hands in which `seat` reached tenpai (or won directly). */
  handsReachedTenpai: number;
  /** Number of distinct tenpai shapes graded via `gradeTenpaiHand`. */
  gradedTenpaiEntries: number;
  /** Average numeric tenpai quality (`0..100`) across graded entries (`0` if none). */
  avgTenpaiQualityScore: number;
  /** Average tenpai quality label, or `null` when no tenpai hand was graded. */
  avgTenpaiGrade: TenpaiGrade | null;
  /** Breakdown counts of graded tenpai hands by `TenpaiGrade`. */
  tenpaiGradeCounts: Record<TenpaiGrade, number>;
  /** Total hands won by `seat`. */
  wins: number;
  /** Self-draw wins (`tsumo`). */
  tsumoWins: number;
  /** Discard wins (`ron`). */
  ronWins: number;
  /** Average faan across `seat`'s winning hands (`0` if no wins). */
  avgFaan: number;
  /** Highest faan won by `seat` (`0` if no wins). */
  maxFaan: number;
  /** Total distinct hands in `frames` that show `seat`'s tiles. */
  handsPlayed: number;
}

export interface PlayerReportCard {
  seat: Seat;
  /** Overall composite letter grade across all active pillars. */
  overallGrade: ReportCardGrade;
  /** Overall weighted composite score (`0..100`). */
  overallScore: number;
  /** Number of distinct hands observed in `frames`. */
  handsPlayed: number;
  /** Total analyzed decisions (discards + non-trivial claim windows). */
  totalDecisions: number;
  pillars: {
    efficiency: EfficiencyPillar;
    claims: ClaimDisciplinePillar;
    defense: DefensePillar;
    tenpai: TenpaiExecutionPillar;
  };
  /** Concise deterministic highlights of the player's strongest habits. */
  strengths: string[];
  /** Concise deterministic actionable areas to improve. */
  focusAreas: string[];
  /** The pillar each entry of `strengths` is about, for a client that words it itself. */
  strengthPillars: ReportCardPillarId[];
  /** The pillar each entry of `focusAreas` is about; empty when there was nothing to analyze. */
  focusPillars: ReportCardPillarId[];
  /** Target drill category on `/puzzle` matching the player's weakest dimension. */
  recommendedDrill: DrillCategory;
  /** Deterministic explanation of why `recommendedDrill` was chosen. */
  recommendedDrillReason: string;
  /** What `recommendedDrillReason` is about, for a client that words it itself. */
  recommendedDrillCause: RecommendedDrillCause;
}

export type RecommendedDrillCause =
  | { kind: 'nothing-played' | 'low-scoring-tenpai' }
  | { kind: 'lowest-pillar'; pillar: ReportCardPillarId }
  | { kind: 'broke-seven-pairs' | 'broke-flush' | 'broke-value-pairs'; discards: number };

const DECISION_WEIGHT: Readonly<Record<DecisionGrade, number>> = {
  optimal: 1,
  good: 0.75,
  inaccuracy: 0.35,
  mistake: 0,
};

const TENPAI_GRADE_SCORE: Readonly<Record<TenpaiGrade, number>> = {
  elite: 100,
  strong: 84,
  playable: 66,
  weak: 42,
  dead: 12,
};

const PILLAR_BASE_WEIGHTS: Readonly<Record<ReportCardPillarId, number>> = {
  efficiency: 0.35,
  claims: 0.2,
  defense: 0.25,
  tenpai: 0.2,
};

const NEUTRAL_PILLAR_SCORE = 80;

/**
 * Build a fog-of-war-safe 4-pillar match report card and actionable drill
 * recommendation for `seat` from a single-hand or multi-hand replay stream.
 *
 * Inspects strictly public table state (discards, exposed melds, public wall
 * count, and resolved outcomes) plus `seat`'s own concealed hand. Never peeks
 * at opponents' hands, hidden wall tiles, or opponents' concealed gang faces.
 */
export function buildPlayerReportCard(
  frames: readonly ReplayFrameLike[],
  seat: Seat,
  options?: PlayerReportCardOptions,
): PlayerReportCard {
  const maxInsights = Math.max(1, options?.maxInsights ?? 3);
  const threatThreshold = options?.elevatedThreatPctThreshold;
  const ctx = resolveReplayAnalysisContext(frames, options?.context);
  const handSlices = ctx.hands.filter((hand) => hand.recordedSeats.includes(seat));
  const handsPlayed = handSlices.length;

  // Pillar 1: Efficiency accumulators
  let totalDiscards = 0;
  let optimalDiscards = 0;
  let discardWeightSum = 0;
  let shantenCostSum = 0;
  let ukeireCostSum = 0;
  let blunderCount = 0;
  let flushBreakCount = 0;
  let yakuhaiBreakCount = 0;
  let sevenPairsMistakeCount = 0;

  // Pillar 2: Claims accumulators
  let totalWindows = 0;
  let optimalClaims = 0;
  let claimWeightSum = 0;
  let overCallCount = 0;
  let missedTenpaiCount = 0;
  let missedWinCount = 0;

  // Pillar 3: Defense accumulators
  let threatenedDiscards = 0;
  let safeDiscardsUnderThreat = 0;
  let highDangerDiscardsMade = 0;
  let highDangerDiscardsAvoided = 0;
  let dealInCount = 0;
  let threatDiscardDangerSum = 0;

  // Pillar 4: Tenpai & scoring accumulators
  let handsReachedTenpai = 0;
  let gradedTenpaiEntries = 0;
  let tenpaiQualitySum = 0;
  let belowFaanMinTenpaiCount = 0;
  const tenpaiGradeCounts: Record<TenpaiGrade, number> = {
    elite: 0,
    strong: 0,
    playable: 0,
    weak: 0,
    dead: 0,
  };
  let wins = 0;
  let tsumoWins = 0;
  let ronWins = 0;
  let faanSum = 0;
  let maxFaan = 0;
  let highestFaanMinSeen = 0;

  for (const slice of handSlices) {
    const seatHand = ctx.getSeatHandDecisions(slice.handIndex, seat, { includeClaims: true });
    const gradedTenpaiKeys = new Set<string>();
    let reachedTenpaiThisHand = false;

    for (let i = 0; i < slice.frames.length; i++) {
      const curr = slice.frames[i]!;
      const currFrameIndex = slice.frameIndices[i]!;
      const prev = i > 0 ? slice.frames[i - 1]! : null;
      if (curr.state.rules.faanMin > highestFaanMinSeen) {
        highestFaanMinSeen = curr.state.rules.faanMin;
      }

      // Track wins & deal-ins from resolved events (falling back to `lastResult` on state-only transitions).
      let sawWonEvent = false;
      for (const evt of curr.events) {
        if (evt.t !== 'won') continue;
        sawWonEvent = true;
        if (evt.seat === seat) {
          wins++;
          if (evt.selfDraw) tsumoWins++;
          else ronWins++;
          faanSum += evt.faan;
          if (evt.faan > maxFaan) maxFaan = evt.faan;
          reachedTenpaiThisHand = true;
        } else if (!evt.selfDraw && evt.from === seat) {
          dealInCount++;
        }
      }
      if (
        !sawWonEvent &&
        prev &&
        prev.state.phase !== 'resolved' &&
        curr.state.phase === 'resolved' &&
        curr.state.lastResult?.kind === 'win'
      ) {
        const res = curr.state.lastResult;
        if (res.winner === seat) {
          wins++;
          if (res.selfDraw) tsumoWins++;
          else ronWins++;
          faanSum += res.faan;
          if (res.faan > maxFaan) maxFaan = res.faan;
          reachedTenpaiThisHand = true;
        } else if (!res.selfDraw && res.from === seat) {
          dealInCount++;
        }
      }

      if (!prev) continue;

      // 1 & 3. Discard decision efficiency + defensive danger awareness.
      const discard = seatHand.discardByFrameIndex.get(currFrameIndex)?.analysis ?? null;
      if (discard) {
        // Efficiency evaluation.
        const thrownTile = discard.actualDiscard;
        totalDiscards++;
        if (discard.grade === 'optimal') optimalDiscards++;
        discardWeightSum += DECISION_WEIGHT[discard.grade];
        shantenCostSum += Math.max(0, discard.shantenDelta);
        ukeireCostSum += Math.max(0, discard.ukeireDelta);
        if (discard.grade === 'mistake') blunderCount++;
        if (discard.reasons.includes('breaks-flush')) flushBreakCount++;
        if (discard.reasons.includes('breaks-yakuhai-pair')) yakuhaiBreakCount++;

        if (
          discard.grade !== 'optimal' &&
          prev.state.rules.allowSevenPairs &&
          prev.state.melds[seat].length === 0
        ) {
          const spBefore = sevenPairsShanten(prev.state.hands[seat]);
          if (spBefore <= 1) {
            const afterActual = removeFirstFace(prev.state.hands[seat], thrownTile);
            const afterBest = removeFirstFace(prev.state.hands[seat], discard.bestScore.tile);
            if (sevenPairsShanten(afterActual) > sevenPairsShanten(afterBest)) {
              sevenPairsMistakeCount++;
            }
          }
        }

        // Defense evaluation via cached `summarizeFrameDanger` and hand danger assessments.
        const frameDanger = ctx.getFrameDanger(prev.state, seat);
        const opponents = frameDanger.opponentThreats ?? [];
        const underElevatedThreat = opponents.some((opp) =>
          threatThreshold !== undefined
            ? opp.estimatedTenpaiPct >= threatThreshold
            : opp.pressureLevel === 'elevated' || opp.pressureLevel === 'critical',
        );

        if (underElevatedThreat) {
          threatenedDiscards++;
          const tileDangers = ctx.getHandTileDangers(prev.state, seat);
          const thrown = tileDangers.get(faceKey(thrownTile))!;
          threatDiscardDangerSum += thrown.score;

          let minHandTier = 3;
          let minHandScore = 100;
          let maxHandTier = 0;
          for (const assessed of tileDangers.values()) {
            if (assessed.danger < minHandTier) minHandTier = assessed.danger;
            if (assessed.score < minHandScore) minHandScore = assessed.score;
            if (assessed.danger > maxHandTier) maxHandTier = assessed.danger;
          }

          const isSafeDiscard =
            thrown.danger === 0 ||
            (minHandTier >= 1 && thrown.danger === 1 && thrown.score <= minHandScore + 4);
          if (isSafeDiscard) {
            safeDiscardsUnderThreat++;
          }

          if (thrown.danger >= 2 && minHandTier < thrown.danger) {
            highDangerDiscardsMade++;
          } else if (maxHandTier >= 2 && thrown.danger <= 1) {
            highDangerDiscardsAvoided++;
          }
        }

        // 4. Tenpai quality evaluation right after `seat` discards into tenpai.
        const postHand = curr.state.hands[seat];
        const postMelds = curr.state.melds[seat];
        if (postHand.length > 0) {
          const postSh = postDiscardShantenFromAnalysis(prev, curr, seat, discard);
          if (postSh === 0) {
            reachedTenpaiThisHand = true;
            const shapeKey = handShapeKey(postHand, postMelds.length);
            if (!gradedTenpaiKeys.has(shapeKey)) {
              const tGrade = gradeTenpaiHand(curr.state, seat);
              if (tGrade) {
                gradedTenpaiKeys.add(shapeKey);
                gradedTenpaiEntries++;
                tenpaiGradeCounts[tGrade.grade]++;
                tenpaiQualitySum += TENPAI_GRADE_SCORE[tGrade.grade];
                if (tGrade.reasons.includes('below-faan-min')) {
                  belowFaanMinTenpaiCount++;
                }
              }
            }
          }
        }
      }

      // 4b. Check tenpai reached directly after a gang declaration (concealed/promoted/exposed).
      // Every kong atomically draws a replacement tile (`hasDrawn: true`), so inspect the
      // pre-replacement 13-tile-equivalent hand before a replacement-draw win (槓上開花) or
      // subsequent discard.
      const gangEvent = curr.events.find(
        (e): e is Extract<(typeof curr.events)[number], { t: 'gangDeclared' }> =>
          e.t === 'gangDeclared' && e.seat === seat,
      );
      if (gangEvent) {
        const postMelds = curr.state.melds[seat];
        const preReplacementHand = handBeforeGangReplacement(
          prev.state,
          curr.state,
          seat,
          gangEvent.kind,
        );
        if (preReplacementHand && preReplacementHand.length > 0) {
          const special = specialShapeOptionsFromRules(curr.state.rules);
          if (
            shanten({ hand: preReplacementHand, exposedMelds: postMelds.length, ...special }) === 0
          ) {
            reachedTenpaiThisHand = true;
            const shapeKey = handShapeKey(preReplacementHand, postMelds.length);
            if (!gradedTenpaiKeys.has(shapeKey)) {
              const preReplacementState: GameState = {
                ...curr.state,
                hands: { ...curr.state.hands, [seat]: preReplacementHand },
                hasDrawn: false,
                drewThisTurn: false,
              };
              const tGrade = gradeTenpaiHand(preReplacementState, seat);
              if (tGrade) {
                gradedTenpaiKeys.add(shapeKey);
                gradedTenpaiEntries++;
                tenpaiGradeCounts[tGrade.grade]++;
                tenpaiQualitySum += TENPAI_GRADE_SCORE[tGrade.grade];
                if (tGrade.reasons.includes('below-faan-min')) {
                  belowFaanMinTenpaiCount++;
                }
              }
            }
          }
        }
      }

      // 2. Claim discipline evaluation.
      const analysis = seatHand.claimByFrameIndex.get(currFrameIndex)?.analysis ?? null;
      if (analysis) {
        const { actualClaim } = analysis;
        totalWindows++;
        if (analysis.grade === 'optimal') optimalClaims++;
        claimWeightSum += DECISION_WEIGHT[analysis.grade];

        if (analysis.reasons.includes('missed-win')) {
          missedWinCount++;
          missedTenpaiCount++;
        } else if (actualClaim.kind === 'pass') {
          const bestOpt = analysis.options[0];
          if (
            bestOpt &&
            bestOpt.claim.kind !== 'pass' &&
            bestOpt.shanten <= 0 &&
            bestOpt.fitsFaanStrategy &&
            (analysis.grade === 'inaccuracy' || analysis.grade === 'mistake')
          ) {
            missedTenpaiCount++;
          }
        } else if (
          actualClaim.kind !== 'hu' &&
          (analysis.grade === 'inaccuracy' ||
            analysis.grade === 'mistake' ||
            analysis.reasons.includes('opens-into-low-faan') ||
            analysis.reasons.includes('worsens-shanten') ||
            analysis.reasons.includes('dead-wait'))
        ) {
          overCallCount++;
        }
      }
    }

    if (reachedTenpaiThisHand) {
      handsReachedTenpai++;
    }
  }

  // Finalize Pillar 1: Efficiency.
  const hasEfficiencyData = totalDiscards > 0;
  const exactOptimalRatePct = hasEfficiencyData
    ? round1((optimalDiscards / totalDiscards) * 100)
    : 0;
  const discardAccuracyPct = hasEfficiencyData
    ? Math.round((discardWeightSum / totalDiscards) * 100)
    : 100;
  const avgShantenCost = hasEfficiencyData ? round2(shantenCostSum / totalDiscards) : 0;
  const avgUkeireCost = hasEfficiencyData ? round2(ukeireCostSum / totalDiscards) : 0;
  const efficiencyScore = hasEfficiencyData
    ? clampScore(discardAccuracyPct - Math.min(12, avgShantenCost * 15))
    : NEUTRAL_PILLAR_SCORE;
  const efficiency: EfficiencyPillar = {
    grade: scoreToLetterGrade(efficiencyScore),
    score: efficiencyScore,
    totalDiscards,
    optimalDiscards,
    exactOptimalRatePct,
    accuracyPct: discardAccuracyPct,
    avgShantenCost,
    avgUkeireCost,
    blunderCount,
    flushBreakCount,
  };

  // Finalize Pillar 2: Claim Discipline.
  const hasClaimsData = totalWindows > 0;
  const claimAccuracyPct = hasClaimsData ? Math.round((claimWeightSum / totalWindows) * 100) : 100;
  const claimsScore = hasClaimsData
    ? clampScore(claimAccuracyPct - missedWinCount * 20)
    : NEUTRAL_PILLAR_SCORE;
  const claims: ClaimDisciplinePillar = {
    grade: scoreToLetterGrade(claimsScore),
    score: claimsScore,
    totalWindows,
    accuracyPct: claimAccuracyPct,
    optimalClaims,
    overCallCount,
    missedTenpaiCount,
    missedWinCount,
  };

  // Finalize Pillar 3: Defense & Danger Awareness.
  const hasDefenseData = threatenedDiscards > 0 || dealInCount > 0;
  const safeDiscardRatePct =
    threatenedDiscards === 0 ? 100 : round1((safeDiscardsUnderThreat / threatenedDiscards) * 100);
  const avgThreatDiscardDanger =
    threatenedDiscards === 0 ? 0 : round1(threatDiscardDangerSum / threatenedDiscards);
  let defenseScore: number;
  if (!hasDefenseData) {
    defenseScore = NEUTRAL_PILLAR_SCORE;
  } else if (threatenedDiscards > 0) {
    const baseDefense = safeDiscardRatePct * 0.65 + (100 - avgThreatDiscardDanger) * 0.35;
    const recklessPenalty = Math.min(35, (highDangerDiscardsMade / threatenedDiscards) * 45);
    const dealInPenalty = Math.min(30, dealInCount * 15);
    defenseScore = clampScore(baseDefense - recklessPenalty - dealInPenalty);
  } else {
    defenseScore = clampScore(NEUTRAL_PILLAR_SCORE - dealInCount * 20);
  }
  const defense: DefensePillar = {
    grade: scoreToLetterGrade(defenseScore),
    score: defenseScore,
    threatenedDiscards,
    safeDiscardsUnderThreat,
    safeDiscardRatePct,
    highDangerDiscardsMade,
    highDangerDiscardsAvoided,
    dealInCount,
    avgThreatDiscardDanger,
  };

  // Finalize Pillar 4: Tenpai & Scoring Execution.
  const hasTenpaiData = gradedTenpaiEntries > 0 || wins > 0 || totalDiscards >= 4;
  const avgTenpaiQualityScore =
    gradedTenpaiEntries === 0 ? 0 : Math.round(tenpaiQualitySum / gradedTenpaiEntries);
  const avgTenpaiGrade =
    gradedTenpaiEntries === 0 ? null : qualityScoreToTenpaiGrade(avgTenpaiQualityScore);
  const avgFaan = wins === 0 ? 0 : round1(faanSum / wins);
  let tenpaiScore: number;
  if (!hasTenpaiData) {
    tenpaiScore = NEUTRAL_PILLAR_SCORE;
  } else if (gradedTenpaiEntries > 0) {
    const winRate = wins / Math.max(1, handsPlayed);
    const winComponent = Math.min(
      100,
      45 + winRate * 110 + (wins > 0 ? Math.min(18, avgFaan * 3) : 0),
    );
    tenpaiScore = clampScore(avgTenpaiQualityScore * 0.65 + winComponent * 0.35);
  } else if (wins > 0) {
    tenpaiScore = clampScore(75 + Math.min(25, wins * 8 + avgFaan * 3));
  } else {
    tenpaiScore = Math.max(35, 58 - handsPlayed * 5);
  }
  const tenpai: TenpaiExecutionPillar = {
    grade: scoreToLetterGrade(tenpaiScore),
    score: tenpaiScore,
    handsReachedTenpai,
    gradedTenpaiEntries,
    avgTenpaiQualityScore,
    avgTenpaiGrade,
    tenpaiGradeCounts,
    wins,
    tsumoWins,
    ronWins,
    avgFaan,
    maxFaan,
    handsPlayed,
  };

  // Compute weighted overall score across active pillars.
  const activePillars: { id: ReportCardPillarId; score: number; weight: number }[] = [];
  if (hasEfficiencyData) {
    activePillars.push({
      id: 'efficiency',
      score: efficiency.score,
      weight: PILLAR_BASE_WEIGHTS.efficiency,
    });
  }
  if (hasClaimsData) {
    activePillars.push({ id: 'claims', score: claims.score, weight: PILLAR_BASE_WEIGHTS.claims });
  }
  if (hasDefenseData) {
    activePillars.push({
      id: 'defense',
      score: defense.score,
      weight: PILLAR_BASE_WEIGHTS.defense,
    });
  }
  if (hasTenpaiData) {
    activePillars.push({ id: 'tenpai', score: tenpai.score, weight: PILLAR_BASE_WEIGHTS.tenpai });
  }

  let overallScore: number;
  if (activePillars.length === 0) {
    overallScore = 75;
  } else {
    const totalWeight = activePillars.reduce((acc, p) => acc + p.weight, 0);
    const weighted = activePillars.reduce((acc, p) => acc + p.score * p.weight, 0);
    overallScore = clampScore(weighted / totalWeight);
  }
  const overallGrade = scoreToLetterGrade(overallScore);

  const drill = selectRecommendedDrill({
    activePillars,
    efficiency,
    claims,
    defense,
    tenpai,
    flushBreakCount,
    yakuhaiBreakCount,
    sevenPairsMistakeCount,
    belowFaanMinTenpaiCount,
    highestFaanMinSeen,
  });

  const insights = buildInsights({
    activePillars,
    efficiency,
    claims,
    defense,
    tenpai,
    maxInsights,
  });

  return {
    seat,
    overallGrade,
    overallScore,
    handsPlayed,
    totalDecisions: totalDiscards + totalWindows,
    pillars: {
      efficiency,
      claims,
      defense,
      tenpai,
    },
    ...insights,
    ...drill,
  };
}

function selectRecommendedDrill(ctx: {
  activePillars: readonly { id: ReportCardPillarId; score: number; weight: number }[];
  efficiency: EfficiencyPillar;
  claims: ClaimDisciplinePillar;
  defense: DefensePillar;
  tenpai: TenpaiExecutionPillar;
  flushBreakCount: number;
  yakuhaiBreakCount: number;
  sevenPairsMistakeCount: number;
  belowFaanMinTenpaiCount: number;
  highestFaanMinSeen: number;
}): Pick<
  PlayerReportCard,
  'recommendedDrill' | 'recommendedDrillReason' | 'recommendedDrillCause'
> {
  const {
    activePillars,
    efficiency,
    claims,
    defense,
    tenpai,
    flushBreakCount,
    yakuhaiBreakCount,
    sevenPairsMistakeCount,
    belowFaanMinTenpaiCount,
    highestFaanMinSeen,
  } = ctx;

  if (activePillars.length === 0) {
    return {
      recommendedDrill: 'wait-reading',
      recommendedDrillReason:
        'Play a full hand to unlock personalized diagnostics — start with Wait Reading to build hand vision.',
      recommendedDrillCause: { kind: 'nothing-played' },
    };
  }

  // Deterministic weakest pillar selection (tie-break: defense -> claims -> tenpai -> efficiency).
  const tieOrder: Record<ReportCardPillarId, number> = {
    defense: 0,
    claims: 1,
    tenpai: 2,
    efficiency: 3,
  };
  const sorted = [...activePillars].sort(
    (a, b) => a.score - b.score || tieOrder[a.id] - tieOrder[b.id],
  );
  const weakest = sorted[0]!;

  if (weakest.id === 'defense') {
    const details =
      defense.highDangerDiscardsMade > 0
        ? `${defense.highDangerDiscardsMade} high-danger discard${plural(defense.highDangerDiscardsMade)} under threat`
        : `${defense.dealInCount} deal-in${plural(defense.dealInCount)}`;
    return {
      recommendedDrill: 'defense-folding',
      recommendedDrillReason: `Defense was your lowest pillar (${defense.safeDiscardRatePct}% low-risk under threat, ${details}) — drill Defense & Folding against exposed threats.`,
      recommendedDrillCause: { kind: 'lowest-pillar', pillar: 'defense' },
    };
  }

  if (weakest.id === 'claims') {
    const issue =
      claims.missedWinCount > 0
        ? `${claims.missedWinCount} missed winning claim${plural(claims.missedWinCount)}`
        : claims.overCallCount >= claims.missedTenpaiCount && claims.overCallCount > 0
          ? `${claims.overCallCount} over-call${plural(claims.overCallCount)}`
          : `${claims.missedTenpaiCount} missed tenpai claim${plural(claims.missedTenpaiCount)}`;
    return {
      recommendedDrill: 'yakuhai-timing',
      recommendedDrillReason: `Claim Discipline was your lowest pillar (${claims.accuracyPct}% accuracy, ${issue}) — drill Yakuhai & Claim Timing to balance value calls vs passes.`,
      recommendedDrillCause: { kind: 'lowest-pillar', pillar: 'claims' },
    };
  }

  if (weakest.id === 'tenpai') {
    if (
      belowFaanMinTenpaiCount > 0 ||
      flushBreakCount > 0 ||
      (highestFaanMinSeen >= 3 && tenpai.wins > 0 && tenpai.avgFaan < 3)
    ) {
      return {
        recommendedDrill: 'flush-building',
        recommendedDrillReason:
          'Tenpai hands lacked scoring value for the table minimum — drill Flush Building to develop reliable 混一色/清一色 faan.',
        recommendedDrillCause: { kind: 'low-scoring-tenpai' },
      };
    }
    const gradeLabel = tenpai.avgTenpaiGrade ?? 'unreached';
    return {
      recommendedDrill: 'wait-reading',
      recommendedDrillReason: `Tenpai Execution was your lowest pillar (avg wait quality: ${gradeLabel}) — drill Wait Reading to recognize wider multi-way waits.`,
      recommendedDrillCause: { kind: 'lowest-pillar', pillar: 'tenpai' },
    };
  }

  // Weakest pillar is `efficiency`: pick the specific shape drill matching the mistake profile.
  if (
    sevenPairsMistakeCount > 0 &&
    sevenPairsMistakeCount >= flushBreakCount &&
    sevenPairsMistakeCount >= yakuhaiBreakCount
  ) {
    return {
      recommendedDrill: 'seven-pairs',
      recommendedDrillReason: `Broke pair structure on ${sevenPairsMistakeCount} seven-pairs discard${plural(sevenPairsMistakeCount)} — drill Seven Pairs Efficiency to hold pairs cleanly.`,
      recommendedDrillCause: { kind: 'broke-seven-pairs', discards: sevenPairsMistakeCount },
    };
  }

  if (flushBreakCount > 0 && flushBreakCount >= yakuhaiBreakCount) {
    return {
      recommendedDrill: 'flush-building',
      recommendedDrillReason: `Broke flush development on ${flushBreakCount} discard${plural(flushBreakCount)} — drill Flush Building to discard off-suit floaters cleanly.`,
      recommendedDrillCause: { kind: 'broke-flush', discards: flushBreakCount },
    };
  }

  if (yakuhaiBreakCount > 0) {
    return {
      recommendedDrill: 'yakuhai-timing',
      recommendedDrillReason: `Broke value honor pairs on ${yakuhaiBreakCount} discard${plural(yakuhaiBreakCount)} — drill Yakuhai & Claim Timing to preserve value honors.`,
      recommendedDrillCause: { kind: 'broke-value-pairs', discards: yakuhaiBreakCount },
    };
  }

  return {
    recommendedDrill: 'wait-reading',
    recommendedDrillReason: `Discard Efficiency was your lowest pillar (${efficiency.accuracyPct}% accuracy, avg +${efficiency.avgShantenCost} shanten cost) — drill Wait Reading to maximize tile acceptance.`,
    recommendedDrillCause: { kind: 'lowest-pillar', pillar: 'efficiency' },
  };
}

function buildInsights(ctx: {
  activePillars: readonly { id: ReportCardPillarId; score: number; weight: number }[];
  efficiency: EfficiencyPillar;
  claims: ClaimDisciplinePillar;
  defense: DefensePillar;
  tenpai: TenpaiExecutionPillar;
  maxInsights: number;
}): Pick<PlayerReportCard, 'strengths' | 'focusAreas' | 'strengthPillars' | 'focusPillars'> {
  const { activePillars, efficiency, claims, defense, tenpai, maxInsights } = ctx;

  if (activePillars.length === 0) {
    return {
      strengths: [],
      focusAreas: ['Play or load a completed hand to generate full match diagnostics.'],
      strengthPillars: [],
      focusPillars: [],
    };
  }

  type Candidate = { pillar: ReportCardPillarId; score: number; text: string };
  const strengthCandidates: Candidate[] = [];
  const focusCandidates: Candidate[] = [];

  const activeSet = new Set(activePillars.map((p) => p.id));

  if (activeSet.has('efficiency')) {
    if (efficiency.score >= 82) {
      strengthCandidates.push({
        pillar: 'efficiency',
        score: efficiency.score,
        text: `Sharp discard efficiency (${efficiency.accuracyPct}% accuracy, ${efficiency.exactOptimalRatePct}% exact optimal).`,
      });
    } else if (efficiency.score < 78) {
      focusCandidates.push({
        pillar: 'efficiency',
        score: efficiency.score,
        text: `Tighten discard efficiency (${efficiency.accuracyPct}% accuracy, ${efficiency.blunderCount} blunder${plural(efficiency.blunderCount)}, avg +${efficiency.avgShantenCost} shanten cost).`,
      });
    }
  }

  if (activeSet.has('claims')) {
    if (claims.score >= 82) {
      strengthCandidates.push({
        pillar: 'claims',
        score: claims.score,
        text: `Disciplined claim timing (${claims.accuracyPct}% across ${claims.totalWindows} claim window${plural(claims.totalWindows)}).`,
      });
    } else if (claims.score < 78) {
      const parts: string[] = [];
      if (claims.missedWinCount > 0) {
        parts.push(`${claims.missedWinCount} missed win${plural(claims.missedWinCount)}`);
      }
      if (claims.overCallCount > 0) {
        parts.push(`${claims.overCallCount} over-call${plural(claims.overCallCount)}`);
      }
      if (claims.missedTenpaiCount > claims.missedWinCount) {
        const missed = claims.missedTenpaiCount - claims.missedWinCount;
        parts.push(`${missed} missed tenpai claim${plural(missed)}`);
      }
      const detail = parts.length > 0 ? ` (${parts.join(', ')})` : '';
      focusCandidates.push({
        pillar: 'claims',
        score: claims.score,
        text: `Sharpen claim discipline${detail} — pass low-faan opens and take strong tenpai calls.`,
      });
    }
  }

  if (activeSet.has('defense')) {
    if (defense.score >= 82) {
      strengthCandidates.push({
        pillar: 'defense',
        score: defense.score,
        text: `Calm defense under pressure (${defense.safeDiscardRatePct}% low-risk discards, ${defense.dealInCount} deal-in${plural(defense.dealInCount)}).`,
      });
    } else if (defense.score < 78) {
      focusCandidates.push({
        pillar: 'defense',
        score: defense.score,
        text: `Respect opponent threats (${defense.safeDiscardRatePct}% low-risk under threat, ${defense.highDangerDiscardsMade} high-danger discard${plural(defense.highDangerDiscardsMade)}, ${defense.dealInCount} deal-in${plural(defense.dealInCount)}).`,
      });
    }
  }

  if (activeSet.has('tenpai')) {
    if (tenpai.score >= 82) {
      const winSummary =
        tenpai.wins > 0
          ? `${tenpai.wins} win${plural(tenpai.wins)} averaging ${tenpai.avgFaan} faan`
          : `${tenpai.handsReachedTenpai}/${tenpai.handsPlayed} hands reached tenpai`;
      strengthCandidates.push({
        pillar: 'tenpai',
        score: tenpai.score,
        text: `Strong tenpai execution (${winSummary}${tenpai.avgTenpaiGrade ? `, ${tenpai.avgTenpaiGrade} waits` : ''}).`,
      });
    } else if (tenpai.score < 78) {
      const detail =
        tenpai.gradedTenpaiEntries === 0
          ? `reached tenpai in 0/${tenpai.handsPlayed} hands`
          : `average wait quality ${tenpai.avgTenpaiGrade ?? 'weak'} (${tenpai.wins} win${plural(tenpai.wins)})`;
      focusCandidates.push({
        pillar: 'tenpai',
        score: tenpai.score,
        text: `Build wider, higher-scoring tenpai hands (${detail}).`,
      });
    }
  }

  strengthCandidates.sort((a, b) => b.score - a.score);
  focusCandidates.sort((a, b) => a.score - b.score);

  const strengths = strengthCandidates.slice(0, maxInsights);
  const focusAreas = focusCandidates.slice(0, maxInsights);
  return {
    strengths: strengths.map((s) => s.text),
    focusAreas: focusAreas.map((f) => f.text),
    strengthPillars: strengths.map((s) => s.pillar),
    focusPillars: focusAreas.map((f) => f.pillar),
  };
}

function handBeforeGangReplacement(
  prevState: GameState,
  currState: GameState,
  seat: Seat,
  kind: 'concealed' | 'promoted' | 'exposed',
): Tile[] | null {
  const postHand = currState.hands[seat];
  const postMelds = currState.melds[seat];
  const expectedLen = 13 - postMelds.length * 3;
  if (expectedLen <= 0) return null;
  if (postHand.length === expectedLen) return postHand;
  if (postHand.length !== expectedLen + 1) return null;

  const prevHand = prevState.hands[seat];
  const prevMelds = prevState.melds[seat];
  if (kind === 'promoted') {
    const promoted = postMelds.find(
      (m, idx) => m.kind === 'gang-promoted' && prevMelds[idx]?.kind === 'peng',
    );
    const face = promoted?.tiles[0];
    if (face && prevHand.some((t) => sameFace(t, face))) {
      const derived = removeFirstFace(prevHand, face);
      if (derived.length === expectedLen) return derived;
    }
  } else {
    const targetKind = kind === 'concealed' ? 'gang-concealed' : 'gang-exposed';
    const added =
      postMelds.length > prevMelds.length && postMelds[postMelds.length - 1]?.kind === targetKind
        ? postMelds[postMelds.length - 1]
        : undefined;
    const face = added?.tiles[0];
    const toRemove = kind === 'concealed' ? 4 : 3;
    if (face) {
      let derived = [...prevHand];
      let removed = 0;
      for (let k = 0; k < toRemove; k++) {
        if (!derived.some((t) => sameFace(t, face))) break;
        derived = removeFirstFace(derived, face);
        removed++;
      }
      if (removed === toRemove && derived.length === expectedLen) return derived;
    }
  }

  return postHand.slice(0, -1);
}

function handShapeKey(hand: readonly Tile[], meldCount: number): string {
  const counts = new Uint8Array(34);
  for (const t of hand) {
    counts[faceKey(t)]!++;
  }
  let key = `${meldCount}:`;
  for (let k = 0; k < 34; k++) {
    const c = counts[k]!;
    if (c > 0) key += `${k}x${c},`;
  }
  return key;
}

function scoreToLetterGrade(score: number): ReportCardGrade {
  if (score >= 90) return 'S';
  if (score >= 80) return 'A';
  if (score >= 68) return 'B';
  if (score >= 55) return 'C';
  return 'D';
}

function qualityScoreToTenpaiGrade(score: number): TenpaiGrade {
  if (score >= 92) return 'elite';
  if (score >= 76) return 'strong';
  if (score >= 55) return 'playable';
  if (score >= 28) return 'weak';
  return 'dead';
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function plural(count: number): string {
  return count === 1 ? '' : 's';
}
