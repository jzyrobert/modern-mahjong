import { type GameState, type Tile as MTile, type Seat, sameFace } from '@mahjong/game-logic';

/**
 * Return one representative tile per distinct face for which `seat`
 * holds four concealed copies on their post-draw turn. Preserves hand
 * order so multiple quads render deterministically.
 */
export function findConcealedGangCandidates(state: GameState | null, seat: Seat | null): MTile[] {
  if (!state || seat === null) return [];
  if (state.phase !== 'turn' || state.turn !== seat || !state.hasDrawn || !state.drewThisTurn) {
    return [];
  }
  if (state.deadWall.length === 0) return [];
  const hand = state.hands[seat];
  const out: MTile[] = [];
  for (const candidate of hand) {
    if (out.some((existing) => sameFace(existing, candidate))) continue;
    let count = 0;
    for (const t of hand) if (sameFace(t, candidate)) count++;
    if (count >= 4) out.push(candidate);
  }
  return out;
}

/**
 * Return every tile in `seat`'s concealed hand that can upgrade an
 * existing `peng` meld into a `gang-promoted` meld on their post-draw
 * turn. Deduplicated by face in meld order.
 */
export function findPromotedGangCandidates(state: GameState | null, seat: Seat | null): MTile[] {
  if (!state || seat === null) return [];
  if (state.phase !== 'turn' || state.turn !== seat || !state.hasDrawn || !state.drewThisTurn) {
    return [];
  }
  if (state.deadWall.length === 0) return [];
  const melds = state.melds[seat];
  if (melds.length === 0) return [];
  const hand = state.hands[seat];
  const out: MTile[] = [];
  for (const meld of melds) {
    if (meld.kind !== 'peng') continue;
    const meldFace = meld.tiles[0];
    if (!meldFace) continue;
    if (out.some((existing) => sameFace(existing, meldFace))) continue;
    const matching = hand.find((t) => sameFace(t, meldFace));
    if (matching) out.push(matching);
  }
  return out;
}
