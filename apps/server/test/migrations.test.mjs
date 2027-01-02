import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('partyserver', () => {
  class MockServer {
    ctx;
    env;
    name = '';
    constructor(ctx, env) {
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
  return { Server: MockServer, routePartykitRequest: async () => null };
});

import worker, { resetHealthCheckRateLimits } from '../src/index.ts';
import { MatchRoom } from '../src/MatchRoom.ts';
import { handleReplays, resetReplayRateLimits } from '../src/replays.ts';
import { TABLE } from './replayTable.ts';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../migrations');

function createD1Adapter(sqlite) {
  return {
    prepare: (sql) => ({ bind: (...params) => ({ sql, params }) }),
    async batch(statements) {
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
  };
}

function makeCtx() {
  const pending = [];
  return {
    ctx: {
      waitUntil: (p) => pending.push(p),
      passThroughOnException() {},
    },
    flush: () => Promise.all(pending),
  };
}

function mountRoom(code, db) {
  const map = new Map();
  const conns = new Map();
  const storage = {
    async get(k) {
      return map.get(k);
    },
    async put(k, v) {
      map.set(k, v);
    },
    async delete(k) {
      return map.delete(k);
    },
    async deleteAll() {
      map.clear();
    },
    async setAlarm() {},
    async deleteAlarm() {},
  };
  const ctx = {
    id: { toString: () => code },
    storage,
    getWebSockets: () => [],
    waitUntil: () => undefined,
  };
  const env = { STATS: db };
  const room = new MatchRoom(ctx, env);
  Object.defineProperty(room, 'name', { value: code, configurable: true });
  Object.defineProperty(room, 'ctx', { value: ctx, configurable: true });
  Object.defineProperty(room, 'env', { value: env, configurable: true });
  Object.defineProperty(room, 'getConnection', {
    value: (id) => conns.get(id),
    configurable: true,
  });
  Object.defineProperty(room, 'getConnections', {
    value: () => conns.values(),
    configurable: true,
  });
  Object.defineProperty(room, 'broadcast', { value: () => undefined, configurable: true });
  return {
    room,
    map,
    addConn(id, initialState = null) {
      const c = {
        id,
        state: initialState,
        send() {},
        close() {},
        setState(next) {
          this.state = next;
        },
      };
      conns.set(id, c);
      return c;
    },
  };
}

describe('D1 SQL migrations parity', () => {
  let sqlite;
  let db;
  let handleStats;
  let pruneOldStats;
  let resetStatsSummaryCache;

  beforeEach(async () => {
    vi.resetModules();
    resetReplayRateLimits();
    ({ handleStats, pruneOldStats, resetStatsSummaryCache } = await import('../src/stats.ts'));
    sqlite = new DatabaseSync(':memory:');
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    expect(files).toEqual([
      '0001_stats.sql',
      '0002_stats_indexes.sql',
      '0003_replays.sql',
      '0004_replay_delete_token.sql',
      '0005_replays_indexes.sql',
      '0006_replay_list_columns.sql',
      '0007_hands_match_id_index.sql',
      '0008_funnel.sql',
    ]);
    for (const file of files) {
      sqlite.exec(readFileSync(resolve(MIGRATIONS_DIR, file), 'utf8'));
    }
    db = createD1Adapter(sqlite);
    return () => sqlite.close();
  });

  it('applies all migrations cleanly (with IF NOT EXISTS DDL idempotent) and runs stats.ts, replays.ts, and MatchRoom queries end-to-end', async () => {
    // Re-applying IF NOT EXISTS DDL migrations remains idempotent; ALTER TABLE ADD COLUMN
    // migrations (e.g. 0004_replay_delete_token.sql) run once via D1's migration tracker.
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of files) {
      const sql = readFileSync(resolve(MIGRATIONS_DIR, file), 'utf8');
      if (/\bALTER\s+TABLE\b/i.test(sql)) continue;
      expect(() => sqlite.exec(sql)).not.toThrow();
    }

    const replayCols = sqlite
      .prepare('PRAGMA table_info(replays)')
      .all()
      .map((r) => r.name);
    expect(replayCols).toContain('delete_token_hash');

    const replayIndexes = sqlite
      .prepare('PRAGMA index_list(replays)')
      .all()
      .map((r) => r.name);
    expect(replayIndexes).toEqual(
      expect.arrayContaining(['idx_replays_created_at', 'idx_replays_views']),
    );
    const createdPlan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT id FROM replays ORDER BY created_at DESC, id DESC LIMIT 20',
      )
      .all()
      .map((r) => String(r.detail))
      .join(' ');
    expect(createdPlan).toContain('idx_replays_created_at');
    const viewsPlan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT id FROM replays ORDER BY views DESC, created_at DESC, id DESC LIMIT 20',
      )
      .all()
      .map((r) => String(r.detail))
      .join(' ');
    expect(viewsPlan).toContain('idx_replays_views');

    const tables = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((r) => r.name);
    expect(tables).toEqual(expect.arrayContaining(['hands', 'matches', 'replays', 'visits']));

    const env = { STATS: db };

    // 1. Exercise stats.ts ingest (`visit`, `tutorial`, `handStart`, `handEnd`).
    const statsEvents = [
      { k: 'visit', player: 'mig-p1', platform: 'web' },
      {
        k: 'tutorial',
        player: 'mig-p1',
        platform: 'web',
        match: 'tut-1',
        mode: 'tutorial',
        room: 'basics',
      },
      {
        k: 'handStart',
        player: 'mig-p1',
        platform: 'web',
        match: 'solo-1',
        mode: 'solo',
        humans: 1,
        bots: 3,
      },
      {
        k: 'handEnd',
        player: 'mig-p1',
        platform: 'web',
        match: 'solo-1',
        mode: 'solo',
        seed: 7,
        handNo: 1,
        outcome: 'win',
        winner: 'me',
        selfDraw: true,
        faan: 4,
        patterns: ['All Pungs', 'Self-Drawn'],
        durationMs: 45_000,
        discards: 26,
      },
    ];
    for (const evt of statsEvents) {
      const { ctx, flush } = makeCtx();
      const req = new Request('https://worker.test/stats/event', {
        method: 'POST',
        body: JSON.stringify(evt),
      });
      req.cf = { country: 'HK', city: 'Hong Kong' };
      const res = await handleStats(req, env, ctx);
      await flush();
      expect(res?.status).toBe(204);
    }

    // 2. Exercise replays.ts upload, fetch (+view increment), ETag 304, and sorted search list.
    const replayPayload = {
      version: 1,
      title: 'Migration Parity Replay',
      record: {
        header: {
          matchCode: 'MIGR1',
          joinKind: 'online',
          startedAt: 1_700_000_000_000,
          endedAt: 1_700_000_030_000,
          durationMs: 30_000,
          handsPlayed: 1,
          ...TABLE,
        },
        frames: [
          {
            seq: 0,
            ts: 0,
            state: { phase: 'resolved', lastResult: { kind: 'win', faan: 6 } },
            events: [{ t: 'won', faan: 6 }],
          },
        ],
        bookmarks: [],
      },
    };
    const { ctx: c1, flush: f1 } = makeCtx();
    const createRes = await handleReplays(
      new Request('https://worker.test/replays', {
        method: 'POST',
        body: JSON.stringify(replayPayload),
      }),
      env,
      c1,
    );
    await f1();
    expect(createRes?.status).toBe(201);
    const { id: replayId } = await createRes.json();

    const { ctx: c2, flush: f2 } = makeCtx();
    const getRes = await handleReplays(
      new Request(`https://worker.test/replays/${replayId}`),
      env,
      c2,
    );
    await f2();
    expect(getRes?.status).toBe(200);
    expect(getRes?.headers.get('ETag')).toBe(`"replay-${replayId}-v1"`);

    const { ctx: c3, flush: f3 } = makeCtx();
    const listRes = await handleReplays(
      new Request('https://worker.test/replays?sort=views&q=parity&mode=online&minFaan=6'),
      env,
      c3,
    );
    await f3();
    expect(listRes?.status).toBe(200);
    const listed = await listRes.json();
    expect(listed.replays).toHaveLength(1);
    expect(listed.replays[0]).toMatchObject({
      id: replayId,
      views: 1,
      handsCount: 1,
      maxFaan: 6,
      mode: 'online',
    });

    const { ctx: c3b, flush: f3b } = makeCtx();
    const missRes = await handleReplays(
      new Request('https://worker.test/replays?mode=solo&minFaan=6'),
      env,
      c3b,
    );
    await f3b();
    expect(missRes?.status).toBe(200);
    expect((await missRes.json()).replays).toHaveLength(0);

    const { ctx: c3c, flush: f3c } = makeCtx();
    const badFilter = await handleReplays(
      new Request('https://worker.test/replays?minFaan=999'),
      env,
      c3c,
    );
    await f3c();
    expect(badFilter?.status).toBe(400);

    // Portable raw download -> direct re-upload round-trip on real SQLite.
    const { ctx: cRaw, flush: fRaw } = makeCtx();
    const rawRes = await handleReplays(
      new Request(`https://worker.test/replays/${replayId}/raw`),
      env,
      cRaw,
    );
    await fRaw();
    expect(rawRes?.status).toBe(200);
    const rawJson = await rawRes.text();
    const { ctx: cReup, flush: fReup } = makeCtx();
    const reupRes = await handleReplays(
      new Request('https://worker.test/replays', { method: 'POST', body: rawJson }),
      env,
      cReup,
    );
    await fReup();
    expect(reupRes?.status).toBe(201);
    const { id: reupId, deleteToken: reupDeleteToken } = await reupRes.json();
    expect(reupId).not.toBe(replayId);
    expect(typeof reupDeleteToken).toBe('string');
    // Verify 0004_replay_delete_token.sql authenticated DELETE works on real SQLite (403 wrong token -> 200 valid token).
    const { ctx: cBadDel, flush: fBadDel } = makeCtx();
    const badDelRes = await handleReplays(
      new Request(`https://worker.test/replays/${reupId}`, {
        method: 'DELETE',
        headers: { 'X-Delete-Token': 'wrong-token-for-migration-check' },
      }),
      env,
      cBadDel,
    );
    await fBadDel();
    expect(badDelRes?.status).toBe(403);

    const { ctx: cDel, flush: fDel } = makeCtx();
    const delRes = await handleReplays(
      new Request(`https://worker.test/replays/${reupId}`, {
        method: 'DELETE',
        headers: { 'X-Delete-Token': reupDeleteToken },
      }),
      env,
      cDel,
    );
    await fDel();
    expect(delRes?.status).toBe(200);
    expect(await delRes.json()).toEqual({ ok: true, id: reupId, deleted: true });

    // 2b. Compact delta-v1 replay with summary: verifies D1 COALESCE extraction & filter parity on real SQLite.
    const deltaReplayPayload = {
      version: 1,
      title: 'Migration Parity Compact Delta',
      encoding: 'delta-v1',
      summary: { handsCount: 3, maxFaan: 8, mode: 'online' },
      compactFrames: { v: 1, base: null, deltas: [] },
      record: {
        header: {
          matchCode: 'MIGR2',
          joinKind: 'online',
          startedAt: 1_700_000_000_000,
          endedAt: 1_700_000_050_000,
          durationMs: 50_000,
          handsPlayed: 3,
          ...TABLE,
        },
        frames: [],
        bookmarks: [],
      },
    };
    const { ctx: cDeltaPost, flush: fDeltaPost } = makeCtx();
    const deltaCreateRes = await handleReplays(
      new Request('https://worker.test/replays', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '198.51.100.55' },
        body: JSON.stringify(deltaReplayPayload),
      }),
      env,
      cDeltaPost,
    );
    await fDeltaPost();
    expect(deltaCreateRes?.status).toBe(201);
    const { id: deltaId } = await deltaCreateRes.json();

    const { ctx: cDeltaList, flush: fDeltaList } = makeCtx();
    const deltaListRes = await handleReplays(
      new Request('https://worker.test/replays?mode=online&minFaan=6'),
      env,
      cDeltaList,
    );
    await fDeltaList();
    expect(deltaListRes?.status).toBe(200);
    const deltaListed = await deltaListRes.json();
    expect(deltaListed.replays).toHaveLength(2);
    expect(deltaListed.totalCount).toBe(2);
    expect(deltaListed.hasMore).toBe(false);
    expect(deltaListed.replays.find((r) => r.id === deltaId)).toMatchObject({
      id: deltaId,
      handsCount: 3,
      maxFaan: 8,
      mode: 'online',
    });

    // Multi-page pagination check on real SQLite (`limit=1&offset=0` -> `hasMore: true`, `offset=1` -> `hasMore: false`, `offset=5` -> empty).
    const { ctx: cPage1, flush: fPage1 } = makeCtx();
    const page1Res = await handleReplays(
      new Request('https://worker.test/replays?mode=online&minFaan=6&limit=1&offset=0'),
      env,
      cPage1,
    );
    await fPage1();
    expect(page1Res?.status).toBe(200);
    expect(await page1Res.json()).toMatchObject({ totalCount: 2, hasMore: true });

    const { ctx: cPage3, flush: fPage3 } = makeCtx();
    const page3Res = await handleReplays(
      new Request('https://worker.test/replays?mode=online&minFaan=6&limit=1&offset=5'),
      env,
      cPage3,
    );
    await fPage3();
    expect(page3Res?.status).toBe(200);
    expect(await page3Res.json()).toEqual({ replays: [], totalCount: 2, hasMore: false });
    expect(deltaListed.replays.find((r) => r.id === replayId)).toMatchObject({
      id: replayId,
      handsCount: 1,
      maxFaan: 6,
      mode: 'online',
    });

    const { ctx: cDeltaGet, flush: fDeltaGet } = makeCtx();
    const deltaGetRes = await handleReplays(
      new Request(`https://worker.test/replays/${deltaId}`),
      env,
      cDeltaGet,
    );
    await fDeltaGet();
    expect(deltaGetRes?.status).toBe(200);
    const deltaFetched = await deltaGetRes.json();
    expect(deltaFetched.payload.encoding).toBe('delta-v1');
    expect(deltaFetched.payload.summary).toEqual({ handsCount: 3, maxFaan: 8, mode: 'online' });
    expect(deltaFetched.payload.compactFrames).toEqual(deltaReplayPayload.compactFrames);

    // 2c. Highest-faan sort (`?sort=faan`) and lightweight `GET`/`HEAD /replays/:id/meta` on real SQLite.
    const { ctx: cFaanSort, flush: fFaanSort } = makeCtx();
    const faanSortRes = await handleReplays(
      new Request('https://worker.test/replays?sort=faan'),
      env,
      cFaanSort,
    );
    await fFaanSort();
    expect(faanSortRes?.status).toBe(200);
    const faanSorted = await faanSortRes.json();
    expect(faanSorted.replays.map((r) => r.id)).toEqual([deltaId, replayId]);

    const { ctx: cMeta, flush: fMeta } = makeCtx();
    const metaRes = await handleReplays(
      new Request(`https://worker.test/replays/${deltaId}/meta`),
      env,
      cMeta,
    );
    await fMeta();
    expect(metaRes?.status).toBe(200);
    expect(metaRes?.headers.get('X-Replay-Encoding')).toBe('delta-v1');
    expect(metaRes?.headers.get('Cache-Control')).toBe('public, max-age=30');
    const metaEtag = metaRes?.headers.get('ETag');
    expect(metaEtag).toBe(`"replay-${deltaId}-meta-1-v1"`);
    expect(await metaRes.json()).toMatchObject({
      ok: true,
      id: deltaId,
      views: 1,
      encoding: 'delta-v1',
      summary: { handsCount: 3, maxFaan: 8, mode: 'online' },
    });

    const { ctx: cMeta304, flush: fMeta304 } = makeCtx();
    const meta304Res = await handleReplays(
      new Request(`https://worker.test/replays/${deltaId}/meta`, {
        method: 'HEAD',
        headers: { 'If-None-Match': metaEtag },
      }),
      env,
      cMeta304,
    );
    await fMeta304();
    expect(meta304Res?.status).toBe(304);

    // 3. Exercise MatchRoom authoritative hand + structured East match-complete D1 writes.
    const { room, map, addConn } = mountRoom('MIGR1', db);
    const host = addConn('cHost');
    await room.onMessage(
      host,
      JSON.stringify({ t: 'hello', playerId: 'pHost', displayName: 'Host', matchCode: 'MIGR1' }),
    );
    for (const seat of [1, 2, 3]) {
      await room.onMessage(host, JSON.stringify({ t: 'seatBot', seat, kind: 'passive' }));
    }
    await room.onMessage(
      host,
      JSON.stringify({
        t: 'action',
        action: { t: 'setRules', rules: { matchLength: 'east', faanMin: 0 } },
      }),
    );
    await room.onMessage(
      host,
      JSON.stringify({ t: 'action', action: { t: 'startHand', seed: 12, dealer: 0 } }),
    );
    const snap = map.get('session-snapshot');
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
        ...snap.state.hands,
        0: [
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
        ],
      },
    };
    map.set('session-snapshot', snap);
    const woken = mountRoom('MIGR1', db);
    woken.map.set('session-snapshot', snap);
    const hostWake = woken.addConn('cHost', { playerId: 'pHost', spectate: false });
    await woken.room.onStart();
    await woken.room.onMessage(
      hostWake,
      JSON.stringify({ t: 'action', action: { t: 'declareWin', seat: 0, selfDraw: true } }),
    );

    // 4. Exercise stats.ts summary across ALL tables (visits, matches, hands, replays).
    const { ctx: c4, flush: f4 } = makeCtx();
    const summaryRes = await handleStats(
      new Request('https://worker.test/stats/summary?days=30'),
      env,
      c4,
    );
    await f4();
    expect(summaryRes?.status).toBe(200);
    const summary = await summaryRes.json();
    expect(summary).toMatchObject({
      players: 1,
      newPlayers: 1,
      totalReplays: 2,
      recentReplays: 2,
      replaysLast7d: 2,
      deltaReplays: 1,
      totalReplayViews: 2,
      winBreakdown: { tsumo: 2, ron: 0, draw: 0, total: 2 },
    });
    expect(summary.totalReplayBytes).toBeGreaterThan(0);
    expect(summary.avgReplayBytes).toBe(Math.round(summary.totalReplayBytes / 2));
    expect(summary.modes.some((m) => m.mode === 'online')).toBe(true);
    expect(summary.hands.some((h) => h.mode === 'online' && h.wins === 1)).toBe(true);

    // 4b. MatchRoom's own record of that match stops counting once a player's client reports it too.
    const { publicHandSeed } = woken.map.get('session-snapshot');
    const online = { player: 'mig-p1', platform: 'web', match: 'online-1', mode: 'online' };
    for (const evt of [
      { k: 'handStart', ...online, room: 'MIGR1' },
      { k: 'handEnd', ...online, room: 'MIGR1', seed: publicHandSeed, handNo: 4, outcome: 'win' },
    ]) {
      const { ctx, flush } = makeCtx();
      const req = new Request('https://worker.test/stats/event', {
        method: 'POST',
        body: JSON.stringify(evt),
      });
      req.cf = { country: 'HK' };
      await handleStats(req, env, ctx);
      await flush();
    }
    resetStatsSummaryCache();
    const reportedRes = await handleStats(
      new Request('https://worker.test/stats/summary?days=30'),
      env,
      makeCtx().ctx,
    );
    const reported = await reportedRes.json();
    expect(reported.modes.find((m) => m.mode === 'online')).toMatchObject({ matches: 1 });
    expect(reported.hands.find((h) => h.mode === 'online').hands).toBe(1);
    // One solo and one online match of one hand each, all played from Hong Kong.
    expect(reported.countries).toEqual([{ country: 'HK', players: 1, matches: 2, hands: 2 }]);
    expect(reported.daily).toEqual([expect.objectContaining({ matches: 2, hands: 2 })]);

    // A match belongs to the day its players started it, not to the one MatchRoom recorded its end.
    sqlite
      .prepare('UPDATE matches SET day = ? WHERE id = ?')
      .run(new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), 'online-1');
    const todayRes = await handleStats(
      new Request('https://worker.test/stats/summary?days=1'),
      env,
      makeCtx().ctx,
    );
    expect((await todayRes.json()).modes.map((m) => m.mode)).toEqual(['solo']);

    // 5. Exercise pruneOldStats retention cleanup across visits, hands, matches, and replays.
    const nowMs = Date.now();
    const oldDay = new Date(nowMs - 400 * 86_400_000).toISOString().slice(0, 10);
    const oldTs = nowMs - 400 * 86_400_000;
    const oldReplayTs = nowMs - 100 * 86_400_000;
    sqlite
      .prepare('INSERT INTO visits (day, player, ts, platform) VALUES (?, ?, ?, ?)')
      .run(oldDay, 'ancient-p', oldTs, 'web');
    sqlite
      .prepare(
        'INSERT INTO matches (id, player, mode, day, started_at, last_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run('ancient-m', 'ancient-p', 'solo', oldDay, oldTs, oldTs);
    sqlite
      .prepare('INSERT INTO hands (match_id, day, ts, mode, outcome) VALUES (?, ?, ?, ?, ?)')
      .run('ancient-m', oldDay, oldTs, 'solo', 'draw');
    sqlite
      .prepare(
        'INSERT INTO replays (id, created_at, size_bytes, title, payload, views) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run('AncientRp1', oldReplayTs, 256, 'Ancient', '{}', 0);

    const pruned = await pruneOldStats(db, nowMs, 365, 90);
    expect(pruned.prunedReplays).toBe(true);
    expect(
      sqlite.prepare('SELECT COUNT(*) AS n FROM visits WHERE player = ?').get('ancient-p').n,
    ).toBe(0);
    expect(
      sqlite.prepare('SELECT COUNT(*) AS n FROM matches WHERE id = ?').get('ancient-m').n,
    ).toBe(0);
    expect(
      sqlite.prepare('SELECT COUNT(*) AS n FROM hands WHERE match_id = ?').get('ancient-m').n,
    ).toBe(0);
    expect(
      sqlite.prepare('SELECT COUNT(*) AS n FROM replays WHERE id = ?').get('AncientRp1').n,
    ).toBe(0);
    // Recent records remain intact after retention pruning.
    expect(
      sqlite.prepare('SELECT COUNT(*) AS n FROM visits WHERE player = ?').get('mig-p1').n,
    ).toBe(1);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM replays WHERE id = ?').get(replayId).n).toBe(
      1,
    );
  });

  it('reports per-migration readiness flags on GET /health?check=db across empty, partial, and full schemas without throwing', async () => {
    resetHealthCheckRateLimits();
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    const probeSqlite = new DatabaseSync(':memory:');
    const probeDb = createD1Adapter(probeSqlite);
    const { ctx } = makeCtx();

    const probe = async (env, ip) => {
      const res = await worker.fetch(
        new Request('https://worker.test/health?check=db', {
          headers: { 'CF-Connecting-IP': ip },
        }),
        env,
        ctx,
      );
      return { status: res.status, body: await res.json() };
    };

    try {
      const expectedByCount = [
        {
          statsTable: false,
          statsIndexes: false,
          replaysTable: false,
          deleteTokenColumn: false,
          replayIndexes: false,
          replayDedupColumn: false,
          handsMatchIdIndex: false,
          funnelTable: false,
          allApplied: false,
        },
        {
          statsTable: true,
          statsIndexes: false,
          replaysTable: false,
          deleteTokenColumn: false,
          replayIndexes: false,
          replayDedupColumn: false,
          handsMatchIdIndex: false,
          funnelTable: false,
          allApplied: false,
        },
        {
          statsTable: true,
          statsIndexes: true,
          replaysTable: false,
          deleteTokenColumn: false,
          replayIndexes: false,
          replayDedupColumn: false,
          handsMatchIdIndex: false,
          funnelTable: false,
          allApplied: false,
        },
        {
          statsTable: true,
          statsIndexes: true,
          replaysTable: true,
          deleteTokenColumn: false,
          replayIndexes: false,
          replayDedupColumn: false,
          handsMatchIdIndex: false,
          funnelTable: false,
          allApplied: false,
        },
        {
          statsTable: true,
          statsIndexes: true,
          replaysTable: true,
          deleteTokenColumn: true,
          replayIndexes: false,
          replayDedupColumn: false,
          handsMatchIdIndex: false,
          funnelTable: false,
          allApplied: false,
        },
        {
          statsTable: true,
          statsIndexes: true,
          replaysTable: true,
          deleteTokenColumn: true,
          replayIndexes: true,
          replayDedupColumn: false,
          handsMatchIdIndex: false,
          funnelTable: false,
          allApplied: false,
        },
        {
          statsTable: true,
          statsIndexes: true,
          replaysTable: true,
          deleteTokenColumn: true,
          replayIndexes: true,
          replayDedupColumn: true,
          handsMatchIdIndex: false,
          funnelTable: false,
          allApplied: false,
        },
        {
          statsTable: true,
          statsIndexes: true,
          replaysTable: true,
          deleteTokenColumn: true,
          replayIndexes: true,
          replayDedupColumn: true,
          handsMatchIdIndex: true,
          funnelTable: false,
          allApplied: false,
        },
        {
          statsTable: true,
          statsIndexes: true,
          replaysTable: true,
          deleteTokenColumn: true,
          replayIndexes: true,
          replayDedupColumn: true,
          handsMatchIdIndex: true,
          funnelTable: true,
          allApplied: true,
        },
      ];

      for (let count = 0; count <= files.length; count++) {
        if (count > 0) {
          probeSqlite.exec(readFileSync(resolve(MIGRATIONS_DIR, files[count - 1]), 'utf8'));
        }
        const { status, body } = await probe({ STATS: probeDb }, `198.51.100.${10 + count}`);
        expect(status).toBe(200);
        expect(body).toMatchObject({
          ok: true,
          d1: true,
          d1Healthy: true,
          migrations: expectedByCount[count],
        });
      }

      // Unbound D1 gracefully returns 503.
      const unbound = await probe({}, '198.51.100.30');
      expect(unbound.status).toBe(503);
      expect(unbound.body).toMatchObject({
        ok: false,
        d1: false,
        d1Healthy: false,
        error: 'database not configured',
      });

      // Default GET /health stays zero-query instant even if D1 would throw.
      let batchCalls = 0;
      const throwingDb = {
        prepare: () => ({ bind: () => ({}) }),
        async batch() {
          batchCalls += 1;
          throw new Error('SQLITE_CANTOPEN: secret path');
        },
      };
      const defaultRes = await worker.fetch(
        new Request('https://worker.test/health'),
        { STATS: throwingDb },
        ctx,
      );
      expect(defaultRes.status).toBe(200);
      expect(batchCalls).toBe(0);

      // Throwing D1 on ?check=db returns 503 without leaking error details.
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const failed = await probe({ STATS: throwingDb }, '198.51.100.31');
        expect(failed.status).toBe(503);
        expect(batchCalls).toBe(1);
        expect(JSON.stringify(failed.body)).not.toContain('secret path');
        expect(failed.body).toMatchObject({
          ok: false,
          d1: true,
          d1Healthy: false,
          error: 'database check failed',
        });
      } finally {
        errSpy.mockRestore();
      }
    } finally {
      probeSqlite.close();
    }
  });

  it('uses an index (never SCAN hands) for MatchRoom hand dedup both pre-0007 (hands_mode_day) and post-0007 (hands_match_id)', () => {
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    const planSql =
      "EXPLAIN QUERY PLAN SELECT 1 FROM hands WHERE mode = 'online' AND day >= ? AND match_id = ?";
    const explain = (conn) =>
      conn
        .prepare(planSql)
        .all('2026-12-25', 'srv:online:ABCDE:1:1')
        .map((r) => String(r.detail))
        .join(' ');

    const seedOnlineHands = (conn) => {
      const ins = conn.prepare(
        "INSERT INTO hands (match_id, day, ts, mode, outcome) VALUES (?, '2026-12-26', 1700000000000, 'online', 'win')",
      );
      for (let i = 0; i < 40; i++) {
        ins.run(`srv:online:RM${String(i).padStart(3, '0')}:1:1`);
      }
      conn.exec('ANALYZE');
    };

    // 1. Minimal 0001-only schema: uses hands_day index (never full-table SCAN hands).
    const db0001 = new DatabaseSync(':memory:');
    try {
      db0001.exec(readFileSync(resolve(MIGRATIONS_DIR, files[0]), 'utf8'));
      seedOnlineHands(db0001);
      const plan0001 = explain(db0001);
      expect(plan0001).toContain('hands_day');
      expect(plan0001).not.toContain('SCAN hands');
    } finally {
      db0001.close();
    }

    // 2. Pre-0007 schema (0001..0006): uses hands_mode_day index (never SCAN hands).
    const dbPre0007 = new DatabaseSync(':memory:');
    try {
      for (const file of files.slice(0, 6)) {
        dbPre0007.exec(readFileSync(resolve(MIGRATIONS_DIR, file), 'utf8'));
      }
      seedOnlineHands(dbPre0007);
      const planPre0007 = explain(dbPre0007);
      expect(planPre0007).toContain('hands_mode_day');
      expect(planPre0007).not.toContain('SCAN hands');

      // 3. Post-0007 schema (0001..0007): uses hands_match_id index (never SCAN hands).
      dbPre0007.exec(readFileSync(resolve(MIGRATIONS_DIR, files[6]), 'utf8'));
      dbPre0007.exec('ANALYZE');
      const planPost0007 = explain(dbPre0007);
      expect(planPost0007).toContain('hands_match_id');
      expect(planPost0007).not.toContain('SCAN hands');
    } finally {
      dbPre0007.close();
    }
  });
});
