import { declareClaim, discard, resolveAndApply } from './actions-claims.js';
import { drawTile, setRules, startHand, startNextHand } from './actions-deal.js';
import { declareGangConcealed, declareGangPromoted } from './actions-gangs.js';
import {
  type Action,
  type Event,
  IllegalActionError,
  assertTileConservation,
} from './actions-types.js';
import { declareWin } from './actions-win.js';
import type { GameState } from './state.js';

export {
  type Action,
  type Event,
  IllegalActionError,
  assertTileConservation,
  setRules,
  startHand,
  startNextHand,
  drawTile,
  discard,
  declareClaim,
  resolveAndApply,
  declareGangConcealed,
  declareGangPromoted,
  declareWin,
};

/**
 * Per-action dispatcher: takes a state and an action, returns a new
 * state plus a list of events to broadcast. Throws IllegalActionError on
 * invalid input — the server catches and emits a typed error response.
 *
 * The public engine entry point is the XState-backed `reduce` in
 * `./reduce.ts`. This stays as the canonical source of per-action
 * logic; the machine's `assign` actions in `./machine.ts` call into the
 * individual helpers re-exported above, and `property.test.ts` compares
 * the XState path against `applyAction` on random sequences to guard
 * against drift.
 */
function legacyReduce(
  state: GameState,
  action: Action,
  nowMs?: number,
): { state: GameState; events: Event[] } {
  switch (action.t) {
    case 'startHand':
      return startHand(
        state,
        action.seed,
        action.dealer,
        action.prevailingWind,
        nowMs,
        action.wall,
      );
    case 'setRules':
      return setRules(state, action.rules);
    case 'draw':
      return drawTile(state, action.seat);
    case 'discard':
      return discard(state, action.seat, action.tile, nowMs);
    case 'declareClaim':
      return declareClaim(state, action.seat, action.claim, nowMs);
    case 'resolveClaims':
      return resolveAndApply(state, action.nowMs);
    case 'declareGangConcealed':
      return declareGangConcealed(state, action.seat, action.tile, nowMs);
    case 'declareGangPromoted':
      return declareGangPromoted(state, action.seat, action.tile, nowMs);
    case 'declareWin':
      // A direct win on someone else's tile would skip seat priority.
      if (!action.selfDraw) {
        throw new IllegalActionError('PHASE', 'a win on a discard is claimed with declareClaim hu');
      }
      return declareWin(state, action.seat, true);
  }
}

/** Anchor name for the per-action dispatcher above. */
export const applyAction = legacyReduce;
