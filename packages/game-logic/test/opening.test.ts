import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  type GameState,
  type HandResult,
  SEATS,
  type Seat,
  emptyState,
  reduce,
  rollDice,
  startNextHand,
} from '../src/index.js';

const win = (winner: Seat): HandResult => ({
  kind: 'win',
  winner,
  from: 0,
  tile: { kind: 'honor', honor: 'E', copy: 0 },
  selfDraw: false,
  faan: 3,
  breakdown: [],
});

describe('engine — opening dice rolls', () => {
  it('first hand of a match rolls dice for all four seats', () => {
    const init = emptyState(DEFAULT_RULES);
    const { state } = reduce(init, { t: 'startHand', seed: 1234, dealer: 0 });
    expect(state.openingRolls).toBeDefined();
    expect(state.openingRolls!.fullRoll).toBe(true);
    for (const s of SEATS) {
      expect(state.openingRolls!.dice[s]).toBeDefined();
      const [a, b] = state.openingRolls!.dice[s]!;
      expect(a).toBeGreaterThanOrEqual(1);
      expect(a).toBeLessThanOrEqual(6);
      expect(b).toBeGreaterThanOrEqual(1);
      expect(b).toBeLessThanOrEqual(6);
    }
  });

  it.each<[string, HandResult, Seat]>([
    ['a win by the dealer, who stays', win(1), 1],
    ['a win by another player', win(3), 2],
    ['a drawn hand, where the dealer stays', { kind: 'draw', reason: 'wall-empty' }, 1],
  ])('after %s only the dealer rolls, to break the wall', (_, lastResult, dealer) => {
    const resolved: GameState = {
      ...reduce(emptyState(DEFAULT_RULES), { t: 'startHand', seed: 100, dealer: 1 }).state,
      phase: 'resolved',
      lastResult,
    };
    const { state } = startNextHand(resolved, 200);
    const { dice, breakPosition, fullRoll } = state.openingRolls!;
    expect(state.dealer).toBe(dealer);
    expect(fullRoll).toBe(false);
    expect(Object.keys(dice)).toEqual([String(dealer)]);
    const [a, b] = dice[dealer]!;
    expect(a + b).toBe(breakPosition);
  });

  it('rollDice is deterministic and within d6 range', () => {
    for (let s = 0; s < 200; s++) {
      const [a, b] = rollDice(12345, s);
      expect(a).toBeGreaterThanOrEqual(1);
      expect(a).toBeLessThanOrEqual(6);
      expect(b).toBeGreaterThanOrEqual(1);
      expect(b).toBeLessThanOrEqual(6);
      expect(rollDice(12345, s)).toEqual([a, b]);
    }
  });

  it('emits an "opened" event alongside "handStarted"', () => {
    const init = emptyState(DEFAULT_RULES);
    const { events } = reduce(init, { t: 'startHand', seed: 99, dealer: 0 });
    expect(events.some((e) => e.t === 'handStarted')).toBe(true);
    expect(events.some((e) => e.t === 'opened')).toBe(true);
  });

  it('omitting `dealer` on first hand picks the seat with the highest dice sum', () => {
    // Try a wide spread of seeds and confirm the resolved dealer is
    // always the one whose opening roll has the largest sum (ties break
    // toward the lowest seat index, matching the engine's tie rule).
    const init = emptyState(DEFAULT_RULES);
    for (const seed of [1, 17, 42, 100, 1234, 99999, 0xdeadbeef]) {
      const { state } = reduce(init, { t: 'startHand', seed });
      const sums = SEATS.map((s) => {
        const pair = state.openingRolls!.dice[s]!;
        return { seat: s, sum: pair[0] + pair[1] };
      });
      const expected = sums.reduce((best, cur) => (cur.sum > best.sum ? cur : best)).seat;
      expect(state.dealer).toBe(expected);
      expect(state.turn).toBe(expected);
    }
  });

  it('omitting `dealer` on a later hand inherits the previous dealer', () => {
    for (const lastResult of [win(2), { kind: 'draw', reason: 'wall-empty' } as const]) {
      const resolved: GameState = {
        ...reduce(emptyState(DEFAULT_RULES), { t: 'startHand', seed: 100, dealer: 1 }).state,
        phase: 'resolved',
        lastResult,
      };
      expect(reduce(resolved, { t: 'startHand', seed: 200 }).state.dealer).toBe(1);
    }
  });

  it('explicit `dealer` always wins over the dice', () => {
    const init = emptyState(DEFAULT_RULES);
    const { state } = reduce(init, { t: 'startHand', seed: 1234, dealer: 3 });
    expect(state.dealer).toBe(3);
    expect(state.turn).toBe(3);
  });
});
