import { type StatsEvent, parseStatsEvent } from '@mahjong/protocol';
import {
  DASHBOARD_SECURITY_HEADERS,
  SECURITY_HEADERS,
  corsPreflightResponse,
  hardenResponse,
  methodNotAllowedResponse,
  normalizePathname,
} from './http.js';
import { logEvent, requestIdOf } from './log.js';
import { SlidingWindowLimiter, clientIpOf } from './rate-limit.js';
import { STATS_DASHBOARD_HTML } from './stats-dashboard.js';

/**
 * Play statistics on D1 (`STATS` binding, schema in
 * `migrations/0001_stats.sql` + `0002_stats_indexes.sql`).
 */
export interface StatsEnv {
  STATS?: D1Database;
}

const MAX_BODY_BYTES = 4096;
const statsIngestLimiter = new SlidingWindowLimiter(60, 60_000);

/** Reset per-isolate `/stats/event` rate limiter (exported for unit tests). */
export function resetStatsRateLimits(): void {
  statsIngestLimiter.reset();
}

/** Reset per-isolate `/stats/summary` in-memory cache (exported for unit tests). */
export function resetStatsSummaryCache(): void {
  summaryCache.clear();
}
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, If-None-Match',
  'Access-Control-Expose-Headers': 'ETag, X-Request-Id',
  'Access-Control-Max-Age': '86400',
  ...SECURITY_HEADERS,
} as const;

/** Default retention window for play-stats tables (`visits`, `hands`, `matches`). */
export const DEFAULT_STATS_RETENTION_DAYS = 365;
/** Default retention window for shared `replays` rows pruned alongside stats. */
export const DEFAULT_REPLAY_RETENTION_DAYS = 90;

export interface PruneStatsResult {
  cutoffDay: string;
  replayCutoffMs: number;
  prunedReplays: boolean;
}

/**
 * Delete rows older than `retentionDays` from `visits`, `hands`, and `matches`,
 * and best-effort prune `replays` older than `replayRetentionDays` (skipping
 * cleanly if `0003_replays.sql` has not yet been applied).
 */
export async function pruneOldStats(
  db: D1Database,
  nowMs: number = Date.now(),
  retentionDays: number = DEFAULT_STATS_RETENTION_DAYS,
  replayRetentionDays: number = DEFAULT_REPLAY_RETENTION_DAYS,
): Promise<PruneStatsResult> {
  const statsDays = Math.max(1, Math.trunc(retentionDays));
  const replayDays = Math.max(1, Math.trunc(replayRetentionDays));
  const cutoffDay = dayOf(nowMs - statsDays * 86_400_000);
  const replayCutoffMs = nowMs - replayDays * 86_400_000;

  await db.batch([
    db.prepare('DELETE FROM visits WHERE day < ?').bind(cutoffDay),
    db.prepare('DELETE FROM hands WHERE day < ?').bind(cutoffDay),
    db.prepare('DELETE FROM matches WHERE day < ?').bind(cutoffDay),
  ]);

  let prunedReplays = false;
  try {
    await db.batch([db.prepare('DELETE FROM replays WHERE created_at < ?').bind(replayCutoffMs)]);
    prunedReplays = true;
  } catch {
    // Graceful fallback when `replays` table is not present yet.
  }

  summaryCache.clear();
  return { cutoffDay, replayCutoffMs, prunedReplays };
}

/** Allowed summary ranges — bounds `summaryCache` to 6 keys max and blocks cache-busting DoS. */
export const ALLOWED_SUMMARY_DAYS = [1, 7, 14, 30, 90, 365] as const;

/** Returns a response for `/stats*` paths, or null for anything else. */
export async function handleStats(
  req: Request,
  env: StatsEnv,
  ctx: ExecutionContext,
  requestId: string = requestIdOf(req),
): Promise<Response | null> {
  const pathname = normalizePathname(new URL(req.url).pathname);
  if (pathname !== '/stats' && !pathname.startsWith('/stats/')) return null;
  if (req.method === 'OPTIONS') {
    return hardenResponse(
      corsPreflightResponse('GET, HEAD, POST, OPTIONS', 'Content-Type, If-None-Match'),
      requestId,
    );
  }
  let res: Response;
  if (pathname === '/stats/event') {
    res =
      req.method === 'POST'
        ? await ingest(req, env, ctx, requestId)
        : methodNotAllowedResponse('POST, OPTIONS');
  } else if (pathname === '/stats/summary') {
    res =
      req.method === 'GET'
        ? await summary(req, env, requestId, false)
        : req.method === 'HEAD'
          ? await summary(req, env, requestId, true)
          : methodNotAllowedResponse('GET, HEAD, OPTIONS');
  } else if (pathname === '/stats') {
    res =
      req.method === 'GET'
        ? new Response(STATS_DASHBOARD_HTML, { headers: DASHBOARD_SECURITY_HEADERS })
        : methodNotAllowedResponse('GET, OPTIONS');
  } else {
    res = new Response('Not found', { status: 404, headers: CORS });
  }
  return hardenResponse(res, requestId);
}

