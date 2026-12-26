import { finalizePromotion } from './actions-gangs.js';
import { type Event, IllegalActionError, computeClaimDeadlines } from './actions-types.js';
import { canFinalizeHu, declareWin } from './actions-win.js';
import {
  applyClaim,
  chiOptions,
  hasMeaningfulClaim,
  legalClaimsFor,
  resolveClaims,
} from './claims.js';
import { removeFirstFace } from './hand.js';
import type { Claim, ClaimRound, GameState, Seat } from './state.js';
import { SEATS, computeTurnDeadline, nextSeat } from './state.js';
import { sameFace, sameTile } from './tiles.js';
import type { Tile } from './tiles.js';

export function discard(
  state: GameState,
  seat: Seat,
  tile: Tile,
  nowMs?: number,
): { state: GameState; events: Event[] } {
  if (state.phase !== 'turn') throw new IllegalActionError('PHASE', 'discard outside turn phase');
  if (state.turn !== seat) throw new IllegalActionError('SEAT', 'not your turn');
  if (!state.hasDrawn) throw new IllegalActionError('STATE', 'must draw before discard');
  const idx = state.hands[seat].findIndex((t) => sameTile(t, tile));
  if (idx < 0) throw new IllegalActionError('TILE', 'tile not in hand');

  const newHand = [...state.hands[seat]];
  newHand.splice(idx, 1);
  const hands = { ...state.hands, [seat]: newHand };
  const discards = { ...state.discards, [seat]: [...state.discards[seat], tile] };
  const discardOrder = [...state.discardOrder, { tile, from: seat }];

  const now = nowMs ?? Date.now();
  const { deadlineMs, softExpiryMs, hardDeadlineMs } = computeClaimDeadlines(state.rules, now);

  const stateAfterDiscard: GameState = {
    ...state,
    phase: 'awaitingClaims',
    hands,
    discards,
    discardOrder,
    hasDrawn: false,
    drewThisTurn: false,
    lastDiscard: { tile, from: seat },
    gangReplacementCount: 0,
    turnDeadlineMs: undefined,
  };
  const submitted: Partial<Record<Seat, Claim>> = {};
  for (const s of SEATS) {
    if (s === seat) continue;
    if (!hasMeaningfulClaim(stateAfterDiscard, s, tile)) {
      submitted[s] = { kind: 'pass' };
    }
  }

  const pendingClaims: ClaimRound = {
    discard: { tile, from: seat },
    deadlineMs,
    submitted,
    ...(softExpiryMs !== undefined ? { softExpiryMs } : {}),
    ...(hardDeadlineMs !== undefined ? { hardDeadlineMs } : {}),
  };
  const baseState: GameState = {
    ...stateAfterDiscard,
    pendingClaims,
  };
  const events: Event[] = [
    { t: 'discarded', seat, tile },
    { t: 'claimsOpened', deadlineMs },
  ];
  const allIn = SEATS.every((s) => s === seat || submitted[s]);
  if (allIn) {
    const resolved = resolveAndApply(baseState, now);
    return { state: resolved.state, events: [...events, ...resolved.events] };
  }
  return { state: baseState, events };
}

