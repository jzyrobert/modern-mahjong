import { DEFAULT_RULES } from '@mahjong/game-logic';
import { describe, expect, test } from 'vitest';
import { filterReplayHeaders } from './filter';
import type { ReplayHeader } from './types';

function makeHeader(overrides: Partial<ReplayHeader>): ReplayHeader {
  return {
    id: 'h1',
    matchCode: 'HKMNP',
    joinKind: 'solo',
    startedAt: 1_700_000_000_000,
    endedAt: 1_700_000_060_000,
    durationMs: 60_000,
    handsPlayed: 2,
    engineVersion: '1',
    localPlayerId: 'p0',
    localDisplayName: 'Alice',
    localSeat: 0,
    players: {
      0: { playerId: 'p0', displayName: 'Alice', isBot: false },
      1: { playerId: 'b1', displayName: 'Aiko', isBot: true },
      2: { playerId: 'b2', displayName: 'Bao', isBot: true },
      3: { playerId: 'b3', displayName: 'Dao', isBot: true },
    },
    finalScoreboard: { 0: 6, 1: 0, 2: 0, 3: 0 },
    rules: DEFAULT_RULES,
    ...overrides,
  };
}

describe('replay/filter', () => {
  const headers: ReplayHeader[] = [
    makeHeader({
      id: 'win-solo',
      matchCode: 'SOLO',
      joinKind: 'solo',
      finalScoreboard: { 0: 8, 1: 0, 2: 0, 3: 0 },
    }),
    makeHeader({
      id: 'loss-online',
      matchCode: 'WXYZ9',
      joinKind: 'online',
      players: {
        0: { playerId: 'p0', displayName: 'Alice', isBot: false },
        1: { playerId: 'p1', displayName: 'Marcus', isBot: false },
        2: { playerId: 'b2', displayName: 'Bao', isBot: true },
        3: { playerId: 'b3', displayName: 'Dao', isBot: true },
      },
      finalScoreboard: { 0: 2, 1: 10, 2: 0, 3: 0 },
    }),
    makeHeader({
      id: 'draw-lan',
      matchCode: 'ABCD2',
      joinKind: 'lan',
      finalScoreboard: { 0: 0, 1: 0, 2: 0, 3: 0 },
    }),
  ];

  test('filters by All, Wins, Draws, and Saved', () => {
    expect(filterReplayHeaders(headers, 'all', '').map((h) => h.id)).toEqual([
      'win-solo',
      'loss-online',
      'draw-lan',
    ]);
    expect(filterReplayHeaders(headers, 'wins', '').map((h) => h.id)).toEqual(['win-solo']);
    expect(filterReplayHeaders(headers, 'draws', '').map((h) => h.id)).toEqual(['draw-lan']);
    expect(filterReplayHeaders(headers, 'saved', '').map((h) => h.id)).toEqual([
      'win-solo',
      'loss-online',
      'draw-lan',
    ]);
  });

  test('searches by player name, room code, and mode (case-insensitive)', () => {
    expect(filterReplayHeaders(headers, 'all', 'marcus').map((h) => h.id)).toEqual(['loss-online']);
    expect(filterReplayHeaders(headers, 'all', 'abcd2').map((h) => h.id)).toEqual(['draw-lan']);
    expect(filterReplayHeaders(headers, 'all', 'ONLINE').map((h) => h.id)).toEqual(['loss-online']);
    expect(filterReplayHeaders(headers, 'wins', 'marcus')).toEqual([]);
  });
});
