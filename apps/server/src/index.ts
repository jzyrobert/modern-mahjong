import { PROTOCOL_VERSION, isValidMatchCode, quickMatchRequestSchema } from '@mahjong/protocol';
import { routePartykitRequest } from 'partyserver';
import { LobbyRegistry } from './LobbyRegistry.js';
import { MatchRoom } from './MatchRoom.js';
import { logEvent, requestIdOf, withRequestId } from './log.js';
import { SlidingWindowLimiter, clientIpOf } from './rate-limit.js';
import { type ReplaysEnv, handleReplays } from './replays.js';
import { type StatsEnv, handleStats } from './stats.js';

export { MatchRoom, LobbyRegistry };

export interface Env extends StatsEnv, ReplaysEnv {
  MatchRoom: DurableObjectNamespace;
  LobbyRegistry: DurableObjectNamespace;
}

const CORS_PREFLIGHT_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
} as const;

const CORS_JSON_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
} as const;

const PARTY_PATH_RE = /^\/parties\/([^/]+)\/([^/]+)(?:\/.*)?$/;
const MAX_QUICK_MATCH_BYTES = 1024;
const quickMatchLimiter = new SlidingWindowLimiter(20, 60_000);
const lobbiesLimiter = new SlidingWindowLimiter(60, 60_000);

/** Reset per-isolate `/quick-match` rate limiter (exported for unit tests). */
export function resetQuickMatchRateLimits(): void {
  quickMatchLimiter.reset();
}

/** Reset per-isolate `/lobbies` rate limiter (exported for unit tests). */
export function resetLobbiesRateLimits(): void {
  lobbiesLimiter.reset();
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const requestId = requestIdOf(req);
    const res = await handleRequest(req, env, ctx, requestId);
    return withRequestId(res, requestId);
  },
};

async function handleRequest(
  req: Request,
  env: Env,
  ctx: ExecutionContext,
  requestId: string,
): Promise<Response> {
  const url = new URL(req.url);

  // Lightweight health / uptime-monitor / deploy-verification endpoint.
  if (
    url.pathname === '/health' &&
    (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS')
  ) {
    if (req.method === 'OPTIONS') {
      return new Response(null, { headers: CORS_PREFLIGHT_HEADERS });
    }
    if (req.method === 'HEAD') {
      return new Response(null, { status: 200, headers: CORS_JSON_HEADERS });
    }
    const d1 = Boolean(env.STATS ?? env.STATS_DB);
    return new Response(
      JSON.stringify({
        ok: true,
        d1,
        statsConfigured: d1,
        protocolVersion: PROTOCOL_VERSION,
      }),
      {
        status: 200,
        headers: CORS_JSON_HEADERS,
      },
    );
  }

  // Play statistics: client beacons + the admin dashboard (`stats.ts`).
  const stats = await handleStats(req, env, ctx, requestId);
  if (stats) return stats;

  // Cloud replay share links (`POST /replays`, `GET /replays/:id`).
  const replays = await handleReplays(req, env, ctx, { requestId });
  if (replays) return replays;

  // Public lobby-browser endpoint. Proxies to the singleton
  // `LobbyRegistry` DO, forwarding optional filter query parameters.
  if (url.pathname === '/lobbies' && (req.method === 'GET' || req.method === 'OPTIONS')) {
    if (req.method === 'OPTIONS') {
      return new Response(null, { headers: CORS_PREFLIGHT_HEADERS });
    }
    const ip = clientIpOf(req);
    const limit = lobbiesLimiter.check(ip, Date.now());
    if (!limit.allowed) {
      logEvent('warn', 'lobbies_rate_limited', {
        requestId,
        retryAfterSec: limit.retryAfterSec,
      });
      return new Response(JSON.stringify({ error: 'too many lobby list requests' }), {
        status: 429,
        headers: { ...CORS_JSON_HEADERS, 'Retry-After': String(limit.retryAfterSec) },
      });
    }
    const id = env.LobbyRegistry.idFromName('global');
    const stub = env.LobbyRegistry.get(id);
    const res = await stub.fetch(`http://internal/list${url.search}`);
    if (url.search === '' && res.status === 200) {
      const headers = new Headers(res.headers);
      headers.set('Cache-Control', 'public, max-age=2');
      return new Response(res.body, {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
    }
    return res;
  }

  // Quick-match queue: match into an open waiting lobby (optionally filtered
  // by `faanMin`) or allocate a fresh 5-char match code.
  if (url.pathname === '/quick-match' && (req.method === 'POST' || req.method === 'OPTIONS')) {
    if (req.method === 'OPTIONS') {
      return new Response(null, { headers: CORS_PREFLIGHT_HEADERS });
    }
    const ip = clientIpOf(req);
    const limit = quickMatchLimiter.check(ip, Date.now());
    if (!limit.allowed) {
      logEvent('warn', 'quick_match_rate_limited', {
        requestId,
        retryAfterSec: limit.retryAfterSec,
      });
      return new Response(JSON.stringify({ error: 'too many quick-match requests' }), {
        status: 429,
        headers: { ...CORS_JSON_HEADERS, 'Retry-After': String(limit.retryAfterSec) },
      });
    }
    const contentLength = req.headers.get('content-length');
    if (contentLength !== null && Number(contentLength) > MAX_QUICK_MATCH_BYTES) {
      return new Response(JSON.stringify({ error: 'payload too large' }), {
        status: 413,
        headers: CORS_JSON_HEADERS,
      });
    }
    const text = await req.text();
    if (new TextEncoder().encode(text).byteLength > MAX_QUICK_MATCH_BYTES) {
      return new Response(JSON.stringify({ error: 'payload too large' }), {
        status: 413,
        headers: CORS_JSON_HEADERS,
      });
    }
    let raw: unknown = {};
    if (text.trim().length > 0) {
      try {
        raw = JSON.parse(text);
      } catch {
        return new Response(JSON.stringify({ error: 'invalid JSON' }), {
          status: 400,
          headers: CORS_JSON_HEADERS,
        });
      }
    }
    const parsed = quickMatchRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return new Response(JSON.stringify({ error: 'invalid quick-match options' }), {
        status: 400,
        headers: CORS_JSON_HEADERS,
      });
    }
    try {
      const id = env.LobbyRegistry.idFromName('global');
      const stub = env.LobbyRegistry.get(id);
      return await stub.fetch('http://internal/quick-match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Request-Id': requestId },
        body: JSON.stringify(parsed.data),
      });
    } catch (e) {
      logEvent('error', 'quick_match_failed', { requestId, error: String(e) });
      return new Response(JSON.stringify({ error: 'quick-match unavailable' }), {
        status: 503,
        headers: CORS_JSON_HEADERS,
      });
    }
  }

  // Restrict partyserver routing strictly to `MatchRoom` with valid
  // 5-char match codes so external requests can never instantiate
  // arbitrary DOs or hit `LobbyRegistry` directly.
  const partyMatch = PARTY_PATH_RE.exec(url.pathname);
  if (partyMatch) {
    const partyName = partyMatch[1] ?? '';
    const roomCode = decodeURIComponent(partyMatch[2] ?? '');
    if (partyName !== 'match-room') {
      return new Response('Not found', { status: 404 });
    }
    if (!isValidMatchCode(roomCode)) {
      return new Response('Invalid match code', { status: 400 });
    }
    const partyEnv: Record<string, unknown> = { MatchRoom: env.MatchRoom };
    return (
      (await routePartykitRequest(req, partyEnv)) ?? new Response('Not found', { status: 404 })
    );
  }

  return new Response('Not found', { status: 404 });
}
