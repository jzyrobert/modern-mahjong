import { describe, expect, it } from 'vitest';
import { initialTransition, transition } from 'xstate';
import {
  type Action,
  DEFAULT_RULES,
  type GameState,
  type RuleConfig,
  SEATS,
  type Seat,
  type Tile,
  type Wind,
  applyAction,
  assertTileConservation,
  canScoredHu,
  chiOptions,
  decomposeWinningHand,
  emptyState,
  faceKey,
  findScoringRule,
  legalClaimsFor,
  rankDiscards,
  reduce,
  removeFirstFace,
  scoredTsumoFaan,
  shanten,
  soloRulesFrom,
  specialShapeOptionsFromRules,
  tileId,
} from '../src/index.js';
import { machineEventFor, mahjongMachine } from '../src/machine.js';

const FAAN_MINS: readonly (0 | 1 | 3 | 5)[] = [0, 1, 3, 5];
const FAAN_MAXES: readonly (8 | 10 | 13)[] = [8, 10, 13];
const WINDS_ROTATION: readonly Wind[] = ['E', 'S', 'W', 'N'];

function buildMatrixRules(idx: number): RuleConfig {
  return soloRulesFrom({
    ...DEFAULT_RULES,
    faanMin: FAAN_MINS[idx % FAAN_MINS.length]!,
    extendedYaku: idx % 2 === 0,
    allowSevenPairs: Math.floor(idx / 2) % 2 === 0,
    allowThirteenOrphans: Math.floor(idx / 4) % 2 === 0,
    payoutMode: Math.floor(idx / 8) % 2 === 0 ? 'linear' : 'hk-exponential',
    discarderPaysAll: Math.floor(idx / 16) % 2 === 0,
    faanMax: FAAN_MAXES[idx % FAAN_MAXES.length]!,
  });
}

/**
 * Execute a single action through `reduce`, `applyAction`, and XState
 * `mahjongMachine` directly, asserting exact state/event/phase parity and
 * 136-tile conservation on every single step.
 */
function stepWithParity(state: GameState, action: Action, nowMs: number): GameState {
  const viaReduce = reduce(state, action, nowMs);
  const viaApply = applyAction(state, action, nowMs);

  expect(viaReduce.state).toEqual(viaApply.state);
  expect(viaReduce.events).toEqual(viaApply.events);

  const [initial] = initialTransition(mahjongMachine, { state, nowMs });
  const [next] = transition(mahjongMachine, initial, machineEventFor(action));
  expect(next.status).not.toBe('error');
  expect(next.context.handled).toBe(true);
  expect(next.context.state).toEqual(viaReduce.state);
  expect(next.context.pendingEvents).toEqual(viaReduce.events);
  const phase = next.context.state.phase;
  expect(phase).not.toBe('dealing');
  if (phase !== 'dealing') {
    expect(next.matches(phase)).toBe(true);
  }
  if (phase === 'awaitingClaims') {
    const expectedSub =
      next.context.state.pendingPromotedGang !== undefined ? 'robWindow' : 'normal';
    expect(next.matches({ awaitingClaims: expectedSub })).toBe(true);
  }

  assertTileConservation(viaReduce.state);
  return viaReduce.state;
}

function findConcealedGangTile(hand: readonly Tile[]): Tile | null {
  const counts = new Uint8Array(34);
  for (const t of hand) {
    const k = faceKey(t);
    counts[k]!++;
    if (counts[k] === 4) return t;
  }
  return null;
}

function findPromotedGangTile(state: GameState, seat: Seat): Tile | null {
  for (const m of state.melds[seat]) {
    if (m.kind !== 'peng' || !m.tiles[0]) continue;
    const targetKey = faceKey(m.tiles[0]);
    const match = state.hands[seat].find((t) => faceKey(t) === targetKey);
    if (match) return match;
  }
  return null;
}

