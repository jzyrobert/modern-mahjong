import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { DEFAULT_RULES, emptyState, encodeFrameDeltas, startHand } from '@mahjong/game-logic';
import {
  REPLAY_ID_RE,
  REPLAY_MAX_BYTES,
  cloudReplayDeleteResponseSchema,
  cloudReplayListResponseSchema,
  cloudReplayMetaResponseSchema,
} from '@mahjong/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type HandleReplaysOptions,
  REPLAY_LIST_MAX_LIMIT,
  REPLAY_LIST_MAX_MIN_FAAN,
  REPLAY_LIST_MAX_OFFSET,
  REPLAY_LIST_MAX_QUERY_LEN,
  REPLAY_READ_LIMIT_PER_MIN,
  REPLAY_SORT_OPTIONS,
  REPLAY_UPLOAD_DEDUP_MAX_KEYS,
  REPLAY_UPLOAD_DEDUP_MS,
  REPLAY_VIEW_DEDUP_MAX_KEYS,
  REPLAY_VIEW_DEDUP_MS,
  handleReplays,
  replayEtag,
  replayListEtag,
  replayMetaEtag,
  replayRawEtag,
  replayUploadDedupSize,
  replayViewDedupSize,
  resetReplayRateLimits,
  resetReplayReadRateLimits,
  resetReplayUploadDedupCache,
} from '../src/replays.js';
import { TABLE } from './replayTable.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const SCHEMA_SQL = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), '../migrations/0003_replays.sql'),
  'utf8',
);
const DELETE_TOKEN_MIGRATION_SQL = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), '../migrations/0004_replay_delete_token.sql'),
  'utf8',
);
const LIST_COLUMNS_MIGRATION_SQL = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), '../migrations/0006_replay_list_columns.sql'),
  'utf8',
);

interface SqliteDb {
  exec(sql: string): void;
  prepare(sql: string): { all(...params: unknown[]): Record<string, unknown>[] };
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
    async batch(statements: { sql: string; params: unknown[] }[]) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map(({ sql, params }) => ({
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
}

function sampleReplayEnvelope(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    record: {
      header: {
        id: 'local-1',
        matchCode: 'ABCDE',
        joinKind: 'online',
        startedAt: 1_700_000_000_000,
        endedAt: 1_700_000_060_000,
        durationMs: 60_000,
        handsPlayed: 2,
        ...TABLE,
        engineVersion: '0.1.0',
      },
      frames: [
        { seq: 0, ts: 0, state: { phase: 'waiting' }, events: [] },
        { seq: 1, ts: 1200, state: { phase: 'turn' }, events: [{ t: 'handStarted', seed: 1 }] },
      ],
      bookmarks: [{ seq: 1, kind: 'hand-start', label: 'Hand 1' }],
    },
    ...overrides,
  };
}

async function callReplays(
  env: { STATS?: D1Database; STATS_DB?: D1Database },
  path: string,
  init: RequestInit = {},
  opts?: HandleReplaysOptions,
) {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => pending.push(p),
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;
  const req = new Request(`https://worker.test${path}`, init);
  const res = await handleReplays(req, env, ctx, opts);
  await Promise.all(pending);
  return res;
}

describe('cloud replays API (POST /replays, GET /replays/:id)', () => {
  let sqlite: SqliteDb;
  let env: { STATS: D1Database };

  beforeEach(() => {
    resetReplayRateLimits();
    sqlite = new DatabaseSync(':memory:');
    sqlite.exec(SCHEMA_SQL);
    sqlite.exec(DELETE_TOKEN_MIGRATION_SQL);
    env = { STATS: createD1Adapter(sqlite) };
  });

  afterEach(() => {
    vi.useRealTimers();
    sqlite.close();
  });

  it('stores a valid replay (201), fetches it back (200) with caching headers, and increments views', async () => {
    const postRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.1' },
      body: JSON.stringify(sampleReplayEnvelope({ title: '  Big Flush Win  ' })),
    });
    expect(postRes?.status).toBe(201);
    expect(postRes?.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(postRes?.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(postRes?.headers.get('Referrer-Policy')).toBe('no-referrer');

    const created = (await postRes!.json()) as { id: string; createdAt: number };
    expect(REPLAY_ID_RE.test(created.id)).toBe(true);
    expect(created.id).toHaveLength(10);
    expect(typeof created.createdAt).toBe('number');

    const get1 = await callReplays(env, `/replays/${created.id}`, {
      headers: { 'CF-Connecting-IP': '198.51.100.10' },
    });
    expect(get1?.status).toBe(200);
    expect(get1?.headers.get('Cache-Control')).toBe('public, max-age=300');
    expect(get1?.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(get1?.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const body1 = (await get1!.json()) as {
      id: string;
      createdAt: number;
      title: string;
      views: number;
      payload: { version: number; record: { frames: unknown[] } };
    };
    expect(body1.id).toBe(created.id);
    expect(body1.title).toBe('Big Flush Win');
    expect(body1.views).toBe(1);
    expect(body1.payload.version).toBe(1);
    expect(body1.payload.record.frames).toHaveLength(2);

    const get2 = await callReplays(env, `/replays/${created.id}`, {
      headers: { 'CF-Connecting-IP': '198.51.100.11' },
    });
    const body2 = (await get2!.json()) as { views: number };
    expect(body2.views).toBe(2);
  });

  it('derives a clean default title when omitted and handles CORS preflight', async () => {
    const opt = await callReplays(env, '/replays', { method: 'OPTIONS' });
    expect(opt?.status).toBe(200);
    expect(opt?.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(opt?.headers.get('Access-Control-Allow-Methods')).toContain('POST');

    const postRes = await callReplays(env, '/replays', {
      method: 'POST',
      body: JSON.stringify(sampleReplayEnvelope()),
    });
    expect(postRes?.status).toBe(201);
    const { id } = (await postRes!.json()) as { id: string };
    const getRes = await callReplays(env, `/replays/${id}`);
    const data = (await getRes!.json()) as { title: string };
    expect(data.title).toBe('ONLINE · 2 hands');
  });

  it('returns 400 on malformed JSON, invalid envelope, or invalid replay id, and 404 on missing id', async () => {
    expect(
      (await callReplays(env, '/replays', { method: 'POST', body: '{not json' }))?.status,
    ).toBe(400);
    expect(
      (
        await callReplays(env, '/replays', {
          method: 'POST',
          body: JSON.stringify({ version: 2, record: {} }),
        })
      )?.status,
    ).toBe(400);
    expect(
      (
        await callReplays(env, '/replays', {
          method: 'POST',
          body: JSON.stringify(sampleReplayEnvelope({ title: 'bad\u202Etitle' })),
        })
      )?.status,
    ).toBe(400);
    expect((await callReplays(env, '/replays/bad!id'))?.status).toBe(400);
    expect((await callReplays(env, '/replays/short'))?.status).toBe(400);
    expect((await callReplays(env, '/replays/AbCdEf1234'))?.status).toBe(404);
    expect((await callReplays(env, '/replays/AbCdEf1234/extra'))?.status).toBe(404);
    expect(await callReplays(env, '/other-path')).toBeNull();
  });

  it('enforces 512 KiB streaming byte cap (413), accepts >256 KiB payloads, and returns 503 when D1 is unbound', async () => {
    expect(REPLAY_MAX_BYTES).toBe(512 * 1024);
    expect(
      (
        await callReplays({}, '/replays', {
          method: 'POST',
          body: JSON.stringify(sampleReplayEnvelope()),
        })
      )?.status,
    ).toBe(503);
    expect((await callReplays({}, '/replays/AbCdEf1234'))?.status).toBe(503);

    // A valid ~310 KiB payload succeeds with 201.
    const mediumEnvelope = sampleReplayEnvelope({
      title: 'Medium 310 KiB Replay',
      record: {
        ...sampleReplayEnvelope().record,
        frames: Array.from({ length: 160 }, (_, seq) => ({
          seq,
          ts: seq * 100,
          state: { phase: 'playing', pad: 'a'.repeat(1900) },
          events: [],
        })),
      },
    });
    const mediumBody = JSON.stringify(mediumEnvelope);
    expect(mediumBody.length).toBeGreaterThan(256 * 1024);
    expect(mediumBody.length).toBeLessThan(REPLAY_MAX_BYTES);
    const mediumRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.40' },
      body: mediumBody,
    });
    expect(mediumRes?.status).toBe(201);

    // Oversized body without Content-Length (streamed rejection)
    const huge = 'x'.repeat(REPLAY_MAX_BYTES + 100);
    const tooLarge = await callReplays(env, '/replays', { method: 'POST', body: huge });
    expect(tooLarge?.status).toBe(413);
    expect(await tooLarge!.json()).toEqual({ error: 'replay exceeds 512 KiB limit' });

    // Oversized declared Content-Length header
    const tooLargeHeader = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'Content-Length': String(REPLAY_MAX_BYTES + 1) },
      body: '{}',
    });
    expect(tooLargeHeader?.status).toBe(413);
    expect(await tooLargeHeader!.json()).toEqual({ error: 'replay exceeds 512 KiB limit' });
  });

  it('stores, lists and serves a replay whose frames are zipped, without reading them', async () => {
    const frames = { stream: encodeFrameDeltas([emptyState(DEFAULT_RULES)]), meta: [] };
    const compactFrames = { v: 2, gz: gzipSync(JSON.stringify(frames)).toString('base64') };
    const created = await callReplays(env, '/replays', {
      method: 'POST',
      body: JSON.stringify({
        version: 1,
        title: 'Long Four-Wind Match',
        encoding: 'delta-v1',
        summary: { handsCount: 59, maxFaan: 8, mode: 'solo' },
        compactFrames,
        record: { ...sampleReplayEnvelope().record, frames: [] },
      }),
    });
    expect(created?.status).toBe(201);
    const { id } = (await created!.json()) as { id: string };

    const { replays } = (await (await callReplays(env, '/replays'))!.json()) as {
      replays: unknown[];
    };
    expect(replays).toEqual([
      expect.objectContaining({ id, handsCount: 59, maxFaan: 8, mode: 'solo' }),
    ]);
    const opened = (await (await callReplays(env, `/replays/${id}`))!.json()) as {
      payload: { compactFrames: unknown };
    };
    expect(opened.payload.compactFrames).toEqual(compactFrames);
  });

  it('prunes oldest rows past maxRows and stale rows past maxAgeMs', async () => {
    vi.useFakeTimers();
    const ids: string[] = [];

    for (let i = 0; i < 4; i++) {
      vi.setSystemTime(1_000_000 + i * 1_000);
      const res = await callReplays(
        env,
        '/replays',
        {
          method: 'POST',
          headers: { 'CF-Connecting-IP': `10.0.0.${i}` },
          body: JSON.stringify(sampleReplayEnvelope({ title: `R${i}` })),
        },
        { maxRows: 2, maxAgeMs: 60_000 },
      );
      expect(res?.status).toBe(201);
      const data = (await res!.json()) as { id: string };
      ids.push(data.id);
    }

    // Only the 2 newest rows should remain after maxRows=2 pruning.
    expect((await callReplays(env, `/replays/${ids[0]}`))?.status).toBe(404);
    expect((await callReplays(env, `/replays/${ids[1]}`))?.status).toBe(404);
    expect((await callReplays(env, `/replays/${ids[2]}`))?.status).toBe(200);
    expect((await callReplays(env, `/replays/${ids[3]}`))?.status).toBe(200);

    // Advance past maxAgeMs=60_000 and insert a fresh replay → older rows get pruned by age.
    vi.setSystemTime(1_000_000 + 200_000);
    const freshRes = await callReplays(
      env,
      '/replays',
      {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '10.0.0.99' },
        body: JSON.stringify(sampleReplayEnvelope({ title: 'Fresh' })),
      },
      { maxRows: 10, maxAgeMs: 60_000 },
    );
    expect(freshRes?.status).toBe(201);
    const { id: freshId } = (await freshRes!.json()) as { id: string };

    expect((await callReplays(env, `/replays/${ids[2]}`))?.status).toBe(404);
    expect((await callReplays(env, `/replays/${ids[3]}`))?.status).toBe(404);
    expect((await callReplays(env, `/replays/${freshId}`))?.status).toBe(200);
  });

