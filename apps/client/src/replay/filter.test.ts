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
    localDisplayName: 'Alice',
    localSeat: 0,
    players: {
      0: { displayName: 'Alice', isBot: false },
      1: { displayName: 'Aiko', isBot: true },
      2: { displayName: 'Bao', isBot: true },
      3: { displayName: 'Dao', isBot: true },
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
        0: { displayName: 'Alice', isBot: false },
        1: { displayName: 'Marcus', isBot: false },
        2: { displayName: 'Bao', isBot: true },
        3: { displayName: 'Dao', isBot: true },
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

  test('saved filter excludes 0-hand aborted stubs even when they have a room code', () => {
    const withStub: ReplayHeader[] = [
      ...headers,
      makeHeader({
        id: 'aborted-solo',
        matchCode: 'SOLO',
        joinKind: 'solo',
        handsPlayed: 0,
        finalScoreboard: { 0: 0, 1: 0, 2: 0, 3: 0 },
      }),
      makeHeader({
        id: 'aborted-online',
        matchCode: 'ABRT1',
        joinKind: 'online',
        handsPlayed: 0,
        finalScoreboard: { 0: 0, 1: 0, 2: 0, 3: 0 },
      }),
    ];

    expect(filterReplayHeaders(withStub, 'all', '').map((h) => h.id)).toEqual([
      'win-solo',
      'loss-online',
      'draw-lan',
      'aborted-solo',
      'aborted-online',
    ]);
    expect(filterReplayHeaders(withStub, 'saved', '').map((h) => h.id)).toEqual([
      'win-solo',
      'loss-online',
      'draw-lan',
    ]);
    expect(filterReplayHeaders(withStub, 'saved', 'abrt1')).toEqual([]);
  });
});
