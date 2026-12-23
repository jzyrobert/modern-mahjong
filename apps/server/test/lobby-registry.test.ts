import {
  type LobbySummary,
  isValidMatchCode,
  lobbyAggregateSchema,
  lobbyRoomPreviewResponseSchema,
  lobbySummarySchema,
} from '@mahjong/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LobbyRegistry, MAX_LOBBIES, STALE_MS } from '../src/LobbyRegistry.js';

function createBackingState(initialEntries: Record<string, unknown> = {}) {
  const map = new Map<string, unknown>(Object.entries(initialEntries));
  const state = {
    storage: {
      async get<T>(key: string): Promise<T | undefined> {
        return map.get(key) as T | undefined;
      },
      async put(key: string, value: unknown): Promise<void> {
        map.set(key, value);
      },
      async delete(key: string | string[]): Promise<boolean | number> {
        if (Array.isArray(key)) {
          let count = 0;
          for (const k of key) if (map.delete(k)) count++;
          return count;
        }
        return map.delete(key);
      },
      async list<T>(): Promise<Map<string, T>> {
        return new Map(map as Map<string, T>);
      },
    },
    blockConcurrencyWhile(fn: () => Promise<void>) {
      return fn();
    },
  } as unknown as DurableObjectState;
  return { state, map };
}

function makeLobby(code: string, overrides: Partial<LobbySummary> = {}): LobbySummary {
  const base: LobbySummary = {
    code,
    hostName: `Host-${code}`,
    humanCount: 1,
    botCount: 0,
    totalSeats: 4,
    isInProgress: false,
    viewers: 0,
    matchLength: 'endless',
    payoutMode: 'linear',
    extendedYaku: false,
    rules: {
      faanMin: 0,
      allowSevenPairs: true,
      allowThirteenOrphans: true,
      turnTimeoutMs: 0,
      claimWindowMs: 3000,
    },
  };
  return {
    ...base,
    ...overrides,
    rules: { ...base.rules, ...(overrides.rules ?? {}) },
  };
}

