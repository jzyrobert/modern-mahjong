import {
  type Action,
  buildWall,
  type Claim,
  canScoredHu,
  chiOptions,
  DEFAULT_RULES,
  emptyState,
  type GameState,
  legalClaimsFor,
  reduce,
  SEATS,
  type Seat,
  sameFace,
  scoredTsumoFaan,
  shuffle,
  soloRulesFrom,
  sortHand,
  type Tile,
  tileId,
} from '@mahjong/game-logic';
import { projectStateFor } from '@mahjong/match-session';
import { describe, expect, test } from 'vitest';
import { Choreographer } from './choreography';
import { settleHiddenTiles, type TableView } from './hiddenTiles';
import { computeLayout, type TileSlot } from './layout';

type Viewer = Seat | 'spectator';
const VIEWERS: readonly Viewer[] = [...SEATS, 'spectator'];
const NOW = 1_700_000_000_000;
/** Hands that between them hold a chi, a peng, each kind of kong, a self-drawn win and a win on a discard. */
const SEEDS = [8, 92];

/** Claims whatever the rules allow. The bots' own choices change whenever they are tuned. */
function claimFor(state: GameState, seat: Seat): Claim {
  const { tile } = state.lastDiscard!;
  if (canScoredHu(state, seat, tile)) return { kind: 'hu' };
  const legal = legalClaimsFor(state, seat);
  if (legal.includes('gang')) return { kind: 'gang' };
  if (legal.includes('peng')) return { kind: 'peng' };
  const run = legal.includes('chi') ? chiOptions(state.hands[seat], tile)[0] : undefined;
  return run ? { kind: 'chi', with: run } : { kind: 'pass' };
}

/** Declares any kong, or else discards a tile the hand has the fewest copies of. */
function turnFor(state: GameState, seat: Seat): Action {
  const hand = sortHand(state.hands[seat]);
  const copies = (t: Tile) => hand.filter((o) => sameFace(o, t)).length;
  const concealed = hand.find((t) => copies(t) === 4);
  if (concealed) return { t: 'declareGangConcealed', seat, tile: concealed };
  const pengs = state.melds[seat].filter((m) => m.kind === 'peng');
  const promoted = hand.find((t) => pengs.some((m) => sameFace(m.tiles[0]!, t)));
  if (promoted) return { t: 'declareGangPromoted', seat, tile: promoted };
  const fewest = Math.min(...hand.map(copies));
  return { t: 'discard', seat, tile: hand.find((t) => copies(t) === fewest)! };
}

/** Every state of a hand played to its end, as the engine holds it. */
function playHand(seed: number): GameState[] {
  let state = emptyState(soloRulesFrom(DEFAULT_RULES));
  const states: GameState[] = [];
  const apply = (action: Action) => {
    state = reduce(state, action, NOW).state;
    states.push(state);
  };
  apply({ t: 'startHand', seed, dealer: (seed % 4) as Seat });
  while (state.phase !== 'resolved') {
    const { turn: seat, pendingClaims } = state;
    if (pendingClaims) {
      const { discard, submitted } = pendingClaims;
      const claimer = SEATS.find((s) => s !== discard.from && !submitted[s])!;
      apply({ t: 'declareClaim', seat: claimer, claim: claimFor(state, claimer) });
    } else if (!state.hasDrawn) apply({ t: 'draw', seat });
    else if (scoredTsumoFaan(state, seat) !== null) {
      apply({ t: 'declareWin', seat, selfDraw: true });
    } else apply(turnFor(state, seat));
  }
  return states;
}

const sou = (rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9, copy: 0 | 1 | 2 | 3): Tile => ({
  kind: 'suit',
  suit: 'sou',
  rank,
  copy,
});

/** Seat 1 adds the fourth 5 sou to its peng while seat 2 waits on that tile. */
function robWindow(seed: number): GameState[] {
  const peng = [sou(5, 0), sou(5, 1), sou(5, 2)];
  const kongTile = sou(5, 3);
  const waiting = [2, 3, 4, 6, 7, 8]
    .map((rank) => sou(rank as 2, 0))
    .concat(sou(4, 1), sou(6, 1), sou(1, 0), sou(1, 1), sou(1, 2), sou(9, 0), sou(9, 1));
  const taken = new Set([...peng, kongTile, ...waiting].map(tileId));
  const rest = shuffle(buildWall(), seed).filter((t) => !taken.has(tileId(t)));
  const { state } = reduce(
    emptyState(soloRulesFrom(DEFAULT_RULES)),
    { t: 'startHand', seed, dealer: 1 },
    NOW,
  );
  const start: GameState = {
    ...state,
    hands: {
      0: rest.splice(0, 13),
      1: [...rest.splice(0, 4), kongTile, ...rest.splice(0, 6)],
      2: waiting,
      3: rest.splice(0, 13),
    },
    melds: { ...state.melds, 1: [{ kind: 'peng', tiles: peng, from: 0 }] },
    deadWall: rest.splice(0, 14),
    wall: rest,
  };
  const open = reduce(start, { t: 'declareGangPromoted', seat: 1, tile: kongTile }, NOW).state;
  expect(open.pendingPromotedGang).toBeDefined();
  return [start, open];
}

