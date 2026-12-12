import {
  DEFAULT_RULES,
  type GameState,
  IllegalActionError,
  SEATS,
  type Seat,
  assertTileConservation,
  emptyState,
  reduce,
} from '@mahjong/game-logic';
import { describe, expect, it, vi } from 'vitest';
import { heuristicBot, passiveBot, simpleBot } from '../src/index.js';

function startedHand(seed: number): GameState {
  const init = emptyState(DEFAULT_RULES);
  return reduce(init, { t: 'startHand', seed, dealer: 0 }).state;
}

describe('bots — basic legality', () => {
  it('simple bot picks a tile from its own hand', () => {
    const s = startedHand(1);
    const tile = simpleBot.pickDiscard({ state: s, seat: 0 });
    expect(s.hands[0].some((t) => t === tile)).toBe(true);
  });

  it('heuristic bot picks a tile that exists in hand', () => {
    const s = startedHand(2);
    const tile = heuristicBot.pickDiscard({ state: s, seat: 0 });
    expect(s.hands[0].some((t) => t === tile)).toBe(true);
  });

  it('passive bot returns the last tile in hand', () => {
    const s = startedHand(3);
    const tile = passiveBot.pickDiscard({ state: s, seat: 0 });
    expect(tile).toBe(s.hands[0][s.hands[0].length - 1]);
  });
});

