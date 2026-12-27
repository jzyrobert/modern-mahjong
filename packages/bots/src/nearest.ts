import {
  type Claim,
  faceKey,
  type GameState,
  isYakuhaiFace,
  type Meld,
  type Seat,
  seatWindFor,
  type Tile,
} from '@mahjong/game-logic';
import { claimOptions } from './claim-options.js';
import { countFaces, FACES, missingFor, plansFor, progressOf } from './plans.js';
import { type PublicPlayerView, publicViewOf, unseenCopies } from './view.js';

/** How far a hand is from the nearest win that reaches the table's minimum. */
interface Distance {
  missing: number;
  /** Unseen tiles that bring it closer. */
  draws: number;
}

const closer = (a: Distance, b: Distance): boolean =>
  a.missing < b.missing || (a.missing === b.missing && a.draws > b.draws);

export function distance(
  pub: PublicPlayerView,
  live: Uint8Array,
  counts: Uint8Array,
  melds: readonly Meld[],
): Distance {
  const sets = 4 - melds.length;
  const plans = plansFor(melds, counts, pub, live);
  const away = plans.map((plan) => missingFor(plan, counts, live, sets));
  const missing = Math.min(...away);
  let draws = 0;
  if (missing === 1) {
    const waits = new Set<number>();
    plans.forEach((plan, i) => {
      if (away[i] === 1) {
        for (const f of progressOf(plan, counts, live, sets, 1).faces) waits.add(f);
      }
    });
    for (const f of waits) draws += live[f]!;
  } else {
    plans.forEach((plan, i) => {
      if (away[i] === missing) {
        draws = Math.max(draws, progressOf(plan, counts, live, sets, missing).draws);
      }
    });
  }
  return { missing, draws };
}

/** The discard that leaves the hand nearest to a legal win; on a tie, the face thrown most. */
function bestDiscard(
  pub: PublicPlayerView,
  live: Uint8Array,
  counts: Uint8Array,
  melds: readonly Meld[],
): Distance & { face: number } {
  const thrown = countFaces(pub.discardOrder.map((d) => d.tile));
  let best = { face: -1, missing: Number.POSITIVE_INFINITY, draws: -1 };
  for (let face = 0; face < FACES; face++) {
    if (counts[face] === 0) continue;
    counts[face]!--;
    const left = distance(pub, live, counts, melds);
    counts[face]!++;
    const tied = left.missing === best.missing && left.draws === best.draws;
    if (closer(left, best) || (tied && thrown[face]! > thrown[best.face]!))
      best = { face, ...left };
  }
  return best;
}

export function nearestDiscard(state: GameState, seat: Seat): Tile {
  const pub = publicViewOf(state, seat);
  const { face } = bestDiscard(pub, unseenCopies(pub), countFaces(pub.hand), pub.melds[seat]);
  return pub.hand.find((t) => faceKey(t) === face)!;
}

/**
 * The claim that brings the hand closest to a legal win. A pung of a value honor is also taken
 * when it costs no ground, since it carries its faan into any shape.
 */
export function nearestClaim(state: GameState, seat: Seat): Claim {
  const pub = publicViewOf(state, seat);
  const live = unseenCopies(pub);
  const { missing, draws } = distance(pub, live, countFaces(pub.hand), pub.melds[seat]);
  const discard = state.lastDiscard?.tile;
  const yakuhaiFaan =
    discard && isYakuhaiFace(discard, pub)
      ? discard.kind === 'honor' &&
        discard.honor === pub.prevailingWind &&
        discard.honor === seatWindFor(pub.dealer, seat)
        ? 2
        : 1
      : 0;
  const isClosed = pub.melds[seat].every((m) => m.kind === 'gang-concealed');
  const zeroNetGainTenpai = missing === 1 && isClosed && yakuhaiFaan === 1;
  let best: Distance = {
    missing,
    draws: yakuhaiFaan > 0 ? (zeroNetGainTenpai ? draws : 0) : Number.POSITIVE_INFINITY,
  };
  let claim: Claim = { kind: 'pass' };
  for (const option of claimOptions(state, seat)) {
    if (option.claim.kind !== 'gang' && pub.wallRemaining === 0) continue;
    const after =
      option.claim.kind === 'gang'
        ? distance(pub, live, option.rest, option.melds)
        : bestDiscard(pub, live, option.rest, option.melds);
    if (!closer(after, best)) continue;
    best = after;
    claim = option.claim;
  }
  return claim;
}
