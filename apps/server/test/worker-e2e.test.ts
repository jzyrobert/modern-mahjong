import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type LobbySummary,
  PROTOCOL_VERSION,
  isValidMatchCode,
  lobbyAggregateSchema,
  lobbySummarySchema,
} from '@mahjong/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('partyserver', () => {
  class MockServer {
    ctx: unknown;
    env: unknown;
    name = '';
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
    getConnection() {
      return undefined;
    }
    getConnections() {
      return [];
    }
    broadcast() {}
  }
  return { Server: MockServer, routePartykitRequest: async () => null };
});

import { LobbyRegistry } from '../src/LobbyRegistry.js';
import worker, {
  type Env,
  resetLobbiesRateLimits,
  resetQuickMatchRateLimits,
} from '../src/index.js';
import { replayEtag, replayRawEtag, resetReplayRateLimits } from '../src/replays.js';
import { resetStatsRateLimits, resetStatsSummaryCache } from '../src/stats.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../migrations');

interface SqliteDb {
  exec(sql: string): void;
  prepare(sql: string): {
    all(...params: unknown[]): Record<string, unknown>[];
    get(...params: unknown[]): Record<string, unknown> | undefined;
    run(...params: unknown[]): unknown;
  };
  close(): void;
}

function createD1Adapter(sqlite: SqliteDb): D1Database {
  return {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          return { sql, params };
        },
      };
    },
    async batch(statements: Array<{ sql: string; params: unknown[] }>) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map(({ sql, params }) => ({
          results: sqlite.prepare(sql.replace(/\?1\b/g, '?')).all(...params),
        }));
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  } as unknown as D1Database;
}

function createRealLobbyRegistry(): LobbyRegistry {
  const store = new Map<string, unknown>();
  const state = {
    storage: {
      async get<T>(key: string): Promise<T | undefined> {
        return store.get(key) as T | undefined;
      },
      async put(key: string, val: unknown): Promise<void> {
        store.set(key, val);
      },
      async delete(key: string | string[]): Promise<boolean | number> {
        if (Array.isArray(key)) {
          let n = 0;
          for (const k of key) if (store.delete(k)) n++;
          return n;
        }
        return store.delete(key);
      },
      async list<T>(): Promise<Map<string, T>> {
        return new Map(store as Map<string, T>);
      },
    },
    blockConcurrencyWhile(fn: () => Promise<void>) {
      return fn();
    },
  } as unknown as DurableObjectState;
  return new LobbyRegistry(state);
}

function assertHardenedHeaders(res: Response, expectedRay: string, expectCors = true) {
  expect(res.headers.get('X-Request-Id')).toBe(expectedRay);
  expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
  if (expectCors) {
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  }
}

function makeLobbySummary(code: string, overrides: Partial<LobbySummary> = {}): LobbySummary {
  const base: LobbySummary = {
    code,
    hostName: 'Alice',
    humanCount: 2,
    botCount: 0,
    totalSeats: 4,
    isInProgress: false,
    viewers: 1,
    matchLength: 'east',
    payoutMode: 'hk-exponential',
    extendedYaku: true,
    rules: {
      faanMin: 3,
      allowSevenPairs: true,
      allowThirteenOrphans: true,
      turnTimeoutMs: 0,
      claimWindowMs: 3000,
      matchLength: 'east',
      payoutMode: 'hk-exponential',
      extendedYaku: true,
    },
  };
  return { ...base, ...overrides, rules: { ...base.rules, ...(overrides.rules ?? {}) } };
}

