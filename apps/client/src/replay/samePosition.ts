import { type GameState, SEATS } from '@mahjong/game-logic';

/**
 * Whether two states show the same moment of the same hand. Every move changes
 * one of these; the clocks, which the server may restart, are not compared.
 */
export function samePosition(a: GameState, b: GameState): boolean {
  return (
    a.seed === b.seed &&
    a.phase === b.phase &&
    a.wall.length === b.wall.length &&
    a.deadWall.length === b.deadWall.length &&
    a.discardOrder.length === b.discardOrder.length &&
    SEATS.every((seat) => a.melds[seat].length === b.melds[seat].length)
  );
}
