import {
  type DecisionGrade,
  type DiscardAnalysis,
  type GameState,
  type HandTrajectorySummary,
  type KeyMoment,
  type ReplayFrameLike,
  type Seat,
  type Tile,
  analyzeDiscardDecision,
  analyzeHandTrajectory,
} from '@mahjong/game-logic';

export interface MappedKeyMoment extends KeyMoment {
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
 * Find whether the player at `seat` is about to discard right after `cursor`
 * (or just discarded at `cursor`, using the preceding raw frame as `preState`)
 * so the "What Would You Have Done?" practice toggle can prompt a guess.
 */
export function findGuessableMove(
  rawFrames: readonly ReplayFrameLike[],
  visibleSeqs: readonly number[],
  cursor: number,
  seat: Seat,
): GuessableDiscardMove | null {
  const rawIdx = visibleSeqs[cursor];
  if (rawIdx === undefined) return null;

  // Case 1: Current frame is right before `seat`'s discard (next raw frame discards).
  const nextRaw = rawFrames[rawIdx + 1];
  const curRaw = rawFrames[rawIdx];
  if (curRaw && nextRaw) {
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
  if (curRaw && rawIdx > 0) {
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

export const GRADE_META: Record<
  DecisionGrade,
  { label: string; color: string; bg: string; border: string }
> = {
  optimal: {
    label: 'Optimal',
    color: '#6dd19c',
    bg: 'rgba(58,160,102,0.18)',
    border: 'rgba(109,209,156,0.45)',
  },
  good: {
    label: 'Good',
    color: '#e7bc72',
    bg: 'rgba(216,168,90,0.16)',
    border: 'rgba(216,168,90,0.42)',
  },
  inaccuracy: {
    label: 'Inaccuracy',
    color: '#f0b27a',
    bg: 'rgba(240,178,122,0.16)',
    border: 'rgba(240,178,122,0.45)',
  },
  mistake: {
    label: 'Mistake',
    color: '#eb8f80',
    bg: 'rgba(177,77,58,0.22)',
    border: 'rgba(235,143,128,0.5)',
  },
};
