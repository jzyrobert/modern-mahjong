import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  type GameState,
  IllegalActionError,
  type RuleConfig,
  SEATS,
  type Seat,
  type Tile,
  assertTileConservation,
  emptyState,
  reduce,
  sameFace,
} from '../src/index.js';

function startedHand(seed = 1, rules: RuleConfig = DEFAULT_RULES): GameState {
  const init = emptyState(rules);
  const { state } = reduce(init, { t: 'startHand', seed, dealer: 0 });
  return state;
}

// Rules with the per-turn timer explicitly armed. `DEFAULT_RULES`
// now ships with `turnTimeoutMs: 0` (timer off) for casual play, so
// any test that wants to exercise the "deadline gets stamped" path
// has to dial it back on explicitly.
const TIMER_ON_RULES: RuleConfig = { ...DEFAULT_RULES, turnTimeoutMs: 20_000 };

/**
 * Find a tile in seat 0's hand that some other seat could PENG against
 * (i.e. another seat holds ≥2 copies of the same face). The engine now
 * auto-resolves the claim window the moment every non-discarder seat
 * was pre-passed — so tests that want to observe `awaitingClaims`,
 * exercise the declareClaim → resolveClaims cascade, or simulate a
 * silent peng opportunity need a discard at least one seat could
 * legally act on.
 */
function pickPengableDiscard(s: GameState): { tile: Tile; pengSeat: Seat } {
  for (const tile of s.hands[0]!) {
    for (const seat of SEATS) {
      if (seat === 0) continue;
      const copies = s.hands[seat].filter((t) => sameFace(t, tile)).length;
      if (copies >= 2) return { tile, pengSeat: seat };
    }
  }
  throw new Error('pickPengableDiscard: no peng-eligible discard available for seat 0');
}

describe('reducer — startHand', () => {
  it('deals 13 to each non-dealer and 14 to dealer', () => {
    const s = startedHand();
    expect(s.hands[0].length).toBe(14);
    expect(s.hands[1].length).toBe(13);
    expect(s.hands[2].length).toBe(13);
    expect(s.hands[3].length).toBe(13);
    expect(s.deadWall.length).toBe(14);
    expect(s.wall.length).toBe(136 - 14 - 14 - 13 * 3);
    expect(s.phase).toBe('turn');
    expect(s.turn).toBe(0);
    expect(s.hasDrawn).toBe(true); // dealer doesn't draw on first turn
  });

  it('preserves the 136-tile invariant at start', () => {
    const s = startedHand();
    expect(() => assertTileConservation(s)).not.toThrow();
  });

  it('is deterministic for a fixed seed', () => {
    const a = startedHand(7);
    const b = startedHand(7);
    expect(a.hands[0]).toEqual(b.hands[0]);
    expect(a.wall).toEqual(b.wall);
  });
});

