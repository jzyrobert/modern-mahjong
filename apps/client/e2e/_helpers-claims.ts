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
 * claim window itself, so an answer is played for real.
 */
export function fullestOffer(): GameState {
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
    ...(['E', 'S', 'W', 'N', 'Z', 'F'] as const).map((honor) =>
      take({ kind: 'honor', honor, copy: 0 }),
    ),
  ];
  // Every seventh tile: hands too scattered to want the discard.
  const scattered = [0, 1, 2].map((n) => deck.filter((_, i) => i % 7 === n).slice(0, 13));
  const rest = deck.filter((t) => !scattered.some((hand) => hand.includes(t)));
  const state: GameState = {
    ...emptyState(soloRulesFrom()),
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
