import {
  type ReplayFrameLike,
  createReplayAnalysisContext,
  emptyState,
  reduce,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { HEATMAP_COLORS, QUICKLY_GRADED, buildScaledHeatmap } from './heatmapHelpers';

describe('heatmapHelpers', () => {
  it('scales decision heatmap markers onto [0, 1] visible timeline ratios', () => {
    const s0 = emptyState();
    const r1 = reduce(s0, { t: 'startHand', seed: 42, dealer: 0 });
    const r2 = reduce(r1.state, { t: 'discard', seat: 0, tile: r1.state.hands[0][0]! });
    const frames: ReplayFrameLike[] = [
      { seq: 0, state: s0, events: [] },
      { seq: 1, state: r1.state, events: r1.events },
      { seq: 2, state: r2.state, events: r2.events },
    ];

    const markers = buildScaledHeatmap(frames, 0, [0, 1, 2], 3);
    expect(markers).toHaveLength(1);
    expect(markers[0]?.visibleCursor).toBe(2);
    expect(markers[0]?.ratio).toBe(1);
    expect(HEATMAP_COLORS[markers[0]!.severity]).toMatch(/^#[0-9a-f]{6}$/i);
    expect(QUICKLY_GRADED).toBe(300);
  });

  it('reuses a shared ReplayAnalysisContext and caches seat evaluations for downstream consumers', () => {
    const s0 = emptyState();
    const r1 = reduce(s0, { t: 'startHand', seed: 42, dealer: 0 });
    const r2 = reduce(r1.state, { t: 'discard', seat: 0, tile: r1.state.hands[0][0]! });
    const frames: ReplayFrameLike[] = [
      { seq: 0, state: s0, events: [] },
      { seq: 1, state: r1.state, events: r1.events },
      { seq: 2, state: r2.state, events: r2.events },
    ];

    const standalone = buildScaledHeatmap(frames, 0, [0, 1, 2], 3);
    const context = createReplayAnalysisContext(frames);
    expect(context.hasFullSeatEvaluation(0, { includeClaims: true })).toBe(false);

    const shared = buildScaledHeatmap(frames, 0, [0, 1, 2], 3, context);
    expect(shared).toEqual(standalone);
    expect(context.hasFullSeatEvaluation(0, { includeClaims: true })).toBe(true);
    expect(context.hasFullSeatEvaluation(1, { includeClaims: true })).toBe(false);
  });

  it('returns empty markers for single-frame or empty replays', () => {
    expect(buildScaledHeatmap([], 0, [], 0)).toEqual([]);
  });
});
