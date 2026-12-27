import { type Event, IllegalActionError, spliceLastMatch } from './actions-types.js';
import type { Meld } from './hand.js';
import { scoreHand } from './scoring.js';
import { isWinning, specialShapeOptionsFromRules } from './shanten.js';
import type { GameState, Seat } from './state.js';
import { computeHandPayout } from './state.js';
import { sameFace } from './tiles.js';
import type { Tile } from './tiles.js';

export function declareWin(
  state: GameState,
  seat: Seat,
  selfDraw: boolean,
): { state: GameState; events: Event[] } {
  let winningTile: Tile;
  if (selfDraw) {
    if (state.phase !== 'turn' || state.turn !== seat || !state.hasDrawn) {
      throw new IllegalActionError('PHASE', 'self-draw win needs turn+drawn');
    }
    // Block tsumo when `hasDrawn` was set by a chi/peng claim rather
    // than a wall draw. Gang replacements DO count as draws.
    if (!state.drewThisTurn) {
      throw new IllegalActionError('STATE', 'self-draw win requires a real draw, not a claim');
    }
    winningTile = state.hands[seat][state.hands[seat].length - 1]!;
  } else {
    if (state.phase !== 'awaitingClaims') {
      throw new IllegalActionError('PHASE', 'discard win requires awaitingClaims phase');
    }
    if (!state.lastDiscard) throw new IllegalActionError('STATE', 'no discard to win on');
    if (state.lastDiscard.from === seat) {
      throw new IllegalActionError('SEAT', 'cannot win on your own discard');
    }
    winningTile = state.lastDiscard.tile;
  }
  const concealed = selfDraw ? state.hands[seat] : [...state.hands[seat], winningTile];
  const exposedMelds = countExposedGroups(state.melds[seat]);
  const winning = isWinning({
    hand: concealed,
    exposedMelds,
    ...specialShapeOptionsFromRules(state.rules),
  });
  if (!winning) throw new IllegalActionError('SHAPE', 'hand is not winning');

  // 搶槓 (Robbing the Kong): `pendingPromotedGang` remains set when a rob
  // chains straight from `resolveAndApply` into `declareWin`.
  const robbingKong = !selfDraw && state.pendingPromotedGang !== undefined;
  const score = scoreHand({ state, winner: seat, winningTile, selfDraw, robbingKong });
  if (score.faan < state.rules.faanMin) {
    throw new IllegalActionError(
      'FAAN',
      `below faan minimum (${score.faan} < ${state.rules.faanMin})`,
    );
  }
  const fromSeat: Seat = selfDraw ? seat : state.lastDiscard!.from;
  const wasRobbed = state.pendingPromotedGang !== undefined;
  let winnerHand = state.hands[seat];
  let newDiscards = state.discards;
  let newDiscardOrder = state.discardOrder;
  if (!selfDraw) {
    winnerHand = [...winnerHand, winningTile];
    if (!wasRobbed) {
      const fromPile = [...state.discards[fromSeat]];
      spliceLastMatch(fromPile, (t) => sameFace(t, winningTile));
      newDiscards = { ...state.discards, [fromSeat]: fromPile };
      const orderCopy = [...state.discardOrder];
      spliceLastMatch(orderCopy, (e) => e.from === fromSeat && sameFace(e.tile, winningTile));
      newDiscardOrder = orderCopy;
    }
  }
  const payout = computeHandPayout(
    { winner: seat, from: fromSeat, selfDraw, faan: score.faan },
    state.rules,
  );
  const scoreboard: Record<Seat, number> = {
    0: state.scoreboard[0] + payout[0],
    1: state.scoreboard[1] + payout[1],
    2: state.scoreboard[2] + payout[2],
    3: state.scoreboard[3] + payout[3],
  };
  return {
    state: {
      ...state,
      phase: 'resolved',
      pendingClaims: undefined,
      pendingPromotedGang: undefined,
      lastDiscard: undefined,
      turnDeadlineMs: undefined,
      hands: { ...state.hands, [seat]: winnerHand },
      discards: newDiscards,
      discardOrder: newDiscardOrder,
      lastResult: {
        kind: 'win',
        winner: seat,
        from: fromSeat,
        tile: winningTile,
        selfDraw,
        faan: score.faan,
        breakdown: score.breakdown,
      },
      scoreboard,
    },
    events: [
      {
        t: 'won',
        seat,
        from: fromSeat,
        tile: winningTile,
        selfDraw,
        faan: score.faan,
        breakdown: score.breakdown,
      },
    ],
  };
}

/** Whether a hu submission for `seat` would actually finalize as a scored win. */
export function canFinalizeHu(state: GameState, seat: Seat): boolean {
  try {
    declareWin(state, seat, false);
    return true;
  } catch (e) {
    if (e instanceof IllegalActionError) return false;
    throw e;
  }
}

function countExposedGroups(melds: readonly Meld[]): number {
  return melds.length;
}
