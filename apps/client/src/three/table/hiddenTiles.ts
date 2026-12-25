import {
  type GameState,
  SEATS,
  type Seat,
  TOTAL_TILES,
  type Tile,
  tileFromId,
  tileId,
} from '@mahjong/game-logic';

/**
 * Keeps face-down tiles physical in a state that hides them.
 *
 * The scene draws tile id N as one instance and moves it from wherever it
 * lay before. An online or LAN client is not told which tile is hidden
 * where: `projectStateFor` hands the unseen ids out in ascending order
 * (dead wall, wall, concealed kongs, hands), so each tile that turns up
 * renumbers the hidden ones after it. `settleHiddenTiles` deals the same
 * unseen ids out again so that a face-down tile keeps the id it had, and
 * a tile that turns up comes from the place it must have left. It works
 * from what the viewer can see, so it can't give anything away.
 */
export interface TableView {
  state: GameState;
  /** Seats whose hand is laid out face to the viewer. */
  shownHands: readonly Seat[];
}

export interface SettledTiles {
  state: GameState;
  /**
   * Pairs of ids whose tiles trade places, in order, before anything moves
   * to `state`: one that has just turned up, and the face-down one that
   * stood where it came from.
   */
  swaps: readonly (readonly [number, number])[];
}

/** Where a tile that everybody can place lies. */
interface Spot {
  seat: Seat;
  /** Index in the seat's melds, when it lies in one or is about to. */
  meld?: number;
  /** A kong tile that can still be robbed is named while it stands in the hand. */
  faceDown?: true;
}

const TILES: readonly Tile[] = Array.from({ length: TOTAL_TILES }, (_, id) => tileFromId(id));

/** Whether the walls hold placeholders: a shuffled wall is never in order. */
function hasPlaceholderWalls({ deadWall, wall }: GameState): boolean {
  const run = [...deadWall, ...wall];
  return run.length > 1 && run.every((t, i) => i === 0 || tileId(run[i - 1]!) < tileId(t));
}

function placedTiles({ state, shownHands }: TableView): Map<number, Spot> {
  const spots = new Map<number, Spot>();
  for (const seat of SEATS) {
    const shown = shownHands.includes(seat);
    for (const t of state.discards[seat]) spots.set(tileId(t), { seat });
    state.melds[seat].forEach((m, meld) => {
      if (!shown && m.kind === 'gang-concealed') return;
      for (const t of m.tiles) spots.set(tileId(t), { seat, meld });
    });
    if (shown) for (const t of state.hands[seat]) spots.set(tileId(t), { seat });
  }
  const kong = state.pendingPromotedGang;
  if (kong && !spots.has(tileId(kong.tile))) {
    spots.set(tileId(kong.tile), { seat: kong.seat, meld: kong.meldIdx, faceDown: true });
  }
  return spots;
}

/** The viewer isn't told which tile of a rack was played, so it always leaves from the middle. */
const middleOf = (ids: readonly number[]): number | undefined => ids[ids.length >> 1];

/**
 * `next` with its hidden tiles numbered to follow on from `prev`, the last
 * view as this function returned it. A state that hides nothing (solo and
 * its replays) and the first state of a hand come back as they are.
 */
export function settleHiddenTiles(prev: TableView | null, next: TableView): SettledTiles {
  const to = next.state;
  if (!prev || prev.state.seed !== to.seed || !hasPlaceholderWalls(to)) {
    return { state: to, swaps: [] };
  }
  const from = prev.state;
  const wall = from.wall.map(tileId);
  const deadWall = from.deadWall.map(tileId);
  const hands = SEATS.map((seat) => from.hands[seat].map(tileId));
  const melds = SEATS.map((seat) => from.melds[seat].map((m) => m.tiles.map(tileId)));
  const zones = [wall, deadWall, ...hands, ...melds.flat()];
  // Live tiles go from the end of the wall, kong replacements from the
  // front of the dead wall.
  const deadGone = deadWall.length - to.deadWall.length;
  const gone = () => [
    ...wall.slice(to.wall.length).reverse(),
    ...deadWall.slice(0, Math.max(0, deadGone)),
  ];

  // A tile that has just turned up trades places with a face-down one in
  // the spot it came from.
  const placed = new Set(placedTiles(prev).keys());
  const spots = placedTiles(next);
  const swaps: [number, number][] = [];
  const unplaced = (ids: readonly number[] = []) => ids.filter((id) => !placed.has(id));
  for (const [id, { seat, meld }] of spots) {
    if (placed.has(id)) continue;
    const rack = unplaced(hands[seat]);
    const turnedOver = meld === undefined && next.shownHands.includes(seat);
    const origin =
      (meld === undefined ? undefined : unplaced(melds[seat]?.[meld])[0]) ??
      (turnedOver ? rack[0] : middleOf(rack)) ??
      unplaced(gone())[0];
    placed.add(id);
    if (origin === undefined || origin === id) continue;
    swaps.push([id, origin]);
    for (const zone of zones) {
      zone.forEach((other, i) => {
        if (other === id) zone[i] = origin;
        else if (other === origin) zone[i] = id;
      });
    }
  }

  // Every other tile stays where it is, or goes from a spot that emptied
  // to one that filled.
  const unseen = new Set([...gone(), ...TILES.keys()]);
  for (const [id, spot] of spots) if (!spot.faceDown) unseen.delete(id);
  const stays = (id: number | undefined) => id !== undefined && unseen.delete(id);
  const racks = SEATS.map((seat) =>
    next.shownHands.includes(seat) ? [] : hands[seat]!.filter(stays),
  );
  const kongs = SEATS.map((seat) =>
    to.melds[seat].map((m, i) => {
      if (next.shownHands.includes(seat) || m.kind !== 'gang-concealed') return null;
      const laid = (melds[seat]![i] ?? []).filter(stays);
      const rack = racks[seat]!;
      return laid.length > 0 ? laid : rack.splice(Math.max(0, (rack.length - 4) >> 1), 4);
    }),
  );
  for (const seat of SEATS) {
    for (const id of racks[seat]!.splice(to.hands[seat].length)) unseen.add(id);
  }
  const stayAt = (id: number | undefined) => (stays(id) ? id : undefined);
  const wallStays = to.wall.map((_, i) => stayAt(wall[i]));
  const deadWallStays = to.deadWall.map((_, i) => stayAt(deadWall[i + deadGone]));

  const moved = unseen.values();
  const deal = (ids: readonly (number | undefined)[], count: number): Tile[] =>
    Array.from({ length: count }, (_, i) => TILES[ids[i] ?? moved.next().value!]!);
  const dealHand = (seat: Seat) =>
    next.shownHands.includes(seat) ? to.hands[seat] : deal(racks[seat]!, to.hands[seat].length);
  const dealMelds = (seat: Seat) =>
    to.melds[seat].map((m, i) => {
      const kong = kongs[seat]![i];
      return kong ? { ...m, tiles: deal(kong, m.tiles.length) } : m;
    });
  return {
    state: {
      ...to,
      melds: { 0: dealMelds(0), 1: dealMelds(1), 2: dealMelds(2), 3: dealMelds(3) },
      hands: { 0: dealHand(0), 1: dealHand(1), 2: dealHand(2), 3: dealHand(3) },
      wall: deal(wallStays, to.wall.length),
      deadWall: deal(deadWallStays, to.deadWall.length),
    },
    swaps,
  };
}
