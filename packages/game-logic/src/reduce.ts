import { initialTransition, transition } from 'xstate';
import { type Action, type Event, applyAction } from './actions.js';
import { machineEventFor, mahjongMachine } from './machine.js';
import type { GameState } from './state.js';

/**
 * Public engine entry point. Drives the XState machine via the
 * canonical stateless `initialTransition` + `transition` pair (no
 * actor, no subscriptions). Errors thrown by `assign` actions land on
 * `next.error` and are re-thrown so the synchronous `IllegalActionError`
 * contract is preserved. Events outside the current state's `on:` set
 * fall through to `applyAction` so phase rejections (and `resolveClaims`
 * idempotent no-ops) stay byte-for-byte identical.
 *
 * Pass `nowMs` for fully deterministic clock-independent execution.
 */
export function reduce(
  state: GameState,
  action: Action,
  nowMs?: number,
): { state: GameState; events: Event[] } {
  const [initial] = initialTransition(mahjongMachine, { state, nowMs });
  const [next] = transition(mahjongMachine, initial, machineEventFor(action));
  if (next.status === 'error' && next.error) {
    throw next.error;
  }
  if (!next.context.handled) {
    return applyAction(state, action, nowMs);
  }
  return {
    state: next.context.state,
    events: next.context.pendingEvents,
  };
}