function assertDecompositionConservesTiles(state: GameState, winner: Seat): void {
  const concealed = state.hands[winner];
  const melds = state.melds[winner];
  const decomp = decomposeWinningHand(concealed, melds, state.rules);
  expect(decomp).not.toBeNull();
  if (!decomp) return;

  const expectedIds = [...concealed, ...melds.flatMap((m) => m.tiles)]
    .map(tileId)
    .sort((a, b) => a - b);

  let actualIds: number[];
  if (decomp.kind === 'standard') {
    expect(decomp.groups).toHaveLength(4);
    expect(decomp.pair).toHaveLength(2);
    actualIds = [...decomp.groups.flatMap((g) => g.tiles), ...decomp.pair]
      .map(tileId)
      .sort((a, b) => a - b);
  } else if (decomp.kind === 'seven-pairs') {
    expect(state.rules.allowSevenPairs).toBe(true);
    expect(decomp.pairs).toHaveLength(7);
    actualIds = decomp.pairs
      .flat()
      .map(tileId)
      .sort((a, b) => a - b);
  } else {
    expect(state.rules.allowThirteenOrphans).toBe(true);
    expect(decomp.singles).toHaveLength(12);
    expect(decomp.pair).toHaveLength(2);
    actualIds = [...decomp.singles, ...decomp.pair].map(tileId).sort((a, b) => a - b);
  }

  expect(actualIds).toEqual(expectedIds);
}