/** Where each tile lies: a slot in a wall, or the seat whose hand, melds or river it is in. */
function spotsOf(state: GameState): Map<number, string> {
  const spots = new Map<number, string>();
  const lay = (tiles: readonly Tile[], spot: (i: number) => string) => {
    tiles.forEach((t, i) => {
      if (spots.has(tileId(t))) throw new Error(`tile ${tileId(t)} lies in two places`);
      spots.set(tileId(t), spot(i));
    });
  };
  lay(state.wall, (i) => `wall ${i}`);
  lay(state.deadWall, (i) => `dead wall ${state.deadWall.length - i}`);
  for (const seat of SEATS) {
    lay(state.hands[seat], () => `hand ${seat}`);
    lay(state.discards[seat], () => `river ${seat}`);
    state.melds[seat].forEach((m, i) => {
      lay(m.tiles, () => `meld ${seat}.${i}`);
    });
  }
  return spots;
}

function viewOf(state: GameState, viewer: Viewer): TableView {
  return {
    state: projectStateFor(state, viewer),
    shownHands: SEATS.filter((s) => s === viewer || state.phase === 'resolved'),
  };
}

/** Ids whose face the viewer sees. */
function facesIn({ state, shownHands }: TableView): Set<number> {
  const faces = new Set<number>();
  const show = (tiles: readonly Tile[]) => {
    for (const t of tiles) faces.add(tileId(t));
  };
  for (const seat of SEATS) {
    const shown = shownHands.includes(seat);
    show(state.discards[seat]);
    if (shown) show(state.hands[seat]);
    for (const m of state.melds[seat]) if (shown || m.kind !== 'gang-concealed') show(m.tiles);
  }
  return faces;
}

/** Tiles that change place, by id where the viewer sees the face. */
function movesBetween(from: Map<number, string>, to: Map<number, string>, faces: Set<number>) {
  return [...to]
    .filter(([id, spot]) => from.get(id) !== spot)
    .map(([id, spot]) => `${faces.has(id) ? id : 'a back'}: ${from.get(id)} > ${spot}`)
    .sort();
}

/** The moves on the viewer's table from each view to the next. */
function watch(views: readonly TableView[]): string[][] {
  let last: TableView | null = null;
  const moves: string[][] = [];
  for (const view of views) {
    const { state, swaps } = settleHiddenTiles(last, view);
    const now = { ...view, state };
    if (last) {
      const from = spotsOf(last.state);
      const faces = facesIn(last);
      for (const [a, b] of swaps) {
        expect(faces.has(a) || faces.has(b), 'only backs trade places').toBe(false);
        const spot = from.get(a)!;
        from.set(a, from.get(b)!);
        from.set(b, spot);
      }
      moves.push(movesBetween(from, spotsOf(state), facesIn(now)));
    }
    last = now;
  }
  return moves;
}

/** The moves really made, as far as the viewer can make them out. */
function realMoves(states: readonly GameState[], viewer: Viewer): string[][] {
  return states.slice(1).map((state, i) => {
    const view = { state, shownHands: viewOf(state, viewer).shownHands };
    return movesBetween(spotsOf(states[i]!), spotsOf(state), facesIn(view));
  });
}

const viewsOf = (states: readonly GameState[], viewer: Viewer) =>
  states.map((state) => viewOf(state, viewer));

