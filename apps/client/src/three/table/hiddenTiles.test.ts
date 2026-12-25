import { type AnyBotKind, allBots } from '@mahjong/bots';
import {
  type Action,
  DEFAULT_RULES,
  type GameState,
  SEATS,
  type Seat,
  type Tile,
  buildWall,
  emptyState,
  reduce,
  scoredTsumoFaan,
  shuffle,
  soloRulesFrom,
  tileId,
} from '@mahjong/game-logic';
import { projectStateFor } from '@mahjong/match-session';
import { describe, expect, test } from 'vitest';
import { Choreographer } from './choreography';
import { type TableView, settleHiddenTiles } from './hiddenTiles';
import { type TileSlot, computeLayout } from './layout';

type Viewer = Seat | 'spectator';
const VIEWERS: readonly Viewer[] = [...SEATS, 'spectator'];
const BOT_BY_SEAT: readonly AnyBotKind[] = ['passive', 'strong', 'heuristic', 'strong'];
const NOW = 1_700_000_000_000;
/** Hands that between them hold a chi, a peng and each kind of kong. */
const SEEDS = [80, 81];

/** Every state of a hand played by bots, as the engine holds it. */
function playHand(seed: number): GameState[] {
  let state = emptyState(soloRulesFrom(DEFAULT_RULES));
  const states: GameState[] = [];
  const apply = (action: Action) => {
    state = reduce(state, action, NOW).state;
    states.push(state);
  };
  apply({ t: 'startHand', seed, dealer: (seed % 4) as Seat });
  while (state.phase !== 'resolved') {
    if (state.phase === 'awaitingClaims') {
      const { discard, submitted } = state.pendingClaims!;
      const seat = SEATS.find((s) => s !== discard.from && !submitted[s])!;
      const claim = allBots[BOT_BY_SEAT[seat]!].pickClaim({ state, seat });
      apply({ t: 'declareClaim', seat, claim });
      continue;
    }
    const seat = state.turn;
    if (!state.hasDrawn) apply({ t: 'draw', seat });
    else if (scoredTsumoFaan(state, seat) !== null) {
      apply({ t: 'declareWin', seat, selfDraw: true });
    } else {
      const tile = allBots[BOT_BY_SEAT[seat]!].pickDiscard({ state, seat });
      apply(allBots.strong.pickTurnAction!({ state, seat }) ?? { t: 'discard', seat, tile });
    }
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
    state.melds[seat].forEach((m, i) => lay(m.tiles, () => `meld ${seat}.${i}`));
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

describe('the table an online player sees', () => {
  const OPTS = { sortMode: 'suit' as const, manualOrder: [], drawnTileId: null, reveal: false };
  const near = (a: { x: number; y: number; z: number }, b: TileSlot) =>
    Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-3;

  test("discards fly from the discarder's rack, and a draw from the next tile of the wall", () => {
    const states = playHand(SEEDS[0]!);
    const table = new Choreographer({ reducedMotion: false });
    let last: TableView | null = null;
    let layout: ReturnType<typeof computeLayout> | null = null;
    let now = 0;
    const seen = { discards: 0, draws: 0 };
    states.forEach((raw, i) => {
      const view = viewOf(raw, 0);
      const { state, swaps } = settleHiddenTiles(last, view);
      last = { ...view, state };
      const before = layout;
      layout = computeLayout(state, 0, { ...OPTS, reveal: raw.phase === 'resolved' });
      table.setLayout(layout, state, 0, now, { swaps });
      const prev = states[i - 1];
      const discarded = raw.discardOrder.at(-1);
      if (prev && discarded && raw.discardOrder.length > prev.discardOrder.length) {
        const { flight } = table.tiles[tileId(discarded.tile)]!;
        const rack = before!.filter((s) => s?.seat === discarded.from && /hand/i.test(s.zone));
        expect(flight!.kind).toBe('discard');
        expect(rack.some((slot) => near(flight!.from.pos, slot!))).toBe(true);
        const walls = table.tiles.filter((t) => t.slot && /wall/i.test(t.slot.zone));
        expect(walls.every((t) => !t.flight && near(t.pos, t.slot!))).toBe(true);
        seen.discards++;
      }
      if (prev && raw.turn === 0 && raw.wall.length < prev.wall.length) {
        const { flight } = table.tiles[tileId(raw.hands[0].at(-1)!)]!;
        const next = before!.find((s) => s?.zone === 'wall' && s.index === 0);
        expect(flight!.kind).toBe('draw');
        expect(near(flight!.from.pos, next!)).toBe(true);
        seen.draws++;
      }
      for (const landed = now + 9000; now < landed; now += 100) table.update(0.1, now);
    });
    expect(seen.discards).toBeGreaterThan(10);
    expect(seen.draws).toBeGreaterThan(2);
  });
});
