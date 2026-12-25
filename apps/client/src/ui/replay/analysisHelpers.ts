import {
  type DecisionFacts,
  type DecisionGrade,
  type DiscardAnalysis,
  type GameState,
  type HandEfficiencyResult,
  type HandTrajectorySummary,
  type KeyMoment,
  type MatchAnalysisSummary,
  type MatchTurningPoint,
  type ReplayFrameLike,
  SEATS,
  type Seat,
  type Tile,
  analyzeDiscardDecision,
  analyzeHandTrajectory,
  analyzeMatchFrames,
  evaluateHandEfficiency,
  momentFacts,
  recordedSeats,
  shownSeatsByFrame,
  splitFramesByHand,
} from '@mahjong/game-logic';

export type { HandEfficiencyResult, MatchAnalysisSummary };

export interface MappedMatchTurningPoint extends MatchTurningPoint {
  facts: DecisionFacts;
  visibleCursor: number;
}

export interface ReplayMatchBreakdown {
  summary: MatchAnalysisSummary;
  handStartCursors: number[];
  biggestTurningPoint: MappedMatchTurningPoint | null;
}

export interface MappedKeyMoment extends KeyMoment {
  facts: DecisionFacts;
  visibleCursor: number;
}

export interface ReplayReviewSummary {
  trajectory: HandTrajectorySummary;
  keyMoments: MappedKeyMoment[];
  decisionCursors: Array<{ rawSeq: number; visibleCursor: number; analysis: DiscardAnalysis }>;
}

export interface GuessableDiscardMove {
  preState: GameState;
  seat: Seat;
  actualDiscard: Tile;
  actualAnalysis: DiscardAnalysis;
  nextVisibleCursor: number;
}

/**
 * Map a raw replay frame `seq` onto its nearest visible-frame cursor index.
 */
export function mapRawSeqToVisibleCursor(rawSeq: number, visibleSeqs: readonly number[]): number {
  if (visibleSeqs.length === 0) return 0;
  for (let i = 0; i < visibleSeqs.length; i++) {
    if (visibleSeqs[i]! >= rawSeq) return i;
  }
  return visibleSeqs.length - 1;
}

/**
 * Run full-hand trajectory + claim analysis for `seat` across recorded replay
 * frames and attach visible-cursor jump indices to every decision & key moment.
 */
export function buildReplayReview(
  rawFrames: readonly ReplayFrameLike[],
  seat: Seat,
  visibleSeqs: readonly number[],
): ReplayReviewSummary {
  const trajectory = analyzeHandTrajectory(rawFrames, seat, { includeClaims: true });
  const keyMoments: MappedKeyMoment[] = trajectory.keyMoments.map((km) => ({
    ...km,
    facts: momentFacts(trajectory, km),
    visibleCursor: mapRawSeqToVisibleCursor(km.seq, visibleSeqs),
  }));
  const decisionCursors = trajectory.decisions.map((d) => ({
    rawSeq: d.seq,
    visibleCursor: mapRawSeqToVisibleCursor(d.seq, visibleSeqs),
    analysis: d.analysis,
  }));
  return { trajectory, keyMoments, decisionCursors };
}

/**
 * Run multi-hand match analytics (`analyzeMatchFrames`) for `seat` across
 * recorded replay frames and map each hand's start and the biggest turning
 * point onto visible-frame cursor indices.
 */
export function buildReplayMatchBreakdown(
  rawFrames: readonly ReplayFrameLike[],
  seat: Seat,
  visibleSeqs: readonly number[],
): ReplayMatchBreakdown {
  const summary = analyzeMatchFrames(rawFrames, seat);
  const handStartCursors = summary.hands.map((h) =>
    mapRawSeqToVisibleCursor(h.startSeq, visibleSeqs),
  );
  const turningPoint = summary.biggestTurningPoint;
  const biggestTurningPoint: MappedMatchTurningPoint | null = turningPoint
    ? {
        ...turningPoint,
        facts: momentFacts(
          summary.hands.find((h) => h.handIndex === turningPoint.handIndex)!.trajectory,
          turningPoint,
        ),
        visibleCursor: mapRawSeqToVisibleCursor(turningPoint.seq, visibleSeqs),
      }
    : null;
  return { summary, handStartCursors, biggestTurningPoint };
}

/**
 * Find whether the player at `seat` is about to discard right after `cursor`
 * (or just discarded at `cursor`, using the preceding raw frame as `preState`)
 * so the "What Would You Have Done?" practice toggle can prompt a guess.
 * There is nothing to guess from while the recording hides that seat's hand.
 */
