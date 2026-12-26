import {
  type Action,
  DEFAULT_RULES,
  type GameState,
  IllegalActionError,
  SEATS,
  type Seat,
  assertTileConservation,
  emptyState,
  reduce,
  soloRulesFrom,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import {
  type AnyBotKind,
  type Bot,
  type PlayerView,
  allBots,
  easyBot,
  heuristicBot,
  passiveBot,
  runBotTurns,
  simpleBot,
  standInBot,
} from '../src/index.js';
import { claimState, playHand, tiles, turnState } from './table.js';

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

describe('hidden tiles', () => {
  /** The same table to `seat`, with every tile it cannot see dealt out differently. */
  function redealt({ state, seat }: PlayerView): PlayerView {
    const others = SEATS.filter((s) => s !== seat);
    const hidden = [...others.flatMap((s) => state.hands[s]), ...state.wall, ...state.deadWall];
    hidden.reverse();
    const hands = { ...state.hands };
    for (const s of others) hands[s] = hidden.splice(0, hands[s].length);
    const wall = hidden.splice(0, state.wall.length);
    return { state: { ...state, hands, wall, deadWall: hidden }, seat };
  }

  it('make no difference to what any level does', () => {
    let asked = 0;
    const blind = (bot: Bot<AnyBotKind>): Bot<AnyBotKind> => {
      const same = <T>(ask: (view: PlayerView) => T, view: PlayerView): T => {
        const answer = ask(view);
        expect(ask(redealt(view))).toEqual(answer);
        asked++;
        return answer;
      };
      return {
        kind: bot.kind,
        pickTurnAction: (view) => same((v) => bot.pickTurnAction?.(v) ?? null, view),
        pickDiscard: (view) => same(bot.pickDiscard, view),
        pickClaim: (view) => same(bot.pickClaim, view),
      };
    };
    const { strong, heuristic, simple, passive } = allBots;
    const seats = { 0: blind(strong), 1: blind(heuristic), 2: blind(simple), 3: blind(passive) };
    for (const faanMin of [0, 3, 5] as const) {
      playHand(soloRulesFrom({ ...DEFAULT_RULES, faanMin }), seats, 70_000 + faanMin, 0);
    }
    expect(asked).toBeGreaterThan(200);
  });
});

describe('Easy level', () => {
  it('is what players seat, while the disconnect stand-in still throws the tile it drew', () => {
    expect(allBots.passive).toBe(easyBot);
    for (let seed = 1; seed <= 30; seed++) {
      const state = startedHand(seed);
      expect(standInBot.pickDiscard({ state, seat: 0 })).toBe(state.hands[0].at(-1));
    }
  });

  it('throws the most isolated tile on most turns and the drawn one on the others', () => {
    let drawn = 0;
    let isolated = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const state = startedHand(seed);
      const view = { state, seat: 0 as const };
      const alone = simpleBot.pickDiscard(view);
      const last = passiveBot.pickDiscard(view);
      if (alone === last) continue;
      const pick = easyBot.pickDiscard(view);
      expect(easyBot.pickDiscard(view)).toBe(pick);
      if (pick === last) drawn++;
      else if (pick === alone) isolated++;
      else throw new Error('neither the drawn nor the isolated tile');
    }
    expect(drawn).toBeGreaterThan(50);
    expect(isolated).toBeGreaterThan(drawn);
  });

  it('never lets a win go by', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const state = claimState({}, '123m456p789s55s67m', '8m', 1, { seed });
      expect(easyBot.pickClaim({ state, seat: 0 })).toEqual({ kind: 'hu' });
    }
  });
});

