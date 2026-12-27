import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const STATS_SCHEMA_SQL = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), '../migrations/0001_stats.sql'),
  'utf8',
);

import { DEFAULT_RULES } from '@mahjong/game-logic';
import {
  type LobbySummary,
  PROTOCOL_VERSION,
  isValidMatchCode,
  lobbyAggregateSchema,
  lobbyRoomPreviewResponseSchema,
  lobbySummarySchema,
} from '@mahjong/protocol';
import { LobbyRegistry, MAX_LOBBIES, STALE_MS } from '../src/LobbyRegistry.js';
import { LOBBY_HEARTBEAT_MS, MAX_SOCKET_BUCKETS, MatchRoom } from '../src/MatchRoom.js';
import worker, {
  type Env,
  getPartyConnectRateLimit,
  resetHealthCheckRateLimits,
  resetLobbiesRateLimits,
  resetPartyConnectRateLimits,
  resetQuickMatchRateLimits,
} from '../src/index.js';

function createFakeDoStorage() {
  const map = new Map<string, unknown>();
  let alarm: number | null = null;
  let putCalls = 0;
  let roomPutCalls = 0;
  let deleteAllCalls = 0;
  let deleteAlarmCalls = 0;
  return {
    map,
    getAlarm: () => alarm,
    getPutCalls: () => putCalls,
    /** Counts DO storage puts excluding partyserver's internal `__ps_name` fallback key. */
    getRoomPutCalls: () => roomPutCalls,
    /** Returns stored keys excluding partyserver's internal `__ps_name` fallback key. */
    getRoomKeys: () => [...map.keys()].filter((k) => k !== '__ps_name'),
    getDeleteAllCalls: () => deleteAllCalls,
    getDeleteAlarmCalls: () => deleteAlarmCalls,
    storage: {
      async get<T>(key: string): Promise<T | undefined> {
        return map.get(key) as T | undefined;
      },
      async put(key: string, value: unknown): Promise<void> {
        putCalls++;
        if (key !== '__ps_name') roomPutCalls++;
        map.set(key, value);
      },
      async delete(key: string | string[]): Promise<boolean | number> {
        if (Array.isArray(key)) {
          let n = 0;
          for (const k of key) if (map.delete(k)) n++;
          return n;
        }
        return map.delete(key);
      },
      async deleteAll(): Promise<void> {
        deleteAllCalls++;
        map.clear();
      },
      async list<T>(): Promise<Map<string, T>> {
        return new Map(map as Map<string, T>);
      },
      async setAlarm(ms: number): Promise<void> {
        alarm = ms;
      },
      async deleteAlarm(): Promise<void> {
        deleteAlarmCalls++;
        alarm = null;
      },
    },
  };
}

function createFakeLobbyState(initialEntries: Record<string, unknown> = {}) {
  const backing = createFakeDoStorage();
  for (const [k, v] of Object.entries(initialEntries)) backing.map.set(k, v);
  const state = {
    storage: backing.storage,
    blockConcurrencyWhile(fn: () => Promise<void>) {
      return fn();
    },
  } as unknown as DurableObjectState;
  return { state, backing };
}

interface FakeConn {
  id: string;
  server: string;
  state: unknown;
  sent: unknown[];
  closed: boolean;
  send(data: string): void;
  close(): void;
  setState(next: unknown): void;
}

function makeFakeConn(id: string, server: string, initialState: unknown = null): FakeConn {
  const conn: FakeConn = {
    id,
    server,
    state: initialState,
    sent: [],
    closed: false,
    send(data: string) {
      this.sent.push(JSON.parse(data));
    },
    close() {
      this.closed = true;
    },
    setState(next: unknown) {
      this.state = next;
    },
  };
  return conn;
}

/** A booted room, or with `cold` one that no request, socket, or alarm has reached yet. */
async function mountMatchRoom(opts?: {
  code?: string;
  cold?: boolean;
  registryFetch?: (url: string, init?: RequestInit) => Promise<Response>;
  storage?: ReturnType<typeof createFakeDoStorage>;
  statsDb?: D1Database;
}) {
  const code = opts?.code ?? 'ABCDE';
  const backing = opts?.storage ?? createFakeDoStorage();
  const conns = new Map<string, FakeConn>();
  const broadcasts: unknown[] = [];
  const registryCalls: { url: string; body: unknown }[] = [];

  const registryStub = {
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const url = typeof input === 'string' ? input : input.toString();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      registryCalls.push({ url, body });
      if (opts?.registryFetch) return opts.registryFetch(url, init);
      return new Response('ok', { status: 200 });
    },
  };

  const env = {
    LobbyRegistry: {
      idFromName: (name: string) => name,
      get: () => registryStub,
    },
    ...(opts?.statsDb ? { STATS: opts.statsDb } : {}),
  };

  const ctx = {
    id: { toString: () => code },
    storage: backing.storage,
    getWebSockets: () => [],
    waitUntil: () => undefined,
    blockConcurrencyWhile: <T>(fn: () => Promise<T>) => fn(),
  };

  const room = new MatchRoom(ctx as unknown as DurableObjectState, env as never);
  Object.defineProperty(room, 'getConnection', {
    value: (id: string) => conns.get(id),
    configurable: true,
  });
  Object.defineProperty(room, 'getConnections', {
    value: () => conns.values(),
    configurable: true,
  });
  Object.defineProperty(room, 'broadcast', {
    value: (msg: string) => {
      const parsed = JSON.parse(msg);
      broadcasts.push(parsed);
      for (const c of conns.values()) c.sent.push(parsed);
    },
    configurable: true,
  });
  if (!opts?.cold) await room.setName(code);

  return {
    room,
    conns,
    broadcasts,
    registryCalls,
    backing,
    addConn(id: string, initialState: unknown = null) {
      const c = makeFakeConn(id, code, initialState);
      conns.set(id, c);
      return c;
    },
    removeConn(id: string) {
      conns.delete(id);
    },
  };
}

