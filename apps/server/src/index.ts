import {
  isValidMatchCode,
  normalizeMatchCode,
  PROTOCOL_VERSION,
  quickMatchRequestSchema,
} from '@mahjong/protocol';
import { routePartykitRequest } from 'partyserver';
import {
  corsPreflightResponse,
  hardenResponse,
  jsonResponse,
  methodNotAllowedResponse,
  normalizePathname,
  readTextWithByteLimit,
  SECURITY_HEADERS,
  safeDecodePathSegment,
} from './http.js';
import { LobbyRegistry } from './LobbyRegistry.js';
import { logEvent, requestIdOf } from './log.js';
import { MatchRoom } from './MatchRoom.js';
import { clientIpOf, SlidingWindowLimiter } from './rate-limit.js';
import { handleReplays, type ReplaysEnv } from './replays.js';
import { handleStats, pruneOldStats, type StatsEnv } from './stats.js';

export { LobbyRegistry, MatchRoom };

export interface Env extends StatsEnv, ReplaysEnv {
  MatchRoom: DurableObjectNamespace;
  LobbyRegistry: DurableObjectNamespace;
}

const CORS_JSON_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  ...SECURITY_HEADERS,
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
} as const;

const PARTY_PATH_RE = /^\/parties\/([^/]+)\/([^/]+)(?:\/.*)?$/;
const MAX_QUICK_MATCH_BYTES = 1024;
/** Generous per-IP WebSocket/party upgrade budget per minute (tolerates NAT + E2E bursts). */
const PARTY_CONNECT_RATE_LIMIT = 120;
const quickMatchLimiter = new SlidingWindowLimiter(20, 60_000);
const lobbiesLimiter = new SlidingWindowLimiter(60, 60_000);
const healthCheckLimiter = new SlidingWindowLimiter(30, 60_000);
const partyConnectLimiter = new SlidingWindowLimiter(PARTY_CONNECT_RATE_LIMIT, 60_000);

const HEALTH_SCHEMA_SQL = "SELECT type, name FROM sqlite_master WHERE type IN ('table', 'index')";
const HEALTH_REPLAYS_TABLE_INFO_SQL = 'PRAGMA table_info(replays)';

export interface D1MigrationStatus {
  statsTable: boolean;
  statsIndexes: boolean;
  replaysTable: boolean;
  deleteTokenColumn: boolean;
  replayIndexes: boolean;
  replayDedupColumn: boolean;
  /** Informational index from `0007_hands_match_id_index.sql` (optional; not required for `allApplied`). */
  handsMatchIdIndex: boolean;
  funnelTable: boolean;
  allApplied: boolean;
}

function readNameSet(rows: unknown, expectedType?: 'table' | 'index'): Set<string> {
  const names = new Set<string>();
  if (!Array.isArray(rows)) return names;
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue;
    const record = row as Record<string, unknown>;
    if (expectedType !== undefined && record.type !== expectedType) continue;
    if (typeof record.name === 'string') {
      names.add(record.name);
    }
  }
  return names;
}