describe('wave22 — 40-hand multi-rule XState / scoring / decomposition fuzz guardrail', () => {
  it('maintains 136-tile conservation, XState parity, findScoringRule coverage, and tile-conserving decomposition across 40 rule-matrix hands', () => {
    const t0 = performance.now();
    let totalWins = 0;
    let totalDraws = 0;
    let totalSteps = 0;
    let totalScoreEntries = 0;
    const seenFaanMin = new Set<number>();
    const seenFaanMax = new Set<number>();
    const seenPayoutModes = new Set<string>();
    const seenExtended = new Set<boolean>();
    const seenSevenPairs = new Set<boolean>();
    const seenThirteenOrphans = new Set<boolean>();
    const seenDiscarderPaysAll = new Set<boolean>();

    for (let handIdx = 0; handIdx < 40; handIdx++) {
      const rules = buildMatrixRules(handIdx);
      seenFaanMin.add(rules.faanMin);
      seenFaanMax.add(rules.faanMax ?? 10);
      seenPayoutModes.add(rules.payoutMode ?? 'linear');
      seenExtended.add(rules.extendedYaku ?? false);
      seenSevenPairs.add(rules.allowSevenPairs);
      seenThirteenOrphans.add(rules.allowThirteenOrphans);
      seenDiscarderPaysAll.add(rules.discarderPaysAll ?? true);

      const dealer = (handIdx % 4) as Seat;
      const prevailingWind = WINDS_ROTATION[handIdx % 4]!;
      const baseMs = 1_700_000_000_000 + handIdx * 200_000;
      let state = stepWithParity(
        emptyState(rules),
        { t: 'startHand', seed: 220_000 + handIdx * 17, dealer, prevailingWind },
        baseMs,
      );
      totalSteps++;

      let steps = 0;
      while (state.phase !== 'resolved' && steps < 450) {
        steps++;
        totalSteps++;
        const nowMs = baseMs + steps * 100;

        if (state.phase === 'turn') {
          const seat = state.turn;
          if (!state.hasDrawn) {
            state = stepWithParity(state, { t: 'draw', seat }, nowMs);
            continue;
          }
          if (state.drewThisTurn && scoredTsumoFaan(state, seat) !== null) {
            state = stepWithParity(state, { t: 'declareWin', seat, selfDraw: true }, nowMs);
            continue;
          }
          if (state.deadWall.length > 0 && state.drewThisTurn) {
            const promoted = findPromotedGangTile(state, seat);
            if (promoted) {
              state = stepWithParity(
                state,
                { t: 'declareGangPromoted', seat, tile: promoted },
                nowMs,
              );
              continue;
            }
            const concealed = findConcealedGangTile(state.hands[seat]);
            if (concealed) {
              state = stepWithParity(
                state,
                { t: 'declareGangConcealed', seat, tile: concealed },
                nowMs,
              );
              continue;
            }
          }

          const special = specialShapeOptionsFromRules(state.rules);
          const ranked = rankDiscards({
            hand: state.hands[seat],
            exposedMelds: state.melds[seat].length,
            ...special,
            yakuhai: { dealer: state.dealer, prevailingWind: state.prevailingWind, seat },
          });
          state = stepWithParity(state, { t: 'discard', seat, tile: ranked[0]!.tile }, nowMs);
        } else if (state.phase === 'awaitingClaims' && state.pendingClaims && state.lastDiscard) {
          let submittedAny = false;
          for (const seat of SEATS) {
            if (state.phase !== 'awaitingClaims' || !state.pendingClaims || !state.lastDiscard) {
              break;
            }
            if (seat === state.lastDiscard.from) continue;
            if (state.pendingClaims.submitted[seat] !== undefined) continue;

            const discardTile = state.lastDiscard.tile;
            const legal = legalClaimsFor(state, seat);
            const special = specialShapeOptionsFromRules(state.rules);
            const curSh = shanten({
              hand: state.hands[seat],
              exposedMelds: state.melds[seat].length,
              ...special,
            });

            let claim:
              | { kind: 'hu' }
              | { kind: 'gang' }
              | { kind: 'peng' }
              | { kind: 'chi'; with: [Tile, Tile] }
              | { kind: 'pass' } = { kind: 'pass' };

            if (canScoredHu(state, seat, discardTile)) {
              claim = { kind: 'hu' };
            } else if (legal.includes('peng') && state.rules.faanMin <= 1) {
              const after = removeFirstFace(
                removeFirstFace(state.hands[seat], discardTile),
                discardTile,
              );
              const best = rankDiscards({
                hand: after,
                exposedMelds: state.melds[seat].length + 1,
                ...special,
                yakuhai: { dealer: state.dealer, prevailingWind: state.prevailingWind, seat },
              })[0];
              if (best && best.shanten < curSh) {
                claim = { kind: 'peng' };
              }
            } else if (legal.includes('chi') && state.rules.faanMin === 0 && seat % 2 === 1) {
              const opts = chiOptions(state.hands[seat], discardTile);
              const firstOpt = opts[0];
              if (firstOpt) {
                const after = removeFirstFace(
                  removeFirstFace(state.hands[seat], firstOpt[0]),
                  firstOpt[1],
                );
                const best = rankDiscards({
                  hand: after,
                  exposedMelds: state.melds[seat].length + 1,
                  ...special,
                  yakuhai: { dealer: state.dealer, prevailingWind: state.prevailingWind, seat },
                })[0];
                if (best && best.shanten < curSh) {
                  claim = { kind: 'chi', with: firstOpt };
                }
              }
            }

            state = stepWithParity(state, { t: 'declareClaim', seat, claim }, nowMs);
            submittedAny = true;
          }

          if (!submittedAny && state.phase === 'awaitingClaims') {
            state = stepWithParity(state, { t: 'resolveClaims', nowMs: nowMs + 10_000 }, nowMs);
          }
        }
      }

      expect(state.phase).toBe('resolved');
      assertTileConservation(state);
      const scoreSum = SEATS.reduce((acc: number, seat) => acc + state.scoreboard[seat], 0);
      if (rules.payoutMode === 'hk-exponential') {
        expect(scoreSum).toBe(0);
      } else if (state.lastResult?.kind === 'win') {
        expect(scoreSum).toBe(state.lastResult.faan);
        expect(state.scoreboard[state.lastResult.winner]).toBe(state.lastResult.faan);
      } else {
        expect(scoreSum).toBe(0);
      }

      if (state.lastResult?.kind === 'win') {
        totalWins++;
        expect(state.lastResult.faan).toBeGreaterThanOrEqual(rules.faanMin);
        expect(state.lastResult.faan).toBeLessThanOrEqual(rules.faanMax ?? 13);
        expect(state.lastResult.breakdown.length).toBeGreaterThan(0);

        for (const entry of state.lastResult.breakdown) {
          totalScoreEntries++;
          const catalogRule = findScoringRule(entry.name);
          expect(catalogRule, `findScoringRule(${entry.name}) must resolve`).not.toBeNull();
          expect(entry.faan).toBe(catalogRule?.faan);
        }

        assertDecompositionConservesTiles(state, state.lastResult.winner);
      } else {
        totalDraws++;
      }
    }

    expect(totalWins + totalDraws).toBe(40);
    expect(totalWins).toBeGreaterThanOrEqual(10);
    expect(totalScoreEntries).toBeGreaterThan(20);
    expect(totalSteps).toBeGreaterThan(500);
    expect(seenFaanMin.size).toBe(4);
    expect(seenFaanMax.size).toBe(3);
    expect(seenPayoutModes.size).toBe(2);
    expect(seenExtended.size).toBe(2);
    expect(seenSevenPairs.size).toBe(2);
    expect(seenThirteenOrphans.size).toBe(2);
    expect(seenDiscarderPaysAll.size).toBe(2);
    expect(performance.now() - t0).toBeLessThan(20_000);
  });
});