describe('worker router (src/index.ts)', () => {
  const fakeCtx = {
    waitUntil: () => undefined,
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;

  function makeEnv(overrides?: Partial<Env>): Env {
    const matchRoomStub = {
      fetch: vi.fn(async () => new Response('match-room-ok', { status: 200 })),
    };
    const lobbyStub = {
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const u =
          typeof input === 'string'
            ? input
            : input instanceof Request
              ? input.url
              : input.toString();
        const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
        if (u.endsWith('/quick-match')) {
          return new Response(JSON.stringify({ matchCode: 'ABCDE', created: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
          });
        }
        if (u.endsWith('/summary')) {
          const headers = {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, max-age=5',
          };
          if (method === 'HEAD') return new Response(null, { status: 200, headers });
          return new Response(
            JSON.stringify({
              openLobbies: 2,
              activeMatches: 1,
              totalPlayers: 7,
              totalViewers: 3,
            }),
            { status: 200, headers },
          );
        }
        return new Response(JSON.stringify({ lobbies: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    };
    return {
      MatchRoom: {
        idFromName: vi.fn((name: string) => `mr:${name}` as unknown as DurableObjectId),
        get: vi.fn(() => matchRoomStub as unknown as DurableObjectStub),
      } as unknown as DurableObjectNamespace,
      LobbyRegistry: {
        idFromName: vi.fn((name: string) => `lr:${name}` as unknown as DurableObjectId),
        get: vi.fn(() => lobbyStub as unknown as DurableObjectStub),
      } as unknown as DurableObjectNamespace,
      ...overrides,
    };
  }

  beforeEach(() => {
    resetQuickMatchRateLimits();
    resetLobbiesRateLimits();
    resetHealthCheckRateLimits();
  });

  it('serves GET and HEAD /health with ok, d1, statsConfigured, and protocolVersion diagnostics', async () => {
    const env = makeEnv();
    const headRes = await worker.fetch(
      new Request('https://worker.test/health', { method: 'HEAD' }),
      env,
      fakeCtx,
    );
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(await headRes.text()).toBe('');

    const res = await worker.fetch(new Request('https://worker.test/health'), env, fakeCtx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      d1: false,
      statsConfigured: false,
      lobbiesConfigured: true,
      protocolVersion: PROTOCOL_VERSION,
    });

    const envWithDb = makeEnv({ STATS: {} as D1Database });
    const res2 = await worker.fetch(new Request('https://worker.test/health'), envWithDb, fakeCtx);
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({
      ok: true,
      d1: true,
      statsConfigured: true,
      lobbiesConfigured: true,
      protocolVersion: PROTOCOL_VERSION,
    });

    const envNoLobbies = makeEnv({
      LobbyRegistry: undefined as unknown as DurableObjectNamespace,
    });
    const res3 = await worker.fetch(
      new Request('https://worker.test/health'),
      envNoLobbies,
      fakeCtx,
    );
    expect(res3.status).toBe(200);
    expect(await res3.json()).toEqual({
      ok: true,
      d1: false,
      statsConfigured: false,
      lobbiesConfigured: false,
      protocolVersion: PROTOCOL_VERSION,
    });
  });

  it('supports GET and HEAD /health?check=db (and ?check=1) live D1 probes with 503 failure handling and rate limiting', async () => {
    // 1. Unbound D1 -> 503 on both GET and HEAD.
    const envUnbound = makeEnv();
    const unboundGet = await worker.fetch(
      new Request('https://worker.test/health?check=db', {
        headers: { 'CF-Connecting-IP': '198.51.100.1' },
      }),
      envUnbound,
      fakeCtx,
    );
    expect(unboundGet.status).toBe(503);
    expect(await unboundGet.json()).toEqual({
      ok: false,
      d1: false,
      d1Healthy: false,
      statsConfigured: false,
      lobbiesConfigured: true,
      protocolVersion: PROTOCOL_VERSION,
      error: 'database not configured',
    });

    const unboundHead = await worker.fetch(
      new Request('https://worker.test/health?check=1', {
        method: 'HEAD',
        headers: { 'CF-Connecting-IP': '198.51.100.1' },
      }),
      envUnbound,
      fakeCtx,
    );
    expect(unboundHead.status).toBe(503);
    expect(await unboundHead.text()).toBe('');

    // 2. Healthy D1 -> executes SELECT 1 AS ok and returns 200 with d1Healthy & d1LatencyMs.
    const queries: string[] = [];
    const healthyDb = {
      prepare(sql: string) {
        queries.push(sql);
        return {
          bind() {
            return { sql };
          },
        };
      },
      async batch() {
        return [{ results: [{ ok: 1 }] }];
      },
    } as unknown as D1Database;
    const envHealthy = makeEnv({ STATS: healthyDb });

    const okGet = await worker.fetch(
      new Request('https://worker.test/health?check=DB', {
        headers: { 'CF-Connecting-IP': '198.51.100.2' },
      }),
      envHealthy,
      fakeCtx,
    );
    expect(okGet.status).toBe(200);
    const okBody = (await okGet.json()) as {
      ok: boolean;
      d1: boolean;
      d1Healthy: boolean;
      d1LatencyMs: number;
      statsConfigured: boolean;
      lobbiesConfigured: boolean;
      protocolVersion: number;
      migrations: Record<string, boolean>;
    };
    expect(okBody).toMatchObject({
      ok: true,
      d1: true,
      d1Healthy: true,
      statsConfigured: true,
      lobbiesConfigured: true,
      protocolVersion: PROTOCOL_VERSION,
      migrations: {
        statsTable: false,
        statsIndexes: false,
        replaysTable: false,
        deleteTokenColumn: false,
        replayIndexes: false,
        replayDedupColumn: false,
        allApplied: false,
      },
    });
    expect(typeof okBody.d1LatencyMs).toBe('number');
    expect(okBody.d1LatencyMs).toBeGreaterThanOrEqual(0);
    expect(queries).toEqual([
      'SELECT 1 AS ok',
      "SELECT type, name FROM sqlite_master WHERE type IN ('table', 'index')",
      'PRAGMA table_info(replays)',
    ]);

    const okHead = await worker.fetch(
      new Request('https://worker.test/health?check=1', {
        method: 'HEAD',
        headers: { 'CF-Connecting-IP': '198.51.100.2' },
      }),
      envHealthy,
      fakeCtx,
    );
    expect(okHead.status).toBe(200);
    expect(await okHead.text()).toBe('');

    // 3. Throwing D1 -> logs health_db_check_failed and returns 503 without leaking raw error details.
    const failingDb = {
      prepare() {
        return {
          bind() {
            return {};
          },
        };
      },
      async batch() {
        throw new Error('D1_ERROR: internal secret connection string xyz');
      },
    } as unknown as D1Database;
    const envFailing = makeEnv({ STATS_DB: failingDb });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const failGet = await worker.fetch(
        new Request('https://worker.test/health?check=db', {
          headers: { 'CF-Connecting-IP': '198.51.100.3' },
        }),
        envFailing,
        fakeCtx,
      );
      expect(failGet.status).toBe(503);
      const failText = await failGet.text();
      expect(failText).not.toContain('secret connection string');
      const failJson = JSON.parse(failText) as Record<string, unknown>;
      expect(failJson).toMatchObject({
        ok: false,
        d1: true,
        d1Healthy: false,
        statsConfigured: true,
        lobbiesConfigured: true,
        protocolVersion: PROTOCOL_VERSION,
        error: 'database check failed',
      });
      expect(typeof failJson.d1LatencyMs).toBe('number');

      const failHead = await worker.fetch(
        new Request('https://worker.test/health?check=db', {
          method: 'HEAD',
          headers: { 'CF-Connecting-IP': '198.51.100.3' },
        }),
        envFailing,
        fakeCtx,
      );
      expect(failHead.status).toBe(503);
      expect(await failHead.text()).toBe('');

      const logged = errSpy.mock.calls.map(
        (c) => JSON.parse(String(c[0])) as Record<string, unknown>,
      );
      expect(logged.some((e) => e.event === 'health_db_check_failed')).toBe(true);
    } finally {
      errSpy.mockRestore();
    }

    // 4. Rate limit (30/min per IP) -> 31st request returns 429 with Retry-After, while default /health stays instant.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      for (let i = 0; i < 30; i++) {
        const res = await worker.fetch(
          new Request('https://worker.test/health?check=db', {
            headers: { 'CF-Connecting-IP': '198.51.100.99' },
          }),
          envHealthy,
          fakeCtx,
        );
        expect(res.status).toBe(200);
      }

      const limitedGet = await worker.fetch(
        new Request('https://worker.test/health?check=db', {
          headers: { 'CF-Connecting-IP': '198.51.100.99' },
        }),
        envHealthy,
        fakeCtx,
      );
      expect(limitedGet.status).toBe(429);
      expect(Number(limitedGet.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
      expect(await limitedGet.json()).toEqual({ error: 'too many health check requests' });

      const limitedHead = await worker.fetch(
        new Request('https://worker.test/health?check=1', {
          method: 'HEAD',
          headers: { 'CF-Connecting-IP': '198.51.100.99' },
        }),
        envHealthy,
        fakeCtx,
      );
      expect(limitedHead.status).toBe(429);
      expect(Number(limitedHead.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
      expect(await limitedHead.text()).toBe('');

      // Default zero-query /health from the same IP is NOT blocked by the DB probe limiter.
      const defaultHealth = await worker.fetch(
        new Request('https://worker.test/health', {
          headers: { 'CF-Connecting-IP': '198.51.100.99' },
        }),
        envHealthy,
        fakeCtx,
      );
      expect(defaultHealth.status).toBe(200);

      // Independent IP is unaffected.
      const otherIp = await worker.fetch(
        new Request('https://worker.test/health?check=db', {
          headers: { 'CF-Connecting-IP': '198.51.100.100' },
        }),
        envHealthy,
        fakeCtx,
      );
      expect(otherIp.status).toBe(200);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('proxies GET /lobbies (forwarding filter query params) and answers OPTIONS preflight', async () => {
    const env = makeEnv();
    const pre = await worker.fetch(
      new Request('https://worker.test/lobbies', { method: 'OPTIONS' }),
      env,
      fakeCtx,
    );
    expect(pre.status).toBe(200);
    expect(pre.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const res = await worker.fetch(
      new Request('https://worker.test/lobbies?faanMin=3&hasOpenSeat=true&phase=waiting'),
      env,
      fakeCtx,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ lobbies: [] });

    const stub = (env.LobbyRegistry.get as ReturnType<typeof vi.fn>).mock.results[0]?.value as {
      fetch: ReturnType<typeof vi.fn>;
    };
    expect(stub.fetch).toHaveBeenCalledWith(
      'http://internal/list?faanMin=3&hasOpenSeat=true&phase=waiting',
    );
  });

  it('rejects invalid match codes with 400 and blocks direct LobbyRegistry party routing with 404', async () => {
    const env = makeEnv();
    const badCode = await worker.fetch(
      new Request('https://worker.test/parties/match-room/bad-code-123'),
      env,
      fakeCtx,
    );
    expect(badCode.status).toBe(400);

    const forbiddenParty = await worker.fetch(
      new Request('https://worker.test/parties/lobby-registry/global/register', {
        method: 'POST',
        body: '{}',
      }),
      env,
      fakeCtx,
    );
    expect(forbiddenParty.status).toBe(404);
  });

  it('routes valid 5-char match codes to MatchRoom, canonicalizes percent-encoded /parties segments, and returns 404 for unknown paths', async () => {
    resetPartyConnectRateLimits();
    const env = makeEnv();
    const ok = await worker.fetch(
      new Request('https://worker.test/parties/match-room/ABCDE'),
      env,
      fakeCtx,
    );
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('match-room-ok');

    // Percent-encoded room code must resolve to the SAME canonical DO (`ABCDE`), never a split-brain `%41BCDE` DO.
    const encodedCode = await worker.fetch(
      new Request('https://worker.test/parties/match-room/%41BCDE'),
      env,
      fakeCtx,
    );
    expect(encodedCode.status).toBe(200);
    expect(await encodedCode.text()).toBe('match-room-ok');

    // Percent-encoded party name must resolve cleanly to `match-room` (never 503).
    const encodedParty = await worker.fetch(
      new Request('https://worker.test/parties/%6datch-room/ABCDE'),
      env,
      fakeCtx,
    );
    expect(encodedParty.status).toBe(200);
    expect(await encodedParty.text()).toBe('match-room-ok');

    const idCalls = (env.MatchRoom.idFromName as ReturnType<typeof vi.fn>).mock.calls.map(
      (c) => c[0],
    );
    expect(idCalls).toEqual(['ABCDE', 'ABCDE', 'ABCDE']);

    const nf = await worker.fetch(new Request('https://worker.test/nope'), env, fakeCtx);
    expect(nf.status).toBe(404);
  });

  it('sets canonical x-partykit-room and strips untrusted x-partykit-props when routing to MatchRoom', async () => {
    resetPartyConnectRateLimits();
    const env = makeEnv();
    const res = await worker.fetch(
      new Request('https://worker.test/parties/match-room/%41BCDE', {
        headers: {
          'x-partykit-room': 'SPOOF',
          'x-partykit-props': 'not-valid-base64!!!',
        },
      }),
      env,
      fakeCtx,
    );
    expect(res.status).toBe(200);
    const stub = env.MatchRoom.get('ABCDE' as unknown as DurableObjectId) as unknown as {
      fetch: ReturnType<typeof vi.fn>;
    };
    const forwarded = stub.fetch.mock.calls.at(-1)?.[0] as Request;
    expect(forwarded.headers.get('x-partykit-room')).toBe('ABCDE');
    expect(forwarded.headers.get('x-partykit-props')).toBeNull();
  });

  it('rate-limits /parties/match-room/:code upgrades per IP with 429, Retry-After, and CORS headers', async () => {
    resetPartyConnectRateLimits();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const env = makeEnv();
      const ip = '198.51.100.88';
      const maxConnects = getPartyConnectRateLimit();
      for (let i = 0; i < maxConnects; i++) {
        const res = await worker.fetch(
          new Request('https://worker.test/parties/match-room/ABCDE', {
            headers: { 'CF-Connecting-IP': ip },
          }),
          env,
          fakeCtx,
        );
        expect(res.status).toBe(200);
      }

      const blocked = await worker.fetch(
        new Request('https://worker.test/parties/match-room/ABCDE', {
          headers: { 'CF-Connecting-IP': ip },
        }),
        env,
        fakeCtx,
      );
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
      expect(blocked.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(await blocked.json()).toEqual({ error: 'too many room connection requests' });

      // Another IP stays unaffected.
      const otherIp = await worker.fetch(
        new Request('https://worker.test/parties/match-room/ABCDE', {
          headers: { 'CF-Connecting-IP': '198.51.100.89' },
        }),
        env,
        fakeCtx,
      );
      expect(otherIp.status).toBe(200);
    } finally {
      resetPartyConnectRateLimits();
      warnSpy.mockRestore();
    }
  });

  it('handles POST /quick-match with validation, CORS preflight, and size limits', async () => {
    const env = makeEnv();
    const pre = await worker.fetch(
      new Request('https://worker.test/quick-match', { method: 'OPTIONS' }),
      env,
      fakeCtx,
    );
    expect(pre.status).toBe(200);
    expect(pre.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const okEmpty = await worker.fetch(
      new Request('https://worker.test/quick-match', { method: 'POST' }),
      env,
      fakeCtx,
    );
    expect(okEmpty.status).toBe(200);
    expect(await okEmpty.json()).toEqual({ matchCode: 'ABCDE', created: true });

    const okFiltered = await worker.fetch(
      new Request('https://worker.test/quick-match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ faanMin: 3 }),
      }),
      env,
      fakeCtx,
    );
    expect(okFiltered.status).toBe(200);

    const badJson = await worker.fetch(
      new Request('https://worker.test/quick-match', { method: 'POST', body: '{bad' }),
      env,
      fakeCtx,
    );
    expect(badJson.status).toBe(400);

    const badFaan = await worker.fetch(
      new Request('https://worker.test/quick-match', {
        method: 'POST',
        body: JSON.stringify({ faanMin: 99 }),
      }),
      env,
      fakeCtx,
    );
    expect(badFaan.status).toBe(400);

    const tooLarge = await worker.fetch(
      new Request('https://worker.test/quick-match', {
        method: 'POST',
        body: 'x'.repeat(2048),
      }),
      env,
      fakeCtx,
    );
    expect(tooLarge.status).toBe(413);
  });

  it('stops reading a POST /quick-match body as soon as it is too large', async () => {
    let chunks = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunks += 1;
        controller.enqueue(new Uint8Array(1024));
        if (chunks === 1000) controller.close();
      },
    });
    const res = await worker.fetch(
      new Request('https://worker.test/quick-match', {
        method: 'POST',
        body: endless,
        duplex: 'half',
      } as RequestInit),
      makeEnv(),
      fakeCtx,
    );
    expect(res.status).toBe(413);
    expect(chunks).toBeLessThan(5);
  });

  it('rate-limits POST /quick-match per IP with 429 and Retry-After', async () => {
    const env = makeEnv();
    for (let i = 0; i < 20; i++) {
      const ok = await worker.fetch(
        new Request('https://worker.test/quick-match', {
          method: 'POST',
          headers: { 'CF-Connecting-IP': '198.51.100.42' },
          body: '{}',
        }),
        env,
        fakeCtx,
      );
      expect(ok.status).toBe(200);
    }

    const limited = await worker.fetch(
      new Request('https://worker.test/quick-match', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '198.51.100.42' },
        body: '{}',
      }),
      env,
      fakeCtx,
    );
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
    expect(limited.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it('routes /replays requests through worker.fetch', async () => {
    const env = makeEnv();
    const pre = await worker.fetch(
      new Request('https://worker.test/replays', { method: 'OPTIONS' }),
      env,
      fakeCtx,
    );
    expect(pre.status).toBe(200);
    expect(pre.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const unbound = await worker.fetch(
      new Request('https://worker.test/replays', { method: 'POST', body: '{}' }),
      env,
      fakeCtx,
    );
    expect(unbound.status).toBe(503);
  });

  it('attaches X-Request-Id on all HTTP responses (reusing cf-ray or generating hex) and logs requestId', async () => {
    const env = makeEnv();

    // Reuses Cloudflare cf-ray header when present.
    const withRay = await worker.fetch(
      new Request('https://worker.test/health', { headers: { 'cf-ray': '8a1b2c3d4e5f-HKG' } }),
      env,
      fakeCtx,
    );
    expect(withRay.status).toBe(200);
    expect(withRay.headers.get('X-Request-Id')).toBe('8a1b2c3d4e5f-HKG');
    expect(withRay.headers.get('Access-Control-Expose-Headers')).toContain('X-Request-Id');

    // Generates a 16-char hex ID when cf-ray is absent (including on 404 responses).
    const generated = await worker.fetch(new Request('https://worker.test/nope'), env, fakeCtx);
    expect(generated.status).toBe(404);
    expect(generated.headers.get('X-Request-Id')).toMatch(/^[0-9a-f]{16}$/);
  });

  it('sets Cache-Control: public, max-age=2 on unfiltered GET /lobbies and rate-limits at 60/60s with 429', async () => {
    const env = makeEnv();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const unfiltered = await worker.fetch(
        new Request('https://worker.test/lobbies', {
          headers: { 'CF-Connecting-IP': '198.51.100.77', 'cf-ray': 'ray-lob-1' },
        }),
        env,
        fakeCtx,
      );
      expect(unfiltered.status).toBe(200);
      expect(unfiltered.headers.get('Cache-Control')).toBe('public, max-age=2');
      expect(unfiltered.headers.get('X-Request-Id')).toBe('ray-lob-1');

      for (let i = 1; i < 60; i++) {
        const res = await worker.fetch(
          new Request('https://worker.test/lobbies', {
            headers: { 'CF-Connecting-IP': '198.51.100.77' },
          }),
          env,
          fakeCtx,
        );
        expect(res.status).toBe(200);
      }

      const limited = await worker.fetch(
        new Request('https://worker.test/lobbies', {
          headers: { 'CF-Connecting-IP': '198.51.100.77', 'cf-ray': 'ray-lob-429' },
        }),
        env,
        fakeCtx,
      );
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
      expect(limited.headers.get('X-Request-Id')).toBe('ray-lob-429');
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"requestId":"ray-lob-429"'));

      const limitedHead = await worker.fetch(
        new Request('https://worker.test/lobbies', {
          method: 'HEAD',
          headers: { 'CF-Connecting-IP': '198.51.100.77', 'cf-ray': 'ray-lob-head-429' },
        }),
        env,
        fakeCtx,
      );
      expect(limitedHead.status).toBe(429);
      expect(Number(limitedHead.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
      expect(limitedHead.headers.get('X-Request-Id')).toBe('ray-lob-head-429');
      expect(limitedHead.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(await limitedHead.text()).toBe('');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('serves GET and HEAD /lobbies with ETag, If-None-Match 304 (strong, weak, multi-tag, wildcard), Cache-Control, CORS, and error parity', async () => {
    const env = makeEnv();

    const pre = await worker.fetch(
      new Request('https://worker.test/lobbies', { method: 'OPTIONS' }),
      env,
      fakeCtx,
    );
    expect(pre.status).toBe(200);
    expect(pre.headers.get('Access-Control-Allow-Methods')).toBe('GET, HEAD, OPTIONS');
    expect(pre.headers.get('Access-Control-Allow-Headers')).toContain('If-None-Match');

    const badMethod = await worker.fetch(
      new Request('https://worker.test/lobbies', { method: 'DELETE' }),
      env,
      fakeCtx,
    );
    expect(badMethod.status).toBe(405);
    expect(badMethod.headers.get('Allow')).toBe('GET, HEAD, OPTIONS');

    const getRes = await worker.fetch(
      new Request('https://worker.test/lobbies', {
        headers: { 'CF-Connecting-IP': '198.51.100.81', 'cf-ray': 'ray-lob-etag-get' },
      }),
      env,
      fakeCtx,
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('Cache-Control')).toBe('public, max-age=2');
    expect(getRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(getRes.headers.get('Access-Control-Expose-Headers')).toContain('ETag');
    expect(getRes.headers.get('Access-Control-Expose-Headers')).toContain('X-Request-Id');
    expect(getRes.headers.get('Content-Type')).toBe('application/json');
    const etag = getRes.headers.get('ETag');
    expect(etag).toMatch(/^"lobbies-[0-9a-f]{16}"$/);
    expect(await getRes.json()).toEqual({ lobbies: [] });

    const headRes = await worker.fetch(
      new Request('https://worker.test/lobbies', {
        method: 'HEAD',
        headers: { 'CF-Connecting-IP': '198.51.100.81', 'cf-ray': 'ray-lob-etag-head' },
      }),
      env,
      fakeCtx,
    );
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('Cache-Control')).toBe('public, max-age=2');
    expect(headRes.headers.get('ETag')).toBe(etag);
    expect(headRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(headRes.headers.get('Access-Control-Expose-Headers')).toBe(
      getRes.headers.get('Access-Control-Expose-Headers'),
    );
    expect(headRes.headers.get('Content-Type')).toBe('application/json');
    expect(await headRes.text()).toBe('');

    // Strong, weak, multi-tag, and wildcard If-None-Match hits -> 304 on GET and HEAD.
    for (const inm of [etag!, `W/${etag!}`, `"other-tag", W/${etag!}`, '*']) {
      const get304 = await worker.fetch(
        new Request('https://worker.test/lobbies', {
          headers: {
            'CF-Connecting-IP': '198.51.100.82',
            'If-None-Match': inm,
          },
        }),
        env,
        fakeCtx,
      );
      expect(get304.status, `GET If-None-Match: ${inm}`).toBe(304);
      expect(get304.headers.get('ETag')).toBe(etag);
      expect(get304.headers.get('Cache-Control')).toBe('public, max-age=2');
      expect(get304.headers.get('Content-Type')).toBeNull();
      expect(get304.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(await get304.text()).toBe('');

      const head304 = await worker.fetch(
        new Request('https://worker.test/lobbies', {
          method: 'HEAD',
          headers: {
            'CF-Connecting-IP': '198.51.100.82',
            'If-None-Match': inm,
          },
        }),
        env,
        fakeCtx,
      );
      expect(head304.status, `HEAD If-None-Match: ${inm}`).toBe(304);
      expect(head304.headers.get('ETag')).toBe(etag);
      expect(head304.headers.get('Cache-Control')).toBe('public, max-age=2');
      expect(head304.headers.get('Content-Type')).toBeNull();
      expect(await head304.text()).toBe('');
    }

    // Mismatched If-None-Match -> 200 with full JSON body and current ETag.
    const miss = await worker.fetch(
      new Request('https://worker.test/lobbies', {
        headers: {
          'CF-Connecting-IP': '198.51.100.83',
          'If-None-Match': '"other-tag", "lobbies-0000000000000000"',
        },
      }),
      env,
      fakeCtx,
    );
    expect(miss.status).toBe(200);
    expect(miss.headers.get('ETag')).toBe(etag);
    expect(await miss.json()).toEqual({ lobbies: [] });

    // Filtered response preserves upstream Cache-Control: no-store (or defaults to no-store)
    // and supports ETag / 304 and HEAD 200 / 304; upstream 400 returns empty body on HEAD.
    const filteredEnv = makeEnv({
      LobbyRegistry: {
        idFromName: () => ({ toString: () => 'global' }) as DurableObjectId,
        get: () =>
          ({
            fetch: async (input: string) => {
              if (input.includes('faanMin=invalid')) {
                return new Response(JSON.stringify({ error: 'invalid faanMin filter' }), {
                  status: 400,
                  headers: {
                    'Content-Type': 'application/json',
                    'Access-Control-Allow-Origin': '*',
                    'Cache-Control': 'no-store',
                  },
                });
              }
              const payload = {
                lobbies: input.includes('faanMin=3') ? [{ code: 'ABCDE' }] : [],
              };
              return new Response(JSON.stringify(payload), {
                status: 200,
                headers: {
                  'Content-Type': 'application/json',
                  'Access-Control-Allow-Origin': '*',
                  'Cache-Control': input.includes('faanMin=3') ? 'no-store' : 'public, max-age=2',
                },
              });
            },
          }) as unknown as DurableObjectStub,
      } as unknown as DurableObjectNamespace,
    });

    const filteredGet = await worker.fetch(
      new Request('https://worker.test/lobbies?faanMin=3', {
        headers: { 'CF-Connecting-IP': '198.51.100.84' },
      }),
      filteredEnv,
      fakeCtx,
    );
    expect(filteredGet.status).toBe(200);
    expect(filteredGet.headers.get('Cache-Control')).toBe('no-store');
    const filteredEtag = filteredGet.headers.get('ETag');
    expect(filteredEtag).toMatch(/^"lobbies-[0-9a-f]{16}"$/);
    expect(filteredEtag).not.toBe(etag);
    expect(await filteredGet.json()).toEqual({ lobbies: [{ code: 'ABCDE' }] });

    const filtered304 = await worker.fetch(
      new Request('https://worker.test/lobbies?faanMin=3', {
        headers: {
          'CF-Connecting-IP': '198.51.100.84',
          'If-None-Match': `W/${filteredEtag!}`,
        },
      }),
      filteredEnv,
      fakeCtx,
    );
    expect(filtered304.status).toBe(304);
    expect(filtered304.headers.get('Cache-Control')).toBe('no-store');
    expect(filtered304.headers.get('ETag')).toBe(filteredEtag);
    expect(await filtered304.text()).toBe('');

    const filteredHead = await worker.fetch(
      new Request('https://worker.test/lobbies?faanMin=3', {
        method: 'HEAD',
        headers: { 'CF-Connecting-IP': '198.51.100.84' },
      }),
      filteredEnv,
      fakeCtx,
    );
    expect(filteredHead.status).toBe(200);
    expect(filteredHead.headers.get('Cache-Control')).toBe('no-store');
    expect(filteredHead.headers.get('ETag')).toBe(filteredEtag);
    expect(await filteredHead.text()).toBe('');

    const badFilterHead = await worker.fetch(
      new Request('https://worker.test/lobbies?faanMin=invalid', {
        method: 'HEAD',
        headers: { 'CF-Connecting-IP': '198.51.100.84' },
      }),
      filteredEnv,
      fakeCtx,
    );
    expect(badFilterHead.status).toBe(400);
    expect(await badFilterHead.text()).toBe('');

    // Unbound LobbyRegistry and throwing DO stub return 503 with empty body on HEAD.
    const unboundHead = await worker.fetch(
      new Request('https://worker.test/lobbies', { method: 'HEAD' }),
      makeEnv({ LobbyRegistry: undefined as unknown as DurableObjectNamespace }),
      fakeCtx,
    );
    expect(unboundHead.status).toBe(503);
    expect(unboundHead.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(await unboundHead.text()).toBe('');

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const throwingEnv = makeEnv({
        LobbyRegistry: {
          idFromName: () => ({ toString: () => 'global' }) as DurableObjectId,
          get: () =>
            ({
              fetch: async () => {
                throw new Error('DO unavailable');
              },
            }) as unknown as DurableObjectStub,
        } as unknown as DurableObjectNamespace,
      });
      const throwHead = await worker.fetch(
        new Request('https://worker.test/lobbies', {
          method: 'HEAD',
          headers: { 'CF-Connecting-IP': '198.51.100.85' },
        }),
        throwingEnv,
        fakeCtx,
      );
      expect(throwHead.status).toBe(503);
      expect(throwHead.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(await throwHead.text()).toBe('');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('enforces unified security, CORS, X-Request-Id, 405 Allow headers, OPTIONS preflight, and safe 500s across all routes', async () => {
    const env = makeEnv();
    const cases = [
      { req: new Request('https://worker.test/health'), status: 200 },
      { req: new Request('https://worker.test/health', { method: 'DELETE' }), status: 405 },
      { req: new Request('https://worker.test/lobbies', { method: 'POST' }), status: 405 },
      { req: new Request('https://worker.test/lobbies/summary', { method: 'POST' }), status: 405 },
      { req: new Request('https://worker.test/quick-match', { method: 'GET' }), status: 405 },
      { req: new Request('https://worker.test/stats', { method: 'POST' }), status: 405 },
      { req: new Request('https://worker.test/stats/summary', { method: 'POST' }), status: 405 },
      { req: new Request('https://worker.test/stats/event', { method: 'GET' }), status: 405 },
      { req: new Request('https://worker.test/replays', { method: 'DELETE' }), status: 405 },
      {
        req: new Request('https://worker.test/replays/AbCdEf1234', { method: 'POST' }),
        status: 405,
      },
      { req: new Request('https://worker.test/nope'), status: 404 },
      { req: new Request('https://worker.test/parties/match-room/bad'), status: 400 },
    ];
    for (const { req, status } of cases) {
      const res = await worker.fetch(req, env, fakeCtx);
      expect(res.status, `${req.method} ${req.url}`).toBe(status);
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
      expect(res.headers.get('X-Request-Id')).toBeTruthy();
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
      if (status === 405) {
        expect(res.headers.get('Allow')).toBeTruthy();
      }
    }

    // OPTIONS preflight works cleanly on every public API route.
    for (const path of [
      '/health',
      '/lobbies',
      '/lobbies/summary',
      '/quick-match',
      '/stats/event',
      '/replays',
      '/replays/AbCdEf1234',
    ]) {
      const pre = await worker.fetch(
        new Request(`https://worker.test${path}`, { method: 'OPTIONS' }),
        env,
        fakeCtx,
      );
      expect(pre.status, `OPTIONS ${path}`).toBe(200);
      expect(pre.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(pre.headers.get('X-Request-Id')).toBeTruthy();
    }

    // Internal 500 error formatting never leaks stack traces or raw SQL errors.
    const brokenDb = {
      prepare: () => ({ bind: () => ({}) }),
      batch: async () => {
        throw new Error('SECRET_INTERNAL_STACK_LEAK at /srv/db.ts:99');
      },
    } as unknown as D1Database;
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const envBroken = makeEnv({ STATS: brokenDb });
      const res500 = await worker.fetch(
        new Request('https://worker.test/replays/AbCdEf1234'),
        envBroken,
        fakeCtx,
      );
      expect(res500.status).toBe(500);
      expect(res500.headers.get('X-Request-Id')).toBeTruthy();
      expect(res500.headers.get('X-Content-Type-Options')).toBe('nosniff');
      const bodyText = await res500.text();
      expect(bodyText).not.toContain('SECRET_INTERNAL_STACK_LEAK');
      expect(bodyText).not.toContain('/srv/db.ts');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('normalizes trailing slashes, safely rejects malformed percent-encoding (never 500), and serves hardened OPTIONS preflight across every endpoint', async () => {
    const env = makeEnv({
      LobbyRegistry: {
        idFromName: () => ({ toString: () => 'global' }) as DurableObjectId,
        get: () =>
          ({
            fetch: async (url: string) => {
              if (url.includes('/summary')) {
                return new Response(
                  JSON.stringify({
                    openLobbies: 0,
                    activeMatches: 0,
                    totalPlayers: 0,
                    totalViewers: 0,
                  }),
                  { status: 200, headers: { 'Content-Type': 'application/json' } },
                );
              }
              return new Response(JSON.stringify({ lobbies: [] }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              });
            },
          }) as unknown as DurableObjectStub,
      } as unknown as DurableObjectNamespace,
    });

    const assertHardened = (res: Response, label: string, expectCors = true) => {
      expect(res.status, `${label} must never 500`).not.toBe(500);
      expect(res.headers.get('X-Request-Id'), `${label} X-Request-Id`).toBeTruthy();
      expect(res.headers.get('X-Content-Type-Options'), `${label} nosniff`).toBe('nosniff');
      expect(res.headers.get('Referrer-Policy'), `${label} no-referrer`).toBe('no-referrer');
      if (expectCors) {
        expect(res.headers.get('Access-Control-Allow-Origin'), `${label} CORS`).toBe('*');
      }
    };

    // 1. Malformed percent-encoding across every route prefix returns 400 or 404 (NEVER 500).
    const malformedCases: Array<{ path: string; status: number }> = [
      { path: '/%E0%A4%A', status: 404 },
      { path: '/parties/match-room/%E0%A4%A', status: 400 },
      { path: '/parties/%E0%A4%A/ABCDE', status: 404 },
      { path: '/replays/%E0%A4%A', status: 400 },
      { path: '/replays/%E0%A4%A/raw', status: 400 },
      { path: '/stats/%E0%A4%A', status: 404 },
    ];
    for (const c of malformedCases) {
      const res = await worker.fetch(new Request(`https://worker.test${c.path}`), env, fakeCtx);
      expect(res.status, `GET ${c.path}`).toBe(c.status);
      assertHardened(res, `GET ${c.path}`);
    }

    // 2. Trailing slashes route cleanly to their canonical handlers.
    const trailingCases: Array<{ req: Request; status: number; isHtml?: boolean }> = [
      { req: new Request('https://worker.test/health/'), status: 200 },
      { req: new Request('https://worker.test/health///'), status: 200 },
      { req: new Request('https://worker.test/lobbies/'), status: 200 },
      { req: new Request('https://worker.test/lobbies/summary/'), status: 200 },
      {
        req: new Request('https://worker.test/quick-match/', {
          method: 'POST',
          body: JSON.stringify({}),
        }),
        status: 200,
      },
      { req: new Request('https://worker.test/stats/'), status: 200, isHtml: true },
      { req: new Request('https://worker.test/stats/summary/'), status: 503 },
      {
        req: new Request('https://worker.test/stats/event/', { method: 'POST', body: '{}' }),
        status: 503,
      },
      { req: new Request('https://worker.test/replays/'), status: 503 },
      { req: new Request('https://worker.test/replays/AbCdEf1234/'), status: 503 },
      { req: new Request('https://worker.test/replays/AbCdEf1234/raw/'), status: 503 },
    ];
    for (const c of trailingCases) {
      const res = await worker.fetch(c.req, env, fakeCtx);
      expect(res.status, `${c.req.method} ${c.req.url}`).toBe(c.status);
      assertHardened(res, `${c.req.method} ${c.req.url}`, !c.isHtml);
    }

    // 3. Unknown routes all return hardened 404s.
    for (const path of [
      '/',
      '/unknown',
      '/stats/unknown',
      '/replays/AbCdEf1234/extra',
      '/parties/lobby-registry/global',
    ]) {
      const res = await worker.fetch(new Request(`https://worker.test${path}`), env, fakeCtx);
      expect(res.status, `GET ${path}`).toBe(404);
      assertHardened(res, `GET ${path}`);
    }

    // 4. Exhaustive OPTIONS preflight across every endpoint (canonical + trailing slash).
    const preflightPaths = [
      '/health',
      '/health/',
      '/lobbies',
      '/lobbies/',
      '/lobbies/summary',
      '/lobbies/summary/',
      '/lobbies/ABCDE',
      '/lobbies/ABCDE/',
      '/quick-match',
      '/quick-match/',
      '/stats',
      '/stats/',
      '/stats/summary',
      '/stats/summary/',
      '/stats/event',
      '/stats/event/',
      '/replays',
      '/replays/',
      '/replays/AbCdEf1234',
      '/replays/AbCdEf1234/',
      '/replays/AbCdEf1234/raw',
      '/replays/AbCdEf1234/raw/',
    ];
    for (const path of preflightPaths) {
      const res = await worker.fetch(
        new Request(`https://worker.test${path}`, { method: 'OPTIONS' }),
        env,
        fakeCtx,
      );
      expect(res.status, `OPTIONS ${path}`).toBe(200);
      assertHardened(res, `OPTIONS ${path}`);
      expect(
        res.headers.get('Access-Control-Allow-Methods'),
        `OPTIONS ${path} Allow-Methods`,
      ).toContain('OPTIONS');
    }
  });

  it('serves GET, HEAD, and OPTIONS /lobbies/:code with preview schema, Cache-Control, 400/404/405/429/503 handling', async () => {
    const sampleLobby = {
      code: 'ABCDE',
      hostName: 'Host',
      humanCount: 2,
      botCount: 1,
      totalSeats: 4 as const,
      isInProgress: false,
      viewers: 1,
      rules: DEFAULT_RULES,
    };

    const previewEnv = makeEnv({
      LobbyRegistry: {
        idFromName: () => ({ toString: () => 'global' }) as DurableObjectId,
        get: () =>
          ({
            fetch: async (url: string, init?: RequestInit) => {
              const head = init?.method === 'HEAD';
              if (url.endsWith('/room/ABCDE')) {
                return new Response(
                  head ? null : JSON.stringify({ ok: true, lobby: sampleLobby }),
                  {
                    status: 200,
                    headers: {
                      'Content-Type': 'application/json',
                      'Cache-Control': 'public, max-age=3',
                    },
                  },
                );
              }
              return new Response(head ? null : JSON.stringify({ error: 'lobby not found' }), {
                status: 404,
                headers: { 'Content-Type': 'application/json' },
              });
            },
          }) as unknown as DurableObjectStub,
      } as unknown as DurableObjectNamespace,
    });

    // Live GET /lobbies/ABCDE, lowercase /lobbies/abcde, and trailing slash /lobbies/ABCDE/.
    for (const path of ['/lobbies/ABCDE', '/lobbies/abcde', '/lobbies/ABCDE/']) {
      const res = await worker.fetch(
        new Request(`https://worker.test${path}`, {
          headers: { 'CF-Connecting-IP': '198.51.100.70', 'cf-ray': 'ray-prev-get' },
        }),
        previewEnv,
        fakeCtx,
      );
      expect(res.status, path).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('public, max-age=3');
      expect(res.headers.get('X-Request-Id')).toBe('ray-prev-get');
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(lobbyRoomPreviewResponseSchema.parse(await res.json())).toEqual({
        ok: true,
        lobby: sampleLobby,
      });
    }

    // HEAD 200 & HEAD 404 return empty body with hardened headers.
    const headOk = await worker.fetch(
      new Request('https://worker.test/lobbies/ABCDE', {
        method: 'HEAD',
        headers: { 'CF-Connecting-IP': '198.51.100.70' },
      }),
      previewEnv,
      fakeCtx,
    );
    expect(headOk.status).toBe(200);
    expect(headOk.headers.get('Cache-Control')).toBe('public, max-age=3');
    expect(await headOk.text()).toBe('');

    const headMiss = await worker.fetch(
      new Request('https://worker.test/lobbies/ZZZZZ', {
        method: 'HEAD',
        headers: { 'CF-Connecting-IP': '198.51.100.70' },
      }),
      previewEnv,
      fakeCtx,
    );
    expect(headMiss.status).toBe(404);
    expect(await headMiss.text()).toBe('');

    // GET missing returns 404.
    const getMiss = await worker.fetch(
      new Request('https://worker.test/lobbies/ZZZZZ', {
        headers: { 'CF-Connecting-IP': '198.51.100.70' },
      }),
      previewEnv,
      fakeCtx,
    );
    expect(getMiss.status).toBe(404);

    // Invalid & malformed percent-encoded codes return hardened 400 (never 500).
    for (const bad of ['/lobbies/bad', '/lobbies/0O1IL', '/lobbies/%E0%A4%A']) {
      const badRes = await worker.fetch(
        new Request(`https://worker.test${bad}`),
        previewEnv,
        fakeCtx,
      );
      expect(badRes.status, bad).toBe(400);
      expect(badRes.headers.get('X-Request-Id')).toBeTruthy();
      expect(badRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    }

    // Extra segment returns 404.
    const extraRes = await worker.fetch(
      new Request('https://worker.test/lobbies/ABCDE/extra'),
      previewEnv,
      fakeCtx,
    );
    expect(extraRes.status).toBe(404);

    // Unsupported methods return 405 with Allow header.
    const badMethod = await worker.fetch(
      new Request('https://worker.test/lobbies/ABCDE', { method: 'POST' }),
      previewEnv,
      fakeCtx,
    );
    expect(badMethod.status).toBe(405);
    expect(badMethod.headers.get('Allow')).toBe('GET, HEAD, OPTIONS');

    // Unbound LobbyRegistry returns 503 for both GET and HEAD.
    const unboundEnv = makeEnv({ LobbyRegistry: undefined as unknown as DurableObjectNamespace });
    const unboundGet = await worker.fetch(
      new Request('https://worker.test/lobbies/ABCDE'),
      unboundEnv,
      fakeCtx,
    );
    expect(unboundGet.status).toBe(503);
    const unboundHead = await worker.fetch(
      new Request('https://worker.test/lobbies/ABCDE', { method: 'HEAD' }),
      unboundEnv,
      fakeCtx,
    );
    expect(unboundHead.status).toBe(503);
    expect(await unboundHead.text()).toBe('');

    // Rate limiting returns 429 with Retry-After.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      for (let i = 0; i < 60; i++) {
        await worker.fetch(
          new Request('https://worker.test/lobbies/ABCDE', {
            headers: { 'CF-Connecting-IP': '198.51.100.71' },
          }),
          previewEnv,
          fakeCtx,
        );
      }
      const limited = await worker.fetch(
        new Request('https://worker.test/lobbies/ABCDE', {
          headers: { 'CF-Connecting-IP': '198.51.100.71' },
        }),
        previewEnv,
        fakeCtx,
      );
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('serves GET and HEAD /lobbies/summary with Cache-Control, X-Request-Id, and rate limiting', async () => {
    const env = makeEnv();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const headRes = await worker.fetch(
        new Request('https://worker.test/lobbies/summary', {
          method: 'HEAD',
          headers: { 'CF-Connecting-IP': '198.51.100.88', 'cf-ray': 'ray-sum-head' },
        }),
        env,
        fakeCtx,
      );
      expect(headRes.status).toBe(200);
      expect(headRes.headers.get('Cache-Control')).toBe('public, max-age=5');
      expect(headRes.headers.get('X-Request-Id')).toBe('ray-sum-head');
      expect(headRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(headRes.headers.get('Access-Control-Expose-Headers')).toContain('ETag');
      const headEtag = headRes.headers.get('ETag');
      expect(headEtag).toMatch(/^"lobbies-summary-[0-9a-f]{16}"$/);
      expect(await headRes.text()).toBe('');

      const getRes = await worker.fetch(
        new Request('https://worker.test/lobbies/summary', {
          headers: { 'CF-Connecting-IP': '198.51.100.88', 'cf-ray': 'ray-sum-get' },
        }),
        env,
        fakeCtx,
      );
      expect(getRes.status).toBe(200);
      expect(getRes.headers.get('Cache-Control')).toBe('public, max-age=5');
      expect(getRes.headers.get('X-Request-Id')).toBe('ray-sum-get');
      expect(getRes.headers.get('ETag')).toBe(headEtag);
      const parsed = lobbyAggregateSchema.parse(await getRes.json());
      expect(parsed).toEqual({
        openLobbies: 2,
        activeMatches: 1,
        totalPlayers: 7,
        totalViewers: 3,
      });

      const get304 = await worker.fetch(
        new Request('https://worker.test/lobbies/summary', {
          headers: {
            'CF-Connecting-IP': '198.51.100.89',
            'If-None-Match': `W/${headEtag!}`,
            'cf-ray': 'ray-sum-304',
          },
        }),
        env,
        fakeCtx,
      );
      expect(get304.status).toBe(304);
      expect(get304.headers.get('ETag')).toBe(headEtag);
      expect(get304.headers.get('Cache-Control')).toBe('public, max-age=5');
      expect(await get304.text()).toBe('');

      const head304 = await worker.fetch(
        new Request('https://worker.test/lobbies/summary', {
          method: 'HEAD',
          headers: {
            'CF-Connecting-IP': '198.51.100.89',
            'If-None-Match': headEtag!,
            'cf-ray': 'ray-sum-head-304',
          },
        }),
        env,
        fakeCtx,
      );
      expect(head304.status).toBe(304);
      expect(head304.headers.get('ETag')).toBe(headEtag);
      expect(await head304.text()).toBe('');

      const badMethod = await worker.fetch(
        new Request('https://worker.test/lobbies/summary', { method: 'DELETE' }),
        env,
        fakeCtx,
      );
      expect(badMethod.status).toBe(405);
      expect(badMethod.headers.get('Allow')).toBe('GET, HEAD, OPTIONS');

      // Exhaust remaining 58 requests in the 60/min window for this IP.
      for (let i = 2; i < 60; i++) {
        const res = await worker.fetch(
          new Request('https://worker.test/lobbies/summary', {
            headers: { 'CF-Connecting-IP': '198.51.100.88' },
          }),
          env,
          fakeCtx,
        );
        expect(res.status).toBe(200);
      }

      const limited = await worker.fetch(
        new Request('https://worker.test/lobbies/summary', {
          headers: { 'CF-Connecting-IP': '198.51.100.88', 'cf-ray': 'ray-sum-429' },
        }),
        env,
        fakeCtx,
      );
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
      expect(limited.headers.get('X-Request-Id')).toBe('ray-sum-429');
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"requestId":"ray-sum-429"'));

      // HEAD /lobbies/summary returns empty body on both 429 and 503 (unbound & throwing).
      const limitedHead = await worker.fetch(
        new Request('https://worker.test/lobbies/summary', {
          method: 'HEAD',
          headers: { 'CF-Connecting-IP': '198.51.100.88', 'cf-ray': 'ray-sum-429-head' },
        }),
        env,
        fakeCtx,
      );
      expect(limitedHead.status).toBe(429);
      expect(Number(limitedHead.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
      expect(await limitedHead.text()).toBe('');

      const unboundEnv = makeEnv({
        LobbyRegistry: undefined as unknown as DurableObjectNamespace,
      });
      const unboundHead503 = await worker.fetch(
        new Request('https://worker.test/lobbies/summary', {
          method: 'HEAD',
          headers: { 'CF-Connecting-IP': '198.51.100.90' },
        }),
        unboundEnv,
        fakeCtx,
      );
      expect(unboundHead503.status).toBe(503);
      expect(await unboundHead503.text()).toBe('');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('serves HEAD /stats/summary with 200/304/503, ETag, Cache-Control, empty body, and Allow: GET, HEAD, OPTIONS on 405', async () => {
    const envUnbound = makeEnv();
    const head503 = await worker.fetch(
      new Request('https://worker.test/stats/summary', { method: 'HEAD' }),
      envUnbound,
      fakeCtx,
    );
    expect(head503.status).toBe(503);
    expect(await head503.text()).toBe('');
    expect(head503.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const badMethod = await worker.fetch(
      new Request('https://worker.test/stats/summary', { method: 'POST' }),
      envUnbound,
      fakeCtx,
    );
    expect(badMethod.status).toBe(405);
    expect(badMethod.headers.get('Allow')).toBe('GET, HEAD, OPTIONS');

    const sqlite = new DatabaseSync(':memory:');
    try {
      sqlite.exec(STATS_SCHEMA_SQL);
      const db = {
        prepare: (sql: string) => ({ bind: (...params: unknown[]) => ({ sql, params }) }),
        async batch(stmts: Array<{ sql: string; params: unknown[] }>) {
          return stmts.map(({ sql, params }) => ({
            results: sqlite.prepare(sql.replace(/\?1\b/g, '?')).all(...params),
          }));
        },
      } as unknown as D1Database;
      const env = makeEnv({ STATS: db });

      const head200 = await worker.fetch(
        new Request('https://worker.test/stats/summary?days=14', {
          method: 'HEAD',
          headers: { 'cf-ray': 'ray-stats-head-200' },
        }),
        env,
        fakeCtx,
      );
      expect(head200.status).toBe(200);
      expect(await head200.text()).toBe('');
      expect(head200.headers.get('Cache-Control')).toBe('public, max-age=30');
      expect(head200.headers.get('X-Request-Id')).toBe('ray-stats-head-200');
      expect(head200.headers.get('Access-Control-Allow-Origin')).toBe('*');
      const etag = head200.headers.get('ETag');
      expect(etag).toBeTruthy();

      const head304 = await worker.fetch(
        new Request('https://worker.test/stats/summary?days=14', {
          method: 'HEAD',
          headers: { 'If-None-Match': etag! },
        }),
        env,
        fakeCtx,
      );
      expect(head304.status).toBe(304);
      expect(head304.headers.get('ETag')).toBe(etag);
      expect(await head304.text()).toBe('');
    } finally {
      sqlite.close();
    }
  });
});

describe('LobbyRegistry DO', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const sampleSummary = (code: string): LobbySummary => ({
    code,
    hostName: 'Alice',
    humanCount: 1,
    botCount: 0,
    totalSeats: 4 as const,
    isInProgress: false,
    rules: {
      faanMin: 0 as 0 | 1 | 3 | 5,
      allowSevenPairs: true,
      allowThirteenOrphans: true,
      turnTimeoutMs: 0,
      claimWindowMs: 3000,
    },
  });

  it('registers, sorts, lists, and unregisters lobbies with CORS headers', async () => {
    const { state } = createFakeLobbyState();
    const registry = new LobbyRegistry(state);

    for (const code of ['ZZZZZ', 'AAAAA']) {
      const res = await registry.fetch(
        new Request('http://internal/register', {
          method: 'POST',
          body: JSON.stringify({ code, summary: sampleSummary(code) }),
        }),
      );
      expect(res.status).toBe(200);
    }

    const listRes = await registry.fetch(new Request('http://internal/list'));
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const data = (await listRes.json()) as { lobbies: { code: string }[] };
    expect(data.lobbies.map((l) => l.code)).toEqual(['AAAAA', 'ZZZZZ']);

    await registry.fetch(
      new Request('http://internal/unregister', {
        method: 'POST',
        body: JSON.stringify({ code: 'AAAAA' }),
      }),
    );
    const after = (await (await registry.fetch(new Request('http://internal/list'))).json()) as {
      lobbies: { code: string }[];
    };
    expect(after.lobbies.map((l) => l.code)).toEqual(['ZZZZZ']);
  });

  it('hydrates from persistent storage and evicts entries older than STALE_MS', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const { state, backing } = createFakeLobbyState({
      STALE: { summary: sampleSummary('STALE'), updatedAt: 1_000_000 - STALE_MS - 1 },
      FRESH: { summary: sampleSummary('FRESH'), updatedAt: 1_000_000 - 10_000 },
    });
    const registry = new LobbyRegistry(state);
    await Promise.resolve();

    const listRes = await registry.fetch(new Request('http://internal/list'));
    const data = (await listRes.json()) as { lobbies: { code: string }[] };
    expect(data.lobbies.map((l) => l.code)).toEqual(['FRESH']);
    expect(backing.map.has('STALE')).toBe(false);
  });

  it('aggregates live lobby counts on GET and HEAD /summary while ignoring stale entries', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000_000);
    const { state, backing } = createFakeLobbyState({
      STALE: {
        summary: { ...sampleSummary('STALE'), humanCount: 3, viewers: 4 },
        updatedAt: 2_000_000 - STALE_MS - 1,
      },
      OPEN1: {
        summary: { ...sampleSummary('OPEN1'), humanCount: 2, botCount: 1, viewers: 1 },
        updatedAt: 2_000_000 - 1_000,
      },
      FULLW: {
        summary: { ...sampleSummary('FULLW'), humanCount: 4, botCount: 0, viewers: 0 },
        updatedAt: 2_000_000 - 1_000,
      },
      PLAY1: {
        summary: {
          ...sampleSummary('PLAY1'),
          humanCount: 3,
          botCount: 1,
          isInProgress: true,
          viewers: 5,
        },
        updatedAt: 2_000_000 - 1_000,
      },
    });
    const registry = new LobbyRegistry(state);
    await Promise.resolve();

    const getRes = await registry.fetch(new Request('http://internal/summary'));
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('Cache-Control')).toBe('public, max-age=5');
    expect(getRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const summary = lobbyAggregateSchema.parse(await getRes.json());
    expect(summary).toEqual({
      openLobbies: 1,
      activeMatches: 1,
      totalPlayers: 9,
      totalViewers: 6,
    });
    expect(backing.map.has('STALE')).toBe(false);

    const headRes = await registry.fetch(
      new Request('http://internal/summary', { method: 'HEAD' }),
    );
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('Cache-Control')).toBe('public, max-age=5');
    expect(await headRes.text()).toBe('');
  });

  it('rejects malformed JSON and invalid payloads with 400 and enforces MAX_LOBBIES cap', async () => {
    const { state } = createFakeLobbyState();
    const registry = new LobbyRegistry(state);

    expect(
      (
        await registry.fetch(
          new Request('http://internal/register', { method: 'POST', body: '{bad' }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await registry.fetch(
          new Request('http://internal/register', { method: 'POST', body: JSON.stringify({}) }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await registry.fetch(
          new Request('http://internal/unregister', { method: 'POST', body: '{bad' }),
        )
      ).status,
    ).toBe(400);

    for (let i = 0; i < MAX_LOBBIES + 5; i++) {
      const code = `R${String(i).padStart(4, '0')}`;
      await registry.fetch(
        new Request('http://internal/register', {
          method: 'POST',
          body: JSON.stringify({ code, summary: sampleSummary(code) }),
        }),
      );
    }
    const listRes = await registry.fetch(new Request('http://internal/list'));
    const data = (await listRes.json()) as { lobbies: { code: string }[] };
    expect(data.lobbies.length).toBeLessThanOrEqual(MAX_LOBBIES);
  });

  it('matches open waiting lobbies by faanMin and human count, or allocates a fresh code', async () => {
    const { state } = createFakeLobbyState();
    const registry = new LobbyRegistry(state);

    // Empty registry → allocates a fresh valid 5-char match code.
    const createdRes = await registry.fetch(
      new Request('http://internal/quick-match', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    );
    expect(createdRes.status).toBe(200);
    const created = (await createdRes.json()) as { matchCode: string; created: boolean };
    expect(created.created).toBe(true);
    expect(isValidMatchCode(created.matchCode)).toBe(true);

    // Seed several rooms: full, in-progress, 1-human (faanMin 0), 2-human (faanMin 0), 1-human (faanMin 3).
    const register = (code: string, patch: Partial<ReturnType<typeof sampleSummary>>) =>
      registry.fetch(
        new Request('http://internal/register', {
          method: 'POST',
          body: JSON.stringify({ code, summary: { ...sampleSummary(code), ...patch } }),
        }),
      );

    await register('FULL1', { humanCount: 4, botCount: 0 });
    await register('PLAY1', { humanCount: 2, botCount: 1, isInProgress: true });
    await register('ONEH0', { humanCount: 1, botCount: 0 });
    await register('TWOH0', { humanCount: 2, botCount: 0 });
    await register('FAAN3', {
      humanCount: 1,
      botCount: 0,
      rules: { ...sampleSummary('FAAN3').rules, faanMin: 3 },
    });

    // Unfiltered quick-match picks the open waiting room with the most humans (TWOH0).
    const matchAny = (await (
      await registry.fetch(new Request('http://internal/quick-match', { method: 'POST' }))
    ).json()) as { matchCode: string; created: boolean };
    expect(matchAny).toEqual({ matchCode: 'TWOH0', created: false });

    // Filtered by faanMin: 3 picks FAAN3.
    const matchFaan3 = (await (
      await registry.fetch(
        new Request('http://internal/quick-match', {
          method: 'POST',
          body: JSON.stringify({ faanMin: 3 }),
        }),
      )
    ).json()) as { matchCode: string; created: boolean };
    expect(matchFaan3).toEqual({ matchCode: 'FAAN3', created: false });

    // Filtered by faanMin: 5 (no open room) allocates a fresh code.
    const matchFaan5 = (await (
      await registry.fetch(
        new Request('http://internal/quick-match', {
          method: 'POST',
          body: JSON.stringify({ faanMin: 5 }),
        }),
      )
    ).json()) as { matchCode: string; created: boolean };
    expect(matchFaan5.created).toBe(true);
    expect(isValidMatchCode(matchFaan5.matchCode)).toBe(true);
  });

  it('retries colliding fresh match codes and returns 503 if code allocation exhausts retries', async () => {
    const { state } = createFakeLobbyState();
    const seq = ['TAKEN', 'TAKEN', 'FRESH'];
    let idx = 0;
    const registry = new LobbyRegistry(state, {}, () => seq[idx++] ?? 'TAKEN');

    // Register TAKEN as an in-progress room so quick-match must allocate a fresh code.
    await registry.fetch(
      new Request('http://internal/register', {
        method: 'POST',
        body: JSON.stringify({
          code: 'TAKEN',
          summary: { ...sampleSummary('TAKEN'), isInProgress: true },
        }),
      }),
    );

    const okRes = await registry.fetch(
      new Request('http://internal/quick-match', { method: 'POST', body: '{}' }),
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ matchCode: 'FRESH', created: true });

    // Exhaust all 32 retries with a colliding generator → returns 503 cleanly.
    const { state: s2 } = createFakeLobbyState();
    const stuck = new LobbyRegistry(s2, {}, () => 'TAKEN');
    await stuck.fetch(
      new Request('http://internal/register', {
        method: 'POST',
        body: JSON.stringify({
          code: 'TAKEN',
          summary: { ...sampleSummary('TAKEN'), isInProgress: true },
        }),
      }),
    );
    const errRes = await stuck.fetch(
      new Request('http://internal/quick-match', { method: 'POST', body: '{}' }),
    );
    expect(errRes.status).toBe(503);
  });

  it('sorts joinable waiting rooms first and filters GET /list by faanMin, hasOpenSeat, and phase', async () => {
    const { state } = createFakeLobbyState();
    const registry = new LobbyRegistry(state);

    const register = (code: string, patch: Partial<ReturnType<typeof sampleSummary>>) =>
      registry.fetch(
        new Request('http://internal/register', {
          method: 'POST',
          body: JSON.stringify({ code, summary: { ...sampleSummary(code), ...patch } }),
        }),
      );

    await register('ACTV1', { humanCount: 2, botCount: 2, isInProgress: true });
    await register('FULL1', { humanCount: 2, botCount: 2, isInProgress: false });
    await register('OPEN3', {
      humanCount: 1,
      botCount: 0,
      isInProgress: false,
      rules: { ...sampleSummary('OPEN3').rules, faanMin: 3 },
    });
    await register('OPEN0', { humanCount: 1, botCount: 1, isInProgress: false });

    // Default unfiltered list: open waiting rooms first (alphabetical), then full waiting, then in-progress.
    const allRes = await registry.fetch(new Request('http://internal/list'));
    expect(allRes.status).toBe(200);
    expect(allRes.headers.get('Cache-Control')).toBe('public, max-age=2');
    const all = (await allRes.json()) as { lobbies: { code: string }[] };
    expect(all.lobbies.map((l) => l.code)).toEqual(['OPEN0', 'OPEN3', 'FULL1', 'ACTV1']);

    // Filter by faanMin=3 (filtered responses stay no-store).
    const faan3Res = await registry.fetch(new Request('http://internal/list?faanMin=3'));
    expect(faan3Res.headers.get('Cache-Control')).toBe('no-store');
    const faan3 = (await faan3Res.json()) as { lobbies: { code: string }[] };
    expect(faan3.lobbies.map((l) => l.code)).toEqual(['OPEN3']);

    // Filter by hasOpenSeat=true.
    const openOnly = (await (
      await registry.fetch(new Request('http://internal/list?hasOpenSeat=true'))
    ).json()) as { lobbies: { code: string }[] };
    expect(openOnly.lobbies.map((l) => l.code)).toEqual(['OPEN0', 'OPEN3']);

    // Filter by phase=turn vs phase=waiting.
    const activeOnly = (await (
      await registry.fetch(new Request('http://internal/list?phase=turn'))
    ).json()) as { lobbies: { code: string }[] };
    expect(activeOnly.lobbies.map((l) => l.code)).toEqual(['ACTV1']);

    const waitingOpen = (await (
      await registry.fetch(new Request('http://internal/list?phase=waiting&hasOpenSeat=true'))
    ).json()) as { lobbies: { code: string }[] };
    expect(waitingOpen.lobbies.map((l) => l.code)).toEqual(['OPEN0', 'OPEN3']);

    // Invalid filter values return 400.
    expect((await registry.fetch(new Request('http://internal/list?faanMin=99'))).status).toBe(400);
    expect(
      (await registry.fetch(new Request('http://internal/list?hasOpenSeat=maybe'))).status,
    ).toBe(400);
    expect((await registry.fetch(new Request('http://internal/list?phase=bogus'))).status).toBe(
      400,
    );
    expect(
      (await registry.fetch(new Request('http://internal/list?matchLength=quarter'))).status,
    ).toBe(400);

    // Filter by matchLength (using both top-level matchLength and fallback to rules.matchLength / 'endless').
    await register('EAST0', {
      humanCount: 1,
      botCount: 0,
      matchLength: 'east',
      payoutMode: 'hk-exponential',
      extendedYaku: true,
      rules: {
        ...sampleSummary('EAST0').rules,
        matchLength: 'east',
        payoutMode: 'hk-exponential',
        extendedYaku: true,
      },
    });
    await register('FULLR', {
      humanCount: 1,
      botCount: 0,
      rules: { ...sampleSummary('FULLR').rules, matchLength: 'full' },
    });

    const eastOnly = (await (
      await registry.fetch(new Request('http://internal/list?matchLength=east'))
    ).json()) as { lobbies: { code: string; matchLength?: string; extendedYaku?: boolean }[] };
    expect(eastOnly.lobbies.map((l) => l.code)).toEqual(['EAST0']);
    expect(eastOnly.lobbies[0]).toMatchObject({
      matchLength: 'east',
      payoutMode: 'hk-exponential',
      extendedYaku: true,
    });

    const fullOnly = (await (
      await registry.fetch(new Request('http://internal/list?matchLength=full'))
    ).json()) as { lobbies: { code: string }[] };
    expect(fullOnly.lobbies.map((l) => l.code)).toEqual(['FULLR']);

    const endlessOnly = (await (
      await registry.fetch(new Request('http://internal/list?matchLength=endless'))
    ).json()) as { lobbies: { code: string }[] };
    expect(endlessOnly.lobbies.map((l) => l.code)).toEqual(['OPEN0', 'OPEN3', 'FULL1', 'ACTV1']);
  });
});

describe('MatchRoom DO hardening & lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('rejects oversized WS frames (>16 KiB) with TOO_LARGE before JSON parsing', async () => {
    const { room, addConn } = await mountMatchRoom();
    const conn = addConn('c1');
    await room.onMessage(conn as never, 'x'.repeat(17_000));
    expect(conn.sent).toContainEqual({
      t: 'error',
      code: 'TOO_LARGE',
      detail: 'message exceeds size limit',
    });
  });

  it('never calls conn.setState before validation or attaches host playerId to a spectator', async () => {
    const { room, addConn } = await mountMatchRoom();
    const host = addConn('cHost');
    await room.onMessage(
      host as never,
      JSON.stringify({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'ABCDE' }),
    );
    expect(host.state).toEqual({ playerId: 'pHost', spectate: false });
    const summary = room.buildLobbySummary();
    expect(summary).toMatchObject({
      code: 'ABCDE',
      matchLength: 'endless',
      payoutMode: 'linear',
      extendedYaku: false,
    });
    expect(lobbySummarySchema.safeParse(summary).success).toBe(true);

    // Malicious spectator attempting to spoof host playerId with spectate: true
    const spec = addConn('cSpec');
    await room.onMessage(
      spec as never,
      JSON.stringify({
        t: 'hello',
        playerId: 'pHost',
        displayName: 'Watcher',
        matchCode: 'ABCDE',
        spectate: true,
      }),
    );
    expect(spec.state).toEqual({ spectate: true });

    // Rejected hijack attempt must not store host playerId on attacker's socket
    const attacker = addConn('cAtk');
    await room.onMessage(
      attacker as never,
      JSON.stringify({
        t: 'hello',
        playerId: 'pHost',
        displayName: 'Evil',
        matchCode: 'ABCDE',
      }),
    );
    expect(attacker.state).toBeNull();
    expect(attacker.sent).toContainEqual(
      expect.objectContaining({ t: 'error', code: 'SEAT_TAKEN' }),
    );
  });

  it('dirty-tracks persist() so chat and SCHEMA errors do not rewrite DO storage', async () => {
    const { room, addConn, backing } = await mountMatchRoom();
    const host = addConn('cHost');
    await room.onMessage(
      host as never,
      JSON.stringify({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'ABCDE' }),
    );
    const putsAfterHello = backing.getRoomPutCalls();
    expect(putsAfterHello).toBe(1);

    await room.onMessage(host as never, JSON.stringify({ t: 'chat', text: 'hello table' }));
    await room.onMessage(host as never, JSON.stringify({ t: 'hello', playerId: '' }));
    expect(backing.getRoomPutCalls()).toBe(putsAfterHello);
  });

  it('enforces per-connection chat rate limiting', async () => {
    const { room, addConn } = await mountMatchRoom();
    const host = addConn('cHost');
    await room.onMessage(
      host as never,
      JSON.stringify({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'ABCDE' }),
    );
    host.sent.length = 0;

    for (let i = 0; i < 6; i++) {
      await room.onMessage(host as never, JSON.stringify({ t: 'chat', text: `msg ${i}` }));
    }
    expect(host.sent).toContainEqual(expect.objectContaining({ t: 'error', code: 'RATE_LIMIT' }));
  });

  it('reconciles live spectators and dead-socket seats on hibernation wake (onStart)', async () => {
    const backing = createFakeDoStorage();
    const first = await mountMatchRoom({ storage: backing });
    const host = first.addConn('cHost');
    const guest = first.addConn('cGuest');
    await first.room.onMessage(
      host as never,
      JSON.stringify({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'ABCDE' }),
    );
    await first.room.onMessage(
      guest as never,
      JSON.stringify({ t: 'hello', playerId: 'pGuest', displayName: 'Guest', matchCode: 'ABCDE' }),
    );

    // Simulate hibernation wake: host and a spectator survived; guest's socket vanished.
    const woken = await mountMatchRoom({ storage: backing, cold: true });
    const hostWake = woken.addConn('cHost', { playerId: 'pHost', spectate: false });
    woken.addConn('cSpec', { spectate: true });
    await woken.room.setName('ABCDE');

    const lobby = [...hostWake.sent].reverse().find((m) => (m as { t?: string }).t === 'lobby') as {
      viewers: number;
      players: { seat: number; connected: boolean; isBot: boolean }[];
    };
    expect(lobby).toBeDefined();
    expect(lobby.viewers).toBe(1);
    expect(lobby.players[0]?.connected).toBe(true);
    // Guest's vanished socket should have been converted to a passive stand-in bot
    expect(lobby.players[1]?.connected).toBe(false);
    expect(lobby.players[1]?.isBot).toBe(true);
  });

  describe('alarm as the first event after hibernation', () => {
    type StoredRoom = {
      room?: string;
      handNo: number;
      state: { phase: string; turn: number; wall: unknown[]; hands: Record<number, unknown[]> };
    };

    /** Storage of a room hibernated mid-hand, with a connected host and three bots. */
    async function hibernateMidHand() {
      const backing = createFakeDoStorage();
      const { room, addConn } = await mountMatchRoom({ storage: backing });
      const host = addConn('cHost');
      const send = (msg: object) => room.onMessage(host as never, JSON.stringify(msg));
      await send({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'ABCDE' });
      for (const seat of [1, 2, 3]) await send({ t: 'seatBot', seat, kind: 'passive' });
      await send({ t: 'action', action: { t: 'setRules', rules: { turnTimeoutMs: 15_000 } } });
      await send({ t: 'action', action: { t: 'startHand', seed: 42, dealer: 0 } });
      const stored = structuredClone(backing.map.get('session-snapshot')) as StoredRoom;
      expect(stored).toMatchObject({ room: 'ABCDE', handNo: 1 });
      expect(stored.state.phase).not.toBe('lobby');
      return { backing, stored };
    }

    const readStored = (backing: ReturnType<typeof createFakeDoStorage>) =>
      backing.map.get('session-snapshot') as StoredRoom;

    it('keeps the stored match and carries on playing it', async () => {
      const { backing, stored } = await hibernateMidHand();
      const woken = await mountMatchRoom({ storage: backing, cold: true });
      const host = woken.addConn('cHost', { playerId: 'pHost', spectate: false });

      // The host's turn runs out first, then the bots play theirs. The deal is random, so a few
      // claim windows can pass before somebody draws.
      vi.setSystemTime(Date.now() + 15_000);
      await woken.room.alarm();
      const nobodyDrew = () => readStored(backing).state.wall.length === stored.state.wall.length;
      for (let i = 0; i < 60 && nobodyDrew(); i++) {
        vi.setSystemTime(Date.now() + 5_000);
        await woken.room.alarm();
      }

      const after = readStored(backing);
      expect(after.handNo).toBe(1);
      expect(after.room).toBe('ABCDE');
      expect(after.state.wall.length).toBeGreaterThan(0);
      expect(after.state.wall.length).toBeLessThan(stored.state.wall.length);
      expect(host.sent).toContainEqual(expect.objectContaining({ t: 'delta' }));
      expect(woken.room.name).toBe('ABCDE');
    });

    it('recovers the code of a room stored without one from its sockets', async () => {
      const { backing, stored } = await hibernateMidHand();
      const { room: _code, ...legacy } = stored;
      backing.map.set('session-snapshot', legacy);
      backing.map.delete('__ps_name');

      const woken = await mountMatchRoom({ storage: backing, cold: true });
      woken.addConn('cHost', { playerId: 'pHost', spectate: false });
      await woken.room.alarm();

      expect(woken.room.name).toBe('ABCDE');
      expect(readStored(backing).handNo).toBe(1);
    });

    it('still restores a room that has neither a stored code nor a socket', async () => {
      const { backing, stored } = await hibernateMidHand();
      const { room: _code, ...legacy } = stored;
      backing.map.set('session-snapshot', legacy);
      backing.map.delete('__ps_name');

      const woken = await mountMatchRoom({ storage: backing, cold: true });
      await woken.room.alarm();

      expect(readStored(backing).handNo).toBe(1);
      expect(readStored(backing).state.hands[0]).toHaveLength(stored.state.hands[0]!.length);
    });
  });

  it('retries LobbyRegistry after transient failure and refreshes on LOBBY_HEARTBEAT_MS', async () => {
    let failFirst = true;
    const { room, addConn, registryCalls } = await mountMatchRoom({
      registryFetch: async () => {
        if (failFirst) {
          failFirst = false;
          return new Response('boom', { status: 500 });
        }
        return new Response('ok', { status: 200 });
      },
    });
    const host = addConn('cHost');
    await room.onMessage(
      host as never,
      JSON.stringify({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'ABCDE' }),
    );
    expect(registryCalls).toHaveLength(1);

    // Next message retries because the first call failed (lastSummaryJSON was not cached).
    await room.onMessage(host as never, JSON.stringify({ t: 'ping' }));
    expect(registryCalls).toHaveLength(2);

    // Immediate ping skips duplicate register while fresh.
    await room.onMessage(host as never, JSON.stringify({ t: 'ping' }));
    expect(registryCalls).toHaveLength(2);

    // Advancing past LOBBY_HEARTBEAT_MS triggers a fresh heartbeat registration on alarm.
    vi.setSystemTime(Date.now() + LOBBY_HEARTBEAT_MS + 1);
    await room.alarm();
    expect(registryCalls).toHaveLength(3);
  });

  it.each(['awake', 'hibernated'])(
    'backs off while LobbyRegistry keeps failing (%s between alarms)',
    async (mode) => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      let status = 200;
      const registryFetch = async () => new Response(null, { status });
      let mounted = await mountMatchRoom({ registryFetch });
      const { backing } = mounted;
      let host = mounted.addConn('cHost');
      const send = (msg: object) => mounted.room.onMessage(host as never, JSON.stringify(msg));
      await send({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'ABCDE' });

      /** Fire the pending alarm when it is due, and report how long that took. */
      const nextAlarm = async () => {
        const wait = backing.getAlarm()! - Date.now();
        vi.setSystemTime(backing.getAlarm()!);
        if (mode === 'hibernated') {
          mounted = await mountMatchRoom({ storage: backing, cold: true, registryFetch });
          host = mounted.addConn('cHost', { playerId: 'pHost', spectate: false });
        }
        await mounted.room.alarm();
        return wait;
      };
      expect(await nextAlarm()).toBe(LOBBY_HEARTBEAT_MS);

      status = 500;
      const waits: number[] = [];
      for (let i = 0; i < 7; i++) waits.push(await nextAlarm());
      expect(Math.min(...waits)).toBeGreaterThanOrEqual(15_000);
      expect(waits.slice(-3)).toEqual(new Array(3).fill(LOBBY_HEARTBEAT_MS));

      // Players' messages wait for the retry as well.
      const calls = mounted.registryCalls.length;
      for (let i = 0; i < 5; i++) await send({ t: 'ping' });
      expect(mounted.registryCalls).toHaveLength(calls);

      status = 200;
      await nextAlarm();
      expect(mounted.registryCalls.at(-1)?.url).toMatch(/\/register$/);
      expect(await nextAlarm()).toBe(LOBBY_HEARTBEAT_MS);
      expect(backing.getRoomKeys()).toEqual(['session-snapshot']);
    },
  );

  it('keeps a room out of the lobby list while nobody is connected to it', async () => {
    const { room, addConn, removeConn, backing, registryCalls } = await mountMatchRoom();
    const host = addConn('cHost');
    const send = (msg: object) => room.onMessage(host as never, JSON.stringify(msg));
    await send({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'ABCDE' });
    for (const seat of [1, 2, 3]) await send({ t: 'seatBot', seat, kind: 'passive' });
    await send({ t: 'action', action: { t: 'startHand', seed: 42, dealer: 1 } });

    const before = registryCalls.length;
    removeConn('cHost');
    await room.onClose(host as never);
    const afterClose = () => registryCalls.slice(before).map((call) => new URL(call.url).pathname);
    expect(afterClose()).toEqual(['/unregister']);

    // The bots keep playing on alarms, on this instance and on one woken from storage.
    for (let i = 0; i < 3; i++) {
      vi.setSystemTime(backing.getAlarm()!);
      await room.alarm();
    }
    expect(afterClose()).toEqual(['/unregister']);
    const woken = await mountMatchRoom({ storage: backing, cold: true });
    vi.setSystemTime(backing.getAlarm()!);
    await woken.room.alarm();
    expect(woken.registryCalls).toEqual([]);
  });

  it('deletes DO storage when a room is dissolved by HOST_LEFT and empties out', async () => {
    const { room, addConn, removeConn, backing } = await mountMatchRoom();
    const host = addConn('cHost');
    await room.onMessage(
      host as never,
      JSON.stringify({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'ABCDE' }),
    );
    expect(backing.getRoomKeys()).toEqual(['session-snapshot']);

    // Host leaves explicitly → closes socket, dissolves room; onClose removes last connection.
    removeConn('cHost');
    await room.onMessage(host as never, JSON.stringify({ t: 'leave' }));
    expect(backing.getDeleteAllCalls()).toBeGreaterThanOrEqual(1);
    expect(backing.map.size).toBe(0);
  });

  it('cleans up DO storage and unregisters from LobbyRegistry after abandoned-room TTL expires', async () => {
    const { room, addConn, removeConn, backing, registryCalls } = await mountMatchRoom({
      code: 'ABAND',
    });
    const host = addConn('cHost');
    await room.onMessage(
      host as never,
      JSON.stringify({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'ABAND' }),
    );
    expect(backing.getRoomKeys()).toEqual(['session-snapshot']);

    // Host drops socket → room becomes human-empty (no explicit leave).
    removeConn('cHost');
    await room.onClose(host as never);
    // Storage is still retained during grace + abandonment TTL.
    expect(backing.getRoomKeys()).toEqual(['session-snapshot']);

    // Advance past 30-min abandoned-room TTL and fire DO alarm → dissolves and wipes DO storage.
    vi.setSystemTime(Date.now() + 31 * 60 * 1000);
    await room.alarm();
    expect(backing.getDeleteAllCalls()).toBeGreaterThanOrEqual(1);
    expect(backing.getDeleteAlarmCalls()).toBeGreaterThanOrEqual(1);
    expect(backing.map.size).toBe(0);
    expect(registryCalls.some((c) => c.url.endsWith('/unregister'))).toBe(true);
  });

  it('rejects hello whose matchCode does not match the room code', async () => {
    const { room, addConn } = await mountMatchRoom({ code: 'ABCDE' });
    const conn = addConn('c1');
    await room.onMessage(
      conn as never,
      JSON.stringify({ t: 'hello', playerId: 'p1', displayName: 'Alice', matchCode: 'ZZZZZ' }),
    );
    expect(conn.sent).toContainEqual(expect.objectContaining({ t: 'error', code: 'MATCH_CODE' }));
    expect(conn.state).toBeNull();
  });

  it('authoritatively records completed online hands to D1 once (idempotent) and tolerates D1 failures', async () => {
    const executed: { sql: string; params: unknown[] }[] = [];
    const fakeDb = {
      prepare(sql: string) {
        return {
          bind(...params: unknown[]) {
            return { sql, params };
          },
        };
      },
      async batch(stmts: { sql: string; params: unknown[] }[]) {
        executed.push(...stmts);
        return stmts.map(() => ({ results: [] }));
      },
    } as unknown as D1Database;

    const { room, addConn } = await mountMatchRoom({ code: 'STATS', statsDb: fakeDb });
    const host = addConn('cHost');
    await room.onMessage(
      host as never,
      JSON.stringify({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'STATS' }),
    );
    for (const seat of [1, 2, 3] as const) {
      await room.onMessage(host as never, JSON.stringify({ t: 'seatBot', seat, kind: 'passive' }));
    }
    await room.onMessage(
      host as never,
      JSON.stringify({ t: 'action', action: { t: 'startHand', seed: 42, dealer: 0 } }),
    );

    // Disconnect host so passive stand-in + alarms drive the hand to completion.
    await room.onClose(host as never);
    let safety = 0;
    while (executed.length === 0 && safety < 400) {
      vi.setSystemTime(Date.now() + 5_000);
      await room.alarm();
      safety++;
    }

    expect(executed).toHaveLength(1);
    expect(executed[0]!.sql).toContain('INSERT INTO hands');
    expect(executed[0]!.sql).toContain('WHERE NOT EXISTS');
    expect(executed[0]!.params[3]).toBe('online');
    expect(executed[0]!.params[4]).toBe('STATS');
    expect(executed[0]!.params[6]).toBe(1); // hand_no = 1

    // Additional alarm tick on the same resolved hand must not duplicate the write.
    vi.setSystemTime(Date.now() + 5_000);
    await room.alarm();
    expect(executed).toHaveLength(1);

    // Throwing D1 binding must not crash room dispatch.
    const failingDb = {
      prepare: () => ({ bind: () => ({}) }),
      batch: async () => {
        throw new Error('D1 transient error');
      },
    } as unknown as D1Database;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const broken = await mountMatchRoom({ code: 'FAIL1', statsDb: failingDb });
      const h2 = broken.addConn('cH2');
      await broken.room.onMessage(
        h2 as never,
        JSON.stringify({ t: 'hello', playerId: 'p2', displayName: 'H2', matchCode: 'FAIL1' }),
      );
      for (const seat of [1, 2, 3] as const) {
        await broken.room.onMessage(
          h2 as never,
          JSON.stringify({ t: 'seatBot', seat, kind: 'passive' }),
        );
      }
      await broken.room.onMessage(
        h2 as never,
        JSON.stringify({ t: 'action', action: { t: 'startHand', seed: 42, dealer: 0 } }),
      );
      await broken.room.onClose(h2 as never);
      for (let i = 0; i < 400; i++) {
        vi.setSystemTime(Date.now() + 5_000);
        await broken.room.alarm();
      }
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('authoritatively persists completed structured east/full match summaries to D1 matches once (idempotent) and survives corrupt DO snapshots', async () => {
    const sqlite = new DatabaseSync(':memory:') as {
      exec(sql: string): void;
      prepare(sql: string): { all(...params: unknown[]): Record<string, unknown>[] };
      close(): void;
    };
    sqlite.exec(STATS_SCHEMA_SQL);
    const d1 = {
      prepare(sql: string) {
        return {
          bind(...params: unknown[]) {
            return { sql, params };
          },
        };
      },
      async batch(stmts: { sql: string; params: unknown[] }[]) {
        sqlite.exec('BEGIN');
        try {
          const results = stmts.map(({ sql, params }) => ({
            results: sqlite.prepare(sql).all(...params),
          }));
          sqlite.exec('COMMIT');
          return results;
        } catch (err) {
          sqlite.exec('ROLLBACK');
          throw err;
        }
      },
    } as unknown as D1Database;

    try {
      const backing = createFakeDoStorage();
      const first = await mountMatchRoom({ code: 'EAST1', storage: backing, statsDb: d1 });
      const host = first.addConn('cHost');
      await first.room.onMessage(
        host as never,
        JSON.stringify({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'EAST1' }),
      );
      await first.room.onMessage(
        host as never,
        JSON.stringify({ t: 'seatBot', seat: 1, kind: 'strong' }),
      );
      await first.room.onMessage(
        host as never,
        JSON.stringify({ t: 'seatBot', seat: 2, kind: 'passive' }),
      );
      await first.room.onMessage(
        host as never,
        JSON.stringify({ t: 'seatBot', seat: 3, kind: 'passive' }),
      );
      await first.room.onMessage(
        host as never,
        JSON.stringify({
          t: 'action',
          action: { t: 'setRules', rules: { matchLength: 'east', faanMin: 0 } },
        }),
      );
      await first.room.onMessage(
        host as never,
        JSON.stringify({ t: 'action', action: { t: 'startHand', seed: 19, dealer: 0 } }),
      );

      // Fast-forward stored snapshot to final East hand (dealer=3, seat 0 holds a winning 14-tile hand -> non-dealer self-draw win completes East round).
      const winningHand = [
        { kind: 'suit', suit: 'man', rank: 1, copy: 0 },
        { kind: 'suit', suit: 'man', rank: 1, copy: 1 },
        { kind: 'suit', suit: 'man', rank: 1, copy: 2 },
        { kind: 'suit', suit: 'man', rank: 2, copy: 0 },
        { kind: 'suit', suit: 'man', rank: 2, copy: 1 },
        { kind: 'suit', suit: 'man', rank: 2, copy: 2 },
        { kind: 'suit', suit: 'pin', rank: 3, copy: 0 },
        { kind: 'suit', suit: 'pin', rank: 3, copy: 1 },
        { kind: 'suit', suit: 'pin', rank: 3, copy: 2 },
        { kind: 'suit', suit: 'sou', rank: 4, copy: 0 },
        { kind: 'suit', suit: 'sou', rank: 4, copy: 1 },
        { kind: 'suit', suit: 'sou', rank: 4, copy: 2 },
        { kind: 'honor', honor: 'Z', copy: 0 },
        { kind: 'honor', honor: 'Z', copy: 1 },
      ];
      const snap = backing.map.get('session-snapshot') as {
        handNo: number;
        state: Record<string, unknown>;
      };
      snap.handNo = 4;
      snap.state = {
        ...snap.state,
        phase: 'turn',
        dealer: 3,
        roundStartDealer: 0,
        prevailingWind: 'E',
        turn: 0,
        hasDrawn: true,
        drewThisTurn: true,
        hands: {
          ...(snap.state.hands as Record<number, unknown[]>),
          0: winningHand,
        },
      };
      backing.map.set('session-snapshot', snap);

      // Wake a fresh MatchRoom instance from storage and finish the final hand.
      const woken = await mountMatchRoom({ storage: backing, statsDb: d1, cold: true });
      const hostWake = woken.addConn('cHost', { playerId: 'pHost', spectate: false });
      await woken.room.setName('EAST1');

      await woken.room.onMessage(
        hostWake as never,
        JSON.stringify({ t: 'action', action: { t: 'declareWin', seat: 0, selfDraw: true } }),
      );

      const rows = sqlite.prepare('SELECT * FROM matches').all();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        player: 'server',
        mode: 'online',
        room: 'EAST1',
        humans: 1,
        bots: 3,
        bot_kinds: 'passive,passive,strong',
        platform: 'server',
        hands_started: 4,
        hands_finished: 4,
      });

      // Repeating alarm or waking another DO instance on the same completed match stays idempotent (still 1 row).
      vi.setSystemTime(Date.now() + 5_000);
      await woken.room.alarm();
      const wokenAgain = await mountMatchRoom({ storage: backing, statsDb: d1, cold: true });
      wokenAgain.addConn('cHost', { playerId: 'pHost', spectate: false });
      await wokenAgain.room.setName('EAST1');
      expect(sqlite.prepare('SELECT * FROM matches').all()).toHaveLength(1);

      // Corrupted persisted DO snapshot must never crash MatchRoom.onStart().
      const corruptStorage = createFakeDoStorage();
      corruptStorage.map.set('session-snapshot', { snapshotVersion: 99, broken: true });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const safeRoom = await mountMatchRoom({ storage: corruptStorage, cold: true });
        await expect(safeRoom.room.setName('CORRP')).resolves.toBeUndefined();
      } finally {
        warnSpy.mockRestore();
      }
    } finally {
      sqlite.close();
    }
  });

  it('updates MatchRoom conn.setState cleanly across spectator -> seat -> spectator transitions and hibernation wake', async () => {
    const backing = createFakeDoStorage();
    const { room, addConn } = await mountMatchRoom({ code: 'SWAP1', storage: backing });
    const host = addConn('cHost');
    const flex = addConn('cFlex');

    await room.onMessage(
      host as never,
      JSON.stringify({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'SWAP1' }),
    );
    await room.onMessage(
      flex as never,
      JSON.stringify({
        t: 'hello',
        playerId: 'pFlex',
        displayName: 'Flex',
        matchCode: 'SWAP1',
        spectate: true,
      }),
    );
    expect(flex.state).toEqual({ spectate: true });

    // Upgrade spectator -> seat 1.
    await room.onMessage(
      flex as never,
      JSON.stringify({ t: 'hello', playerId: 'pFlex', displayName: 'Flex', matchCode: 'SWAP1' }),
    );
    expect(flex.state).toEqual({ playerId: 'pFlex', spectate: false });

    // Downgrade seat 1 -> spectator.
    await room.onMessage(
      flex as never,
      JSON.stringify({
        t: 'hello',
        playerId: 'pFlex',
        displayName: 'Flex',
        matchCode: 'SWAP1',
        spectate: true,
      }),
    );
    expect(flex.state).toEqual({ spectate: true });

    // Verify hibernation wake restores host in seat 0 and flex strictly as a spectator (viewers=1, seat 1 empty).
    const woken = await mountMatchRoom({ storage: backing, cold: true });
    const hostWake = woken.addConn('cHost', host.state);
    woken.addConn('cFlex', flex.state);
    await woken.room.setName('SWAP1');
    const lobby = [...hostWake.sent].reverse().find((m) => (m as { t?: string }).t === 'lobby') as {
      viewers: number;
      players: { seat: number; connected: boolean; isBot: boolean }[];
    };
    expect(lobby.viewers).toBe(1);
    expect(lobby.players[0]?.connected).toBe(true);
    expect(lobby.players[1]?.connected).toBe(false);
    expect(lobby.players[1]?.isBot).toBe(false);
  });

  it('clears kicked socket state on kickSeat and syncs LobbyRegistry hostName on transferHost + old host leave', async () => {
    const backing = createFakeDoStorage();
    const { room, addConn, removeConn, registryCalls } = await mountMatchRoom({
      code: 'MOD01',
      storage: backing,
    });
    const hostA = addConn('cA');
    const guestB = addConn('cB');
    const guestC = addConn('cC');

    await room.onMessage(
      hostA as never,
      JSON.stringify({ t: 'hello', playerId: 'pA', displayName: 'Alice', matchCode: 'MOD01' }),
    );
    await room.onMessage(
      guestB as never,
      JSON.stringify({ t: 'hello', playerId: 'pB', displayName: 'Bob', matchCode: 'MOD01' }),
    );
    await room.onMessage(
      guestC as never,
      JSON.stringify({ t: 'hello', playerId: 'pC', displayName: 'Cara', matchCode: 'MOD01' }),
    );
    expect(guestC.state).toEqual({ playerId: 'pC', spectate: false });

    // Host kicks Cara -> Cara's persisted socket state is wiped before closing.
    await room.onMessage(hostA as never, JSON.stringify({ t: 'kickSeat', seat: 2 }));
    expect(guestC.closed).toBe(true);
    expect(guestC.state).toEqual({});
    removeConn('cC');

    // Host transfers host to Bob -> LobbyRegistry updates hostName to 'Bob'.
    await room.onMessage(hostA as never, JSON.stringify({ t: 'transferHost', seat: 1 }));
    const lastReg = registryCalls[registryCalls.length - 1];
    expect(lastReg?.url.endsWith('/register')).toBe(true);
    expect((lastReg?.body as { summary?: { hostName?: string } })?.summary?.hostName).toBe('Bob');

    // Old host Alice leaves -> room stays alive (not dissolved) with Bob as host.
    await room.onMessage(hostA as never, JSON.stringify({ t: 'leave' }));
    expect(hostA.closed).toBe(true);
    expect(hostA.state).toEqual({});
    removeConn('cA');
    expect(backing.getRoomKeys()).toEqual(['session-snapshot']);
    expect(room.buildLobbySummary()?.hostName).toBe('Bob');
  });

  it('keeps the match going when sending to one watcher fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { room, addConn, backing } = await mountMatchRoom({ code: 'BRKEN' });
      const host = addConn('cHost');
      const say = (conn: FakeConn, msg: unknown) =>
        room.onMessage(conn as never, JSON.stringify(msg));
      const hello = { t: 'hello', displayName: 'Someone', matchCode: 'BRKEN' };
      await say(host, { ...hello, playerId: 'pHost' });
      for (const seat of [1, 2, 3]) await say(host, { t: 'seatBot', seat, kind: 'passive' });
      const watcher = addConn('cWatcher');
      await say(watcher, { ...hello, playerId: 'pWatcher', spectate: true });
      watcher.send = () => {
        throw new Error('socket is gone');
      };

      await say(host, { t: 'action', action: { t: 'startHand', seed: 1, dealer: 1 } });

      expect(host.sent.at(-1)).toMatchObject({ t: 'delta', state: { phase: 'turn', turn: 1 } });
      expect(backing.getAlarm()).toBeGreaterThan(Date.now());
      const saved = backing.map.get('session-snapshot') as { handNo: number } | undefined;
      expect(saved?.handNo).toBe(1);
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('socket_failed'));
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('prunes per-socket rate-limiter buckets on onClose, onError, closeConnection, alarm, and onStart without leaking across ephemeral spectators', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const { room, addConn, removeConn } = await mountMatchRoom({ code: 'LEAK1' });
      const host = addConn('cHost');
      await room.onMessage(
        host as never,
        JSON.stringify({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'LEAK1' }),
      );
      await room.onMessage(host as never, JSON.stringify({ t: 'chat', text: 'hi' }));
      expect(room.getRateLimiterStats()).toEqual({ general: 1, chat: 1 });

      // 1. Ephemeral spectator churn closing normally (onClose) leaks ZERO buckets.
      for (let i = 0; i < 40; i++) {
        const id = `cSpecClose_${i}`;
        const spec = addConn(id);
        await room.onMessage(
          spec as never,
          JSON.stringify({
            t: 'hello',
            playerId: `pSpecClose_${i}`,
            displayName: `Spec${i}`,
            matchCode: 'LEAK1',
            spectate: true,
          }),
        );
        await room.onMessage(spec as never, JSON.stringify({ t: 'chat', text: 'wave' }));
        removeConn(id);
        await room.onClose(spec as never);
      }
      expect(room.getRateLimiterStats()).toEqual({ general: 1, chat: 1 });

      // 2. Socket failing abruptly (onError) drops both general & chat buckets and detaches cleanly.
      const errConn = addConn('cErr');
      await room.onMessage(
        errConn as never,
        JSON.stringify({
          t: 'hello',
          playerId: 'pErr',
          displayName: 'ErrSpec',
          matchCode: 'LEAK1',
          spectate: true,
        }),
      );
      await room.onMessage(errConn as never, JSON.stringify({ t: 'chat', text: 'oops' }));
      expect(room.getRateLimiterStats()).toEqual({ general: 2, chat: 2 });
      removeConn('cErr');
      await room.onError(errConn as never, new Error('ECONNRESET'));
      expect(room.getRateLimiterStats()).toEqual({ general: 1, chat: 1 });

      // 3. Server-initiated closeConnection (kickSeat / leave) drops both buckets immediately.
      const guest = addConn('cKickMe');
      await room.onMessage(
        guest as never,
        JSON.stringify({
          t: 'hello',
          playerId: 'pKickMe',
          displayName: 'Guest',
          matchCode: 'LEAK1',
        }),
      );
      await room.onMessage(guest as never, JSON.stringify({ t: 'chat', text: 'hello' }));
      expect(room.getRateLimiterStats()).toEqual({ general: 2, chat: 2 });
      await room.onMessage(host as never, JSON.stringify({ t: 'kickSeat', seat: 1 }));
      removeConn('cKickMe');
      expect(room.getRateLimiterStats()).toEqual({ general: 1, chat: 1 });

      // 4. Ghost sockets that vanish without firing onClose/onError are swept on alarm() and onStart().
      const ghost1 = addConn('cGhost1');
      await room.onMessage(ghost1 as never, JSON.stringify({ t: 'ping' }));
      await room.onMessage(ghost1 as never, JSON.stringify({ t: 'chat', text: 'ghost' }));
      removeConn('cGhost1'); // simulate silent drop (neither onClose nor onError fired)
      expect(room.getRateLimiterStats()).toEqual({ general: 2, chat: 2 });
      await room.alarm();
      expect(room.getRateLimiterStats()).toEqual({ general: 1, chat: 1 });

      const ghost2 = addConn('cGhost2');
      await room.onMessage(ghost2 as never, JSON.stringify({ t: 'ping' }));
      removeConn('cGhost2');
      expect(room.getRateLimiterStats().general).toBe(2);
      await room.onStart();
      expect(room.getRateLimiterStats()).toEqual({ general: 1, chat: 1 });

      // 5. Hard cap MAX_SOCKET_BUCKETS bounds memory even under an active burst of distinct socket IDs.
      for (let i = 0; i < MAX_SOCKET_BUCKETS + 20; i++) {
        const c = addConn(`cBurst_${i}`);
        await room.onMessage(c as never, JSON.stringify({ t: 'ping' }));
      }
      expect(room.getRateLimiterStats().general).toBeLessThanOrEqual(MAX_SOCKET_BUCKETS);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('includes MatchSession diagnostics in room_start, room_close, room_ws_error, and room_dissolved structured logs', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const { room, addConn, removeConn } = await mountMatchRoom({ cold: true });
      const host = addConn('cHost');
      const spec = addConn('cSpec');
      await room.setName('DIAG1');
      await room.onMessage(
        host as never,
        JSON.stringify({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'DIAG1' }),
      );
      await room.onMessage(
        spec as never,
        JSON.stringify({
          t: 'hello',
          playerId: 'pSpec',
          displayName: 'Spec',
          matchCode: 'DIAG1',
          spectate: true,
        }),
      );

      // WebSocket error emits room_ws_error with structured diagnostics.
      removeConn('cSpec');
      await room.onError(spec as never, new Error('socket hang up'));
      const errLogs = warnSpy.mock.calls.map(
        (c) => JSON.parse(String(c[0])) as Record<string, unknown>,
      );
      const wsErr = errLogs.find((e) => e.event === 'room_ws_error');
      expect(wsErr?.diagnostics).toMatchObject({
        phase: 'waiting',
        seatedHumans: 1,
        spectators: 0,
        dissolved: false,
      });

      // Host leaves -> dissolves room and logs room_dissolved with diagnostics.dissolved = true.
      removeConn('cHost');
      await room.onMessage(host as never, JSON.stringify({ t: 'leave' }));
      const infoLogs = logSpy.mock.calls.map(
        (c) => JSON.parse(String(c[0])) as Record<string, unknown>,
      );
      expect(infoLogs.find((e) => e.event === 'room_start')?.diagnostics).toMatchObject({
        phase: 'waiting',
        handNo: 0,
        dissolved: false,
      });
      expect(infoLogs.find((e) => e.event === 'room_dissolved')?.diagnostics).toMatchObject({
        phase: 'waiting',
        seatedHumans: 0,
        spectators: 0,
        dissolved: true,
        hasPendingAlarm: false,
      });
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it('tracks MatchRoom in-memory operational counters (getRoomMetrics) and logs them on room_close and room_dissolved without persisting to DO storage', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const backing = createFakeDoStorage();
      const { room, addConn, removeConn } = await mountMatchRoom({
        code: 'METR1',
        storage: backing,
      });
      expect(room.getRoomMetrics()).toEqual({
        messagesHandled: 0,
        errorsReturned: 0,
        rateLimitedCount: 0,
        hibernationWakes: 1,
      });

      const host = addConn('cHost');
      const spec = addConn('cSpec');
      await room.onMessage(
        host as never,
        JSON.stringify({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'METR1' }),
      );
      await room.onMessage(
        spec as never,
        JSON.stringify({
          t: 'hello',
          playerId: 'pSpec',
          displayName: 'Spec',
          matchCode: 'METR1',
          spectate: true,
        }),
      );
      // Trigger a parse error and a chat rate-limit error.
      await room.onMessage(spec as never, '{not-json');
      for (let i = 0; i < 6; i++) {
        await room.onMessage(spec as never, JSON.stringify({ t: 'chat', text: `msg ${i}` }));
      }

      const mid = room.getRoomMetrics();
      expect(mid.hibernationWakes).toBe(1);
      expect(mid.messagesHandled).toBe(9);
      expect(mid.rateLimitedCount).toBe(1);
      expect(mid.errorsReturned).toBe(2); // 1 parse + 1 chat rate limit

      // Counters are strictly in-memory (zero DO storage overhead).
      const snapJson = JSON.stringify(backing.map.get('session-snapshot'));
      expect(snapJson).not.toContain('messagesHandled');
      expect(snapJson).not.toContain('hibernationWakes');

      // Spectator closes -> room_close log carries live metrics.
      removeConn('cSpec');
      await room.onClose(spec as never);

      // Host leaves -> room_dissolved log carries final metrics (incl. HOST_LEFT broadcast error), then resets counters.
      removeConn('cHost');
      await room.onMessage(host as never, JSON.stringify({ t: 'leave' }));
      expect(room.getRoomMetrics()).toEqual({
        messagesHandled: 0,
        errorsReturned: 0,
        rateLimitedCount: 0,
        hibernationWakes: 0,
      });

      const infoLogs = logSpy.mock.calls.map(
        (c) => JSON.parse(String(c[0])) as Record<string, unknown>,
      );
      expect(infoLogs.find((e) => e.event === 'room_close')?.metrics).toEqual(mid);
      expect(infoLogs.find((e) => e.event === 'room_dissolved')?.metrics).toMatchObject({
        hibernationWakes: 1,
        messagesHandled: 10,
        rateLimitedCount: 1,
        errorsReturned: 3, // +1 HOST_LEFT broadcast error
      });
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it('handles host disconnect + token reconnect mid-hand, hibernation wake, rematch resetMatch, and post-rematch spectator-to-player join cleanly', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const backing = createFakeDoStorage();
      const { room, addConn, removeConn, registryCalls } = await mountMatchRoom({
        code: 'RECN1',
        storage: backing,
      });

      // 1. Host, Guest, 2 passive bots, and a Spectator join the room.
      const host = addConn('cHost');
      const guest = addConn('cGuest');
      const spec = addConn('cSpec');
      await room.onMessage(
        host as never,
        JSON.stringify({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'RECN1' }),
      );
      await room.onMessage(
        guest as never,
        JSON.stringify({
          t: 'hello',
          playerId: 'pGuest',
          displayName: 'Guest',
          matchCode: 'RECN1',
        }),
      );
      await room.onMessage(
        spec as never,
        JSON.stringify({
          t: 'hello',
          playerId: 'pSpec',
          displayName: 'Spec',
          matchCode: 'RECN1',
          spectate: true,
        }),
      );
      await room.onMessage(
        host as never,
        JSON.stringify({ t: 'seatBot', seat: 2, kind: 'passive' }),
      );
      await room.onMessage(
        host as never,
        JSON.stringify({ t: 'seatBot', seat: 3, kind: 'passive' }),
      );

      // Extract host's server-issued reconnectToken from initial `state` message.
      const hostStateMsg = (
        host.sent as Array<{ t: string; reconnectToken?: string; you?: unknown }>
      ).find((m) => m.t === 'state');
      expect(hostStateMsg?.you).toBe(0);
      expect(typeof hostStateMsg?.reconnectToken).toBe('string');
      const hostToken = hostStateMsg!.reconnectToken!;

      // Start an active hand.
      await room.onMessage(
        host as never,
        JSON.stringify({
          t: 'action',
          action: { t: 'setRules', rules: { matchLength: 'east', faanMin: 0, claimWindowMs: 0 } },
        }),
      );
      await room.onMessage(
        host as never,
        JSON.stringify({ t: 'action', action: { t: 'startHand', seed: 11, dealer: 0 } }),
      );

      // 2. Host disconnects mid-hand (Guest + Spectator stay connected -> room remains registered).
      removeConn('cHost');
      await room.onClose(host as never);
      expect(registryCalls.some((c) => c.url.endsWith('/unregister'))).toBe(false);

      // 3. Rogue socket attempting to hijack Host's seat with wrong reconnectToken gets AUTH error
      //    and does NOT receive playerId state.
      const rogue = addConn('cRogue');
      await room.onMessage(
        rogue as never,
        JSON.stringify({
          t: 'hello',
          playerId: 'pHost',
          displayName: 'Host',
          matchCode: 'RECN1',
          reconnectToken: 'wrong-token-123',
        }),
      );
      const rogueErr = (rogue.sent as Array<{ t: string; code?: string }>).find(
        (m) => m.t === 'error',
      );
      expect(rogueErr?.code).toBe('AUTH');
      expect(rogue.state).toBeNull();
      removeConn('cRogue');

      // 4. Host reconnects on fresh socket `cHost2` with valid reconnectToken during the active hand.
      const host2 = addConn('cHost2');
      await room.onMessage(
        host2 as never,
        JSON.stringify({
          t: 'hello',
          playerId: 'pHost',
          displayName: 'Host',
          matchCode: 'RECN1',
          reconnectToken: hostToken,
        }),
      );
      expect(host2.state).toEqual({ playerId: 'pHost', spectate: false });
      const reconnectedState = (
        host2.sent as Array<{ t: string; you?: unknown; reconnectToken?: string }>
      ).find((m) => m.t === 'state');
      expect(reconnectedState?.you).toBe(0);
      expect(reconnectedState?.reconnectToken).toBe(hostToken);

      // 5. Simulate hibernation wake after hand resolves -> unseat bot at seat 3 -> spectator upgrades to seat 3 -> rematch `resetMatch: true`.
      const snap = backing.map.get('session-snapshot') as {
        state: { phase: string; lastResult?: unknown };
      };
      snap.state.phase = 'resolved';
      snap.state.lastResult = { kind: 'draw', reason: 'wall-empty' };
      backing.map.set('session-snapshot', snap);

      const woken = await mountMatchRoom({ storage: backing, cold: true });
      const hostWake = woken.addConn('cHost2', { playerId: 'pHost', spectate: false });
      woken.addConn('cGuest', { playerId: 'pGuest', spectate: false });
      const specWake = woken.addConn('cSpec', { spectate: true });
      await woken.room.setName('RECN1');

      // Host unseats bot at seat 3 between hands; Spectator upgrades into seat 3 cleanly!
      await woken.room.onMessage(hostWake as never, JSON.stringify({ t: 'unseatBot', seat: 3 }));
      await woken.room.onMessage(
        specWake as never,
        JSON.stringify({ t: 'hello', playerId: 'pSpec', displayName: 'Spec', matchCode: 'RECN1' }),
      );
      expect(specWake.state).toEqual({ playerId: 'pSpec', spectate: false });
      const upgradedState = (
        specWake.sent as Array<{ t: string; you?: unknown; reconnectToken?: string }>
      ).find((m) => m.t === 'state');
      expect(upgradedState?.you).toBe(3);
      expect(typeof upgradedState?.reconnectToken).toBe('string');

      // Host triggers rematch (`resetMatch: true`) with the newly seated former spectator!
      hostWake.sent.length = 0;
      await woken.room.onMessage(
        hostWake as never,
        JSON.stringify({
          t: 'action',
          action: { t: 'startHand', seed: 22, resetMatch: true },
        }),
      );
      const rematchErrors = (hostWake.sent as Array<{ t: string }>).filter((m) => m.t === 'error');
      expect(rematchErrors).toHaveLength(0);

      const summaryAfterRematch = woken.room.buildLobbySummary();
      expect(summaryAfterRematch).toMatchObject({
        code: 'RECN1',
        hostName: 'Host',
        humanCount: 3,
        botCount: 1,
        viewers: 0,
        isInProgress: true,
      });
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});