function postJson(path: string, body: unknown): Request {
  return new Request(`http://internal${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('LobbyRegistry 500-room capacity & concurrency stress suite', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('evicts stale entries before fresh entries when crossing MAX_LOBBIES (500) and keeps storage in sync', async () => {
    vi.useFakeTimers();
    const t0 = 10_000_000;
    const staleCount = 60;
    const freshCount = MAX_LOBBIES - staleCount; // 440

    const initial: Record<string, unknown> = {};
    for (let i = 0; i < staleCount; i++) {
      const code = `S${String(i).padStart(4, '0')}`;
      initial[code] = {
        summary: makeLobby(code, { humanCount: 1, viewers: 2 }),
        updatedAt: t0 - STALE_MS - 1_000 - i,
      };
    }
    for (let i = 0; i < freshCount; i++) {
      const code = `F${String(i).padStart(4, '0')}`;
      initial[code] = {
        summary: makeLobby(code, { humanCount: 2, viewers: 1 }),
        updatedAt: t0 - 10_000 + i,
      };
    }

    vi.setSystemTime(t0);
    const { state, map } = createBackingState(initial);
    const registry = new LobbyRegistry(state);
    await Promise.resolve();

    // Register 25 new rooms -> crosses 500, triggers evictStale (drops all 60 stale), keeps all 440 fresh + 25 new = 465!
    for (let i = 0; i < 25; i++) {
      const code = `N${String(i).padStart(4, '0')}`;
      const res = await registry.fetch(postJson('/register', { code, summary: makeLobby(code) }));
      expect(res.status).toBe(200);
    }

    const listData = (await (await registry.fetch(new Request('http://internal/list'))).json()) as {
      lobbies: LobbySummary[];
    };
    expect(listData.lobbies).toHaveLength(freshCount + 25);
    expect(map.size).toBe(freshCount + 25);
    expect(listData.lobbies.some((l) => l.code.startsWith('S'))).toBe(false);
    expect(listData.lobbies.filter((l) => l.code.startsWith('F'))).toHaveLength(freshCount);
    expect(listData.lobbies.filter((l) => l.code.startsWith('N'))).toHaveLength(25);
  });

  it('enforces MAX_LOBBIES (500) cap by evicting the oldest fresh rooms first', async () => {
    vi.useFakeTimers();
    const baseTime = 20_000_000;
    const { state, map } = createBackingState();
    const registry = new LobbyRegistry(state);
    await Promise.resolve();

    const overflow = 35;
    for (let i = 0; i < MAX_LOBBIES + overflow; i++) {
      vi.setSystemTime(baseTime + i * 10);
      const code = `C${String(i).padStart(4, '0')}`;
      const res = await registry.fetch(postJson('/register', { code, summary: makeLobby(code) }));
      expect(res.status).toBe(200);
    }

    const listData = (await (await registry.fetch(new Request('http://internal/list'))).json()) as {
      lobbies: LobbySummary[];
    };
    expect(listData.lobbies).toHaveLength(MAX_LOBBIES);
    expect(map.size).toBe(MAX_LOBBIES);

    const remainingCodes = new Set(listData.lobbies.map((l) => l.code));
    // The 35 oldest entries (C0000..C0034) must have been evicted.
    for (let i = 0; i < overflow; i++) {
      expect(remainingCodes.has(`C${String(i).padStart(4, '0')}`)).toBe(false);
    }
    // The newest 500 entries (C0035..C0534) must all be retained.
    for (let i = overflow; i < MAX_LOBBIES + overflow; i++) {
      expect(remainingCodes.has(`C${String(i).padStart(4, '0')}`)).toBe(true);
    }
  });

  it('rejects malformed /register, /unregister, /list filter, and /quick-match inputs with 400', async () => {
    const { state } = createBackingState();
    const registry = new LobbyRegistry(state);
    await Promise.resolve();

    const badRequests = [
      new Request('http://internal/register', { method: 'POST', body: '{not-json' }),
      postJson('/register', { code: '', summary: makeLobby('EMPTY') }),
      postJson('/register', { code: 'A'.repeat(17), summary: makeLobby('LONG1') }),
      postJson('/register', { code: 'ARR01', summary: [] }),
      postJson('/register', { code: 'NUL01', summary: null }),
      new Request('http://internal/unregister', { method: 'POST', body: 'broken' }),
      postJson('/unregister', { code: '' }),
      postJson('/unregister', { code: 12345 }),
      new Request('http://internal/list?faanMin=2'),
      new Request('http://internal/list?hasOpenSeat=maybe'),
      new Request('http://internal/list?phase=resolved'),
      new Request('http://internal/list?matchLength=south'),
      new Request('http://internal/quick-match', { method: 'POST', body: '{bad' }),
      postJson('/quick-match', { faanMin: 9 }),
    ];

    for (const req of badRequests) {
      const res = await registry.fetch(req);
      expect(res.status, `${req.method} ${req.url}`).toBe(400);
    }

    const notFound = await registry.fetch(new Request('http://internal/does-not-exist'));
    expect(notFound.status).toBe(404);
  });

  it('maintains exact /list, /summary, and /quick-match consistency under concurrent load at 500-room capacity', async () => {
    vi.useFakeTimers();
    const now = 30_000_000;
    vi.setSystemTime(now);

    const { state, map } = createBackingState();
    const registry = new LobbyRegistry(state);
    await Promise.resolve();

    const faanValues: Array<0 | 1 | 3 | 5> = [0, 1, 3, 5];
    const matchLengths: Array<'endless' | 'east' | 'full'> = ['endless', 'east', 'full'];

    // Seed 500 rooms across all rule/phase/seat/viewer combinations.
    const seedOps: Promise<Response>[] = [];
    for (let i = 0; i < MAX_LOBBIES; i++) {
      const code = `M${String(i).padStart(4, '0')}`;
      const isInProgress = i % 3 === 0;
      const isFullWaiting = !isInProgress && i % 5 === 0;
      const humanCount = isFullWaiting ? 4 : (i % 3) + 1;
      const botCount = isFullWaiting ? 0 : isInProgress ? 4 - humanCount : 0;
      const viewers = i % 4;
      const faanMin = faanValues[i % faanValues.length]!;
      const matchLength = matchLengths[i % matchLengths.length]!;
      seedOps.push(
        registry.fetch(
          postJson('/register', {
            code,
            summary: makeLobby(code, {
              humanCount,
              botCount,
              isInProgress,
              viewers,
              matchLength,
              rules: {
                faanMin,
                allowSevenPairs: true,
                allowThirteenOrphans: true,
                turnTimeoutMs: 0,
                claimWindowMs: 3000,
                matchLength,
              },
            }),
          }),
        ),
      );
    }
    const seedResults = await Promise.all(seedOps);
    expect(seedResults.every((r) => r.status === 200)).toBe(true);

    // Concurrent storm: register 40 extra rooms, unregister 20, run filtered lists, quick-matches, GET & HEAD summary.
    vi.setSystemTime(now + 1_000);
    const stormOps: Promise<Response>[] = [];
    for (let i = 0; i < 40; i++) {
      const code = `X${String(i).padStart(4, '0')}`;
      stormOps.push(
        registry.fetch(
          postJson('/register', {
            code,
            summary: makeLobby(code, {
              humanCount: 2,
              botCount: 0,
              isInProgress: i % 2 === 0,
              viewers: 3,
              matchLength: 'east',
              rules: {
                faanMin: 3,
                allowSevenPairs: true,
                allowThirteenOrphans: true,
                turnTimeoutMs: 0,
                claimWindowMs: 3000,
                matchLength: 'east',
              },
            }),
          }),
        ),
      );
    }
    for (let i = 0; i < 20; i++) {
      stormOps.push(
        registry.fetch(postJson('/unregister', { code: `M${String(i).padStart(4, '0')}` })),
      );
    }
    stormOps.push(
      registry.fetch(
        new Request(
          'http://internal/list?faanMin=3&hasOpenSeat=true&phase=waiting&matchLength=east',
        ),
      ),
      registry.fetch(new Request('http://internal/list?phase=turn')),
      registry.fetch(postJson('/quick-match', { faanMin: 3 })),
      registry.fetch(postJson('/quick-match', {})),
      registry.fetch(new Request('http://internal/summary')),
      registry.fetch(new Request('http://internal/summary', { method: 'HEAD' })),
    );

    const stormResponses = await Promise.all(stormOps);
    for (const res of stormResponses) {
      expect(res.status).toBe(200);
    }

    // Post-storm invariants: cap respected, storage synced, and /summary matches /list mathematically!
    const finalListRes = await registry.fetch(new Request('http://internal/list'));
    const finalList = (await finalListRes.json()) as { lobbies: LobbySummary[] };
    expect(finalList.lobbies.length).toBeLessThanOrEqual(MAX_LOBBIES);
    expect(map.size).toBe(finalList.lobbies.length);

    let expectedOpen = 0;
    let expectedActive = 0;
    let expectedPlayers = 0;
    let expectedViewers = 0;
    for (const lobby of finalList.lobbies) {
      expect(lobbySummarySchema.safeParse(lobby).success).toBe(true);
      expectedPlayers += lobby.humanCount;
      expectedViewers += lobby.viewers ?? 0;
      if (lobby.isInProgress) expectedActive++;
      else if (lobby.humanCount + lobby.botCount < lobby.totalSeats) expectedOpen++;
    }

    const summaryRes = await registry.fetch(new Request('http://internal/summary'));
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.headers.get('Cache-Control')).toBe('public, max-age=5');
    const summary = lobbyAggregateSchema.parse(await summaryRes.json());
    expect(summary).toEqual({
      openLobbies: expectedOpen,
      activeMatches: expectedActive,
      totalPlayers: expectedPlayers,
      totalViewers: expectedViewers,
    });

    // Filtered list honors all 4 filter axes simultaneously.
    const filteredRes = await registry.fetch(
      new Request('http://internal/list?faanMin=3&hasOpenSeat=true&phase=waiting&matchLength=east'),
    );
    expect(filteredRes.headers.get('Cache-Control')).toBe('no-store');
    const filtered = (await filteredRes.json()) as { lobbies: LobbySummary[] };
    expect(filtered.lobbies.length).toBeGreaterThan(0);
    for (const l of filtered.lobbies) {
      expect(l.rules.faanMin).toBe(3);
      expect(l.isInProgress).toBe(false);
      expect(l.humanCount + l.botCount).toBeLessThan(l.totalSeats);
      expect(l.matchLength ?? l.rules.matchLength ?? 'endless').toBe('east');
    }

    // Quick-match returns an open matching room from the active set.
    const qmRes = await registry.fetch(postJson('/quick-match', { faanMin: 3 }));
    const qm = (await qmRes.json()) as { matchCode: string; created: boolean };
    expect(qm.created).toBe(false);
    expect(finalList.lobbies.some((l) => l.code === qm.matchCode && l.rules.faanMin === 3)).toBe(
      true,
    );

    // Cold DO restart over the same storage preserves exact counts and evicts once STALE_MS passes.
    const restarted = new LobbyRegistry(state);
    await Promise.resolve();
    const afterRestart = lobbyAggregateSchema.parse(
      await (await restarted.fetch(new Request('http://internal/summary'))).json(),
    );
    expect(afterRestart).toEqual(summary);

    vi.setSystemTime(now + STALE_MS + 10_000);
    const afterExpiry = lobbyAggregateSchema.parse(
      await (await restarted.fetch(new Request('http://internal/summary'))).json(),
    );
    expect(afterExpiry).toEqual({
      openLobbies: 0,
      activeMatches: 0,
      totalPlayers: 0,
      totalViewers: 0,
    });
    expect(map.size).toBe(0);

    // After full expiry, quick-match allocates a fresh valid 5-char match code.
    const freshQm = (await (
      await restarted.fetch(postJson('/quick-match', { faanMin: 3 }))
    ).json()) as { matchCode: string; created: boolean };
    expect(freshQm.created).toBe(true);
    expect(isValidMatchCode(freshQm.matchCode)).toBe(true);
  });

  it('computes exact /summary counts across empty registry, mixed waiting/full/playing rooms, spectator-only viewers, and post-TTL expiry', async () => {
    vi.useFakeTimers();
    const t0 = 50_000_000;
    vi.setSystemTime(t0);
    const { state } = createBackingState();
    const registry = new LobbyRegistry(state);
    await Promise.resolve();

    // 1. Empty registry -> all zeroes.
    const emptySummary = lobbyAggregateSchema.parse(
      await (await registry.fetch(new Request('http://internal/summary'))).json(),
    );
    expect(emptySummary).toEqual({
      openLobbies: 0,
      activeMatches: 0,
      totalPlayers: 0,
      totalViewers: 0,
    });

    // 2. Register mixed rooms: open waiting (with viewers), full waiting (with viewers),
    //    active match (with viewers), and a 0-human spectator-observed table.
    await registry.fetch(
      postJson('/register', {
        code: 'OPENA',
        summary: makeLobby('OPENA', {
          humanCount: 1,
          botCount: 1,
          isInProgress: false,
          viewers: 2,
        }),
      }),
    );
    await registry.fetch(
      postJson('/register', {
        code: 'FULLW',
        summary: makeLobby('FULLW', {
          humanCount: 3,
          botCount: 1,
          isInProgress: false,
          viewers: 1,
        }),
      }),
    );
    await registry.fetch(
      postJson('/register', {
        code: 'PLAYA',
        summary: makeLobby('PLAYA', { humanCount: 2, botCount: 2, isInProgress: true, viewers: 5 }),
      }),
    );
    await registry.fetch(
      postJson('/register', {
        code: 'SPECO',
        summary: makeLobby('SPECO', { humanCount: 0, botCount: 4, isInProgress: true, viewers: 3 }),
      }),
    );

    const mixedSummary = lobbyAggregateSchema.parse(
      await (await registry.fetch(new Request('http://internal/summary'))).json(),
    );
    expect(mixedSummary).toEqual({
      openLobbies: 1, // OPENA only (FULLW has 4/4 seats; PLAYA & SPECO are inProgress)
      activeMatches: 2, // PLAYA + SPECO
      totalPlayers: 6, // 1 + 3 + 2 + 0
      totalViewers: 11, // 2 + 1 + 5 + 3
    });

    // 3. Advance past STALE_MS -> all entries expire cleanly and /summary returns zeroes.
    vi.setSystemTime(t0 + STALE_MS + 1);
    const expiredSummary = lobbyAggregateSchema.parse(
      await (await registry.fetch(new Request('http://internal/summary'))).json(),
    );
    expect(expiredSummary).toEqual({
      openLobbies: 0,
      activeMatches: 0,
      totalPlayers: 0,
      totalViewers: 0,
    });
  });

  it('tracks deterministic stale-pruning & cap-eviction metrics, logs structured events, chunks >128 storage deletes, and supports proactive DO alarm cleanup', async () => {
    vi.useFakeTimers();
    const t0 = 60_000_000;
    vi.setSystemTime(t0);

    // Build backing state with delete batch-size verification (<= 128 keys/call) + alarm hooks.
    const map = new Map<string, unknown>();
    const deleteBatchSizes: number[] = [];
    const scheduledAlarms: number[] = [];
    let deleteAlarmCalls = 0;

    // Seed 160 stale rooms + 1 corrupted-timestamp room + 5 fresh rooms.
    for (let i = 0; i < 160; i++) {
      const code = `Z${String(i).padStart(4, '0')}`;
      map.set(code, { summary: makeLobby(code), updatedAt: t0 - STALE_MS - 5_000 - i });
    }
    map.set('BADTS', { summary: makeLobby('BADTS'), updatedAt: Number.NaN });
    for (let i = 0; i < 5; i++) {
      const code = `L${String(i).padStart(4, '0')}`;
      map.set(code, { summary: makeLobby(code), updatedAt: t0 - 1_000 });
    }

    const state = {
      storage: {
        async get<T>(key: string): Promise<T | undefined> {
          return map.get(key) as T | undefined;
        },
        async put(key: string, value: unknown): Promise<void> {
          map.set(key, value);
        },
        async delete(key: string | string[]): Promise<boolean | number> {
          if (Array.isArray(key)) {
            deleteBatchSizes.push(key.length);
            if (key.length > 128) throw new RangeError('Maximum of 128 keys');
            let count = 0;
            for (const k of key) if (map.delete(k)) count++;
            return count;
          }
          return map.delete(key);
        },
        async list<T>(): Promise<Map<string, T>> {
          return new Map(map as Map<string, T>);
        },
        async setAlarm(when: number | Date): Promise<void> {
          scheduledAlarms.push(typeof when === 'number' ? when : when.getTime());
        },
        async deleteAlarm(): Promise<void> {
          deleteAlarmCalls++;
        },
      },
      blockConcurrencyWhile(fn: () => Promise<void>) {
        return fn();
      },
    } as unknown as DurableObjectState;

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const registry = new LobbyRegistry(state);
      await Promise.resolve();
      expect(registry.getPruneStats()).toEqual({
        totalStalePruned: 0,
        totalCapEvicted: 0,
        pruneRuns: 0,
        lastPrunedCount: 0,
        lastPrunedAt: null,
      });

      // Proactive alarm() evicts all 161 stale/corrupt rooms in <=128-key chunks (128 + 33),
      // leaves the 5 fresh rooms intact, logs structured event, and arms next alarm.
      await registry.alarm();
      expect(deleteBatchSizes).toEqual([128, 33]);
      expect(map.size).toBe(5);
      expect(registry.getPruneStats()).toEqual({
        totalStalePruned: 161,
        totalCapEvicted: 0,
        pruneRuns: 1,
        lastPrunedCount: 161,
        lastPrunedAt: t0,
      });
      expect(scheduledAlarms).toHaveLength(1);
      expect(scheduledAlarms[0]).toBe(t0 - 1_000 + STALE_MS + 1_000);

      const pruneEvents = logSpy.mock.calls
        .map((c) => JSON.parse(String(c[0])) as Record<string, unknown>)
        .filter((e) => e.event === 'lobby_stale_pruned');
      expect(pruneEvents).toHaveLength(1);
      expect(pruneEvents[0]).toMatchObject({
        event: 'lobby_stale_pruned',
        reason: 'alarm',
        prunedCount: 161,
        remaining: 5,
      });

      // Advance past STALE_MS so the final 5 rooms expire; alarm() evicts them and clears alarm.
      vi.setSystemTime(t0 + STALE_MS + 2_000);
      await registry.alarm();
      expect(map.size).toBe(0);
      expect(deleteAlarmCalls).toBe(1);
      expect(registry.getPruneStats()).toEqual({
        totalStalePruned: 166,
        totalCapEvicted: 0,
        pruneRuns: 2,
        lastPrunedCount: 5,
        lastPrunedAt: t0 + STALE_MS + 2_000,
      });
    } finally {
      logSpy.mockRestore();
    }
  });

  it('serves GET and HEAD /room/:code with match-code normalization, stale eviction, 404 on missing/expired, and 400 on invalid codes', async () => {
    vi.useFakeTimers();
    const t0 = 70_000_000;
    vi.setSystemTime(t0);

    const { state } = createBackingState();
    const registry = new LobbyRegistry(state);
    await Promise.resolve();

    const summary = makeLobby('ABCDE', {
      hostName: 'Alice',
      humanCount: 2,
      botCount: 1,
      viewers: 3,
      matchLength: 'east',
      rules: {
        faanMin: 3,
        allowSevenPairs: true,
        allowThirteenOrphans: true,
        turnTimeoutMs: 0,
        claimWindowMs: 3000,
        matchLength: 'east',
      },
    });
    await registry.fetch(postJson('/register', { code: 'ABCDE', summary }));

    // Live GET /room/ABCDE and lowercase /room/abcde both return 200 with Cache-Control: public, max-age=3.
    const resUpper = await registry.fetch(new Request('http://internal/room/ABCDE'));
    expect(resUpper.status).toBe(200);
    expect(resUpper.headers.get('Cache-Control')).toBe('public, max-age=3');
    const parsedUpper = lobbyRoomPreviewResponseSchema.parse(await resUpper.json());
    expect(parsedUpper).toEqual({ ok: true, lobby: summary });

    const resLower = await registry.fetch(new Request('http://internal/room/abcde'));
    expect(resLower.status).toBe(200);
    expect(lobbyRoomPreviewResponseSchema.parse(await resLower.json())).toEqual({
      ok: true,
      lobby: summary,
    });

    // HEAD /room/ABCDE returns 200 with empty body and public cache header.
    const headOk = await registry.fetch(
      new Request('http://internal/room/ABCDE', { method: 'HEAD' }),
    );
    expect(headOk.status).toBe(200);
    expect(headOk.headers.get('Cache-Control')).toBe('public, max-age=3');
    expect(await headOk.text()).toBe('');

    // Missing valid code returns 404 (both GET and HEAD).
    const missGet = await registry.fetch(new Request('http://internal/room/ZZZZZ'));
    expect(missGet.status).toBe(404);
    expect(await missGet.json()).toEqual({ error: 'lobby not found' });
    const missHead = await registry.fetch(
      new Request('http://internal/room/ZZZZZ', { method: 'HEAD' }),
    );
    expect(missHead.status).toBe(404);
    expect(await missHead.text()).toBe('');

    // Invalid or malformed percent-encoded codes return 400; extra path segments return 404.
    for (const badPath of ['/room/bad', '/room/0O1IL', '/room/%E0%A4%A']) {
      const badRes = await registry.fetch(new Request(`http://internal${badPath}`));
      expect(badRes.status, badPath).toBe(400);
    }
    const extraRes = await registry.fetch(new Request('http://internal/room/ABCDE/extra'));
    expect(extraRes.status).toBe(404);

    // Advance past STALE_MS -> preview prunes stale entry and returns 404.
    vi.setSystemTime(t0 + STALE_MS + 1_000);
    const expiredRes = await registry.fetch(new Request('http://internal/room/ABCDE'));
    expect(expiredRes.status).toBe(404);
    expect(registry.getPruneStats().totalStalePruned).toBe(1);
  });
});