describe('full-worker end-to-end integration (index.ts + real LobbyRegistry DO + real node:sqlite D1)', () => {
  let sqlite: SqliteDb;
  let db: D1Database;
  let registry: LobbyRegistry;
  let env: Env;

  beforeEach(async () => {
    resetQuickMatchRateLimits();
    resetLobbiesRateLimits();
    resetStatsRateLimits();
    resetStatsSummaryCache();
    resetReplayRateLimits();

    sqlite = new DatabaseSync(':memory:');
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of files) {
      sqlite.exec(readFileSync(resolve(MIGRATIONS_DIR, file), 'utf8'));
    }
    db = createD1Adapter(sqlite);
    registry = createRealLobbyRegistry();
    await Promise.resolve();

    env = {
      STATS: db,
      LobbyRegistry: {
        idFromName: (name: string) => name as unknown as DurableObjectId,
        get: () =>
          ({
            fetch: (input: RequestInfo | URL, init?: RequestInit) =>
              registry.fetch(input instanceof Request ? input : new Request(input, init)),
          }) as unknown as DurableObjectStub,
      } as unknown as DurableObjectNamespace,
      MatchRoom: {
        idFromName: (name: string) => name as unknown as DurableObjectId,
        get: () =>
          ({
            fetch: async () => new Response('ok', { status: 200 }),
          }) as unknown as DurableObjectStub,
      } as unknown as DurableObjectNamespace,
    };
  });

  afterEach(() => {
    sqlite.close();
  });

  it('executes the complete production Worker lifecycle across health, lobbies, quick-match, stats, replays, raw download, and scheduled pruning', async () => {
    const call = async (path: string, init: RequestInit = {}, ray = 'ray-e2e') => {
      const pending: Promise<unknown>[] = [];
      const ctx = {
        waitUntil: (p: Promise<unknown>) => pending.push(p),
        passThroughOnException: () => undefined,
      } as unknown as ExecutionContext;
      const headers = new Headers(init.headers);
      headers.set('cf-ray', ray);
      const res = await worker.fetch(
        new Request(`https://worker.test${path}`, { ...init, headers }),
        env,
        ctx,
      );
      await Promise.all(pending);
      return res;
    };

    // 1. GET & HEAD /health
    const healthGet = await call('/health', {}, 'ray-health-get');
    expect(healthGet.status).toBe(200);
    assertHardenedHeaders(healthGet, 'ray-health-get');
    expect(await healthGet.json()).toEqual({
      ok: true,
      d1: true,
      statsConfigured: true,
      lobbiesConfigured: true,
      protocolVersion: PROTOCOL_VERSION,
    });

    const healthHead = await call('/health', { method: 'HEAD' }, 'ray-health-head');
    expect(healthHead.status).toBe(200);
    assertHardenedHeaders(healthHead, 'ray-health-head');
    expect(await healthHead.text()).toBe('');

    // 2. POST /quick-match on empty registry allocates a fresh valid 5-char match code.
    const qmEmpty = await call(
      '/quick-match',
      { method: 'POST', body: JSON.stringify({ faanMin: 3 }) },
      'ray-qm-1',
    );
    expect(qmEmpty.status).toBe(200);
    assertHardenedHeaders(qmEmpty, 'ray-qm-1');
    const qm1 = (await qmEmpty.json()) as { matchCode: string; created: boolean };
    expect(qm1.created).toBe(true);
    expect(isValidMatchCode(qm1.matchCode)).toBe(true);

    // 3. Register waiting & in-progress rooms into real LobbyRegistry -> GET /lobbies, POST /quick-match, GET/HEAD /lobbies/summary.
    await registry.fetch(
      new Request('http://internal/register', {
        method: 'POST',
        body: JSON.stringify({ code: 'ABCDE', summary: makeLobbySummary('ABCDE') }),
      }),
    );
    await registry.fetch(
      new Request('http://internal/register', {
        method: 'POST',
        body: JSON.stringify({
          code: 'FGHIJ',
          summary: makeLobbySummary('FGHIJ', {
            hostName: 'Bob',
            humanCount: 3,
            botCount: 1,
            isInProgress: true,
            viewers: 4,
          }),
        }),
      }),
    );

    const lobbiesRes = await call(
      '/lobbies?faanMin=3&hasOpenSeat=true&phase=waiting&matchLength=east',
      {},
      'ray-lob-list',
    );
    expect(lobbiesRes.status).toBe(200);
    assertHardenedHeaders(lobbiesRes, 'ray-lob-list');
    const listedLobbies = (await lobbiesRes.json()) as { lobbies: LobbySummary[] };
    expect(listedLobbies.lobbies).toHaveLength(1);
    expect(lobbySummarySchema.safeParse(listedLobbies.lobbies[0]).success).toBe(true);
    expect(listedLobbies.lobbies[0]!.code).toBe('ABCDE');

    const qmMatch = await call(
      '/quick-match',
      { method: 'POST', body: JSON.stringify({ faanMin: 3 }) },
      'ray-qm-2',
    );
    expect(qmMatch.status).toBe(200);
    assertHardenedHeaders(qmMatch, 'ray-qm-2');
    expect(await qmMatch.json()).toEqual({ matchCode: 'ABCDE', created: false });

    const lobSummaryGet = await call('/lobbies/summary', {}, 'ray-lob-sum-get');
    expect(lobSummaryGet.status).toBe(200);
    assertHardenedHeaders(lobSummaryGet, 'ray-lob-sum-get');
    expect(lobSummaryGet.headers.get('Cache-Control')).toBe('public, max-age=5');
    expect(lobbyAggregateSchema.parse(await lobSummaryGet.json())).toEqual({
      openLobbies: 1,
      activeMatches: 1,
      totalPlayers: 5,
      totalViewers: 5,
    });

    const lobSummaryHead = await call('/lobbies/summary', { method: 'HEAD' }, 'ray-lob-sum-head');
    expect(lobSummaryHead.status).toBe(200);
    assertHardenedHeaders(lobSummaryHead, 'ray-lob-sum-head');
    expect(await lobSummaryHead.text()).toBe('');

    // 4. POST /stats/event -> GET & HEAD /stats/summary (+ ETag 304).
    for (const evt of [
      { k: 'visit', player: 'e2e-p1', platform: 'web' },
      {
        k: 'handStart',
        player: 'e2e-p1',
        platform: 'web',
        match: 'e2e-m1',
        mode: 'online',
        room: 'ABCDE',
      },
      {
        k: 'handEnd',
        player: 'e2e-p1',
        platform: 'web',
        match: 'e2e-m1',
        mode: 'online',
        room: 'ABCDE',
        seed: 42,
        handNo: 1,
        outcome: 'win',
        winner: 'me',
        selfDraw: true,
        faan: 6,
        patterns: ['Full Flush'],
        durationMs: 32_000,
        discards: 22,
      },
    ]) {
      const evRes = await call(
        '/stats/event',
        { method: 'POST', body: JSON.stringify(evt) },
        'ray-stats-ev',
      );
      expect(evRes.status).toBe(204);
      assertHardenedHeaders(evRes, 'ray-stats-ev');
    }

    const statsGet = await call('/stats/summary?days=30', {}, 'ray-stats-get');
    expect(statsGet.status).toBe(200);
    assertHardenedHeaders(statsGet, 'ray-stats-get');
    const statsEtag = statsGet.headers.get('ETag');
    expect(statsEtag).toBeTruthy();
    const statsData = (await statsGet.json()) as { players: number; totalReplays: number };
    expect(statsData.players).toBe(1);

    const stats304 = await call(
      '/stats/summary?days=30',
      { headers: { 'If-None-Match': statsEtag! } },
      'ray-stats-304',
    );
    expect(stats304.status).toBe(304);
    assertHardenedHeaders(stats304, 'ray-stats-304');

    const statsHead = await call('/stats/summary?days=30', { method: 'HEAD' }, 'ray-stats-head');
    expect(statsHead.status).toBe(200);
    assertHardenedHeaders(statsHead, 'ray-stats-head');
    expect(await statsHead.text()).toBe('');

    const statsHead304 = await call(
      '/stats/summary?days=30',
      { method: 'HEAD', headers: { 'If-None-Match': statsEtag! } },
      'ray-stats-head-304',
    );
    expect(statsHead304.status).toBe(304);
    assertHardenedHeaders(statsHead304, 'ray-stats-head-304');

    // 5. POST /replays (including double-click dedup) -> filtered GET /replays -> GET/HEAD /replays/:id (+ 304) -> GET/HEAD /replays/:id/raw (+ 304).
    const replayBody = JSON.stringify({
      version: 1,
      title: 'Full Worker E2E Flush',
      record: {
        header: {
          matchCode: 'ABCDE',
          joinKind: 'online',
          startedAt: 1_700_000_000_000,
          endedAt: 1_700_000_040_000,
          durationMs: 40_000,
          handsPlayed: 2,
        },
        frames: [
          {
            seq: 0,
            ts: 0,
            state: { phase: 'resolved', lastResult: { kind: 'win', faan: 7 } },
            events: [{ t: 'won', faan: 7 }],
          },
        ],
        bookmarks: [],
      },
    });

    const upload1 = await call(
      '/replays',
      { method: 'POST', headers: { 'CF-Connecting-IP': '198.51.100.200' }, body: replayBody },
      'ray-rep-post-1',
    );
    expect(upload1.status).toBe(201);
    assertHardenedHeaders(upload1, 'ray-rep-post-1');
    const created = (await upload1.json()) as { id: string; createdAt: number };

    // Immediate double-click from same IP returns 200 with exact same { id, createdAt }.
    const uploadDup = await call(
      '/replays',
      { method: 'POST', headers: { 'CF-Connecting-IP': '198.51.100.200' }, body: replayBody },
      'ray-rep-post-dup',
    );
    expect(uploadDup.status).toBe(200);
    assertHardenedHeaders(uploadDup, 'ray-rep-post-dup');
    expect(await uploadDup.json()).toEqual(created);

    const replayList = await call(
      '/replays?mode=online&minFaan=7&sort=recent&q=flush',
      {},
      'ray-rep-list',
    );
    expect(replayList.status).toBe(200);
    assertHardenedHeaders(replayList, 'ray-rep-list');
    const listData = (await replayList.json()) as {
      replays: Array<{ id: string; maxFaan: number }>;
    };
    expect(listData.replays).toHaveLength(1);
    expect(listData.replays[0]).toMatchObject({ id: created.id, maxFaan: 7 });

    const replayGet = await call(
      `/replays/${created.id}`,
      { headers: { 'CF-Connecting-IP': '203.0.113.200' } },
      'ray-rep-get',
    );
    expect(replayGet.status).toBe(200);
    assertHardenedHeaders(replayGet, 'ray-rep-get');
    expect(replayGet.headers.get('ETag')).toBe(replayEtag(created.id));
    expect(((await replayGet.json()) as { views: number }).views).toBe(1);

    const replay304 = await call(
      `/replays/${created.id}`,
      { headers: { 'If-None-Match': replayEtag(created.id) } },
      'ray-rep-304',
    );
    expect(replay304.status).toBe(304);
    assertHardenedHeaders(replay304, 'ray-rep-304');

    const replayHead = await call(`/replays/${created.id}`, { method: 'HEAD' }, 'ray-rep-head');
    expect(replayHead.status).toBe(200);
    assertHardenedHeaders(replayHead, 'ray-rep-head');
    expect(await replayHead.text()).toBe('');

    const rawGet = await call(`/replays/${created.id}/raw`, {}, 'ray-raw-get');
    expect(rawGet.status).toBe(200);
    assertHardenedHeaders(rawGet, 'ray-raw-get');
    expect(rawGet.headers.get('Content-Disposition')).toBe(
      `attachment; filename="mahjong-replay-${created.id}.json"`,
    );
    expect(rawGet.headers.get('ETag')).toBe(replayRawEtag(created.id));

    const rawHead = await call(`/replays/${created.id}/raw`, { method: 'HEAD' }, 'ray-raw-head');
    expect(rawHead.status).toBe(200);
    assertHardenedHeaders(rawHead, 'ray-raw-head');
    expect(await rawHead.text()).toBe('');

    const raw304 = await call(
      `/replays/${created.id}/raw`,
      { headers: { 'If-None-Match': replayRawEtag(created.id) } },
      'ray-raw-304',
    );
    expect(raw304.status).toBe(304);
    assertHardenedHeaders(raw304, 'ray-raw-304');

    // 5b. Compact delta-v1 replay with summary -> verifies full + delta-v1 filter parity & payload preservation.
    const deltaUpload = await call(
      '/replays',
      {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '198.51.100.201' },
        body: JSON.stringify({
          version: 1,
          title: 'Full Worker E2E Compact Flush',
          encoding: 'delta-v1',
          summary: { handsCount: 4, maxFaan: 9, mode: 'online' },
          compactFrames: {
            base: { seq: 0, state: { phase: 'playing' } },
            deltas: [{ seq: 1, patch: { phase: 'resolved' } }],
          },
          record: {
            header: {
              matchCode: 'DELTA',
              joinKind: 'online',
              startedAt: 1_700_000_000_000,
              endedAt: 1_700_000_060_000,
              durationMs: 60_000,
              handsPlayed: 4,
            },
            frames: [],
            bookmarks: [],
          },
        }),
      },
      'ray-rep-delta-post',
    );
    expect(deltaUpload.status).toBe(201);
    assertHardenedHeaders(deltaUpload, 'ray-rep-delta-post');
    const createdDelta = (await deltaUpload.json()) as { id: string; createdAt: number };

    const bothList = await call('/replays?mode=online&minFaan=7&q=flush', {}, 'ray-rep-both-list');
    expect(bothList.status).toBe(200);
    assertHardenedHeaders(bothList, 'ray-rep-both-list');
    const bothData = (await bothList.json()) as {
      replays: Array<{ id: string; handsCount: number; maxFaan: number; mode: string }>;
    };
    expect(bothData.replays).toHaveLength(2);
    expect(bothData.replays.find((r) => r.id === createdDelta.id)).toMatchObject({
      handsCount: 4,
      maxFaan: 9,
      mode: 'online',
    });
    expect(bothData.replays.find((r) => r.id === created.id)).toMatchObject({
      handsCount: 2,
      maxFaan: 7,
      mode: 'online',
    });

    const deltaGet = await call(
      `/replays/${createdDelta.id}`,
      { headers: { 'CF-Connecting-IP': '203.0.113.201' } },
      'ray-rep-delta-get',
    );
    expect(deltaGet.status).toBe(200);
    assertHardenedHeaders(deltaGet, 'ray-rep-delta-get');
    const deltaFetched = (await deltaGet.json()) as {
      views: number;
      payload: { encoding?: string; summary?: unknown; compactFrames?: unknown };
    };
    expect(deltaFetched.views).toBe(1);
    expect(deltaFetched.payload.encoding).toBe('delta-v1');
    expect(deltaFetched.payload.summary).toEqual({ handsCount: 4, maxFaan: 9, mode: 'online' });
    expect(deltaFetched.payload.compactFrames).toEqual({
      base: { seq: 0, state: { phase: 'playing' } },
      deltas: [{ seq: 1, patch: { phase: 'resolved' } }],
    });

    // 6. Seed aged rows and invoke scheduled() daily retention pruning -> verifies old data deleted, fresh kept.
    const nowMs = Date.now();
    const ancientDay = new Date(nowMs - 400 * 86_400_000).toISOString().slice(0, 10);
    const ancientTs = nowMs - 400 * 86_400_000;
    sqlite
      .prepare('INSERT INTO visits (day, player, ts, platform) VALUES (?, ?, ?, ?)')
      .run(ancientDay, 'old-player', ancientTs, 'web');
    sqlite
      .prepare(
        'INSERT INTO replays (id, created_at, size_bytes, title, payload, views) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run('OldE2ERep1', nowMs - 120 * 86_400_000, 128, 'Old', '{}', 0);

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await worker.scheduled(
        {
          cron: '17 4 * * *',
          scheduledTime: nowMs,
          noRetry: () => undefined,
        } as unknown as ScheduledController,
        env,
        {
          waitUntil: () => undefined,
          passThroughOnException: () => undefined,
        } as unknown as ExecutionContext,
      );
    } finally {
      logSpy.mockRestore();
    }

    expect(
      sqlite.prepare('SELECT COUNT(*) AS n FROM visits WHERE player = ?').get('old-player')?.n,
    ).toBe(0);
    expect(
      sqlite.prepare('SELECT COUNT(*) AS n FROM replays WHERE id = ?').get('OldE2ERep1')?.n,
    ).toBe(0);

    // Post-prune /stats/summary reflects exact fresh replay count & byte usage.
    const postPruneStats = await call('/stats/summary?days=30', {}, 'ray-stats-post-prune');
    expect(postPruneStats.status).toBe(200);
    assertHardenedHeaders(postPruneStats, 'ray-stats-post-prune');
    const postSummary = (await postPruneStats.json()) as {
      players: number;
      totalReplays: number;
      totalReplayViews: number;
      totalReplayBytes: number;
    };
    expect(postSummary.players).toBe(1);
    expect(postSummary.totalReplays).toBe(2);
    expect(postSummary.totalReplayViews).toBe(2);
    expect(postSummary.totalReplayBytes).toBeGreaterThan(0);
  });
});
