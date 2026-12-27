import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type Action,
  DEFAULT_RULES,
  type GameState,
  IllegalActionError,
  SEATS,
  applyAction,
  assertTileConservation,
  buildWall,
  emptyState,
  reduce,
  shuffle,
  tileId,
} from '../src/index.js';
import { mulberry32 } from '../src/rng.js';
import { legalActions, pickAction as pickLegalAction } from './invariants-driver.js';

/**
 * Property tests: invariants the engine must hold under random sequences
 * of actions. These are intentionally not full game traces — they exercise
 * the reducer's response to legal and illegal inputs without requiring an
 * end-to-end winning sequence.
 */

describe('engine — invariants under random play', () => {
  it('shuffle is a permutation of the canonical wall', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffffff }), (seed) => {
        const orig = buildWall()
          .map(tileId)
          .sort((a, b) => a - b);
        const shuffled = shuffle(buildWall(), seed)
          .map(tileId)
          .sort((a, b) => a - b);
        return orig.every((v, i) => v === shuffled[i]);
      }),
      { numRuns: 32 },
    );
  });

  it('startHand always produces 14+13+13+13 and 136 tiles total', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffffff }), (seed) => {
        const init = emptyState(DEFAULT_RULES);
        const { state } = reduce(init, { t: 'startHand', seed, dealer: 0 });
        if (state.hands[0].length !== 14) return false;
        for (const s of [1, 2, 3] as const) {
          if (state.hands[s].length !== 13) return false;
        }
        try {
          assertTileConservation(state);
        } catch {
          return false;
        }
        return true;
      }),
      { numRuns: 32 },
    );
  });

  it('any sequence of arbitrary actions either is rejected or preserves 136 tiles', () => {
    // Random sequence of (mostly invalid) actions. The engine should reject
    // everything illegal and accept only valid steps. Whatever happens,
    // tile conservation must hold throughout.
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 0xffffffff }),
        fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 1, maxLength: 50 }),
        (seed, actionKinds) => {
          const init = emptyState(DEFAULT_RULES);
          let state: GameState = reduce(init, { t: 'startHand', seed, dealer: 0 }).state;
          for (const kind of actionKinds) {
            const action = pickAction(state, kind);
            try {
              const next = reduce(state, action).state;
              assertTileConservation(next);
              state = next;
            } catch (e) {
              // IllegalActionError is fine — state should not have changed.
              if (!(e instanceof IllegalActionError)) throw e;
            }
          }
          return true;
        },
      ),
      { numRuns: 24 },
    );
  });
});

function pickAction(state: GameState, kind: number): Action {
  const seat = state.turn;
  switch (kind) {
    case 0:
      return { t: 'draw', seat };
    case 1: {
      const tile = state.hands[seat][0];
      if (!tile) return { t: 'draw', seat };
      return { t: 'discard', seat, tile };
    }
    case 2:
      return {
        t: 'declareClaim',
        seat: ((seat + 1) % 4) as 0 | 1 | 2 | 3,
        claim: { kind: 'pass' },
      };
    case 3:
      return { t: 'resolveClaims', nowMs: Date.now() };
    default: {
      // declareWin attempt — usually fails (insufficient/illegal shape).
      return { t: 'declareWin', seat, selfDraw: true };
    }
  }
}

describe('engine — illegal actions never mutate state', () => {
  it('rejected actions leave state pointer-equal', () => {
    const init = emptyState(DEFAULT_RULES);
    const start = reduce(init, { t: 'startHand', seed: 1, dealer: 0 }).state;

    // Out-of-turn discard
    let threw = false;
    try {
      reduce(start, { t: 'discard', seat: 1, tile: start.hands[1][0]! });
    } catch (e) {
      if (e instanceof IllegalActionError) threw = true;
    }
    expect(threw).toBe(true);
    // The state we read from is the same `start` object: reduce never mutated.
    expect(start.hands[1].length).toBe(13);
    assertTileConservation(start);
    void SEATS;
  });

  it('rejects concealed and promoted kongs whenever phase=turn has drewThisTurn=false (post-claim)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 0xffffffff }),
        fc.integer({ min: 0, max: 0xffffffff }),
        (seed, choiceSeed) => {
          const rand = mulberry32(choiceSeed);
          const init = emptyState({ ...DEFAULT_RULES, faanMin: 0, turnTimeoutMs: 0 });
          let state: GameState = reduce(init, { t: 'startHand', seed, dealer: 0 }).state;
          // Dealer's opening 14-tile hand must always start with drewThisTurn=true.
          if (!state.drewThisTurn) return false;

          for (let step = 0; step < 80; step++) {
            const legal = legalActions(state);
            if (legal.length === 0) break;

            if (state.phase === 'turn' && state.hasDrawn && !state.drewThisTurn) {
              // Post-chi/peng turn: legalActions must never offer a kong, and the engine
              // must reject both concealed and promoted kong attempts with IllegalActionError.
              if (
                legal.some((a) => a.t === 'declareGangConcealed' || a.t === 'declareGangPromoted')
              ) {
                return false;
              }
              const seat = state.turn;
              const sampleTile = state.hands[seat][0];
              if (sampleTile) {
                for (const kongAction of [
                  { t: 'declareGangConcealed', seat, tile: sampleTile } as const,
                  { t: 'declareGangPromoted', seat, tile: sampleTile } as const,
                ]) {
                  try {
                    reduce(state, kongAction);
                    return false;
                  } catch (e) {
                    if (!(e instanceof IllegalActionError) || e.code !== 'STATE') return false;
                  }
                }
              }
            }

            const action = pickLegalAction(legal, rand);
            state = reduce(state, action).state;
          }
          return true;
        },
      ),
      { numRuns: 40 },
    );
  });
});