describe('reducer — turn deadline', () => {
  it('startHand stamps turnDeadlineMs when the rule is on', () => {
    const before = Date.now();
    const s = startedHand(1, TIMER_ON_RULES);
    const after = Date.now();
    expect(s.turnDeadlineMs).toBeDefined();
    // Deadline lands somewhere in the [before, after] window plus the
    // armed timeout; widen the upper bound by a few ms for slow CI.
    if (s.turnDeadlineMs !== undefined) {
      expect(s.turnDeadlineMs).toBeGreaterThanOrEqual(before + TIMER_ON_RULES.turnTimeoutMs);
      expect(s.turnDeadlineMs).toBeLessThanOrEqual(after + TIMER_ON_RULES.turnTimeoutMs + 5);
    }
  });

  it('startHand leaves turnDeadlineMs undefined when the rule is disabled (DEFAULT_RULES)', () => {
    // DEFAULT_RULES now ships with `turnTimeoutMs: 0`, so the
    // deadline should be undefined off the bat.
    const init = emptyState(DEFAULT_RULES);
    const { state } = reduce(init, { t: 'startHand', seed: 1, dealer: 0 });
    expect(state.turnDeadlineMs).toBeUndefined();
  });

  it('discard clears turnDeadlineMs for the awaitingClaims phase', () => {
    // Discard a tile some other seat could peng so the window stays
    // open and we can observe the intermediate `awaitingClaims` phase
    // — an all-pre-passed discard now folds the resolve into the same
    // reduce and never parks in `awaitingClaims`.
    const s = startedHand();
    const { tile } = pickPengableDiscard(s);
    const { state: afterDiscard } = reduce(s, { t: 'discard', seat: 0, tile });
    expect(afterDiscard.phase).toBe('awaitingClaims');
    expect(afterDiscard.turnDeadlineMs).toBeUndefined();
  });

  it('all-pass resolution arms a fresh turnDeadlineMs for the next seat', () => {
    // Use a peng-able discard so the engine keeps the claim window
    // open through the declareClaim → resolveClaims cascade. With an
    // unclaimable discard the engine auto-resolves at discard time
    // and `declareClaim`s would throw PHASE. Timer rules pinned on so
    // the engine actually stamps `turnDeadlineMs` to check.
    let s = startedHand(1, TIMER_ON_RULES);
    const { tile, pengSeat } = pickPengableDiscard(s);
    s = reduce(s, { t: 'discard', seat: 0, tile }).state;
    for (const seat of SEATS) {
      if (seat === 0 || seat !== pengSeat) continue;
      s = reduce(s, { t: 'declareClaim', seat, claim: { kind: 'pass' } }).state;
    }
    // After the peng-eligible seat passes, allIn becomes true and the
    // engine auto-resolves — but if we deliberately stop before that
    // (i.e. the seat hasn't submitted yet), we'd still need the
    // explicit resolveClaims. With my change, the seat's pass above
    // already folded in the resolve, so just verify the resolved
    // state.
    expect(s.phase).toBe('turn');
    expect(s.turn).toBe(1);
    const before = Date.now();
    // The deadline was stamped during the auto-resolve at the last
    // declareClaim, not at `before` — so just verify the field is
    // present and lands inside the armed window relative to `now`.
    expect(s.turnDeadlineMs).toBeDefined();
    expect(s.turnDeadlineMs!).toBeGreaterThanOrEqual(before - 50);
    expect(s.turnDeadlineMs!).toBeLessThanOrEqual(before + TIMER_ON_RULES.turnTimeoutMs + 50);
  });

  it('every kind of kong restarts the turn timer with its replacement tile', () => {
    const m5 = (copy: 0 | 1 | 2 | 3): Tile => ({ kind: 'suit', suit: 'man', rank: 5, copy });
    const lateInTurn: GameState = {
      ...emptyState(TIMER_ON_RULES),
      phase: 'turn',
      hasDrawn: true,
      drewThisTurn: true,
      deadWall: [{ kind: 'honor', honor: 'E', copy: 0 }],
      turnDeadlineMs: 20_000,
    };
    const now = 19_500;

    const concealed = reduce(
      { ...lateInTurn, hands: { ...lateInTurn.hands, 0: [m5(0), m5(1), m5(2), m5(3)] } },
      { t: 'declareGangConcealed', seat: 0, tile: m5(0) },
      now,
    ).state;
    const promoted = reduce(
      {
        ...lateInTurn,
        hands: { ...lateInTurn.hands, 0: [m5(3)] },
        melds: {
          ...lateInTurn.melds,
          0: [{ kind: 'peng', tiles: [m5(0), m5(1), m5(2)], from: 1 }],
        },
      },
      { t: 'declareGangPromoted', seat: 0, tile: m5(3) },
      now,
    ).state;
    const awaitingKong = reduce(
      { ...lateInTurn, hands: { ...lateInTurn.hands, 0: [m5(3)], 1: [m5(0), m5(1), m5(2)] } },
      { t: 'discard', seat: 0, tile: m5(3) },
      now,
    ).state;
    const exposed = reduce(
      awaitingKong,
      { t: 'declareClaim', seat: 1, claim: { kind: 'gang' } },
      now,
    ).state;

    for (const [seat, kind, after] of [
      [0, 'gang-concealed', concealed],
      [0, 'gang-promoted', promoted],
      [1, 'gang-exposed', exposed],
    ] as const) {
      expect(after.melds[seat][0]?.kind).toBe(kind);
      expect(after.phase).toBe('turn');
      expect(after.turnDeadlineMs, kind).toBe(now + TIMER_ON_RULES.turnTimeoutMs);
    }
  });
});

