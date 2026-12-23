import { PROTOCOL_VERSION } from '@mahjong/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

  async function routePartykitRequest(
    req: Request,
    env: Record<string, unknown>,
  ): Promise<Response | null> {
    const url = new URL(req.url);
    const m = /^\/parties\/([^/]+)\/([^/]+)/.exec(url.pathname);
    if (!m) return null;
    const bindingName = m[1]!
      .split('-')
      .map((part) => part[0]!.toUpperCase() + part.slice(1))
      .join('');
    const ns = env[bindingName] as DurableObjectNamespace | undefined;
    if (!ns) return null;
    const id = ns.idFromName(m[2]!);
    const stub = ns.get(id);
    return stub.fetch(req);
  }

  return { Server: MockServer, routePartykitRequest };
});

import worker, {
  type Env,
  resetLobbiesRateLimits,
  resetQuickMatchRateLimits,
} from '../src/index.js';
import { resetReplayRateLimits } from '../src/replays.js';
import { resetStatsRateLimits, resetStatsSummaryCache } from '../src/stats.js';

const SECRET_SENTINEL = 'SUPER_SECRET_INTERNAL_TOKEN_98765 at /srv/private/db.ts:42';

function makeThrowingDoNamespace(): DurableObjectNamespace {
  return {
    idFromName: () => 'id' as unknown as DurableObjectId,
    get: () =>
      ({
        fetch: async () => {
          throw new Error(`DO failure: ${SECRET_SENTINEL}`);
        },
      }) as unknown as DurableObjectStub,
  } as unknown as DurableObjectNamespace;
}

function makeThrowingD1(throwOnPrepare = false): D1Database {
  return {
    prepare: () => {
      if (throwOnPrepare) {
        throw new Error(`D1 prepare failure: ${SECRET_SENTINEL}`);
      }
      return { bind: () => ({}) };
    },
    batch: async () => {
      throw new Error(`D1 batch failure: ${SECRET_SENTINEL}`);
    },
  } as unknown as D1Database;
}

