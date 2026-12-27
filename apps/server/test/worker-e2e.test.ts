import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type CompactFrameStream,
  type Event,
  type GameState,
  analyzeMatchFrames,
  decodeFrameDeltas,
  encodeFrameDeltas,
} from '@mahjong/game-logic';
import { MatchSession, type Outbound } from '@mahjong/match-session';
import {
  type LobbySummary,
  PROTOCOL_VERSION,
  REPLAY_MAX_BYTES,
  type ServerMessage,
  cloudReplayDeleteResponseSchema,
  cloudReplayMetaResponseSchema,
  isValidMatchCode,
  lobbyAggregateSchema,
  lobbyRoomPreviewResponseSchema,
  lobbySummarySchema,
} from '@mahjong/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LobbyRegistry } from '../src/LobbyRegistry.js';
import worker, {
  type Env,
  resetHealthCheckRateLimits,
  resetLobbiesRateLimits,
  resetQuickMatchRateLimits,
} from '../src/index.js';
import {
  replayEtag,
  replayMetaEtag,
  replayRawEtag,
  resetReplayRateLimits,
} from '../src/replays.js';
import { resetStatsRateLimits, resetStatsSummaryCache } from '../src/stats.js';
import { TABLE } from './replayTable.js';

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
    resetHealthCheckRateLimits();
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

    // 1b. Live D1 probe (`GET`/`HEAD /health?check=db` and `?check=1`) against real migrated node:sqlite.
    const healthDbGet = await call('/health?check=db', {}, 'ray-health-db-get');
    expect(healthDbGet.status).toBe(200);
    assertHardenedHeaders(healthDbGet, 'ray-health-db-get');
    const healthDbBody = (await healthDbGet.json()) as {
      ok: boolean;
      d1: boolean;
      d1Healthy: boolean;
      d1LatencyMs: number;
      statsConfigured: boolean;
      lobbiesConfigured: boolean;
      protocolVersion: number;
      migrations: {
        statsTable: boolean;
        statsIndexes: boolean;
        replaysTable: boolean;
        deleteTokenColumn: boolean;
        replayIndexes: boolean;
        replayDedupColumn: boolean;
        allApplied: boolean;
      };
    };
    expect(healthDbBody).toMatchObject({
      ok: true,
      d1: true,
      d1Healthy: true,
      statsConfigured: true,
      lobbiesConfigured: true,
      protocolVersion: PROTOCOL_VERSION,
      migrations: {
        statsTable: true,
        statsIndexes: true,
        replaysTable: true,
        deleteTokenColumn: true,
        replayIndexes: true,
        replayDedupColumn: true,
        allApplied: true,
      },
    });
    expect(healthDbBody.d1LatencyMs).toBeGreaterThanOrEqual(0);

    const healthDbHead = await call('/health?check=1', { method: 'HEAD' }, 'ray-health-db-head');
    expect(healthDbHead.status).toBe(200);
    assertHardenedHeaders(healthDbHead, 'ray-health-db-head');
    expect(await healthDbHead.text()).toBe('');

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

    const lobbiesOpt = await call('/lobbies', { method: 'OPTIONS' }, 'ray-lob-opt');
    expect(lobbiesOpt.status).toBe(200);
    assertHardenedHeaders(lobbiesOpt, 'ray-lob-opt');
    expect(lobbiesOpt.headers.get('Access-Control-Allow-Methods')).toBe('GET, HEAD, OPTIONS');

    const lobbiesAllGet = await call('/lobbies', {}, 'ray-lob-all-get');
    expect(lobbiesAllGet.status).toBe(200);
    assertHardenedHeaders(lobbiesAllGet, 'ray-lob-all-get');
    expect(lobbiesAllGet.headers.get('Cache-Control')).toBe('public, max-age=2');
    expect(lobbiesAllGet.headers.get('Access-Control-Expose-Headers')).toContain('ETag');
    const lobbiesAllEtag = lobbiesAllGet.headers.get('ETag');
    expect(lobbiesAllEtag).toMatch(/^"lobbies-[0-9a-f]{16}"$/);
    const allLobbies = (await lobbiesAllGet.json()) as { lobbies: LobbySummary[] };
    expect(allLobbies.lobbies).toHaveLength(2);

    const lobbiesAllHead = await call('/lobbies', { method: 'HEAD' }, 'ray-lob-all-head');
    expect(lobbiesAllHead.status).toBe(200);
    assertHardenedHeaders(lobbiesAllHead, 'ray-lob-all-head');
    expect(lobbiesAllHead.headers.get('Cache-Control')).toBe('public, max-age=2');
    expect(lobbiesAllHead.headers.get('ETag')).toBe(lobbiesAllEtag);
    expect(lobbiesAllHead.headers.get('Content-Type')).toBe(
      lobbiesAllGet.headers.get('Content-Type'),
    );
    expect(lobbiesAllHead.headers.get('Access-Control-Expose-Headers')).toBe(
      lobbiesAllGet.headers.get('Access-Control-Expose-Headers'),
    );
    expect(await lobbiesAllHead.text()).toBe('');

    const lobbiesAll304 = await call(
      '/lobbies',
      { headers: { 'If-None-Match': `"stale", W/${lobbiesAllEtag!}` } },
      'ray-lob-all-304',
    );
    expect(lobbiesAll304.status).toBe(304);
    assertHardenedHeaders(lobbiesAll304, 'ray-lob-all-304');
    expect(lobbiesAll304.headers.get('ETag')).toBe(lobbiesAllEtag);
    expect(lobbiesAll304.headers.get('Cache-Control')).toBe('public, max-age=2');
    expect(lobbiesAll304.headers.get('Content-Type')).toBeNull();
    expect(await lobbiesAll304.text()).toBe('');

    const lobbiesAllHead304 = await call(
      '/lobbies',
      { method: 'HEAD', headers: { 'If-None-Match': lobbiesAllEtag! } },
      'ray-lob-all-head-304',
    );
    expect(lobbiesAllHead304.status).toBe(304);
    assertHardenedHeaders(lobbiesAllHead304, 'ray-lob-all-head-304');
    expect(lobbiesAllHead304.headers.get('ETag')).toBe(lobbiesAllEtag);
    expect(await lobbiesAllHead304.text()).toBe('');

    const lobbiesAllMiss = await call(
      '/lobbies',
      { headers: { 'If-None-Match': '"lobbies-0000000000000000"' } },
      'ray-lob-all-miss',
    );
    expect(lobbiesAllMiss.status).toBe(200);
    assertHardenedHeaders(lobbiesAllMiss, 'ray-lob-all-miss');
    expect(lobbiesAllMiss.headers.get('ETag')).toBe(lobbiesAllEtag);
    expect(((await lobbiesAllMiss.json()) as { lobbies: LobbySummary[] }).lobbies).toHaveLength(2);

    const lobbiesRes = await call(
      '/lobbies?faanMin=3&hasOpenSeat=true&phase=waiting&matchLength=east',
      {},
      'ray-lob-list',
    );
    expect(lobbiesRes.status).toBe(200);
    assertHardenedHeaders(lobbiesRes, 'ray-lob-list');
    expect(lobbiesRes.headers.get('Cache-Control')).toBe('no-store');
    const lobbiesFilteredEtag = lobbiesRes.headers.get('ETag');
    expect(lobbiesFilteredEtag).toMatch(/^"lobbies-[0-9a-f]{16}"$/);
    expect(lobbiesFilteredEtag).not.toBe(lobbiesAllEtag);
    const listedLobbies = (await lobbiesRes.json()) as { lobbies: LobbySummary[] };
    expect(listedLobbies.lobbies).toHaveLength(1);
    expect(lobbySummarySchema.safeParse(listedLobbies.lobbies[0]).success).toBe(true);
    expect(listedLobbies.lobbies[0]!.code).toBe('ABCDE');

    const lobbiesFiltered304 = await call(
      '/lobbies?faanMin=3&hasOpenSeat=true&phase=waiting&matchLength=east',
      { headers: { 'If-None-Match': lobbiesFilteredEtag! } },
      'ray-lob-list-304',
    );
    expect(lobbiesFiltered304.status).toBe(304);
    assertHardenedHeaders(lobbiesFiltered304, 'ray-lob-list-304');
    expect(lobbiesFiltered304.headers.get('Cache-Control')).toBe('no-store');
    expect(lobbiesFiltered304.headers.get('ETag')).toBe(lobbiesFilteredEtag);
    expect(await lobbiesFiltered304.text()).toBe('');

    const lobbiesFilteredHead = await call(
      '/lobbies?faanMin=3&hasOpenSeat=true&phase=waiting&matchLength=east',
      { method: 'HEAD' },
      'ray-lob-list-head',
    );
    expect(lobbiesFilteredHead.status).toBe(200);
    assertHardenedHeaders(lobbiesFilteredHead, 'ray-lob-list-head');
    expect(lobbiesFilteredHead.headers.get('Cache-Control')).toBe('no-store');
    expect(lobbiesFilteredHead.headers.get('ETag')).toBe(lobbiesFilteredEtag);
    expect(await lobbiesFilteredHead.text()).toBe('');

    const lobbiesBadFilterHead = await call(
      '/lobbies?faanMin=invalid',
      { method: 'HEAD' },
      'ray-lob-list-bad-head',
    );
    expect(lobbiesBadFilterHead.status).toBe(400);
    assertHardenedHeaders(lobbiesBadFilterHead, 'ray-lob-list-bad-head');
    expect(await lobbiesBadFilterHead.text()).toBe('');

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
    const lobSummaryEtag = lobSummaryGet.headers.get('ETag');
    expect(lobSummaryEtag).toBeTruthy();
    expect(lobbyAggregateSchema.parse(await lobSummaryGet.json())).toEqual({
      openLobbies: 1,
      activeMatches: 1,
      totalPlayers: 5,
      totalViewers: 5,
    });

    const lobSummary304 = await call(
      '/lobbies/summary',
      { headers: { 'If-None-Match': lobSummaryEtag! } },
      'ray-lob-sum-304',
    );
    expect(lobSummary304.status).toBe(304);
    assertHardenedHeaders(lobSummary304, 'ray-lob-sum-304');
    expect(lobSummary304.headers.get('ETag')).toBe(lobSummaryEtag);

    const lobSummaryHead = await call('/lobbies/summary', { method: 'HEAD' }, 'ray-lob-sum-head');
    expect(lobSummaryHead.status).toBe(200);
    assertHardenedHeaders(lobSummaryHead, 'ray-lob-sum-head');
    expect(lobSummaryHead.headers.get('ETag')).toBe(lobSummaryEtag);
    expect(await lobSummaryHead.text()).toBe('');

    // Single-room preview (`GET`/`HEAD`/`OPTIONS /lobbies/:code`) through full Worker + real LobbyRegistry DO.
    const previewGet = await call('/lobbies/abcde', {}, 'ray-lob-prev-get');
    expect(previewGet.status).toBe(200);
    assertHardenedHeaders(previewGet, 'ray-lob-prev-get');
    expect(previewGet.headers.get('Cache-Control')).toBe('public, max-age=3');
    const previewEtag = previewGet.headers.get('ETag');
    expect(previewEtag).toBeTruthy();
    const previewData = lobbyRoomPreviewResponseSchema.parse(await previewGet.json());
    expect(previewData.lobby.code).toBe('ABCDE');

    const preview304 = await call(
      '/lobbies/abcde',
      { headers: { 'If-None-Match': previewEtag! } },
      'ray-lob-prev-304',
    );
    expect(preview304.status).toBe(304);
    assertHardenedHeaders(preview304, 'ray-lob-prev-304');

    const previewHead = await call('/lobbies/ABCDE', { method: 'HEAD' }, 'ray-lob-prev-head');
    expect(previewHead.status).toBe(200);
    assertHardenedHeaders(previewHead, 'ray-lob-prev-head');
    expect(previewHead.headers.get('Cache-Control')).toBe('public, max-age=3');
    expect(previewHead.headers.get('ETag')).toBe(previewEtag);
    expect(await previewHead.text()).toBe('');

    const previewMiss = await call('/lobbies/ZZZZZ', {}, 'ray-lob-prev-miss');
    expect(previewMiss.status).toBe(404);
    assertHardenedHeaders(previewMiss, 'ray-lob-prev-miss');

    const previewMalformed = await call('/lobbies/%E0%A4%A', {}, 'ray-lob-prev-bad');
    expect(previewMalformed.status).toBe(400);
    assertHardenedHeaders(previewMalformed, 'ray-lob-prev-bad');

    const previewOpt = await call('/lobbies/ABCDE', { method: 'OPTIONS' }, 'ray-lob-prev-opt');
    expect(previewOpt.status).toBe(200);
    assertHardenedHeaders(previewOpt, 'ray-lob-prev-opt');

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
    const statsData = (await statsGet.json()) as {
      players: number;
      totalReplays: number;
      winBreakdown: { tsumo: number; ron: number; draw: number; total: number };
    };
    expect(statsData.players).toBe(1);
    expect(statsData.winBreakdown).toEqual({ tsumo: 1, ron: 0, draw: 0, total: 1 });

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
          ...TABLE,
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
    const created = (await upload1.json()) as {
      id: string;
      createdAt: number;
      deleteToken?: string;
    };
    expect(typeof created.deleteToken).toBe('string');

    // Immediate double-click from same IP returns 200 with { id, createdAt } and never leaks deleteToken.
    const uploadDup = await call(
      '/replays',
      { method: 'POST', headers: { 'CF-Connecting-IP': '198.51.100.200' }, body: replayBody },
      'ray-rep-post-dup',
    );
    expect(uploadDup.status).toBe(200);
    assertHardenedHeaders(uploadDup, 'ray-rep-post-dup');
    expect(await uploadDup.json()).toEqual({ id: created.id, createdAt: created.createdAt });

    const replayList = await call(
      '/replays?mode=online&minFaan=7&sort=recent&q=flush',
      {},
      'ray-rep-list',
    );
    expect(replayList.status).toBe(200);
    assertHardenedHeaders(replayList, 'ray-rep-list');
    const replayListEtagVal = replayList.headers.get('ETag');
    expect(replayListEtagVal).toBeTruthy();
    const listData = (await replayList.json()) as {
      replays: Array<{ id: string; maxFaan: number }>;
    };
    expect(listData.replays).toHaveLength(1);
    expect(listData.replays[0]).toMatchObject({ id: created.id, maxFaan: 7 });

    const replayList304 = await call(
      '/replays?mode=online&minFaan=7&sort=recent&q=flush',
      { headers: { 'If-None-Match': replayListEtagVal! } },
      'ray-rep-list-304',
    );
    expect(replayList304.status).toBe(304);
    assertHardenedHeaders(replayList304, 'ray-rep-list-304');
    expect(replayList304.headers.get('ETag')).toBe(replayListEtagVal);

    const replayGet = await call(
      `/replays/${created.id}`,
      { headers: { 'CF-Connecting-IP': '203.0.113.200' } },
      'ray-rep-get',
    );
    expect(replayGet.status).toBe(200);
    assertHardenedHeaders(replayGet, 'ray-rep-get');
    expect(replayGet.headers.get('ETag')).toBe(replayEtag(created.id));
    expect(replayGet.headers.get('X-Replay-Encoding')).toBe('full');
    expect(replayGet.headers.get('Access-Control-Expose-Headers')).toContain('X-Replay-Encoding');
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
    expect(rawGet.headers.get('X-Replay-Encoding')).toBe('full');

    const rawHead = await call(`/replays/${created.id}/raw`, { method: 'HEAD' }, 'ray-raw-head');
    expect(rawHead.status).toBe(200);
    assertHardenedHeaders(rawHead, 'ray-raw-head');
    expect(rawHead.headers.get('X-Replay-Encoding')).toBe('full');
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
          compactFrames: { v: 1, base: null, deltas: [] },
          record: {
            header: {
              matchCode: 'DELTA',
              joinKind: 'online',
              startedAt: 1_700_000_000_000,
              endedAt: 1_700_000_060_000,
              durationMs: 60_000,
              handsPlayed: 4,
              ...TABLE,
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
      totalCount: number;
      hasMore: boolean;
    };
    expect(bothData.replays).toHaveLength(2);
    expect(bothData.totalCount).toBe(2);
    expect(bothData.hasMore).toBe(false);

    // Verify paginated slice reports exact totalCount & hasMore through worker.fetch.
    const pagedList = await call(
      '/replays?mode=online&minFaan=7&q=flush&limit=1&offset=0',
      {},
      'ray-rep-paged',
    );
    expect(pagedList.status).toBe(200);
    assertHardenedHeaders(pagedList, 'ray-rep-paged');
    const pagedData = (await pagedList.json()) as {
      replays: unknown[];
      totalCount: number;
      hasMore: boolean;
    };
    expect(pagedData.replays).toHaveLength(1);
    expect(pagedData.totalCount).toBe(2);
    expect(pagedData.hasMore).toBe(true);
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
    expect(deltaGet.headers.get('X-Replay-Encoding')).toBe('delta-v1');
    const deltaHead = await call(
      `/replays/${createdDelta.id}`,
      { method: 'HEAD' },
      'ray-rep-delta-head',
    );
    expect(deltaHead.status).toBe(200);
    expect(deltaHead.headers.get('X-Replay-Encoding')).toBe('delta-v1');
    expect(await deltaHead.text()).toBe('');

    const deltaRawGet = await call(`/replays/${createdDelta.id}/raw`, {}, 'ray-rep-delta-raw-get');
    expect(deltaRawGet.status).toBe(200);
    assertHardenedHeaders(deltaRawGet, 'ray-rep-delta-raw-get');
    expect(deltaRawGet.headers.get('X-Replay-Encoding')).toBe('delta-v1');
    expect(deltaRawGet.headers.get('Access-Control-Expose-Headers')).toContain('X-Replay-Encoding');

    const deltaRawHead = await call(
      `/replays/${createdDelta.id}/raw`,
      { method: 'HEAD' },
      'ray-rep-delta-raw-head',
    );
    expect(deltaRawHead.status).toBe(200);
    assertHardenedHeaders(deltaRawHead, 'ray-rep-delta-raw-head');
    expect(deltaRawHead.headers.get('X-Replay-Encoding')).toBe('delta-v1');
    expect(await deltaRawHead.text()).toBe('');

    // 5c. Highest-faan sort (`?sort=faan`) and lightweight `GET`/`HEAD`/`OPTIONS /replays/:id/meta` (+ 304) through full Worker stack.
    const faanSortedRes = await call('/replays?sort=faan', {}, 'ray-rep-faan-sort');
    expect(faanSortedRes.status).toBe(200);
    assertHardenedHeaders(faanSortedRes, 'ray-rep-faan-sort');
    const faanSortedData = (await faanSortedRes.json()) as {
      replays: Array<{ id: string; maxFaan: number | null }>;
    };
    expect(faanSortedData.replays.map((r) => r.id)).toEqual([createdDelta.id, created.id]);

    const deltaMetaGet = await call(`/replays/${createdDelta.id}/meta`, {}, 'ray-rep-meta-get');
    expect(deltaMetaGet.status).toBe(200);
    assertHardenedHeaders(deltaMetaGet, 'ray-rep-meta-get');
    expect(deltaMetaGet.headers.get('Cache-Control')).toBe('public, max-age=30');
    expect(deltaMetaGet.headers.get('X-Replay-Encoding')).toBe('delta-v1');
    expect(deltaMetaGet.headers.get('ETag')).toBe(replayMetaEtag(createdDelta.id, 1));
    const deltaMetaBody = cloudReplayMetaResponseSchema.parse(await deltaMetaGet.json());
    expect(deltaMetaBody).toMatchObject({
      ok: true,
      id: createdDelta.id,
      title: 'Full Worker E2E Compact Flush',
      views: 1,
      encoding: 'delta-v1',
      summary: { handsCount: 4, maxFaan: 9, mode: 'online' },
    });
    expect(deltaMetaBody.byteLength).toBeGreaterThan(0);

    const deltaMetaHead = await call(
      `/replays/${createdDelta.id}/meta`,
      { method: 'HEAD' },
      'ray-rep-meta-head',
    );
    expect(deltaMetaHead.status).toBe(200);
    assertHardenedHeaders(deltaMetaHead, 'ray-rep-meta-head');
    expect(deltaMetaHead.headers.get('X-Replay-Encoding')).toBe('delta-v1');
    expect(await deltaMetaHead.text()).toBe('');

    const deltaMeta304 = await call(
      `/replays/${createdDelta.id}/meta`,
      { headers: { 'If-None-Match': replayMetaEtag(createdDelta.id, 1) } },
      'ray-rep-meta-304',
    );
    expect(deltaMeta304.status).toBe(304);
    assertHardenedHeaders(deltaMeta304, 'ray-rep-meta-304');

    const deltaMetaOpt = await call(
      `/replays/${createdDelta.id}/meta`,
      { method: 'OPTIONS' },
      'ray-rep-meta-opt',
    );
    expect(deltaMetaOpt.status).toBe(200);
    assertHardenedHeaders(deltaMetaOpt, 'ray-rep-meta-opt');
    expect(deltaMetaOpt.headers.get('Access-Control-Allow-Methods')).toBe('GET, HEAD, OPTIONS');
    const deltaFetched = (await deltaGet.json()) as {
      views: number;
      payload: { encoding?: string; summary?: unknown; compactFrames?: unknown };
    };
    expect(deltaFetched.views).toBe(1);
    expect(deltaFetched.payload.encoding).toBe('delta-v1');
    expect(deltaFetched.payload.summary).toEqual({ handsCount: 4, maxFaan: 9, mode: 'online' });
    expect(deltaFetched.payload.compactFrames).toEqual({ v: 1, base: null, deltas: [] });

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
      replaysLast7d: number;
      deltaReplays: number;
      totalReplayViews: number;
      totalReplayBytes: number;
      avgReplayBytes: number;
    };
    expect(postSummary.players).toBe(1);
    expect(postSummary.totalReplays).toBe(2);
    expect(postSummary.replaysLast7d).toBe(2);
    expect(postSummary.deltaReplays).toBe(1);
    expect(postSummary.totalReplayViews).toBe(2);
    expect(postSummary.totalReplayBytes).toBeGreaterThan(0);
    expect(postSummary.avgReplayBytes).toBe(Math.round(postSummary.totalReplayBytes / 2));

    // 7. Authenticated DELETE /replays/:id through full Worker stack (401 -> 403 -> 200 -> 404).
    const delMissingTok = await call(
      `/replays/${created.id}`,
      { method: 'DELETE', headers: { 'CF-Connecting-IP': '198.51.100.200' } },
      'ray-rep-del-401',
    );
    expect(delMissingTok.status).toBe(401);
    assertHardenedHeaders(delMissingTok, 'ray-rep-del-401');

    const delWrongTok = await call(
      `/replays/${created.id}`,
      {
        method: 'DELETE',
        headers: { 'CF-Connecting-IP': '198.51.100.200', 'X-Delete-Token': 'wrong-token' },
      },
      'ray-rep-del-403',
    );
    expect(delWrongTok.status).toBe(403);
    assertHardenedHeaders(delWrongTok, 'ray-rep-del-403');

    const delOk = await call(
      `/replays/${created.id}`,
      {
        method: 'DELETE',
        headers: {
          'CF-Connecting-IP': '198.51.100.200',
          'X-Delete-Token': created.deleteToken!,
        },
      },
      'ray-rep-del-200',
    );
    expect(delOk.status).toBe(200);
    assertHardenedHeaders(delOk, 'ray-rep-del-200');
    expect(cloudReplayDeleteResponseSchema.parse(await delOk.json())).toEqual({
      ok: true,
      id: created.id,
      deleted: true,
    });

    const getAfterDel = await call(`/replays/${created.id}`, {}, 'ray-rep-after-del');
    expect(getAfterDel.status).toBe(404);
    assertHardenedHeaders(getAfterDel, 'ray-rep-after-del');
  });

  it('drives a real multi-hand East MatchSession -> encodeFrameDeltas -> POST /replays -> D1 filter -> GET /replays/:id & /raw -> decodeFrameDeltas -> analyzeMatchFrames', async () => {
    const call = async (path: string, init: RequestInit = {}, ray = 'ray-delta-e2e') => {
      const pending: Promise<unknown>[] = [];
      const ctx = {
        waitUntil: (p: Promise<unknown>) => {
          pending.push(p);
        },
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

    // 1. Drive a real multi-hand East match through MatchSession (1 human + 3 bots).
    let clock = 1_700_000_000_000;
    const session = new MatchSession({
      botPaceMs: 0,
      now: () => clock,
      expectedMatchCode: 'DLTE2',
      dealHand: (seed) => ({ seed }),
    });

    interface RecordedFrame {
      seq: number;
      ts: number;
      state: GameState;
      events: Event[];
    }
    const frames: RecordedFrame[] = [];
    const bookmarks: Array<{ seq: number; kind: string; label: string }> = [];

    const capture = (outs: Outbound[]) => {
      for (const out of outs) {
        if (out.kind !== 'sendTo' || out.connectionId !== 'c0') continue;
        const msg = JSON.parse(JSON.stringify(out.msg)) as ServerMessage;
        if (msg.t !== 'delta') continue;
        const seq = frames.length;
        const ts = clock - 1_700_000_000_000;
        frames.push({ seq, ts, state: msg.state, events: msg.events });
        for (const ev of msg.events) {
          if (ev.t === 'handStarted') {
            bookmarks.push({
              seq,
              kind: 'hand-start',
              label: `Hand ${session.getHandMetadata().handNo}`,
            });
          } else if (ev.t === 'won' || ev.t === 'drawn-game') {
            bookmarks.push({ seq, kind: ev.t === 'won' ? 'win' : 'draw', label: ev.t });
          }
        }
      }
    };

    capture(
      session.applyClientMessage('c0', {
        t: 'hello',
        playerId: 'pHost',
        displayName: 'Host',
        matchCode: 'DLTE2',
        protocolVersion: PROTOCOL_VERSION,
      }),
    );
    capture(session.applyClientMessage('c0', { t: 'seatBot', seat: 1, kind: 'strong' }));
    capture(session.applyClientMessage('c0', { t: 'seatBot', seat: 2, kind: 'heuristic' }));
    capture(session.applyClientMessage('c0', { t: 'seatBot', seat: 3, kind: 'passive' }));
    capture(
      session.applyClientMessage('c0', {
        t: 'action',
        action: { t: 'setRules', rules: { matchLength: 'east', faanMin: 0 } },
      }),
    );

    let seed = 101;
    let handsCompleted = 0;
    let guard = 0;
    while (!session.isMatchComplete() && handsCompleted < 16 && guard++ < 4_000) {
      const st = session.getState();
      if (st.phase === 'waiting' || st.phase === 'resolved') {
        if (st.phase === 'resolved') handsCompleted++;
        if (session.isMatchComplete()) break;
        clock += 500;
        capture(
          session.applyClientMessage('c0', {
            t: 'action',
            action: { t: 'startHand', seed: seed++ },
          }),
        );
        continue;
      }
      if (st.phase === 'awaitingClaims' && st.pendingClaims) {
        if (st.pendingClaims.discard.from !== 0 && !st.pendingClaims.submitted[0]) {
          clock += 200;
          capture(
            session.applyClientMessage('c0', {
              t: 'action',
              action: { t: 'declareClaim', seat: 0, claim: { kind: 'pass' } },
            }),
          );
        }
        clock += 10_000;
        capture(session.fireAlarm(clock));
        continue;
      }
      if (st.phase === 'turn' && st.turn === 0) {
        clock += 300;
        if (!st.hasDrawn) {
          capture(
            session.applyClientMessage('c0', { t: 'action', action: { t: 'draw', seat: 0 } }),
          );
        }
        const cur = session.getState();
        if (cur.phase === 'turn' && cur.turn === 0 && cur.hands[0].length > 0) {
          const tile = cur.hands[0][cur.hands[0].length - 1]!;
          clock += 300;
          capture(
            session.applyClientMessage('c0', {
              t: 'action',
              action: { t: 'discard', seat: 0, tile },
            }),
          );
        }
        continue;
      }
      clock += 5_000;
      capture(session.fireAlarm(clock));
    }

    expect(session.isMatchComplete()).toBe(true);
    const matchSummary = session.getMatchSummary()!;
    expect(matchSummary.totalHands).toBeGreaterThanOrEqual(4);
    expect(frames.length).toBeGreaterThan(50);

    const header = {
      id: 'delta-e2e-1',
      matchCode: 'DLTE2',
      joinKind: 'online' as const,
      startedAt: 1_700_000_000_000,
      endedAt: clock,
      durationMs: clock - 1_700_000_000_000,
      handsPlayed: matchSummary.totalHands,
      engineVersion: '0.1.0',
      localSeat: 0 as const,
      players: TABLE.players,
      finalScoreboard: session.getState().scoreboard,
      rules: session.getState().rules,
    };

    // 2. Assert raw uncompressed JSON exceeds REPLAY_MAX_BYTES, while delta-v1 is well under it.
    const rawUncompressedBytes = Buffer.byteLength(
      JSON.stringify({ version: 1, record: { header, frames, bookmarks } }),
      'utf8',
    );
    expect(rawUncompressedBytes).toBeGreaterThan(REPLAY_MAX_BYTES);

    const compactFrames = encodeFrameDeltas(frames.map((f) => f.state));
    const maxFaan = frames.reduce((best, f) => {
      const fromState = f.state.lastResult?.kind === 'win' ? f.state.lastResult.faan : 0;
      const fromEvents = f.events.reduce(
        (evBest, ev) => (ev.t === 'won' ? Math.max(evBest, ev.faan) : evBest),
        0,
      );
      return Math.max(best, fromState, fromEvents);
    }, 0);

    const uploadBody = JSON.stringify({
      version: 1,
      title: 'Real East Match Delta E2E',
      encoding: 'delta-v1',
      summary: {
        handsCount: matchSummary.totalHands,
        maxFaan,
        mode: 'online',
      },
      compactFrames,
      record: {
        header,
        frames: [],
        frameMeta: frames.map(({ seq, ts, events }) => ({ seq, ts, events })),
        bookmarks,
      },
    });
    const compactBytes = Buffer.byteLength(uploadBody, 'utf8');
    expect(compactBytes).toBeLessThan(REPLAY_MAX_BYTES);

    // 3. Upload via POST /replays into real migrated node:sqlite through worker.fetch.
    const postRes = await call(
      '/replays',
      {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '198.51.100.250' },
        body: uploadBody,
      },
      'ray-delta-post',
    );
    expect(postRes.status).toBe(201);
    assertHardenedHeaders(postRes, 'ray-delta-post');
    const { id } = (await postRes.json()) as { id: string; createdAt: number };

    // 4. Verify D1 list/filter surfaces exact handsCount, maxFaan, and mode.
    const listRes = await call(`/replays?mode=online&minFaan=${maxFaan}`, {}, 'ray-delta-list');
    expect(listRes.status).toBe(200);
    assertHardenedHeaders(listRes, 'ray-delta-list');
    const listed = (await listRes.json()) as {
      replays: Array<{
        id: string;
        handsCount: number | null;
        maxFaan: number | null;
        mode: string | null;
      }>;
    };
    expect(listed.replays).toHaveLength(1);
    expect(listed.replays[0]).toMatchObject({
      id,
      handsCount: matchSummary.totalHands,
      maxFaan,
      mode: 'online',
    });

    // 5. Fetch via BOTH GET /replays/:id and GET /replays/:id/raw, decode with decodeFrameDeltas,
    // assert 100% exact deepEqual on every GameState frame, and run analyzeMatchFrames cleanly.
    const expectedAnalysis = analyzeMatchFrames(frames, 0);

    const getRes = await call(
      `/replays/${id}`,
      { headers: { 'CF-Connecting-IP': '203.0.113.250' } },
      'ray-delta-get',
    );
    expect(getRes.status).toBe(200);
    assertHardenedHeaders(getRes, 'ray-delta-get');
    expect(getRes.headers.get('X-Replay-Encoding')).toBe('delta-v1');
    const getBody = (await getRes.json()) as {
      payload: {
        encoding?: string;
        summary?: { handsCount: number; maxFaan: number; mode: string };
        compactFrames: CompactFrameStream;
        record: { frameMeta?: Array<{ seq: number; ts?: number; events: Event[] }> };
      };
    };
    expect(getBody.payload.encoding).toBe('delta-v1');
    expect(getBody.payload.summary).toEqual({
      handsCount: matchSummary.totalHands,
      maxFaan,
      mode: 'online',
    });
    expect(getBody.payload.record.frameMeta).toHaveLength(frames.length);

    const rawRes = await call(`/replays/${id}/raw`, {}, 'ray-delta-raw');
    expect(rawRes.status).toBe(200);
    assertHardenedHeaders(rawRes, 'ray-delta-raw');
    expect(rawRes.headers.get('X-Replay-Encoding')).toBe('delta-v1');
    const rawBody = (await rawRes.json()) as typeof getBody.payload;
    expect(rawBody.encoding).toBe('delta-v1');
    expect(rawBody.record.frameMeta).toHaveLength(frames.length);

    for (const fetched of [getBody.payload, rawBody]) {
      const decodedStates = decodeFrameDeltas(fetched.compactFrames);
      expect(decodedStates).toHaveLength(frames.length);
      for (let i = 0; i < frames.length; i++) {
        expect(decodedStates[i]).toEqual(frames[i]!.state);
      }
      const reconstructed: RecordedFrame[] = decodedStates.map((state, i) => ({
        seq: fetched.record.frameMeta![i]!.seq,
        ts: fetched.record.frameMeta![i]!.ts ?? 0,
        state,
        events: fetched.record.frameMeta![i]!.events,
      }));
      const decodedAnalysis = analyzeMatchFrames(reconstructed, 0);
      expect(decodedAnalysis.hands.length).toBeGreaterThanOrEqual(4);
      expect(decodedAnalysis.totalDecisions).toBeGreaterThan(0);
      expect(decodedAnalysis).toEqual(expectedAnalysis);
    }

    // 6. Verify /stats/summary reports deltaReplays === 1, replaysLast7d === 1, and exact avgReplayBytes for the uploaded compact East match replay.
    const deltaStatsRes = await call('/stats/summary?days=30', {}, 'ray-delta-stats');
    expect(deltaStatsRes.status).toBe(200);
    assertHardenedHeaders(deltaStatsRes, 'ray-delta-stats');
    const deltaSummary = (await deltaStatsRes.json()) as {
      totalReplays: number;
      recentReplays: number;
      replaysLast7d: number;
      deltaReplays: number;
      totalReplayViews: number;
      totalReplayBytes: number;
      avgReplayBytes: number;
    };
    expect(deltaSummary).toMatchObject({
      totalReplays: 1,
      recentReplays: 1,
      replaysLast7d: 1,
      deltaReplays: 1,
      totalReplayViews: 1,
    });
    expect(deltaSummary.totalReplayBytes).toBeGreaterThan(0);
    expect(deltaSummary.totalReplayBytes).toBeLessThan(REPLAY_MAX_BYTES);
    expect(deltaSummary.avgReplayBytes).toBe(deltaSummary.totalReplayBytes);
  });

  it('returns 503 with hardened headers on GET/HEAD /health?check=db when D1 is unbound or fails', async () => {
    const ctx = {
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext;

    const envNoDb: Env = {
      LobbyRegistry: env.LobbyRegistry,
      MatchRoom: env.MatchRoom,
    };
    const unboundGet = await worker.fetch(
      new Request('https://worker.test/health?check=db', {
        headers: { 'cf-ray': 'ray-db-unbound-get' },
      }),
      envNoDb,
      ctx,
    );
    expect(unboundGet.status).toBe(503);
    assertHardenedHeaders(unboundGet, 'ray-db-unbound-get');
    expect(await unboundGet.json()).toMatchObject({
      ok: false,
      d1: false,
      d1Healthy: false,
      error: 'database not configured',
    });

    const unboundHead = await worker.fetch(
      new Request('https://worker.test/health?check=db', {
        method: 'HEAD',
        headers: { 'cf-ray': 'ray-db-unbound-head' },
      }),
      envNoDb,
      ctx,
    );
    expect(unboundHead.status).toBe(503);
    assertHardenedHeaders(unboundHead, 'ray-db-unbound-head');
    expect(await unboundHead.text()).toBe('');

    const brokenEnv: Env = {
      ...env,
      STATS: {
        prepare: () => ({ bind: () => ({}) }),
        batch: async () => {
          throw new Error('SQLITE_BUSY: database locked');
        },
      } as unknown as D1Database,
    };
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const brokenGet = await worker.fetch(
        new Request('https://worker.test/health?check=1', {
          headers: { 'cf-ray': 'ray-db-broken-get' },
        }),
        brokenEnv,
        ctx,
      );
      expect(brokenGet.status).toBe(503);
      assertHardenedHeaders(brokenGet, 'ray-db-broken-get');
      const brokenText = await brokenGet.text();
      expect(brokenText).not.toContain('SQLITE_BUSY');
      expect(JSON.parse(brokenText)).toMatchObject({
        ok: false,
        d1: true,
        d1Healthy: false,
        error: 'database check failed',
      });

      const brokenHead = await worker.fetch(
        new Request('https://worker.test/health?check=db', {
          method: 'HEAD',
          headers: { 'cf-ray': 'ray-db-broken-head' },
        }),
        brokenEnv,
        ctx,
      );
      expect(brokenHead.status).toBe(503);
      assertHardenedHeaders(brokenHead, 'ray-db-broken-head');
      expect(await brokenHead.text()).toBe('');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('reports partial migration readiness on GET /health?check=db for 0001-only and 0001-0005 databases and keeps GET /health zero-query', async () => {
    const ctx = {
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext;
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    const partialSqlite: SqliteDb = new DatabaseSync(':memory:');
    try {
      // 0001 only
      partialSqlite.exec(readFileSync(resolve(MIGRATIONS_DIR, files[0]!), 'utf8'));
      const partialEnv: Env = {
        LobbyRegistry: env.LobbyRegistry,
        MatchRoom: env.MatchRoom,
        STATS: createD1Adapter(partialSqlite),
      };
      const res0001 = await worker.fetch(
        new Request('https://worker.test/health?check=db', {
          headers: { 'cf-ray': 'ray-db-0001', 'CF-Connecting-IP': '198.51.100.70' },
        }),
        partialEnv,
        ctx,
      );
      expect(res0001.status).toBe(200);
      assertHardenedHeaders(res0001, 'ray-db-0001');
      expect(await res0001.json()).toMatchObject({
        ok: true,
        d1: true,
        d1Healthy: true,
        migrations: {
          statsTable: true,
          statsIndexes: false,
          replaysTable: false,
          deleteTokenColumn: false,
          replayIndexes: false,
          replayDedupColumn: false,
          allApplied: false,
        },
      });

      // Apply 0002..0005 (missing 0006)
      for (const file of files.slice(1, 5)) {
        partialSqlite.exec(readFileSync(resolve(MIGRATIONS_DIR, file), 'utf8'));
      }
      const res0005 = await worker.fetch(
        new Request('https://worker.test/health?check=db', {
          headers: { 'cf-ray': 'ray-db-0005', 'CF-Connecting-IP': '198.51.100.71' },
        }),
        partialEnv,
        ctx,
      );
      expect(res0005.status).toBe(200);
      assertHardenedHeaders(res0005, 'ray-db-0005');
      expect(await res0005.json()).toMatchObject({
        ok: true,
        d1: true,
        d1Healthy: true,
        migrations: {
          statsTable: true,
          statsIndexes: true,
          replaysTable: true,
          deleteTokenColumn: true,
          replayIndexes: true,
          replayDedupColumn: false,
          allApplied: false,
        },
      });

      // Default GET /health never queries D1 even when batch throws.
      const throwingBatch = vi.fn(async () => {
        throw new Error('should not be called');
      });
      const defaultRes = await worker.fetch(
        new Request('https://worker.test/health', {
          headers: { 'cf-ray': 'ray-health-zero-query' },
        }),
        {
          LobbyRegistry: env.LobbyRegistry,
          MatchRoom: env.MatchRoom,
          STATS: {
            prepare: () => ({ bind: () => ({}) }),
            batch: throwingBatch,
          } as unknown as D1Database,
        },
        ctx,
      );
      expect(defaultRes.status).toBe(200);
      assertHardenedHeaders(defaultRes, 'ray-health-zero-query');
      expect(throwingBatch).not.toHaveBeenCalled();
    } finally {
      partialSqlite.close();
    }
  });

  it('canonicalizes percent-encoded /parties paths to the same MatchRoom DO and returns empty bodies on HEAD /lobbies/summary 503', async () => {
    const idSpy = vi.fn((name: string) => name as unknown as DurableObjectId);
    const partyEnv: Env = {
      ...env,
      MatchRoom: {
        idFromName: idSpy,
        get: () =>
          ({
            fetch: async () => new Response('ok', { status: 200 }),
          }) as unknown as DurableObjectStub,
      } as unknown as DurableObjectNamespace,
    };
    const ctx = {
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext;

    const r1 = await worker.fetch(
      new Request('https://worker.test/parties/match-room/%41BCDE', {
        headers: { 'cf-ray': 'ray-pct-code' },
      }),
      partyEnv,
      ctx,
    );
    expect(r1.status).toBe(200);
    assertHardenedHeaders(r1, 'ray-pct-code');

    const r2 = await worker.fetch(
      new Request('https://worker.test/parties/%6datch-room/ABCDE', {
        headers: { 'cf-ray': 'ray-pct-party' },
      }),
      partyEnv,
      ctx,
    );
    expect(r2.status).toBe(200);
    assertHardenedHeaders(r2, 'ray-pct-party');
    expect(idSpy.mock.calls.map((c) => c[0])).toEqual(['ABCDE', 'ABCDE']);

    const unboundHead = await worker.fetch(
      new Request('https://worker.test/lobbies/summary', {
        method: 'HEAD',
        headers: { 'cf-ray': 'ray-head-sum-503' },
      }),
      { ...partyEnv, LobbyRegistry: undefined as unknown as DurableObjectNamespace },
      ctx,
    );
    expect(unboundHead.status).toBe(503);
    assertHardenedHeaders(unboundHead, 'ray-head-sum-503');
    expect(await unboundHead.text()).toBe('');
  });
});
