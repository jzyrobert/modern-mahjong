import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  FAAN_UNCAPPED,
  type GameState,
  IllegalActionError,
  type Seat,
  computeHandPayout,
  emptyState,
  faanCapOf,
  getRulePreset,
  nextDealer,
  nextRoundState,
  nextWind,
  reduce,
  startNextHand,
} from '../src/index.js';

describe('engine — setRules', () => {
  it('updates rules from waiting phase and emits rulesChanged event', () => {
    const init = emptyState(DEFAULT_RULES);
    const { state, events } = reduce(init, { t: 'setRules', rules: { faanMin: 5 } });
    expect(state.rules.faanMin).toBe(5);
    expect(state.rules.allowSevenPairs).toBe(DEFAULT_RULES.allowSevenPairs);
    expect(events.some((e) => e.t === 'rulesChanged')).toBe(true);
  });

  it('rejects rule changes mid-hand', () => {
    const start = reduce(emptyState(DEFAULT_RULES), { t: 'startHand', seed: 1, dealer: 0 }).state;
    expect(() => reduce(start, { t: 'setRules', rules: { faanMin: 0 } })).toThrow(
      IllegalActionError,
    );
  });

  it('allows rule changes from resolved phase', () => {
    const resolved: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'resolved',
    };
    const { state } = reduce(resolved, { t: 'setRules', rules: { faanMin: 1 } });
    expect(state.rules.faanMin).toBe(1);
  });

  it('rejects invalid numeric RuleConfig invariants', () => {
    const init = emptyState(DEFAULT_RULES);
    expect(() => reduce(init, { t: 'setRules', rules: { faanMin: 2 as unknown as 0 } })).toThrow(
      IllegalActionError,
    );
    expect(() => reduce(init, { t: 'setRules', rules: { turnTimeoutMs: -1 } })).toThrow(
      IllegalActionError,
    );
    expect(() => reduce(init, { t: 'setRules', rules: { claimWindowMs: -500 } })).toThrow(
      IllegalActionError,
    );
    expect(() =>
      reduce(init, {
        t: 'setRules',
        rules: { claimSoftWindowMs: 15_000, claimHardWindowMs: 10_000 },
      }),
    ).toThrow(IllegalActionError);
    expect(() =>
      reduce(init, {
        t: 'setRules',
        rules: { claimWindowMs: 15_000, claimHardWindowMs: 10_000 },
      }),
    ).toThrow(IllegalActionError);
  });

  it('rejects startHand while a hand is already in progress', () => {
    const inTurn = reduce(emptyState(DEFAULT_RULES), {
      t: 'startHand',
      seed: 1,
      dealer: 0,
    }).state;
    expect(() => reduce(inTurn, { t: 'startHand', seed: 2, dealer: 0 })).toThrow(
      IllegalActionError,
    );
  });
});

describe('engine — nextDealer', () => {
  it('keeps dealer if no result yet', () => {
    const s = emptyState(DEFAULT_RULES);
    expect(nextDealer({ ...s, dealer: 1 })).toBe(1);
  });

  it('keeps dealer when dealer wins', () => {
    const s = emptyState(DEFAULT_RULES);
    const state: GameState = {
      ...s,
      dealer: 2,
      lastResult: {
        kind: 'win',
        winner: 2,
        from: 2,
        tile: { kind: 'honor', honor: 'E', copy: 0 },
        selfDraw: true,
        faan: 3,
        breakdown: [],
      },
    };
    expect(nextDealer(state)).toBe(2);
  });

  it('rotates CCW when non-dealer wins', () => {
    const s = emptyState(DEFAULT_RULES);
    const state: GameState = {
      ...s,
      dealer: 0,
      lastResult: {
        kind: 'win',
        winner: 2,
        from: 0,
        tile: { kind: 'honor', honor: 'E', copy: 0 },
        selfDraw: false,
        faan: 3,
        breakdown: [],
      },
    };
    expect(nextDealer(state)).toBe(1);
  });

  it('keeps dealer on draw', () => {
    const s = emptyState(DEFAULT_RULES);
    const state: GameState = {
      ...s,
      dealer: 3,
      lastResult: { kind: 'draw', reason: 'wall-empty' },
    };
    expect(nextDealer(state)).toBe(3);
  });
});

