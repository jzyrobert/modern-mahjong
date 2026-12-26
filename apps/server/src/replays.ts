import { validateCompactFrameStream } from '@mahjong/game-logic';
import {
  CLOUD_REPLAY_SORTS,
  type CloudReplayCreateResponse,
  type CloudReplayDeleteResponse,
  type CloudReplayListItem,
  type CloudReplayListResponse,
  type CloudReplayMetaResponse,
  type CloudReplayResponse,
  type CloudReplaySort,
  type CloudReplaySummary,
  REPLAY_ID_RE,
  REPLAY_MAX_BYTES,
  REPLAY_MAX_FRAMES,
  REPLAY_MODES,
  type ReplayMode,
  cloudReplayUploadSchema,
  hasControlCharacters,
  hasDangerousObjectKeys,
  publicReplayHeader,
  sanitizeWireText,
} from '@mahjong/protocol';
import {
  SECURITY_HEADERS,
  corsPreflightResponse,
  hardenResponse,
  methodNotAllowedResponse,
  normalizePathname,
  readTextWithByteLimit,
  safeDecodePathSegment,
} from './http.js';
import { logEvent, requestIdOf } from './log.js';
import { SlidingWindowLimiter, clientIpOf } from './rate-limit.js';

/**
 * Cloud replay share links backed by D1 (`migrations/0003_replays.sql`):
 *
 * - `POST /replays`     — validates a replay envelope up to 512 KiB, assigns
 *                         a URL-safe 10-char ID, persists to D1, prunes stale/
 *                         overflow rows, and returns `201 { id, createdAt }`.
 * - `GET  /replays/:id` — validates ID, returns `200 { id, createdAt, title,
 *                         views, payload }` (publicly cacheable for 5 min),
 *                         and increments `views` best-effort via `waitUntil`.
 */
export interface ReplaysEnv {
  STATS?: D1Database;
  STATS_DB?: D1Database;
}

export const REPLAY_MAX_ROWS = 2_000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const REPLAY_MAX_AGE_MS = 90 * DAY_MS;
/**
 * New replays a full library accepts per day. Each one pushes out the oldest, so
 * this is also the most that a flood of uploads can cost everybody else.
 */
export const REPLAY_MAX_EVICTIONS_PER_DAY = 100;

const REPLAY_LIMIT_ERROR = `replay exceeds ${Math.round(REPLAY_MAX_BYTES / 1024)} KiB limit`;

const REPLAY_ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const REPLAY_ID_LEN = 10;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, If-None-Match, X-Delete-Token',
  'Access-Control-Expose-Headers': 'ETag, X-Request-Id, Content-Disposition, X-Replay-Encoding',
  'Access-Control-Max-Age': '86400',
} as const;

const JSON_NO_STORE_HEADERS = {
  ...CORS_HEADERS,
  ...SECURITY_HEADERS,
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
} as const;

const JSON_CACHEABLE_HEADERS = {
  ...CORS_HEADERS,
  ...SECURITY_HEADERS,
  'Content-Type': 'application/json',
  'Cache-Control': 'public, max-age=300',
} as const;

const JSON_LIST_CACHE_HEADERS = {
  ...CORS_HEADERS,
  ...SECURITY_HEADERS,
  'Content-Type': 'application/json',
  'Cache-Control': 'public, max-age=30',
} as const;

const REPLAY_LIST_DEFAULT_LIMIT = 20;
export const REPLAY_LIST_MAX_LIMIT = 50;
export const REPLAY_LIST_MAX_OFFSET = 10_000;
export const REPLAY_LIST_MAX_QUERY_LEN = 120;
export const REPLAY_LIST_MAX_MIN_FAAN = 100;
const REPLAY_MAX_HANDS_COUNT = 10_000;
const NON_NEG_INT_RE = /^\d+$/;

/** Allowed `?sort=` values for `GET /replays`. */
export const REPLAY_SORT_OPTIONS = CLOUD_REPLAY_SORTS;
export type ReplaySortOption = CloudReplaySort;

/** Compute the immutable entity tag for a stored replay ID. */
export function replayEtag(id: string): string {
  return `"replay-${id}-v1"`;
}

/** Compute the immutable entity tag for a raw downloadable replay JSON file. */
export function replayRawEtag(id: string): string {
  return `"replay-${id}-raw-v1"`;
}

/** Compute the cache validation entity tag for a replay's lightweight metadata. */
export function replayMetaEtag(id: string, views: number): string {
  return `"replay-${id}-meta-${views}-v1"`;
}

/** Compute a fast deterministic entity tag for a `GET /replays` list response. */
export function replayListEtag(bodyJson: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bodyJson.length; i++) {
    const c = bodyJson.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex = (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  return `"replays-list-${hex}"`;
}

/** True iff an HTTP `If-None-Match` header contains the wildcard `*`. */
function hasWildcardIfNoneMatch(header: string | null): boolean {
  if (!header) return false;
  for (const part of header.split(',')) {
    if (part.trim() === '*') return true;
  }
  return false;
}
/**
 * Return true iff an HTTP `If-None-Match` header contains a strong or weak
 * entity tag matching `expectedEtag`. Deliberately ignores `*` so unknown IDs
 * still check D1 and return 404 rather than a false 304.
 */
function ifNoneMatchMatches(header: string | null, expectedEtag: string): boolean {
  if (!header) return false;
  for (const part of header.split(',')) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === '*') continue;
    const normalized = trimmed.startsWith('W/') ? trimmed.slice(2).trim() : trimmed;
    if (normalized === expectedEtag) return true;
  }
  return false;
}

const textEncoder = new TextEncoder();

interface RateBucket {
  tokens: number;
  lastRefillMs: number;
}

const UPLOAD_BURST = 10;
const UPLOAD_RATE_PER_MS = 1 / 10_000; // 1 upload per 10s sustained
const MAX_RATE_BUCKETS = 1024;
const uploadBuckets = new Map<string, RateBucket>();
/** Below `REPLAY_MAX_EVICTIONS_PER_DAY`, so no single client can use that up. */
const dailyUploadLimiter = new SlidingWindowLimiter(50, DAY_MS, MAX_RATE_BUCKETS);
const deleteLimiter = new SlidingWindowLimiter(20, 60_000);
const listLimiter = new SlidingWindowLimiter(60, 60_000);
export const REPLAY_READ_LIMIT_PER_MIN = 120;
const readLimiter = new SlidingWindowLimiter(REPLAY_READ_LIMIT_PER_MIN, 60_000);
const DELETE_TOKEN_BYTES = 24;
const MAX_DELETE_TOKEN_LEN = 128;

function refillUploadBucket(clientKey: string, now: number): RateBucket | undefined {
  const bucket = uploadBuckets.get(clientKey);
  if (!bucket) return undefined;
  const elapsed = Math.max(0, now - bucket.lastRefillMs);
  bucket.tokens = Math.min(UPLOAD_BURST, bucket.tokens + elapsed * UPLOAD_RATE_PER_MS);
  if (now > bucket.lastRefillMs) bucket.lastRefillMs = now;
  // Refresh Map recency so actively rate-limited clients are not evicted ahead of idle ones.
  uploadBuckets.delete(clientKey);
  uploadBuckets.set(clientKey, bucket);
  return bucket;
}

function sweepRefilledUploadBuckets(now: number): void {
  for (const [key, bucket] of uploadBuckets) {
    const elapsed = Math.max(0, now - bucket.lastRefillMs);
    if (bucket.tokens + elapsed * UPLOAD_RATE_PER_MS >= UPLOAD_BURST) {
      uploadBuckets.delete(key);
    }
  }
}

