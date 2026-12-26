import {
  type ReplayFrameLike,
  SEATS,
  compareSeatAccuracy,
  emptyState,
  reduce,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { buildReplayFixture } from '../../replay/fixture';
import {
  buildReplayMatchBreakdown,
  buildReplayReview,
  createReplayAnalysisContext,
  extractOpeningHandEfficiency,
  findGuessableMove,
  formatAccuracy,
  mapRawSeqToVisibleCursor,
} from './analysisHelpers';
import { buildReplayHighlights } from './highlightsHelpers';
import { buildReplayReportCard } from './reportCardHelpers';

function buildShortReplayFrames(): ReplayFrameLike[] {
  const s0 = emptyState();
  // Dealer (seat 0) opens with 14 tiles (`hasDrawn: true`) and discards first.
  const r1 = reduce(s0, { t: 'startHand', seed: 42, dealer: 0 });
  const discardTile = r1.state.hands[0][0]!;
  const r2 = reduce(r1.state, { t: 'discard', seat: 0, tile: discardTile });
  return [
    { seq: 0, state: s0, events: [] },
    { seq: 1, state: r1.state, events: r1.events },
    { seq: 2, state: r2.state, events: r2.events },
  ];
}

describe('replay analysisHelpers', () => {
  it('maps raw sequence numbers onto visible cursor indices', () => {
    const visible = [0, 2, 5, 9];
    expect(mapRawSeqToVisibleCursor(0, visible)).toBe(0);
    expect(mapRawSeqToVisibleCursor(3, visible)).toBe(2);
    expect(mapRawSeqToVisibleCursor(5, visible)).toBe(2);
    expect(mapRawSeqToVisibleCursor(99, visible)).toBe(3);
  });

  it('builds a full replay review with mapped decision cursors and finds guessable moves', () => {
    const frames = buildShortReplayFrames();
    const visible = [0, 1, 2];
    const review = buildReplayReview(frames, 0, visible);

    expect(review.trajectory.decisions).toHaveLength(1);
    expect(review.decisionCursors[0]?.visibleCursor).toBe(2);
    expect(review.trajectory.accuracyPct).toBeGreaterThanOrEqual(0);
    expect(review.trajectory.accuracyPct).toBeLessThanOrEqual(100);

    // At frame 1 (pre-discard), finds seat 0's upcoming discard move.
    const guessAtPre = findGuessableMove(frames, visible, 1, 0);
    expect(guessAtPre).not.toBeNull();
    expect(guessAtPre?.preState.hands[0].length).toBe(14);
    expect(guessAtPre?.nextVisibleCursor).toBe(2);

    // At frame 2 (the discard frame itself), also resolves using frame 1 as preState.
    const guessAtDiscard = findGuessableMove(frames, visible, 2, 0);
    expect(guessAtDiscard).not.toBeNull();
    expect(guessAtDiscard?.nextVisibleCursor).toBe(2);

    // Other seats have no guessable move on frame 1.
    expect(findGuessableMove(frames, visible, 1, 1)).toBeNull();
  });

  it('extracts opening hand efficiency when the whole table was recorded', () => {
    const frames = buildShortReplayFrames();

    // Seat 1 opens with 13 tiles + full draw wall on frame 1.
    const eff1 = extractOpeningHandEfficiency(frames, 1);
    expect(eff1).not.toBeNull();
    expect(eff1?.initialShanten).toBeGreaterThanOrEqual(0);
    expect(eff1?.finalShanten).toBeLessThanOrEqual(eff1?.initialShanten ?? 8);

    // Dealer (seat 0) reaches 13 tiles after opening discard on frame 2.
    const eff0 = extractOpeningHandEfficiency(frames, 0);
    expect(eff0).not.toBeNull();
  });

  it('derives nothing from the placeholder tiles of an online replay', () => {
    const { frames } = buildReplayFixture({ hands: 1, online: true });
    const visible = frames.map((frame) => frame.seq);
    const guessable = SEATS.filter((seat) =>
      visible.some((cursor) => findGuessableMove(frames, visible, cursor, seat)),
    );
    expect(guessable).toEqual([0]);
    for (const seat of SEATS) expect(extractOpeningHandEfficiency(frames, seat)).toBeNull();
  });

  it('shows no accuracy where there was no decision to grade', () => {
    expect(formatAccuracy({ accuracyPct: 87, decisions: 9 })).toBe('87%');
    expect(formatAccuracy({ accuracyPct: 100, decisions: 0 })).toBe('—');
    expect(formatAccuracy(undefined)).toBe('—');
  });

  it('builds a multi-hand match breakdown with mapped hand cursors and biggest turning point', () => {
    const s0 = emptyState();
    const h1Start = reduce(s0, { t: 'startHand', seed: 42, dealer: 0 });
    const h1Disc = reduce(h1Start.state, {
      t: 'discard',
      seat: 0,
      tile: h1Start.state.hands[0][0]!,
    });
    const h2Start = reduce(s0, { t: 'startHand', seed: 99, dealer: 1 });
    const h2Disc = reduce(h2Start.state, {
      t: 'discard',
      seat: 1,
      tile: h2Start.state.hands[1][0]!,
    });
    const frames: ReplayFrameLike[] = [
      { seq: 0, state: s0, events: [] },
      { seq: 1, state: h1Start.state, events: h1Start.events },
      { seq: 2, state: h1Disc.state, events: h1Disc.events },
      { seq: 3, state: h2Start.state, events: h2Start.events },
      { seq: 4, state: h2Disc.state, events: h2Disc.events },
    ];
    const visible = [0, 1, 2, 3, 4];
    const breakdown = buildReplayMatchBreakdown(frames, 0, visible);

    expect(breakdown.summary.hands).toHaveLength(2);
    expect(breakdown.handStartCursors).toEqual([1, 3]);
    expect(breakdown.summary.overallAccuracyPct).toBeGreaterThanOrEqual(0);
    expect(breakdown.summary.overallAccuracyPct).toBeLessThanOrEqual(100);
    if (breakdown.biggestTurningPoint) {
      expect(breakdown.biggestTurningPoint.visibleCursor).toBeGreaterThanOrEqual(0);
      expect(breakdown.biggestTurningPoint.visibleCursor).toBeLessThan(visible.length);
    }
  });

  it('produces identical review, breakdown, opening efficiency, report card, highlights, and guessable moves when sharing one ReplayAnalysisContext across all 4 seats', () => {
    const { frames } = buildReplayFixture({ seed: 17, hands: 2 });
    const visible = frames.map((f) => f.seq);
    const ctx = createReplayAnalysisContext(frames);

    // Populate all 4 seats once via compareSeatAccuracy, mirroring ReplayAnalysisPanel.
    const sharedAccuracy = compareSeatAccuracy(frames, { includeClaims: true, context: ctx });
    expect(sharedAccuracy).toEqual(
      compareSeatAccuracy(structuredClone(frames), { includeClaims: true }),
    );

    for (const seat of SEATS) {
      expect(buildReplayReview(frames, seat, visible, ctx)).toEqual(
        buildReplayReview(structuredClone(frames), seat, visible),
      );
      const sharedBreakdown = buildReplayMatchBreakdown(frames, seat, visible, ctx);
      expect(sharedBreakdown).toEqual(
        buildReplayMatchBreakdown(structuredClone(frames), seat, visible),
      );
      const sharedEff = extractOpeningHandEfficiency(frames, seat, ctx);
      expect(sharedEff).toEqual(extractOpeningHandEfficiency(structuredClone(frames), seat));
      // Opening-hand efficiency shares the exact cached result with match breakdown (no duplicate simulation).
      if (sharedEff && sharedBreakdown.summary.hands[0]?.openingEfficiency) {
        expect(sharedEff).toBe(sharedBreakdown.summary.hands[0].openingEfficiency);
      }
      expect(buildReplayReportCard(frames, seat, ctx)).toEqual(
        buildReplayReportCard(structuredClone(frames), seat),
      );
      expect(buildReplayHighlights(frames, visible, { povSeat: seat, context: ctx })).toEqual(
        buildReplayHighlights(structuredClone(frames), visible, { povSeat: seat }),
      );
    }

    expect(buildReplayHighlights(frames, visible, { context: ctx })).toEqual(
      buildReplayHighlights(structuredClone(frames), visible),
    );

    // Spot-check guessable move lookup parity at the first discard cursor for seat 0.
    const review0 = buildReplayReview(frames, 0, visible, ctx);
    const firstCursor = review0.decisionCursors[0]?.visibleCursor;
    expect(firstCursor).toBeDefined();
    expect(findGuessableMove(frames, visible, firstCursor!, 0, ctx)).toEqual(
      findGuessableMove(structuredClone(frames), visible, firstCursor!, 0),
    );
  });
});
