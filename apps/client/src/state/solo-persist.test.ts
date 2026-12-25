import { type GameState, type HandResult, emptyState } from '@mahjong/game-logic';
import { emptyMatchStats } from '@mahjong/match-session';
import { beforeEach, describe, expect, it } from 'vitest';
import { type SoloSnapshot, readUnfinishedSolo, saveSoloSnapshot } from './solo-persist';

const rules = { ...emptyState().rules, matchLength: 'east' as const };

function save(
  state: Partial<GameState>,
  results: Pick<SoloSnapshot, 'matchStats'> = { matchStats: emptyMatchStats() },
): void {
  const lobby = { players: [], host: null, rules };
  saveSoloSnapshot({ state: { ...emptyState(rules), ...state }, lobby, you: 0, ...results });
}

describe('the solo match the lobby offers to resume', () => {
  beforeEach(() => localStorage.clear());

  it('is one with a hand in play or another hand to come', () => {
    expect(readUnfinishedSolo()).toBeNull();
    save({ phase: 'turn', seed: 7 });
    expect(readUnfinishedSolo()?.state.seed).toBe(7);
    save({ phase: 'resolved', lastResult: { kind: 'draw', reason: 'wall-empty' } });
    expect(readUnfinishedSolo()).not.toBeNull();
  });

  it('is not a waiting room or a match that is over', () => {
    save({ phase: 'waiting' });
    expect(readUnfinishedSolo()).toBeNull();
    const lastResult: HandResult = {
      kind: 'win',
      winner: 1,
      from: 3,
      tile: { kind: 'suit', suit: 'man', rank: 1, copy: 0 },
      selfDraw: false,
      faan: 3,
      breakdown: [],
    };
    save({
      phase: 'resolved',
      dealer: 3,
      roundStartDealer: 0,
      lastResult,
    });
    expect(readUnfinishedSolo()).toBeNull();
  });

  it('is not one saved by an app version that saved lessons too', () => {
    save({ phase: 'turn' }, {});
    expect(readUnfinishedSolo()).toBeNull();
  });
});