/**
 * Parity test: the public XState-backed `reduce` and the legacy
 * imperative `applyAction` should produce byte-identical `{state,
 * events}` for any sequence across ALL 9 action kinds. Passing an
 * explicit `nowMs` makes both paths 100% clock-independent without
 * needing fake timers.
 */
describe('engine — XState reduce parity with applyAction', () => {
  it('matches event + state output across all 9 action kinds (legal & illegal) with deterministic nowMs', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 0xffffffff }),
        fc.integer({ min: 0, max: 0xffffffff }),
        (seed, choiceSeed) => {
          const baseNow = 1_767_225_600_000;
          const rand = mulberry32(choiceSeed);
          const init = emptyState({ ...DEFAULT_RULES, turnTimeoutMs: 15_000 });

          // Exercise setRules before startHand.
          const rulesAction: Action = { t: 'setRules', rules: { faanMin: 0 } };
          const rX = reduce(init, rulesAction, baseNow);
          const rL = applyAction(init, rulesAction, baseNow);
          expect(rX).toEqual(rL);

          let xstateState: GameState = reduce(
            rX.state,
            { t: 'startHand', seed, dealer: 0 },
            baseNow,
          ).state;
          let legacyState: GameState = applyAction(
            rL.state,
            { t: 'startHand', seed, dealer: 0 },
            baseNow,
          ).state;
          expect(xstateState).toEqual(legacyState);

          for (let step = 0; step < 60; step++) {
            const nowMs = baseNow + (step + 1) * 1_000;
            // Mix legal actions (covers draw, discard, chi/peng/gang/hu/pass claims,
            // concealed/promoted gangs, declareWin) with periodic illegal/resolveClaims
            // probes (setRules mid-hand, startHand mid-hand, resolveClaims).
            let action: Action;
            const probe = rand();
            if (probe < 0.08) {
              action = { t: 'setRules', rules: { faanMin: 3 } };
            } else if (probe < 0.14) {
              action = { t: 'resolveClaims', nowMs };
            } else if (probe < 0.18) {
              action = { t: 'startHand', seed: seed + step, dealer: 0 };
            } else {
              const legal = legalActions(xstateState);
              if (legal.length === 0) break;
              action = pickLegalAction(legal, rand);
            }

            const xstateRes = safeRun(xstateState, action, reduce, nowMs);
            const legacyRes = safeRun(legacyState, action, applyAction, nowMs);
            expect(xstateRes.kind, `action ${JSON.stringify(action)}`).toBe(legacyRes.kind);
            if (xstateRes.kind === 'ok' && legacyRes.kind === 'ok') {
              expect(xstateRes.state, `state mismatch on ${JSON.stringify(action)}`).toEqual(
                legacyRes.state,
              );
              expect(xstateRes.events, `events mismatch on ${JSON.stringify(action)}`).toEqual(
                legacyRes.events,
              );
              xstateState = xstateRes.state;
              legacyState = legacyRes.state;
            }
          }
        },
      ),
      { numRuns: 40 },
    );
  });

  it('produces identical deadlines when given an explicit nowMs regardless of wall clock', () => {
    const fixedNow = 1_700_000_123_456;
    const init = emptyState({ ...DEFAULT_RULES, turnTimeoutMs: 20_000 });
    const started = reduce(init, { t: 'startHand', seed: 7, dealer: 0 }, fixedNow).state;
    expect(started.turnDeadlineMs).toBe(fixedNow + 20_000);

    // Find a discard that opens awaitingClaims so claim deadlines are observable.
    const discardTile =
      started.hands[0].find((t) =>
        [1, 2, 3].some(
          (s) =>
            started.hands[s as 1 | 2 | 3].filter((x) => tileId(x) >> 2 === tileId(t) >> 2).length >=
            2,
        ),
      ) ?? started.hands[0][0]!;
    const afterDiscard = reduce(
      started,
      { t: 'discard', seat: 0, tile: discardTile },
      fixedNow + 5_000,
    ).state;
    if (afterDiscard.phase === 'awaitingClaims') {
      expect(afterDiscard.pendingClaims?.deadlineMs).toBe(
        fixedNow + 5_000 + DEFAULT_RULES.claimWindowMs,
      );
      expect(afterDiscard.pendingClaims?.softExpiryMs).toBe(
        fixedNow + 5_000 + DEFAULT_RULES.claimSoftWindowMs!,
      );
      expect(afterDiscard.pendingClaims?.hardDeadlineMs).toBe(
        fixedNow + 5_000 + DEFAULT_RULES.claimHardWindowMs!,
      );
    } else {
      expect(afterDiscard.turnDeadlineMs).toBe(fixedNow + 5_000 + 20_000);
    }
  });
});

type RunResult =
  | {
      kind: 'ok';
      state: ReturnType<typeof reduce>['state'];
      events: ReturnType<typeof reduce>['events'];
    }
  | { kind: 'illegal' };

function safeRun(state: GameState, action: Action, fn: typeof reduce, nowMs: number): RunResult {
  try {
    const out = fn(state, action, nowMs);
    return { kind: 'ok', state: out.state, events: out.events };
  } catch (e) {
    if (e instanceof IllegalActionError) return { kind: 'illegal' };
    throw e;
  }
}
