import { type Event as EngineEvent, type Seat, type Tile, tileId } from '@mahjong/game-logic';

/**
 * Detect which seats had a turn-timeout auto-discard inside a single
 * `delta` batch from the wire.
 *
 * Signature: a `drew` event immediately followed by a `discarded`
 * event for the same seat — when the transport applies `draw` and
 * `discard` back-to-back in one batch (e.g. `MatchSession.forceTurnAutoDiscard`)
 * because the seat ran out of time without ever rendering a `HandTile`
 * for the drawn tile.
 *
 * Used by the wire router to suppress `flashDrawAnimation` for these
 * synthetic draws: the user never actually held the tile, the
 * `HandTile.measureInWindow` round-trip can't fire (the tile leaves
 * `state.hands` before any layout pass), and the resulting popup
 * would fly into the fallback geometry over an empty slot. The
 * discard's `playTileClick` is enough audio feedback.
 *
 * Pure function (no zustand reads, no engine reads). Returns the set
 * of seats with an auto-discard signature in this batch.
 */
export function detectAutoDiscardSeats(events: ReadonlyArray<EngineEvent>): ReadonlySet<number> {
  const result = new Set<number>();
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (!ev || ev.t !== 'drew') continue;
    const next = events[i + 1];
    if (next?.t === 'discarded' && next.seat === ev.seat) {
      result.add(ev.seat);
    }
  }
  return result;
}

/**
 * True when an incoming `discarded` event removes the exact tile currently
 * animating in `useGame.drawAnimation` for the local seat.
 *
 * `detectAutoDiscardSeats` catches single-batch `[drew, discarded]` deltas,
 * whereas separate-delta timeout auto-discards (such as `solo-transport.ts`
 * calling `applyAction` for `draw` and then `discard`) deliver `[drew]`
 * first and `[discarded]` second. Checking this on local `discarded` events
 * lets the wire router call `clearDrawAnimation()` so no orphaned draw
 * animation flies into an empty hand slot.
 */
export function shouldClearDrawAnimationOnDiscard(
  drawAnimationTile: Tile | null | undefined,
  localSeat: Seat | 'spectator' | null,
  event: EngineEvent,
): boolean {
  if (!drawAnimationTile || typeof localSeat !== 'number') return false;
  if (event.t !== 'discarded' || event.seat !== localSeat) return false;
  return tileId(drawAnimationTile) === tileId(event.tile);
}