describe('reducer — discard / claim', () => {
  it('discard moves a tile from hand to discards and opens claim window', () => {
    const s = startedHand();
    const { tile } = pickPengableDiscard(s);
    const { state: s1, events } = reduce(s, { t: 'discard', seat: 0, tile });
    expect(s1.phase).toBe('awaitingClaims');
    expect(s1.lastDiscard?.tile).toEqual(tile);
    expect(s1.discards[0].length).toBe(1);
    expect(s1.hands[0].length).toBe(13);
    expect(events.some((e) => e.t === 'discarded')).toBe(true);
    expect(events.some((e) => e.t === 'claimsOpened')).toBe(true);
    assertTileConservation(s1);
  });

  it('rejects discard out of turn', () => {
    const s = startedHand();
    const tile = s.hands[1][0]!;
    expect(() => reduce(s, { t: 'discard', seat: 1, tile })).toThrow(IllegalActionError);
  });

  it('all-pass advances turn to next seat for a draw', () => {
    let s = startedHand();
    const { tile, pengSeat } = pickPengableDiscard(s);
    s = reduce(s, { t: 'discard', seat: 0, tile }).state;
    // Only the peng-eligible seat is still pending after pre-pass —
    // its explicit pass closes the window and triggers the
    // auto-resolve in `declareClaim`. Submitting passes for already-
    // pre-passed seats would throw, so just hit the pending one.
    s = reduce(s, { t: 'declareClaim', seat: pengSeat, claim: { kind: 'pass' } }).state;
    expect(s.phase).toBe('turn');
    expect(s.turn).toBe(1);
    expect(s.hasDrawn).toBe(false);
  });

  it('draw + discard cycle conserves tiles', () => {
    let s = startedHand(2);
    const { tile, pengSeat } = pickPengableDiscard(s);
    s = reduce(s, { t: 'discard', seat: 0, tile }).state;
    s = reduce(s, { t: 'declareClaim', seat: pengSeat, claim: { kind: 'pass' } }).state;
    s = reduce(s, { t: 'draw', seat: 1 }).state;
    expect(s.hasDrawn).toBe(true);
    expect(s.hands[1].length).toBe(14);
    assertTileConservation(s);
  });

  it('rejects chi from a seat that is not the next seat after the discarder', () => {
    // chi is only legal for the seat immediately counter-clockwise
    // from the discarder. Seat 0 discards → only seat 1 can chi.
    // Pre-fix the engine accepted the action and `resolveClaims`
    // silently filtered it out (returning kind:'pass'), which gave
    // a buggy / malicious client no feedback. Validating in
    // declareClaim turns the silent no-op into a typed error.
    let s = startedHand();
    const { tile } = pickPengableDiscard(s);
    s = reduce(s, { t: 'discard', seat: 0, tile }).state;
    expect(s.phase).toBe('awaitingClaims');

    // Pull two arbitrary suit tiles from seat 2's hand for the chi
    // `with` slot — the engine should reject the action on seat
    // eligibility before it even looks at the chi tiles, so any
    // pair works.
    const placeholder = s.hands[2].filter((x) => x.kind === 'suit').slice(0, 2);
    if (placeholder.length < 2) throw new Error('test setup: seat 2 has no suit tiles');
    expect(() =>
      reduce(s, {
        t: 'declareClaim',
        seat: 2,
        claim: { kind: 'chi', with: [placeholder[0]!, placeholder[1]!] },
      }),
    ).toThrow(IllegalActionError);
  });

  it('rejects peng from a seat that does not have two matching tiles', () => {
    // peng requires two same-face copies in the seat's hand. Without
    // that, the legalClaimsFor gate excludes peng, so submitting it
    // throws CLAIM. Pre-fix this would have been silently swallowed
    // (resolveClaims ignored peng claims that didn't match anywhere).
    let s = startedHand();
    const { tile, pengSeat } = pickPengableDiscard(s);
    s = reduce(s, { t: 'discard', seat: 0, tile }).state;
    expect(s.phase).toBe('awaitingClaims');

    // Find a non-eligible seat (≠ pengSeat) whose hand has < 2
    // matching copies, so legalClaimsFor excludes peng.
    let mark = -1;
    for (const seat of [1, 2, 3] as const) {
      if (seat === pengSeat) continue;
      const matches = s.hands[seat].filter((x) => sameFace(x, tile)).length;
      if (matches < 2) {
        mark = seat;
        break;
      }
    }
    if (mark < 0) throw new Error('test setup: no non-peng seat available');
    expect(() =>
      reduce(s, { t: 'declareClaim', seat: mark as 1 | 2 | 3, claim: { kind: 'peng' } }),
    ).toThrow(IllegalActionError);
  });

  it('rejects chi claims whose `with` tiles do not form a valid run or are not in hand', () => {
    const suit = (s: 'man' | 'pin' | 'sou', rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9): Tile => ({
      kind: 'suit',
      suit: s,
      rank,
      copy: 0,
    });
    const state: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'awaitingClaims',
      turn: 0,
      lastDiscard: { tile: suit('man', 5), from: 0 },
      pendingClaims: {
        discard: { tile: suit('man', 5), from: 0 },
        deadlineMs: Date.now() + 10_000,
        submitted: { 2: { kind: 'pass' }, 3: { kind: 'pass' } },
      },
      hands: {
        0: [],
        1: [suit('man', 4), suit('man', 6), suit('pin', 1), suit('sou', 9)],
        2: [],
        3: [],
      },
    };
    // Seat 1 CAN legally chi 5m with [4m, 6m], so `legalClaimsFor` includes 'chi',
    // but submitting [1p, 9s] (in-hand non-sequence) or [2m, 3m] (not in hand) must throw.
    expect(() =>
      reduce(state, {
        t: 'declareClaim',
        seat: 1,
        claim: { kind: 'chi', with: [suit('pin', 1), suit('sou', 9)] },
      }),
    ).toThrow(IllegalActionError);
    expect(() =>
      reduce(state, {
        t: 'declareClaim',
        seat: 1,
        claim: { kind: 'chi', with: [suit('man', 2), suit('man', 3)] },
      }),
    ).toThrow(IllegalActionError);
  });

  it('treats reversed chi `with` tile order as idempotent re-submission', () => {
    const suit = (s: 'man' | 'pin' | 'sou', rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9): Tile => ({
      kind: 'suit',
      suit: s,
      rank,
      copy: 0,
    });
    const state: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'awaitingClaims',
      turn: 0,
      lastDiscard: { tile: suit('man', 5), from: 0 },
      pendingClaims: {
        discard: { tile: suit('man', 5), from: 0 },
        deadlineMs: Date.now() + 10_000,
        // Seat 2 still pending so seat 1's chi does not auto-resolve yet.
        submitted: { 3: { kind: 'pass' } },
      },
      hands: {
        0: [],
        1: [suit('man', 4), suit('man', 6)],
        2: [suit('man', 5), suit('man', 5)],
        3: [],
      },
    };
    const { state: afterFirst } = reduce(state, {
      t: 'declareClaim',
      seat: 1,
      claim: { kind: 'chi', with: [suit('man', 4), suit('man', 6)] },
    });
    expect(() =>
      reduce(afterFirst, {
        t: 'declareClaim',
        seat: 1,
        claim: { kind: 'chi', with: [suit('man', 6), suit('man', 4)] },
      }),
    ).not.toThrow();
  });

  it('rejects concealed and promoted gangs before drawing or when deadWall is empty', () => {
    const m5 = (copy: 0 | 1 | 2 | 3): Tile => ({ kind: 'suit', suit: 'man', rank: 5, copy });
    const baseConcealed: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      turn: 0,
      hasDrawn: false,
      hands: { 0: [m5(0), m5(1), m5(2), m5(3)], 1: [], 2: [], 3: [] },
      deadWall: [{ kind: 'honor', honor: 'E', copy: 0 }],
    };
    expect(() =>
      reduce(baseConcealed, { t: 'declareGangConcealed', seat: 0, tile: m5(0) }),
    ).toThrow(IllegalActionError);
    expect(() =>
      reduce(
        { ...baseConcealed, hasDrawn: true, deadWall: [] },
        { t: 'declareGangConcealed', seat: 0, tile: m5(0) },
      ),
    ).toThrow(IllegalActionError);

    const basePromoted: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      turn: 0,
      hasDrawn: false,
      hands: { 0: [m5(3)], 1: [], 2: [], 3: [] },
      melds: { 0: [{ kind: 'peng', tiles: [m5(0), m5(1), m5(2)], from: 1 }], 1: [], 2: [], 3: [] },
      deadWall: [{ kind: 'honor', honor: 'E', copy: 0 }],
    };
    expect(() => reduce(basePromoted, { t: 'declareGangPromoted', seat: 0, tile: m5(3) })).toThrow(
      IllegalActionError,
    );
    expect(() =>
      reduce(
        { ...basePromoted, hasDrawn: true, deadWall: [] },
        { t: 'declareGangPromoted', seat: 0, tile: m5(3) },
      ),
    ).toThrow(IllegalActionError);
  });

  it('guards declareWin(selfDraw=false) to awaitingClaims + non-discarder and clears lastDiscard on pass/win', () => {
    const suit = (
      s: 'man' | 'pin' | 'sou',
      rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
      copy: 0 | 1 = 0,
    ): Tile => ({ kind: 'suit', suit: s, rank, copy });
    const tenpai13: Tile[] = [
      suit('man', 1),
      suit('man', 2),
      suit('man', 3),
      suit('man', 4),
      suit('man', 5),
      suit('man', 6),
      suit('pin', 1),
      suit('pin', 2),
      suit('pin', 3),
      suit('sou', 7),
      suit('sou', 8),
      suit('sou', 9),
      suit('sou', 5, 0),
    ];
    const discard5s = suit('sou', 5, 1);

    // Non-awaitingClaims phase must throw even if lastDiscard is populated.
    const turnWithStaleDiscard: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      turn: 1,
      lastDiscard: { tile: discard5s, from: 0 },
      hands: { 0: [], 1: tenpai13, 2: [], 3: [] },
    };
    expect(() =>
      reduce(turnWithStaleDiscard, { t: 'declareWin', seat: 1, selfDraw: false }),
    ).toThrow(IllegalActionError);

    // Discarder cannot ron their own discard.
    const awaitingSelf: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'awaitingClaims',
      turn: 0,
      lastDiscard: { tile: discard5s, from: 0 },
      pendingClaims: { discard: { tile: discard5s, from: 0 }, deadlineMs: 0, submitted: {} },
      hands: { 0: tenpai13, 1: [], 2: [], 3: [] },
    };
    expect(() => reduce(awaitingSelf, { t: 'declareWin', seat: 0, selfDraw: false })).toThrow(
      IllegalActionError,
    );

    // All-pass clears lastDiscard.
    let s = startedHand();
    const { tile, pengSeat } = pickPengableDiscard(s);
    s = reduce(s, { t: 'discard', seat: 0, tile }).state;
    s = reduce(s, { t: 'declareClaim', seat: pengSeat, claim: { kind: 'pass' } }).state;
    expect(s.phase).toBe('turn');
    expect(s.lastDiscard).toBeUndefined();
  });
});