describe('Smart level at a table with a minimum', () => {
  it('waits for a hand it may win with instead of the widest ready hand', () => {
    // Throwing the 4p is ready for more tiles, but for one faan at most; keeping it is 對對和.
    const hand = '222m4p5556667777s';
    const throws = (faanMin: 0 | 3) =>
      heuristicBot.pickDiscard({ state: turnState({ faanMin }, hand), seat: 0 });
    expect(throws(3)).toMatchObject({ suit: 'sou', rank: 7 });
    expect(throws(0)).toMatchObject({ suit: 'pin', rank: 4 });
  });

  it('leaves a pung alone that brings a legal win no closer', () => {
    const state = claimState({ faanMin: 3 }, '247m566p123s5599s', '6p', 3);
    expect(heuristicBot.pickClaim({ state, seat: 0 })).toEqual({ kind: 'pass' });
  });

  it('takes the pung that gives a hand its last faan', () => {
    const melds = [
      { kind: 'peng' as const, tiles: tiles('ZZZ'), from: 1 as const },
      { kind: 'peng' as const, tiles: tiles('FFF'), from: 2 as const },
    ];
    const state = claimState({ faanMin: 3 }, '45m99pBB2s', 'B', 1, {
      melds: { 0: melds, 1: [], 2: [], 3: [] },
    });
    expect(heuristicBot.pickClaim({ state, seat: 0 })).toEqual({ kind: 'peng' });
  });

  it('declines peng and chi claims on an empty wall across both faanMin: 0 and faanMin: 3 while still claiming hu', () => {
    // 1. faanMin: 0 empty-wall peng and chi would force a 0%-win discard into 河底撈魚 risk.
    const emptyPeng0 = claimState({ faanMin: 0 }, '123m456p789sZZ5p', 'Z', 1, { wall: [] });
    expect(heuristicBot.pickClaim({ state: emptyPeng0, seat: 0 })).toEqual({ kind: 'pass' });

    const emptyChi0 = claimState({ faanMin: 0 }, '123m456p78s99p2m5m', '9s', 3, { wall: [] });
    expect(heuristicBot.pickClaim({ state: emptyChi0, seat: 0 })).toEqual({ kind: 'pass' });

    // 2. faanMin: 3 empty-wall peng (nearestClaim path) must also pass.
    const melds = [
      { kind: 'peng' as const, tiles: tiles('ZZZ'), from: 1 as const },
      { kind: 'peng' as const, tiles: tiles('FFF'), from: 2 as const },
    ];
    const emptyPeng3 = claimState({ faanMin: 3 }, '45m99pBB2s', 'B', 1, {
      melds: { 0: melds, 1: [], 2: [], 3: [] },
      wall: [],
    });
    expect(heuristicBot.pickClaim({ state: emptyPeng3, seat: 0 })).toEqual({ kind: 'pass' });

    // 3. Empty-wall hu (河底撈魚) is still claimed immediately!
    const emptyHu = claimState({ faanMin: 0 }, '123m456p789s55s67m', '8m', 1, { wall: [] });
    expect(heuristicBot.pickClaim({ state: emptyHu, seat: 0 })).toEqual({ kind: 'hu' });
  });

  it('does not open a closed tenpai on an equal-shanten single-faan yakuhai peng that degrades wait quality', () => {
    // Closed ryanmen tenpai (45s waiting 3s/6s = 8 live outs) with dragon pair ZZ.
    // Penging Z trades 門前清 (-1) for 中 (+1) = 0 net faan gain while shrinking waits from 8 to 3 (tanki).
    const closedRyanmen0 = claimState({ faanMin: 0 }, '123m456p789s45sZZ', 'Z', 1);
    expect(heuristicBot.pickClaim({ state: closedRyanmen0, seat: 0 })).toEqual({ kind: 'pass' });

    const closedRyanmen1 = claimState({ faanMin: 1 }, '123m456p789s45sZZ', 'Z', 1);
    expect(heuristicBot.pickClaim({ state: closedRyanmen1, seat: 0 })).toEqual({ kind: 'pass' });

    // Double wind E (East dealer in East round = +2 faan vs -1 門前清 = +1 net faan gain) is still claimed.
    const closedDoubleWind = claimState({ faanMin: 1 }, '123m456p789s45sEE', 'E', 1, {
      dealer: 0,
      prevailingWind: 'E',
    });
    expect(heuristicBot.pickClaim({ state: closedDoubleWind, seat: 0 })).toEqual({ kind: 'peng' });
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

  it('is deterministic for identical state/seat and yields both pass and peng across seeds', () => {
    const baseState = stateWithPengableDiscardForSeat1();
    const first = passiveBot.pickClaim({ state: baseState, seat: 1 });
    const second = passiveBot.pickClaim({ state: baseState, seat: 1 });
    expect(second).toEqual(first);

    const outcomes = new Set<string>();
    for (let seed = 0; seed < 40; seed++) {
      const claim = passiveBot.pickClaim({ state: { ...baseState, seed }, seat: 1 });
      outcomes.add(claim.kind);
      if (outcomes.size === 2) break;
    }
    expect(outcomes.has('pass')).toBe(true);
    expect(outcomes.has('peng')).toBe(true);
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

  it('heuristicBot does not chi its own winning tile and break tenpai when hu is blocked by faanMin', () => {
    // 123m 456m 789m 5p5p 3s4s (tenpai on 2s/5s, 2 faan: 平和 + 門前清).
    // At faanMin: 3, hu on 2s is illegal, and chi 2s-3s-4s would force a
    // discard that breaks tenpai (shanten 0 -> 1). Must pass.
    const tenpai13 = [
      sTile('man', 1),
      sTile('man', 2),
      sTile('man', 3),
      sTile('man', 4),
      sTile('man', 5),
      sTile('man', 6),
      sTile('man', 7),
      sTile('man', 8),
      sTile('man', 9),
      sTile('pin', 5, 0),
      sTile('pin', 5, 1),
      sTile('sou', 3),
      sTile('sou', 4),
    ];
    const state: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3 }),
      phase: 'awaitingClaims',
      lastDiscard: { tile: sTile('sou', 2), from: 0 },
      hands: { 0: [], 1: tenpai13, 2: [], 3: [] },
      wall: [sTile('pin', 9)],
      discards: { 0: [sTile('pin', 1), sTile('sou', 2)], 1: [], 2: [], 3: [] },
    };
    expect(heuristicBot.pickClaim({ state, seat: 1 })).toEqual({ kind: 'pass' });
  });

  it('heuristicBot avoids blind peng when it worsens shanten or violates faanMin strategy', () => {
    // Seven-pairs tenpai (shanten 0) holding 5m5m pair among 6 pairs + E singleton.
    // Penging 5m destroys seven pairs and drops standard shanten to >= 2 -> must pass.
    const spTenpai13 = [
      sTile('man', 1, 0),
      sTile('man', 1, 1),
      sTile('man', 5, 0),
      sTile('man', 5, 1),
      sTile('pin', 3, 0),
      sTile('pin', 3, 1),
      sTile('pin', 7, 0),
      sTile('pin', 7, 1),
      sTile('sou', 2, 0),
      sTile('sou', 2, 1),
      sTile('sou', 8, 0),
      sTile('sou', 8, 1),
      hTile('E', 0),
    ];
    const state: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 0, allowSevenPairs: true }),
      phase: 'awaitingClaims',
      lastDiscard: { tile: sTile('man', 5), from: 0 },
      hands: { 0: [], 1: spTenpai13, 2: [], 3: [] },
      wall: [sTile('pin', 9)],
    };
    expect(heuristicBot.pickClaim({ state, seat: 1 })).toEqual({ kind: 'pass' });

    // At faanMin: 3, a mixed-suit sequence hand holding a non-yakuhai 5p5p pair
    // should not blindly peng 5p (forfeiting 門前清 with no 3-faan open path).
    const mixedHand13 = [
      sTile('man', 1),
      sTile('man', 2),
      sTile('man', 3),
      sTile('pin', 4),
      sTile('pin', 5, 0),
      sTile('pin', 5, 1),
      sTile('pin', 6),
      sTile('sou', 2),
      sTile('sou', 3),
      sTile('sou', 7),
      sTile('sou', 8),
      sTile('man', 7),
      sTile('man', 8),
    ];
    const faan3State: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3 }),
      phase: 'awaitingClaims',
      lastDiscard: { tile: sTile('pin', 5), from: 0 },
      hands: { 0: [], 1: mixedHand13, 2: [], 3: [] },
      wall: [sTile('pin', 9)],
    };
    expect(heuristicBot.pickClaim({ state: faan3State, seat: 1 })).toEqual({ kind: 'pass' });
  });
});