function evaluateD1Migrations(schemaRows: unknown, replayColumnRows: unknown): D1MigrationStatus {
  const tables = readNameSet(schemaRows, 'table');
  const indexes = readNameSet(schemaRows, 'index');
  const replayColumns = readNameSet(replayColumnRows);

  // 0001_stats.sql
  const statsTable =
    tables.has('visits') &&
    tables.has('matches') &&
    tables.has('hands') &&
    indexes.has('matches_day') &&
    indexes.has('hands_day');
  // 0002_stats_indexes.sql
  const statsIndexes =
    indexes.has('visits_player_day') &&
    indexes.has('hands_mode_day') &&
    indexes.has('matches_mode_day');
  // 0003_replays.sql
  const replaysTable = tables.has('replays') && indexes.has('replays_created_at');
  // 0004_replay_delete_token.sql
  const deleteTokenColumn = replayColumns.has('delete_token_hash');
  // 0005_replays_indexes.sql
  const replayIndexes = indexes.has('idx_replays_created_at') && indexes.has('idx_replays_views');
  // 0006_replay_list_columns.sql
  const replayDedupColumn =
    replayColumns.has('hands_count') &&
    replayColumns.has('max_faan') &&
    replayColumns.has('mode') &&
    replayColumns.has('content_hash') &&
    indexes.has('idx_replays_list') &&
    indexes.has('idx_replays_content_hash');
  // 0007_hands_match_id_index.sql (optional/informational; pre-0007 uses hands_mode_day)
  const handsMatchIdIndex = indexes.has('hands_match_id');
  // 0008_funnel.sql
  const funnelTable = tables.has('funnel');

  return {
    statsTable,
    statsIndexes,
    replaysTable,
    deleteTokenColumn,
    replayIndexes,
    replayDedupColumn,
    handsMatchIdIndex,
    funnelTable,
    allApplied:
      statsTable &&
      statsIndexes &&
      replaysTable &&
      deleteTokenColumn &&
      replayIndexes &&
      replayDedupColumn &&
      funnelTable,
  };
}

/** Reset per-isolate `/quick-match` rate limiter (exported for unit tests). */
export function resetQuickMatchRateLimits(): void {
  quickMatchLimiter.reset();
}

/** Reset per-isolate `/lobbies` rate limiter (exported for unit tests). */
export function resetLobbiesRateLimits(): void {
  lobbiesLimiter.reset();
}

/** Reset per-isolate `/health?check=db` rate limiter (exported for unit tests). */
export function resetHealthCheckRateLimits(): void {
  healthCheckLimiter.reset();
}

/** Reset per-isolate `/parties/match-room/:code` rate limiter (exported for unit tests). */
export function resetPartyConnectRateLimits(): void {
  partyConnectLimiter.reset();
}

/** Return the per-IP `/parties/match-room/:code` rate limit (function export for workerd compatibility). */
export function getPartyConnectRateLimit(): number {
  return PARTY_CONNECT_RATE_LIMIT;
}

/** Fast deterministic FNV-1a hex ETag for lightweight JSON proxy responses. */
function computeJsonEtag(prefix: string, bodyText: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bodyText.length; i++) {
    const c = bodyText.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex = (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  return `"${prefix}-${hex}"`;
}

function ifNoneMatchHeaderMatches(header: string | null, expectedEtag: string): boolean {
  if (!header) return false;
  for (const part of header.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed === '*') return true;
    const normalized = trimmed.startsWith('W/') ? trimmed.slice(2).trim() : trimmed;
    if (normalized === expectedEtag) return true;
  }
  return false;
}

function withConditionalJsonEtag(
  req: Request,
  res: Response,
  bodyText: string,
  etagPrefix: string,
  cacheControl: string,
): Response {
  const etag = computeJsonEtag(etagPrefix, bodyText);
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', cacheControl);
  headers.set('ETag', etag);
  headers.set('Access-Control-Expose-Headers', 'ETag, X-Request-Id');
  if (ifNoneMatchHeaderMatches(req.headers.get('if-none-match'), etag)) {
    headers.delete('Content-Type');
    return new Response(null, { status: 304, headers });
  }
  return new Response(req.method === 'HEAD' ? null : bodyText, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const requestId = requestIdOf(req);
    try {
      const res = await handleRequest(req, env, ctx, requestId);
      return hardenResponse(res, requestId);
    } catch (e) {
      logEvent('error', 'worker_unhandled_error', {
        requestId,
        method: req.method,
        error: String(e),
      });
      return hardenResponse(
        jsonResponse({ error: 'internal server error' }, { status: 500 }),
        requestId,
      );
    }
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    void ctx;
    const db = env.STATS ?? env.STATS_DB;
    if (!db) {
      logEvent('info', 'scheduled_prune_skipped', {
        cron: controller.cron,
        reason: 'd1_unbound',
      });
      return;
    }
    try {
      const result = await pruneOldStats(db, controller.scheduledTime || Date.now());
      logEvent('info', 'scheduled_prune_complete', {
        cron: controller.cron,
        cutoffDay: result.cutoffDay,
        prunedReplays: result.prunedReplays,
      });
    } catch (e) {
      logEvent('error', 'scheduled_prune_error', {
        cron: controller.cron,
        error: String(e),
      });
    }
  },
};