describe('settleHiddenTiles', () => {
  const games = SEEDS.map(playHand);

  test('every viewer sees each tile leave the place it really left', () => {
    const melds = games.flatMap((states) => SEATS.flatMap((s) => states.at(-1)!.melds[s]));
    expect([...new Set(melds.map((m) => m.kind))].sort()).toEqual([
      'chi',
      'gang-concealed',
      'gang-exposed',
      'gang-promoted',
      'peng',
    ]);
    for (const states of games) {
      for (const viewer of VIEWERS) {
        expect(watch(viewsOf(states, viewer))).toEqual(realMoves(states, viewer));
      }
    }
  });

  test('a kong tile leaves the hand it stood in, whether it is robbed or not', () => {
    for (const claim of [{ kind: 'hu' }, { kind: 'pass' }] as const) {
      const [start, open] = robWindow(7);
      const claimed = reduce(open!, { t: 'declareClaim', seat: 2, claim }, NOW).state;
      const states = [start!, open!, claimed];
      expect(claimed.pendingPromotedGang).toBeUndefined();
      for (const viewer of VIEWERS) {
        const views = viewsOf(states, viewer);
        expect(watch(views)).toEqual(realMoves(states, viewer));
        if (viewer === 1) continue;
        // The kong tile is cued while it can be robbed, so it has to stand in its own rack.
        const { state } = settleHiddenTiles(views[0]!, views[1]!);
        expect(state.hands[1]).toContainEqual(open!.pendingPromotedGang!.tile);

        // An older server sends some other tile twice instead.
        const { hands, wall } = views[1]!.state;
        const doubled = { ...hands, 1: [...hands[1].slice(0, -1), wall[0]!] };
        views[1] = { ...views[1]!, state: { ...views[1]!.state, hands: doubled } };
        expect(watch(views)).toEqual(realMoves(states, viewer));
      }
    }
  });

  test('a reconnect that missed some states moves no tile that stayed in the wall', () => {
    for (const states of games) {
      for (const viewer of VIEWERS) {
        const moves = watch(viewsOf(states, viewer).filter((_, i) => i % 9 === 0));
        expect(moves.flat().filter((move) => move.includes('> wall'))).toEqual([]);
      }
    }
  });

  test('stepping back through a recording puts tiles back where they came from', () => {
    for (const states of games) {
      const upToKong = states.findIndex((s) =>
        SEATS.some((seat) => s.melds[seat].some((m) => m.kind.startsWith('gang'))),
      );
      const back = states.slice(0, upToKong < 0 ? -1 : upToKong).reverse();
      for (const viewer of VIEWERS) {
        expect(watch(viewsOf(back, viewer))).toEqual(realMoves(back, viewer));
      }
    }
  });

  test('looking at an online recording from another seat moves nothing', () => {
    const view = viewOf(games[0]![20]!, 0);
    const moves = watch([view, { ...view, shownHands: [] }, view]);
    expect(moves).toEqual([[], []]);
  });

  test('a table that hides nothing, and a new hand, are laid out as they come', () => {
    const [first, second] = games;
    const solo = { state: first![21]!, shownHands: [0 as Seat] };
    expect(settleHiddenTiles({ ...solo, state: first![20]! }, solo)).toEqual({
      state: solo.state,
      swaps: [],
    });
    const dealt = viewOf(second![0]!, 0);
    expect(settleHiddenTiles(viewOf(first!.at(-1)!, 0), dealt)).toEqual({
      state: dealt.state,
      swaps: [],
    });
    expect(settleHiddenTiles(null, dealt).state).toBe(dealt.state);
  });
});

describe.each(SEEDS)('the table online, seed %i', (seed) => {
  const near = (a: { x: number; y: number; z: number }, b: TileSlot) =>
    Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-3;

  test.each(['player', 'spectator'] as const)(
    "a %s sees discards leave the discarder's rack and draws leave the cued wall tile",
    (who) => {
      const states = playHand(seed);
      const me = states[0]!.dealer;
      const viewer = who === 'player' ? me : who;
      const table = new Choreographer({ reducedMotion: false });
      let last: TableView | null = null;
      let layout: ReturnType<typeof computeLayout> | null = null;
      let now = 0;
      const seen = { discards: 0, draws: 0 };
      states.forEach((raw, i) => {
        const view = viewOf(raw, viewer);
        const { state, swaps } = settleHiddenTiles(last, view);
        last = { ...view, state };
        const before = layout;
        layout = computeLayout(state, me, {
          sortMode: 'suit',
          manualOrder: [],
          drawnTileId: null,
          reveal: raw.phase === 'resolved',
          concealOwn: !view.shownHands.includes(me),
        });
        table.setLayout(layout, state, me, now, { swaps });
        const prev = states[i - 1];
        const discarded = raw.discardOrder.at(-1);
        if (prev && discarded && raw.discardOrder.length > prev.discardOrder.length) {
          const { flight } = table.tiles[tileId(discarded.tile)]!;
          const rack = before!.filter((s) => s?.seat === discarded.from && /hand/i.test(s.zone));
          expect(flight!.kind).toBe('discard');
          expect(rack.some((slot) => near(flight!.from.pos, slot!))).toBe(true);
          const others = table.tiles.filter(
            ({ slot }) =>
              /wall/i.test(slot!.zone) ||
              (/hand/i.test(slot!.zone) && slot!.seat !== discarded.from),
          );
          expect(others.every((t) => !t.flight && near(t.pos, t.slot!))).toBe(true);
          seen.discards++;
        }
        if (prev && raw.wall.length < prev.wall.length) {
          const drawn = table.tiles.filter((t) => t.flight?.kind === 'draw');
          const next = before!.find((s) => s?.zone === 'wall' && s.index === 0);
          expect(drawn.map((t) => t.slot!.seat)).toEqual([raw.turn]);
          expect(near(drawn[0]!.flight!.from.pos, next!)).toBe(true);
          seen.draws++;
        }
        for (const landed = now + 9000; now < landed; now += 100) table.update(0.1, now);
      });
      expect(seen.discards).toBeGreaterThan(10);
      expect(seen.draws).toBeGreaterThan(10);
    },
  );
});