/**
 * Read a request body incrementally up to `maxBytes` UTF-8 bytes so an
 * attacker sending a multi-MB payload is rejected with 413 without
 * buffering the entire body in Worker isolate memory.
 */
async function readTextWithByteLimit(
  req: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; tooLarge: true }> {
  const contentLength = req.headers.get('content-length');
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, tooLarge: true };
    }
  }
  if (!req.body) {
    return { ok: true, text: '' };
  }
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, tooLarge: true };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}

async function ingest(
  req: Request,
  env: StatsEnv,
  ctx: ExecutionContext,
  requestId: string,
): Promise<Response> {
  if (!env.STATS) {
    return new Response(JSON.stringify({ error: 'stats not configured' }), {
      status: 503,
      headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
  const ip = clientIpOf(req);
  const limit = statsIngestLimiter.check(ip, Date.now());
  if (!limit.allowed) {
    logEvent('warn', 'stats_rate_limited', { requestId, retryAfterSec: limit.retryAfterSec });
    return new Response(JSON.stringify({ error: 'too many stats beacons' }), {
      status: 429,
      headers: {
        ...CORS,
        'Content-Type': 'application/json',
        'Retry-After': String(limit.retryAfterSec),
      },
    });
  }
  const body = await readTextWithByteLimit(req, MAX_BODY_BYTES);
  const errHeaders = {
    ...CORS,
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  } as const;
  if (!body.ok) {
    return new Response(JSON.stringify({ error: 'payload too large' }), {
      status: 413,
      headers: errHeaders,
    });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(body.text);
  } catch {
    return new Response(JSON.stringify({ error: 'invalid JSON' }), {
      status: 400,
      headers: errHeaders,
    });
  }
  const parsed = parseStatsEvent(raw);
  if (!parsed.ok) {
    return new Response(JSON.stringify({ error: 'invalid stats event' }), {
      status: 400,
      headers: errHeaders,
    });
  }
  const db = env.STATS;
  const geo = geoOf(req);
  const now = Date.now();
  ctx.waitUntil(
    Promise.resolve()
      .then(() => db.batch(statementsFor(db, parsed.event, geo, now)))
      .then(() => undefined)
      .catch((e) => logEvent('warn', 'stats_write_error', { requestId, error: String(e) })),
  );
  return new Response(null, { status: 204, headers: CORS });
}

interface Geo {
  country: string | null;
  region: string | null;
  city: string | null;
  continent: string | null;
  timezone: string | null;
}

function geoOf(req: Request): Geo {
  const cf = (req as { cf?: Record<string, unknown> }).cf ?? {};
  const str = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v.slice(0, 64) : null);
  return {
    country: str(cf.country),
    region: str(cf.region),
    city: str(cf.city),
    continent: str(cf.continent),
    timezone: str(cf.timezone),
  };
}

/** UTC 'YYYY-MM-DD'. */
export function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Snap an arbitrary `days` query parameter to the nearest allowed bucket. */
export function normalizeSummaryDays(raw: string | null): (typeof ALLOWED_SUMMARY_DAYS)[number] {
  const parsed = raw === null || raw.trim() === '' ? 30 : Number(raw);
  if (!Number.isFinite(parsed)) return 30;
  let best: (typeof ALLOWED_SUMMARY_DAYS)[number] = ALLOWED_SUMMARY_DAYS[0];
  let bestDist = Math.abs(parsed - best);
  for (const candidate of ALLOWED_SUMMARY_DAYS) {
    const dist = Math.abs(parsed - candidate);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

/** Exported for the unit test: maps one event onto its D1 statements. */
export function statementsFor(
  db: D1Database,
  e: StatsEvent,
  geo: Geo,
  now: number,
): D1PreparedStatement[] {
  const day = dayOf(now);
  const appVersion = e.appVersion ?? null;
  if (e.k === 'visit') {
    return [
      db
        .prepare(
          `INSERT OR IGNORE INTO visits
             (day, player, ts, platform, app_version, country, region, city, continent, timezone)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          day,
          e.player,
          now,
          e.platform,
          appVersion,
          geo.country,
          geo.region,
          geo.city,
          geo.continent,
          geo.timezone,
        ),
    ];
  }
  const started = e.k === 'handStart' ? 1 : 0;
  const finished = e.k === 'handEnd' ? 1 : 0;
  const upsertMatch = db
    .prepare(
      `INSERT INTO matches
         (id, player, mode, room, humans, bots, bot_kinds, platform,
          country, region, city, continent, day, started_at, last_at,
          hands_started, hands_finished)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         last_at = excluded.last_at,
         humans = COALESCE(excluded.humans, matches.humans),
         bots = COALESCE(excluded.bots, matches.bots),
         bot_kinds = COALESCE(excluded.bot_kinds, matches.bot_kinds),
         hands_started = hands_started + excluded.hands_started,
         hands_finished = hands_finished + excluded.hands_finished
       WHERE matches.player = excluded.player`,
    )
    .bind(
      e.match,
      e.player,
      e.mode,
      e.room ?? null,
      e.humans ?? null,
      e.bots ?? null,
      e.botKinds ? [...e.botKinds].sort().join(',') : null,
      e.platform,
      geo.country,
      geo.region,
      geo.city,
      geo.continent,
      day,
      now,
      now,
      started,
      finished,
    );
  if (e.k !== 'handEnd') return [upsertMatch];
  const insertHand = db
    .prepare(
      `INSERT INTO hands
         (match_id, day, ts, mode, room, seed, hand_no, outcome, winner,
          self_draw, faan, patterns, duration_ms, discards, country)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      e.match,
      day,
      now,
      e.mode,
      e.room ?? null,
      e.seed ?? null,
      e.handNo ?? null,
      e.outcome,
      e.winner ?? null,
      e.selfDraw === undefined ? null : e.selfDraw ? 1 : 0,
      e.faan ?? null,
      e.patterns ? JSON.stringify(e.patterns) : null,
      e.durationMs ?? null,
      e.discards ?? null,
      geo.country,
    );
  return [upsertMatch, insertHand];
}

const UNIQUE_HAND = `CASE WHEN room IS NOT NULL AND mode IN ('online','lan')
  THEN mode || ':' || room || ':' || COALESCE(CAST(seed AS TEXT), 'h' || CAST(hand_no AS TEXT), 'id' || CAST(id AS TEXT))
  ELSE CAST(id AS TEXT) END`;

const SUMMARY_QUERIES = {
  players: 'SELECT COUNT(DISTINCT player) AS n FROM visits WHERE day >= ?1',
  newPlayers: `SELECT COUNT(*) AS n FROM
    (SELECT MIN(day) AS first FROM visits GROUP BY player) WHERE first >= ?1`,
  modes: `SELECT mode, COUNT(*) AS matches,
      COUNT(DISTINCT CASE WHEN mode IN ('online','lan') THEN room END) AS rooms,
      SUM(hands_finished = 0) AS abandoned,
      AVG(hands_finished) AS avgHands
    FROM matches WHERE day >= ?1 AND mode != 'tutorial' GROUP BY mode ORDER BY matches DESC`,
  hands: `SELECT mode,
      SUM(reports) AS reports,
      COUNT(*) AS hands,
      SUM(is_win) AS wins,
      SUM(is_self_draw) AS selfDraws,
      AVG(win_faan) AS avgFaan,
      AVG(avg_duration_ms) AS avgDurationMs,
      COUNT(avg_duration_ms) AS timedHands,
      AVG(avg_discards) AS avgDiscards
    FROM (
      SELECT mode,
        COUNT(*) AS reports,
        MAX(CASE WHEN outcome = 'win' THEN 1 ELSE 0 END) AS is_win,
        MAX(CASE WHEN outcome = 'win' AND self_draw = 1 THEN 1 ELSE 0 END) AS is_self_draw,
        AVG(CASE WHEN outcome = 'win' THEN faan END) AS win_faan,
        AVG(duration_ms) AS avg_duration_ms,
        AVG(discards) AS avg_discards
      FROM hands WHERE day >= ?1 GROUP BY ${UNIQUE_HAND}, mode
    ) GROUP BY mode ORDER BY hands DESC`,
  dailyPlayers: 'SELECT day, COUNT(*) AS n FROM visits WHERE day >= ?1 GROUP BY day',
  dailyMatches: `SELECT day, COUNT(*) AS n FROM matches
    WHERE day >= ?1 AND mode != 'tutorial' GROUP BY day`,
  dailyHands: `SELECT day, COUNT(DISTINCT ${UNIQUE_HAND}) AS n FROM hands
    WHERE day >= ?1 GROUP BY day`,
  countryPlayers: `SELECT country, COUNT(DISTINCT player) AS n FROM visits
    WHERE day >= ?1 GROUP BY country`,
  countryMatches: `SELECT country, COUNT(*) AS n FROM matches
    WHERE day >= ?1 AND mode != 'tutorial' GROUP BY country`,
  countryHands: `SELECT country, COUNT(DISTINCT ${UNIQUE_HAND}) AS n FROM hands
    WHERE day >= ?1 GROUP BY country`,
  cities: `SELECT city, country, COUNT(DISTINCT player) AS n FROM visits
    WHERE day >= ?1 AND city IS NOT NULL GROUP BY city, country ORDER BY n DESC LIMIT 15`,
  platforms: `SELECT platform, COUNT(DISTINCT player) AS n FROM visits
    WHERE day >= ?1 GROUP BY platform ORDER BY n DESC`,
  soloOutcomes: `SELECT COALESCE(winner, 'draw') AS winner, SUM(self_draw = 1) AS selfDraws,
      COUNT(*) AS n FROM hands WHERE day >= ?1 AND mode = 'solo' GROUP BY winner`,
  faan: `SELECT faan, COUNT(*) AS n FROM (
      SELECT MAX(faan) AS faan FROM hands
      WHERE day >= ?1 AND outcome = 'win' AND faan IS NOT NULL
      GROUP BY ${UNIQUE_HAND}
    ) GROUP BY faan ORDER BY faan`,
  patterns: `SELECT p.value AS pattern, COUNT(*) AS n
    FROM hands, json_each(hands.patterns) AS p
    WHERE hands.id IN (
      SELECT MIN(id) FROM hands
      WHERE day >= ?1 AND patterns IS NOT NULL
      GROUP BY ${UNIQUE_HAND}
    )
    GROUP BY p.value ORDER BY n DESC LIMIT 20`,
  botMixes: `SELECT bot_kinds AS mix, COUNT(*) AS n FROM matches
    WHERE day >= ?1 AND mode = 'solo' AND bot_kinds IS NOT NULL
    GROUP BY bot_kinds ORDER BY n DESC LIMIT 8`,
  tutorials: `SELECT room AS lesson, COUNT(*) AS n, COUNT(DISTINCT player) AS players
    FROM matches WHERE day >= ?1 AND mode = 'tutorial' GROUP BY room ORDER BY n DESC`,
} as const;

const SUMMARY_TTL_MS = 60_000;
const summaryCache = new Map<number, { at: number; body: string; etag: string }>();

/** Fast deterministic FNV-1a 32-bit hex tag for `/stats/summary` ETag headers. */
function summaryEtag(days: number, body: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex = (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  return `"stats-${days}-${hex}"`;
}

function summaryIfNoneMatchMatches(header: string | null, expectedEtag: string): boolean {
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

async function summary(
  req: Request,
  env: StatsEnv,
  requestId: string,
  headOnly: boolean,
): Promise<Response> {
  const errJson = (body: string, status: number) =>
    new Response(headOnly ? null : body, {
      status,
      headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  const okJson = (body: string, etag: string) => {
    if (summaryIfNoneMatchMatches(req.headers.get('if-none-match'), etag)) {
      return new Response(null, {
        status: 304,
        headers: { ...CORS, 'Cache-Control': 'public, max-age=30', ETag: etag },
      });
    }
    return new Response(headOnly ? null : body, {
      status: 200,
      headers: {
        ...CORS,
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=30',
        ETag: etag,
      },
    });
  };
  if (!env.STATS) return errJson(JSON.stringify({ error: 'stats not configured' }), 503);

  const days = normalizeSummaryDays(new URL(req.url).searchParams.get('days'));
  const now = Date.now();
  const cached = summaryCache.get(days);
  if (cached && now - cached.at < SUMMARY_TTL_MS) return okJson(cached.body, cached.etag);

  const since = dayOf(now - (days - 1) * 86_400_000);
  const db = env.STATS;
  const keys = Object.keys(SUMMARY_QUERIES) as (keyof typeof SUMMARY_QUERIES)[];
  let results: D1Result<Record<string, unknown>>[];
  try {
    results = await db.batch(keys.map((k) => db.prepare(SUMMARY_QUERIES[k]).bind(since)));
  } catch (e) {
    logEvent('error', 'stats_summary_error', { requestId, days, error: String(e) });
    return errJson(JSON.stringify({ error: 'stats query failed' }), 500);
  }
  const rows = Object.fromEntries(keys.map((k, i) => [k, results[i]?.results ?? []])) as Record<
    keyof typeof SUMMARY_QUERIES,
    Record<string, unknown>[]
  >;

  // Shared replay totals (`0003_replays.sql`). Queried separately with graceful
  // fallback so older D1 deployments that have not yet migrated `replays` keep
  // serving `/stats/summary` without error.
  const sinceMs = Date.parse(`${since}T00:00:00Z`);
  const last7dMs = now - 7 * 86_400_000;
  let totalReplays = 0;
  let recentReplays = 0;
  let replaysLast7d = 0;
  let deltaReplays = 0;
  let totalReplayViews = 0;
  let totalReplayBytes = 0;
  let avgReplayBytes = 0;
  try {
    const replayRes = await db.batch([
      db
        .prepare(
          `SELECT COUNT(*) AS totalReplays,
                  COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS recentReplays,
                  COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS replaysLast7d,
                  COALESCE(SUM(CASE WHEN json_valid(payload) AND json_extract(payload, '$.encoding') = 'delta-v1' THEN 1 ELSE 0 END), 0) AS deltaReplays,
                  COALESCE(SUM(views), 0) AS totalReplayViews,
                  COALESCE(SUM(size_bytes), 0) AS totalReplayBytes,
                  COALESCE(CAST(ROUND(AVG(size_bytes)) AS INTEGER), 0) AS avgReplayBytes
           FROM replays`,
        )
        .bind(sinceMs, last7dMs),
    ]);
    const rRow = replayRes[0]?.results?.[0] as Record<string, unknown> | undefined;
    totalReplays = Number(rRow?.totalReplays ?? 0);
    recentReplays = Number(rRow?.recentReplays ?? 0);
    replaysLast7d = Number(rRow?.replaysLast7d ?? 0);
    deltaReplays = Number(rRow?.deltaReplays ?? 0);
    totalReplayViews = Number(rRow?.totalReplayViews ?? 0);
    totalReplayBytes = Number(rRow?.totalReplayBytes ?? 0);
    avgReplayBytes = Number(rRow?.avgReplayBytes ?? 0);
  } catch {
    // Graceful fallback when the `replays` table is not present yet.
  }

  let tsumo = 0;
  let ron = 0;
  let draw = 0;
  for (const h of rows.hands) {
    const modeHands = Math.max(0, Math.trunc(Number(h.hands ?? 0)));
    const modeWins = Math.min(modeHands, Math.max(0, Math.trunc(Number(h.wins ?? 0))));
    const modeSelfDraws = Math.min(modeWins, Math.max(0, Math.trunc(Number(h.selfDraws ?? 0))));
    tsumo += modeSelfDraws;
    ron += modeWins - modeSelfDraws;
    draw += modeHands - modeWins;
  }
  const winBreakdown = { tsumo, ron, draw, total: tsumo + ron + draw };

  const body = JSON.stringify({
    days,
    since,
    players: Number(rows.players[0]?.n ?? 0),
    newPlayers: Number(rows.newPlayers[0]?.n ?? 0),
    totalReplays,
    recentReplays,
    replaysLast7d,
    deltaReplays,
    totalReplayViews,
    totalReplayBytes,
    avgReplayBytes,
    winBreakdown,
    modes: rows.modes,
    hands: rows.hands,
    daily: mergeByKey('day', {
      players: rows.dailyPlayers,
      matches: rows.dailyMatches,
      hands: rows.dailyHands,
    }),
    countries: mergeByKey('country', {
      players: rows.countryPlayers,
      matches: rows.countryMatches,
      hands: rows.countryHands,
    }),
    cities: rows.cities,
    platforms: rows.platforms,
    soloOutcomes: rows.soloOutcomes,
    faan: rows.faan,
    patterns: rows.patterns,
    botMixes: rows.botMixes,
    tutorials: rows.tutorials,
  });
  const etag = summaryEtag(days, body);
  summaryCache.set(days, { at: now, body, etag });
  return okJson(body, etag);
}

/** Joins several `{ <key>, n }` row sets into one row per key. */
function mergeByKey(
  key: string,
  sets: Record<string, Record<string, unknown>[]>,
): Record<string, unknown>[] {
  const merged = new Map<string, Record<string, unknown>>();
  for (const [name, rows] of Object.entries(sets)) {
    for (const row of rows) {
      const k = String(row[key] ?? 'unknown');
      const entry = merged.get(k) ?? { [key]: k };
      entry[name] = Number(row.n ?? 0);
      merged.set(k, entry);
    }
  }
  return [...merged.values()];
}
