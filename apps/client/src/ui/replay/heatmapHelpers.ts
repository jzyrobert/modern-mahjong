import {
  analyzeHandTrajectory,
  buildDecisionHeatmap,
  type DecisionFacts,
  type DecisionGrade,
  type HeatmapSeverity,
  momentFacts,
  type ReplayAnalysisContext,
  type ReplayFrameLike,
  type Seat,
} from '@mahjong/game-logic';
import { mapRawSeqToVisibleCursor } from './analysisHelpers';

/** Frames, about three hands: a longer match defers heavy grading so sheets and POV switches stay responsive. */
export const QUICKLY_GRADED = 300;

export interface ScaledHeatmapMarker {
  seq: number;
  visibleCursor: number;
  /** Normalized horizontal position in [0, 1] along the visible replay timeline. */
  ratio: number;
  severity: HeatmapSeverity;
  grade: DecisionGrade;
  kind: 'discard' | 'claim';
  /** The engine's English; `markerText` words `facts` for the other languages. */
  label: string;
  facts: DecisionFacts;
}

export const HEATMAP_COLORS: Record<HeatmapSeverity, string> = {
  0: '#6dd19c', // optimal
  1: '#d8a85a', // good
  2: '#f0b27a', // inaccuracy
  3: '#eb8f80', // mistake
};

/** The nearest mistakes before and after `cursor`, where there are any. */
export function mistakesAround(
  markers: readonly Pick<ScaledHeatmapMarker, 'visibleCursor' | 'grade'>[],
  cursor: number,
): { previous: number | undefined; next: number | undefined } {
  const at = markers.filter((m) => m.grade === 'mistake').map((m) => m.visibleCursor);
  return { previous: at.findLast((c) => c < cursor), next: at.find((c) => c > cursor) };
}

/**
 * Build timeline-ready heatmap markers for `seat` scaled onto the visible
 * cursor axis `[0..totalFrames - 1]`. Deduplicates multiple markers falling
 * on the same visible cursor by keeping the highest-severity decision so
 * mistakes are never hidden behind optimal ticks.
 */
export function buildScaledHeatmap(
  rawFrames: readonly ReplayFrameLike[],
  seat: Seat,
  visibleSeqs: readonly number[],
  totalFrames: number,
  context?: ReplayAnalysisContext,
): ScaledHeatmapMarker[] {
  if (rawFrames.length < 2 || totalFrames <= 1) return [];
  const trajectory = analyzeHandTrajectory(rawFrames, seat, {
    includeClaims: true,
    ...(context ? { context } : {}),
  });
  const rawMarkers = buildDecisionHeatmap(trajectory, rawFrames);
  const byCursor = new Map<number, ScaledHeatmapMarker>();
  const denom = Math.max(1, totalFrames - 1);

  for (const m of rawMarkers) {
    const visibleCursor = mapRawSeqToVisibleCursor(m.seq, visibleSeqs);
    const ratio = Math.max(0, Math.min(1, visibleCursor / denom));
    const existing = byCursor.get(visibleCursor);
    if (!existing || m.severity >= existing.severity) {
      byCursor.set(visibleCursor, {
        seq: m.seq,
        visibleCursor,
        ratio,
        severity: m.severity,
        grade: m.grade,
        kind: m.kind,
        label: m.label,
        facts: momentFacts(trajectory, {
          seq: m.seq,
          kind: m.kind === 'claim' ? 'claim-mistake' : 'discard-mistake',
        }),
      });
    }
  }

  return [...byCursor.values()].sort((a, b) => a.visibleCursor - b.visibleCursor);
}