async function handleRequest(
  req: Request,
  env: Env,
  ctx: ExecutionContext,
  requestId: string,
): Promise<Response> {
  const url = new URL(req.url);
  const pathname = normalizePathname(url.pathname);

  // Lightweight health / uptime-monitor / deploy-verification endpoint.
  // Default `GET`/`HEAD /health` is zero-query instant; `?check=db` (or `?check=1`)
  // performs a rate-limited live D1 connectivity check (`SELECT 1 AS ok`) plus
  // read-only schema readiness checks (`sqlite_master` + `PRAGMA table_info(replays)`).
  if (pathname === '/health') {
    if (req.method === 'OPTIONS') return corsPreflightResponse('GET, HEAD, OPTIONS');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return methodNotAllowedResponse('GET, HEAD, OPTIONS');
    }
    const checkParam = url.searchParams.get('check')?.trim().toLowerCase();
    const checkDb = checkParam === 'db' || checkParam === '1';
    const db = env.STATS ?? env.STATS_DB;
    const d1 = Boolean(db);
    const lobbiesConfigured = Boolean(env.LobbyRegistry);

    if (!checkDb) {
      if (req.method === 'HEAD') {
        return new Response(null, { status: 200, headers: CORS_JSON_HEADERS });
      }
      return jsonResponse({
        ok: true,
        d1,
        statsConfigured: d1,
        lobbiesConfigured,
        protocolVersion: PROTOCOL_VERSION,
      });
    }

    const ip = clientIpOf(req);
    const limit = healthCheckLimiter.check(ip, Date.now());
    if (!limit.allowed) {
      logEvent('warn', 'health_check_rate_limited', {
        requestId,
        retryAfterSec: limit.retryAfterSec,
      });
      if (req.method === 'HEAD') {
        return new Response(null, {
          status: 429,
          headers: { ...CORS_JSON_HEADERS, 'Retry-After': String(limit.retryAfterSec) },
        });
      }
      return jsonResponse(
        { error: 'too many health check requests' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
      );
    }

    if (!db) {
      if (req.method === 'HEAD') {
        return new Response(null, { status: 503, headers: CORS_JSON_HEADERS });
      }
      return jsonResponse(
        {
          ok: false,
          d1: false,
          d1Healthy: false,
          statsConfigured: false,
          lobbiesConfigured,
          protocolVersion: PROTOCOL_VERSION,
          error: 'database not configured',
        },
        { status: 503 },
      );
    }

    const started = Date.now();
    try {
      const results = await db.batch([
        db.prepare('SELECT 1 AS ok').bind(),
        db.prepare(HEALTH_SCHEMA_SQL).bind(),
        db.prepare(HEALTH_REPLAYS_TABLE_INFO_SQL).bind(),
      ]);
      const d1LatencyMs = Math.max(0, Date.now() - started);
      if (req.method === 'HEAD') {
        return new Response(null, { status: 200, headers: CORS_JSON_HEADERS });
      }
      const safeResults = Array.isArray(results) ? results : [];
      const migrations = evaluateD1Migrations(safeResults[1]?.results, safeResults[2]?.results);
      return jsonResponse({
        ok: true,
        d1: true,
        d1Healthy: true,
        d1LatencyMs,
        statsConfigured: true,
        lobbiesConfigured,
        protocolVersion: PROTOCOL_VERSION,
        migrations,
      });
    } catch (e) {
      const d1LatencyMs = Math.max(0, Date.now() - started);
      logEvent('error', 'health_db_check_failed', {
        requestId,
        d1LatencyMs,
        error: String(e),
      });
      if (req.method === 'HEAD') {
        return new Response(null, { status: 503, headers: CORS_JSON_HEADERS });
      }
      return jsonResponse(
        {
          ok: false,
          d1: true,
          d1Healthy: false,
          d1LatencyMs,
          statsConfigured: true,
          lobbiesConfigured,
          protocolVersion: PROTOCOL_VERSION,
          error: 'database check failed',
        },
        { status: 503 },
      );
    }
  }

  // Play statistics: client beacons + the admin dashboard (`stats.ts`).
  const stats = await handleStats(req, env, ctx, requestId);
  if (stats) return stats;

  // Cloud replay share links (`POST /replays`, `GET /replays/:id`).
  const replays = await handleReplays(req, env, ctx, { requestId });
  if (replays) return replays;

  // Live aggregate counts across all registered lobbies (open rooms, active matches,
  // players, spectators) for lightweight lobby badges & monitoring probes.
  if (pathname === '/lobbies/summary') {
    if (req.method === 'OPTIONS') return corsPreflightResponse('GET, HEAD, OPTIONS');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return methodNotAllowedResponse('GET, HEAD, OPTIONS');
    }
    const ip = clientIpOf(req);
    const limit = lobbiesLimiter.check(ip, Date.now());
    if (!limit.allowed) {
      logEvent('warn', 'lobbies_summary_rate_limited', {
        requestId,
        retryAfterSec: limit.retryAfterSec,
      });
      return req.method === 'HEAD'
        ? new Response(null, {
            status: 429,
            headers: { ...CORS_JSON_HEADERS, 'Retry-After': String(limit.retryAfterSec) },
          })
        : jsonResponse(
            { error: 'too many lobby summary requests' },
            { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
          );
    }
    if (!env.LobbyRegistry) {
      return req.method === 'HEAD'
        ? new Response(null, { status: 503, headers: CORS_JSON_HEADERS })
        : jsonResponse({ error: 'lobby summary unavailable' }, { status: 503 });
    }
    try {
      const id = env.LobbyRegistry.idFromName('global');
      const stub = env.LobbyRegistry.get(id);
      const res = await stub.fetch('http://internal/summary', { method: 'GET' });
      if (res.status === 200) {
        const bodyText = await res.text();
        return withConditionalJsonEtag(req, res, bodyText, 'lobbies-summary', 'public, max-age=5');
      }
      return req.method === 'HEAD'
        ? new Response(null, {
            status: res.status,
            statusText: res.statusText,
            headers: res.headers,
          })
        : res;
    } catch (e) {
      logEvent('error', 'lobbies_summary_failed', { requestId, error: String(e) });
      return req.method === 'HEAD'
        ? new Response(null, { status: 503, headers: CORS_JSON_HEADERS })
        : jsonResponse({ error: 'lobby summary unavailable' }, { status: 503 });
    }
  }

  // Public lobby-browser endpoint. Proxies to the singleton
  // `LobbyRegistry` DO, forwarding optional filter query parameters.
  if (pathname === '/lobbies') {
    if (req.method === 'OPTIONS') return corsPreflightResponse('GET, HEAD, OPTIONS');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return methodNotAllowedResponse('GET, HEAD, OPTIONS');
    }
    const ip = clientIpOf(req);
    const limit = lobbiesLimiter.check(ip, Date.now());
    if (!limit.allowed) {
      logEvent('warn', 'lobbies_rate_limited', {
        requestId,
        retryAfterSec: limit.retryAfterSec,
      });
      return req.method === 'HEAD'
        ? new Response(null, {
            status: 429,
            headers: { ...CORS_JSON_HEADERS, 'Retry-After': String(limit.retryAfterSec) },
          })
        : jsonResponse(
            { error: 'too many lobby list requests' },
            { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
          );
    }
    if (!env.LobbyRegistry) {
      return req.method === 'HEAD'
        ? new Response(null, { status: 503, headers: CORS_JSON_HEADERS })
        : jsonResponse({ error: 'lobbies unavailable' }, { status: 503 });
    }
    try {
      const id = env.LobbyRegistry.idFromName('global');
      const stub = env.LobbyRegistry.get(id);
      const res = await stub.fetch(`http://internal/list${url.search}`);
      if (res.status === 200) {
        const bodyText = await res.text();
        const cacheControl =
          url.search === ''
            ? 'public, max-age=2'
            : (res.headers.get('Cache-Control') ?? 'no-store');
        return withConditionalJsonEtag(req, res, bodyText, 'lobbies', cacheControl);
      }
      return req.method === 'HEAD'
        ? new Response(null, {
            status: res.status,
            statusText: res.statusText,
            headers: res.headers,
          })
        : res;
    } catch (e) {
      logEvent('error', 'lobbies_list_failed', { requestId, error: String(e) });
      return req.method === 'HEAD'
        ? new Response(null, { status: 503, headers: CORS_JSON_HEADERS })
        : jsonResponse({ error: 'lobbies unavailable' }, { status: 503 });
    }
  }

  // Single-room live preview endpoint (`GET`/`HEAD`/`OPTIONS /lobbies/:code`).
  // Placed after `/lobbies/summary` so the aggregate summary route takes precedence.
  if (pathname.startsWith('/lobbies/')) {
    const rawSegment = pathname.slice('/lobbies/'.length);
    if (rawSegment.includes('/')) {
      return new Response('Not found', { status: 404 });
    }
    if (req.method === 'OPTIONS') return corsPreflightResponse('GET, HEAD, OPTIONS');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return methodNotAllowedResponse('GET, HEAD, OPTIONS');
    }
    const decoded = safeDecodePathSegment(rawSegment);
    const code = decoded === null ? null : normalizeMatchCode(decoded);
    if (code === null) {
      return req.method === 'HEAD'
        ? new Response(null, { status: 400, headers: CORS_JSON_HEADERS })
        : jsonResponse({ error: 'invalid match code' }, { status: 400 });
    }
    const ip = clientIpOf(req);
    const limit = lobbiesLimiter.check(ip, Date.now());
    if (!limit.allowed) {
      logEvent('warn', 'lobbies_preview_rate_limited', {
        requestId,
        retryAfterSec: limit.retryAfterSec,
      });
      return req.method === 'HEAD'
        ? new Response(null, {
            status: 429,
            headers: { ...CORS_JSON_HEADERS, 'Retry-After': String(limit.retryAfterSec) },
          })
        : jsonResponse(
            { error: 'too many lobby preview requests' },
            { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
          );
    }
    if (!env.LobbyRegistry) {
      return req.method === 'HEAD'
        ? new Response(null, { status: 503, headers: CORS_JSON_HEADERS })
        : jsonResponse({ error: 'lobby preview unavailable' }, { status: 503 });
    }
    try {
      const id = env.LobbyRegistry.idFromName('global');
      const stub = env.LobbyRegistry.get(id);
      const res = await stub.fetch(`http://internal/room/${encodeURIComponent(code)}`, {
        method: 'GET',
      });
      if (res.status === 200) {
        const bodyText = await res.text();
        return withConditionalJsonEtag(req, res, bodyText, `lobby-${code}`, 'public, max-age=3');
      }
      return req.method === 'HEAD'
        ? new Response(null, {
            status: res.status,
            statusText: res.statusText,
            headers: res.headers,
          })
        : res;
    } catch (e) {
      logEvent('error', 'lobbies_preview_failed', { requestId, code, error: String(e) });
      return req.method === 'HEAD'
        ? new Response(null, { status: 503, headers: CORS_JSON_HEADERS })
        : jsonResponse({ error: 'lobby preview unavailable' }, { status: 503 });
    }
  }

  // Quick-match queue: match into an open waiting lobby (optionally filtered
  // by `faanMin`) or allocate a fresh 5-char match code.
  if (pathname === '/quick-match') {
    if (req.method === 'OPTIONS') return corsPreflightResponse('POST, OPTIONS');
    if (req.method !== 'POST') return methodNotAllowedResponse('POST, OPTIONS');
    const ip = clientIpOf(req);
    const limit = quickMatchLimiter.check(ip, Date.now());
    if (!limit.allowed) {
      logEvent('warn', 'quick_match_rate_limited', {
        requestId,
        retryAfterSec: limit.retryAfterSec,
      });
      return jsonResponse(
        { error: 'too many quick-match requests' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
      );
    }
    const body = await readTextWithByteLimit(req, MAX_QUICK_MATCH_BYTES);
    if (!body.ok) return jsonResponse({ error: 'payload too large' }, { status: 413 });
    let raw: unknown = {};
    if (body.text.trim().length > 0) {
      try {
        raw = JSON.parse(body.text);
      } catch {
        return jsonResponse({ error: 'invalid JSON' }, { status: 400 });
      }
    }
    const parsed = quickMatchRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse({ error: 'invalid quick-match options' }, { status: 400 });
    }
    if (!env.LobbyRegistry) {
      return jsonResponse({ error: 'quick-match unavailable' }, { status: 503 });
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
      return jsonResponse({ error: 'quick-match unavailable' }, { status: 503 });
    }
  }

  // Restrict partyserver routing strictly to `MatchRoom` with valid
  // 5-char match codes so external requests can never instantiate
  // arbitrary DOs or hit `LobbyRegistry` directly.
  const partyMatch = PARTY_PATH_RE.exec(pathname);
  if (partyMatch) {
    const partyName = safeDecodePathSegment(partyMatch[1] ?? '');
    const roomCode = safeDecodePathSegment(partyMatch[2] ?? '');
    if (partyName !== 'match-room') {
      return new Response('Not found', { status: 404 });
    }
    if (roomCode === null || !isValidMatchCode(roomCode)) {
      return new Response('Invalid match code', { status: 400 });
    }
    const ip = clientIpOf(req);
    const limit = partyConnectLimiter.check(ip, Date.now());
    if (!limit.allowed) {
      logEvent('warn', 'party_connect_rate_limited', {
        requestId,
        roomCode,
        retryAfterSec: limit.retryAfterSec,
      });
      return jsonResponse(
        { error: 'too many room connection requests' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
      );
    }
    if (!env.MatchRoom) {
      return jsonResponse({ error: 'match room unavailable' }, { status: 503 });
    }
    const partyEnv: Record<string, unknown> = { MatchRoom: env.MatchRoom };
    // partyserver takes a connection's id from `?_pk=`, and a room can't reach
    // either of two sockets that asked for the same one. Without the query it
    // makes the id itself. Canonicalize the decoded pathname too so percent-encoded
    // party/code segments (e.g. `/parties/match-room/%41BCDE` or `/parties/%6datch-room/ABCDE`)
    // always route to the single canonical `MatchRoom` Durable Object and never 503.
    const partyUrl = new URL(req.url);
    partyUrl.pathname = `/parties/match-room/${roomCode}`;
    partyUrl.search = '';
    const partyReq = new Request(partyUrl, req);
    // Supply the validated room code for runtimes (e.g. local Wrangler 3 /
    // older workerd) that do not populate `ctx.id.name`, and strip any
    // untrusted client-supplied `x-partykit-props` before partyserver decodes it.
    partyReq.headers.set('x-partykit-room', roomCode);
    partyReq.headers.delete('x-partykit-props');
    try {
      return (
        (await routePartykitRequest(partyReq, partyEnv)) ??
        new Response('Not found', { status: 404 })
      );
    } catch (e) {
      logEvent('error', 'party_route_failed', { requestId, roomCode, error: String(e) });
      return jsonResponse({ error: 'match room unavailable' }, { status: 503 });
    }
  }

  return new Response('Not found', { status: 404 });
}
