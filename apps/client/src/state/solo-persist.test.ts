import { emptyState, type GameState, type HandResult } from '@mahjong/game-logic';
import * as matchSession from '@mahjong/match-session';
import { emptyMatchStats } from '@mahjong/match-session';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeStorage } from '../safeStorage';
import {
  clearSoloSnapshot,
  readSoloSnapshot,
  readUnfinishedSolo,
  type SoloSnapshot,
  saveSoloSnapshot,
  subscribeSoloSnapshot,
} from './solo-persist';

const STORAGE_KEY = 'mj.activeMatch.solo.v1';
const rules = { ...emptyState().rules, matchLength: 'east' as const };

function makeSnapshot(
  state: Partial<GameState> = { phase: 'turn', seed: 7 },
  extra: Partial<Omit<SoloSnapshot, 'version' | 'state'>> = {},
): Omit<SoloSnapshot, 'version'> {
  return {
    state: { ...emptyState(rules), ...state },
    lobby: { players: [], host: null, rules },
    you: 0,
    matchStats: emptyMatchStats(),
    ...extra,
  };
}

function save(
  state: Partial<GameState>,
  results: Pick<SoloSnapshot, 'matchStats'> = { matchStats: emptyMatchStats() },
): void {
  const lobby = { players: [], host: null, rules };
  saveSoloSnapshot({ state: { ...emptyState(rules), ...state }, lobby, you: 0, ...results });
}

function finishedEastState(): Partial<GameState> {
  const lastResult: HandResult = {
    kind: 'win',
    winner: 1,
    from: 3,
    tile: { kind: 'suit', suit: 'man', rank: 1, copy: 0 },
    selfDraw: false,
    faan: 3,
    breakdown: [],
  };
  return {
    phase: 'resolved',
    dealer: 3,
    roundStartDealer: 0,
    lastResult,
  };
}