describe('engine — wind progression & matchLength', () => {
  function resolvedWin(base: GameState, winner: Seat): GameState {
    return {
      ...base,
      phase: 'resolved',
      lastResult: {
        kind: 'win',
        winner,
        from: winner,
        tile: { kind: 'honor', honor: 'E', copy: 0 },
        selfDraw: true,
        faan: 3,
        breakdown: [],
      },
    };
  }

  it('cycles prevailingWind E -> S -> W -> N -> E after each full 4-dealer round', () => {
    expect(nextWind('E')).toBe('S');
    expect(nextWind('S')).toBe('W');
    expect(nextWind('W')).toBe('N');
    expect(nextWind('N')).toBe('E');

    // Start match with seat 2 as initial East dealer.
    let s = reduce(emptyState(DEFAULT_RULES), { t: 'startHand', seed: 1, dealer: 2 }).state;
    expect(s.dealer).toBe(2);
    expect(s.roundStartDealer).toBe(2);
    expect(s.prevailingWind).toBe('E');

    // Dealer win retains dealer and prevailingWind.
    s = startNextHand(resolvedWin(s, 2), 2).state;
    expect(s.dealer).toBe(2);
    expect(s.prevailingWind).toBe('E');

    // Non-dealer wins rotate dealer 2 -> 3 -> 0 -> 1 (still East), then 1 -> 2 wraps to South.
    s = startNextHand(resolvedWin(s, 3), 3).state;
    expect([s.dealer, s.prevailingWind]).toEqual([3, 'E']);
    s = startNextHand(resolvedWin(s, 0), 4).state;
    expect([s.dealer, s.prevailingWind]).toEqual([0, 'E']);
    s = startNextHand(resolvedWin(s, 1), 5).state;
    expect([s.dealer, s.prevailingWind]).toEqual([1, 'E']);

    // Wrap back to seat 2 -> South wind!
    s = startNextHand(resolvedWin(s, 2), 6).state;
    expect([s.dealer, s.prevailingWind]).toEqual([2, 'S']);

    // Direct `reduce(..., { t: 'startHand', dealer: nextDealer(s) })` also advances wind on wrap.
    for (let i = 0; i < 4; i++) {
      const nonDealer = ((s.dealer + 1) % 4) as Seat;
      const done = resolvedWin(s, nonDealer);
      s = reduce(done, { t: 'startHand', seed: 10 + i, dealer: nextDealer(done) }).state;
    }
    expect([s.dealer, s.prevailingWind]).toEqual([2, 'W']);
  });

  it('reports matchComplete for east and full matchLength policies', () => {
    const eastRules = { ...DEFAULT_RULES, matchLength: 'east' as const };
    let s = reduce(emptyState(eastRules), { t: 'startHand', seed: 1, dealer: 0 }).state;
    for (let i = 0; i < 3; i++) {
      const done = resolvedWin(s, ((s.dealer + 1) % 4) as Seat);
      expect(nextRoundState(done).matchComplete).toBe(false);
      s = startNextHand(done, 2 + i).state;
    }
    const endOfEast = resolvedWin(s, 0); // dealer=3, winner=0 -> wraps back to 0
    expect(nextRoundState(endOfEast)).toEqual({
      dealer: 0,
      prevailingWind: 'S',
      matchComplete: true,
    });
    expect(() => startNextHand(endOfEast, 99)).toThrow(IllegalActionError);

    const fullRules = { ...DEFAULT_RULES, matchLength: 'full' as const };
    const endOfNorth: GameState = {
      ...endOfEast,
      rules: fullRules,
      prevailingWind: 'N',
    };
    expect(nextRoundState(endOfNorth).matchComplete).toBe(true);
    expect(nextRoundState({ ...endOfNorth, prevailingWind: 'W' }).matchComplete).toBe(false);
  });

  it('reports an East-only match complete at any result once the East round is over', () => {
    const started = reduce(emptyState(DEFAULT_RULES), { t: 'startHand', seed: 1, dealer: 0 }).state;
    for (const prevailingWind of ['S', 'W', 'N'] as const) {
      const dealerKeepsSeat = { ...resolvedWin(started, started.dealer), prevailingWind };
      expect(nextRoundState(dealerKeepsSeat).matchComplete).toBe(false);
      const eastOnly = reduce(dealerKeepsSeat, { t: 'setRules', rules: { matchLength: 'east' } });
      expect(nextRoundState(eastOnly.state).matchComplete, prevailingWind).toBe(true);
    }
  });
});

