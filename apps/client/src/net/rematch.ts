import type { WireStartHandAction } from '@mahjong/protocol';

/**
 * Construct the host wire action that resets scoreboard, prevailing wind,
 * and match stats inside an existing room and immediately deals Hand 1 of
 * a fresh rematch.
 */
export function buildRematchAction(seed: number): WireStartHandAction {
  return {
    t: 'startHand',
    seed,
    dealer: 0,
    resetMatch: true,
  };
}
