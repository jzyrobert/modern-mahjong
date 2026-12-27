import {
  type Event as EngineEvent,
  emptyState,
  evaluateCustomHand,
  type GameState,
  parseHandNotation,
  type Tile,
} from '@mahjong/game-logic';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { buildYakuMasterySummary } from '../ui/stats/personalStatsHelpers';
import {
  applyHandEventsToStats,
  emptyPersonalStats,
  loadPersonalStats,
  PERSONAL_STATS_HAND_KEYS_STORAGE_KEY,
  PERSONAL_STATS_STORAGE_KEY,
  resolvedHandKey,
  resolvedStateToEvents,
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

/** The event the engine sends when seat 0 self-draws `notation` as South in an East round. */
function wonWith(notation: string): EngineEvent {
  const hand = parseHandNotation(notation);
  if (!hand.ok) throw new Error(hand.error.message);
  const scored = evaluateCustomHand({
    concealed: hand.concealed,
    seatWind: 'S',
    prevailingWind: 'E',
  });
  if (scored.mode !== 'win') throw new Error(`${notation} is not a winning hand`);
  return {
    t: 'won',
    seat: 0,
    from: 0,
    tile: scored.winningTile,
    selfDraw: true,
    faan: scored.faan,
    breakdown: scored.entries,
  };
}

function unlockedPatterns(discoveredYaku: Record<string, number>): Record<string, number> {
  return Object.fromEntries(
    buildYakuMasterySummary(discoveredYaku)
      .entries.filter((entry) => entry.unlocked)
      .map((entry) => [entry.rule.name, entry.count]),
  );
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

  test('dragon, prevailing-wind and seat-wind triplets unlock Yaku Mastery', () => {
    const s = applyHandEventsToStats(emptyPersonalStats(), [wonWith('EEESSSZZZFFF11m')], 0);
    expect(unlockedPatterns(s.discoveredYaku)).toMatchObject({
      // Two dragon triplets in one hand are still one win with the pattern.
      三元牌: 1,
      圈風: 1,
      門風: 1,
    });
  });

  test('saved triplet wins count toward their pattern', () => {
    storage.setItem(
      PERSONAL_STATS_STORAGE_KEY,
      JSON.stringify({
        wins: 6,
        discoveredYaku: { '三元牌 Z': 3, '三元牌 B': 1, '圈風 E': 2, '門風 N': 1, 自摸: 4 },
      }),
    );
    const s = applyHandEventsToStats(loadPersonalStats(), [wonWith('ZZZ234m567p678s11s')], 0);
    expect(unlockedPatterns(s.discoveredYaku)).toMatchObject({
      三元牌: 5,
      圈風: 2,
      門風: 1,
      自摸: 5,
    });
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

  function makeResolvedWin(overrides: Partial<GameState> = {}): GameState {
    return {
      ...emptyState(),
      phase: 'resolved',
      seed: 42,
      prevailingWind: 'E',
      dealer: 0,
      roundStartDealer: 0,
      scoreboard: { 0: 4, 1: -4, 2: 0, 3: 0 },
      lastResult: {
        kind: 'win',
        winner: 0,
        from: 1,
        tile: TILE_1M,
        selfDraw: false,
        faan: 4,
        breakdown: [{ name: '混一色', english: 'Half flush', faan: 3, tiles: [] }],
      },
      ...overrides,
    };
  }

  test('resolvedHandKey and resolvedStateToEvents map only resolved hands with lastResult', () => {
    const active = { ...emptyState(), phase: 'turn' as const };
    expect(resolvedHandKey(active, 'online:http://s:ABCDE')).toBeNull();
    expect(resolvedStateToEvents(active)).toEqual([]);

    const missingResult = { ...emptyState(), phase: 'resolved' as const };
    expect(resolvedHandKey(missingResult, 'online:http://s:ABCDE')).toBeNull();
    expect(resolvedStateToEvents(missingResult)).toEqual([]);

    const win = makeResolvedWin();
    expect(resolvedStateToEvents(win)).toEqual([
      {
        t: 'won',
        seat: 0,
        from: 1,
        tile: TILE_1M,
        selfDraw: false,
        faan: 4,
        breakdown: [{ name: '混一色', english: 'Half flush', faan: 3, tiles: [] }],
      },
    ]);
    expect(resolvedHandKey(win, 'online:http://s:ABCDE')).toBe(
      resolvedHandKey(win, 'online:http://s:ABCDE'),
    );
    expect(resolvedHandKey(win, 'online:http://s:ABCDE')).not.toBe(
      resolvedHandKey(win, 'online:http://s:WXYZ9'),
    );
    expect(resolvedHandKey(win, 'solo')).not.toBe(resolvedHandKey({ ...win, seed: 43 }, 'solo'));
    expect(resolvedHandKey(win, 'solo')).not.toBe(
      resolvedHandKey({ ...win, prevailingWind: 'S' }, 'solo'),
    );
    expect(resolvedHandKey(win, 'solo')).not.toBe(resolvedHandKey({ ...win, dealer: 1 }, 'solo'));
    expect(resolvedHandKey(win, 'solo')).not.toBe(
      resolvedHandKey({ ...win, scoreboard: { 0: 8, 1: -8, 2: 0, 3: 0 } }, 'solo'),
    );

    const draw: GameState = {
      ...emptyState(),
      phase: 'resolved',
      seed: 44,
      lastResult: { kind: 'draw', reason: 'wall-empty' },
    };
    expect(resolvedStateToEvents(draw)).toEqual([{ t: 'drawn-game', reason: 'wall-empty' }]);
    expect(resolvedHandKey(draw, 'solo')).not.toBe(resolvedHandKey(win, 'solo'));
  });

  test('dedupes resolved hands across delta, reconnect state, and storage reloads', () => {
    const scope = 'online:http://server.test:ABCDE';
    const winState = makeResolvedWin();
    const winEvents = resolvedStateToEvents(winState);
    const key = resolvedHandKey(winState, scope);

    // Recorded via delta first; subsequent reconnect state must not double-count.
    usePersonalStats.getState().recordEvents(winEvents, 0, key);
    usePersonalStats.getState().recordResolvedState(winState, 0, scope);
    expect(usePersonalStats.getState().stats.handsPlayed).toBe(1);
    expect(usePersonalStats.getState().stats.wins).toBe(1);
    expect(usePersonalStats.getState().stats.totalFaan).toBe(4);

    // Simulate reload: persisted hand keys keep the same resolved state deduped.
    usePersonalStats.setState({ stats: emptyPersonalStats(), recordedHandKeys: [] });
    usePersonalStats.getState().reload();
    usePersonalStats.getState().recordResolvedState(winState, 0, scope);
    expect(usePersonalStats.getState().stats.handsPlayed).toBe(1);

    // Reverse order: missed hand recovered via state first, then late delta must not double-count.
    const drawState: GameState = {
      ...emptyState(),
      phase: 'resolved',
      seed: 43,
      lastResult: { kind: 'draw', reason: 'wall-empty' },
    };
    const drawKey = resolvedHandKey(drawState, scope);
    usePersonalStats.getState().recordResolvedState(drawState, 0, scope);
    usePersonalStats.getState().recordResolvedState(drawState, 0, scope);
    usePersonalStats.getState().recordEvents(resolvedStateToEvents(drawState), 0, drawKey);
    expect(usePersonalStats.getState().stats.handsPlayed).toBe(2);
    expect(usePersonalStats.getState().stats.draws).toBe(1);

    // Same seed/result in a different room counts independently.
    usePersonalStats.getState().recordResolvedState(winState, 0, 'online:http://server.test:WXYZ9');
    expect(usePersonalStats.getState().stats.handsPlayed).toBe(3);
    expect(usePersonalStats.getState().stats.wins).toBe(2);
  });

  test('ignores spectators without consuming dedupe key and clears keys on resetStats', () => {
    const scope = 'online:http://server.test:ABCDE';
    const winState = makeResolvedWin();

    usePersonalStats.getState().recordResolvedState(winState, 'spectator', scope);
    expect(usePersonalStats.getState().stats.handsPlayed).toBe(0);
    expect(usePersonalStats.getState().recordedHandKeys).toEqual([]);

    usePersonalStats.getState().recordResolvedState(winState, 0, scope);
    expect(usePersonalStats.getState().stats.handsPlayed).toBe(1);

    usePersonalStats.getState().resetStats();
    expect(usePersonalStats.getState().recordedHandKeys).toEqual([]);
    expect(storage.getItem(PERSONAL_STATS_HAND_KEYS_STORAGE_KEY)).toBeNull();

    usePersonalStats.getState().recordResolvedState(winState, 0, scope);
    expect(usePersonalStats.getState().stats.handsPlayed).toBe(1);
  });

  test('bounds persisted hand keys and recovers from corrupt storage', () => {
    storage.setItem(PERSONAL_STATS_HAND_KEYS_STORAGE_KEY, '{bad json');
    usePersonalStats.getState().reload();
    expect(usePersonalStats.getState().recordedHandKeys).toEqual([]);

    storage.setItem(PERSONAL_STATS_HAND_KEYS_STORAGE_KEY, JSON.stringify([42, '', 'ok']));
    usePersonalStats.getState().reload();
    expect(usePersonalStats.getState().recordedHandKeys).toEqual(['ok']);

    usePersonalStats.getState().resetStats();
    for (let seed = 1; seed <= 70; seed++) {
      usePersonalStats.getState().recordResolvedState(
        {
          ...emptyState(),
          phase: 'resolved',
          seed,
          lastResult: { kind: 'draw', reason: 'wall-empty' },
        },
        0,
        'solo',
      );
    }
    expect(usePersonalStats.getState().stats.draws).toBe(70);
    expect(usePersonalStats.getState().recordedHandKeys).toHaveLength(64);
    expect(usePersonalStats.getState().recordedHandKeys[0]).toBe(
      resolvedHandKey(
        {
          ...emptyState(),
          phase: 'resolved',
          seed: 7,
          lastResult: { kind: 'draw', reason: 'wall-empty' },
        },
        'solo',
      ),
    );
  });
});