describe('engine — HK payout & faanMax rules', () => {
  it('validates faanMax, payoutMode, discarderPaysAll, and matchLength in setRules', () => {
    const init = emptyState(DEFAULT_RULES);
    expect(() => reduce(init, { t: 'setRules', rules: { faanMin: 3, faanMax: 2 } })).toThrow(
      IllegalActionError,
    );
    expect(() => reduce(init, { t: 'setRules', rules: { faanMax: 0 } })).toThrow(
      IllegalActionError,
    );
    expect(() =>
      reduce(init, { t: 'setRules', rules: { payoutMode: 'invalid' as unknown as 'linear' } }),
    ).toThrow(IllegalActionError);
    expect(() =>
      reduce(init, { t: 'setRules', rules: { matchLength: 'south' as unknown as 'east' } }),
    ).toThrow(IllegalActionError);

    const ok = reduce(init, {
      t: 'setRules',
      rules: {
        faanMax: 10,
        payoutMode: 'hk-exponential',
        discarderPaysAll: false,
        matchLength: 'east',
      },
    }).state;
    expect(ok.rules.faanMax).toBe(10);
    expect(ok.rules.payoutMode).toBe('hk-exponential');
    expect(ok.rules.discarderPaysAll).toBe(false);
    expect(ok.rules.matchLength).toBe('east');
  });

  it('computes zero-sum HK exponential payouts for self-draw, discarderPaysAll, and split ron', () => {
    // 3 faan -> base = 2^3 = 8
    expect(
      computeHandPayout(
        { winner: 1, from: 1, selfDraw: true, faan: 3 },
        { payoutMode: 'hk-exponential' },
      ),
    ).toEqual({ 0: -8, 1: 24, 2: -8, 3: -8 });

    expect(
      computeHandPayout(
        { winner: 1, from: 0, selfDraw: false, faan: 3 },
        { payoutMode: 'hk-exponential', discarderPaysAll: true },
      ),
    ).toEqual({ 0: -16, 1: 16, 2: 0, 3: 0 });

    expect(
      computeHandPayout(
        { winner: 1, from: 0, selfDraw: false, faan: 3 },
        { payoutMode: 'hk-exponential', discarderPaysAll: false },
      ),
    ).toEqual({ 0: -16, 1: 32, 2: -8, 3: -8 });

    // Respects faanMax cap (e.g. 15 faan capped at 8 -> base = 256)
    expect(
      computeHandPayout(
        { winner: 0, from: 2, selfDraw: false, faan: 15 },
        { payoutMode: 'hk-exponential', faanMax: 8 },
      ),
    ).toEqual({ 0: 512, 1: 0, 2: -512, 3: 0 });
  });

  it('pays the same whether "No cap" is unset or the lobby\'s explicit FAAN_UNCAPPED', () => {
    expect(faanCapOf({})).toBeNull();
    expect(faanCapOf({ faanMax: FAAN_UNCAPPED })).toBeNull();
    expect(faanCapOf({ faanMax: 13 })).toBe(13);

    const win = { winner: 0, from: 0, selfDraw: true, faan: 27 } as const;
    const unset = computeHandPayout(win, { payoutMode: 'hk-exponential' });
    expect(unset[0]).toBe(3 * 2 ** 13);
    expect(
      computeHandPayout(win, { payoutMode: 'hk-exponential', faanMax: FAAN_UNCAPPED }),
    ).toEqual(unset);
  });

  it('validates opt-in extendedYaku flag in setRules', () => {
    const init = emptyState(DEFAULT_RULES);
    expect(init.rules.extendedYaku).toBeUndefined();
    expect(() =>
      reduce(init, { t: 'setRules', rules: { extendedYaku: 'yes' as unknown as boolean } }),
    ).toThrow(IllegalActionError);

    const enabled = reduce(init, { t: 'setRules', rules: { extendedYaku: true } }).state;
    expect(enabled.rules.extendedYaku).toBe(true);

    const disabled = reduce(enabled, { t: 'setRules', rules: { extendedYaku: false } }).state;
    expect(disabled.rules.extendedYaku).toBe(false);
  });

  it('resets faanMax to uncapped when switching from a capped preset back to casual', () => {
    const casual = getRulePreset('casual');
    expect(casual.rules.faanMax).toBe(FAAN_UNCAPPED);

    for (const cappedId of ['classic-3faan', 'competitive-east', 'full-4wind-hk'] as const) {
      const cappedPreset = getRulePreset(cappedId);
      const afterCapped = reduce(emptyState(DEFAULT_RULES), {
        t: 'setRules',
        rules: cappedPreset.rules,
      }).state;
      expect(faanCapOf(afterCapped.rules)).toBe(cappedPreset.rules.faanMax);

      const { state: backToCasual, events } = reduce(afterCapped, {
        t: 'setRules',
        rules: casual.rules,
      });
      expect(events.some((e) => e.t === 'rulesChanged')).toBe(true);
      expect(backToCasual.rules.faanMax).toBe(FAAN_UNCAPPED);
      expect(faanCapOf(backToCasual.rules)).toBeNull();

      // A 13-faan limit hand is no longer capped at the prior preset's 10-faan limit.
      const win13 = { winner: 0 as const, from: 0 as const, selfDraw: true, faan: 13 };
      expect(computeHandPayout(win13, backToCasual.rules)[0]).toBe(13);
      expect(
        computeHandPayout(win13, { ...backToCasual.rules, payoutMode: 'hk-exponential' })[0],
      ).toBe(3 * 2 ** 13);
    }
  });
});
