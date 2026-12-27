import { emptyState, type GameState, type Tile } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { findConcealedGangCandidates, findPromotedGangCandidates } from './gangCandidates';

const suit = (
  s: 'man' | 'pin' | 'sou',
  rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
  copy: 0 | 1 | 2 | 3,
): Tile => ({
  kind: 'suit',
  suit: s,
  rank,
  copy,
});

function turnState(hand: Tile[], melds: GameState['melds'][0] = []): GameState {
  const base = emptyState();
  return {
    ...base,
    phase: 'turn',
    turn: 0,
    hasDrawn: true,
    drewThisTurn: true,
    deadWall: [suit('man', 9, 0)],
    hands: { ...base.hands, 0: hand },
    melds: { ...base.melds, 0: melds },
  };
}

describe('gangCandidates', () => {
  it('returns every distinct concealed quad face in hand order', () => {
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('man', 1, 3),
      suit('pin', 5, 0),
      suit('sou', 9, 0),
      suit('sou', 9, 1),
      suit('sou', 9, 2),
      suit('sou', 9, 3),
    ];
    const candidates = findConcealedGangCandidates(turnState(hand), 0);
    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({ kind: 'suit', suit: 'man', rank: 1 });
    expect(candidates[1]).toMatchObject({ kind: 'suit', suit: 'sou', rank: 9 });
  });

  it('returns empty for concealed gangs outside the seat post-draw turn', () => {
    const hand: Tile[] = [
      suit('man', 2, 0),
      suit('man', 2, 1),
      suit('man', 2, 2),
      suit('man', 2, 3),
    ];
    const notDrawn = { ...turnState(hand), hasDrawn: false };
    const otherTurn = { ...turnState(hand), turn: 1 as const };
    expect(findConcealedGangCandidates(notDrawn, 0)).toEqual([]);
    expect(findConcealedGangCandidates(otherTurn, 0)).toEqual([]);
    expect(findConcealedGangCandidates(null, 0)).toEqual([]);
  });

  it('returns every promotable peng candidate when multiple pengs match hand tiles', () => {
    const hand: Tile[] = [suit('man', 3, 3), suit('pin', 7, 3), suit('sou', 2, 0)];
    const melds: GameState['melds'][0] = [
      { kind: 'peng', tiles: [suit('man', 3, 0), suit('man', 3, 1), suit('man', 3, 2)] },
      { kind: 'chi', tiles: [suit('sou', 1, 0), suit('sou', 2, 1), suit('sou', 3, 0)] },
      { kind: 'peng', tiles: [suit('pin', 7, 0), suit('pin', 7, 1), suit('pin', 7, 2)] },
    ];
    const candidates = findPromotedGangCandidates(turnState(hand, melds), 0);
    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({ kind: 'suit', suit: 'man', rank: 3 });
    expect(candidates[1]).toMatchObject({ kind: 'suit', suit: 'pin', rank: 7 });
  });

  it('returns empty for both concealed and promoted gangs immediately after chi/peng (drewThisTurn=false)', () => {
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('man', 1, 3),
      suit('pin', 7, 3),
    ];
    const melds: GameState['melds'][0] = [
      { kind: 'peng', tiles: [suit('pin', 7, 0), suit('pin', 7, 1), suit('pin', 7, 2)] },
    ];
    const postClaim = { ...turnState(hand, melds), hasDrawn: true, drewThisTurn: false };
    expect(findConcealedGangCandidates(postClaim, 0)).toEqual([]);
    expect(findPromotedGangCandidates(postClaim, 0)).toEqual([]);

    // Same hand/melds when drewThisTurn=true (dealer turn 1 or post-draw) exposes both candidates.
    const postDraw = { ...postClaim, drewThisTurn: true };
    expect(findConcealedGangCandidates(postDraw, 0)).toHaveLength(1);
    expect(findPromotedGangCandidates(postDraw, 0)).toHaveLength(1);
  });

  it('returns empty for both concealed and promoted gangs when deadWall is empty', () => {
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('man', 1, 3),
      suit('pin', 7, 3),
    ];
    const melds: GameState['melds'][0] = [
      { kind: 'peng', tiles: [suit('pin', 7, 0), suit('pin', 7, 1), suit('pin', 7, 2)] },
    ];
    const withDeadWall = turnState(hand, melds);
    expect(findConcealedGangCandidates(withDeadWall, 0)).toHaveLength(1);
    expect(findPromotedGangCandidates(withDeadWall, 0)).toHaveLength(1);

    const emptyDeadWall = { ...withDeadWall, deadWall: [] };
    expect(findConcealedGangCandidates(emptyDeadWall, 0)).toEqual([]);
    expect(findPromotedGangCandidates(emptyDeadWall, 0)).toEqual([]);
  });
});
