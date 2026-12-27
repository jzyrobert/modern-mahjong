import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  type GameState,
  IllegalActionError,
  type Tile,
  assertTileConservation,
  buildWall,
  emptyState,
  legalClaimsFor,
  reduce,
  sameFace,
  soloRulesFrom,
} from '../src/index.js';

const s = (
  suit: 'man' | 'pin' | 'sou',
  rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
  copy: 0 | 1 | 2 | 3 = 0,
): Tile => ({ kind: 'suit', suit, rank, copy });

const h = (honor: 'E' | 'S' | 'W' | 'N' | 'Z' | 'F' | 'B', copy: 0 | 1 | 2 | 3 = 0): Tile => ({
  kind: 'honor',
  honor,
  copy,
});

function buildTwoRobberPromotedKongState(opts?: { emptyWall?: boolean }): GameState {
  const pool = [...buildWall()];
  const take = (target: Tile): Tile => {
    const idx = pool.findIndex((t) => sameFace(t, target));
    if (idx < 0) throw new Error(`pool exhausted for ${JSON.stringify(target)}`);
    return pool.splice(idx, 1)[0]!;
  };

  // Seat 0 holds peng(5p) + 4th 5p in hand ready to promote.
  const peng5p = [take(s('pin', 5)), take(s('pin', 5)), take(s('pin', 5))];
  const seat0 = [
    take(s('pin', 5)),
    take(s('man', 1)),
    take(s('man', 2)),
    take(s('man', 3)),
    take(s('man', 4)),
    take(s('man', 5)),
    take(s('man', 6)),
    take(s('sou', 7)),
    take(s('sou', 8)),
    take(s('sou', 9)),
    take(h('E')),
  ];

  // Seat 1 (CCW dist 1 from seat 0) waits on 5p (4p-6p kanchan + 門前清 + 搶槓 = 2 faan).
  const seat1 = [
    take(s('pin', 4)),
    take(s('pin', 6)),
    take(s('man', 1)),
    take(s('man', 1)),
    take(s('man', 1)),
    take(h('S')),
    take(h('S')),
    take(s('sou', 1)),
    take(s('sou', 2)),
    take(s('sou', 3)),
    take(s('pin', 7)),
    take(s('pin', 8)),
    take(s('pin', 9)),
  ];

  // Seat 2 (CCW dist 2 from seat 0) ALSO waits on 5p (4p-6p kanchan + 門前清 + 搶槓 = 2 faan).
  const seat2 = [
    take(s('pin', 4)),
    take(s('pin', 6)),
    take(s('man', 9)),
    take(s('man', 9)),
    take(s('man', 9)),
    take(h('W')),
    take(h('W')),
    take(s('sou', 4)),
    take(s('sou', 5)),
    take(s('sou', 6)),
    take(s('pin', 1)),
    take(s('pin', 2)),
    take(s('pin', 3)),
  ];

  // Seat 3 is NOT tenpai (cannot rob).
  const seat3 = pool.splice(0, 13);
  const deadWall = pool.splice(pool.length - 14, 14);
  const discards0 = opts?.emptyWall ? pool.splice(0, pool.length) : [pool.pop()!];

  const state: GameState = {
    ...emptyState(soloRulesFrom({ ...DEFAULT_RULES, faanMin: 1 })),
    phase: 'turn',
    turn: 0,
    hasDrawn: true,
    drewThisTurn: true,
    hands: { 0: seat0, 1: seat1, 2: seat2, 3: seat3 },
    melds: { 0: [{ kind: 'peng', tiles: peng5p, from: 3 }], 1: [], 2: [], 3: [] },
    discards: { 0: discards0, 1: [], 2: [], 3: [] },
    wall: pool,
    deadWall,
  };
  assertTileConservation(state);
  return state;
}

