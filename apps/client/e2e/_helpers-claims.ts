import {
  buildWall,
  emptyState,
  type GameState,
  reduce,
  sameTile,
  soloRulesFrom,
  type Tile,
} from '@mahjong/game-logic';
import type { Page } from '@playwright/test';

/**
 * A saved solo match in which the left player has just thrown the last 5 man:
 * the player may peng, gang or take any of three runs. The engine opens the
 * claim window itself, so an answer is played for real. With `ready` the hand
 * waits on 2, 5 and 8 man as well, for a win too small to declare.
 */
export function fullestOffer(ready = false): GameState {
  const deck = buildWall();
  const take = (want: Tile) =>
    deck.splice(
      deck.findIndex((t) => sameTile(t, want)),
      1,
    )[0]!;
  const man = (rank: number, copy = 0) => take({ kind: 'suit', suit: 'man', rank, copy } as Tile);
  const claimed = man(5, 3);
  const own = [
    ...[0, 1, 2].map((copy) => man(5, copy)),
    ...[3, 4, 6, 7].map((rank) => man(rank)),
    ...(ready
      ? [
          ...[1, 2, 3].map((rank) => take({ kind: 'suit', suit: 'pin', rank, copy: 0 } as Tile)),
          ...[0, 1, 2].map((copy) => take({ kind: 'honor', honor: 'N', copy } as Tile)),
        ]
      : (['E', 'S', 'W', 'N', 'Z', 'F'] as const).map((honor) =>
          take({ kind: 'honor', honor, copy: 0 }),
        )),
  ];
  // Every seventh tile: hands too scattered to want the discard.
  const scattered = [0, 1, 2].map((n) => deck.filter((_, i) => i % 7 === n).slice(0, 13));
  const rest = deck.filter((t) => !scattered.some((hand) => hand.includes(t)));
  const state: GameState = {
    ...emptyState({ ...soloRulesFrom(), ...(ready ? { faanMin: 3 } : {}) }),
    seed: 1,
    phase: 'turn',
    turn: 3,
    hasDrawn: true,
    drewThisTurn: true,
    hands: { 0: own, 1: scattered[0]!, 2: scattered[1]!, 3: [...scattered[2]!, claimed] },
    deadWall: rest.slice(0, 14),
    wall: rest.slice(14),
  };
  return reduce(state, { t: 'discard', seat: 3, tile: claimed }).state;
}

/** One of each terminal and honor, with a 5 circles next on the wall. */
export function readyToDraw(): GameState {
  const deck = buildWall();
  const take = (want: Tile) =>
    deck.splice(
      deck.findIndex((t) => sameTile(t, want)),
      1,
    )[0]!;
  const suited = (suit: 'man' | 'pin' | 'sou', rank: number) =>
    take({ kind: 'suit', suit, rank, copy: 0 } as Tile);
  const own = [
    ...(['man', 'pin', 'sou'] as const).flatMap((suit) => [suited(suit, 1), suited(suit, 9)]),
    ...(['E', 'S', 'W', 'N', 'Z', 'F', 'B'] as const).map((honor) =>
      take({ kind: 'honor', honor, copy: 0 }),
    ),
  ];
  const next = suited('pin', 5);
  const thrown = suited('man', 5);
  const bots = [0, 1, 2].map((n) => deck.filter((_, i) => i % 7 === n).slice(0, 13));
  const rest = deck.filter((t) => !bots.some((hand) => hand.includes(t)));
  return {
    ...emptyState(soloRulesFrom()),
    seed: 1,
    phase: 'turn',
    turn: 0,
    hasDrawn: false,
    hands: { 0: own, 1: bots[0]!, 2: bots[1]!, 3: bots[2]! },
    discards: { 0: [], 1: [], 2: [], 3: [thrown] },
    discardOrder: [{ tile: thrown, from: 3 }],
    deadWall: rest.slice(0, 14),
    // The wall is drawn from its end.
    wall: [...rest.slice(14), next],
  };
}

/** Its options, in the order they are shown. */
export const FULLEST = ['Peng', 'Chi 3·4·5', 'Chi 4·5·6', 'Chi 5·6·7', 'Gang', 'Pass'];

/** Leave `state` as the solo match that `/match?solo=1` goes on with. Call it before `goto`. */
export async function saveSoloMatch(page: Page, state: GameState): Promise<void> {
  const lobby = { players: [], host: null, rules: state.rules };
  await page.addInitScript(
    (snapshot) => localStorage.setItem('mj.activeMatch.solo.v1', snapshot),
    JSON.stringify({ version: 1, state, lobby, you: 0 }),
  );
}
