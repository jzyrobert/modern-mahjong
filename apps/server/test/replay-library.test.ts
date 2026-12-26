import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type HandleReplaysOptions,
  REPLAY_UPLOAD_DEDUP_MS,
  handleReplays,
  resetReplayRateLimits,
} from '../src/replays.js';
import { handleStats, resetStatsSummaryCache } from '../src/stats.js';
import { MIGRATIONS, type SqliteDb, applyMigrations, d1Over, openDb, startD1 } from './d1.js';
import { TABLE } from './replayTable.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const START = 1_700_000_000_000;

type Handler = typeof handleReplays;
interface Listed {
  replays: { id: string; title: string; handsCount: number | null; maxFaan: number | null }[];
  totalCount: number;
}

/** A replay as an old client sends it: whole frames and no `summary`. */
function envelope(title: string, faan: number | null = null, extra: object = {}): string {
  const won = faan === null ? {} : { lastResult: { kind: 'win', faan } };
  return JSON.stringify({
    version: 1,
    title,
    record: {
      header: {
        matchCode: 'ABCDE',
        joinKind: 'online',
        startedAt: START,
        endedAt: START + 60_000,
        durationMs: 60_000,
        handsPlayed: 2,
        ...TABLE,
      },
      frames: [
        { seq: 0, ts: 0, state: { phase: 'turn' }, events: [] },
        { seq: 1, ts: 900, state: { phase: 'resolved', ...won }, events: [] },
      ],
      bookmarks: [],
    },
    ...extra,
  });
}

/** The same replay as current clients send it, with its list metadata precomputed. */
const compact = (title: string, maxFaan: number) =>
  envelope(title, null, {
    encoding: 'delta-v1',
    summary: { handsCount: 5, maxFaan, mode: 'solo' },
    compactFrames: { v: 1, base: null, deltas: [] },
  });

async function call(
  db: D1Database,
  path: string,
  init: RequestInit & { ip?: string } = {},
  opts: HandleReplaysOptions = {},
  handler: Handler = handleReplays,
): Promise<Response> {
  const { ip = '203.0.113.1', headers, ...rest } = init;
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p) } as never as ExecutionContext;
  const req = new Request(`https://worker.test${path}`, {
    ...rest,
    headers: { ...headers, 'CF-Connecting-IP': ip },
  });
  const res = await handler(req, { STATS: db }, ctx, opts);
  await Promise.all(pending);
  return res!;
}

const upload = (
  db: D1Database,
  body: string,
  ip: string,
  opts?: HandleReplaysOptions,
  handler?: Handler,
) => call(db, '/replays', { method: 'POST', body, ip }, opts, handler);

const list = async (db: D1Database, query = '') =>
  (await (await call(db, `/replays${query}`)).json()) as Listed;

const countRows = (sqlite: SqliteDb) =>
  Number(sqlite.prepare('SELECT COUNT(*) AS n FROM replays').all()[0]!.n);

