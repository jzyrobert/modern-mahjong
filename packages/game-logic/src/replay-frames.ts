import type { ReplayFrameLike } from './analysis.js';
import { canScoredHu, legalClaimsFor, resolveClaims } from './claims.js';
import { type Claim, type GameState, SEATS, type Seat } from './state.js';
import { tileId } from './tiles.js';

/** Split a recording into hands. `waiting` frames, which belong to none, are dropped. */
export function splitFramesByHand(frames: readonly ReplayFrameLike[]): ReplayFrameLike[][] {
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

/**
 * Seats whose real tiles the recording of one hand shows while it was being played.
 *
 * Solo play records the full table. An online or LAN client only receives its own view
 * (`projectStateFor` in `@mahjong/match-session`), where placeholders in ascending tile order
 * fill the dead wall, the wall and then every hidden hand. The deal therefore shows which hands
 * are placeholders, and that the walls are too whenever any hand is.
 */
export function recordedSeats(hand: readonly ReplayFrameLike[]): readonly Seat[] {
  // While a kong can be robbed, its real tile (a duplicate in older recordings) breaks that order.
  const deal = hand.find(
    ({ state }) =>
      state.phase !== 'waiting' && state.phase !== 'resolved' && !state.pendingPromotedGang,
  )?.state;
  if (!deal) return [];
  if (deal.deadWall.length === 0) return SEATS;

  const arePlaceholders = (seats: readonly Seat[]) =>
    [...deal.deadWall, ...deal.wall, ...seats.flatMap((seat) => deal.hands[seat])].every(
      (tile, i, run) => i === 0 || tileId(run[i - 1]!) < tileId(tile),
    );
  if (arePlaceholders(SEATS)) return [];
  const viewer = SEATS.find((seat) => arePlaceholders(SEATS.filter((other) => other !== seat)));
  return viewer === undefined ? SEATS : [viewer];
}

/** For each frame, the seats whose real hand it shows: every one once the hand is over. */
export function shownSeatsByFrame(frames: readonly ReplayFrameLike[]): (readonly Seat[])[] {
  const recorded = new Map<ReplayFrameLike, readonly Seat[]>();
  for (const hand of splitFramesByHand(frames)) {
    const seats = recordedSeats(hand);
    for (const frame of hand) recorded.set(frame, seats);
  }
  return frames.map((frame) =>
    frame.state.phase === 'resolved' ? SEATS : (recorded.get(frame) ?? SEATS),
  );
}

/**
 * Identifies the claim window open in `state` within its hand: a physical tile is offered to
 * the table at most once. The discard count does not work, because a called tile leaves the pile.
 */
function claimWindowId(state: GameState): number | null {
  return state.phase === 'awaitingClaims' && state.lastDiscard
    ? tileId(state.lastDiscard.tile)
    : null;
}

/**
 * The answer `seat` gave between two consecutive frames to the claim window open in `prev`.
 * `null` when it had nothing to decide, had already answered, has not answered yet, or gave an
 * answer the recording does not show.
 */
export function claimAnswerBetween(
  prev: ReplayFrameLike,
  curr: ReplayFrameLike,
  seat: Seat,
): Claim | null {
  const windowId = claimWindowId(prev.state);
  const { lastDiscard, pendingClaims } = prev.state;
  if (windowId === null || !lastDiscard || lastDiscard.from === seat) return null;
  if (pendingClaims?.submitted[seat]) return null;

  // With a win on offer, any other answer turns the win down.
  const canWin = canScoredHu(prev.state, seat, lastDiscard.tile);
  const claims = canWin
    ? (['hu'] as const)
    : legalClaimsFor(prev.state, seat).filter((kind) => kind !== 'pass');
  if (claims.length === 0) return null;

  if (claimWindowId(curr.state) === windowId) {
    return curr.state.pendingClaims?.submitted[seat] ?? null;
  }
  const result = curr.events.find((e) => e.t === 'claimsResolved')?.result;
  if (!result) return null;
  if (result.kind === 'pass') return { kind: 'pass' };
  if (result.seat === seat) return result.claim;

  // Another seat took the tile, and a claim it outranked leaves no trace. This seat certainly
  // let the tile go only if claiming it would have won the window.
  const wouldHaveWon = claims.every((kind) => {
    const submitted = { [result.seat]: result.claim, [seat]: { kind } as Claim };
    const outcome = resolveClaims({ discard: lastDiscard, deadlineMs: 0, submitted });
    return outcome.kind === 'win' && outcome.seat === seat;
  });
  return wouldHaveWon ? { kind: 'pass' } : null;
}
