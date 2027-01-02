import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../migrations');
const SCHEMA_SQL = [
  readFileSync(resolve(MIGRATIONS_DIR, '0001_stats.sql'), 'utf8'),
  readFileSync(resolve(MIGRATIONS_DIR, '0002_stats_indexes.sql'), 'utf8'),
].join('\n');

const createD1Adapter = (sqlite) => ({
  prepare: (sql) => ({ bind: (...params) => ({ sql, params }) }),
  async batch(statements) {
    sqlite.exec('BEGIN');
    try {
      const results = statements.map(({ sql, params }) => ({
        // Node 22.18 `node:sqlite` rejects numbered `?1` placeholders with
        // `column index out of range`; normalize single-param `?1` to `?`
        // so the test adapter works identically across all Node 22.x releases.
        results: sqlite.prepare(sql.replace(/\?1\b/g, '?')).all(...params),
      }));
      sqlite.exec('COMMIT');
      return results;
    } catch (err) {
      sqlite.exec('ROLLBACK');
      throw err;
    }
  },
});

let handleStats;
let resetStatsSummaryCache;

async function callStats(env, path, body, init = {}) {
  const pending = [];
  const ctx = { waitUntil: (p) => pending.push(p), passThroughOnException() {} };
  const req = new Request(
    `https://example.test${path}`,
    body !== undefined
      ? { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), ...init }
      : init,
  );
  if (body !== undefined) req.cf = { country: 'HK' };
  const res = await handleStats(req, env, ctx);
  await Promise.all(pending);
  return res;
}

const postHand = (env, o = {}) =>
  callStats(env, '/stats/event', {
    k: 'handEnd',
    player: 'p0',
    platform: 'web',
    match: 'm0',
    mode: 'online',
    room: 'ROOM1',
    outcome: 'draw',
    discards: 32,
    ...o,
  });

async function postRoomHand(env, base, count = 4) {
  for (let i = 0; i < count; i++) {
    const res = await postHand(env, {
      player: `${base.mode ?? 'online'}-${i}`,
      match: `m-${base.room ?? 'r'}-${i}`,
      ...base,
      ...(typeof base.winner === 'function' ? { winner: base.winner(i) } : {}),
      ...(typeof base.durationMs === 'function' ? { durationMs: base.durationMs(i) } : {}),
    });
    expect(res?.status).toBe(204);
  }
}

async function getSummary(env, days = 30) {
  const res = await callStats(env, `/stats/summary?days=${days}`);
  expect(res?.status).toBe(200);
  return res.json();
}