function writeRawSnapshot(mutator: (raw: Record<string, unknown>) => void): void {
  const payload = JSON.parse(JSON.stringify({ version: 1, ...makeSnapshot() })) as Record<
    string,
    unknown
  >;
  mutator(payload);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

describe('the solo match the lobby offers to resume', () => {
  beforeEach(() => {
    clearSoloSnapshot();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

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
    save(finishedEastState());
    expect(readUnfinishedSolo()).toBeNull();
  });

  it('is not one saved by an app version that saved lessons too', () => {
    save({ phase: 'turn' }, {});
    expect(readUnfinishedSolo()).toBeNull();
  });

  it('accepts valid snapshots with seated bots including strong skill', () => {
    const snap = makeSnapshot(
      {
        phase: 'turn',
        seed: 42,
        hands: {
          0: [{ kind: 'suit', suit: 'man', rank: 1, copy: 0 }],
          1: [{ kind: 'honor', honor: 'Z', copy: 1 }],
          2: [],
          3: [],
        },
        melds: {
          0: [
            {
              kind: 'peng',
              from: 2,
              tiles: [
                { kind: 'honor', honor: 'E', copy: 0 },
                { kind: 'honor', honor: 'E', copy: 1 },
                { kind: 'honor', honor: 'E', copy: 2 },
              ],
            },
          ],
          1: [],
          2: [],
          3: [],
        },
        discards: { 0: [], 1: [], 2: [], 3: [] },
        discardOrder: [{ tile: { kind: 'suit', suit: 'pin', rank: 5, copy: 2 }, from: 1 }],
        lastDiscard: { tile: { kind: 'suit', suit: 'pin', rank: 5, copy: 2 }, from: 1 },
        openingRolls: { dice: { 0: [2, 5] }, breakPosition: 7, fullRoll: false },
      },
      {
        lobby: {
          host: 'p0',
          rules,
          players: [
            { playerId: 'p0', displayName: 'You', seat: 0, connected: true, isBot: false },
            {
              playerId: 'b1',
              displayName: 'Mei',
              seat: 1,
              connected: true,
              isBot: true,
              botKind: 'strong' as 'simple',
            },
          ],
        },
      },
    );
    saveSoloSnapshot(snap);
    expect(readSoloSnapshot()).toEqual({ version: 1, ...snap });
    expect(readUnfinishedSolo()?.state.seed).toBe(42);
  });

  it('allows omitted matchStats in readSoloSnapshot for legacy match reloads', () => {
    save({ phase: 'turn', seed: 11 }, {});
    expect(readSoloSnapshot()?.state.seed).toBe(11);
    expect(readUnfinishedSolo()).toBeNull();
  });
});

describe('readSoloSnapshot structural validation', () => {
  beforeEach(() => {
    clearSoloSnapshot();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each<[string, () => void]>([
    ['unparseable JSON', () => localStorage.setItem(STORAGE_KEY, '{not-json')],
    [
      'wrong version',
      () =>
        writeRawSnapshot((p) => {
          p.version = 2;
        }),
    ],
    [
      'you !== 0 (seat 1)',
      () =>
        writeRawSnapshot((p) => {
          p.you = 1;
        }),
    ],
    [
      'you !== 0 (spectator)',
      () =>
        writeRawSnapshot((p) => {
          p.you = 'spectator';
        }),
    ],
    [
      'invalid state.phase',
      () =>
        writeRawSnapshot((p) => {
          (p.state as Record<string, unknown>).phase = 'bogus';
        }),
    ],
    [
      'corrupt state.rules.matchLength',
      () =>
        writeRawSnapshot((p) => {
          const r = (p.state as Record<string, unknown>).rules as Record<string, unknown>;
          r.matchLength = 'infinite';
        }),
    ],
    [
      'corrupt state.rules.turnTimeoutMs (negative)',
      () =>
        writeRawSnapshot((p) => {
          const r = (p.state as Record<string, unknown>).rules as Record<string, unknown>;
          r.turnTimeoutMs = -100;
        }),
    ],
    [
      'corrupt state.rules.turnTimeoutMs (string)',
      () =>
        writeRawSnapshot((p) => {
          const r = (p.state as Record<string, unknown>).rules as Record<string, unknown>;
          r.turnTimeoutMs = '30000';
        }),
    ],
    [
      'missing state.rules',
      () =>
        writeRawSnapshot((p) => {
          (p.state as Record<string, unknown>).rules = null;
        }),
    ],
    [
      'corrupt state.hands missing seat 3',
      () =>
        writeRawSnapshot((p) => {
          (p.state as Record<string, unknown>).hands = { 0: [], 1: [], 2: [] };
        }),
    ],
    [
      'corrupt state.hands as array instead of 4-seat record',
      () =>
        writeRawSnapshot((p) => {
          (p.state as Record<string, unknown>).hands = [[], [], [], []];
        }),
    ],
    [
      'corrupt state.melds entry',
      () =>
        writeRawSnapshot((p) => {
          (p.state as Record<string, unknown>).melds = {
            0: [{ kind: 'bad' }],
            1: [],
            2: [],
            3: [],
          };
        }),
    ],
    [
      'corrupt state.discards seat entry',
      () =>
        writeRawSnapshot((p) => {
          (p.state as Record<string, unknown>).discards = { 0: 'nope', 1: [], 2: [], 3: [] };
        }),
    ],
    [
      'corrupt state.scoreboard missing seat 2',
      () =>
        writeRawSnapshot((p) => {
          (p.state as Record<string, unknown>).scoreboard = { 0: 0, 1: 0, 3: 0 };
        }),
    ],
    [
      'corrupt state.scoreboard non-number value',
      () =>
        writeRawSnapshot((p) => {
          (p.state as Record<string, unknown>).scoreboard = { 0: 0, 1: '10', 2: 0, 3: 0 };
        }),
    ],
    [
      'corrupt state.lastResult',
      () =>
        writeRawSnapshot((p) => {
          (p.state as Record<string, unknown>).lastResult = { kind: 'win', winner: 9 };
        }),
    ],
    [
      'corrupt lobby.players (not an array)',
      () =>
        writeRawSnapshot((p) => {
          (p.lobby as Record<string, unknown>).players = { 0: 'bad' };
        }),
    ],
    [
      'corrupt lobby.players entry missing displayName',
      () =>
        writeRawSnapshot((p) => {
          (p.lobby as Record<string, unknown>).players = [
            { playerId: 'p0', seat: 0, connected: true, isBot: false },
          ];
        }),
    ],
    [
      'corrupt lobby.players entry invalid botKind',
      () =>
        writeRawSnapshot((p) => {
          (p.lobby as Record<string, unknown>).players = [
            {
              playerId: 'b1',
              displayName: 'Bot',
              seat: 1,
              connected: true,
              isBot: true,
              botKind: 'grandmaster',
            },
          ];
        }),
    ],
    [
      'corrupt lobby.rules',
      () =>
        writeRawSnapshot((p) => {
          (p.lobby as Record<string, unknown>).rules = { faanMin: 99 };
        }),
    ],
    [
      'corrupt matchStats missing wins seat',
      () =>
        writeRawSnapshot((p) => {
          p.matchStats = {
            totalHands: 1,
            draws: 0,
            wins: { 0: 1, 1: 0, 2: 0 },
            selfDrawWins: { 0: 0, 1: 0, 2: 0, 3: 0 },
            highestFaan: { 0: 3, 1: 0, 2: 0, 3: 0 },
          };
        }),
    ],
    [
      'corrupt matchStats negative totalHands',
      () =>
        writeRawSnapshot((p) => {
          p.matchStats = { ...emptyMatchStats(), totalHands: -1 };
        }),
    ],
  ])('clears storage, notifies subscribers, and returns null for %s', (_label, seedCorrupt) => {
    seedCorrupt();
    const listener = vi.fn();
    const unsub = subscribeSoloSnapshot(listener);
    expect(readSoloSnapshot()).toBeNull();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('catches isMatchComplete errors in readUnfinishedSolo and clears storage', () => {
    save({ phase: 'turn', seed: 9 });
    vi.spyOn(matchSession, 'isMatchComplete').mockImplementation(() => {
      throw new Error('corrupt round state');
    });
    const listener = vi.fn();
    const unsub = subscribeSoloSnapshot(listener);
    expect(readUnfinishedSolo()).toBeNull();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('does not recurse infinitely if removeItem is a no-op on corrupt storage', () => {
    localStorage.setItem(STORAGE_KEY, '{corrupt');
    vi.spyOn(safeStorage, 'removeItem').mockImplementation(() => {});
    let reads = 0;
    const unsub = subscribeSoloSnapshot(() => {
      reads += 1;
      readSoloSnapshot();
    });
    expect(readSoloSnapshot()).toBeNull();
    expect(reads).toBe(1);
    unsub();
  });
});

describe('saveSoloSnapshot QuotaExceededError rollback and subscriptions', () => {
  beforeEach(() => {
    clearSoloSnapshot();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('removes a stale earlier snapshot when setItem hits QuotaExceededError so reload cannot resurrect it', async () => {
    save({ phase: 'turn', seed: 1 });
    expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();

    const removeSpy = vi.spyOn(safeStorage, 'removeItem');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    const listener = vi.fn();
    const unsub = subscribeSoloSnapshot(listener);

    save(finishedEastState());

    expect(removeSpy).toHaveBeenCalledWith(STORAGE_KEY);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(safeStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(readUnfinishedSolo()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();

    // Simulate a full page reload (fresh module instance, no in-memory fallback).
    vi.resetModules();
    const reloaded = await import('./solo-persist');
    expect(reloaded.readSoloSnapshot()).toBeNull();
    expect(reloaded.readUnfinishedSolo()).toBeNull();
  });

  it('removes stale snapshot and notifies listeners if JSON.stringify throws', () => {
    save({ phase: 'turn', seed: 3 });
    const listener = vi.fn();
    const unsub = subscribeSoloSnapshot(listener);

    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const badSnap = makeSnapshot({ seed: 4 });
    (badSnap.lobby as unknown as Record<string, unknown>).circular = circular;

    expect(() => saveSoloSnapshot(badSnap)).not.toThrow();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(readSoloSnapshot()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('notifies subscribers on save and clear, and stops after unsubscribe', () => {
    const listener = vi.fn();
    const unsub = subscribeSoloSnapshot(listener);

    save({ phase: 'turn', seed: 5 });
    expect(listener).toHaveBeenCalledTimes(1);

    // Reading valid data or empty storage must not notify.
    expect(readSoloSnapshot()?.state.seed).toBe(5);
    expect(listener).toHaveBeenCalledTimes(1);

    clearSoloSnapshot();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(readSoloSnapshot()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(2);

    unsub();
    save({ phase: 'turn', seed: 6 });
    clearSoloSnapshot();
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