function makeCtx() {
  const pending: Promise<unknown>[] = [];
  return {
    ctx: {
      waitUntil: (p: Promise<unknown>) => pending.push(p),
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext,
    flush: () => Promise.all(pending),
  };
}

function sampleReplayBody(): string {
  return JSON.stringify({
    version: 1,
    title: 'Fault Test Replay',
    record: {
      header: {
        matchCode: 'ABCDE',
        joinKind: 'online',
        startedAt: 1_700_000_000_000,
        endedAt: 1_700_000_010_000,
        durationMs: 10_000,
        handsPlayed: 1,
      },
      frames: [{ seq: 0, ts: 0, state: { phase: 'waiting' }, events: [] }],
      bookmarks: [],
    },
  });
}

function assertHardenedJsonError(
  res: Response,
  expectedStatus: number,
  expectedRequestId: string,
  bodyText: string,
  allowEmptyBody = false,
) {
  expect(res.status).toBe(expectedStatus);
  expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
  expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  expect(res.headers.get('X-Request-Id')).toBe(expectedRequestId);
  expect(bodyText).not.toContain('SUPER_SECRET_INTERNAL_TOKEN');
  expect(bodyText).not.toContain('/srv/private/db.ts');
  if (!allowEmptyBody) {
    const parsed = JSON.parse(bodyText) as { error?: unknown };
    expect(typeof parsed.error).toBe('string');
    expect((parsed.error as string).length).toBeGreaterThan(0);
  }
}

describe('Worker fault-injection resilience suite', () => {
  beforeEach(() => {
    resetQuickMatchRateLimits();
    resetLobbiesRateLimits();
    resetStatsRateLimits();
    resetStatsSummaryCache();
    resetReplayRateLimits();
  });

  it('reports capability diagnostics on /health and returns clean hardened 503 JSON when DO or D1 bindings are unbound', async () => {
    const unboundEnv = {} as unknown as Env;
    const { ctx, flush } = makeCtx();

    const health = await worker.fetch(
      new Request('https://worker.test/health', { headers: { 'cf-ray': 'ray-health-unbound' } }),
      unboundEnv,
      ctx,
    );
    expect(health.status).toBe(200);
    expect(health.headers.get('X-Request-Id')).toBe('ray-health-unbound');
    expect(await health.json()).toEqual({
      ok: true,
      d1: false,
      statsConfigured: false,
      lobbiesConfigured: false,
      protocolVersion: PROTOCOL_VERSION,
    });

    const cases: Array<{ req: Request; ray: string; head?: boolean }> = [
      {
        req: new Request('https://worker.test/lobbies', {
          headers: { 'cf-ray': 'ray-unbound-lobbies' },
        }),
        ray: 'ray-unbound-lobbies',
      },
      {
        req: new Request('https://worker.test/lobbies/summary', {
          headers: { 'cf-ray': 'ray-unbound-summary' },
        }),
        ray: 'ray-unbound-summary',
      },
      {
        req: new Request('https://worker.test/quick-match', {
          method: 'POST',
          headers: { 'cf-ray': 'ray-unbound-qm' },
          body: '{}',
        }),
        ray: 'ray-unbound-qm',
      },
      {
        req: new Request('https://worker.test/stats/summary', {
          headers: { 'cf-ray': 'ray-unbound-stats-sum' },
        }),
        ray: 'ray-unbound-stats-sum',
      },
      {
        req: new Request('https://worker.test/stats/event', {
          method: 'POST',
          headers: { 'cf-ray': 'ray-unbound-stats-ev' },
          body: JSON.stringify({ k: 'visit', player: 'p1', platform: 'web' }),
        }),
        ray: 'ray-unbound-stats-ev',
      },
      {
        req: new Request('https://worker.test/replays', {
          headers: { 'cf-ray': 'ray-unbound-replays-list' },
        }),
        ray: 'ray-unbound-replays-list',
      },
      {
        req: new Request('https://worker.test/replays', {
          method: 'POST',
          headers: { 'cf-ray': 'ray-unbound-replays-post' },
          body: sampleReplayBody(),
        }),
        ray: 'ray-unbound-replays-post',
      },
      {
        req: new Request('https://worker.test/replays/AbCdEf1234', {
          headers: { 'cf-ray': 'ray-unbound-replays-get' },
        }),
        ray: 'ray-unbound-replays-get',
      },
      {
        req: new Request('https://worker.test/replays/AbCdEf1234', {
          method: 'HEAD',
          headers: { 'cf-ray': 'ray-unbound-replays-head' },
        }),
        ray: 'ray-unbound-replays-head',
        head: true,
      },
      {
        req: new Request('https://worker.test/parties/match-room/ABCDE', {
          headers: { 'cf-ray': 'ray-unbound-party' },
        }),
        ray: 'ray-unbound-party',
      },
    ];

    for (const c of cases) {
      const res = await worker.fetch(c.req, unboundEnv, ctx);
      const text = await res.text();
      assertHardenedJsonError(res, 503, c.ray, text, c.head === true);
    }

    // Dashboard HTML route `/stats` still serves cleanly with CSP even when D1 is unbound.
    const dash = await worker.fetch(
      new Request('https://worker.test/stats', { headers: { 'cf-ray': 'ray-unbound-dash' } }),
      unboundEnv,
      ctx,
    );
    expect(dash.status).toBe(200);
    expect(dash.headers.get('Content-Security-Policy')).toBeTruthy();
    expect(dash.headers.get('X-Request-Id')).toBe('ray-unbound-dash');
    await flush();
  });

  it('catches throwing DO stubs and D1 failures across every route with hardened JSON, structured logs, and zero secret leaks', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const brokenEnv: Env = {
        MatchRoom: makeThrowingDoNamespace(),
        LobbyRegistry: makeThrowingDoNamespace(),
        STATS: makeThrowingD1(false),
      };
      const { ctx, flush } = makeCtx();

      const cases: Array<{
        req: Request;
        status: number;
        ray: string;
        event: string;
        head?: boolean;
      }> = [
        {
          req: new Request('https://worker.test/lobbies', {
            headers: { 'cf-ray': 'ray-throw-lobbies' },
          }),
          status: 503,
          ray: 'ray-throw-lobbies',
          event: 'lobbies_list_failed',
        },
        {
          req: new Request('https://worker.test/lobbies/summary', {
            headers: { 'cf-ray': 'ray-throw-summary' },
          }),
          status: 503,
          ray: 'ray-throw-summary',
          event: 'lobbies_summary_failed',
        },
        {
          req: new Request('https://worker.test/lobbies/summary', {
            method: 'HEAD',
            headers: { 'cf-ray': 'ray-throw-summary-head' },
          }),
          status: 503,
          ray: 'ray-throw-summary-head',
          event: 'lobbies_summary_failed',
        },
        {
          req: new Request('https://worker.test/quick-match', {
            method: 'POST',
            headers: { 'cf-ray': 'ray-throw-qm' },
            body: JSON.stringify({ faanMin: 3 }),
          }),
          status: 503,
          ray: 'ray-throw-qm',
          event: 'quick_match_failed',
        },
        {
          req: new Request('https://worker.test/parties/match-room/ABCDE', {
            headers: { 'cf-ray': 'ray-throw-party' },
          }),
          status: 503,
          ray: 'ray-throw-party',
          event: 'party_route_failed',
        },
        {
          req: new Request('https://worker.test/stats/summary?days=7', {
            headers: { 'cf-ray': 'ray-throw-stats-sum' },
          }),
          status: 500,
          ray: 'ray-throw-stats-sum',
          event: 'stats_summary_error',
        },
        {
          req: new Request('https://worker.test/replays', {
            headers: { 'cf-ray': 'ray-throw-replays-list' },
          }),
          status: 500,
          ray: 'ray-throw-replays-list',
          event: 'replay_list_error',
        },
        {
          req: new Request('https://worker.test/replays', {
            method: 'POST',
            headers: { 'cf-ray': 'ray-throw-replays-post' },
            body: sampleReplayBody(),
          }),
          status: 500,
          ray: 'ray-throw-replays-post',
          event: 'replay_write_error',
        },
        {
          req: new Request('https://worker.test/replays/AbCdEf1234', {
            headers: { 'cf-ray': 'ray-throw-replays-get' },
          }),
          status: 500,
          ray: 'ray-throw-replays-get',
          event: 'replay_read_error',
        },
        {
          req: new Request('https://worker.test/replays/AbCdEf1234', {
            method: 'HEAD',
            headers: { 'cf-ray': 'ray-throw-replays-head' },
          }),
          status: 500,
          ray: 'ray-throw-replays-head',
          event: 'replay_read_error',
          head: true,
        },
      ];

      for (const c of cases) {
        const res = await worker.fetch(c.req, brokenEnv, ctx);
        const text = await res.text();
        assertHardenedJsonError(res, c.status, c.ray, text, c.head === true);
      }

      // `/stats/event` handles synchronous D1 `prepare()` throws cleanly inside waitUntil without crashing.
      const syncThrowEnv: Env = {
        ...brokenEnv,
        STATS: makeThrowingD1(true),
      };
      const evRes = await worker.fetch(
        new Request('https://worker.test/stats/event', {
          method: 'POST',
          headers: { 'cf-ray': 'ray-throw-stats-ev' },
          body: JSON.stringify({ k: 'visit', player: 'p1', platform: 'web' }),
        }),
        syncThrowEnv,
        ctx,
      );
      expect(evRes.status).toBe(204);
      expect(evRes.headers.get('X-Request-Id')).toBe('ray-throw-stats-ev');
      await flush();

      const loggedErrors = errSpy.mock.calls.map(
        (call) => JSON.parse(String(call[0])) as { event?: string; requestId?: string },
      );
      for (const c of cases) {
        expect(
          loggedErrors.some((entry) => entry.event === c.event && entry.requestId === c.ray),
          `expected structured log ${c.event} for ${c.ray}`,
        ).toBe(true);
      }

      const loggedWarns = warnSpy.mock.calls.map(
        (call) => JSON.parse(String(call[0])) as { event?: string; requestId?: string },
      );
      expect(
        loggedWarns.some(
          (entry) =>
            entry.event === 'stats_write_error' && entry.requestId === 'ray-throw-stats-ev',
        ),
      ).toBe(true);

      // Top-level Worker catch-all guards against even unexpected runtime throws (e.g. broken env getter).
      const explodingEnv = Object.defineProperty({}, 'LobbyRegistry', {
        get(): never {
          throw new Error(`Unexpected getter crash: ${SECRET_SENTINEL}`);
        },
      }) as unknown as Env;
      const catchAllRes = await worker.fetch(
        new Request('https://worker.test/health', { headers: { 'cf-ray': 'ray-catchall' } }),
        explodingEnv,
        ctx,
      );
      const catchAllBody = await catchAllRes.text();
      assertHardenedJsonError(catchAllRes, 500, 'ray-catchall', catchAllBody);
      expect(
        errSpy.mock.calls.some((call) => {
          const entry = JSON.parse(String(call[0])) as { event?: string; requestId?: string };
          return entry.event === 'worker_unhandled_error' && entry.requestId === 'ray-catchall';
        }),
      ).toBe(true);
    } finally {
      errSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});