describe('community replay library', () => {
  let sqlite: SqliteDb;
  let db: D1Database;

  beforeEach(() => {
    vi.useFakeTimers({ now: START, toFake: ['Date'] });
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    resetReplayRateLimits();
    sqlite = openDb();
    db = d1Over(sqlite);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    sqlite.close();
  });

  it('counts every address in an IPv6 /64 as one uploader', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await upload(db, envelope(`Burst ${i}`), `2001:db8:1:2:${i}::${i}`);
      expect(res.status).toBe(201);
    }
    expect((await upload(db, envelope('One more'), '2001:db8:1:2::ffff')).status).toBe(429);
    expect((await upload(db, envelope('Neighbour'), '2001:db8:1:3::1')).status).toBe(201);
  });

  it('gives up only a daily share of a full library, however many clients upload', async () => {
    const opts = { maxRows: 5, maxEvictionsPerDay: 2 };
    for (let i = 0; i < 5; i++) {
      vi.setSystemTime(START + i);
      // Filling free space costs nobody a replay, so it is not limited.
      expect((await upload(db, envelope(`Old ${i}`), `10.0.0.${i}`, opts)).status).toBe(201);
    }

    vi.setSystemTime(START + 2 * DAY_MS);
    const flood: number[] = [];
    for (let i = 0; i < 20; i++) {
      flood.push((await upload(db, envelope(`Flood ${i}`), `10.0.1.${i}`, opts)).status);
    }
    expect(flood.filter((status) => status === 201)).toHaveLength(2);
    expect(flood.filter((status) => status === 429)).toHaveLength(18);
    const titles = (await list(db)).replays.map((r) => r.title);
    expect(titles.filter((title) => title.startsWith('Old'))).toEqual(['Old 4', 'Old 3', 'Old 2']);

    vi.setSystemTime(START + 3 * DAY_MS + 1);
    expect((await upload(db, envelope('Next day'), '10.0.2.1', opts)).status).toBe(201);
    expect(countRows(sqlite)).toBe(5);
  });

  it('keeps one client from using up that daily share alone', async () => {
    sqlite.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60)
      INSERT INTO replays (id, created_at, size_bytes, title, payload)
      SELECT 'Old' || i, ${START - 2 * DAY_MS} + i, 2, 'Old', '{}' FROM n`);
    const opts = { maxRows: 60, maxEvictionsPerDay: 55 };
    const flood: number[] = [];
    for (let i = 0; i < 70; i++) {
      vi.setSystemTime(START + i * 10_000);
      flood.push((await upload(db, envelope(`Flood ${i}`), '10.0.0.1', opts)).status);
    }
    expect(flood.filter((status) => status === 201)).toHaveLength(50);
    expect((await upload(db, envelope('Someone else'), '10.0.0.2', opts)).status).toBe(201);
  });

  it('stores one replay when two isolates receive the same upload at once', async () => {
    const body = envelope('Double click');
    vi.resetModules();
    const other = await import('../src/replays.js');
    const answers = await Promise.all([
      upload(db, body, '198.51.100.7'),
      upload(db, body, '198.51.100.7', undefined, other.handleReplays),
    ]);
    const [created, repeated] = answers.sort((a, b) => b.status - a.status);
    expect([created!.status, repeated!.status]).toEqual([201, 200]);
    const first = (await created!.json()) as { id: string; createdAt: number };
    expect(first).toHaveProperty('deleteToken');
    expect(await repeated!.json()).toEqual({ id: first.id, createdAt: first.createdAt });
    expect(countRows(sqlite)).toBe(1);

    vi.setSystemTime(START + REPLAY_UPLOAD_DEDUP_MS);
    expect((await upload(db, body, '198.51.100.7')).status).toBe(201);
    expect(countRows(sqlite)).toBe(2);
  });

  it('lists, filters and sorts from a covering index, never from payloads', async () => {
    await upload(db, envelope('Big win', 9), '10.0.0.1');
    await upload(db, compact('Small win', 3), '10.0.0.2');
    await upload(db, envelope('No win'), '10.0.0.3');
    sqlite.exec("UPDATE replays SET payload = 'unreadable'");

    const plans: string[] = [];
    const watched = d1Over(sqlite, (sql, params) => {
      const steps = sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params);
      plans.push(steps.map((step) => step.detail).join(' | '));
    });
    const titles = async (query: string) =>
      (await list(watched, query)).replays.map((replay) => replay.title);
    expect(await titles('?sort=faan')).toEqual(['Big win', 'Small win', 'No win']);
    expect((await titles('?minFaan=3')).sort()).toEqual(['Big win', 'Small win']);
    expect(await titles('?mode=solo&sort=views')).toEqual(['Small win']);
    expect(await titles('?q=BIG&minFaan=1&sort=views')).toEqual(['Big win']);
    for (const plan of plans) expect(plan).toMatch(/^SCAN replays USING COVERING INDEX/);
    expect(plans).toHaveLength(8);
  });

  it('gives stored replays the same list metadata after 0006 as before it', async () => {
    sqlite.close();
    sqlite = openDb(5);
    db = d1Over(sqlite);
    await upload(db, envelope('Full win', 9), '10.0.0.1');
    await upload(db, envelope('Full draw'), '10.0.0.2');
    await upload(db, compact('Compact', 6), '10.0.0.3');
    sqlite.exec("INSERT INTO replays VALUES ('Corrupt001', 1, 9, 'Corrupt', '{oops', 0, NULL)");
    const queries = ['', '?sort=faan', '?minFaan=0', '?minFaan=7', '?mode=online', '?mode=solo'];
    const before = await Promise.all(queries.map((query) => list(db, query)));
    expect(before[1]!.replays[0]).toMatchObject({ title: 'Full win', maxFaan: 9, handsCount: 2 });

    applyMigrations(sqlite, MIGRATIONS.slice(5));
    expect(await Promise.all(queries.map((query) => list(db, query)))).toEqual(before);
  });

  it('limits how often one client can query the list', async () => {
    for (let i = 0; i < 60; i++) {
      expect((await call(db, '/replays?sort=faan')).status).toBe(200);
    }
    const limited = await call(db, '/replays?sort=faan');
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect((await call(db, '/replays?sort=faan', { ip: '203.0.113.2' })).status).toBe(200);
  });

  it('reads /replays/:id/meta from 0006 materialized columns in one query without json_extract or json_each', async () => {
    const created = await upload(db, compact('Meta Materialized', 7), '10.0.0.9');
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };

    const seenSql: string[] = [];
    const watched = d1Over(sqlite, (sql) => {
      seenSql.push(sql);
    });
    const metaRes = await call(watched, `/replays/${id}/meta`);
    expect(metaRes.status).toBe(200);
    expect(await metaRes.json()).toMatchObject({
      ok: true,
      id,
      title: 'Meta Materialized',
      encoding: 'delta-v1',
      views: 0,
      summary: { handsCount: 5, maxFaan: 7, mode: 'solo' },
    });
    expect(seenSql).toHaveLength(1);
    expect(seenSql[0]).not.toMatch(/json_valid|json_extract|json_each/i);
  });
});

it('finds a shared replay by its whole title, however long', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  resetReplayRateLimits();
  // Plain SQLite searches with patterns that D1 refuses as too complex.
  const { db, stop } = await startD1();
  try {
    const title = '大四喜字一色'.repeat(20);
    expect((await upload(db, envelope(title), '10.0.0.1')).status).toBe(201);
    const found = await list(db, `?q=${encodeURIComponent(title)}`);
    expect(found.replays?.map((replay) => replay.title)).toEqual([title]);
  } finally {
    await stop();
    vi.restoreAllMocks();
  }
}, 30_000);

describe('D1 routes before every migration is applied', () => {
  it.each(MIGRATIONS.map((file, i) => [file, i + 1] as const))(
    'degrade to unavailable or empty, never to a server error, up to %s',
    async (_file, applied) => {
      const hasTable = applied >= 3;
      const hasDeleteToken = applied >= 4;
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      resetReplayRateLimits();
      resetStatsSummaryCache();
      const { db, stop } = await startD1(applied);
      try {
        const created = await upload(db, envelope('Replay', 4), '10.0.0.1');
        expect(created.status).toBe(hasTable ? 201 : 503);
        const { id = 'AAAAAAAAAA', deleteToken = 'unknown-token' } = (await created.json()) as {
          id?: string;
          deleteToken?: string;
        };
        expect(deleteToken !== 'unknown-token').toBe(hasDeleteToken);

        for (const query of ['', '?sort=views', '?sort=faan&minFaan=4&mode=online&q=rep']) {
          const listed = await call(db, `/replays${query}`);
          expect(listed.status).toBe(200);
          expect(((await listed.json()) as Listed).totalCount).toBe(hasTable ? 1 : 0);
        }
        for (const path of [`/replays/${id}`, `/replays/${id}/raw`, `/replays/${id}/meta`]) {
          for (const method of ['GET', 'HEAD']) {
            const res = await call(db, path, { method });
            expect(res.status, `${method} ${path}`).toBe(hasTable ? 200 : 404);
          }
        }
        const deleted = await call(db, `/replays/${id}`, {
          method: 'DELETE',
          headers: { 'X-Delete-Token': deleteToken },
        });
        expect(deleted.status).toBe(hasDeleteToken ? 200 : 503);
        const summary = new Request('https://worker.test/stats/summary');
        const stats = await handleStats(summary, { STATS: db }, {} as ExecutionContext);
        expect(stats?.status).toBe(200);
        expect(errors).not.toHaveBeenCalled();
      } finally {
        await stop();
        vi.restoreAllMocks();
      }
    },
    30_000,
  );
});
