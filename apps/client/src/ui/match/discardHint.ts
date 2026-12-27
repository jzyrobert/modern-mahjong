import { type GameState, type Seat, analyzeDiscardDecision, tileId } from '@mahjong/game-logic';

/**
 * The tile to mark on `seat`'s discard turn: the first one the coach and the
 * replay review call best, so all three agree on which copies are still live.
 */
export function discardHintTileId(state: GameState, seat: Seat): number | null {
  if (state.phase !== 'turn' || state.turn !== seat || !state.hasDrawn) return null;
  const hand = state.hands[seat];
  if (!hand[0]) return null;
  const best = analyzeDiscardDecision(state, seat, hand[0]).bestDiscards[0];
  return best ? tileId(best) : null;
}
