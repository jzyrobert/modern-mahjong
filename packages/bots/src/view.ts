import type { GameState, Meld, RuleConfig, Seat, Tile, Wind } from '@mahjong/game-logic';
import { SEATS, faceKey } from '@mahjong/game-logic';

/**
 * Fog-of-war projection of `GameState` for a single seat: exposes ONLY the
 * seat's own concealed hand and publicly visible table state (discards,
 * melds, counts). Opponents' hands, wall order, and dead-wall order are
 * omitted so bots built on `PublicPlayerView` cannot peek at private info.
 */
export interface PublicPlayerView {
  seat: Seat;
  phase: GameState['phase'];
  rules: RuleConfig;
  seed: number;
  prevailingWind: Wind;
  dealer: Seat;
  turn: Seat;
  hasDrawn: boolean;
  drewThisTurn: boolean;
  hand: readonly Tile[];
  handCounts: Record<Seat, number>;
  /** Exposed melds per seat. Opponents' concealed gangs omit private tile faces. */
  melds: Record<Seat, readonly Meld[]>;
  discards: Record<Seat, readonly Tile[]>;
  discardOrder: readonly { tile: Tile; from: Seat }[];
  lastDiscard?: { tile: Tile; from: Seat } | undefined;
  pendingPromotedGang?: GameState['pendingPromotedGang'];
  wallRemaining: number;
  deadWallRemaining: number;
  gangReplacementCount: number;
}

/** Project raw `GameState` down to what `seat` is legally allowed to observe. */
export function publicViewOf(state: GameState, seat: Seat): PublicPlayerView {
  const handCounts: Record<Seat, number> = {
    0: state.hands[0].length,
    1: state.hands[1].length,
    2: state.hands[2].length,
    3: state.hands[3].length,
  };
  const melds: Record<Seat, readonly Meld[]> = {
    0: projectSeatMelds(state.melds[0], seat === 0),
    1: projectSeatMelds(state.melds[1], seat === 1),
    2: projectSeatMelds(state.melds[2], seat === 2),
    3: projectSeatMelds(state.melds[3], seat === 3),
  };
  return {
    seat,
    phase: state.phase,
    rules: state.rules,
    seed: state.seed,
    prevailingWind: state.prevailingWind,
    dealer: state.dealer,
    turn: state.turn,
    hasDrawn: state.hasDrawn,
    drewThisTurn: state.drewThisTurn,
    hand: state.hands[seat],
    handCounts,
    melds,
    discards: state.discards,
    discardOrder: state.discardOrder,
    lastDiscard: state.lastDiscard,
    pendingPromotedGang: state.pendingPromotedGang,
    wallRemaining: state.wall.length,
    deadWallRemaining: state.deadWall.length,
    gangReplacementCount: state.gangReplacementCount,
  };
}

function projectSeatMelds(melds: readonly Meld[], isOwnSeat: boolean): readonly Meld[] {
  if (isOwnSeat) return melds;
  return melds.map((m) =>
    m.kind === 'gang-concealed' ? { kind: 'gang-concealed', tiles: [] } : m,
  );
}

/**
 * Collect all publicly visible tiles outside `view.hand` (all discards +
 * visible melds across the table) for live-copy ukeire and safety counting.
 */
export function visibleTilesFromView(view: PublicPlayerView): Tile[] {
  const out: Tile[] = [];
  for (const s of SEATS) {
    for (const d of view.discards[s]) out.push(d);
    for (const m of view.melds[s]) {
      for (const t of m.tiles) out.push(t);
    }
  }
  return out;
}

/** Copies of each face the player cannot see, whoever holds them, indexed by `faceKey`. */
export function unseenCopies(view: PublicPlayerView): Uint8Array {
  const left = new Uint8Array(34).fill(4);
  for (const t of [...view.hand, ...visibleTilesFromView(view)]) {
    const f = faceKey(t);
    if (left[f]! > 0) left[f]!--;
  }
  return left;
}