function checkUploadQuota(
  clientKey: string,
  now: number,
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const existing = refillUploadBucket(clientKey, now);
  if (existing && existing.tokens < 1) {
    const retryAfterSec = Math.max(1, Math.ceil((1 - existing.tokens) / UPLOAD_RATE_PER_MS / 1000));
    return { allowed: false, retryAfterSec };
  }
  // Check daily limit before deducting a burst token so daily-limit rejections
  // never burn burst capacity (and burst rejections never burn daily quota).
  const daily = dailyUploadLimiter.check(clientKey, now);
  if (!daily.allowed) {
    return daily;
  }
  if (existing) {
    existing.tokens -= 1;
    return { allowed: true };
  }
  if (uploadBuckets.size >= MAX_RATE_BUCKETS) {
    sweepRefilledUploadBuckets(now);
  }
  while (uploadBuckets.size >= MAX_RATE_BUCKETS) {
    const oldest = uploadBuckets.keys().next().value;
    if (oldest === undefined) break;
    uploadBuckets.delete(oldest);
  }
  uploadBuckets.set(clientKey, { tokens: UPLOAD_BURST - 1, lastRefillMs: now });
  return { allowed: true };
}

/** Cooldown window (60s) for deduplicating repeated replay view counts per (IP, replayId). */
export const REPLAY_VIEW_DEDUP_MS = 60_000;
/** Strict upper bound on tracked view-dedup keys in Worker isolate memory. */
export const REPLAY_VIEW_DEDUP_MAX_KEYS = 2_000;

const recentReplayViews = new Map<string, number>();

/**
 * Returns true iff this `(clientIp, replayId)` should increment `views`,
 * enforcing a 60s per-viewer cooldown with bounded FIFO eviction at 2,000 keys.
 */
function shouldCountReplayView(clientIp: string, replayId: string, now: number): boolean {
  const key = `${clientIp}:${replayId}`;
  const prev = recentReplayViews.get(key);
  if (prev !== undefined && now - prev < REPLAY_VIEW_DEDUP_MS) {
    return false;
  }
  if (prev !== undefined) {
    // Refresh insertion order so eviction always drops the oldest entry.
    recentReplayViews.delete(key);
  } else if (recentReplayViews.size >= REPLAY_VIEW_DEDUP_MAX_KEYS) {
    const oldest = recentReplayViews.keys().next().value;
    if (oldest !== undefined) recentReplayViews.delete(oldest);
  }
  recentReplayViews.set(key, now);
  return true;
}

/** Cooldown window (15s) for idempotent double-click replay upload deduplication per `(IP, SHA-256)`. */
export const REPLAY_UPLOAD_DEDUP_MS = 15_000;
/** Strict upper bound on tracked upload-dedup keys in Worker isolate memory. */
export const REPLAY_UPLOAD_DEDUP_MAX_KEYS = 500;

interface CachedUpload {
  id: string;
  createdAt: number;
  expiresAt: number;
}

const recentReplayUploads = new Map<string, CachedUpload>();

