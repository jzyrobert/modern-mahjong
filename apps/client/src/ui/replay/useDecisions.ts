import type { ReplayAnalysisContext, Seat } from '@mahjong/game-logic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useI18n } from '../../i18n';
import { markerText } from '../../i18n/highlights';
import { usePlayback } from '../../replay/playback';
import type { ReplayFrame } from '../../replay/types';
import { useHandNumber } from './chapters';
import {
  QUICKLY_GRADED,
  type ScaledHeatmapMarker,
  buildScaledHeatmap,
  mistakesAround,
} from './heatmapHelpers';
import { povSeat } from './seats';

const EMPTY_MARKERS: readonly ScaledHeatmapMarker[] = [];

interface DeferredHeatmap {
  rawFrames: readonly ReplayFrame[];
  seat: Seat;
  visibleSeqs: readonly number[];
  totalFrames: number;
  analysisContext: ReplayAnalysisContext;
  markers: readonly ScaledHeatmapMarker[];
}

/** How the point-of-view seat played, as the timeline shows it. */
export interface Decisions {
  markers: readonly ScaledHeatmapMarker[];
  /** Go to the mistake before or after this frame; undefined when there is none. */
  previousMistake: (() => void) | undefined;
  nextMistake: (() => void) | undefined;
}

export function useDecisions(): Decisions {
  const { rawFrames, visibleSeqs, totalFrames, cursor, pov, header, goto, analysisContext } =
    usePlayback();
  const seat = povSeat(pov, header.localSeat);

  const [deferred, setDeferred] = useState<DeferredHeatmap | null>(null);
  const deferredMarkers =
    deferred !== null &&
    deferred.rawFrames === rawFrames &&
    deferred.seat === seat &&
    deferred.visibleSeqs === visibleSeqs &&
    deferred.totalFrames === totalFrames &&
    deferred.analysisContext === analysisContext
      ? deferred.markers
      : null;

  // Grade synchronously for short replays, unrecorded seats, or seats already
  // cached in the shared ReplayAnalysisContext; defer heavy uncached replays
  // so mount and POV switches stay responsive.
  const immediate =
    deferredMarkers === null &&
    (rawFrames.length <= QUICKLY_GRADED ||
      !analysisContext.recordedSeatSet.has(seat) ||
      analysisContext.hasFullSeatEvaluation(seat, { includeClaims: true }));

  const syncMarkers = useMemo(
    () =>
      immediate
        ? buildScaledHeatmap(rawFrames, seat, visibleSeqs, totalFrames, analysisContext)
        : null,
    [immediate, rawFrames, seat, visibleSeqs, totalFrames, analysisContext],
  );

  useEffect(() => {
    if (immediate || deferredMarkers !== null) return;
    const timer = setTimeout(() => {
      const computed = buildScaledHeatmap(
        rawFrames,
        seat,
        visibleSeqs,
        totalFrames,
        analysisContext,
      );
      setDeferred({
        rawFrames,
        seat,
        visibleSeqs,
        totalFrames,
        analysisContext,
        markers: computed,
      });
    }, 0);
    return () => clearTimeout(timer);
  }, [immediate, deferredMarkers, rawFrames, seat, visibleSeqs, totalFrames, analysisContext]);

  const markers = syncMarkers ?? deferredMarkers ?? EMPTY_MARKERS;

  return useMemo(() => {
    const { previous, next } = mistakesAround(markers, cursor);
    return {
      markers,
      previousMistake: previous === undefined ? undefined : () => goto(previous),
      nextMistake: next === undefined ? undefined : () => goto(next),
    };
  }, [markers, cursor, goto]);
}

/**
 * Makes the timeline one slider to a screen reader: it says the frame and how
 * the decision on it was graded, which the coloured ticks only show.
 */
export function useTimelineSlider(markers: readonly ScaledHeatmapMarker[]) {
  const { r, locale, claims } = useI18n();
  const { cursor, totalFrames, state, step } = usePlayback();
  const hand = useHandNumber();
  const marker = markers.find((m) => m.visibleCursor === cursor);
  const status = r.status(state.prevailingWind, hand, cursor + 1, totalFrames);
  const text = marker ? `${status} · ${markerText(marker, locale, claims)}` : status;
  const onAccessibilityAction = useCallback(
    (e: { nativeEvent: { actionName: string } }) =>
      step(e.nativeEvent.actionName === 'increment' ? 1 : -1),
    [step],
  );
  return {
    accessibilityLabel: r.timeline,
    accessibilityRole: 'adjustable',
    accessibilityActions: [{ name: 'increment' }, { name: 'decrement' }],
    onAccessibilityAction,
    'aria-valuemin': 1,
    'aria-valuemax': totalFrames,
    'aria-valuenow': cursor + 1,
    'aria-valuetext': text,
  } as const;
}