describe('robbing-kong (搶槓) multi-seat priority & cancellation audit', () => {
  it('enforces CCW head-bump (截糊) when seats 2 and 1 both declare hu regardless of submission order', () => {
    const start = buildTwoRobberPromotedKongState();
    const { state: robWindow } = reduce(
      start,
      { t: 'declareGangPromoted', seat: 0, tile: s('pin', 5) },
      1_700_000_000_000,
    );
    expect(robWindow.phase).toBe('awaitingClaims');
    expect(robWindow.pendingPromotedGang?.seat).toBe(0);
    // Non-robber seat 3 is pre-passed; robbers 1 and 2 remain pending.
    expect(robWindow.pendingClaims?.submitted[3]).toEqual({ kind: 'pass' });
    expect(robWindow.pendingClaims?.submitted[1]).toBeUndefined();
    expect(robWindow.pendingClaims?.submitted[2]).toBeUndefined();

    // Non-hu claims during a rob window must be rejected.
    expect(() =>
      reduce(robWindow, { t: 'declareClaim', seat: 1, claim: { kind: 'peng' } }),
    ).toThrow(IllegalActionError);
    // Non-robber seat 3 cannot override its pre-filled pass with hu.
    expect(() => reduce(robWindow, { t: 'declareClaim', seat: 3, claim: { kind: 'hu' } })).toThrow(
      IllegalActionError,
    );

    // Seat 2 (CCW distance 2) submits hu FIRST -> must wait for closer seat 1!
    const { state: afterSeat2 } = reduce(
      robWindow,
      { t: 'declareClaim', seat: 2, claim: { kind: 'hu' } },
      1_700_000_000_100,
    );
    expect(afterSeat2.phase).toBe('awaitingClaims');

    // Seat 1 (CCW distance 1) submits hu SECOND -> head-bump awards win to seat 1!
    const { state: resolved } = reduce(
      afterSeat2,
      { t: 'declareClaim', seat: 1, claim: { kind: 'hu' } },
      1_700_000_000_200,
    );
    expect(resolved.phase).toBe('resolved');
    expect(resolved.lastResult?.kind).toBe('win');
    if (resolved.lastResult?.kind === 'win') {
      expect(resolved.lastResult.winner).toBe(1);
      expect(resolved.lastResult.from).toBe(0);
      expect(resolved.lastResult.breakdown.some((b) => b.name === '搶槓')).toBe(true);
    }
    // Promoted kong was cancelled: seat 0's meld MUST stay a 3-tile peng and deadWall is untouched.
    expect(resolved.melds[0]).toHaveLength(1);
    expect(resolved.melds[0][0]?.kind).toBe('peng');
    expect(resolved.melds[0][0]?.tiles).toHaveLength(3);
    expect(resolved.hands[0].some((t) => sameFace(t, s('pin', 5)))).toBe(false);
    expect(resolved.deadWall).toHaveLength(14);
    assertTileConservation(resolved);
  });

  it('awards rob to seat 2 if closer seat 1 passes, and finalizes kong cleanly if both pass', () => {
    const start = buildTwoRobberPromotedKongState();
    const { state: robWindow } = reduce(
      start,
      { t: 'declareGangPromoted', seat: 0, tile: s('pin', 5) },
      1_700_000_000_000,
    );

    // Branch A: seat 1 passes, seat 2 robs -> seat 2 wins with 搶槓.
    const afterPass1 = reduce(
      robWindow,
      { t: 'declareClaim', seat: 1, claim: { kind: 'pass' } },
      1_700_000_000_100,
    ).state;
    const seat2Won = reduce(
      afterPass1,
      { t: 'declareClaim', seat: 2, claim: { kind: 'hu' } },
      1_700_000_000_200,
    ).state;
    expect(seat2Won.phase).toBe('resolved');
    if (seat2Won.lastResult?.kind === 'win') {
      expect(seat2Won.lastResult.winner).toBe(2);
      expect(seat2Won.lastResult.from).toBe(0);
      expect(seat2Won.lastResult.breakdown.some((b) => b.name === '搶槓')).toBe(true);
    }
    expect(seat2Won.melds[0][0]?.kind).toBe('peng');
    assertTileConservation(seat2Won);

    // Branch B: both seat 1 and seat 2 pass -> kong finalizes cleanly with deadWall replacement!
    const finalized = reduce(
      afterPass1,
      { t: 'declareClaim', seat: 2, claim: { kind: 'pass' } },
      1_700_000_000_200,
    ).state;
    expect(finalized.phase).toBe('turn');
    expect(finalized.turn).toBe(0);
    expect(finalized.pendingPromotedGang).toBeUndefined();
    expect(finalized.melds[0][0]?.kind).toBe('gang-promoted');
    expect(finalized.melds[0][0]?.tiles).toHaveLength(4);
    expect(finalized.deadWall).toHaveLength(13);
    expect(finalized.gangReplacementCount).toBe(1);
    assertTileConservation(finalized);
  });

  it('refuses a direct declareWin in the rob window, so a robber cannot jump ahead of a closer seat', () => {
    const { state: robWindow } = reduce(
      buildTwoRobberPromotedKongState(),
      { t: 'declareGangPromoted', seat: 0, tile: s('pin', 5) },
      1_700_000_000_000,
    );
    for (const seat of [1, 2] as const) {
      expect(() => reduce(robWindow, { t: 'declareWin', seat, selfDraw: false })).toThrow(
        IllegalActionError,
      );
    }
  });

  it('gives the robber the tile from the hand of the kong seat, whichever copy the action names', () => {
    const start = buildTwoRobberPromotedKongState();
    const held = start.hands[0].find((t) => sameFace(t, s('pin', 5)));
    const melded = start.melds[0][0]!.tiles[0]!;
    expect(melded).not.toEqual(held);

    const robbed = (
      [
        { t: 'declareGangPromoted', seat: 0, tile: melded },
        { t: 'declareClaim', seat: 2, claim: { kind: 'pass' } },
        { t: 'declareClaim', seat: 1, claim: { kind: 'hu' } },
      ] as const
    ).reduce((state, action) => reduce(state, action, 1_700_000_000_000).state, start);
    expect(robbed.lastResult).toMatchObject({ kind: 'win', winner: 1, tile: held });
    assertTileConservation(robbed);
  });

  it('robbing a kong when wall is empty awards 搶槓 without 海底撈月', () => {
    const start = buildTwoRobberPromotedKongState({ emptyWall: true });
    expect(start.wall).toHaveLength(0);
    const robWindow = reduce(
      start,
      { t: 'declareGangPromoted', seat: 0, tile: s('pin', 5) },
      1_700_000_000_000,
    ).state;
    const afterS2 = reduce(robWindow, {
      t: 'declareClaim',
      seat: 2,
      claim: { kind: 'pass' },
    }).state;
    const robbed = reduce(afterS2, { t: 'declareClaim', seat: 1, claim: { kind: 'hu' } }).state;
    expect(robbed.phase).toBe('resolved');
    if (robbed.lastResult?.kind === 'win') {
      expect(robbed.lastResult.breakdown.some((b) => b.name === '搶槓')).toBe(true);
      expect(robbed.lastResult.breakdown.some((b) => b.name === '海底撈月')).toBe(false);
    }
    assertTileConservation(robbed);
  });
});