describe('stats aggregation', () => {
  let env;
  let sqlite;

  beforeEach(async () => {
    vi.resetModules();
    ({ handleStats, resetStatsSummaryCache } = await import('../src/stats.ts'));
    sqlite = new DatabaseSync(':memory:');
    sqlite.exec(SCHEMA_SQL);
    env = { STATS: createD1Adapter(sqlite) };
    return () => sqlite.close();
  });

  it('deduplicates online and LAN hands reported by four clients while keeping raw reports', async () => {
    for (let i = 0; i < 4; i++) {
      await callStats(env, '/stats/event', { k: 'visit', player: `online-${i}`, platform: 'web' });
    }
    await postRoomHand(env, {
      seed: 101,
      handNo: 1,
      outcome: 'win',
      winner: (i) => (i === 0 ? 'me' : 'human'),
      selfDraw: true,
      faan: 3,
      patterns: ['All Pungs', 'Self-Drawn'],
      durationMs: (i) => 60_000 + (i - 1.5) * 100,
    });
    await postRoomHand(env, {
      mode: 'lan',
      platform: 'android',
      room: 'LAN42',
      seed: 202,
      handNo: 2,
      durationMs: 40_000,
      discards: 70,
    });

    const summary = await getSummary(env);
    expect(summary).toMatchObject({
      players: 4,
      newPlayers: 4,
      winBreakdown: { tsumo: 1, ron: 0, draw: 1, total: 2 },
    });
    expect(summary.hands).toEqual(
      expect.arrayContaining([
        {
          mode: 'online',
          reports: 4,
          hands: 1,
          wins: 1,
          selfDraws: 1,
          avgFaan: 3,
          avgDurationMs: 60_000,
          timedHands: 1,
          avgDiscards: 32,
        },
        {
          mode: 'lan',
          reports: 4,
          hands: 1,
          wins: 0,
          selfDraws: 0,
          avgFaan: null,
          avgDurationMs: 40_000,
          timedHands: 1,
          avgDiscards: 70,
        },
      ]),
    );
    expect(summary.faan).toEqual([{ faan: 3, n: 1 }]);
    expect(summary.patterns).toEqual(
      expect.arrayContaining([
        { pattern: 'All Pungs', n: 1 },
        { pattern: 'Self-Drawn', n: 1 },
      ]),
    );
    expect(summary.daily[0]).toMatchObject({ players: 4, matches: 2, hands: 2 });
    expect(summary.countries).toEqual([{ country: 'HK', players: 4, matches: 2, hands: 2 }]);
  });

  it('counts a table as one match, however many play at it or reload', async () => {
    await postRoomHand(env, { room: 'TABLE', seed: 1, handNo: 1 });
    await postRoomHand(env, { room: 'TABLE', seed: 2, handNo: 2 });
    // One player reloads before the next hand ends; another table never finishes one.
    const start = { k: 'handStart', player: 'online-0', platform: 'web', mode: 'online' };
    await callStats(env, '/stats/event', { ...start, match: 'reloaded', room: 'TABLE' });
    await callStats(env, '/stats/event', { ...start, match: 'left-early', room: 'EMPTY' });
    for (const match of ['solo-a', 'solo-b'])
      await postHand(env, { player: 'solo-1', match, mode: 'solo', room: undefined });

    const summary = await getSummary(env);
    expect(summary.modes).toHaveLength(2);
    expect(summary.modes).toEqual(
      expect.arrayContaining([
        { mode: 'online', matches: 2, abandoned: 1, avgHands: 1 },
        { mode: 'solo', matches: 2, abandoned: 0, avgHands: 1 },
      ]),
    );
    expect(summary.daily[0]).toMatchObject({ matches: 4 });
  });

  it('weights scores, patterns, durations (ignoring nulls), and discards once per unique hand alongside solo', async () => {
    await postRoomHand(env, {
      room: 'R99',
      seed: 303,
      outcome: 'win',
      winner: (i) => (i === 0 ? 'me' : 'human'),
      selfDraw: false,
      faan: 3,
      patterns: ['Mixed Suit'],
      durationMs: 60_000,
      discards: 20,
    });
    await postHand(env, {
      player: 'solo-1',
      platform: 'ios',
      match: 'm-solo',
      mode: 'solo',
      room: undefined,
      seed: 404,
      outcome: 'win',
      winner: 'me',
      selfDraw: true,
      faan: 7,
      patterns: ['Mixed Suit', 'All Chows'],
      durationMs: 20_000,
      discards: 40,
    });
    await postHand(env, {
      player: 'solo-1',
      platform: 'ios',
      match: 'm-solo',
      mode: 'solo',
      room: undefined,
      seed: 405,
      discards: 50,
    });

    const summary = await getSummary(env);
    expect(summary.winBreakdown).toEqual({ tsumo: 1, ron: 1, draw: 1, total: 3 });
    expect(summary.hands.find((r) => r.mode === 'solo')).toEqual({
      mode: 'solo',
      reports: 2,
      hands: 2,
      wins: 1,
      selfDraws: 1,
      avgFaan: 7,
      avgDurationMs: 20_000,
      timedHands: 1,
      avgDiscards: 45,
    });
    expect(summary.faan).toEqual([
      { faan: 3, n: 1 },
      { faan: 7, n: 1 },
    ]);
    expect(summary.patterns).toEqual([
      { pattern: 'Mixed Suit', n: 2 },
      { pattern: 'All Chows', n: 1 },
    ]);
    expect(summary.soloOutcomes).toEqual(
      expect.arrayContaining([
        { winner: 'me', selfDraws: 1, n: 1 },
        { winner: 'draw', selfDraws: null, n: 1 },
      ]),
    );
  });

  it('handles missing seed and distinct seeds in the same room without dropping reports', async () => {
    await postRoomHand(env, {
      room: 'NOSEED',
      handNo: 5,
      outcome: 'win',
      winner: 'me',
      selfDraw: false,
      faan: 4,
      patterns: ['Dragon Pong'],
      durationMs: 50_000,
      discards: 28,
    });
    await postRoomHand(env, { room: 'MULTI', seed: 501, durationMs: 30_000, discards: 40 });
    await postRoomHand(env, { room: 'MULTI', seed: 502, durationMs: 30_000, discards: 40 });
    await postHand(env, {
      player: 'neither-0',
      match: 'm-neither',
      mode: 'lan',
      room: 'NEITHER',
      durationMs: 30_000,
      discards: 60,
    });

    const summary = await getSummary(env);
    expect(summary.hands.find((r) => r.mode === 'online')).toMatchObject({
      reports: 12,
      hands: 3,
      wins: 1,
      timedHands: 3,
      avgFaan: 4,
    });
    expect(summary.hands.find((r) => r.mode === 'lan')).toMatchObject({
      reports: 1,
      hands: 1,
      wins: 0,
    });
  });

  it('serves hardened dashboard HTML using timedHands and safe DOM tooltips (no tip.innerHTML)', async () => {
    const res = await callStats(env, '/stats');
    expect(res?.status).toBe(200);
    expect(res?.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    expect(res?.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res?.headers.get('X-Frame-Options')).toBe('DENY');
    expect(res?.headers.get('Referrer-Policy')).toBe('no-referrer');
    const html = await res.text();
    expect(html).toContain('r.avgDurationMs * r.timedHands');
    expect(html).not.toContain('r.avgDurationMs * r.reports');
    expect(html).not.toContain('tip.innerHTML');
    expect(html).toContain('buildReplaysCard');
    expect(html).toContain('Shared replays');
    expect(html).toContain('Shared (last 7d)');
    expect(html).toContain('replaysLast7d');
    expect(html).toContain('Compact (delta-v1)');
    expect(html).toContain('deltaReplays');
    expect(html).toContain('Storage used');
    expect(html).toContain('Avg replay size');
    expect(html).toContain('avgReplayBytes');
    expect(html).toContain('fmtBytes');
    expect(html).toContain('buildWinBreakdownCard');
    expect(html).toContain('Win breakdown');
    expect(html).toContain('Self-draw (Tsumo)');
    expect(html).toContain('Discard win (Ron)');
    expect(html).toContain('Drawn game');
    expect(html).toContain('d.winBreakdown');
  });

  it('includes shared replay totals in /stats/summary with graceful fallback when replays table is absent', async () => {
    // Without 0003_replays.sql applied, /stats/summary still succeeds and returns 0 replay & winBreakdown metrics.
    const fallback = await getSummary(env, 30);
    expect(fallback).toMatchObject({
      totalReplays: 0,
      recentReplays: 0,
      replaysLast7d: 0,
      deltaReplays: 0,
      totalReplayViews: 0,
      totalReplayBytes: 0,
      avgReplayBytes: 0,
      winBreakdown: { tsumo: 0, ron: 0, draw: 0, total: 0 },
    });

    // Apply 0003_replays.sql and seed a recent delta-v1 replay, an older legacy replay, and a corrupt row.
    sqlite.exec(readFileSync(resolve(MIGRATIONS_DIR, '0003_replays.sql'), 'utf8'));
    const now = Date.now();
    sqlite
      .prepare(
        'INSERT INTO replays (id, created_at, size_bytes, title, payload, views) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        'RecentRep1',
        now - 1_000,
        128,
        'Recent',
        JSON.stringify({ version: 1, encoding: 'delta-v1' }),
        5,
      );
    sqlite
      .prepare(
        'INSERT INTO replays (id, created_at, size_bytes, title, payload, views) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run('OldReplay2', now - 15 * 86_400_000, 384, 'Old', '{}', 12);
    sqlite
      .prepare(
        'INSERT INTO replays (id, created_at, size_bytes, title, payload, views) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run('BadJsonRp3', now - 50 * 86_400_000, 16, 'Corrupt', '{not-json', 0);

    // 7d window: recentReplays=1, replaysLast7d=1, avgReplayBytes = Math.round((128 + 384 + 16) / 3) = 176.
    const summary7d = await getSummary(env, 7);
    expect(summary7d).toMatchObject({
      totalReplays: 3,
      recentReplays: 1,
      replaysLast7d: 1,
      deltaReplays: 1,
      totalReplayViews: 17,
      totalReplayBytes: 528,
      avgReplayBytes: 176,
    });

    // 30d window: recentReplays=2 (includes 15d-old row), while replaysLast7d stays strictly 1!
    resetStatsSummaryCache();
    const summary30d = await getSummary(env, 30);
    expect(summary30d).toMatchObject({
      totalReplays: 3,
      recentReplays: 2,
      replaysLast7d: 1,
      deltaReplays: 1,
      avgReplayBytes: 176,
    });

    // HEAD /stats/summary returns 200 with matching ETag and empty body, and 304 on If-None-Match.
    const headRes = await callStats(env, '/stats/summary?days=7', undefined, { method: 'HEAD' });
    expect(headRes.status).toBe(200);
    expect(await headRes.text()).toBe('');
    expect(headRes.headers.get('Cache-Control')).toBe('public, max-age=30');
    const etag = headRes.headers.get('ETag');
    expect(etag).toBeTruthy();
    const head304 = await callStats(env, '/stats/summary?days=7', undefined, {
      method: 'HEAD',
      headers: { 'If-None-Match': etag },
    });
    expect(head304.status).toBe(304);
    expect(await head304.text()).toBe('');
  });

  it('enforces 413 byte limit, 400 validation, 503 missing binding, 500 D1 error handling, and CORS', async () => {
    expect((await callStats({}, '/stats/event', { k: 'visit' })).status).toBe(503);
    expect((await callStats({}, '/stats/summary')).status).toBe(503);
    expect((await callStats(env, '/stats/event', '{not json')).status).toBe(400);
    expect((await callStats(env, '/stats/event', { k: 'unknown' })).status).toBe(400);
    expect((await callStats(env, '/stats/event', 'x'.repeat(5000))).status).toBe(413);
    expect((await callStats(env, '/stats/unknown')).status).toBe(404);

    const opt = await callStats(env, '/stats/event', undefined, { method: 'OPTIONS' });
    expect(opt.status).toBe(200);
    expect(opt.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const brokenEnv = {
      STATS: {
        prepare: () => ({ bind: () => ({}) }),
        batch: async () => {
          throw new Error('D1 unavailable');
        },
      },
    };
    const errRes = await callStats(brokenEnv, '/stats/summary?days=30');
    expect(errRes.status).toBe(500);
    expect(errRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it('snaps arbitrary days values to bounded buckets so cache keys stay bounded', async () => {
    const s1 = await getSummary(env, 29);
    const s2 = await getSummary(env, 31);
    expect(s1.days).toBe(30);
    expect(s2.days).toBe(30);
    const s3 = await getSummary(env, 9999);
    expect(s3.days).toBe(365);
  });

  it('prevents cross-player match counter tampering on ON CONFLICT(id)', async () => {
    await callStats(env, '/stats/event', {
      k: 'handStart',
      player: 'owner',
      platform: 'web',
      match: 'match-1',
      mode: 'solo',
    });
    await callStats(env, '/stats/event', {
      k: 'handStart',
      player: 'attacker',
      platform: 'web',
      match: 'match-1',
      mode: 'solo',
    });
    const row = sqlite
      .prepare('SELECT player, hands_started FROM matches WHERE id = ?')
      .get('match-1');
    expect(row).toEqual({ player: 'owner', hands_started: 1 });
  });

  it('rate-limits POST /stats/event per IP with 429, Retry-After, and CORS', async () => {
    for (let i = 0; i < 60; i++) {
      const ok = await callStats(
        env,
        '/stats/event',
        { k: 'visit', player: `rl-${i}`, platform: 'web' },
        { headers: { 'CF-Connecting-IP': '203.0.113.55' } },
      );
      expect(ok.status).toBe(204);
    }

    const limited = await callStats(
      env,
      '/stats/event',
      { k: 'visit', player: 'rl-over', platform: 'web' },
      { headers: { 'CF-Connecting-IP': '203.0.113.55' } },
    );
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
    expect(limited.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it('serves Cache-Control: public, max-age=30 and ETag on /stats/summary with 304 If-None-Match support', async () => {
    const res1 = await callStats(env, '/stats/summary?days=30');
    expect(res1.status).toBe(200);
    expect(res1.headers.get('Cache-Control')).toBe('public, max-age=30');
    const etag = res1.headers.get('ETag');
    expect(etag).toMatch(/^"stats-30-[0-9a-f]{16}"$/);
    expect(res1.headers.get('Access-Control-Expose-Headers')).toContain('ETag');

    const res304 = await callStats(env, '/stats/summary?days=30', undefined, {
      headers: { 'If-None-Match': etag },
    });
    expect(res304.status).toBe(304);
    expect(res304.headers.get('ETag')).toBe(etag);
    expect(res304.headers.get('Cache-Control')).toBe('public, max-age=30');
    expect(await res304.text()).toBe('');
  });

  it('counts delta-v1 replays in /stats/summary via canonical prefix without json_valid/json_extract and ignores spoofed headers', async () => {
    sqlite.exec(readFileSync(resolve(MIGRATIONS_DIR, '0003_replays.sql'), 'utf8'));
    const now = Date.now();
    sqlite
      .prepare(
        'INSERT INTO replays (id, created_at, size_bytes, title, payload, views) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        'DeltaPref1',
        now,
        200,
        'Delta',
        JSON.stringify({ version: 1, encoding: 'delta-v1', record: { header: {} } }),
        1,
      );
    sqlite
      .prepare(
        'INSERT INTO replays (id, created_at, size_bytes, title, payload, views) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        'FullPref02',
        now,
        300,
        'Full',
        JSON.stringify({
          version: 1,
          record: { header: { encoding: 'delta-v1', matchCode: 'ABCDE' } },
        }),
        2,
      );
    sqlite
      .prepare(
        'INSERT INTO replays (id, created_at, size_bytes, title, payload, views) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run('DecoyPref3', now, 120, 'Decoy', '{"version":1,"encoding":"delta-v10","record":{}}', 0);

    const seenSql = [];
    const spyingEnv = {
      STATS: {
        prepare: (sql) => {
          seenSql.push(sql);
          return env.STATS.prepare(sql);
        },
        batch: (stmts) => env.STATS.batch(stmts),
      },
    };
    resetStatsSummaryCache();
    const summary = await getSummary(spyingEnv, 7);
    expect(summary).toMatchObject({ totalReplays: 3, deltaReplays: 1 });
    const replayQuery = seenSql.find((q) => q.includes('FROM replays'));
    expect(replayQuery).toBeDefined();
    expect(replayQuery).toContain(
      `SUBSTR(payload, 1, 35) IN ('{"version":1,"encoding":"delta-v1",', '{"version":1,"encoding":"delta-v1"}')`,
    );
    expect(replayQuery).not.toMatch(/json_valid|json_extract/i);

    // Spoofed full replay alone reports deltaReplays === 0.
    sqlite.exec("DELETE FROM replays WHERE id = 'DeltaPref1'");
    resetStatsSummaryCache();
    const spoofOnly = await getSummary(spyingEnv, 7);
    expect(spoofOnly).toMatchObject({ totalReplays: 2, deltaReplays: 0 });
  });

  it('scopes COUNTED_MATCHES server dedup to +/-1 day so reused room codes count across separate days', async () => {
    vi.useFakeTimers({ now: Date.parse('2027-01-06T12:00:00Z'), toFake: ['Date'] });
    try {
      const insertMatch = (id, player, mode, room, day, country, handsFinished = 4) => {
        const ts = Date.parse(`${day}T12:00:00Z`);
        sqlite
          .prepare(
            `INSERT INTO matches
               (id, player, mode, room, humans, bots, bot_kinds, platform,
                country, region, city, continent, day, started_at, last_at,
                hands_started, hands_finished)
             VALUES (?, ?, ?, ?, 4, 0, NULL, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            player,
            mode,
            room,
            player === 'server' ? 'server' : 'web',
            country,
            day,
            ts,
            ts + 60_000,
            handsFinished,
            handsFinished,
          );
      };

      // Reused room code `HOUSE`: client beacon on Day 1, server-only on Day 5 -> MUST count BOTH (2).
      insertMatch('c-house-d1', 'p1', 'online', 'HOUSE', '2027-01-01', 'HK');
      insertMatch('srv:house-d5', 'server', 'online', 'HOUSE', '2027-01-05', null);

      // Same-day client + server for `SAME` -> MUST dedup to 1.
      insertMatch('c-same-d1', 'p2', 'online', 'SAME', '2027-01-01', 'HK');
      insertMatch('srv:same-d1', 'server', 'online', 'SAME', '2027-01-01', null);

      // Adjacent-day (+1 day) client + server for `CROSS` -> MUST dedup to 1.
      insertMatch('c-cross-d1', 'p3', 'online', 'CROSS', '2027-01-01', 'HK');
      insertMatch('srv:cross-d2', 'server', 'online', 'CROSS', '2027-01-02', null);

      // Reverse adjacent-day (-1 day) client + server for `REV` -> MUST dedup to 1.
      insertMatch('c-rev-d2', 'p4', 'online', 'REV', '2027-01-02', 'HK');
      insertMatch('srv:rev-d1', 'server', 'online', 'REV', '2027-01-01', null);

      // 2-day gap (`GAP2`) is outside +/-1 day -> MUST count BOTH (2).
      insertMatch('c-gap-d1', 'p5', 'online', 'GAP2', '2027-01-01', 'HK');
      insertMatch('srv:gap-d3', 'server', 'online', 'GAP2', '2027-01-03', null);

      const summary = await getSummary(env, 30);
      expect(summary.modes).toEqual([{ mode: 'online', matches: 7, abandoned: 0, avgHands: 4 }]);
      const byDay = Object.fromEntries(summary.daily.map((d) => [d.day, d.matches]));
      expect(byDay).toEqual({
        '2027-01-01': 4, // HOUSE (c), SAME (c), CROSS (c), GAP2 (c)
        '2027-01-02': 1, // REV (c)
        '2027-01-03': 1, // GAP2 (srv)
        '2027-01-05': 1, // HOUSE (srv)
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('supports STATS_DB-only D1 binding parity across stats endpoints (including unmigrated replays)', async () => {
    const dbOnlyEnv = { STATS_DB: createD1Adapter(sqlite) };
    const visitRes = await callStats(dbOnlyEnv, '/stats/event', {
      k: 'visit',
      player: 'legacy-db-player',
      platform: 'web',
    });
    expect(visitRes.status).toBe(204);

    const handRes = await postHand(dbOnlyEnv, {
      player: 'legacy-db-player',
      match: 'm-legacy-db',
      mode: 'solo',
      room: undefined,
      outcome: 'win',
      winner: 'me',
      selfDraw: true,
      faan: 3,
      discards: 24,
    });
    expect(handRes.status).toBe(204);

    const summary = await getSummary(dbOnlyEnv, 30);
    expect(summary).toMatchObject({
      players: 1,
      newPlayers: 1,
      totalReplays: 0,
      winBreakdown: { tsumo: 1, ron: 0, draw: 0, total: 1 },
    });

    const headRes = await callStats(dbOnlyEnv, '/stats/summary?days=30', undefined, {
      method: 'HEAD',
    });
    expect(headRes.status).toBe(200);
    expect(await headRes.text()).toBe('');
    expect(headRes.headers.get('ETag')).toMatch(/^"stats-30-[0-9a-f]{16}"$/);

    // When both bindings are present, STATS takes precedence over STATS_DB.
    const otherSqlite = new DatabaseSync(':memory:');
    try {
      otherSqlite.exec(SCHEMA_SQL);
      resetStatsSummaryCache();
      const bothEnv = {
        STATS: createD1Adapter(otherSqlite),
        STATS_DB: dbOnlyEnv.STATS_DB,
      };
      const preferred = await getSummary(bothEnv, 30);
      expect(preferred.players).toBe(0);
    } finally {
      otherSqlite.close();
    }
  });

  const event = (k, player, o = {}) => ({
    k,
    player,
    platform: 'web',
    ...(k === 'visit' ? {} : { match: `m-${player}`, mode: 'solo' }),
    ...o,
  });
  const addFunnel = () =>
    sqlite.exec(readFileSync(resolve(MIGRATIONS_DIR, '0008_funnel.sql'), 'utf8'));

  it('counts how far each player got, once, and by the furthest step', async () => {
    addFunnel();
    const send = (e) => callStats(env, '/stats/event', e);
    const table = (player, o) => event('progress', player, { step: 'table', ...o });
    const discard = (player, o) => event('progress', player, { step: 'discard', ...o });
    await send(event('visit', 'looked'));
    await send(event('visit', 'waited'));
    await send(table('waited'));
    await send(event('visit', 'dealt'));
    await send(table('dealt'));
    await send(event('handStart', 'dealt'));
    await send(event('visit', 'finished'));
    for (const room of ['AAAAA', 'BBBBB']) {
      const online = { mode: 'online', room, match: `m-${room}` };
      await send(table('finished', online));
      await send(event('handStart', 'finished', online));
      await send(discard('finished', online));
      await send(event('handEnd', 'finished', { ...online, outcome: 'draw' }));
    }
    // Back in a match that was already running: the earlier steps were on another day.
    await send(event('visit', 'returned'));
    await send(discard('returned'));
    await send(event('visit', 'learner'));
    await send(event('tutorial', 'learner', { mode: 'tutorial', room: 'basics' }));

    const summary = await getSummary(env);
    expect(summary.funnel).toEqual({
      since: new Date().toISOString().slice(0, 10),
      steps: [
        { step: 'visit', players: 6, solo: null, online: null },
        { step: 'table', players: 4, solo: 3, online: 1 },
        { step: 'deal', players: 3, solo: 2, online: 1 },
        { step: 'discard', players: 2, solo: 1, online: 1 },
        { step: 'hand', players: 1, solo: 0, online: 1 },
      ],
      lessons: 1,
      filteredVisitors: 0,
    });
    // A waiting room is not a match, and neither step is a second one.
    expect(summary.modes.map((m) => [m.mode, m.matches])).toEqual([
      ['online', 2],
      ['solo', 1],
    ]);
  });

  it('leaves data centres and bot browsers out, and says how many', async () => {
    addFunnel();
    const from = async (player, cf, agent, e = event('visit', player)) => {
      const pending = [];
      const req = new Request('https://example.test/stats/event', {
        method: 'POST',
        body: JSON.stringify(e),
        headers: agent ? { 'User-Agent': agent } : {},
      });
      req.cf = { country: 'US', city: 'Boydton', ...cf };
      const ctx = { waitUntil: (p) => pending.push(p), passThroughOnException() {} };
      expect((await handleStats(req, env, ctx)).status).toBe(204);
      await Promise.all(pending);
    };
    await from('azure', { asn: 8075 });
    await from('azure', { asn: 8075 }, undefined, event('handStart', 'azure'));
    await from('headless', { asn: 7018 }, 'Mozilla/5.0 (X11; Linux) HeadlessChrome/151.0.0.0');
    await from('crawler', {}, 'Mozilla/5.0 (compatible; Googlebot/2.1)');
    await from(
      'phone',
      { asn: 7018 },
      'Mozilla/5.0 (Linux; Android 14; CUBOT KINGKONG) Chrome/151',
    );

    const summary = await getSummary(env);
    expect(summary.players).toBe(1);
    expect(summary.modes).toEqual([]);
    expect(summary.cities).toEqual([{ city: 'Boydton', country: 'US', n: 1 }]);
    expect(summary.funnel.steps[0].players).toBe(1);
    expect(summary.funnel.filteredVisitors).toBe(3);
  });

  it('keeps recording the rest before 0008_funnel.sql is applied', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await callStats(env, '/stats/event', event('visit', 'early'));
    await callStats(env, '/stats/event', event('progress', 'early', { step: 'table' }));
    await callStats(env, '/stats/event', event('handStart', 'early'));
    const summary = await getSummary(env);
    expect(summary).toMatchObject({ players: 1, funnel: null });
    expect(summary.modes).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('shows nothing from the days when our own CI was counted', async () => {
    const visit = sqlite.prepare('INSERT INTO visits (day, player, ts) VALUES (?, ?, 0)');
    visit.run('2026-12-27', 'ci');
    visit.run('2026-12-28', 'person');
    const summary = await getSummary(env, 365);
    expect(summary).toMatchObject({ since: '2026-12-28', players: 1, newPlayers: 1 });
  });
});
