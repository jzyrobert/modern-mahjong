import {
  type GameState,
  type Tile as MTile,
  type Seat,
  chiOptions,
  legalClaimsFor,
  scoredHuFaan,
} from '@mahjong/game-logic';

export interface ClaimOffer {
  /** Faan of the win on offer, or `null` when the discard wins nothing. */
  huFaan: number | null;
  gang: boolean;
  peng: boolean;
  /** The pairs from the hand that make a run with the discard. */
  chi: [MTile, MTile][];
  pass: boolean;
}

/**
 * What the player may answer to the live discard. A win leaves only itself and
 * pass: whoever takes the tile for a meld instead can't declare that win later.
 */
export function claimOffer(state: GameState, seat: Seat): ClaimOffer {
  const legal = legalClaimsFor(state, seat);
  const discard = state.lastDiscard;
  const huFaan = discard && discard.from !== seat ? scoredHuFaan(state, seat, discard.tile) : null;
  const meld = huFaan === null;
  return {
    huFaan,
    gang: meld && legal.includes('gang'),
    peng: meld && legal.includes('peng'),
    chi:
      meld && discard && legal.includes('chi') ? chiOptions(state.hands[seat], discard.tile) : [],
    pass: legal.includes('pass'),
  };
}