describe('zero-ms claim windows & empty-wall last-discard edge cases', () => {
  it('handles zero-ms claim windows (claimWindowMs = soft = hard = 0) with finite deadlines', () => {
    const { state: rulesSet } = reduce(emptyState(DEFAULT_RULES), {
      t: 'setRules',
      rules: { claimWindowMs: 0, claimSoftWindowMs: 0, claimHardWindowMs: 0 },
    });
    expect(rulesSet.rules.claimWindowMs).toBe(0);
    expect(rulesSet.rules.claimSoftWindowMs).toBe(0);
    expect(rulesSet.rules.claimHardWindowMs).toBe(0);

    // Stage a discard where seat 1 can peng so awaitingClaims stays open until resolveClaims.
    const pool = [...buildWall()];
    const take = (t: Tile) =>
      pool.splice(
        pool.findIndex((x) => sameFace(x, t)),
        1,
      )[0]!;
    const target = take(h('Z'));
    const seat0 = [target, ...pool.splice(0, 13)];
    const seat1 = [take(h('Z')), take(h('Z')), ...pool.splice(0, 11)];
    const seat2 = pool.splice(0, 13);
    const seat3 = pool.splice(0, 13);
    const deadWall = pool.splice(pool.length - 14, 14);
    const state: GameState = {
      ...rulesSet,
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: seat0, 1: seat1, 2: seat2, 3: seat3 },
      wall: pool,
      deadWall,
    };
    const now = 1_700_000_000_000;
    const { state: awaiting } = reduce(state, { t: 'discard', seat: 0, tile: target }, now);
    expect(awaiting.phase).toBe('awaitingClaims');
    expect(awaiting.pendingClaims?.deadlineMs).toBe(now);
    expect(awaiting.pendingClaims?.softExpiryMs).toBe(now);
    expect(awaiting.pendingClaims?.hardDeadlineMs).toBe(now);

    const { state: afterResolve } = reduce(awaiting, { t: 'resolveClaims', nowMs: now });
    expect(afterResolve.phase).toBe('turn');
    expect(afterResolve.turn).toBe(1);
    assertTileConservation(afterResolve);
  });

  it('handles empty-wall last-discard peng -> draw-game and blocks exposed gang when deadWall is empty', () => {
    const pool = [...buildWall()];
    const take = (t: Tile) =>
      pool.splice(
        pool.findIndex((x) => sameFace(x, t)),
        1,
      )[0]!;
    const z0 = take(h('Z'));
    const seat0 = [z0, ...pool.splice(0, 13)];
    const seat1 = [take(h('Z')), take(h('Z')), take(h('Z')), ...pool.splice(0, 10)];
    const seat2 = pool.splice(0, 13);
    const seat3 = pool.splice(0, 13);
    // Put remaining tiles into discards so wall is empty AND deadWall is empty.
    const state: GameState = {
      ...emptyState(soloRulesFrom(DEFAULT_RULES)),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: seat0, 1: seat1, 2: seat2, 3: seat3 },
      discards: { 0: pool, 1: [], 2: [], 3: [] },
      wall: [],
      deadWall: [],
    };
    assertTileConservation(state);

    const awaiting = reduce(state, { t: 'discard', seat: 0, tile: z0 }, 1_700_000_000_000).state;
    expect(awaiting.phase).toBe('awaitingClaims');
    // Dead wall is empty -> gang is illegal even with 3 copies in hand, while peng remains legal!
    const legal = legalClaimsFor(awaiting, 1);
    expect(legal).toContain('peng');
    expect(legal).not.toContain('gang');
    expect(() => reduce(awaiting, { t: 'declareClaim', seat: 1, claim: { kind: 'gang' } })).toThrow(
      IllegalActionError,
    );

    // Claiming peng works, seat 1 discards, then seat 2's draw ends cleanly as wall-empty draw.
    let s1 = reduce(awaiting, { t: 'declareClaim', seat: 1, claim: { kind: 'peng' } }).state;
    if (s1.phase === 'awaitingClaims') {
      s1 = reduce(s1, { t: 'resolveClaims', nowMs: 1_700_000_999_000 }).state;
    }
    expect(s1.phase).toBe('turn');
    expect(s1.turn).toBe(1);
    const afterDiscard = reduce(
      s1,
      { t: 'discard', seat: 1, tile: s1.hands[1][0]! },
      1_700_000_001_000,
    ).state;
    const readyForDraw =
      afterDiscard.phase === 'awaitingClaims'
        ? reduce(afterDiscard, { t: 'resolveClaims', nowMs: 1_700_000_999_000 }).state
        : afterDiscard;
    const drawnGame = reduce(readyForDraw, { t: 'draw', seat: readyForDraw.turn }).state;
    expect(drawnGame.phase).toBe('resolved');
    expect(drawnGame.lastResult).toEqual({ kind: 'draw', reason: 'wall-empty' });
    assertTileConservation(drawnGame);
  });
});
