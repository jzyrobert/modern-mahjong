import { computeClaimDeadlines, type Event, IllegalActionError } from './actions-types.js';
import { canScoredHu } from './claims.js';
import type { Meld } from './hand.js';
import type { Claim, ClaimRound, GameState, Seat } from './state.js';
import { computeTurnDeadline, SEATS } from './state.js';
import type { Tile } from './tiles.js';
import { sameFace } from './tiles.js';

export function declareGangConcealed(
  state: GameState,
  seat: Seat,
  tile: Tile,
  nowMs?: number,
): { state: GameState; events: Event[] } {
  if (state.phase !== 'turn') throw new IllegalActionError('PHASE', 'wrong phase for gang');
  if (state.turn !== seat) throw new IllegalActionError('SEAT', 'not your turn');
  if (!state.hasDrawn) throw new IllegalActionError('STATE', 'must draw before declaring gang');
  if (!state.drewThisTurn) {
    throw new IllegalActionError(
      'STATE',
      'cannot declare concealed gang after claiming chi or peng without drawing',
    );
  }
  if (state.deadWall.length === 0) {
    throw new IllegalActionError('STATE', 'no replacement tiles left in dead wall');
  }
  const matching = state.hands[seat].filter((t) => sameFace(t, tile));
  if (matching.length < 4) throw new IllegalActionError('TILE', 'not 4 in hand');
  const newHand = state.hands[seat].filter((t) => !sameFace(t, tile));
  const meld: Meld = { kind: 'gang-concealed', tiles: matching };
  const melds = { ...state.melds, [seat]: [...state.melds[seat], meld] };
  // Replacement draw from the dead wall.
  const deadWall = [...state.deadWall];
  const replacement = deadWall.shift();
  if (replacement) newHand.push(replacement);

  return {
    state: {
      ...state,
      hands: { ...state.hands, [seat]: newHand },
      melds,
      deadWall,
      drewThisTurn: true,
      gangReplacementCount: state.gangReplacementCount + 1,
      turnDeadlineMs: computeTurnDeadline(state.rules, nowMs),
    },
    events: [{ t: 'gangDeclared', seat, kind: 'concealed' }],
  };
}

export function declareGangPromoted(
  state: GameState,
  seat: Seat,
  tile: Tile,
  nowMs?: number,
): { state: GameState; events: Event[] } {
  if (state.phase !== 'turn') throw new IllegalActionError('PHASE', 'wrong phase for gang');
  if (state.turn !== seat) throw new IllegalActionError('SEAT', 'not your turn');
  if (!state.hasDrawn) throw new IllegalActionError('STATE', 'must draw before declaring gang');
  if (!state.drewThisTurn) {
    throw new IllegalActionError(
      'STATE',
      'cannot declare promoted gang after claiming chi or peng without drawing',
    );
  }
  if (state.deadWall.length === 0) {
    throw new IllegalActionError('STATE', 'no replacement tiles left in dead wall');
  }
  const meldIdx = state.melds[seat].findIndex(
    (m) => m.kind === 'peng' && m.tiles.some((t) => sameFace(t, tile)),
  );
  if (meldIdx < 0) throw new IllegalActionError('MELD', 'no matching peng to promote');
  const held = state.hands[seat].find((t) => sameFace(t, tile));
  if (!held) throw new IllegalActionError('TILE', 'no matching tile in hand');

  // 搶槓 (Robbing the Kong): open a rob window only when at least one
  // opponent can legally rob and meet `faanMin`.
  const robbers: Seat[] = [];
  for (const s of SEATS) {
    if (s === seat) continue;
    if (canScoredHu(state, s, held, true)) {
      robbers.push(s);
    }
  }

  if (robbers.length === 0) {
    return {
      state: finalizePromotion(state, seat, held, meldIdx, nowMs),
      events: [{ t: 'gangDeclared', seat, kind: 'promoted' }],
    };
  }

  const now = nowMs ?? Date.now();
  const { deadlineMs, softExpiryMs, hardDeadlineMs } = computeClaimDeadlines(state.rules, now);
  const submitted: Partial<Record<Seat, Claim>> = {};
  for (const s of SEATS) {
    if (s === seat) continue;
    if (!robbers.includes(s)) submitted[s] = { kind: 'pass' };
  }
  const pendingClaims: ClaimRound = {
    discard: { tile: held, from: seat },
    deadlineMs,
    submitted,
    ...(softExpiryMs !== undefined ? { softExpiryMs } : {}),
    ...(hardDeadlineMs !== undefined ? { hardDeadlineMs } : {}),
  };
  const baseState: GameState = {
    ...state,
    phase: 'awaitingClaims',
    lastDiscard: { tile: held, from: seat },
    pendingClaims,
    pendingPromotedGang: { seat, tile: held, meldIdx },
    turnDeadlineMs: undefined,
  };
  return { state: baseState, events: [{ t: 'claimsOpened', deadlineMs }] };
}

/**
 * Finalize a promoted gang: move the tile from hand to meld, draw a
 * replacement from the dead wall, bump the gang-replacement counter.
 * Shared by the no-robbers fast path in `declareGangPromoted` and the
 * all-pass branch in `resolveAndApply`.
 */
export function finalizePromotion(
  state: GameState,
  seat: Seat,
  tile: Tile,
  meldIdx: number,
  nowMs?: number,
): GameState {
  const newHand = [...state.hands[seat]];
  const handIdx = newHand.findIndex((t) => sameFace(t, tile));
  if (handIdx < 0) throw new IllegalActionError('TILE', 'no matching tile in hand');
  const promoted = newHand.splice(handIdx, 1)[0]!;
  const oldMeld = state.melds[seat][meldIdx]!;
  const newMeld: Meld = {
    kind: 'gang-promoted',
    tiles: [...oldMeld.tiles, promoted],
    ...(oldMeld.from !== undefined ? { from: oldMeld.from } : {}),
  };
  const newMelds = state.melds[seat].slice();
  newMelds[meldIdx] = newMeld;
  const deadWall = [...state.deadWall];
  const replacement = deadWall.shift();
  if (replacement) newHand.push(replacement);
  return {
    ...state,
    phase: 'turn',
    turn: seat,
    hasDrawn: true,
    drewThisTurn: true,
    hands: { ...state.hands, [seat]: newHand },
    melds: { ...state.melds, [seat]: newMelds },
    deadWall,
    gangReplacementCount: state.gangReplacementCount + 1,
    pendingClaims: undefined,
    pendingPromotedGang: undefined,
    lastDiscard: undefined,
    turnDeadlineMs: computeTurnDeadline(state.rules, nowMs),
  };
}
