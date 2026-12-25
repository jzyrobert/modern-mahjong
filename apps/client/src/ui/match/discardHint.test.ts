import {
  DEFAULT_RULES,
  type GameState,
  type Tile,
  emptyState,
  parseHandNotation,
  tileId,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { discardHintTileId } from './discardHint';

const pin = (rank: number, copy: number): Tile =>
  ({ kind: 'suit', suit: 'pin', rank, copy }) as Tile;

/** Discard 5 pin to wait on 4 and 7 pin, or 6 pin to wait on 5 pin and 8 sou. */
function turnWith(seen: Tile[], over: Partial<GameState> = {}): GameState {
  const parsed = parseHandNotation('123456789m556p88s');
  if (!parsed.ok) throw new Error(parsed.error.message);
  const state = emptyState({ ...DEFAULT_RULES, faanMin: 0 });
  return {
    ...state,
    phase: 'turn',
    turn: 0,
    hasDrawn: true,
    hands: { ...state.hands, 0: parsed.concealed },
    discards: { ...state.discards, 1: seen },
    ...over,
  };
}

describe('discardHintTileId', () => {
  const FIVE = [0, 1].map((copy) => tileId(pin(5, copy)));
  const SIX = tileId(pin(6, 0));

  it('goes for the wider wait on a clean table', () => {
    expect(FIVE).toContain(discardHintTileId(turnWith([]), 0));
  });

  it('drops a wait whose tiles are already on the table', () => {
    const seen = [0, 1, 2].flatMap((copy) => [pin(4, copy), pin(7, copy)]);
    expect(discardHintTileId(turnWith(seen), 0)).toBe(SIX);
  });

  it('stays quiet outside the discard turn', () => {
    expect(discardHintTileId(turnWith([], { turn: 1 }), 0)).toBeNull();
    expect(discardHintTileId(turnWith([], { hasDrawn: false }), 0)).toBeNull();
    expect(discardHintTileId(turnWith([], { phase: 'resolved' }), 0)).toBeNull();
  });
});