export function findGuessableMove(
  rawFrames: readonly ReplayFrameLike[],
  visibleSeqs: readonly number[],
  cursor: number,
  seat: Seat,
): GuessableDiscardMove | null {
  const rawIdx = visibleSeqs[cursor];
  if (rawIdx === undefined) return null;
  const shownSeats = shownSeatsByFrame(rawFrames);

  // Case 1: Current frame is right before `seat`'s discard (next raw frame discards).
  const nextRaw = rawFrames[rawIdx + 1];
  const curRaw = rawFrames[rawIdx];
  if (curRaw && nextRaw && shownSeats[rawIdx]!.includes(seat)) {
    const disc = nextRaw.events.find((e) => e.t === 'discarded' && e.seat === seat);
    if (disc && disc.t === 'discarded') {
      try {
        const actualAnalysis = analyzeDiscardDecision(curRaw.state, seat, disc.tile);
        return {
          preState: curRaw.state,
          seat,
          actualDiscard: disc.tile,
          actualAnalysis,
          nextVisibleCursor: mapRawSeqToVisibleCursor(nextRaw.seq, visibleSeqs),
        };
      } catch {
        return null;
      }
    }
  }

  // Case 2: Current frame *is* `seat`'s discard frame; use `rawIdx - 1` as pre-discard state.
  if (curRaw && rawIdx > 0 && shownSeats[rawIdx - 1]!.includes(seat)) {
    const prevRaw = rawFrames[rawIdx - 1];
    const disc = curRaw.events.find((e) => e.t === 'discarded' && e.seat === seat);
    if (prevRaw && disc && disc.t === 'discarded') {
      try {
        const actualAnalysis = analyzeDiscardDecision(prevRaw.state, seat, disc.tile);
        return {
          preState: prevRaw.state,
          seat,
          actualDiscard: disc.tile,
          actualAnalysis,
          nextVisibleCursor: cursor,
        };
      } catch {
        return null;
      }
    }
  }

  return null;
}

const EFFICIENCY_MAX_DRAWS = 18;

/**
 * Extract the opening-hand efficiency benchmark (`evaluateHandEfficiency`) for
 * `seat` from the first hand whose whole table was recorded. Returns `null`
 * for online and LAN replays: they hide the wall the benchmark draws from.
 */
export function extractOpeningHandEfficiency(
  rawFrames: readonly ReplayFrameLike[],
  seat: Seat,
): HandEfficiencyResult | null {
  const fullTableHands = splitFramesByHand(rawFrames).filter(
    (hand) => recordedSeats(hand).length === SEATS.length,
  );
  for (const frame of fullTableHands.flat()) {
    const state = frame.state;
    const hand = state.hands[seat];
    const melds = state.melds[seat];
    if (
      !Array.isArray(hand) ||
      hand.length !== 13 ||
      (Array.isArray(melds) && melds.length > 0) ||
      !Array.isArray(state.wall) ||
      state.wall.length === 0
    ) {
      continue;
    }
    try {
      // Engine draws from the tail of `state.wall` (`wall.pop()`), while
      // `evaluateHandEfficiency` consumes `wall[0], wall[1], ...`.
      const orderedDrawWall = [...state.wall].reverse();
      return evaluateHandEfficiency({
        hand,
        wall: orderedDrawWall,
        rules: state.rules,
        maxDraws: Math.min(EFFICIENCY_MAX_DRAWS, orderedDrawWall.length),
      });
    } catch {
      return null;
    }
  }
  return null;
}

/** Accuracy of a graded seat or hand; a dash where there was no decision to grade. */
export function formatAccuracy(
  graded: { accuracyPct: number; decisions: number } | undefined,
): string {
  return graded && graded.decisions > 0 ? `${graded.accuracyPct}%` : '—';
}

/** The red of a mistake, light enough to read on its own tint. */
export const MISTAKE_TEXT = '#f2a397';

export const GRADE_META: Record<DecisionGrade, { color: string; bg: string; border: string }> = {
  optimal: {
    color: '#6dd19c',
    bg: 'rgba(58,160,102,0.18)',
    border: 'rgba(109,209,156,0.45)',
  },
  good: {
    color: '#e7bc72',
    bg: 'rgba(216,168,90,0.16)',
    border: 'rgba(216,168,90,0.42)',
  },
  inaccuracy: {
    color: '#f0b27a',
    bg: 'rgba(240,178,122,0.16)',
    border: 'rgba(240,178,122,0.45)',
  },
  mistake: {
    color: MISTAKE_TEXT,
    bg: 'rgba(177,77,58,0.22)',
    border: 'rgba(235,143,128,0.5)',
  },
};
