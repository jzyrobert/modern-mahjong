import { type ReplayFrameLike, emptyState, reduce } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import {
  buildReplayReview,
  extractOpeningHandEfficiency,
  findGuessableMove,
  mapRawSeqToVisibleCursor,
} from './analysisHelpers';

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

  it('extracts opening hand efficiency on unredacted frames and returns null when redacted', () => {
    const frames = buildShortReplayFrames();

    // Seat 1 opens with 13 tiles + full draw wall on frame 1.
    const eff1 = extractOpeningHandEfficiency(frames, 1);
    expect(eff1).not.toBeNull();
    expect(eff1?.initialShanten).toBeGreaterThanOrEqual(0);
    expect(eff1?.finalShanten).toBeLessThanOrEqual(eff1?.initialShanten ?? 8);

    // Dealer (seat 0) reaches 13 tiles after opening discard on frame 2.
    const eff0 = extractOpeningHandEfficiency(frames, 0);
    expect(eff0).not.toBeNull();

    // Redacted frames (empty wall) safely return null.
    const redacted: ReplayFrameLike[] = frames.map((f) => ({
      ...f,
      state: { ...f.state, wall: [] },
    }));
    expect(extractOpeningHandEfficiency(redacted, 1)).toBeNull();
  });
});
