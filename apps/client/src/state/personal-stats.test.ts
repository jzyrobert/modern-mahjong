import type { Event as EngineEvent, Tile } from '@mahjong/game-logic';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  PERSONAL_STATS_STORAGE_KEY,
  applyHandEventsToStats,
  emptyPersonalStats,
  loadPersonalStats,
  usePersonalStats,
} from './personal-stats';

const TILE_1M: Tile = { kind: 'suit', suit: 'man', rank: 1, copy: 0 };

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => Array.from(data.keys())[i] ?? null,
    removeItem: (k) => {
      data.delete(k);
    },
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
}

describe('personal-stats', () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);
    usePersonalStats.getState().resetStats();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('records wins, self-draws, faan high/total, streaks, and yaku checklist', () => {
    let s = emptyPersonalStats();
    const win1: EngineEvent[] = [
      {
        t: 'won',
        seat: 0,
        from: 0,
        tile: TILE_1M,
        selfDraw: true,
        faan: 4,
        breakdown: [
          { name: '自摸', english: 'Self-draw', faan: 1, tiles: [] },
          { name: '混一色', english: 'Half flush', faan: 3, tiles: [] },
        ],
      },
    ];
    s = applyHandEventsToStats(s, win1, 0, 1000);
    expect(s.handsPlayed).toBe(1);
    expect(s.wins).toBe(1);
    expect(s.selfDrawWins).toBe(1);
    expect(s.highestFaan).toBe(4);
    expect(s.totalFaan).toBe(4);
    expect(s.currentStreak).toBe(1);
    expect(s.bestStreak).toBe(1);
    expect(s.discoveredYaku).toEqual({ 自摸: 1, 混一色: 1 });

    // Drawn hand increments handsPlayed & draws without breaking win streak.
    s = applyHandEventsToStats(s, [{ t: 'drawn-game', reason: 'wall-empty' }], 0, 2000);
    expect(s.handsPlayed).toBe(2);
    expect(s.draws).toBe(1);
    expect(s.currentStreak).toBe(1);

    // Second win builds streak and tracks highest faan.
    s = applyHandEventsToStats(
      s,
      [
        {
          t: 'won',
          seat: 0,
          from: 2,
          tile: TILE_1M,
          selfDraw: false,
          faan: 7,
          breakdown: [{ name: '清一色', english: 'Full flush', faan: 7, tiles: [] }],
        },
      ],
      0,
      3000,
    );
    expect(s.wins).toBe(2);
    expect(s.selfDrawWins).toBe(1);
    expect(s.highestFaan).toBe(7);
    expect(s.totalFaan).toBe(11);
    expect(s.currentStreak).toBe(2);
    expect(s.bestStreak).toBe(2);

    // Opponent win resets currentStreak while preserving bestStreak.
    s = applyHandEventsToStats(
      s,
      [
        {
          t: 'won',
          seat: 1,
          from: 0,
          tile: TILE_1M,
          selfDraw: false,
          faan: 3,
          breakdown: [{ name: '對對和', english: 'All triplets', faan: 3, tiles: [] }],
        },
      ],
      0,
      4000,
    );
    expect(s.handsPlayed).toBe(4);
    expect(s.losses).toBe(1);
    expect(s.currentStreak).toBe(0);
    expect(s.bestStreak).toBe(2);
    // Opponent's yaku must not unlock our yaku checklist.
    expect(s.discoveredYaku.對對和).toBeUndefined();
  });

  test('ignores spectator events and non-ending events', () => {
    const s = emptyPersonalStats();
    expect(
      applyHandEventsToStats(s, [{ t: 'drawn-game', reason: 'wall-empty' }], 'spectator'),
    ).toBe(s);
    expect(applyHandEventsToStats(s, [{ t: 'handStarted', seed: 1 }], 0)).toBe(s);
  });

  test('recovers cleanly from corrupt or partial localStorage payloads', () => {
    storage.setItem(PERSONAL_STATS_STORAGE_KEY, '{corrupt json');
    expect(loadPersonalStats()).toEqual(emptyPersonalStats());

    storage.setItem(
      PERSONAL_STATS_STORAGE_KEY,
      JSON.stringify({
        handsPlayed: -5,
        wins: 3,
        discoveredYaku: { 自摸: 2, bad: -1, zero: 0 },
      }),
    );
    const loaded = loadPersonalStats();
    expect(loaded.handsPlayed).toBe(0);
    expect(loaded.wins).toBe(3);
    expect(loaded.discoveredYaku).toEqual({ 自摸: 2 });
  });

  test('zustand store persists and resets cleanly', () => {
    usePersonalStats.getState().recordEvents([{ t: 'drawn-game', reason: 'wall-empty' }], 0);
    expect(usePersonalStats.getState().stats.draws).toBe(1);
    expect(loadPersonalStats().draws).toBe(1);

    usePersonalStats.getState().resetStats();
    expect(usePersonalStats.getState().stats.draws).toBe(0);
    expect(loadPersonalStats().draws).toBe(0);
  });
});
