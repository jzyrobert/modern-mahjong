import {
  type Claim,
  type GameState,
  type Meld,
  type Seat,
  type Tile,
  chiOptions,
  faceKey,
  legalClaimsFor,
} from '@mahjong/game-logic';
import { countFaces } from './plans.js';

/** A set `seat` may take from the last discard, and what its hand would look like after. */
export interface ClaimOption {
  claim: Claim;
  melds: readonly Meld[];
  /** Closed tiles left, counted by face. A pung or chow still has to discard one. */
  rest: Uint8Array;
}

/** Every kong, pung and chow open to `seat`; a win is for the caller to check. */
export function claimOptions(state: GameState, seat: Seat): ClaimOption[] {
  if (!state.lastDiscard) return [];
  const { tile, from } = state.lastDiscard;
  const hand = state.hands[seat];
  const option = (claim: Claim, kind: Meld['kind'], used: readonly Tile[]): ClaimOption => {
    const rest = countFaces(hand);
    for (const t of used) rest[faceKey(t)]!--;
    return { claim, melds: [...state.melds[seat], { kind, tiles: [...used, tile], from }], rest };
  };
  return legalClaimsFor(state, seat).flatMap((kind): ClaimOption[] => {
    if (kind === 'gang') return [option({ kind }, 'gang-exposed', [tile, tile, tile])];
    if (kind === 'peng') return [option({ kind }, 'peng', [tile, tile])];
    if (kind === 'chi') {
      return chiOptions(hand, tile).map((used) => option({ kind, with: used }, 'chi', used));
    }
    return [];
  });
}