export function declareClaim(
  state: GameState,
  seat: Seat,
  claim: Claim,
  nowMs?: number,
): { state: GameState; events: Event[] } {
  if (state.phase !== 'awaitingClaims' || !state.pendingClaims) {
    throw new IllegalActionError('PHASE', 'no claim window open');
  }
  if (state.lastDiscard?.from === seat) {
    throw new IllegalActionError('SEAT', 'discarder cannot claim own discard');
  }
  const existingClaim = state.pendingClaims.submitted[seat];
  if (existingClaim !== undefined) {
    if (!sameClaim(existingClaim, claim)) {
      throw new IllegalActionError(
        'CLAIM',
        `seat ${seat} already submitted a different claim for this window`,
      );
    }
    return { state, events: [] };
  }
  if (claim.kind !== 'pass' && claim.kind !== 'hu') {
    const legal = legalClaimsFor(state, seat);
    if (!legal.includes(claim.kind)) {
      throw new IllegalActionError('CLAIM', `${claim.kind} is not legal for seat ${seat}`);
    }
    if (claim.kind === 'chi') {
      const discardTile = state.lastDiscard?.tile;
      const options = discardTile ? chiOptions(state.hands[seat], discardTile) : [];
      const [a, b] = claim.with;
      const validPair = options.some(
        ([optA, optB]) =>
          (sameFace(a, optA) && sameFace(b, optB)) || (sameFace(a, optB) && sameFace(b, optA)),
      );
      if (!validPair) {
        throw new IllegalActionError(
          'CLAIM',
          `chi tiles do not form a valid run with the discard for seat ${seat}`,
        );
      }
    }
  }
  const submitted = { ...state.pendingClaims.submitted, [seat]: claim };
  const newState: GameState = {
    ...state,
    pendingClaims: { ...state.pendingClaims, submitted },
  };
  const discardFrom = state.pendingClaims.discard.from;
  const allIn = SEATS.every((s) => s === discardFrom || submitted[s]);
  const now = nowMs ?? Date.now();
  if (allIn) {
    return resolveAndApply(newState, now);
  }
  return { state: newState, events: [] };
}

export function resolveAndApply(
  state: GameState,
  nowMs: number,
): { state: GameState; events: Event[] } {
  if (state.phase !== 'awaitingClaims' || !state.pendingClaims) {
    return { state, events: [] }; // idempotent no-op
  }
  const filled = { ...state.pendingClaims.submitted };
  for (const seat of SEATS) {
    if (seat === state.pendingClaims.discard.from) continue;
    if (!filled[seat]) filled[seat] = { kind: 'pass' };
  }
  for (const seat of SEATS) {
    const c = filled[seat];
    if (c?.kind !== 'hu') continue;
    if (!canFinalizeHu(state, seat)) {
      filled[seat] = { kind: 'pass' };
    }
  }
  const resolution = resolveClaims({ ...state.pendingClaims, submitted: filled });
  const events: Event[] = [{ t: 'claimsResolved', result: resolution }];

  if (state.pendingPromotedGang) {
    const gang = state.pendingPromotedGang;
    if (resolution.kind === 'pass') {
      const finalized = finalizePromotion(state, gang.seat, gang.tile, gang.meldIdx, nowMs);
      return {
        state: finalized,
        events: [...events, { t: 'gangDeclared', seat: gang.seat, kind: 'promoted' }],
      };
    }
    const robbedHand = removeFirstFace(state.hands[gang.seat], gang.tile);
    const stateAfterRob: GameState = {
      ...state,
      hands: { ...state.hands, [gang.seat]: robbedHand },
      pendingClaims: undefined,
      turn: resolution.seat,
      hasDrawn: false,
      drewThisTurn: false,
    };
    const finalized = declareWin(stateAfterRob, resolution.seat, false);
    return { state: finalized.state, events: [...events, ...finalized.events] };
  }

  if (resolution.kind === 'pass') {
    const next = nextSeat(state.pendingClaims.discard.from);
    return {
      state: {
        ...state,
        phase: 'turn',
        pendingClaims: undefined,
        lastDiscard: undefined,
        turn: next,
        hasDrawn: false,
        drewThisTurn: false,
        turnDeadlineMs: computeTurnDeadline(state.rules, nowMs),
      },
      events,
    };
  }
  if (resolution.claim.kind === 'hu') {
    const finalized = declareWin(
      { ...state, pendingClaims: undefined, turn: resolution.seat },
      resolution.seat,
      false,
    );
    return { state: finalized.state, events: [...events, ...finalized.events] };
  }
  const stateAfterClaim = applyClaim(state, resolution, nowMs);
  if (resolution.claim.kind === 'gang') {
    return {
      state: stateAfterClaim,
      events: [...events, { t: 'gangDeclared', seat: resolution.seat, kind: 'exposed' }],
    };
  }
  return { state: stateAfterClaim, events };
}

function sameClaim(a: Claim, b: Claim): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'chi' && b.kind === 'chi') {
    return (
      (sameFace(a.with[0], b.with[0]) && sameFace(a.with[1], b.with[1])) ||
      (sameFace(a.with[0], b.with[1]) && sameFace(a.with[1], b.with[0]))
    );
  }
  return true;
}