async function sha256Hex(input: string): Promise<string> {
  const bytes = textEncoder.encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i++) {
    hex += view[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

function getDedupedUpload(key: string, now: number): CachedUpload | null {
  const existing = recentReplayUploads.get(key);
  if (!existing) return null;
  if (now >= existing.expiresAt) {
    recentReplayUploads.delete(key);
    return null;
  }
  return existing;
}

function recordUploadDedup(key: string, id: string, now: number): void {
  if (recentReplayUploads.has(key)) {
    recentReplayUploads.delete(key);
  } else if (recentReplayUploads.size >= REPLAY_UPLOAD_DEDUP_MAX_KEYS) {
    const oldest = recentReplayUploads.keys().next().value;
    if (oldest !== undefined) recentReplayUploads.delete(oldest);
  }
  recentReplayUploads.set(key, {
    id,
    createdAt: now,
    expiresAt: now + REPLAY_UPLOAD_DEDUP_MS,
  });
}

/** Reset per-isolate upload-deduplication cache (exported for unit tests). */
export function resetReplayUploadDedupCache(): void {
  recentReplayUploads.clear();
}

/** Current size of the upload-deduplication cache (exported for unit tests). */
export function replayUploadDedupSize(): number {
  return recentReplayUploads.size;
}

/** Reset per-isolate view-deduplication state (exported for unit tests). */
export function resetReplayViewDedup(): void {
  recentReplayViews.clear();
}

/** Current size of the view-deduplication cache (exported for unit tests). */
export function replayViewDedupSize(): number {
  return recentReplayViews.size;
}

/** Reset per-isolate `/replays/:id` read rate limiter (exported for unit tests). */
export function resetReplayReadRateLimits(): void {
  readLimiter.reset();
}

/** Reset per-isolate rate limiter, upload-dedup, and view-dedup state (exported for unit tests). */
export function resetReplayRateLimits(): void {
  uploadBuckets.clear();
  dailyUploadLimiter.reset();
  deleteLimiter.reset();
  listLimiter.reset();
  readLimiter.reset();
  recentReplayViews.clear();
  recentReplayUploads.clear();
}

function checkReplayReadLimit(req: Request, requestId: string, headOnly: boolean): Response | null {
  const quota = readLimiter.check(clientIpOf(req), Date.now());
  if (quota.allowed) return null;
  logEvent('warn', 'replay_read_rate_limited', {
    requestId,
    retryAfterSec: quota.retryAfterSec,
  });
  return new Response(
    headOnly ? null : JSON.stringify({ error: 'too many replay read requests' }),
    {
      status: 429,
      headers: { ...JSON_NO_STORE_HEADERS, 'Retry-After': String(quota.retryAfterSec) },
    },
  );
}

/** Generate a cryptographically random URL-safe 24-byte deletion token (32 base64url chars). */
export function generateDeleteToken(): string {
  const bytes = new Uint8Array(DELETE_TOKEN_BYTES);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Constant-time string comparison over UTF-8 bytes to prevent token-hash timing leaks. */
function constantTimeEqual(a: string, b: string): boolean {
  const bytesA = textEncoder.encode(a);
  const bytesB = textEncoder.encode(b);
  const len = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < len; i++) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

/** Evict any cached upload-dedup or view-dedup entries referencing a deleted replay ID. */
function clearDedupForReplayId(id: string): void {
  for (const [key, entry] of recentReplayUploads) {
    if (entry.id === id) recentReplayUploads.delete(key);
  }
  const viewSuffix = `:${id}`;
  for (const key of recentReplayViews.keys()) {
    if (key.endsWith(viewSuffix)) recentReplayViews.delete(key);
  }
}

/** Generate a URL-safe random 10-char ID using Web Crypto. */
export function generateReplayId(): string {
  const bytes = new Uint8Array(REPLAY_ID_LEN);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < REPLAY_ID_LEN; i++) {
    out += REPLAY_ID_ALPHABET[bytes[i]! & 63]!;
  }
  return out;
}

function isMissingTable(e: unknown): boolean {
  return /no such table/i.test(String(e));
}

function isMissingColumnOrIndex(e: unknown): boolean {
  return /no such column|has no column named|no such index/i.test(String(e));
}

/**
 * D1 migrations are applied by hand, after the Worker that wants them is live.
 * Runs the query written for the newest schema, then those for older ones for as
 * long as the database lacks a column or index they need.
 */
async function withNewestSchema<S, T>(
  schemas: readonly S[],
  query: (schema: S) => Promise<T>,
): Promise<T> {
  let missing: unknown;
  for (const schema of schemas) {
    try {
      return await query(schema);
    } catch (e) {
      if (!isMissingColumnOrIndex(e)) throw e;
      missing = e;
    }
  }
  throw missing;
}

/** One replay by id. A database without the `replays` table holds none. */
async function findReplay<T>(db: D1Database, sql: string, id: string): Promise<T | undefined> {
  try {
    const res = await db.batch([db.prepare(sql).bind(id)]);
    return res[0]?.results?.[0] as T | undefined;
  } catch (e) {
    if (isMissingTable(e)) return undefined;
    throw e;
  }
}

export interface HandleReplaysOptions {
  /** Override max retained rows (defaults to `REPLAY_MAX_ROWS`; injectable for tests). */
  maxRows?: number;
  /** Override max retention age in ms (defaults to `REPLAY_MAX_AGE_MS`). */
  maxAgeMs?: number;
  /** Override `REPLAY_MAX_EVICTIONS_PER_DAY`. */
  maxEvictionsPerDay?: number;
  /** Optional correlation ID forwarded from the Worker router. */
  requestId?: string;
}

/** Returns a response for `/replays` or `/replays/:id`, or `null` for other paths. */
export async function handleReplays(
  req: Request,
  env: ReplaysEnv,
  ctx: ExecutionContext,
  opts: HandleReplaysOptions = {},
): Promise<Response | null> {
  const pathname = normalizePathname(new URL(req.url).pathname);
  if (pathname !== '/replays' && !pathname.startsWith('/replays/')) return null;

  const requestId = opts.requestId ?? requestIdOf(req);

  if (req.method === 'OPTIONS') {
    const segments = pathname === '/replays' ? [] : pathname.slice('/replays/'.length).split('/');
    const preflightMethods =
      pathname === '/replays'
        ? 'GET, POST, OPTIONS'
        : segments.length === 1
          ? 'GET, HEAD, DELETE, OPTIONS'
          : segments.length === 2 && (segments[1] === 'raw' || segments[1] === 'meta')
            ? 'GET, HEAD, OPTIONS'
            : 'GET, HEAD, POST, DELETE, OPTIONS';
    return hardenResponse(
      corsPreflightResponse(preflightMethods, 'Content-Type, If-None-Match, X-Delete-Token'),
      requestId,
    );
  }

  let res: Response;
  if (pathname === '/replays') {
    if (req.method === 'POST') res = await uploadReplay(req, env, opts, requestId);
    else if (req.method === 'GET') res = await listReplays(req, env, requestId);
    else res = methodNotAllowedResponse('GET, POST, OPTIONS');
  } else {
    const rest = pathname.slice('/replays/'.length);
    const segments = rest.split('/');
    if (segments.length === 1) {
      const id = safeDecodePathSegment(segments[0]!);
      if (id === null) {
        res = new Response(
          req.method === 'HEAD' ? null : JSON.stringify({ error: 'invalid replay id' }),
          {
            status: 400,
            headers: JSON_NO_STORE_HEADERS,
          },
        );
      } else if (req.method === 'GET') {
        res = await fetchReplay(req, id, env, ctx, requestId, false);
      } else if (req.method === 'HEAD') {
        res = await fetchReplay(req, id, env, ctx, requestId, true);
      } else if (req.method === 'DELETE') {
        res = await deleteReplay(req, id, env, requestId);
      } else {
        res = methodNotAllowedResponse('GET, HEAD, DELETE, OPTIONS');
      }
    } else if (segments.length === 2 && segments[1] === 'raw') {
      const id = safeDecodePathSegment(segments[0]!);
      if (id === null) {
        res = new Response(
          req.method === 'HEAD' ? null : JSON.stringify({ error: 'invalid replay id' }),
          {
            status: 400,
            headers: JSON_NO_STORE_HEADERS,
          },
        );
      } else if (req.method === 'GET') {
        res = await fetchReplayRaw(req, id, env, requestId, false);
      } else if (req.method === 'HEAD') {
        res = await fetchReplayRaw(req, id, env, requestId, true);
      } else {
        res = methodNotAllowedResponse('GET, HEAD, OPTIONS');
      }
    } else if (segments.length === 2 && segments[1] === 'meta') {
      const id = safeDecodePathSegment(segments[0]!);
      if (id === null) {
        res = new Response(
          req.method === 'HEAD' ? null : JSON.stringify({ error: 'invalid replay id' }),
          {
            status: 400,
            headers: JSON_NO_STORE_HEADERS,
          },
        );
      } else if (req.method === 'GET') {
        res = await fetchReplayMeta(req, id, env, requestId, false);
      } else if (req.method === 'HEAD') {
        res = await fetchReplayMeta(req, id, env, requestId, true);
      } else {
        res = methodNotAllowedResponse('GET, HEAD, OPTIONS');
      }
    } else {
      res = new Response(JSON.stringify({ error: 'not found' }), {
        status: 404,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
  }
  return hardenResponse(res, requestId);
}

type CompactStreamExtraction =
  | { kind: 'zipped' }
  | { kind: 'validate'; stream: unknown }
  | { kind: 'invalid'; error: string };

function extractCompactStreamForValidation(compactFrames: unknown): CompactStreamExtraction {
  if (typeof compactFrames !== 'object' || compactFrames === null || Array.isArray(compactFrames)) {
    return {
      kind: 'invalid',
      error: 'compactFrames must be an object when encoding is delta-v1',
    };
  }
  const obj = compactFrames as Record<string, unknown>;
  const keys = Object.keys(obj);
  // Gzipped frames (`{ v: 2, gz }`) are stored unread, so they can't inflate here. The
  // app that opens the replay unzips and validates them, within limits of its own.
  if (
    obj.v === 2 &&
    typeof obj.gz === 'string' &&
    obj.gz.trim().length > 0 &&
    keys.every((k) => k === 'v' || k === 'gz')
  ) {
    return { kind: 'zipped' };
  }
  // Client envelope shape (`{ stream: CompactFrameStream, meta?: [...] }`).
  if ('stream' in obj && keys.every((k) => k === 'stream' || k === 'meta')) {
    return { kind: 'validate', stream: obj.stream };
  }
  // Bare `CompactFrameStream` shape (`{ v: 1, base, deltas }`).
  if (
    obj.v === 1 &&
    'base' in obj &&
    'deltas' in obj &&
    keys.every((k) => k === 'v' || k === 'base' || k === 'deltas')
  ) {
    return { kind: 'validate', stream: obj };
  }
  return {
    kind: 'invalid',
    error: 'unrecognized compactFrames shape for delta-v1 encoding',
  };
}

async function uploadReplay(
  req: Request,
  env: ReplaysEnv,
  opts: HandleReplaysOptions,
  requestId: string,
): Promise<Response> {
  const db = env.STATS ?? env.STATS_DB;
  if (!db) {
    return new Response(JSON.stringify({ error: 'replays not configured' }), {
      status: 503,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  const now = Date.now();
  const clientIp = clientIpOf(req);
  const quota = checkUploadQuota(clientIp, now);
  if (!quota.allowed) {
    logEvent('warn', 'replay_rate_limited', {
      requestId,
      clientKey: clientIp === 'anonymous' ? 'anon' : 'ip',
      retryAfterSec: quota.retryAfterSec,
    });
    return new Response(JSON.stringify({ error: 'too many replay uploads' }), {
      status: 429,
      headers: { ...JSON_NO_STORE_HEADERS, 'Retry-After': String(quota.retryAfterSec) },
    });
  }

  const body = await readTextWithByteLimit(req, REPLAY_MAX_BYTES);
  if (!body.ok) {
    return new Response(JSON.stringify({ error: REPLAY_LIMIT_ERROR }), {
      status: 413,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  let raw: unknown;
  try {
    raw = JSON.parse(body.text);
  } catch {
    return new Response(JSON.stringify({ error: 'invalid JSON' }), {
      status: 400,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  if (hasDangerousObjectKeys(raw)) {
    return new Response(JSON.stringify({ error: 'payload contains forbidden keys' }), {
      status: 400,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  // Treat empty/whitespace-only `title` (without control characters) as omitted
  // so callers fall back cleanly to the generated match title.
  let normalizedRaw: unknown = raw;
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if (
      typeof obj.title === 'string' &&
      !hasControlCharacters(obj.title) &&
      obj.title.trim() === ''
    ) {
      const { title: _omitted, ...rest } = obj;
      normalizedRaw = rest;
    }
  }

  const parsed = cloudReplayUploadSchema.safeParse(normalizedRaw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const detail = issue
      ? `${issue.path.length > 0 ? `${issue.path.join('.')}: ` : ''}${issue.message}`.slice(0, 160)
      : 'invalid replay envelope';
    return new Response(JSON.stringify({ error: detail }), {
      status: 400,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  const { version, encoding, summary, compactFrames, title: explicitTitle } = parsed.data;
  const record = { ...parsed.data.record, header: publicReplayHeader(parsed.data.record.header) };
  if (encoding === 'delta-v1') {
    if (
      typeof compactFrames === 'object' &&
      compactFrames !== null &&
      !Array.isArray(compactFrames) &&
      'meta' in compactFrames &&
      Array.isArray((compactFrames as Record<string, unknown>).meta) &&
      ((compactFrames as Record<string, unknown>).meta as unknown[]).length > REPLAY_MAX_FRAMES
    ) {
      return new Response(
        JSON.stringify({ error: `compactFrames.meta: exceeds ${REPLAY_MAX_FRAMES} frame limit` }),
        { status: 400, headers: JSON_NO_STORE_HEADERS },
      );
    }
    const candidate = extractCompactStreamForValidation(compactFrames);
    if (candidate.kind === 'invalid') {
      return new Response(JSON.stringify({ error: `compactFrames: ${candidate.error}` }), {
        status: 400,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    if (candidate.kind === 'validate') {
      const checked = validateCompactFrameStream(candidate.stream, {
        maxFrames: REPLAY_MAX_FRAMES,
      });
      if (!checked.ok) {
        const detail =
          `compactFrames: ${sanitizeWireText(checked.error) || 'invalid compact frame stream'}`.slice(
            0,
            160,
          );
        return new Response(JSON.stringify({ error: detail }), {
          status: 400,
          headers: JSON_NO_STORE_HEADERS,
        });
      }
    }
  }
  const fallbackTitle = `${record.header.matchCode} · ${record.header.handsPlayed} hand${record.header.handsPlayed === 1 ? '' : 's'}`;
  const cleanExplicit = explicitTitle ? sanitizeWireText(explicitTitle).slice(0, 120) : '';
  const title = cleanExplicit || sanitizeWireText(fallbackTitle).slice(0, 120) || null;
  const payloadObj: CloudReplayResponse['payload'] = {
    version,
    ...(encoding !== undefined ? { encoding } : {}),
    ...(summary !== undefined ? { summary } : {}),
    record,
    ...(compactFrames !== undefined ? { compactFrames } : {}),
  };
  const serializedPayload = JSON.stringify(payloadObj);
  const sizeBytes = textEncoder.encode(serializedPayload).byteLength;
  if (sizeBytes > REPLAY_MAX_BYTES) {
    return new Response(JSON.stringify({ error: REPLAY_LIMIT_ERROR }), {
      status: 413,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  const contentHash = await sha256Hex(`${title ?? ''}\0${serializedPayload}`);
  const dedupKey = `${clientIp}:${contentHash}`;
  const deduped = getDedupedUpload(dedupKey, now);
  if (deduped) return repeatedUploadResponse(deduped.id, deduped.createdAt, requestId);

  const id = generateReplayId();
  const deleteToken = generateDeleteToken();
  const deleteTokenHash = await sha256Hex(deleteToken);
  const maxRows = opts.maxRows ?? REPLAY_MAX_ROWS;
  const repeatedSince = now - REPLAY_UPLOAD_DEDUP_MS;

  let stored: { id: string; created_at: number } | undefined;
  let storedDeleteToken = false;
  try {
    stored = await withNewestSchema([6, 4, 3] as const, async (migration) => {
      const res = await db.batch([
        db
          .prepare('DELETE FROM replays WHERE created_at < ?')
          .bind(now - (opts.maxAgeMs ?? REPLAY_MAX_AGE_MS)),
        db
          .prepare(insertReplaySql(migration))
          .bind(
            id,
            now,
            sizeBytes,
            title,
            serializedPayload,
            deleteTokenHash,
            contentHash,
            repeatedSince,
            maxRows,
            now - DAY_MS,
            opts.maxEvictionsPerDay ?? REPLAY_MAX_EVICTIONS_PER_DAY,
          ),
        db
          .prepare(
            `DELETE FROM replays
             WHERE id IN (
               SELECT id FROM replays ORDER BY created_at DESC LIMIT -1 OFFSET ?
             )`,
          )
          .bind(maxRows),
        migration >= 6
          ? db
              .prepare(
                'SELECT id, created_at FROM replays WHERE content_hash = ? AND created_at > ?',
              )
              .bind(contentHash, repeatedSince)
          : db.prepare('SELECT id, created_at FROM replays WHERE id = ?').bind(id),
      ]);
      storedDeleteToken = migration >= 4;
      return res[3]?.results?.[0] as typeof stored;
    });
  } catch (e) {
    if (isMissingTable(e)) {
      logEvent('warn', 'replays_not_migrated', { requestId });
      return new Response(JSON.stringify({ error: 'replays not configured' }), {
        status: 503,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    logEvent('error', 'replay_write_error', { requestId, id, error: String(e) });
    return new Response(JSON.stringify({ error: 'failed to store replay' }), {
      status: 500,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  if (!stored) {
    logEvent('warn', 'replay_library_full', { requestId, maxRows });
    return new Response(JSON.stringify({ error: 'replay library is full, try again later' }), {
      status: 429,
      headers: JSON_NO_STORE_HEADERS,
    });
  }
  recordUploadDedup(dedupKey, stored.id, stored.created_at);
  if (stored.id !== id) return repeatedUploadResponse(stored.id, stored.created_at, requestId);

  logEvent('info', 'replay_created', {
    requestId,
    id,
    sizeBytes,
    frames: record.frames.length,
    encoding: encoding ?? 'full',
  });
  const resBody: CloudReplayCreateResponse = {
    id,
    createdAt: now,
    ...(storedDeleteToken ? { deleteToken } : {}),
  };
  return new Response(JSON.stringify(resBody), {
    status: 201,
    headers: JSON_NO_STORE_HEADERS,
  });
}

/** Never carries the delete token: only the request that stored the replay gets it. */
function repeatedUploadResponse(id: string, createdAt: number, requestId: string): Response {
  logEvent('info', 'replay_upload_deduped', { requestId, id });
  const resBody: CloudReplayCreateResponse = { id, createdAt };
  return new Response(JSON.stringify(resBody), { status: 200, headers: JSON_NO_STORE_HEADERS });
}

async function deleteReplay(
  req: Request,
  id: string,
  env: ReplaysEnv,
  requestId: string,
): Promise<Response> {
  const db = env.STATS ?? env.STATS_DB;
  if (!db) {
    return new Response(JSON.stringify({ error: 'replays not configured' }), {
      status: 503,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  if (!REPLAY_ID_RE.test(id)) {
    return new Response(JSON.stringify({ error: 'invalid replay id' }), {
      status: 400,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  const now = Date.now();
  const clientIp = clientIpOf(req);
  const limit = deleteLimiter.check(clientIp, now);
  if (!limit.allowed) {
    logEvent('warn', 'replay_delete_rate_limited', {
      requestId,
      clientKey: clientIp === 'anonymous' ? 'anon' : 'ip',
      retryAfterSec: limit.retryAfterSec,
    });
    return new Response(JSON.stringify({ error: 'too many replay delete requests' }), {
      status: 429,
      headers: { ...JSON_NO_STORE_HEADERS, 'Retry-After': String(limit.retryAfterSec) },
    });
  }

  const rawToken = req.headers.get('x-delete-token')?.trim() ?? '';
  if (rawToken.length === 0 || rawToken.length > MAX_DELETE_TOKEN_LEN) {
    return new Response(JSON.stringify({ error: 'missing delete token' }), {
      status: 401,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  let row: { id: string; delete_token_hash: string | null } | undefined;
  try {
    const res = await db.batch([
      db.prepare('SELECT id, delete_token_hash FROM replays WHERE id = ?').bind(id),
    ]);
    row = res[0]?.results?.[0] as { id: string; delete_token_hash: string | null } | undefined;
  } catch (e) {
    const errText = String(e);
    if (isMissingColumnOrIndex(e) || isMissingTable(e)) {
      return new Response(JSON.stringify({ error: 'replay deletion not enabled' }), {
        status: 503,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    logEvent('error', 'replay_delete_error', { requestId, id, error: errText });
    return new Response(JSON.stringify({ error: 'failed to delete replay' }), {
      status: 500,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  if (!row) {
    return new Response(JSON.stringify({ error: 'replay not found' }), {
      status: 404,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  if (typeof row.delete_token_hash !== 'string' || row.delete_token_hash.length === 0) {
    return new Response(JSON.stringify({ error: 'replay cannot be deleted' }), {
      status: 403,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  const providedHash = await sha256Hex(rawToken);
  if (!constantTimeEqual(row.delete_token_hash, providedHash)) {
    return new Response(JSON.stringify({ error: 'invalid delete token' }), {
      status: 403,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  try {
    await db.batch([
      db
        .prepare('DELETE FROM replays WHERE id = ? AND delete_token_hash = ?')
        .bind(id, row.delete_token_hash),
    ]);
  } catch (e) {
    logEvent('error', 'replay_delete_error', { requestId, id, error: String(e) });
    return new Response(JSON.stringify({ error: 'failed to delete replay' }), {
      status: 500,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  clearDedupForReplayId(id);
  logEvent('info', 'replay_deleted', { requestId, id });
  const resBody: CloudReplayDeleteResponse = { ok: true, id, deleted: true };
  return new Response(JSON.stringify(resBody), {
    status: 200,
    headers: JSON_NO_STORE_HEADERS,
  });
}

interface ReplayRow {
  id: string;
  created_at: number;
  title: string | null;
  views: number;
  payload: string;
}

interface ReplayListRow {
  id: string;
  created_at: number;
  title: string | null;
  views: number;
  size_bytes: number;
  hands_count: number | null;
  max_faan: number | null;
  mode: string | null;
}

const VALID_REPLAY_MODES = new Set<string>(REPLAY_MODES);

function asNullableNonNegInt(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : null;
}

function clampNullableNonNegInt(val: unknown, max: number): number | null {
  const n = asNullableNonNegInt(val);
  return n === null ? null : Math.min(n, max);
}

function asNullableReplayMode(val: unknown): ReplayMode | null {
  return typeof val === 'string' && VALID_REPLAY_MODES.has(val) ? (val as ReplayMode) : null;
}

const REPLAY_HANDS_COUNT_SQL = `MIN(${REPLAY_MAX_HANDS_COUNT}, MAX(0, COALESCE(
  CASE WHEN json_valid(payload) AND json_type(payload, '$.summary.handsCount') IN ('integer', 'real')
    THEN CAST(json_extract(payload, '$.summary.handsCount') AS INTEGER)
    ELSE NULL
  END,
  CASE WHEN json_valid(payload) AND json_type(payload, '$.record.header.handsPlayed') IN ('integer', 'real')
    THEN CAST(json_extract(payload, '$.record.header.handsPlayed') AS INTEGER)
    ELSE NULL
  END
)))`;

const REPLAY_MAX_FAAN_SQL = `MIN(${REPLAY_LIST_MAX_MIN_FAAN}, MAX(0, COALESCE(
  CASE WHEN json_valid(payload) AND json_type(payload, '$.summary.maxFaan') IN ('integer', 'real')
    THEN CAST(json_extract(payload, '$.summary.maxFaan') AS INTEGER)
    ELSE NULL
  END,
  CASE WHEN json_valid(payload) AND json_type(payload, '$.record.frames') = 'array'
    THEN (
      SELECT MAX(faan_val) FROM (
        SELECT CAST(json_extract(f.value, '$.state.lastResult.faan') AS INTEGER) AS faan_val
        FROM json_each(replays.payload, '$.record.frames') AS f
        WHERE json_extract(f.value, '$.state.lastResult.kind') = 'win'
        UNION ALL
        SELECT CAST(json_extract(e.value, '$.faan') AS INTEGER) AS faan_val
        FROM json_each(replays.payload, '$.record.frames') AS f,
             json_each(f.value, '$.events') AS e
        WHERE json_type(f.value, '$.events') = 'array'
          AND json_extract(e.value, '$.t') = 'won'
      )
    )
    ELSE NULL
  END
)))`;

const REPLAY_MODE_SQL = `COALESCE(
  CASE WHEN json_valid(payload) AND json_type(payload, '$.summary.mode') = 'text'
    THEN json_extract(payload, '$.summary.mode')
    ELSE NULL
  END,
  CASE WHEN json_valid(payload) AND json_type(payload, '$.record.header.joinKind') = 'text'
    THEN json_extract(payload, '$.record.header.joinKind')
    ELSE NULL
  END
)`;

const REPLAY_LIST_SELECT = `SELECT id, created_at, title, views, size_bytes,
  ${REPLAY_HANDS_COUNT_SQL} AS hands_count,
  ${REPLAY_MAX_FAAN_SQL} AS max_faan,
  ${REPLAY_MODE_SQL} AS mode
FROM replays`;

/**
 * Where the list reads from, newest schema first: the columns of
 * `0006_replay_list_columns.sql`, or every payload. The index is named because the
 * planner prefers the one on `views` for that sort, and then filters by paging
 * through payloads.
 */
const REPLAY_LIST_SOURCES = [
  'replays INDEXED BY idx_replays_list',
  `(${REPLAY_LIST_SELECT})`,
] as const;

/**
 * Stores an upload unless the same one arrived moments ago, or the library is full
 * and has taken its share of new replays for the day. The checks are part of the
 * insert, so uploads racing in different isolates cannot both pass them.
 *
 * The bound row is aliased `replays` so that the expressions which read metadata
 * from a stored payload work on it too. `migration` is the newest one applied that
 * changed what an upload stores.
 */
function insertReplaySql(migration: 3 | 4 | 6): string {
  const token = migration >= 4 ? ', delete_token_hash' : '';
  const [listColumns, listValues, notRepeated] =
    migration >= 6
      ? [
          ', content_hash, hands_count, max_faan, mode',
          `, content_hash, ${REPLAY_HANDS_COUNT_SQL}, ${REPLAY_MAX_FAAN_SQL}, ${REPLAY_MODE_SQL}`,
          `AND NOT EXISTS (SELECT 1 FROM replays AS stored
            WHERE stored.content_hash = replays.content_hash AND stored.created_at > repeated_since)`,
        ]
      : ['', '', ''];
  return `INSERT INTO replays (id, created_at, size_bytes, title, payload, views${token}${listColumns})
    SELECT id, created_at, size_bytes, title, payload, 0${token}${listValues}
    FROM (SELECT ? AS id, ? AS created_at, ? AS size_bytes, ? AS title, ? AS payload,
                 ? AS delete_token_hash, ? AS content_hash, ? AS repeated_since) AS replays
    WHERE ((SELECT COUNT(*) FROM replays) < ?
        OR (SELECT COUNT(*) FROM replays WHERE created_at > ?) < ?)
      ${notRepeated}`;
}

async function listReplays(req: Request, env: ReplaysEnv, requestId: string): Promise<Response> {
  const db = env.STATS ?? env.STATS_DB;
  if (!db) {
    return new Response(JSON.stringify({ error: 'replays not configured' }), {
      status: 503,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  const quota = listLimiter.check(clientIpOf(req), Date.now());
  if (!quota.allowed) {
    logEvent('warn', 'replay_list_rate_limited', {
      requestId,
      retryAfterSec: quota.retryAfterSec,
    });
    return new Response(JSON.stringify({ error: 'too many replay list requests' }), {
      status: 429,
      headers: { ...JSON_NO_STORE_HEADERS, 'Retry-After': String(quota.retryAfterSec) },
    });
  }

  const params = new URL(req.url).searchParams;
  const rawLimit = params.get('limit');
  const rawOffset = params.get('offset');
  const rawQuery = params.get('q');
  const rawSort = params.get('sort')?.trim() ?? '';
  const rawMode = params.get('mode')?.trim() ?? '';
  const rawMinFaan = params.get('minFaan')?.trim() ?? '';
  let sort: ReplaySortOption = 'recent';
  if (rawSort !== '') {
    if (rawSort !== 'recent' && rawSort !== 'views' && rawSort !== 'faan') {
      return new Response(JSON.stringify({ error: 'invalid sort option' }), {
        status: 400,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    sort = rawSort;
  }

  let modeFilter: ReplayMode | null = null;
  if (rawMode !== '') {
    if (!VALID_REPLAY_MODES.has(rawMode)) {
      return new Response(JSON.stringify({ error: 'invalid mode filter' }), {
        status: 400,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    modeFilter = rawMode as ReplayMode;
  }

  let minFaanFilter: number | null = null;
  if (rawMinFaan !== '') {
    if (!NON_NEG_INT_RE.test(rawMinFaan)) {
      return new Response(JSON.stringify({ error: 'invalid minFaan filter' }), {
        status: 400,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    const parsedMinFaan = Number(rawMinFaan);
    if (
      !Number.isSafeInteger(parsedMinFaan) ||
      parsedMinFaan < 0 ||
      parsedMinFaan > REPLAY_LIST_MAX_MIN_FAAN
    ) {
      return new Response(JSON.stringify({ error: 'invalid minFaan filter' }), {
        status: 400,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    minFaanFilter = parsedMinFaan;
  }
  let limit = REPLAY_LIST_DEFAULT_LIMIT;
  if (rawLimit !== null && rawLimit.trim() !== '') {
    const trimmedLimit = rawLimit.trim();
    if (!NON_NEG_INT_RE.test(trimmedLimit)) {
      return new Response(JSON.stringify({ error: 'invalid limit parameter' }), {
        status: 400,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    const parsedLimit = Number(trimmedLimit);
    if (!Number.isFinite(parsedLimit) || parsedLimit < 1) {
      return new Response(JSON.stringify({ error: 'invalid limit parameter' }), {
        status: 400,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    limit = Math.min(Math.trunc(parsedLimit), REPLAY_LIST_MAX_LIMIT);
  }

  let offset = 0;
  if (rawOffset !== null && rawOffset.trim() !== '') {
    const trimmedOffset = rawOffset.trim();
    if (!NON_NEG_INT_RE.test(trimmedOffset)) {
      return new Response(JSON.stringify({ error: 'invalid offset parameter' }), {
        status: 400,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    const parsedOffset = Number(trimmedOffset);
    if (!Number.isFinite(parsedOffset) || parsedOffset < 0) {
      return new Response(JSON.stringify({ error: 'invalid offset parameter' }), {
        status: 400,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    offset = Math.min(Math.trunc(parsedOffset), REPLAY_LIST_MAX_OFFSET);
  }

  if (rawQuery !== null && rawQuery.length > REPLAY_LIST_MAX_QUERY_LEN) {
    return new Response(JSON.stringify({ error: 'query parameter too long' }), {
      status: 400,
      headers: JSON_NO_STORE_HEADERS,
    });
  }
  const search = rawQuery ? sanitizeWireText(rawQuery).slice(0, REPLAY_LIST_MAX_QUERY_LEN) : '';

  const orderClause =
    sort === 'views'
      ? 'ORDER BY views DESC, created_at DESC, id DESC'
      : sort === 'faan'
        ? `ORDER BY MIN(${REPLAY_LIST_MAX_MIN_FAAN}, MAX(0, COALESCE(max_faan, 0))) DESC, created_at DESC, id DESC`
        : 'ORDER BY created_at DESC, id DESC';

  const conditions: string[] = [];
  const bindParams: Array<string | number> = [];
  if (search.length > 0) {
    // Not `LIKE`: D1 refuses patterns over 50 bytes, which 17 Chinese characters exceed.
    conditions.push('instr(lower(title), lower(?)) > 0');
    bindParams.push(search);
  }
  if (modeFilter !== null) {
    conditions.push('mode = ?');
    bindParams.push(modeFilter);
  }
  if (minFaanFilter !== null) {
    conditions.push('max_faan IS NOT NULL AND max_faan >= ?');
    bindParams.push(minFaanFilter);
  }
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  let rows: ReplayListRow[];
  let totalCount: number;
  try {
    const res = await withNewestSchema(REPLAY_LIST_SOURCES, (source) =>
      db.batch([
        db
          .prepare(
            `SELECT id, created_at, title, views, size_bytes, hands_count, max_faan, mode
             FROM ${source}
             ${whereClause}
             ${orderClause}
             LIMIT ? OFFSET ?`,
          )
          .bind(...bindParams, limit, offset),
        db.prepare(`SELECT COUNT(*) AS total FROM ${source} ${whereClause}`).bind(...bindParams),
      ]),
    );
    rows = (res[0]?.results ?? []) as ReplayListRow[];
    const countRow = res[1]?.results?.[0] as { total?: unknown } | undefined;
    const rawTotal = Number(countRow?.total ?? rows.length);
    totalCount = Number.isFinite(rawTotal) && rawTotal >= 0 ? Math.trunc(rawTotal) : rows.length;
  } catch (e) {
    if (isMissingTable(e)) {
      const emptyBody: CloudReplayListResponse = {
        replays: [],
        totalCount: 0,
        hasMore: false,
      };
      const emptyJson = JSON.stringify(emptyBody);
      const emptyEtag = replayListEtag(emptyJson);
      const ifNoneMatch = req.headers.get('if-none-match');
      if (ifNoneMatchMatches(ifNoneMatch, emptyEtag) || hasWildcardIfNoneMatch(ifNoneMatch)) {
        return new Response(null, {
          status: 304,
          headers: {
            ...CORS_HEADERS,
            ...SECURITY_HEADERS,
            'Cache-Control': 'public, max-age=30',
            ETag: emptyEtag,
          },
        });
      }
      return new Response(emptyJson, {
        status: 200,
        headers: { ...JSON_LIST_CACHE_HEADERS, ETag: emptyEtag },
      });
    }
    logEvent('error', 'replay_list_error', { requestId, limit, offset, error: String(e) });
    return new Response(JSON.stringify({ error: 'failed to list replays' }), {
      status: 500,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  const replays: CloudReplayListItem[] = rows.map((row) => ({
    id: row.id,
    createdAt: Number(row.created_at),
    title: row.title,
    views: Number(row.views ?? 0),
    sizeBytes: Number(row.size_bytes ?? 0),
    handsCount: clampNullableNonNegInt(row.hands_count, REPLAY_MAX_HANDS_COUNT),
    maxFaan: clampNullableNonNegInt(row.max_faan, REPLAY_LIST_MAX_MIN_FAAN),
    mode: asNullableReplayMode(row.mode),
  }));

  const body: CloudReplayListResponse = {
    replays,
    totalCount,
    hasMore: offset + replays.length < totalCount,
  };
  const bodyJson = JSON.stringify(body);
  const etag = replayListEtag(bodyJson);
  const ifNoneMatch = req.headers.get('if-none-match');
  if (ifNoneMatchMatches(ifNoneMatch, etag) || hasWildcardIfNoneMatch(ifNoneMatch)) {
    return new Response(null, {
      status: 304,
      headers: {
        ...CORS_HEADERS,
        ...SECURITY_HEADERS,
        'Cache-Control': 'public, max-age=30',
        ETag: etag,
      },
    });
  }
  return new Response(bodyJson, {
    status: 200,
    headers: { ...JSON_LIST_CACHE_HEADERS, ETag: etag },
  });
}

const REPLAY_ENCODING_SQL = `CASE
  WHEN SUBSTR(payload, 1, 35) IN ('{"version":1,"encoding":"delta-v1",', '{"version":1,"encoding":"delta-v1"}')
    THEN 'delta-v1'
  ELSE 'full'
END AS encoding`;
const REPLAY_HEAD_SELECT = `SELECT id, ${REPLAY_ENCODING_SQL} FROM replays WHERE id = ?`;

async function conditionalNotModifiedIfExists(
  db: D1Database,
  id: string,
  etag: string,
  requestId: string,
  headOnly: boolean,
): Promise<Response> {
  let existsRow: { id: string } | undefined;
  try {
    existsRow = await findReplay<{ id: string }>(db, 'SELECT id FROM replays WHERE id = ?', id);
  } catch (e) {
    logEvent('error', 'replay_read_error', { requestId, id, error: String(e) });
    return new Response(headOnly ? null : JSON.stringify({ error: 'failed to load replay' }), {
      status: 500,
      headers: JSON_NO_STORE_HEADERS,
    });
  }
  if (!existsRow) {
    return new Response(headOnly ? null : JSON.stringify({ error: 'replay not found' }), {
      status: 404,
      headers: JSON_NO_STORE_HEADERS,
    });
  }
  return new Response(null, {
    status: 304,
    headers: {
      ...CORS_HEADERS,
      ...SECURITY_HEADERS,
      'Cache-Control': 'public, max-age=300',
      ETag: etag,
    },
  });
}

function normalizeReplayEncodingHeader(value: unknown): 'delta-v1' | 'full' {
  return value === 'delta-v1' ? 'delta-v1' : 'full';
}

/** Rows stored before uploads were redacted still hold ids and room codes, so redact on read too. */
function parseStoredPayload(raw: string): CloudReplayResponse['payload'] {
  const payload = JSON.parse(raw) as CloudReplayResponse['payload'];
  const { record } = payload;
  return { ...payload, record: { ...record, header: publicReplayHeader(record.header) } };
}

async function fetchReplay(
  req: Request,
  id: string,
  env: ReplaysEnv,
  ctx: ExecutionContext,
  requestId: string,
  headOnly: boolean,
): Promise<Response> {
  const db = env.STATS ?? env.STATS_DB;
  if (!db) {
    return new Response(headOnly ? null : JSON.stringify({ error: 'replays not configured' }), {
      status: 503,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  const limited = checkReplayReadLimit(req, requestId, headOnly);
  if (limited) return limited;

  if (!REPLAY_ID_RE.test(id)) {
    return new Response(headOnly ? null : JSON.stringify({ error: 'invalid replay id' }), {
      status: 400,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  const etag = replayEtag(id);
  const ifNoneMatch = req.headers.get('if-none-match');
  if (ifNoneMatchMatches(ifNoneMatch, etag) || hasWildcardIfNoneMatch(ifNoneMatch)) {
    return conditionalNotModifiedIfExists(db, id, etag, requestId, headOnly);
  }

  if (headOnly) {
    let headRow: { id: string; encoding?: unknown } | undefined;
    try {
      headRow = await findReplay(db, REPLAY_HEAD_SELECT, id);
    } catch (e) {
      logEvent('error', 'replay_read_error', { requestId, id, error: String(e) });
      return new Response(null, {
        status: 500,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    if (!headRow) {
      return new Response(null, {
        status: 404,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    return new Response(null, {
      status: 200,
      headers: {
        ...JSON_CACHEABLE_HEADERS,
        ETag: etag,
        'X-Replay-Encoding': normalizeReplayEncodingHeader(headRow.encoding),
      },
    });
  }

  let row: ReplayRow | undefined;
  try {
    row = await findReplay<ReplayRow>(
      db,
      'SELECT id, created_at, title, views, payload FROM replays WHERE id = ?',
      id,
    );
  } catch (e) {
    logEvent('error', 'replay_read_error', { requestId, id, error: String(e) });
    return new Response(JSON.stringify({ error: 'failed to load replay' }), {
      status: 500,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  if (!row) {
    return new Response(JSON.stringify({ error: 'replay not found' }), {
      status: 404,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  let payload: CloudReplayResponse['payload'];
  try {
    payload = parseStoredPayload(row.payload);
  } catch (e) {
    logEvent('error', 'replay_corrupt_payload', { requestId, id, error: String(e) });
    return new Response(JSON.stringify({ error: 'corrupt replay payload' }), {
      status: 500,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  const baseViews = Number(row.views ?? 0);
  const countView = shouldCountReplayView(clientIpOf(req), id, Date.now());
  if (countView) {
    ctx.waitUntil(
      db
        .batch([db.prepare('UPDATE replays SET views = views + 1 WHERE id = ?').bind(id)])
        .then(() => undefined)
        .catch((e) =>
          logEvent('warn', 'replay_view_increment_error', { requestId, id, error: String(e) }),
        ),
    );
  }

  const encodingHeader = normalizeReplayEncodingHeader(
    (payload as { encoding?: unknown }).encoding,
  );
  const resBody: CloudReplayResponse = {
    id: row.id,
    createdAt: Number(row.created_at),
    title: row.title,
    views: baseViews + (countView ? 1 : 0),
    payload,
  };
  return new Response(JSON.stringify(resBody), {
    status: 200,
    headers: {
      ...JSON_CACHEABLE_HEADERS,
      ETag: etag,
      'X-Replay-Encoding': encodingHeader,
    },
  });
}

async function fetchReplayRaw(
  req: Request,
  id: string,
  env: ReplaysEnv,
  requestId: string,
  headOnly: boolean,
): Promise<Response> {
  const db = env.STATS ?? env.STATS_DB;
  if (!db) {
    return new Response(headOnly ? null : JSON.stringify({ error: 'replays not configured' }), {
      status: 503,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  const limited = checkReplayReadLimit(req, requestId, headOnly);
  if (limited) return limited;

  if (!REPLAY_ID_RE.test(id)) {
    return new Response(headOnly ? null : JSON.stringify({ error: 'invalid replay id' }), {
      status: 400,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  const etag = replayRawEtag(id);
  const rawHeaders = {
    ...CORS_HEADERS,
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': `attachment; filename="mahjong-replay-${id}.json"`,
    'Cache-Control': 'public, max-age=300',
    ETag: etag,
  } as const;

  const ifNoneMatch = req.headers.get('if-none-match');
  if (ifNoneMatchMatches(ifNoneMatch, etag) || hasWildcardIfNoneMatch(ifNoneMatch)) {
    return conditionalNotModifiedIfExists(db, id, etag, requestId, headOnly);
  }

  if (headOnly) {
    let headRow: { id: string; encoding?: unknown } | undefined;
    try {
      headRow = await findReplay(db, REPLAY_HEAD_SELECT, id);
    } catch (e) {
      logEvent('error', 'replay_read_error', { requestId, id, error: String(e) });
      return new Response(null, {
        status: 500,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    if (!headRow) {
      return new Response(null, {
        status: 404,
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    return new Response(null, {
      status: 200,
      headers: {
        ...rawHeaders,
        'X-Replay-Encoding': normalizeReplayEncodingHeader(headRow.encoding),
      },
    });
  }

  let row: { id: string; payload: string } | undefined;
  try {
    row = await findReplay<{ id: string; payload: string }>(
      db,
      'SELECT id, payload FROM replays WHERE id = ?',
      id,
    );
  } catch (e) {
    logEvent('error', 'replay_read_error', { requestId, id, error: String(e) });
    return new Response(JSON.stringify({ error: 'failed to load replay' }), {
      status: 500,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  if (!row) {
    return new Response(JSON.stringify({ error: 'replay not found' }), {
      status: 404,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  let payload: CloudReplayResponse['payload'];
  try {
    payload = parseStoredPayload(row.payload);
  } catch (e) {
    logEvent('error', 'replay_corrupt_payload', { requestId, id, error: String(e) });
    return new Response(JSON.stringify({ error: 'corrupt replay payload' }), {
      status: 500,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      ...rawHeaders,
      'X-Replay-Encoding': normalizeReplayEncodingHeader(payload.encoding),
    },
  });
}

interface ReplayMetaRow {
  id: string;
  created_at: number;
  title: string | null;
  views: number;
  byte_length: number;
  encoding: unknown;
  hands_count: number | null;
  max_faan: number | null;
  mode: string | null;
}

/**
 * Prefer materialized `0006_replay_list_columns.sql` columns so `/replays/:id/meta`
 * never parses full frame arrays; fall back to `json_extract` pre-`0006`.
 */
const REPLAY_META_SELECTS = [
  `SELECT id, created_at, title, views,
  CASE WHEN size_bytes > 0 THEN size_bytes ELSE LENGTH(CAST(payload AS BLOB)) END AS byte_length,
  ${REPLAY_ENCODING_SQL},
  hands_count,
  max_faan,
  mode
FROM replays
WHERE id = ?`,
  `SELECT id, created_at, title, views,
  CASE WHEN size_bytes > 0 THEN size_bytes ELSE LENGTH(CAST(payload AS BLOB)) END AS byte_length,
  ${REPLAY_ENCODING_SQL},
  ${REPLAY_HANDS_COUNT_SQL} AS hands_count,
  ${REPLAY_MAX_FAAN_SQL} AS max_faan,
  ${REPLAY_MODE_SQL} AS mode
FROM replays
WHERE id = ?`,
] as const;

async function fetchReplayMeta(
  req: Request,
  id: string,
  env: ReplaysEnv,
  requestId: string,
  headOnly: boolean,
): Promise<Response> {
  const db = env.STATS ?? env.STATS_DB;
  if (!db) {
    return new Response(headOnly ? null : JSON.stringify({ error: 'replays not configured' }), {
      status: 503,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  const limited = checkReplayReadLimit(req, requestId, headOnly);
  if (limited) return limited;

  if (!REPLAY_ID_RE.test(id)) {
    return new Response(headOnly ? null : JSON.stringify({ error: 'invalid replay id' }), {
      status: 400,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  let row: ReplayMetaRow | undefined;
  try {
    row = await withNewestSchema(REPLAY_META_SELECTS, (sql) =>
      findReplay<ReplayMetaRow>(db, sql, id),
    );
  } catch (e) {
    logEvent('error', 'replay_meta_error', { requestId, id, error: String(e) });
    return new Response(headOnly ? null : JSON.stringify({ error: 'failed to load replay meta' }), {
      status: 500,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  if (!row) {
    return new Response(headOnly ? null : JSON.stringify({ error: 'replay not found' }), {
      status: 404,
      headers: JSON_NO_STORE_HEADERS,
    });
  }

  const views = Math.max(0, Math.trunc(Number(row.views ?? 0)));
  const encoding = normalizeReplayEncodingHeader(row.encoding);
  const etag = replayMetaEtag(row.id, views);
  const ifNoneMatch = req.headers.get('if-none-match');
  if (ifNoneMatchMatches(ifNoneMatch, etag) || hasWildcardIfNoneMatch(ifNoneMatch)) {
    return new Response(null, {
      status: 304,
      headers: {
        ...CORS_HEADERS,
        ...SECURITY_HEADERS,
        'Cache-Control': 'public, max-age=30',
        ETag: etag,
        'X-Replay-Encoding': encoding,
      },
    });
  }

  const headers = {
    ...JSON_LIST_CACHE_HEADERS,
    ETag: etag,
    'X-Replay-Encoding': encoding,
  } as const;

  if (headOnly) {
    return new Response(null, { status: 200, headers });
  }

  const handsCount = clampNullableNonNegInt(row.hands_count, REPLAY_MAX_HANDS_COUNT);
  const maxFaan = clampNullableNonNegInt(row.max_faan, REPLAY_LIST_MAX_MIN_FAAN);
  const mode = asNullableReplayMode(row.mode);
  const summary: CloudReplaySummary | null =
    handsCount !== null && mode !== null
      ? {
          handsCount,
          maxFaan: maxFaan ?? 0,
          mode,
        }
      : null;

  const byteLengthRaw = Number(row.byte_length ?? 0);
  const byteLength =
    Number.isFinite(byteLengthRaw) && byteLengthRaw >= 0 ? Math.trunc(byteLengthRaw) : 0;

  const resBody: CloudReplayMetaResponse = {
    ok: true,
    id: row.id,
    title: row.title,
    createdAt: Math.max(0, Math.trunc(Number(row.created_at ?? 0))),
    views,
    encoding,
    byteLength,
    summary,
  };
  return new Response(JSON.stringify(resBody), { status: 200, headers });
}