  it('rate-limits excessive uploads per client IP with 429', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(5_000_000);

    for (let i = 0; i < 10; i++) {
      const res = await callReplays(env, '/replays', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '203.0.113.7' },
        body: JSON.stringify(sampleReplayEnvelope({ title: `Burst ${i}` })),
      });
      expect(res?.status).toBe(201);
    }

    const limited = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.7' },
      body: JSON.stringify(sampleReplayEnvelope({ title: 'Over limit' })),
    });
    expect(limited?.status).toBe(429);
    expect(Number(limited?.headers.get('Retry-After'))).toBe(10);
  });

  it('lists paginated recent public replay metadata via GET /replays without raw payload', async () => {
    expect((await callReplays({}, '/replays', { method: 'GET' }))?.status).toBe(503);

    vi.useFakeTimers();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      vi.setSystemTime(2_000_000 + i * 10_000);
      const res = await callReplays(env, '/replays', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': `10.1.0.${i}` },
        body: JSON.stringify(sampleReplayEnvelope({ title: `Match ${i}` })),
      });
      expect(res?.status).toBe(201);
      ids.push(((await res!.json()) as { id: string }).id);
    }

    // Newest first, capped limit, excludes payload field.
    const page1 = await callReplays(env, '/replays?limit=2&offset=0');
    expect(page1?.status).toBe(200);
    expect(page1?.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(page1?.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(page1?.headers.get('Cache-Control')).toBe('public, max-age=30');
    const data1 = (await page1!.json()) as {
      replays: Array<{
        id: string;
        createdAt: number;
        title: string | null;
        views: number;
        sizeBytes: number;
        payload?: unknown;
      }>;
    };
    expect(data1.replays).toHaveLength(2);
    expect(data1.replays.map((r) => r.id)).toEqual([ids[2], ids[1]]);
    expect(data1.replays[0]!.title).toBe('Match 2');
    expect(data1.replays[0]!.sizeBytes).toBeGreaterThan(0);
    expect(data1.replays[0]!.payload).toBeUndefined();

    // Offset pagination returns the remaining oldest entry; excessive limit clamps safely.
    const page2 = await callReplays(env, '/replays?limit=999&offset=2');
    expect(page2?.status).toBe(200);
    const data2 = (await page2!.json()) as { replays: Array<{ id: string }> };
    expect(data2.replays.map((r) => r.id)).toEqual([ids[0]]);
  });

  it('supports case-insensitive title search (?q=) with safe SQL LIKE wildcard escaping', async () => {
    vi.useFakeTimers();
    const titles = ['Full Flush 100%', 'All_Pungs Special', 'Seven Pairs'];
    for (let i = 0; i < titles.length; i++) {
      vi.setSystemTime(3_000_000 + i * 5_000);
      const res = await callReplays(env, '/replays', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': `10.2.0.${i}` },
        body: JSON.stringify(sampleReplayEnvelope({ title: titles[i] })),
      });
      expect(res?.status).toBe(201);
    }

    // Case-insensitive substring match.
    const flushRes = await callReplays(env, '/replays?q=flush');
    expect(flushRes?.status).toBe(200);
    const flushData = (await flushRes!.json()) as { replays: Array<{ title: string }> };
    expect(flushData.replays.map((r) => r.title)).toEqual(['Full Flush 100%']);

    // Literal `%` and `_` wildcards are escaped (do NOT match every row).
    const pctRes = await callReplays(env, '/replays?q=%25');
    const pctData = (await pctRes!.json()) as { replays: Array<{ title: string }> };
    expect(pctData.replays.map((r) => r.title)).toEqual(['Full Flush 100%']);

    const underRes = await callReplays(env, '/replays?q=_');
    const underData = (await underRes!.json()) as { replays: Array<{ title: string }> };
    expect(underData.replays.map((r) => r.title)).toEqual(['All_Pungs Special']);

    // Pagination works with ?q=.
    const emptyOffset = await callReplays(env, '/replays?q=flush&limit=10&offset=1');
    const emptyData = (await emptyOffset!.json()) as { replays: unknown[] };
    expect(emptyData.replays).toHaveLength(0);
  });

  it('checks existence with a lightweight PK query on If-None-Match 304 and returns 404 after deletion', async () => {
    const postRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.9' },
      body: JSON.stringify(sampleReplayEnvelope({ title: 'Cached Replay' })),
    });
    expect(postRes?.status).toBe(201);
    const { id, deleteToken } = (await postRes!.json()) as { id: string; deleteToken: string };
    const expectedEtag = replayEtag(id);
    expect(expectedEtag).toBe(`"replay-${id}-v1"`);

    const getRes = await callReplays(env, `/replays/${id}`);
    expect(getRes?.status).toBe(200);
    expect(getRes?.headers.get('ETag')).toBe(expectedEtag);
    expect(getRes?.headers.get('Access-Control-Expose-Headers')).toContain('ETag');

    // Conditional 304 checks only `SELECT id FROM replays WHERE id = ?` (never payload or UPDATE).
    const executedSql: string[] = [];
    const spyingEnv = {
      STATS: {
        prepare(sql: string) {
          executedSql.push(sql);
          return env.STATS.prepare(sql);
        },
        batch: (stmts: D1PreparedStatement[]) => env.STATS.batch(stmts),
      } as unknown as D1Database,
    };

    // Exact strong ETag match -> 304 Not Modified with CORS + cache headers.
    const hitStrong = await callReplays(spyingEnv, `/replays/${id}`, {
      headers: { 'If-None-Match': expectedEtag },
    });
    expect(hitStrong?.status).toBe(304);
    expect(hitStrong?.headers.get('ETag')).toBe(expectedEtag);
    expect(hitStrong?.headers.get('Cache-Control')).toBe('public, max-age=300');
    expect(hitStrong?.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(await hitStrong!.text()).toBe('');

    // Weak ETag and comma-separated tag list also return 304 using the PK-only query.
    const hitWeak = await callReplays(spyingEnv, `/replays/${id}`, {
      headers: { 'If-None-Match': `"other-tag", W/${expectedEtag}` },
    });
    expect(hitWeak?.status).toBe(304);
    expect(executedSql).toEqual([
      'SELECT id FROM replays WHERE id = ?',
      'SELECT id FROM replays WHERE id = ?',
    ]);

    // Non-matching ETag still queries D1 for payload and returns 200.
    const miss = await callReplays(spyingEnv, `/replays/${id}`, {
      headers: { 'If-None-Match': '"replay-different-v1"' },
    });
    expect(miss?.status).toBe(200);
    expect(executedSql.some((q) => /\bpayload\b/i.test(q))).toBe(true);

    // Wildcard `*` on existing replay returns 304 (RFC 9110) without incrementing views;
    // on nonexistent replay it returns 404.
    const existingWildcard = await callReplays(env, `/replays/${id}`, {
      headers: { 'If-None-Match': '*' },
    });
    expect(existingWildcard?.status).toBe(304);
    expect(existingWildcard?.headers.get('ETag')).toBe(expectedEtag);
    expect(await existingWildcard!.text()).toBe('');

    const headWildcard = await callReplays(env, `/replays/${id}`, {
      method: 'HEAD',
      headers: { 'If-None-Match': '*' },
    });
    expect(headWildcard?.status).toBe(304);

    const missingWildcard = await callReplays(env, '/replays/AbCdEf1234', {
      headers: { 'If-None-Match': '*' },
    });
    expect(missingWildcard?.status).toBe(404);

    // After DELETE, previously cached strong/weak/wildcard ETags must return 404 (not stale 304).
    const delRes = await callReplays(env, `/replays/${id}`, {
      method: 'DELETE',
      headers: { 'X-Delete-Token': deleteToken },
    });
    expect(delRes?.status).toBe(200);
    for (const inm of [expectedEtag, `W/${expectedEtag}`, '*']) {
      expect(
        (await callReplays(env, `/replays/${id}`, { headers: { 'If-None-Match': inm } }))?.status,
      ).toBe(404);
      expect(
        (
          await callReplays(env, `/replays/${id}`, {
            method: 'HEAD',
            headers: { 'If-None-Match': inm },
          })
        )?.status,
      ).toBe(404);
    }
  });

  it('supports GET /replays?sort=views|recent alongside search/pagination and rejects invalid sort with 400', async () => {
    vi.useFakeTimers();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      vi.setSystemTime(4_000_000 + i * 10_000);
      const res = await callReplays(env, '/replays', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': `10.3.0.${i}` },
        body: JSON.stringify(sampleReplayEnvelope({ title: `Table ${i}` })),
      });
      expect(res?.status).toBe(201);
      ids.push(((await res!.json()) as { id: string }).id);
    }

    // Give Table 0 three distinct-IP views, Table 1 one view, Table 2 zero views (newest).
    for (let i = 0; i < 3; i++) {
      await callReplays(env, `/replays/${ids[0]}`, {
        headers: { 'CF-Connecting-IP': `10.9.0.${i}` },
      });
    }
    await callReplays(env, `/replays/${ids[1]}`, {
      headers: { 'CF-Connecting-IP': '10.9.0.99' },
    });

    const byViews = await callReplays(env, '/replays?sort=views');
    expect(byViews?.status).toBe(200);
    const viewsData = (await byViews!.json()) as { replays: Array<{ id: string; views: number }> };
    expect(viewsData.replays.map((r) => r.id)).toEqual([ids[0], ids[1], ids[2]]);
    expect(viewsData.replays.map((r) => r.views)).toEqual([3, 1, 0]);

    // Combine sort=views with ?q= and pagination.
    const filtered = await callReplays(env, '/replays?sort=views&q=table&limit=2&offset=0');
    expect(filtered?.status).toBe(200);
    const filteredData = (await filtered!.json()) as { replays: Array<{ id: string }> };
    expect(filteredData.replays.map((r) => r.id)).toEqual([ids[0], ids[1]]);

    // Explicit sort=recent preserves newest-first order.
    const byRecent = await callReplays(env, '/replays?sort=recent');
    expect(byRecent?.status).toBe(200);
    const recentData = (await byRecent!.json()) as { replays: Array<{ id: string }> };
    expect(recentData.replays.map((r) => r.id)).toEqual([ids[2], ids[1], ids[0]]);

    // Invalid sort parameter is rejected against the allowlist with 400.
    const invalid = await callReplays(env, '/replays?sort=views;DROP%20TABLE%20replays');
    expect(invalid?.status).toBe(400);
  });

  it('extracts lightweight list metadata (handsCount, maxFaan, mode) with graceful null fallback', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(6_000_000);
    const winEnvelope = sampleReplayEnvelope({
      title: 'Big Win Match',
      record: {
        header: {
          id: 'local-win',
          matchCode: 'WIN88',
          joinKind: 'solo',
          startedAt: 1_700_000_000_000,
          endedAt: 1_700_000_090_000,
          durationMs: 90_000,
          handsPlayed: 3,
          ...TABLE,
        },
        frames: [
          {
            seq: 0,
            ts: 0,
            state: { phase: 'resolved', lastResult: { kind: 'win', faan: 4 } },
            events: [{ t: 'won', faan: 4 }],
          },
          {
            seq: 1,
            ts: 5000,
            state: { phase: 'resolved', lastResult: { kind: 'win', faan: 8 } },
            events: [{ t: 'won', faan: 8 }],
          },
        ],
        bookmarks: [],
      },
    });
    expect(
      (
        await callReplays(env, '/replays', {
          method: 'POST',
          headers: { 'CF-Connecting-IP': '10.4.0.1' },
          body: JSON.stringify(winEnvelope),
        })
      )?.status,
    ).toBe(201);

    vi.setSystemTime(6_010_000);
    expect(
      (
        await callReplays(env, '/replays', {
          method: 'POST',
          headers: { 'CF-Connecting-IP': '10.4.0.2' },
          body: JSON.stringify(sampleReplayEnvelope({ title: 'Draw Only' })),
        })
      )?.status,
    ).toBe(201);

    // Seed a malformed legacy payload directly into SQLite to verify graceful null fallback.
    sqlite
      .prepare(
        'INSERT INTO replays (id, created_at, size_bytes, title, payload, views) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .all('Corrupt123', 6_020_000, 12, 'Corrupt Row', '{not-valid-json', 0);

    const listRes = await callReplays(env, '/replays');
    expect(listRes?.status).toBe(200);
    const data = (await listRes!.json()) as {
      replays: Array<{
        title: string | null;
        handsCount?: number | null;
        maxFaan?: number | null;
        mode?: string | null;
      }>;
    };
    expect(data.replays).toHaveLength(3);
    expect(data.replays[0]).toMatchObject({
      title: 'Corrupt Row',
      handsCount: null,
      maxFaan: null,
      mode: null,
    });
    expect(data.replays[1]).toMatchObject({
      title: 'Draw Only',
      handsCount: 2,
      maxFaan: null,
      mode: 'online',
    });
    expect(data.replays[2]).toMatchObject({
      title: 'Big Win Match',
      handsCount: 3,
      maxFaan: 8,
      mode: 'solo',
    });
  });

  it('rejects prototype-pollution keys and >2000 frames with 400 and returns 405 on unsupported methods', async () => {
    const pollutedBody = JSON.stringify(sampleReplayEnvelope()).replace(
      '"phase":"waiting"',
      '"__proto__":{"admin":true}',
    );
    const protoRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '10.5.0.1' },
      body: pollutedBody,
    });
    expect(protoRes?.status).toBe(400);
    expect(protoRes?.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(protoRes?.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(protoRes?.headers.get('X-Request-Id')).toBeTruthy();

    const ctorRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '10.5.0.2' },
      body: JSON.stringify(
        sampleReplayEnvelope({
          record: {
            ...sampleReplayEnvelope().record,
            frames: [{ seq: 0, ts: 0, state: { constructor: { evil: 1 } }, events: [] }],
          },
        }),
      ),
    });
    expect(ctorRes?.status).toBe(400);

    const tooManyFrames = Array.from({ length: 2001 }, (_, i) => ({
      seq: i,
      ts: i,
      state: {},
      events: [],
    }));
    const frameCapRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '10.5.0.3' },
      body: JSON.stringify(
        sampleReplayEnvelope({
          record: { ...sampleReplayEnvelope().record, frames: tooManyFrames },
        }),
      ),
    });
    expect(frameCapRes?.status).toBe(400);

    const methodNotAllowed = await callReplays(env, '/replays', { method: 'DELETE' });
    expect(methodNotAllowed?.status).toBe(405);
    expect(methodNotAllowed?.headers.get('Allow')).toContain('POST');
    expect(methodNotAllowed?.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('deduplicates replay view counts per (IP, replayId) within 60s and bounds dedup memory', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000_000);

    const postRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.20' },
      body: JSON.stringify(sampleReplayEnvelope({ title: 'Dedup Replay' })),
    });
    expect(postRes?.status).toBe(201);
    const { id } = (await postRes!.json()) as { id: string };

    // First view from IP A counts (views = 1).
    const v1 = (await (await callReplays(env, `/replays/${id}`, {
      headers: { 'CF-Connecting-IP': '203.0.113.1' },
    }))!.json()) as { views: number };
    expect(v1.views).toBe(1);

    // Reload spam from IP A within 60s does NOT increment views.
    vi.setSystemTime(10_000_000 + 30_000);
    const vSpam = (await (await callReplays(env, `/replays/${id}`, {
      headers: { 'CF-Connecting-IP': '203.0.113.1' },
    }))!.json()) as { views: number };
    expect(vSpam.views).toBe(1);

    // Distinct IP B within 60s DOES count (views = 2).
    const v2 = (await (await callReplays(env, `/replays/${id}`, {
      headers: { 'CF-Connecting-IP': '203.0.113.2' },
    }))!.json()) as { views: number };
    expect(v2.views).toBe(2);

    // Same IP A after 60s cooldown expires counts again (views = 3).
    vi.setSystemTime(10_000_000 + REPLAY_VIEW_DEDUP_MS + 1);
    const v3 = (await (await callReplays(env, `/replays/${id}`, {
      headers: { 'CF-Connecting-IP': '203.0.113.1' },
    }))!.json()) as { views: number };
    expect(v3.views).toBe(3);

    // Evicts oldest entries so dedup cache never exceeds REPLAY_VIEW_DEDUP_MAX_KEYS (2,000).
    for (let i = 0; i < REPLAY_VIEW_DEDUP_MAX_KEYS + 25; i++) {
      await callReplays(env, `/replays/${id}`, {
        headers: { 'CF-Connecting-IP': `10.10.${Math.floor(i / 250)}.${i % 250}` },
      });
    }
    expect(replayViewDedupSize()).toBeLessThanOrEqual(REPLAY_VIEW_DEDUP_MAX_KEYS);
  });

  it('serves HEAD /replays/:id with 200/304/404, ETag, Cache-Control, empty body, and zero view increment', async () => {
    const postRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.30' },
      body: JSON.stringify(sampleReplayEnvelope({ title: 'Head Probe Replay' })),
    });
    expect(postRes?.status).toBe(201);
    const { id } = (await postRes!.json()) as { id: string };
    const expectedEtag = replayEtag(id);

    // HEAD 200 returns ETag + Cache-Control + security/CORS headers, empty body, and does NOT increment views.
    const headOk = await callReplays(env, `/replays/${id}`, {
      method: 'HEAD',
      headers: { 'CF-Connecting-IP': '203.0.113.80' },
    });
    expect(headOk?.status).toBe(200);
    expect(headOk?.headers.get('ETag')).toBe(expectedEtag);
    expect(headOk?.headers.get('Cache-Control')).toBe('public, max-age=300');
    expect(headOk?.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headOk?.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(headOk?.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(await headOk!.text()).toBe('');

    // Confirm views is still 0 in DB (next GET sees 1).
    const getAfterHead = (await (await callReplays(env, `/replays/${id}`, {
      headers: { 'CF-Connecting-IP': '203.0.113.80' },
    }))!.json()) as { views: number };
    expect(getAfterHead.views).toBe(1);

    // HEAD with matching If-None-Match returns 304 without body.
    const head304 = await callReplays(env, `/replays/${id}`, {
      method: 'HEAD',
      headers: { 'If-None-Match': expectedEtag },
    });
    expect(head304?.status).toBe(304);
    expect(head304?.headers.get('ETag')).toBe(expectedEtag);
    expect(await head304!.text()).toBe('');

    // HEAD on missing ID returns 404 without body; invalid ID returns 400.
    const head404 = await callReplays(env, '/replays/AbCdEf1234', { method: 'HEAD' });
    expect(head404?.status).toBe(404);
    expect(await head404!.text()).toBe('');
    const head400 = await callReplays(env, '/replays/bad!id', { method: 'HEAD' });
    expect(head400?.status).toBe(400);
  });

  it('hardens GET /replays query parameters (limit, offset, q length)', async () => {
    const postRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.44' },
      body: JSON.stringify(sampleReplayEnvelope({ title: 'Guarded Query Match' })),
    });
    expect(postRes?.status).toBe(201);

    // Invalid limit values (0, negative, float, non-numeric, huge Infinity) return 400.
    for (const badLimit of ['0', '-5', '1.5', 'abc', '1e309', 'NaN']) {
      const res = await callReplays(env, `/replays?limit=${encodeURIComponent(badLimit)}`);
      expect(res?.status, `limit=${badLimit}`).toBe(400);
    }

    // Invalid offset values (negative, float, non-numeric) return 400.
    for (const badOffset of ['-1', '-100', '2.5', 'xyz', 'Infinity']) {
      const res = await callReplays(env, `/replays?offset=${encodeURIComponent(badOffset)}`);
      expect(res?.status, `offset=${badOffset}`).toBe(400);
    }

    // Valid integers above ceiling clamp cleanly to REPLAY_LIST_MAX_LIMIT (50) & REPLAY_LIST_MAX_OFFSET (10_000).
    const clampedLimit = await callReplays(env, `/replays?limit=${REPLAY_LIST_MAX_LIMIT + 500}`);
    expect(clampedLimit?.status).toBe(200);
    const clampedOffset = await callReplays(
      env,
      `/replays?offset=${REPLAY_LIST_MAX_OFFSET + 99999}`,
    );
    expect(clampedOffset?.status).toBe(200);
    expect(((await clampedOffset!.json()) as { replays: unknown[] }).replays).toEqual([]);

    // Exact boundary ?q= of REPLAY_LIST_MAX_QUERY_LEN (120) succeeds; 121 chars returns 400.
    const exactQ = 'a'.repeat(REPLAY_LIST_MAX_QUERY_LEN);
    expect((await callReplays(env, `/replays?q=${exactQ}`))?.status).toBe(200);
    const tooLongQ = 'a'.repeat(REPLAY_LIST_MAX_QUERY_LEN + 1);
    const rejectedQ = await callReplays(env, `/replays?q=${tooLongQ}`);
    expect(rejectedQ?.status).toBe(400);
  });

  it('filters GET /replays by ?mode= and ?minFaan= alongside ?q=, ?sort=, ?limit=, ?offset= and rejects invalid filters with 400', async () => {
    vi.useFakeTimers();
    const seedReplay = async (
      idx: number,
      title: string,
      joinKind: 'online' | 'solo' | 'lan',
      faan: number | null,
    ) => {
      vi.setSystemTime(12_000_000 + idx * 5_000);
      const base = sampleReplayEnvelope({ title });
      const frames =
        faan === null
          ? base.record.frames
          : [
              ...base.record.frames,
              {
                seq: 2,
                ts: 2_400,
                state: { phase: 'resolved', lastResult: { kind: 'win', faan } },
                events: [{ t: 'won', faan }],
              },
            ];
      const res = await callReplays(env, '/replays', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': `198.51.100.${50 + idx}` },
        body: JSON.stringify({
          ...base,
          record: {
            ...base.record,
            header: { ...base.record.header, joinKind },
            frames,
          },
        }),
      });
      expect(res?.status).toBe(201);
      return ((await res!.json()) as { id: string }).id;
    };

    const idOnlineHigh = await seedReplay(0, 'Dragon Flush Table', 'online', 8);
    const idOnlineLow = await seedReplay(1, 'Dragon Chicken Table', 'online', 0);
    const idSoloMid = await seedReplay(2, 'Dragon Solo Practice', 'solo', 4);
    const idLanDraw = await seedReplay(3, 'Dragon LAN Draw', 'lan', null);

    // Bump views on idSoloMid to verify combined sort=views + mode/minFaan filters.
    await callReplays(env, `/replays/${idSoloMid}`, {
      headers: { 'CF-Connecting-IP': '203.0.113.51' },
    });
    await callReplays(env, `/replays/${idOnlineHigh}`, {
      headers: { 'CF-Connecting-IP': '203.0.113.52' },
    });
    await callReplays(env, `/replays/${idOnlineHigh}`, {
      headers: { 'CF-Connecting-IP': '203.0.113.53' },
    });

    // ?mode= filters cleanly across online, solo, lan.
    const onlineOnly = (await (await callReplays(env, '/replays?mode=online'))!.json()) as {
      replays: Array<{ id: string; mode: string }>;
    };
    expect(onlineOnly.replays.map((r) => r.id)).toEqual([idOnlineLow, idOnlineHigh]);

    const soloOnly = (await (await callReplays(env, '/replays?mode=solo'))!.json()) as {
      replays: Array<{ id: string }>;
    };
    expect(soloOnly.replays.map((r) => r.id)).toEqual([idSoloMid]);

    const lanOnly = (await (await callReplays(env, '/replays?mode=lan'))!.json()) as {
      replays: Array<{ id: string }>;
    };
    expect(lanOnly.replays.map((r) => r.id)).toEqual([idLanDraw]);

    // ?minFaan= filters accurately (excludes drawn-only NULL max_faan and lower faan).
    const faan4Plus = (await (await callReplays(env, '/replays?minFaan=4&sort=views'))!.json()) as {
      replays: Array<{ id: string; maxFaan: number }>;
    };
    expect(faan4Plus.replays.map((r) => r.id)).toEqual([idOnlineHigh, idSoloMid]);

    const faan0Plus = (await (await callReplays(env, '/replays?minFaan=0'))!.json()) as {
      replays: Array<{ id: string }>;
    };
    expect(faan0Plus.replays.map((r) => r.id)).toEqual([idSoloMid, idOnlineLow, idOnlineHigh]);

    // Combined ?mode=online&minFaan=3&q=dragon&sort=views&limit=5&offset=0.
    const combined = (await (await callReplays(
      env,
      '/replays?mode=online&minFaan=3&q=dragon&sort=views&limit=5&offset=0',
    ))!.json()) as { replays: Array<{ id: string }> };
    expect(combined.replays.map((r) => r.id)).toEqual([idOnlineHigh]);

    // Invalid ?mode= and ?minFaan= values return 400.
    for (const badMode of ['tutorial', 'pvp', 'ONLINE', "online' OR 1=1"]) {
      const res = await callReplays(env, `/replays?mode=${encodeURIComponent(badMode)}`);
      expect(res?.status, `mode=${badMode}`).toBe(400);
    }
    for (const badMinFaan of ['-1', '1.5', 'abc', String(REPLAY_LIST_MAX_MIN_FAAN + 1)]) {
      const res = await callReplays(env, `/replays?minFaan=${encodeURIComponent(badMinFaan)}`);
      expect(res?.status, `minFaan=${badMinFaan}`).toBe(400);
    }
    // Boundary minFaan=100 is accepted (200, empty).
    const maxBoundary = await callReplays(env, `/replays?minFaan=${REPLAY_LIST_MAX_MIN_FAAN}`);
    expect(maxBoundary?.status).toBe(200);
    expect(((await maxBoundary!.json()) as { replays: unknown[] }).replays).toEqual([]);
  });

  it('serves portable raw replay download on GET/HEAD /replays/:id/raw with Content-Disposition, ETag 304, zero view inflation, and 405 Allow', async () => {
    const postRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.66' },
      body: JSON.stringify(sampleReplayEnvelope({ title: 'Portable Download' })),
    });
    expect(postRes?.status).toBe(201);
    const { id } = (await postRes!.json()) as { id: string };
    const expectedRawEtag = replayRawEtag(id);
    expect(expectedRawEtag).toBe(`"replay-${id}-raw-v1"`);

    // OPTIONS preflight & 405 on unsupported method.
    const opt = await callReplays(env, `/replays/${id}/raw`, { method: 'OPTIONS' });
    expect(opt?.status).toBe(200);
    const badMethod = await callReplays(env, `/replays/${id}/raw`, { method: 'POST' });
    expect(badMethod?.status).toBe(405);
    expect(badMethod?.headers.get('Allow')).toBe('GET, HEAD, OPTIONS');

    // HEAD /replays/:id/raw -> 200 with attachment headers, empty body, zero view inflation.
    const headRes = await callReplays(env, `/replays/${id}/raw`, { method: 'HEAD' });
    expect(headRes?.status).toBe(200);
    expect(headRes?.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(headRes?.headers.get('Content-Disposition')).toBe(
      `attachment; filename="mahjong-replay-${id}.json"`,
    );
    expect(headRes?.headers.get('ETag')).toBe(expectedRawEtag);
    expect(headRes?.headers.get('Cache-Control')).toBe('public, max-age=300');
    expect(headRes?.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headRes?.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(headRes?.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(headRes?.headers.get('Access-Control-Expose-Headers')).toContain('Content-Disposition');
    expect(await headRes!.text()).toBe('');

    // GET /replays/:id/raw -> returns portable `{ version, record }` JSON without inflating views.
    const getRes = await callReplays(env, `/replays/${id}/raw`);
    expect(getRes?.status).toBe(200);
    expect(getRes?.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(getRes?.headers.get('Content-Disposition')).toBe(
      `attachment; filename="mahjong-replay-${id}.json"`,
    );
    expect(getRes?.headers.get('ETag')).toBe(expectedRawEtag);
    const rawPayload = (await getRes!.json()) as {
      version: number;
      record: { header: { matchCode: string }; frames: unknown[] };
    };
    expect(rawPayload.version).toBe(1);
    expect(rawPayload.record.header.matchCode).toBe('ONLINE');
    expect(rawPayload.record.frames).toHaveLength(2);

    // Confirm views was NOT inflated by HEAD or GET /raw (first normal GET sees views=1).
    const normalGet = (await (await callReplays(env, `/replays/${id}`, {
      headers: { 'CF-Connecting-IP': '203.0.113.99' },
    }))!.json()) as { views: number };
    expect(normalGet.views).toBe(1);

    // If-None-Match checks existence via PK-only query and returns 304 without reading payload.
    const rawSql: string[] = [];
    const rawSpyEnv = {
      STATS: {
        prepare(sql: string) {
          rawSql.push(sql);
          return env.STATS.prepare(sql);
        },
        batch: (stmts: D1PreparedStatement[]) => env.STATS.batch(stmts),
      } as unknown as D1Database,
    };
    const hit304 = await callReplays(rawSpyEnv, `/replays/${id}/raw`, {
      headers: { 'If-None-Match': expectedRawEtag },
    });
    expect(hit304?.status).toBe(304);
    expect(hit304?.headers.get('ETag')).toBe(expectedRawEtag);
    expect(await hit304!.text()).toBe('');

    const head304 = await callReplays(rawSpyEnv, `/replays/${id}/raw`, {
      method: 'HEAD',
      headers: { 'If-None-Match': `W/${expectedRawEtag}` },
    });
    expect(head304?.status).toBe(304);
    expect(rawSql).toEqual([
      'SELECT id FROM replays WHERE id = ?',
      'SELECT id FROM replays WHERE id = ?',
    ]);

    // Wildcard If-None-Match returns 304 for existing ID and 404 for unknown ID.
    expect(
      (
        await callReplays(env, `/replays/${id}/raw`, {
          headers: { 'If-None-Match': '*' },
        })
      )?.status,
    ).toBe(304);
    expect(
      (
        await callReplays(env, '/replays/AbCdEf1234/raw', {
          headers: { 'If-None-Match': '*' },
        })
      )?.status,
    ).toBe(404);

    // Error boundaries: invalid ID, bad percent-encoding, missing ID, extra segments, unbound D1.
    expect((await callReplays(env, '/replays/bad!id/raw'))?.status).toBe(400);
    expect((await callReplays(env, '/replays/%E0%A4%A/raw'))?.status).toBe(400);
    expect((await callReplays(env, '/replays/AbCdEf1234/raw'))?.status).toBe(404);
    expect((await callReplays(env, '/replays/AbCdEf1234/raw/extra'))?.status).toBe(404);
    expect((await callReplays({}, `/replays/${id}/raw`))?.status).toBe(503);
    expect((await callReplays({}, `/replays/${id}/raw`, { method: 'HEAD' }))?.status).toBe(503);
  });

  it('supports GET /replays/:id/raw -> POST /replays round-trip, empty/unicode titles, and multi-byte UTF-8 sizeBytes accounting', async () => {
    const unicodeTitle = '廣東麻雀 · 清一色 8番';
    const richEnvelope = {
      version: 1,
      title: unicodeTitle,
      record: {
        header: {
          id: 'local-utf8',
          matchCode: 'HK888',
          joinKind: 'solo' as const,
          startedAt: 1_700_000_000_000,
          endedAt: 1_700_000_045_000,
          durationMs: 45_000,
          handsPlayed: 3,
          ...TABLE,
          localDisplayName: '陳大文',
        },
        frames: [
          {
            seq: 0,
            ts: 0,
            state: { phase: 'resolved', lastResult: { kind: 'win', faan: 8 } },
            events: [{ t: 'won', faan: 8 }],
          },
        ],
        bookmarks: [{ seq: 0, kind: 'win', label: '清一色自摸' }],
      },
    };

    const upload1 = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.71' },
      body: JSON.stringify(richEnvelope),
    });
    expect(upload1?.status).toBe(201);
    const { id: id1 } = (await upload1!.json()) as { id: string };

    // Download portable raw JSON and upload it straight back to POST /replays.
    const rawRes = await callReplays(env, `/replays/${id1}/raw`);
    expect(rawRes?.status).toBe(200);
    const rawText = await rawRes!.text();
    const expectedUtf8Bytes = new TextEncoder().encode(rawText).byteLength;
    expect(expectedUtf8Bytes).toBeGreaterThan(rawText.length); // multi-byte CJK chars verified

    const upload2 = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.72' },
      body: rawText,
    });
    expect(upload2?.status).toBe(201);
    const { id: id2 } = (await upload2!.json()) as { id: string };
    expect(id2).not.toBe(id1);

    // Re-uploaded raw payload matches byte-for-byte and extracts identical metadata.
    const rawRes2 = await callReplays(env, `/replays/${id2}/raw`);
    expect(await rawRes2!.text()).toBe(rawText);

    const listRes = await callReplays(env, '/replays?mode=solo&minFaan=8');
    expect(listRes?.status).toBe(200);
    const listed = (await listRes!.json()) as {
      replays: Array<{
        id: string;
        title: string | null;
        sizeBytes: number;
        handsCount: number | null;
        maxFaan: number | null;
        mode: string | null;
      }>;
    };
    const item1 = listed.replays.find((r) => r.id === id1);
    const item2 = listed.replays.find((r) => r.id === id2);
    expect(item1).toMatchObject({
      title: unicodeTitle,
      sizeBytes: expectedUtf8Bytes,
      handsCount: 3,
      maxFaan: 8,
      mode: 'solo',
    });
    expect(item2).toMatchObject({
      title: 'SOLO · 3 hands',
      sizeBytes: expectedUtf8Bytes,
      handsCount: 3,
      maxFaan: 8,
      mode: 'solo',
    });

    // Unicode title search via ?q= works cleanly.
    const unicodeSearch = (await (await callReplays(
      env,
      `/replays?q=${encodeURIComponent('廣東麻雀')}`,
    ))!.json()) as { replays: Array<{ id: string }> };
    expect(unicodeSearch.replays.map((r) => r.id)).toEqual([id1]);

    // Empty and whitespace-only titles fall back cleanly to generated default title (while control chars still 400).
    for (const [idx, blankTitle] of ['', '   '].entries()) {
      const blankRes = await callReplays(env, '/replays', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': `198.51.100.${73 + idx}` },
        body: JSON.stringify({ ...richEnvelope, title: blankTitle }),
      });
      expect(blankRes?.status).toBe(201);
      const { id: blankId } = (await blankRes!.json()) as { id: string };
      const fetched = (await (await callReplays(env, `/replays/${blankId}`))!.json()) as {
        title: string;
      };
      expect(fetched.title).toBe('SOLO · 3 hands');
    }
    const ctrlTitle = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.79' },
      body: JSON.stringify({ ...richEnvelope, title: '\u0000' }),
    });
    expect(ctrlTitle?.status).toBe(400);
  });

  it('deduplicates accidental double-click POST /replays within 15s per (IP, SHA-256)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(20_000_000);
    resetReplayUploadDedupCache();

    const body = JSON.stringify(sampleReplayEnvelope({ title: 'Double Click Hand' }));

    // 1. Initial upload creates row (201) and returns a one-time deleteToken.
    const first = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.90' },
      body,
    });
    expect(first?.status).toBe(201);
    const firstData = (await first!.json()) as {
      id: string;
      createdAt: number;
      deleteToken?: string;
    };
    expect(typeof firstData.deleteToken).toBe('string');
    expect(firstData.deleteToken!.length).toBeGreaterThanOrEqual(32);

    // 2. Duplicate POST from same IP within 15s returns 200 with { id, createdAt }, zero D1 write,
    // and NEVER leaks deleteToken!
    vi.setSystemTime(20_000_000 + 5_000);
    const batchSpy = vi.spyOn(env.STATS, 'batch');
    try {
      const dup = await callReplays(env, '/replays', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '198.51.100.90' },
        body,
      });
      expect(dup?.status).toBe(200);
      const dupData = (await dup!.json()) as {
        id: string;
        createdAt: number;
        deleteToken?: string;
      };
      expect(dupData).toEqual({ id: firstData.id, createdAt: firstData.createdAt });
      expect(dupData.deleteToken).toBeUndefined();
      expect(batchSpy).not.toHaveBeenCalled();
    } finally {
      batchSpy.mockRestore();
    }

    // 3. Different IP with same payload creates a fresh ID (201).
    const otherIp = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.91' },
      body,
    });
    expect(otherIp?.status).toBe(201);
    const otherIpData = (await otherIp!.json()) as { id: string };
    expect(otherIpData.id).not.toBe(firstData.id);

    // 4. Same IP with a different title creates a fresh ID (201).
    const diffTitle = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.90' },
      body: JSON.stringify(sampleReplayEnvelope({ title: 'Renamed Hand' })),
    });
    expect(diffTitle?.status).toBe(201);
    expect(((await diffTitle!.json()) as { id: string }).id).not.toBe(firstData.id);

    // 5. Same IP + same payload AFTER 15s window expires creates a fresh ID (201).
    vi.setSystemTime(20_000_000 + REPLAY_UPLOAD_DEDUP_MS + 1);
    const afterExpiry = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.90' },
      body,
    });
    expect(afterExpiry?.status).toBe(201);
    expect(((await afterExpiry!.json()) as { id: string }).id).not.toBe(firstData.id);
  });

  it('bounds the memory of recent uploads', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(20_000_000);
    resetReplayUploadDedupCache();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      for (let i = 0; i < REPLAY_UPLOAD_DEDUP_MAX_KEYS + 20; i++) {
        const res = await callReplays(env, '/replays', {
          method: 'POST',
          headers: { 'CF-Connecting-IP': `10.20.${Math.floor(i / 250)}.${i % 250}` },
          body: JSON.stringify(sampleReplayEnvelope({ title: `Cap ${i}` })),
        });
        expect(res?.status).toBe(201);
      }
      expect(replayUploadDedupSize()).toBe(REPLAY_UPLOAD_DEDUP_MAX_KEYS);
    } finally {
      logSpy.mockRestore();
    }
    // Every upload hashes its body and writes a row; 520 of them outlast the
    // default limit on a busy machine.
  }, 60_000);

  it('stores delta-v1 compact replays verbatim and applies ?mode= & ?minFaan= filters identically across full and delta-v1 envelopes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(25_000_000);

    // 1. Legacy 'full' online replay (maxFaan 7 derived from record.frames).
    const fullOnlineRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.120' },
      body: JSON.stringify({
        version: 1,
        title: 'Legacy Full Online',
        record: {
          header: {
            matchCode: 'FULL1',
            joinKind: 'online',
            startedAt: 1_700_000_000_000,
            endedAt: 1_700_000_030_000,
            durationMs: 30_000,
            handsPlayed: 3,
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
      }),
    });
    expect(fullOnlineRes?.status).toBe(201);
    const { id: fullOnlineId } = (await fullOnlineRes!.json()) as { id: string };

    // 2. Compact 'delta-v1' online replay with precomputed summary (frames: [], maxFaan 9).
    vi.setSystemTime(25_010_000);
    const validCompactStream = encodeFrameDeltas([
      emptyState(DEFAULT_RULES),
      startHand(emptyState(DEFAULT_RULES), 12, 0).state,
    ]);
    const compactPayload = {
      version: 1 as const,
      title: 'Compact Delta Online',
      encoding: 'delta-v1' as const,
      summary: { handsCount: 4, maxFaan: 9, mode: 'online' as const },
      compactFrames: {
        stream: validCompactStream,
        meta: [
          { seq: 0, ts: 0, events: [] },
          { seq: 1, ts: 500, events: [] },
        ],
      },
      record: {
        header: {
          matchCode: 'DLTA1',
          joinKind: 'online' as const,
          startedAt: 1_700_000_000_000,
          endedAt: 1_700_000_060_000,
          durationMs: 60_000,
          handsPlayed: 4,
          ...TABLE,
        },
        frames: [],
        bookmarks: [{ seq: 0, kind: 'hand-start', label: 'East 1' }],
      },
    };
    const deltaOnlineRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.121' },
      body: JSON.stringify(compactPayload),
    });
    expect(deltaOnlineRes?.status).toBe(201);
    const { id: deltaOnlineId } = (await deltaOnlineRes!.json()) as { id: string };

    // 3. Compact 'delta-v1' solo replay with bare CompactFrameStream and summary (maxFaan 3).
    vi.setSystemTime(25_020_000);
    const deltaSoloRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.122' },
      body: JSON.stringify({
        version: 1,
        title: 'Compact Delta Solo',
        encoding: 'delta-v1',
        summary: { handsCount: 2, maxFaan: 3, mode: 'solo' },
        compactFrames: validCompactStream,
        record: {
          header: {
            matchCode: 'DLTA2',
            joinKind: 'solo',
            startedAt: 1_700_000_000_000,
            endedAt: 1_700_000_020_000,
            durationMs: 20_000,
            handsPlayed: 2,
            ...TABLE,
          },
          frames: [],
          bookmarks: [],
        },
      }),
    });
    expect(deltaSoloRes?.status).toBe(201);
    const { id: deltaSoloId } = (await deltaSoloRes!.json()) as { id: string };

    // 4. Compact 'delta-v1' LAN replay WITHOUT summary -> falls back to header.handsPlayed & joinKind.
    vi.setSystemTime(25_030_000);
    const deltaLanRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.123' },
      body: JSON.stringify({
        version: 1,
        title: 'Compact Delta LAN No Summary',
        encoding: 'delta-v1',
        compactFrames: { v: 1, base: null, deltas: [] },
        record: {
          header: {
            matchCode: 'DLTA3',
            joinKind: 'lan',
            startedAt: 1_700_000_000_000,
            endedAt: 1_700_000_010_000,
            durationMs: 10_000,
            handsPlayed: 1,
            ...TABLE,
          },
          frames: [],
          bookmarks: [],
        },
      }),
    });
    expect(deltaLanRes?.status).toBe(201);
    const { id: deltaLanId } = (await deltaLanRes!.json()) as { id: string };

    // GET /replays/:id & /raw preserve encoding, summary, and compactFrames verbatim.
    const fetchedDelta = (await (await callReplays(env, `/replays/${deltaOnlineId}`))!.json()) as {
      payload: {
        version: number;
        encoding?: string;
        summary?: { handsCount: number; maxFaan: number; mode: string };
        compactFrames?: unknown;
        record: { frames: unknown[] };
      };
    };
    expect(fetchedDelta.payload).toMatchObject({
      version: 1,
      encoding: 'delta-v1',
      summary: { handsCount: 4, maxFaan: 9, mode: 'online' },
      compactFrames: compactPayload.compactFrames,
    });
    expect(fetchedDelta.payload.record.frames).toEqual([]);

    const rawDelta = (await (await callReplays(env, `/replays/${deltaOnlineId}/raw`))!.json()) as {
      encoding?: string;
      summary?: unknown;
      compactFrames?: unknown;
    };
    expect(rawDelta.encoding).toBe('delta-v1');
    expect(rawDelta.summary).toEqual({ handsCount: 4, maxFaan: 9, mode: 'online' });
    expect(rawDelta.compactFrames).toEqual(compactPayload.compactFrames);

    // Filter parity: ?mode=online&minFaan=7 returns BOTH delta-v1 (9 faan) and legacy full (7 faan).
    const online7 = (await (await callReplays(env, '/replays?mode=online&minFaan=7'))!.json()) as {
      replays: Array<{
        id: string;
        handsCount: number | null;
        maxFaan: number | null;
        mode: string | null;
      }>;
    };
    expect(online7.replays.map((r) => r.id)).toEqual([deltaOnlineId, fullOnlineId]);
    expect(online7.replays[0]).toMatchObject({ handsCount: 4, maxFaan: 9, mode: 'online' });
    expect(online7.replays[1]).toMatchObject({ handsCount: 3, maxFaan: 7, mode: 'online' });

    // ?mode=online&minFaan=9 narrows strictly to the delta-v1 9-faan replay.
    const online9 = (await (await callReplays(env, '/replays?mode=online&minFaan=9'))!.json()) as {
      replays: Array<{ id: string }>;
    };
    expect(online9.replays.map((r) => r.id)).toEqual([deltaOnlineId]);

    // ?mode=solo&minFaan=3 matches the solo delta-v1 replay.
    const solo3 = (await (await callReplays(env, '/replays?mode=solo&minFaan=3'))!.json()) as {
      replays: Array<{ id: string; handsCount: number | null; maxFaan: number | null }>;
    };
    expect(solo3.replays).toHaveLength(1);
    expect(solo3.replays[0]).toMatchObject({ id: deltaSoloId, handsCount: 2, maxFaan: 3 });

    // ?mode=lan falls back cleanly to header.handsPlayed / joinKind with maxFaan: null.
    const lanList = (await (await callReplays(env, '/replays?mode=lan'))!.json()) as {
      replays: Array<{
        id: string;
        handsCount: number | null;
        maxFaan: number | null;
        mode: string | null;
      }>;
    };
    expect(lanList.replays).toHaveLength(1);
    expect(lanList.replays[0]).toMatchObject({
      id: deltaLanId,
      handsCount: 1,
      maxFaan: null,
      mode: 'lan',
    });

    // Rejects invalid delta-v1 uploads with 400.
    const missingCompact = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.124' },
      body: JSON.stringify({
        version: 1,
        encoding: 'delta-v1',
        record: compactPayload.record,
      }),
    });
    expect(missingCompact?.status).toBe(400);

    const badSummary = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.125' },
      body: JSON.stringify({
        ...compactPayload,
        summary: { handsCount: 4, maxFaan: 101, mode: 'online' },
      }),
    });
    expect(badSummary?.status).toBe(400);
  });

  it('handles ?minFaan=0 vs ?minFaan=3 on drawn delta-v1 replays (maxFaan=0), preserves frameMeta, and rejects deeply nested or oversized delta arrays with 400', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(30_000_000);

    const validCompactStream = encodeFrameDeltas([
      emptyState(DEFAULT_RULES),
      startHand(emptyState(DEFAULT_RULES), 42, 0).state,
    ]);

    // 1. Drawn compact delta-v1 replay with summary.maxFaan === 0 and record.frameMeta.
    const drawnDeltaRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.140' },
      body: JSON.stringify({
        version: 1,
        title: 'Drawn Delta Match',
        encoding: 'delta-v1',
        summary: { handsCount: 2, maxFaan: 0, mode: 'online' },
        compactFrames: validCompactStream,
        record: {
          header: {
            matchCode: 'DRAW0',
            joinKind: 'online',
            startedAt: 1_700_000_000_000,
            endedAt: 1_700_000_020_000,
            durationMs: 20_000,
            handsPlayed: 2,
            ...TABLE,
          },
          frames: [],
          frameMeta: [
            { seq: 0, ts: 0, events: [] },
            { seq: 1, ts: 20_000, events: [{ t: 'drawn-game' }] },
          ],
          bookmarks: [{ seq: 1, kind: 'draw', label: 'Wall Empty' }],
        },
      }),
    });
    expect(drawnDeltaRes?.status).toBe(201);
    const { id: drawnDeltaId } = (await drawnDeltaRes!.json()) as { id: string };

    // 2. High-faan winning compact delta-v1 replay (summary.maxFaan === 6).
    vi.setSystemTime(30_010_000);
    const highDeltaRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.141' },
      body: JSON.stringify({
        version: 1,
        title: 'High Faan Delta Match',
        encoding: 'delta-v1',
        summary: { handsCount: 4, maxFaan: 6, mode: 'online' },
        compactFrames: { stream: validCompactStream, meta: [{ seq: 0, ts: 0, events: [] }] },
        record: {
          header: {
            matchCode: 'WIN06',
            joinKind: 'online',
            startedAt: 1_700_000_000_000,
            endedAt: 1_700_000_040_000,
            durationMs: 40_000,
            handsPlayed: 4,
            ...TABLE,
          },
          frames: [],
          bookmarks: [],
        },
      }),
    });
    expect(highDeltaRes?.status).toBe(201);
    const { id: highDeltaId } = (await highDeltaRes!.json()) as { id: string };

    // 3. Legacy draw-only full replay (maxFaan === null).
    vi.setSystemTime(30_020_000);
    const legacyDrawRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.142' },
      body: JSON.stringify(sampleReplayEnvelope({ title: 'Legacy Null MaxFaan' })),
    });
    expect(legacyDrawRes?.status).toBe(201);
    const { id: legacyDrawId } = (await legacyDrawRes!.json()) as { id: string };

    // Unfiltered list returns all 3 with exact maxFaan values (null, 6, 0).
    const allRes = (await (await callReplays(env, '/replays?mode=online'))!.json()) as {
      replays: Array<{ id: string; maxFaan: number | null }>;
    };
    expect(allRes.replays.map((r) => ({ id: r.id, maxFaan: r.maxFaan }))).toEqual([
      { id: legacyDrawId, maxFaan: null },
      { id: highDeltaId, maxFaan: 6 },
      { id: drawnDeltaId, maxFaan: 0 },
    ]);

    // ?minFaan=0 includes drawnDeltaId (maxFaan === 0) AND highDeltaId (6), excluding null legacyDrawId.
    const min0 = (await (await callReplays(env, '/replays?mode=online&minFaan=0'))!.json()) as {
      replays: Array<{ id: string; maxFaan: number | null }>;
    };
    expect(min0.replays.map((r) => ({ id: r.id, maxFaan: r.maxFaan }))).toEqual([
      { id: highDeltaId, maxFaan: 6 },
      { id: drawnDeltaId, maxFaan: 0 },
    ]);

    // ?minFaan=3 excludes drawnDeltaId (0) and returns ONLY highDeltaId (6).
    const min3 = (await (await callReplays(env, '/replays?mode=online&minFaan=3'))!.json()) as {
      replays: Array<{ id: string; maxFaan: number | null }>;
    };
    expect(min3.replays.map((r) => ({ id: r.id, maxFaan: r.maxFaan }))).toEqual([
      { id: highDeltaId, maxFaan: 6 },
    ]);

    // GET /replays/:id & /raw preserve record.frameMeta intact.
    const fetchedDrawn = (await (await callReplays(env, `/replays/${drawnDeltaId}`))!.json()) as {
      payload: { record: { frameMeta?: Array<{ seq: number; ts?: number; events: unknown[] }> } };
    };
    expect(fetchedDrawn.payload.record.frameMeta).toEqual([
      { seq: 0, ts: 0, events: [] },
      { seq: 1, ts: 20_000, events: [{ t: 'drawn-game' }] },
    ]);

    // Rejects deeply nested compactFrames (>32 levels) with 400.
    let nested: Record<string, unknown> = { ok: 1 };
    for (let i = 0; i < 36; i++) nested = { d: nested };
    const deepRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.143' },
      body: JSON.stringify({
        version: 1,
        encoding: 'delta-v1',
        compactFrames: nested,
        record: { ...sampleReplayEnvelope().record, frames: [] },
      }),
    });
    expect(deepRes?.status).toBe(400);

    // Rejects oversized `compactFrames.d` (> 2000 items, even well under the byte cap) with 400.
    const oversizedD = Array.from({ length: 2001 }, () => ({}));
    const bigDRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.144' },
      body: JSON.stringify({
        version: 1,
        encoding: 'delta-v1',
        compactFrames: { v: 1, base: {}, d: oversizedD },
        record: { ...sampleReplayEnvelope().record, frames: [] },
      }),
    });
    expect(bigDRes?.status).toBe(400);

    // Rejects oversized `compactFrames.deltas` (> 2000 items) with 400.
    const bigDeltasRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.145' },
      body: JSON.stringify({
        version: 1,
        encoding: 'delta-v1',
        compactFrames: { v: 1, base: {}, deltas: oversizedD },
        record: { ...sampleReplayEnvelope().record, frames: [] },
      }),
    });
    expect(bigDeltasRes?.status).toBe(400);
  });

  it('never publishes player ids or the room code, for new uploads and rows already stored', async () => {
    const header = {
      ...sampleReplayEnvelope().record.header,
      localPlayerId: 'device-alice',
      players: {
        0: { playerId: 'device-alice', displayName: 'Alice', isBot: false },
        1: { playerId: 'device-bob', displayName: 'Bob', isBot: false },
        2: null,
        3: null,
      },
    };
    const upload = { version: 1, record: { ...sampleReplayEnvelope().record, header } };
    const created = await callReplays(env, '/replays', {
      method: 'POST',
      body: JSON.stringify(upload),
    });
    const { id } = (await created!.json()) as { id: string };
    const [stored] = sqlite.prepare('SELECT title, payload FROM replays WHERE id = ?').all(id);
    expect(`${stored!.title} ${stored!.payload}`).not.toMatch(/device-|ABCDE/);

    sqlite.prepare('UPDATE replays SET payload = ? WHERE id = ?').all(JSON.stringify(upload), id);
    for (const path of [`/replays/${id}`, `/replays/${id}/raw`]) {
      const text = await (await callReplays(env, path))!.text();
      expect(text, path).not.toMatch(/device-|ABCDE/);
      expect(text, path).toContain('"players":{"0":{"displayName":"Alice","isBot":false}');
    }
  });

  it('rejects a small upload whose frames would expand to gigabytes', async () => {
    const stream = encodeFrameDeltas([startHand(emptyState(DEFAULT_RULES), 77, 0).state]);
    const body = JSON.stringify({
      version: 1,
      encoding: 'delta-v1',
      compactFrames: {
        ...stream,
        base: { ...stream.base, w: new Array(100_000).fill(0) },
        deltas: new Array(1_999).fill({}),
      },
      record: { ...sampleReplayEnvelope().record, frames: [] },
    });
    expect(body.length).toBeLessThan(REPLAY_MAX_BYTES);
    const res = await callReplays(env, '/replays', { method: 'POST', body });
    expect(res?.status).toBe(400);
    expect(await res!.json()).toEqual({ error: expect.stringMatching(/exceeds 136 tiles/) });
  });

  it('validates delta-v1 CompactFrameStream payloads (both bare and client { stream, meta } shapes) and rejects corrupt streams with hardened 400 responses', async () => {
    const validStream = encodeFrameDeltas([
      emptyState(DEFAULT_RULES),
      startHand(emptyState(DEFAULT_RULES), 77, 0).state,
    ]);
    const emptyFramesRecord = { ...sampleReplayEnvelope().record, frames: [] };

    // Valid bare CompactFrameStream & valid client `{ stream, meta }` envelope both succeed (201).
    const bareOk = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.160' },
      body: JSON.stringify({
        version: 1,
        title: 'Valid Bare Stream',
        encoding: 'delta-v1',
        summary: { handsCount: 1, maxFaan: 0, mode: 'online' },
        compactFrames: validStream,
        record: emptyFramesRecord,
      }),
    });
    expect(bareOk?.status).toBe(201);

    const wrappedOk = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.161' },
      body: JSON.stringify({
        version: 1,
        title: 'Valid Client Stream Wrapper',
        encoding: 'delta-v1',
        summary: { handsCount: 1, maxFaan: 0, mode: 'online' },
        compactFrames: {
          stream: validStream,
          meta: [
            { seq: 0, ts: 0, events: [] },
            { seq: 1, ts: 100, events: [] },
          ],
        },
        record: emptyFramesRecord,
      }),
    });
    expect(wrappedOk?.status).toBe(201);

    // Corrupt CompactFrameStream cases: bad codec version, corrupt tile code, invalid meld kind,
    // out-of-bounds patch index, and corrupt wrapped `stream` — all rejected with hardened 400.
    const corruptCases: Array<{ label: string; compactFrames: unknown }> = [
      {
        label: 'bad-version-bare',
        compactFrames: { ...validStream, v: 2 },
      },
      {
        label: 'corrupt-tile-code-wrapped',
        compactFrames: {
          stream: {
            ...validStream,
            base: { ...validStream.base!, w: [999] },
          },
          meta: [],
        },
      },
      {
        label: 'invalid-meld-kind',
        compactFrames: {
          ...validStream,
          base: {
            ...validStream.base!,
            m: [[{ k: 'bogus-meld', t: [0, 1, 2] }], [], [], []],
          },
        },
      },
      {
        label: 'oob-patch-index',
        compactFrames: {
          stream: {
            ...validStream,
            deltas: [{ w: { del: 9_999 } }],
          },
        },
      },
      {
        label: 'null-wrapped-stream',
        compactFrames: { stream: null, meta: [] },
      },
    ];

    for (const [idx, c] of corruptCases.entries()) {
      const res = await callReplays(env, '/replays', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': `198.51.100.${170 + idx}` },
        body: JSON.stringify({
          version: 1,
          title: c.label,
          encoding: 'delta-v1',
          compactFrames: c.compactFrames,
          record: emptyFramesRecord,
        }),
      });
      expect(res?.status, `expected 400 for ${c.label}`).toBe(400);
      expect(res?.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(res?.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res?.headers.get('X-Request-Id')).toBeTruthy();
      const errBody = (await res!.json()) as { error: string };
      expect(errBody.error).toContain('compactFrames');
    }
  });

  it('returns accurate filtered totalCount & hasMore across multi-page q/mode/minFaan queries, offset >= totalCount, and missing replays table', async () => {
    vi.useFakeTimers();
    const baseTime = 40_000_000;
    const validStream = encodeFrameDeltas([
      emptyState(DEFAULT_RULES),
      startHand(emptyState(DEFAULT_RULES), 55, 0).state,
    ]);

    // Seed 7 replays across modes, titles, and faan values (mix of full + delta-v1):
    // 5 match mode=online & q=flush & minFaan=5 (ids[0..4]); 2 do not match all filters.
    const specs: Array<{
      title: string;
      mode: 'online' | 'solo';
      faan: number;
      delta?: boolean;
    }> = [
      { title: 'Flush Alpha 1', mode: 'online', faan: 5 },
      { title: 'Flush Beta 2', mode: 'online', faan: 7, delta: true },
      { title: 'Flush Gamma 3', mode: 'online', faan: 6 },
      { title: 'Flush Delta 4', mode: 'online', faan: 9, delta: true },
      { title: 'Flush Epsilon 5', mode: 'online', faan: 8 },
      { title: 'Flush Low Faan', mode: 'online', faan: 2 },
      { title: 'Flush Solo High', mode: 'solo', faan: 10, delta: true },
    ];

    const ids: string[] = [];
    for (const [i, sp] of specs.entries()) {
      vi.setSystemTime(baseTime + i * 1_000);
      const body = sp.delta
        ? {
            version: 1,
            title: sp.title,
            encoding: 'delta-v1',
            summary: { handsCount: 2, maxFaan: sp.faan, mode: sp.mode },
            compactFrames: validStream,
            record: {
              ...sampleReplayEnvelope().record,
              header: { ...sampleReplayEnvelope().record.header, joinKind: sp.mode },
              frames: [],
            },
          }
        : {
            version: 1,
            title: sp.title,
            record: {
              ...sampleReplayEnvelope().record,
              header: { ...sampleReplayEnvelope().record.header, joinKind: sp.mode },
              frames: [
                {
                  seq: 0,
                  ts: 0,
                  state: { phase: 'resolved', lastResult: { kind: 'win', faan: sp.faan } },
                  events: [{ t: 'won', faan: sp.faan }],
                },
              ],
            },
          };
      const res = await callReplays(env, '/replays', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': `198.51.100.${180 + i}` },
        body: JSON.stringify(body),
      });
      expect(res?.status).toBe(201);
      ids.push(((await res!.json()) as { id: string }).id);
    }

    const filterQs = 'q=flush&mode=online&minFaan=5';

    // Page 1 (limit=2, offset=0): 2 items, totalCount=5, hasMore=true.
    const p1 = cloudReplayListResponseSchema.parse(
      await (await callReplays(env, `/replays?${filterQs}&limit=2&offset=0`))!.json(),
    );
    expect(p1.replays.map((r) => r.id)).toEqual([ids[4], ids[3]]);
    expect(p1.totalCount).toBe(5);
    expect(p1.hasMore).toBe(true);

    // Page 2 (limit=2, offset=2): 2 items, totalCount=5, hasMore=true.
    const p2 = cloudReplayListResponseSchema.parse(
      await (await callReplays(env, `/replays?${filterQs}&limit=2&offset=2`))!.json(),
    );
    expect(p2.replays.map((r) => r.id)).toEqual([ids[2], ids[1]]);
    expect(p2.totalCount).toBe(5);
    expect(p2.hasMore).toBe(true);

    // Page 3 (limit=2, offset=4): final 1 item, totalCount=5, hasMore=false.
    const p3 = cloudReplayListResponseSchema.parse(
      await (await callReplays(env, `/replays?${filterQs}&limit=2&offset=4`))!.json(),
    );
    expect(p3.replays.map((r) => r.id)).toEqual([ids[0]]);
    expect(p3.totalCount).toBe(5);
    expect(p3.hasMore).toBe(false);

    // Offset past totalCount (offset=5 and offset=50): empty page, totalCount=5, hasMore=false.
    for (const off of [5, 50]) {
      const pastEnd = cloudReplayListResponseSchema.parse(
        await (await callReplays(env, `/replays?${filterQs}&limit=2&offset=${off}`))!.json(),
      );
      expect(pastEnd.replays).toEqual([]);
      expect(pastEnd.totalCount).toBe(5);
      expect(pastEnd.hasMore).toBe(false);
    }

    // Unfiltered list returns totalCount=7, hasMore=false with default limit.
    const all = cloudReplayListResponseSchema.parse(
      await (await callReplays(env, '/replays'))!.json(),
    );
    expect(all.replays).toHaveLength(7);
    expect(all.totalCount).toBe(7);
    expect(all.hasMore).toBe(false);

    // Graceful fallback when `replays` table is absent -> 200 { replays: [], totalCount: 0, hasMore: false }.
    const emptySqlite = new DatabaseSync(':memory:') as SqliteDb;
    try {
      const noTableEnv = { STATS: createD1Adapter(emptySqlite) };
      const missingTableRes = await callReplays(noTableEnv, '/replays?q=flush&mode=online');
      expect(missingTableRes?.status).toBe(200);
      expect(cloudReplayListResponseSchema.parse(await missingTableRes!.json())).toEqual({
        replays: [],
        totalCount: 0,
        hasMore: false,
      });
    } finally {
      emptySqlite.close();
    }
  });

  it('supports authenticated DELETE /replays/:id with SHA-256 deleteToken, rate limiting, dedup cache eviction, and graceful pre-0004 fallback', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(50_000_000);

    // 1. OPTIONS /replays/:id exposes GET, HEAD, DELETE, OPTIONS and X-Delete-Token;
    //    unsupported method POST returns 405 with matching Allow header.
    const optItem = await callReplays(env, '/replays/AbCdEf1234', { method: 'OPTIONS' });
    expect(optItem?.status).toBe(200);
    expect(optItem?.headers.get('Access-Control-Allow-Methods')).toBe('GET, HEAD, DELETE, OPTIONS');
    expect(optItem?.headers.get('Access-Control-Allow-Headers')).toContain('X-Delete-Token');

    const postItem = await callReplays(env, '/replays/AbCdEf1234', { method: 'POST' });
    expect(postItem?.status).toBe(405);
    expect(postItem?.headers.get('Allow')).toBe('GET, HEAD, DELETE, OPTIONS');

    // 2. Upload replay -> receives 32-char URL-safe deleteToken; DB stores SHA-256 hex (NOT raw token).
    const payloadStr = JSON.stringify(sampleReplayEnvelope({ title: 'Deletable Match' }));
    const createRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.210' },
      body: payloadStr,
    });
    expect(createRes?.status).toBe(201);
    const created = (await createRes!.json()) as {
      id: string;
      createdAt: number;
      deleteToken: string;
    };
    expect(created.deleteToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const dbRow = sqlite
      .prepare('SELECT delete_token_hash FROM replays WHERE id = ?')
      .all(created.id)[0] as { delete_token_hash: string };
    expect(dbRow.delete_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(dbRow.delete_token_hash).not.toBe(created.deleteToken);

    // 3. Invalid ID (400), unbound D1 (503), missing/oversized token (401), wrong token (403), missing ID (404).
    expect(
      (
        await callReplays(env, '/replays/bad!id', {
          method: 'DELETE',
          headers: { 'X-Delete-Token': created.deleteToken },
        })
      )?.status,
    ).toBe(400);
    expect(
      (
        await callReplays(env, '/replays/%E0%A4%A', {
          method: 'DELETE',
          headers: { 'X-Delete-Token': created.deleteToken },
        })
      )?.status,
    ).toBe(400);
    expect(
      (
        await callReplays({}, `/replays/${created.id}`, {
          method: 'DELETE',
          headers: { 'X-Delete-Token': created.deleteToken },
        })
      )?.status,
    ).toBe(503);
    expect((await callReplays(env, `/replays/${created.id}`, { method: 'DELETE' }))?.status).toBe(
      401,
    );
    expect(
      (
        await callReplays(env, `/replays/${created.id}`, {
          method: 'DELETE',
          headers: { 'X-Delete-Token': 'x'.repeat(129) },
        })
      )?.status,
    ).toBe(401);
    expect(
      (
        await callReplays(env, `/replays/${created.id}`, {
          method: 'DELETE',
          headers: { 'X-Delete-Token': 'wrong-token-value-00000000000000' },
        })
      )?.status,
    ).toBe(403);
    // Replay still exists after rejected 403 attempt.
    expect((await callReplays(env, `/replays/${created.id}`))?.status).toBe(200);
    expect(
      (
        await callReplays(env, '/replays/NoSuchId99', {
          method: 'DELETE',
          headers: { 'X-Delete-Token': created.deleteToken },
        })
      )?.status,
    ).toBe(404);

    // 4. Legacy row with NULL delete_token_hash cannot be deleted (403).
    sqlite
      .prepare(
        'INSERT INTO replays (id, created_at, size_bytes, title, payload, views, delete_token_hash) VALUES (?, ?, ?, ?, ?, 0, NULL)',
      )
      .all('LegacyNoTk', 50_000_000, 2, 'Legacy', '{}');
    expect(
      (
        await callReplays(env, '/replays/LegacyNoTk', {
          method: 'DELETE',
          headers: { 'X-Delete-Token': created.deleteToken },
        })
      )?.status,
    ).toBe(403);

    // 5. Valid token deletes the replay (200), clears dedup cache, and subsequent GET/DELETE return 404.
    const delOk = await callReplays(env, `/replays/${created.id}`, {
      method: 'DELETE',
      headers: { 'CF-Connecting-IP': '198.51.100.210', 'X-Delete-Token': created.deleteToken },
    });
    expect(delOk?.status).toBe(200);
    expect(delOk?.headers.get('Cache-Control')).toBe('no-store');
    expect(cloudReplayDeleteResponseSchema.parse(await delOk!.json())).toEqual({
      ok: true,
      id: created.id,
      deleted: true,
    });
    expect((await callReplays(env, `/replays/${created.id}`))?.status).toBe(404);
    expect(
      (
        await callReplays(env, `/replays/${created.id}`, {
          method: 'DELETE',
          headers: { 'X-Delete-Token': created.deleteToken },
        })
      )?.status,
    ).toBe(404);

    // Re-uploading the exact same payload from the same IP within 15s creates a fresh 201 (dedup entry cleared).
    vi.setSystemTime(50_005_000);
    const reupload = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.210' },
      body: payloadStr,
    });
    expect(reupload?.status).toBe(201);
    expect(((await reupload!.json()) as { id: string }).id).not.toBe(created.id);

    // 6. Rate limiting on DELETE enforces 429 + Retry-After per IP.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      for (let i = 0; i < 20; i++) {
        await callReplays(env, '/replays/NoSuchId99', {
          method: 'DELETE',
          headers: { 'CF-Connecting-IP': '198.51.100.211', 'X-Delete-Token': 'tok' },
        });
      }
      const limited = await callReplays(env, '/replays/NoSuchId99', {
        method: 'DELETE',
        headers: { 'CF-Connecting-IP': '198.51.100.211', 'X-Delete-Token': 'tok' },
      });
      expect(limited?.status).toBe(429);
      expect(Number(limited?.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
    } finally {
      warnSpy.mockRestore();
    }

    // 7. Graceful degradation on unmigrated pre-0004 D1 DB (missing delete_token_hash column):
    //    POST succeeds with 201 omitting deleteToken; DELETE returns 503.
    const legacySqlite = new DatabaseSync(':memory:') as SqliteDb;
    try {
      legacySqlite.exec(SCHEMA_SQL);
      const legacyEnv = { STATS: createD1Adapter(legacySqlite) };
      const legCreate = await callReplays(legacyEnv, '/replays', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '198.51.100.212' },
        body: JSON.stringify(sampleReplayEnvelope({ title: 'Pre-0004 Upload' })),
      });
      expect(legCreate?.status).toBe(201);
      const legData = (await legCreate!.json()) as {
        id: string;
        createdAt: number;
        deleteToken?: string;
      };
      expect(legData.deleteToken).toBeUndefined();

      const legDel = await callReplays(legacyEnv, `/replays/${legData.id}`, {
        method: 'DELETE',
        headers: { 'CF-Connecting-IP': '198.51.100.213', 'X-Delete-Token': 'any-token' },
      });
      expect(legDel?.status).toBe(503);
    } finally {
      legacySqlite.close();
    }
  });

  it('exposes X-Replay-Encoding (full vs delta-v1) on GET/HEAD /replays/:id and /replays/:id/raw with CORS expose headers', async () => {
    const fullPost = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.230' },
      body: JSON.stringify(sampleReplayEnvelope({ title: 'Full Header Check' })),
    });
    expect(fullPost?.status).toBe(201);
    const { id: fullId } = (await fullPost!.json()) as { id: string };

    const validStream = encodeFrameDeltas([
      emptyState(DEFAULT_RULES),
      startHand(emptyState(DEFAULT_RULES), 19, 0).state,
    ]);
    const deltaPost = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.231' },
      body: JSON.stringify({
        version: 1,
        title: 'Delta Header Check',
        encoding: 'delta-v1',
        summary: { handsCount: 1, maxFaan: 0, mode: 'online' },
        compactFrames: validStream,
        record: { ...sampleReplayEnvelope().record, frames: [] },
      }),
    });
    expect(deltaPost?.status).toBe(201);
    const { id: deltaId } = (await deltaPost!.json()) as { id: string };

    for (const [id, expectedEncoding] of [
      [fullId, 'full'],
      [deltaId, 'delta-v1'],
    ] as const) {
      for (const path of [`/replays/${id}`, `/replays/${id}/raw`]) {
        for (const method of ['GET', 'HEAD'] as const) {
          const res = await callReplays(env, path, { method });
          expect(res?.status, `${method} ${path}`).toBe(200);
          expect(res?.headers.get('X-Replay-Encoding'), `${method} ${path}`).toBe(expectedEncoding);
          expect(
            res?.headers.get('Access-Control-Expose-Headers'),
            `${method} ${path} expose`,
          ).toContain('X-Replay-Encoding');
          if (method === 'HEAD') {
            expect(await res!.text()).toBe('');
          }
        }
      }
    }
  });

  it('supports GET /replays?sort=faan across delta-v1 summary and legacy full payloads with deterministic created_at DESC tie-breaking', async () => {
    expect(REPLAY_SORT_OPTIONS).toEqual(['recent', 'views', 'faan']);

    // Seed mixed full + delta-v1 + drawn (no win) replays with explicit created_at timestamps for deterministic tie checks.
    const insertReplay = (id: string, createdAt: number, title: string, payload: unknown) => {
      const json = JSON.stringify(payload);
      sqlite
        .prepare(
          'INSERT INTO replays (id, created_at, size_bytes, title, payload, views) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .all(id, createdAt, Buffer.byteLength(json, 'utf8'), title, json, 0);
    };

    // 1. Legacy full replay with 6-faan win via state.lastResult.faan (t=1000)
    insertReplay('FullFaan06', 1000, 'Full Six Faan', {
      version: 1,
      record: {
        header: {
          matchCode: 'FAAN1',
          joinKind: 'online',
          startedAt: 100,
          endedAt: 200,
          durationMs: 100,
          handsPlayed: 2,
        },
        frames: [
          {
            seq: 0,
            ts: 0,
            state: { phase: 'resolved', lastResult: { kind: 'win', faan: 6 } },
            events: [],
          },
        ],
        bookmarks: [],
      },
    });

    // 2. Compact delta-v1 replay with 10-faan summary (t=2000)
    insertReplay('DeltaFan10', 2000, 'Delta Limit Ten', {
      version: 1,
      encoding: 'delta-v1',
      summary: { handsCount: 4, maxFaan: 10, mode: 'online' },
      compactFrames: { base: {}, deltas: [] },
      record: {
        header: {
          matchCode: 'FAAN2',
          joinKind: 'online',
          startedAt: 100,
          endedAt: 200,
          durationMs: 100,
          handsPlayed: 4,
        },
        frames: [],
        bookmarks: [],
      },
    });

    // 3. Legacy full replay tied at 6-faan via events[].faan but newer (t=3000) -> MUST rank ahead of FullFaan06!
    insertReplay('FullTie006', 3000, 'Full Newer Six', {
      version: 1,
      record: {
        header: {
          matchCode: 'FAAN3',
          joinKind: 'online',
          startedAt: 100,
          endedAt: 200,
          durationMs: 100,
          handsPlayed: 1,
        },
        frames: [{ seq: 0, ts: 0, state: { phase: 'resolved' }, events: [{ t: 'won', faan: 6 }] }],
        bookmarks: [],
      },
    });

    // 4. Legacy full drawn-only replay (no wins -> max_faan NULL -> treated as 0) (t=4000)
    insertReplay('FullDraw00', 4000, 'Full Drawn Match', {
      version: 1,
      record: {
        header: {
          matchCode: 'FAAN4',
          joinKind: 'solo',
          startedAt: 100,
          endedAt: 200,
          durationMs: 100,
          handsPlayed: 1,
        },
        frames: [{ seq: 0, ts: 0, state: { phase: 'resolved' }, events: [] }],
        bookmarks: [],
      },
    });

    // 5. Compact delta-v1 replay with 13-faan yakuman (t=500) -> oldest, but highest faan so ranks #1!
    insertReplay('DeltaFan13', 500, 'Delta Yakuman Thirteen', {
      version: 1,
      encoding: 'delta-v1',
      summary: { handsCount: 3, maxFaan: 13, mode: 'solo' },
      compactFrames: { base: {}, deltas: [] },
      record: {
        header: {
          matchCode: 'FAAN5',
          joinKind: 'solo',
          startedAt: 100,
          endedAt: 200,
          durationMs: 100,
          handsPlayed: 3,
        },
        frames: [],
        bookmarks: [],
      },
    });

    const res = await callReplays(env, '/replays?sort=faan');
    expect(res?.status).toBe(200);
    const body = cloudReplayListResponseSchema.parse(await res!.json());
    expect(body.replays.map((r) => r.id)).toEqual([
      'DeltaFan13',
      'DeltaFan10',
      'FullTie006',
      'FullFaan06',
      'FullDraw00',
    ]);
    expect(body.totalCount).toBe(5);
    expect(body.hasMore).toBe(false);

    // Combine ?sort=faan with ?mode=online&minFaan=6 and pagination.
    const filtered = await callReplays(env, '/replays?sort=faan&mode=online&minFaan=6&limit=2');
    expect(filtered?.status).toBe(200);
    const filteredBody = cloudReplayListResponseSchema.parse(await filtered!.json());
    expect(filteredBody.replays.map((r) => r.id)).toEqual(['DeltaFan10', 'FullTie006']);
    expect(filteredBody.totalCount).toBe(3);
    expect(filteredBody.hasMore).toBe(true);
  });

  it('serves lightweight GET/HEAD/OPTIONS /replays/:id/meta with ETag/304, zero view increment, zero payload transfer, and strict 400/404/405', async () => {
    const fullEnvelope = sampleReplayEnvelope({
      title: 'Meta Full Replay',
      record: {
        ...sampleReplayEnvelope().record,
        frames: [
          {
            seq: 0,
            ts: 0,
            state: { phase: 'resolved', lastResult: { kind: 'win', faan: 7 } },
            events: [{ t: 'won', faan: 7 }],
          },
        ],
      },
    });
    const fullPost = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.240' },
      body: JSON.stringify(fullEnvelope),
    });
    expect(fullPost?.status).toBe(201);
    const { id: fullId } = (await fullPost!.json()) as { id: string };

    const validStream = encodeFrameDeltas([
      emptyState(DEFAULT_RULES),
      startHand(emptyState(DEFAULT_RULES), 23, 0).state,
    ]);
    const deltaPost = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.241' },
      body: JSON.stringify({
        version: 1,
        title: 'Meta Delta Replay',
        encoding: 'delta-v1',
        summary: { handsCount: 5, maxFaan: 11, mode: 'online' },
        compactFrames: validStream,
        record: { ...sampleReplayEnvelope().record, frames: [] },
      }),
    });
    expect(deltaPost?.status).toBe(201);
    const { id: deltaId } = (await deltaPost!.json()) as { id: string };

    // Spy on SQL executed by `/meta` to prove it never selects raw `payload` column and never updates `views`.
    const executedSql: string[] = [];
    const spyingEnv = {
      STATS: {
        prepare(sql: string) {
          executedSql.push(sql);
          return env.STATS.prepare(sql);
        },
        batch: (stmts: D1PreparedStatement[]) => env.STATS.batch(stmts),
      } as unknown as D1Database,
    };

    // 1. GET /replays/:id/meta for full replay.
    const fullMetaRes = await callReplays(spyingEnv, `/replays/${fullId}/meta`);
    expect(fullMetaRes?.status).toBe(200);
    expect(fullMetaRes?.headers.get('Cache-Control')).toBe('public, max-age=30');
    expect(fullMetaRes?.headers.get('X-Replay-Encoding')).toBe('full');
    expect(fullMetaRes?.headers.get('ETag')).toBe(replayMetaEtag(fullId, 0));
    const fullMeta = cloudReplayMetaResponseSchema.parse(await fullMetaRes!.json());
    expect(fullMeta).toMatchObject({
      ok: true,
      id: fullId,
      title: 'Meta Full Replay',
      views: 0,
      encoding: 'full',
      summary: { handsCount: 2, maxFaan: 7, mode: 'online' },
    });
    expect(fullMeta.byteLength).toBeGreaterThan(0);
    // Pre-0006 schema tries materialized columns first, then falls back cleanly to json_extract.
    expect(executedSql.length).toBeGreaterThanOrEqual(1);
    expect(executedSql.length).toBeLessThanOrEqual(2);
    for (const sql of executedSql) {
      expect(sql).not.toMatch(/\bUPDATE\b/i);
      expect(sql).not.toMatch(/SELECT[\s\S]*,\s*payload\b/i);
    }

    // 2. GET & HEAD /replays/:id/meta for delta-v1 replay (views remain 0 across repeated meta calls).
    const deltaMetaRes = await callReplays(env, `/replays/${deltaId}/meta`);
    expect(deltaMetaRes?.status).toBe(200);
    expect(deltaMetaRes?.headers.get('X-Replay-Encoding')).toBe('delta-v1');
    expect(deltaMetaRes?.headers.get('ETag')).toBe(replayMetaEtag(deltaId, 0));
    const deltaMeta = cloudReplayMetaResponseSchema.parse(await deltaMetaRes!.json());
    expect(deltaMeta).toMatchObject({
      ok: true,
      id: deltaId,
      title: 'Meta Delta Replay',
      views: 0,
      encoding: 'delta-v1',
      summary: { handsCount: 5, maxFaan: 11, mode: 'online' },
    });
    expect(deltaMeta.byteLength).toBeGreaterThan(0);

    const deltaMetaHead = await callReplays(env, `/replays/${deltaId}/meta`, { method: 'HEAD' });
    expect(deltaMetaHead?.status).toBe(200);
    expect(deltaMetaHead?.headers.get('Cache-Control')).toBe('public, max-age=30');
    expect(deltaMetaHead?.headers.get('X-Replay-Encoding')).toBe('delta-v1');
    expect(deltaMetaHead?.headers.get('ETag')).toBe(replayMetaEtag(deltaId, 0));
    expect(await deltaMetaHead!.text()).toBe('');

    // 3. Conditional 304 Not Modified on strong ETag, weak ETag, and wildcard `*` (both GET and HEAD).
    for (const inm of [replayMetaEtag(deltaId, 0), `W/${replayMetaEtag(deltaId, 0)}`, '*']) {
      const res304 = await callReplays(env, `/replays/${deltaId}/meta`, {
        headers: { 'If-None-Match': inm },
      });
      expect(res304?.status).toBe(304);
      expect(res304?.headers.get('ETag')).toBe(replayMetaEtag(deltaId, 0));
      expect(res304?.headers.get('X-Replay-Encoding')).toBe('delta-v1');
      expect(res304?.headers.get('Cache-Control')).toBe('public, max-age=30');
      expect(await res304!.text()).toBe('');
    }
    const head304 = await callReplays(env, `/replays/${deltaId}/meta`, {
      method: 'HEAD',
      headers: { 'If-None-Match': replayMetaEtag(deltaId, 0) },
    });
    expect(head304?.status).toBe(304);

    // 4. After a real GET /replays/:id increments views to 1, old ETag returns 200 with updated views & new ETag!
    const viewRes = await callReplays(env, `/replays/${deltaId}`, {
      headers: { 'CF-Connecting-IP': '203.0.113.241' },
    });
    expect(viewRes?.status).toBe(200);
    const refreshedMeta = await callReplays(env, `/replays/${deltaId}/meta`, {
      headers: { 'If-None-Match': replayMetaEtag(deltaId, 0) },
    });
    expect(refreshedMeta?.status).toBe(200);
    expect(refreshedMeta?.headers.get('ETag')).toBe(replayMetaEtag(deltaId, 1));
    expect((await refreshedMeta!.json()) as { views: number }).toMatchObject({ views: 1 });

    // 5. Legacy row with size_bytes=0 and minimal `{}` payload -> summary: null & LENGTH(CAST(payload AS BLOB)) fallback.
    sqlite
      .prepare(
        'INSERT INTO replays (id, created_at, size_bytes, title, payload, views) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .all('LegacyMin1', 1_700_000_000_000, 0, null, '{}', 3);
    const legacyMetaRes = await callReplays(env, '/replays/LegacyMin1/meta');
    expect(legacyMetaRes?.status).toBe(200);
    const legacyMeta = cloudReplayMetaResponseSchema.parse(await legacyMetaRes!.json());
    expect(legacyMeta).toEqual({
      ok: true,
      id: 'LegacyMin1',
      title: null,
      createdAt: 1_700_000_000_000,
      views: 3,
      encoding: 'full',
      byteLength: 2,
      summary: null,
    });

    // 6. Strict 400 (invalid/malformed ID), 404 (absent, even with If-None-Match: *), 405, and OPTIONS preflight.
    expect((await callReplays(env, '/replays/bad!id/meta'))?.status).toBe(400);
    expect((await callReplays(env, '/replays/%E0%A4%A/meta'))?.status).toBe(400);
    expect((await callReplays(env, '/replays/bad!id/meta', { method: 'HEAD' }))?.status).toBe(400);

    const missGet = await callReplays(env, '/replays/Missing999/meta', {
      headers: { 'If-None-Match': '*' },
    });
    expect(missGet?.status).toBe(404);
    const missHead = await callReplays(env, '/replays/Missing999/meta', { method: 'HEAD' });
    expect(missHead?.status).toBe(404);
    expect(await missHead!.text()).toBe('');

    for (const method of ['POST', 'DELETE', 'PUT'] as const) {
      const mna = await callReplays(env, `/replays/${fullId}/meta`, { method });
      expect(mna?.status).toBe(405);
      expect(mna?.headers.get('Allow')).toBe('GET, HEAD, OPTIONS');
    }

    const opt = await callReplays(env, `/replays/${fullId}/meta`, { method: 'OPTIONS' });
    expect(opt?.status).toBe(200);
    expect(opt?.headers.get('Access-Control-Allow-Methods')).toBe('GET, HEAD, OPTIONS');
  });

  it('serves deterministic ETag and 304 Not Modified on GET /replays list responses', async () => {
    const emptyRes = await callReplays(env, '/replays');
    expect(emptyRes?.status).toBe(200);
    const emptyText = await emptyRes!.text();
    const emptyEtag = emptyRes?.headers.get('ETag');
    expect(emptyEtag).toBe(replayListEtag(emptyText));
    expect(emptyRes?.headers.get('Cache-Control')).toBe('public, max-age=30');
    expect(emptyRes?.headers.get('Access-Control-Expose-Headers')).toContain('ETag');

    // Strong, weak W/, and wildcard If-None-Match all return 304 Not Modified with empty body.
    for (const inm of [emptyEtag!, `W/${emptyEtag!}`, '*']) {
      const res304 = await callReplays(env, '/replays', {
        headers: { 'If-None-Match': inm },
      });
      expect(res304?.status).toBe(304);
      expect(res304?.headers.get('ETag')).toBe(emptyEtag);
      expect(res304?.headers.get('Cache-Control')).toBe('public, max-age=30');
      expect(await res304!.text()).toBe('');
    }

    // Uploading a new replay invalidates the list ETag -> old ETag returns 200 with a fresh ETag.
    const post = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.245' },
      body: JSON.stringify(sampleReplayEnvelope({ title: 'ETag List Check' })),
    });
    expect(post?.status).toBe(201);

    const updatedRes = await callReplays(env, '/replays', {
      headers: { 'If-None-Match': emptyEtag! },
    });
    expect(updatedRes?.status).toBe(200);
    const updatedEtag = updatedRes?.headers.get('ETag');
    expect(updatedEtag).toBeTruthy();
    expect(updatedEtag).not.toBe(emptyEtag);

    const updated304 = await callReplays(env, '/replays', {
      headers: { 'If-None-Match': updatedEtag! },
    });
    expect(updated304?.status).toBe(304);
    expect(updated304?.headers.get('ETag')).toBe(updatedEtag);
  });

  it('returns 404 (not stale 304) on /replays/:id/raw after deletion and rate-limits replay read endpoints per IP', async () => {
    const postRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.250' },
      body: JSON.stringify(sampleReplayEnvelope({ title: 'Raw Delete ETag' })),
    });
    expect(postRes?.status).toBe(201);
    const { id, deleteToken } = (await postRes!.json()) as { id: string; deleteToken: string };
    const rawTag = replayRawEtag(id);
    expect(
      (await callReplays(env, `/replays/${id}/raw`, { headers: { 'If-None-Match': rawTag } }))
        ?.status,
    ).toBe(304);

    expect(
      (
        await callReplays(env, `/replays/${id}`, {
          method: 'DELETE',
          headers: { 'X-Delete-Token': deleteToken },
        })
      )?.status,
    ).toBe(200);
    for (const method of ['GET', 'HEAD'] as const) {
      expect(
        (
          await callReplays(env, `/replays/${id}/raw`, {
            method,
            headers: { 'If-None-Match': rawTag },
          })
        )?.status,
      ).toBe(404);
    }

    // Shared per-IP read limiter across GET/HEAD /replays/:id, /raw, and /meta.
    resetReplayReadRateLimits();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const ipHeaders = { 'CF-Connecting-IP': '203.0.113.188' };
      const endpoints = [
        { path: `/replays/${id}`, method: 'HEAD' },
        { path: `/replays/${id}/raw`, method: 'HEAD' },
        { path: `/replays/${id}/meta`, method: 'GET' },
      ] as const;
      for (let i = 0; i < REPLAY_READ_LIMIT_PER_MIN; i++) {
        const ep = endpoints[i % endpoints.length]!;
        const r = await callReplays(env, ep.path, { method: ep.method, headers: ipHeaders });
        expect(r?.status).toBe(404);
      }

      const limitedGet = await callReplays(env, `/replays/${id}/meta`, { headers: ipHeaders });
      expect(limitedGet?.status).toBe(429);
      expect(Number(limitedGet?.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
      expect(await limitedGet?.json()).toEqual({ error: 'too many replay read requests' });

      const limitedHead = await callReplays(env, `/replays/${id}/raw`, {
        method: 'HEAD',
        headers: ipHeaders,
      });
      expect(limitedHead?.status).toBe(429);
      expect(await limitedHead?.text()).toBe('');

      // Independent IP is unaffected, and resetReplayReadRateLimits() restores the blocked IP.
      expect(
        (
          await callReplays(env, `/replays/${id}/meta`, {
            headers: { 'CF-Connecting-IP': '203.0.113.189' },
          })
        )?.status,
      ).toBe(404);

      resetReplayReadRateLimits();
      expect((await callReplays(env, `/replays/${id}/meta`, { headers: ipHeaders }))?.status).toBe(
        404,
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('hardens uploads against spoofed faan/handsPlayed, >32 frame events, and unrecognized delta-v1 compactFrames shapes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(60_000_000);
    const baseRecord = sampleReplayEnvelope().record;

    // 1. Reject spoofed handsPlayed > 10_000 and summary bounds > caps with 400.
    const spoofedHands = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.251' },
      body: JSON.stringify({
        version: 1,
        record: {
          ...baseRecord,
          header: { ...baseRecord.header, handsPlayed: 999_999 },
        },
      }),
    });
    expect(spoofedHands?.status).toBe(400);

    const spoofedSummary = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.252' },
      body: JSON.stringify({
        version: 1,
        summary: { handsCount: 1, maxFaan: 999_999, mode: 'online' },
        record: baseRecord,
      }),
    });
    expect(spoofedSummary?.status).toBe(400);

    // 2. Reject > 32 events in a single frame, frameMeta item, or compactFrames.meta item with 400.
    const tooManyEvents = Array.from({ length: 33 }, (_, i) => ({ t: 'note', i }));
    const frameEventsRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.253' },
      body: JSON.stringify({
        version: 1,
        record: {
          ...baseRecord,
          frames: [{ seq: 0, ts: 0, state: { phase: 'playing' }, events: tooManyEvents }],
        },
      }),
    });
    expect(frameEventsRes?.status).toBe(400);

    const validStream = encodeFrameDeltas([emptyState(DEFAULT_RULES)]);
    const frameMetaEventsRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.254' },
      body: JSON.stringify({
        version: 1,
        encoding: 'delta-v1',
        compactFrames: validStream,
        record: {
          ...baseRecord,
          frames: [],
          frameMeta: [{ seq: 0, ts: 0, events: tooManyEvents }],
        },
      }),
    });
    expect(frameMetaEventsRes?.status).toBe(400);

    const wrappedMetaEventsRes = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.255' },
      body: JSON.stringify({
        version: 1,
        encoding: 'delta-v1',
        compactFrames: {
          stream: validStream,
          meta: [{ seq: 0, ts: 0, events: tooManyEvents }],
        },
        record: { ...baseRecord, frames: [] },
      }),
    });
    expect(wrappedMetaEventsRes?.status).toBe(400);

    // 3. Reject unrecognized compactFrames shapes on encoding: 'delta-v1' with 400.
    const badShapes: unknown[] = [
      { bogus: 1 },
      [1],
      { base: { seq: 0 } },
      { v: 2, gz: '' },
      { v: 2, gz: '   ' },
      { v: 2, gz: 'abc', extra: 1 },
      { v: 1, base: {}, deltas: [], extra: 1 },
      { stream: validStream, extra: 1 },
    ];
    for (const [idx, compactFrames] of badShapes.entries()) {
      const res = await callReplays(env, '/replays', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': `203.0.113.${10 + idx}` },
        body: JSON.stringify({
          version: 1,
          encoding: 'delta-v1',
          compactFrames,
          record: { ...baseRecord, frames: [] },
        }),
      });
      expect(res?.status, `expected 400 for ${JSON.stringify(compactFrames)}`).toBe(400);
      const errBody = (await res!.json()) as { error: string };
      expect(errBody.error).toContain('compactFrames');
    }

    // 4. Spoofed frame faan (999999 / MAX_SAFE_INTEGER) and negative/overflowed legacy rows
    //    must clamp to [0, 100] (faan) and [0, 10_000] (handsCount) on both pre-0006 and 0006 DBs.
    vi.setSystemTime(60_010_000);
    const spoofedFrameUpload = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.50' },
      body: JSON.stringify({
        version: 1,
        title: 'Spoofed Frame Faan',
        record: {
          ...baseRecord,
          header: { ...baseRecord.header, handsPlayed: 3 },
          frames: [
            {
              seq: 0,
              ts: 0,
              state: { phase: 'resolved', lastResult: { kind: 'win', faan: 999_999 } },
              events: [{ t: 'won', faan: 9_007_199_254_740_991 }],
            },
          ],
        },
      }),
    });
    expect(spoofedFrameUpload?.status).toBe(201);
    const { id: spoofedId } = (await spoofedFrameUpload!.json()) as { id: string };

    // Newer legitimate 100-faan replay MUST rank ahead of the older spoofed replay under ?sort=faan!
    vi.setSystemTime(60_020_000);
    const legitMaxUpload = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.51' },
      body: JSON.stringify({
        version: 1,
        title: 'Legit Hundred Faan',
        record: {
          ...baseRecord,
          header: { ...baseRecord.header, handsPlayed: 10 },
          frames: [
            {
              seq: 0,
              ts: 0,
              state: { phase: 'resolved', lastResult: { kind: 'win', faan: 100 } },
              events: [{ t: 'won', faan: 100 }],
            },
          ],
        },
      }),
    });
    expect(legitMaxUpload?.status).toBe(201);
    const { id: legitMaxId } = (await legitMaxUpload!.json()) as { id: string };

    // Legacy row seeded directly with spoofed handsPlayed & negative faan.
    const legacySpoofPayload = JSON.stringify({
      version: 1,
      record: {
        ...baseRecord,
        header: { ...baseRecord.header, handsPlayed: 9_007_199_254_740_991 },
        frames: [
          {
            seq: 0,
            ts: 0,
            state: { phase: 'resolved', lastResult: { kind: 'win', faan: -5 } },
            events: [],
          },
        ],
      },
    });
    sqlite
      .prepare(
        'INSERT INTO replays (id, created_at, size_bytes, title, payload, views) VALUES (?, ?, ?, ?, ?, 0)',
      )
      .all(
        'LegacySpf1',
        60_005_000,
        Buffer.byteLength(legacySpoofPayload, 'utf8'),
        'Legacy',
        legacySpoofPayload,
      );

    const pre0006List = cloudReplayListResponseSchema.parse(
      await (await callReplays(env, '/replays?sort=faan'))!.json(),
    );
    expect(pre0006List.replays.map((r) => r.id)).toEqual([legitMaxId, spoofedId, 'LegacySpf1']);
    expect(pre0006List.replays[0]).toMatchObject({ maxFaan: 100, handsCount: 10 });
    expect(pre0006List.replays[1]).toMatchObject({ maxFaan: 100, handsCount: 3 });
    expect(pre0006List.replays[2]).toMatchObject({ maxFaan: 0, handsCount: 10_000 });

    const pre0006Meta = cloudReplayMetaResponseSchema.parse(
      await (await callReplays(env, `/replays/${spoofedId}/meta`))!.json(),
    );
    expect(pre0006Meta.summary).toEqual({ handsCount: 3, maxFaan: 100, mode: 'online' });

    // Verify migrated 0006 DB clamps both new inserts and pre-existing unclamped rows on read & sort.
    const migratedSqlite = new DatabaseSync(':memory:') as SqliteDb;
    try {
      migratedSqlite.exec(SCHEMA_SQL);
      migratedSqlite.exec(DELETE_TOKEN_MIGRATION_SQL);
      migratedSqlite.exec(LIST_COLUMNS_MIGRATION_SQL);
      const migratedEnv = { STATS: createD1Adapter(migratedSqlite) };

      vi.setSystemTime(70_000_000);
      const migSpoof = await callReplays(migratedEnv, '/replays', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '203.0.113.60' },
        body: JSON.stringify({
          version: 1,
          title: 'Migrated Spoofed',
          record: {
            ...baseRecord,
            frames: [
              {
                seq: 0,
                ts: 0,
                state: { phase: 'resolved', lastResult: { kind: 'win', faan: 999_999 } },
                events: [{ t: 'won', faan: 999_999 }],
              },
            ],
          },
        }),
      });
      expect(migSpoof?.status).toBe(201);
      const { id: migSpoofId } = (await migSpoof!.json()) as { id: string };
      const storedRow = migratedSqlite
        .prepare('SELECT hands_count, max_faan FROM replays WHERE id = ?')
        .all(migSpoofId)[0] as { hands_count: number; max_faan: number };
      expect(storedRow).toEqual({ hands_count: 2, max_faan: 100 });

      // Simulate an older pre-fix 0006 row with unclamped materialized columns.
      migratedSqlite
        .prepare(
          'INSERT INTO replays (id, created_at, size_bytes, title, payload, views, hands_count, max_faan, mode) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)',
        )
        .all('PreFix0006', 69_000_000, 2, 'PreFix Row', '{}', 999_999, 999_999, 'online');

      const migList = cloudReplayListResponseSchema.parse(
        await (await callReplays(migratedEnv, '/replays?sort=faan'))!.json(),
      );
      expect(migList.replays.map((r) => r.id)).toEqual([migSpoofId, 'PreFix0006']);
      expect(migList.replays[0]).toMatchObject({ maxFaan: 100, handsCount: 2 });
      expect(migList.replays[1]).toMatchObject({ maxFaan: 100, handsCount: 10_000 });
    } finally {
      migratedSqlite.close();
    }
  });

  it('does not misclassify full replays with spoofed "encoding":"delta-v1" in header fields across GET, HEAD, /raw, and /meta', async () => {
    const baseRecord = sampleReplayEnvelope().record;
    const spoofedImplicit = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.70' },
      body: JSON.stringify({
        version: 1,
        title: 'Spoofed Implicit Full',
        record: {
          ...baseRecord,
          header: {
            encoding: 'delta-v1',
            ...baseRecord.header,
            localDisplayName: '{"encoding":"delta-v1"}',
          },
        },
      }),
    });
    expect(spoofedImplicit?.status).toBe(201);
    const { id: spoofedImplicitId } = (await spoofedImplicit!.json()) as { id: string };

    // Confirm the stored serialized payload preserves `"encoding":"delta-v1"` inside `record.header`.
    const storedRow = sqlite
      .prepare('SELECT payload FROM replays WHERE id = ?')
      .all(spoofedImplicitId)[0] as { payload: string };
    expect(storedRow.payload).toContain('"encoding":"delta-v1"');

    // Also test a legacy/direct row where `"encoding":"delta-v1"` sits inside bytes 1..72 of `record.header`.
    const earlyHeaderPayload = JSON.stringify({
      version: 1,
      record: {
        header: { encoding: 'delta-v1', matchCode: 'ONLINE', joinKind: 'online' },
        frames: [],
        bookmarks: [],
      },
    });
    expect(earlyHeaderPayload.slice(0, 72)).toContain('"encoding":"delta-v1"');
    sqlite
      .prepare(
        'INSERT INTO replays (id, created_at, size_bytes, title, payload, views) VALUES (?, ?, ?, ?, ?, 0)',
      )
      .all(
        'HeaderSpf1',
        Date.now(),
        Buffer.byteLength(earlyHeaderPayload, 'utf8'),
        'Early Header Spoof',
        earlyHeaderPayload,
      );

    const spoofedExplicit = await callReplays(env, '/replays', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.71' },
      body: JSON.stringify({
        version: 1,
        encoding: 'full',
        title: 'Spoofed Explicit Full',
        record: {
          ...baseRecord,
          header: { encoding: 'delta-v1', ...baseRecord.header },
        },
      }),
    });
    expect(spoofedExplicit?.status).toBe(201);
    const { id: spoofedExplicitId } = (await spoofedExplicit!.json()) as { id: string };

    // Decoy prefix where byte 35 is `0` rather than `,` or `}`.
    sqlite
      .prepare(
        'INSERT INTO replays (id, created_at, size_bytes, title, payload, views) VALUES (?, ?, ?, ?, ?, 0)',
      )
      .all(
        'PrefixDec1',
        Date.now(),
        50,
        'Decoy',
        '{"version":1,"encoding":"delta-v10","record":{}}',
      );

    for (const id of [spoofedImplicitId, spoofedExplicitId, 'HeaderSpf1']) {
      for (const path of [`/replays/${id}`, `/replays/${id}/raw`, `/replays/${id}/meta`]) {
        for (const method of ['GET', 'HEAD'] as const) {
          const res = await callReplays(env, path, { method });
          expect(res?.status, `${method} ${path}`).toBe(200);
          expect(res?.headers.get('X-Replay-Encoding'), `${method} ${path}`).toBe('full');
          if (method === 'GET' && path.endsWith('/meta')) {
            const meta = cloudReplayMetaResponseSchema.parse(await res!.json());
            expect(meta.encoding).toBe('full');
          } else if (method === 'GET' && path === `/replays/${id}`) {
            const body = (await res!.json()) as { payload: { encoding?: string } };
            expect(body.payload.encoding ?? 'full').toBe('full');
          }
        }
      }
    }

    const decoyHead = await callReplays(env, '/replays/PrefixDec1', { method: 'HEAD' });
    expect(decoyHead?.status).toBe(200);
    expect(decoyHead?.headers.get('X-Replay-Encoding')).toBe('full');
    const decoyMeta = cloudReplayMetaResponseSchema.parse(
      await (await callReplays(env, '/replays/PrefixDec1/meta'))!.json(),
    );
    expect(decoyMeta.encoding).toBe('full');
  });
});