describe('passive bot — claim coin-flip', () => {
  /**
   * Drive the engine far enough that seat 0 has just discarded a tile
   * that seat 1 holds two copies of (so seat 1's `legalClaimsFor`
   * includes `peng`). We search seeds 1..200 for one where seat 1's
   * starting hand has a pair of any face; the helper returns a state
   * parked at `phase: 'awaitingClaims'` with `lastDiscard` set.
   */
  function stateWithPengableDiscardForSeat1(): GameState {
    for (let seed = 1; seed < 200; seed++) {
      let state = startedHand(seed);
      // Find a face in seat 1's hand with at least 2 copies.
      const hand1 = state.hands[1];
      const counts = new Map<string, number>();
      for (const t of hand1) {
        const key = t.kind === 'suit' ? `${t.suit}-${t.rank}` : `h-${t.honor}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      const targetEntry = [...counts.entries()].find(([, n]) => n >= 2);
      if (!targetEntry) continue;
      const [targetKey] = targetEntry;
      // Find a copy of this face on the wall so we can construct a
      // synthetic state where seat 0 discards it (avoids having to
      // wait for natural drawing).
      const wallCopy = state.wall.find((t) => {
        const k = t.kind === 'suit' ? `${t.suit}-${t.rank}` : `h-${t.honor}`;
        return k === targetKey;
      });
      if (!wallCopy) continue;
      // Run a full turn for seat 0: draw + discard the matching tile.
      // The engine doesn't let seat 0 discard a tile it doesn't hold,
      // so the discard target must come from seat 0's hand or the
      // tile they just drew. Use seat 0's heuristic pick to ensure
      // legality, but override only when a draw lands the target
      // face. Cheap fallback: just iterate until seat 0 holds the
      // target.
      let safety = 0;
      while (state.phase === 'turn' && safety < 50) {
        safety++;
        if (!state.hasDrawn) {
          ({ state } = reduce(state, { t: 'draw', seat: state.turn }));
        }
        const seat = state.turn;
        const tileToDiscard = state.hands[seat].find((t) => {
          const k = t.kind === 'suit' ? `${t.suit}-${t.rank}` : `h-${t.honor}`;
          return seat === 0 && k === targetKey;
        });
        if (tileToDiscard) {
          ({ state } = reduce(state, { t: 'discard', seat, tile: tileToDiscard }));
          break;
        }
        // Discard last tile (passive behaviour) and let the loop
        // come back to seat 0 next iteration.
        const fallback = state.hands[seat][state.hands[seat].length - 1]!;
        ({ state } = reduce(state, { t: 'discard', seat, tile: fallback }));
        // If the engine parked in awaitingClaims, just pass everyone
        // through and continue.
        let claimSafety = 0;
        while (state.phase === 'awaitingClaims' && claimSafety < 8) {
          claimSafety++;
          for (const claimSeat of SEATS) {
            if (state.phase !== 'awaitingClaims' || !state.pendingClaims) break;
            if (claimSeat === state.lastDiscard?.from) continue;
            if (state.pendingClaims.submitted[claimSeat] !== undefined) continue;
            ({ state } = reduce(state, {
              t: 'declareClaim',
              seat: claimSeat,
              claim: { kind: 'pass' },
            }));
          }
        }
      }
      if (state.phase === 'awaitingClaims' && state.lastDiscard?.from === 0) {
        const k =
          state.lastDiscard.tile.kind === 'suit'
            ? `${state.lastDiscard.tile.suit}-${state.lastDiscard.tile.rank}`
            : `h-${state.lastDiscard.tile.honor}`;
        if (k === targetKey) return state;
      }
    }
    throw new Error('failed to find seed with pengable seat-1 discard');
  }

  it('returns pass when Math.random < 0.5 (pin to 0.1)', () => {
    const state = stateWithPengableDiscardForSeat1();
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.1);
    try {
      const claim = passiveBot.pickClaim({ state, seat: 1 });
      expect(claim).toEqual({ kind: 'pass' });
    } finally {
      spy.mockRestore();
    }
  });

  it('returns peng when Math.random >= 0.5 and a peng is legal (pin to 0.9)', () => {
    const state = stateWithPengableDiscardForSeat1();
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.9);
    try {
      const claim = passiveBot.pickClaim({ state, seat: 1 });
      // Seat 1 holds two copies of the discarded face, so peng is the
      // only meaningful claim on the priority chain (no win shape,
      // no fourth copy for gang).
      expect(claim.kind).toBe('peng');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('bots — self-play smoke test', () => {
  /**
   * Run a full hand with all four seats playing the heuristic bot. Expect:
   *   - no thrown exceptions
   *   - tile conservation maintained throughout
   *   - hand resolves either as a draw or a win within the wall
   */
  it('heuristic vs heuristic completes a hand', () => {
    let state = startedHand(123);
    let safety = 0;
    while (state.phase !== 'resolved' && safety < 300) {
      safety++;
      assertTileConservation(state);

      if (state.phase === 'turn') {
        const seat = state.turn;
        if (!state.hasDrawn) {
          if (state.wall.length === 0) {
            // Wall empty — reducer will mark a draw.
            ({ state } = reduce(state, { t: 'draw', seat }));
            continue;
          }
          ({ state } = reduce(state, { t: 'draw', seat }));
        }
        // Try to win first.
        try {
          ({ state } = reduce(state, { t: 'declareWin', seat, selfDraw: true }));
          continue;
        } catch (e) {
          if (!(e instanceof IllegalActionError)) throw e;
        }
        const tile = heuristicBot.pickDiscard({ state, seat });
        ({ state } = reduce(state, { t: 'discard', seat, tile }));
      } else if (state.phase === 'awaitingClaims') {
        for (const seat of SEATS) {
          // The engine now auto-resolves the moment every seat is
          // submitted (no soft-floor gate), so a single declareClaim
          // can flip state to `turn`. Skip seats that are already
          // submitted (pre-passed in the discard reducer) and bail
          // the loop the instant the window closes.
          if (state.phase !== 'awaitingClaims' || !state.pendingClaims) break;
          if (seat === state.lastDiscard?.from) continue;
          if (state.pendingClaims.submitted[seat] !== undefined) continue;
          const claim = heuristicBot.pickClaim({ state, seat });
          ({ state } = reduce(state, { t: 'declareClaim', seat, claim }));
        }
        if (state.phase === 'awaitingClaims') {
          ({ state } = reduce(state, { t: 'resolveClaims', nowMs: Date.now() }));
        }
      }
    }
    expect(state.phase).toBe('resolved');
    expect(safety).toBeLessThan(300);
    assertTileConservation(state);
  });
});

describe('bots — independent special shapes & faanMin', () => {
  const sTile = (
    suit: 'man' | 'pin' | 'sou',
    rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
    copy: 0 | 1 = 0,
  ) => ({ kind: 'suit', suit, rank, copy }) as const;
  const hTile = (honor: 'E' | 'S' | 'W' | 'N' | 'Z' | 'F' | 'B', copy: 0 | 1 = 0) =>
    ({ kind: 'honor', honor, copy }) as const;

  it('simpleBot and heuristicBot pass on hu below faanMin and claim hu at threshold', () => {
    // 234m 567m 234p 567s 8s + discarded 8s -> 平和 (1) + 門前清 (1) = 2 faan
    const hand13 = [
      sTile('man', 2),
      sTile('man', 3),
      sTile('man', 4),
      sTile('man', 5),
      sTile('man', 6),
      sTile('man', 7),
      sTile('pin', 2),
      sTile('pin', 3),
      sTile('pin', 4),
      sTile('sou', 5),
      sTile('sou', 6),
      sTile('sou', 7),
      sTile('sou', 8, 0),
    ];
    const discard = sTile('sou', 8, 1);
    const makeState = (faanMin: 0 | 1 | 3 | 5): GameState => ({
      ...emptyState({ ...DEFAULT_RULES, faanMin }),
      phase: 'awaitingClaims',
      lastDiscard: { tile: discard, from: 0 },
      hands: { 0: [], 1: hand13, 2: [], 3: [] },
      wall: [sTile('pin', 9)],
      discards: { 0: [discard, sTile('man', 1)], 1: [], 2: [], 3: [] },
    });

    expect(simpleBot.pickClaim({ state: makeState(3), seat: 1 })).toEqual({ kind: 'pass' });
    expect(heuristicBot.pickClaim({ state: makeState(3), seat: 1 })).toEqual({ kind: 'pass' });
    expect(simpleBot.pickClaim({ state: makeState(1), seat: 1 })).toEqual({ kind: 'hu' });
    expect(heuristicBot.pickClaim({ state: makeState(1), seat: 1 })).toEqual({ kind: 'hu' });
  });

  it('bots respect allowSevenPairs and allowThirteenOrphans independently on hu claims', () => {
    const spHand13 = [
      sTile('man', 1, 0),
      sTile('man', 1, 1),
      sTile('man', 4, 0),
      sTile('man', 4, 1),
      sTile('pin', 7, 0),
      sTile('pin', 7, 1),
      sTile('pin', 9, 0),
      sTile('pin', 9, 1),
      sTile('sou', 2, 0),
      sTile('sou', 2, 1),
      sTile('sou', 5, 0),
      sTile('sou', 5, 1),
      hTile('E', 0),
    ];
    const spState = (allowSevenPairs: boolean, allowThirteenOrphans: boolean): GameState => ({
      ...emptyState({ ...DEFAULT_RULES, allowSevenPairs, allowThirteenOrphans }),
      phase: 'awaitingClaims',
      lastDiscard: { tile: hTile('E', 1), from: 0 },
      hands: { 0: [], 1: spHand13, 2: [], 3: [] },
    });

    expect(heuristicBot.pickClaim({ state: spState(true, false), seat: 1 })).toEqual({
      kind: 'hu',
    });
    expect(heuristicBot.pickClaim({ state: spState(false, true), seat: 1 })).toEqual({
      kind: 'pass',
    });

    const toHand13 = [
      sTile('man', 1),
      sTile('man', 9),
      sTile('pin', 1),
      sTile('pin', 9),
      sTile('sou', 1),
      sTile('sou', 9),
      hTile('E', 0),
      hTile('E', 1),
      hTile('S'),
      hTile('W'),
      hTile('N'),
      hTile('Z'),
      hTile('F'),
    ];
    const toState = (allowSevenPairs: boolean, allowThirteenOrphans: boolean): GameState => ({
      ...emptyState({ ...DEFAULT_RULES, allowSevenPairs, allowThirteenOrphans }),
      phase: 'awaitingClaims',
      lastDiscard: { tile: hTile('B'), from: 0 },
      hands: { 0: [], 1: toHand13, 2: [], 3: [] },
    });

    expect(simpleBot.pickClaim({ state: toState(false, true), seat: 1 })).toEqual({ kind: 'hu' });
    expect(simpleBot.pickClaim({ state: toState(true, false), seat: 1 })).toEqual({
      kind: 'pass',
    });
  });

  it('heuristicBot.pickDiscard preserves seven-pairs tenpai only when allowSevenPairs is true', () => {
    // 6 pairs (including 5s5s) + extra 5s (3rd copy) + singleton E (14 tiles).
    // In seven pairs, you cannot use a 3rd copy of 5s as a pair, so discarding 5s
    // reaches 0-shanten (tenpai on E), while discarding E leaves 1-shanten.
    const sp14 = [
      sTile('man', 1, 0),
      sTile('man', 1, 1),
      sTile('man', 4, 0),
      sTile('man', 4, 1),
      sTile('pin', 7, 0),
      sTile('pin', 7, 1),
      sTile('pin', 9, 0),
      sTile('pin', 9, 1),
      sTile('sou', 2, 0),
      sTile('sou', 2, 1),
      sTile('sou', 5, 0),
      sTile('sou', 5, 1),
      { kind: 'suit', suit: 'sou', rank: 5, copy: 2 } as const,
      hTile('E', 0),
    ];
    const spOnState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, allowSevenPairs: true, allowThirteenOrphans: false }),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      hands: { 0: sp14, 1: [], 2: [], 3: [] },
    };
    const pick = heuristicBot.pickDiscard({ state: spOnState, seat: 0 });
    expect(pick.kind === 'suit' && pick.suit === 'sou' && pick.rank === 5).toBe(true);
  });
});
