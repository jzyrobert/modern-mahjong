import {
  DEFAULT_RULES,
  type GameState,
  SEATS,
  type Seat,
  TOTAL_TILES,
  type Tile,
  buildWall,
  emptyState,
  reduce,
  shuffle,
  soloRulesFrom,
  tileId,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { projectStateFor } from '../src/index.js';

const sou = (rank: number, copy: number) => ({ kind: 'suit', suit: 'sou', rank, copy }) as Tile;

/** Seat 1 adds the fourth 5 sou to its peng while seat 2 waits on that tile. */
function robWindow(seed: number): GameState {
  const peng = [sou(5, 0), sou(5, 1), sou(5, 2)];
  const kongTile = sou(5, 3);
  const waiting = [
    ...[2, 3, 4, 6, 7, 8].map((rank) => sou(rank, 0)),
    ...[sou(4, 1), sou(6, 1), sou(1, 0), sou(1, 1), sou(1, 2), sou(9, 0), sou(9, 1)],
  ];
  const taken = new Set([...peng, kongTile, ...waiting].map(tileId));
  const rest = shuffle(buildWall(), seed).filter((t) => !taken.has(tileId(t)));
  const dealt = reduce(
    emptyState(soloRulesFrom(DEFAULT_RULES)),
    { t: 'startHand', seed, dealer: 1 },
    0,
  ).state;
  const state: GameState = {
    ...dealt,
    hands: {
      0: rest.splice(0, 13),
      1: [...rest.splice(0, 4), kongTile, ...rest.splice(0, 6)],
      2: waiting,
      3: rest.splice(0, 13),
    },
    melds: { ...dealt.melds, 1: [{ kind: 'peng', tiles: peng, from: 0 }] },
    deadWall: rest.splice(0, 14),
    wall: rest,
  };
  return reduce(state, { t: 'declareGangPromoted', seat: 1, tile: kongTile }, 0).state;
}

describe('projectStateFor while a kong can be robbed', () => {
  const state = robWindow(7);
  const kongTile = state.pendingPromotedGang!.tile;

  it('shows every viewer each of the 136 tiles once', () => {
    for (const viewer of [...SEATS, 'spectator'] as const) {
      const view = projectStateFor(state, viewer);
      const ids = [
        ...view.wall,
        ...view.deadWall,
        ...SEATS.flatMap((s) => [...view.hands[s], ...view.melds[s].flatMap((m) => m.tiles)]),
      ].map(tileId);
      expect(ids).toHaveLength(TOTAL_TILES);
      expect(new Set(ids).size).toBe(TOTAL_TILES);
      expect(view.hands[1]).toHaveLength(state.hands[1].length);
      expect(view.hands[1]).toContainEqual(kongTile);
    }
  });

  it('does not show where the kong tile stands in the hand', () => {
    const turned: GameState = {
      ...state,
      hands: { ...state.hands, 1: [...state.hands[1]].reverse() },
    };
    for (const viewer of [0, 2, 3, 'spectator'] as (Seat | 'spectator')[]) {
      expect(projectStateFor(turned, viewer)).toEqual(projectStateFor(state, viewer));
    }
  });
});