describe('runBotTurns', () => {
  const sTile = (
    suit: 'man' | 'pin' | 'sou',
    rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
    copy: 0 | 1 | 2 | 3 = 0,
  ) => ({ kind: 'suit', suit, rank, copy }) as const;

  it('draws and discards without dispatching speculative failing declareWin actions', () => {
    let state = startedHand(10);
    // Advance to seat 1's turn with hasDrawn=false.
    const humanDiscard = state.hands[0][0]!;
    ({ state } = reduce(state, { t: 'discard', seat: 0, tile: humanDiscard }));
    if (state.phase === 'awaitingClaims') {
      ({ state } = reduce(state, { t: 'resolveClaims', nowMs: Date.now() }));
    }
    expect(state.phase).toBe('turn');
    expect(state.turn).toBe(1);
    expect(state.hasDrawn).toBe(false);

    const dispatched: Action[] = [];
    runBotTurns(
      () => state,
      { 0: null, 1: passiveBot, 2: null, 3: null },
      (action) => {
        dispatched.push(action);
        ({ state } = reduce(state, action));
      },
    );

    expect(dispatched.map((a) => a.t)).toEqual(['draw', 'discard']);
    expect(dispatched.some((a) => a.t === 'declareWin')).toBe(false);
  });

  it('declares self-draw win via scoredTsumoFaan when hand wins and meets faanMin', () => {
    const winning14 = [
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
      sTile('sou', 8, 1),
    ];
    let state: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3 }),
      phase: 'turn',
      turn: 1,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: [], 1: winning14, 2: [], 3: [] },
      wall: [sTile('man', 9)],
      discards: { 0: [sTile('man', 1)], 1: [sTile('pin', 1)], 2: [], 3: [] },
    };

    const dispatched: Action[] = [];
    runBotTurns(
      () => state,
      { 0: null, 1: heuristicBot, 2: null, 3: null },
      (action) => {
        dispatched.push(action);
        ({ state } = reduce(state, action));
      },
    );

    expect(dispatched).toEqual([{ t: 'declareWin', seat: 1, selfDraw: true }]);
    expect(state.phase).toBe('resolved');
  });

  it('falls through to discard when self-draw hand is below faanMin without throwing', () => {
    const lowFaan14 = [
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
      sTile('sou', 8, 1),
    ];
    let state: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 5 }),
      phase: 'turn',
      turn: 1,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: [], 1: lowFaan14, 2: [], 3: [] },
      wall: [sTile('man', 9)],
      discards: { 0: [sTile('man', 1)], 1: [sTile('pin', 1)], 2: [], 3: [] },
    };

    const dispatched: Action[] = [];
    runBotTurns(
      () => state,
      { 0: null, 1: passiveBot, 2: null, 3: null },
      (action) => {
        dispatched.push(action);
        ({ state } = reduce(state, action));
      },
    );

    expect(dispatched.map((a) => a.t)).toEqual(['discard']);
  });

  it('skips pickTurnAction after a chi/peng claim (drewThisTurn=false) even if a bot would propose a kong', () => {
    let pickTurnActionCalled = false;
    const eagerKongBot: Bot = {
      ...passiveBot,
      pickTurnAction({ state, seat }) {
        pickTurnActionCalled = true;
        return { t: 'declareGangConcealed', seat, tile: state.hands[seat][0]! };
      },
    };
    let state: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      turn: 1,
      hasDrawn: true,
      drewThisTurn: false,
      hands: {
        0: [],
        1: [
          sTile('man', 1, 0),
          sTile('man', 1, 1),
          sTile('man', 1, 2),
          sTile('man', 1, 3),
          sTile('pin', 5, 0),
        ],
        2: [],
        3: [],
      },
      wall: [sTile('man', 9)],
      deadWall: [sTile('sou', 9)],
    };

    const dispatched: Action[] = [];
    runBotTurns(
      () => state,
      { 0: null, 1: eagerKongBot, 2: null, 3: null },
      (action) => {
        dispatched.push(action);
        ({ state } = reduce(state, action));
      },
    );

    expect(pickTurnActionCalled).toBe(false);
    expect(dispatched.map((a) => a.t)).toEqual(['discard']);
  });

  it('heuristicBot declines suicidal dead-wait exposed gang and exposed peng claims', () => {
    const sTileCopy = (
      suit: 'man' | 'pin' | 'sou',
      rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
      copy: 0 | 1 | 2 | 3,
    ) => ({ kind: 'suit', suit, rank, copy }) as const;

    // 1. Dead-wait exposed gang trap:
    //    Hand 111m 234p 567p 789s 5s (tanki tenpai on 5s), all 3 other copies of 5s already
    //    discarded (0 live waits), seat 3 discards 4th 1m. Exposed gang keeps dead 0-ukeire tenpai.
    const gangHand = [
      sTileCopy('man', 1, 0),
      sTileCopy('man', 1, 1),
      sTileCopy('man', 1, 2),
      sTileCopy('pin', 2, 0),
      sTileCopy('pin', 3, 0),
      sTileCopy('pin', 4, 0),
      sTileCopy('pin', 5, 0),
      sTileCopy('pin', 6, 0),
      sTileCopy('pin', 7, 0),
      sTileCopy('sou', 7, 0),
      sTileCopy('sou', 8, 0),
      sTileCopy('sou', 9, 0),
      sTileCopy('sou', 5, 0),
    ];
    const gangDiscard = sTileCopy('man', 1, 3);
    const gangState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 0 }),
      phase: 'awaitingClaims',
      turn: 3,
      hands: { 0: gangHand, 1: [], 2: [], 3: [] },
      discards: {
        0: [sTileCopy('sou', 5, 1)],
        1: [sTileCopy('sou', 5, 2)],
        2: [sTileCopy('sou', 5, 3)],
        3: [gangDiscard],
      },
      lastDiscard: { tile: gangDiscard, from: 3 },
      wall: new Array(20).fill(sTileCopy('sou', 1, 3)),
      deadWall: new Array(14).fill(sTileCopy('sou', 2, 3)),
    };
    expect(heuristicBot.pickClaim({ state: gangState, seat: 0 })).toEqual({ kind: 'pass' });

    // 2. Dead-wait exposed peng trap:
    //    Hand 11m 23m 456p 789s 88p 9p (1-shanten), 4th 1m + all 4 copies of 4m + other 2x 8p
    //    already discarded, seat 3 discards 3rd 1m. Penging 1m + discarding 9p enters dead
    //    0-ukeire tenpai on 1m/4m (without claim accounting, 1m was phantom-counted as 2 live copies).
    const pengHand = [
      sTileCopy('man', 1, 0),
      sTileCopy('man', 1, 1),
      sTileCopy('man', 2, 0),
      sTileCopy('man', 3, 0),
      sTileCopy('pin', 4, 0),
      sTileCopy('pin', 5, 0),
      sTileCopy('pin', 6, 0),
      sTileCopy('sou', 7, 0),
      sTileCopy('sou', 8, 0),
      sTileCopy('sou', 9, 0),
      sTileCopy('pin', 8, 0),
      sTileCopy('pin', 8, 1),
      sTileCopy('pin', 9, 0),
    ];
    const pengDiscard = sTileCopy('man', 1, 2);
    const pengState: GameState = {
      ...gangState,
      turn: 2,
      hands: { 0: pengHand, 1: [], 2: [], 3: [] },
      discards: {
        0: [sTileCopy('man', 4, 0), sTileCopy('man', 4, 1), sTileCopy('pin', 8, 2)],
        1: [sTileCopy('man', 4, 2), sTileCopy('man', 1, 3), sTileCopy('pin', 8, 3)],
        2: [pengDiscard],
        3: [sTileCopy('man', 4, 3)],
      },
      lastDiscard: { tile: pengDiscard, from: 2 },
    };
    expect(heuristicBot.pickClaim({ state: pengState, seat: 0 })).toEqual({ kind: 'pass' });
  });
});
