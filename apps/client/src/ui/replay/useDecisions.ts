import { useCallback, useMemo } from 'react';
import { useI18n } from '../../i18n';
import { markerText } from '../../i18n/highlights';
import { usePlayback } from '../../replay/playback';
import { useHandNumber } from './chapters';
import { type ScaledHeatmapMarker, buildScaledHeatmap, mistakesAround } from './heatmapHelpers';
import { povSeat } from './seats';

/** How the point-of-view seat played, as the timeline shows it. */
export interface Decisions {
  markers: readonly ScaledHeatmapMarker[];
  /** Go to the mistake before or after this frame; undefined when there is none. */
  previousMistake: (() => void) | undefined;
  nextMistake: (() => void) | undefined;
}

export function useDecisions(): Decisions {
  const { rawFrames, visibleSeqs, totalFrames, cursor, pov, header, goto } = usePlayback();
  const seat = povSeat(pov, header.localSeat);
  const markers = useMemo(
    () => buildScaledHeatmap(rawFrames, seat, visibleSeqs, totalFrames),
    [rawFrames, seat, visibleSeqs, totalFrames],
  );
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
