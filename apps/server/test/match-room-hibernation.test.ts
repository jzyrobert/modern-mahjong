import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOBBY_HEARTBEAT_MS, MatchRoom } from '../src/MatchRoom.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const STATS_SCHEMA_SQL = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), '../migrations/0001_stats.sql'),
  'utf8',
);

interface SqliteDb {
  exec(sql: string): void;
  prepare(sql: string): { all(...params: unknown[]): Record<string, unknown>[] };
  close(): void;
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

interface StoredRoomShape {
  room?: string;
  sessionAlarmDeadline?: number;
  lastRecordedHandKey?: string;
  lastRecordedMatchKey?: string;
  handNo: number;
  state: Record<string, unknown>;
}

function createFakeDoStorage(opts?: { omitGetAlarm?: boolean }) {
  const map = new Map<string, unknown>();
  let alarm: number | null = null;
  let putCalls = 0;
  let setAlarmCalls = 0;
  let deleteAlarmCalls = 0;
  const setAlarmHistory: number[] = [];

  const storage: Record<string, unknown> = {
    async get<T>(key: string): Promise<T | undefined> {
      const val = map.get(key);
      return val === undefined ? undefined : (structuredClone(val) as T);
    },
    async put(key: string, value: unknown): Promise<void> {
      putCalls++;
      map.set(key, structuredClone(value));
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
      map.clear();
    },
    async list<T>(): Promise<Map<string, T>> {
      return new Map(map as Map<string, T>);
    },
    async setAlarm(ms: number): Promise<void> {
      setAlarmCalls++;
      setAlarmHistory.push(ms);
      alarm = ms;
    },
    async deleteAlarm(): Promise<void> {
      deleteAlarmCalls++;
      alarm = null;
    },
  };

  if (!opts?.omitGetAlarm) {
    storage.getAlarm = async (): Promise<number | null> => alarm;
  }

  return {
    map,
    getAlarm: () => alarm,
    setRawAlarm: (ms: number | null) => {
      alarm = ms;
    },
    getPutCalls: () => putCalls,
    getSetAlarmCalls: () => setAlarmCalls,
    getDeleteAlarmCalls: () => deleteAlarmCalls,
    setAlarmHistory,
    storage,
  };
}

function makeFakeConn(id: string, server: string, initialState: unknown = null): FakeConn {
  return {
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
}

async function mountMatchRoom(opts?: {
  code?: string;
  cold?: boolean;
  registryFetch?: (url: string, init?: RequestInit) => Promise<Response>;
  storage?: ReturnType<typeof createFakeDoStorage>;
  statsDb?: D1Database;
}) {
  const code = opts?.code ?? 'HIB01';
  const backing = opts?.storage ?? createFakeDoStorage();
  const conns = new Map<string, FakeConn>();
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
      for (const c of conns.values()) c.sent.push(parsed);
    },
    configurable: true,
  });
  if (!opts?.cold) await room.setName(code);

  return {
    room,
    conns,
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
    send(conn: FakeConn, msg: object) {
      return room.onMessage(conn as never, JSON.stringify(msg));
    },
  };
}

function createCountingSqliteD1() {
  const sqlite = new DatabaseSync(':memory:') as SqliteDb;
  sqlite.exec(STATS_SCHEMA_SQL);
  let batchCalls = 0;
  let shouldThrow = false;
  const statements: { sql: string; params: unknown[] }[] = [];

  const db = {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          return { sql, params };
        },
      };
    },
    async batch(stmts: { sql: string; params: unknown[] }[]) {
      batchCalls++;
      if (shouldThrow) {
        throw new Error('simulated transient D1 outage');
      }
      sqlite.exec('BEGIN');
      try {
        const results = stmts.map(({ sql, params }) => {
          statements.push({ sql, params });
          return { results: sqlite.prepare(sql).all(...params) };
        });
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  } as unknown as D1Database;

  return {
    db,
    sqlite,
    statements,
    getBatchCalls: () => batchCalls,
    setShouldThrow: (v: boolean) => {
      shouldThrow = v;
    },
    close: () => sqlite.close(),
  };
}

const WINNING_14_TILES = [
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

describe('MatchRoom hibernation alarm coordination & wake-time D1 persistence', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000_000);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('preserves an earlier turn timeout alarm across hibernation wakes and lobby heartbeats', async () => {
    const backing = createFakeDoStorage();
    const first = await mountMatchRoom({ code: 'TURN1', storage: backing });
    const host = first.addConn('cHost');

    await first.send(host, {
      t: 'hello',
      playerId: 'pHost',
      displayName: 'Host',
      matchCode: 'TURN1',
    });
    for (const seat of [1, 2, 3] as const) {
      await first.send(host, { t: 'seatBot', seat, kind: 'passive' });
    }
    await first.send(host, {
      t: 'action',
      action: { t: 'setRules', rules: { turnTimeoutMs: 15_000 } },
    });
    await first.send(host, {
      t: 'action',
      action: { t: 'startHand', seed: 42, dealer: 0 },
    });

    const turnDeadline = Date.now() + 15_000;
    expect(backing.getAlarm()).toBe(turnDeadline);
    const saved = backing.map.get('session-snapshot') as StoredRoomShape;
    expect(saved.sessionAlarmDeadline).toBe(turnDeadline);

    // Advance 3s and simulate a DO hibernation wake triggered by a spectator joining + chat.
    vi.setSystemTime(Date.now() + 3_000);
    const woken = await mountMatchRoom({ code: 'TURN1', storage: backing, cold: true });
    const hostWake = woken.addConn('cHost', { playerId: 'pHost', spectate: false });
    await woken.room.setName('TURN1');

    // LobbyRegistry heartbeat is 120s out; it must NEVER clobber the earlier 15s turn deadline.
    expect(backing.getAlarm()).toBe(turnDeadline);

    const spec = woken.addConn('cSpec');
    await woken.send(spec, {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Watcher',
      matchCode: 'TURN1',
      spectate: true,
    });
    await woken.send(hostWake, { t: 'chat', text: 'still thinking' });
    await woken.send(hostWake, { t: 'ping' });

    expect(backing.getAlarm()).toBe(turnDeadline);
    expect(backing.getAlarm()!).toBeLessThan(Date.now() + LOBBY_HEARTBEAT_MS);
  });

  it('preserves an earlier claim-window deadline across hibernation wake and legacy snapshots', async () => {
    const backing = createFakeDoStorage();
    const first = await mountMatchRoom({ code: 'CLM01', storage: backing });
    const host = first.addConn('cHost');
    const guest = first.addConn('cGuest');

    await first.send(host, {
      t: 'hello',
      playerId: 'pHost',
      displayName: 'Host',
      matchCode: 'CLM01',
    });
    await first.send(guest, {
      t: 'hello',
      playerId: 'pGuest',
      displayName: 'Guest',
      matchCode: 'CLM01',
    });
    await first.send(host, { t: 'seatBot', seat: 2, kind: 'passive' });
    await first.send(host, { t: 'seatBot', seat: 3, kind: 'passive' });
    await first.send(host, {
      t: 'action',
      action: { t: 'setRules', rules: { claimWindowMs: 5_000, turnTimeoutMs: 30_000 } },
    });
    await first.send(host, {
      t: 'action',
      action: { t: 'startHand', seed: 12, dealer: 0 },
    });

    // Inject deterministic hands so seat 1 can always claim (pung) seat 0's 1-man discard.
    const seededSnap = backing.map.get('session-snapshot') as StoredRoomShape;
    const seededHands = seededSnap.state.hands as Record<number, unknown[]>;
    const discardTile = { kind: 'suit', suit: 'man', rank: 1, copy: 0 };
    seededSnap.state = {
      ...seededSnap.state,
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: {
        ...seededHands,
        0: [discardTile, ...seededHands[0]!.slice(1)],
        1: [
          { kind: 'suit', suit: 'man', rank: 1, copy: 1 },
          { kind: 'suit', suit: 'man', rank: 1, copy: 2 },
          ...seededHands[1]!.slice(2),
        ],
      },
    };
    backing.map.set('session-snapshot', seededSnap);

    // Wake and have seat 0 discard 1-man -> guaranteed `awaitingClaims` window for seat 1.
    const active = await mountMatchRoom({ code: 'CLM01', storage: backing, cold: true });
    const hostActive = active.addConn('cHost', { playerId: 'pHost', spectate: false });
    active.addConn('cGuest', { playerId: 'pGuest', spectate: false });
    await active.room.setName('CLM01');
    await active.send(hostActive, {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: discardTile },
    });

    const afterDiscard = backing.map.get('session-snapshot') as StoredRoomShape;
    expect(afterDiscard.state.phase).toBe('awaitingClaims');
    const claimAlarm = backing.getAlarm()!;
    expect(claimAlarm).toBeGreaterThan(Date.now());
    expect(claimAlarm).toBeLessThan(Date.now() + 30_000);

    // Strip sessionAlarmDeadline to also test backwards-compatible legacy snapshot restore.
    const { sessionAlarmDeadline: _droppedDeadline, ...legacySnap } = structuredClone(
      backing.map.get('session-snapshot'),
    ) as StoredRoomShape;
    backing.map.set('session-snapshot', legacySnap);

    // Hibernate and wake on a chat message during the claim window.
    vi.setSystemTime(Date.now() + 1_000);
    const woken = await mountMatchRoom({ code: 'CLM01', storage: backing, cold: true });
    const hostWake = woken.addConn('cHost', { playerId: 'pHost', spectate: false });
    woken.addConn('cGuest', { playerId: 'pGuest', spectate: false });
    await woken.room.setName('CLM01');
    await woken.send(hostWake, { t: 'chat', text: 'good luck' });

    expect(backing.getAlarm()).toBe(claimAlarm);
  });

  it('preserves an earlier reconnect-grace deadline across hibernation wake', async () => {
    const backing = createFakeDoStorage();
    const first = await mountMatchRoom({ code: 'GRC01', storage: backing });
    const host = first.addConn('cHost');
    const guest = first.addConn('cGuest');

    await first.send(host, {
      t: 'hello',
      playerId: 'pHost',
      displayName: 'Host',
      matchCode: 'GRC01',
    });
    await first.send(guest, {
      t: 'hello',
      playerId: 'pGuest',
      displayName: 'Guest',
      matchCode: 'GRC01',
    });

    // Guest disconnects while in lobby -> arms 5-min reconnect grace deadline (300s).
    const disconnectedAt = Date.now();
    first.removeConn('cGuest');
    await first.room.onClose(guest as never);
    const expectedGraceDeadline = disconnectedAt + 300_000;
    const savedSnap = backing.map.get('session-snapshot') as StoredRoomShape;
    expect(savedSnap.sessionAlarmDeadline).toBe(expectedGraceDeadline);
    // While >2 min remain on grace, the earlier 2-min lobby heartbeat wins the alarm slot.
    expect(backing.getAlarm()).toBe(disconnectedAt + LOBBY_HEARTBEAT_MS);

    // Fast-forward 4 min (only 60s left on the 5-min grace timer) and wake from hibernation:
    // the fresh LobbyRegistry heartbeat is 120s out, so graceDeadline (60s out) MUST win!
    vi.setSystemTime(disconnectedAt + 240_000);
    const woken = await mountMatchRoom({ code: 'GRC01', storage: backing, cold: true });
    const hostWake = woken.addConn('cHost', { playerId: 'pHost', spectate: false });
    await woken.room.setName('GRC01');
    await woken.send(hostWake, { t: 'ping' });

    expect(backing.getAlarm()).toBe(expectedGraceDeadline);
    expect(backing.getAlarm()!).toBeLessThan(Date.now() + LOBBY_HEARTBEAT_MS);
  });

  it('never lets lobby heartbeat overwrite an earlier pre-existing DO storage alarm', async () => {
    const backing = createFakeDoStorage();
    const { room, addConn, send } = await mountMatchRoom({ code: 'STOR1', storage: backing });
    const host = addConn('cHost');

    await send(host, {
      t: 'hello',
      playerId: 'pHost',
      displayName: 'Host',
      matchCode: 'STOR1',
    });
    expect(backing.getAlarm()).toBe(Date.now() + LOBBY_HEARTBEAT_MS);

    // Simulate an earlier alarm already armed in DO storage (e.g. from before hibernation)
    // that the volatile in-memory sessionAlarmDeadline does not know about.
    const earlierAlarm = Date.now() + 5_000;
    backing.setRawAlarm(earlierAlarm);

    await send(host, { t: 'ping' });
    expect(backing.getAlarm()).toBe(earlierAlarm);
  });

  it('restores persisted sessionAlarmDeadline cleanly even when DO storage omits getAlarm', async () => {
    const backing = createFakeDoStorage({ omitGetAlarm: true });
    const first = await mountMatchRoom({ code: 'NOGA1', storage: backing });
    const host = first.addConn('cHost');

    await first.send(host, {
      t: 'hello',
      playerId: 'pHost',
      displayName: 'Host',
      matchCode: 'NOGA1',
    });
    for (const seat of [1, 2, 3] as const) {
      await first.send(host, { t: 'seatBot', seat, kind: 'passive' });
    }
    await first.send(host, {
      t: 'action',
      action: { t: 'setRules', rules: { turnTimeoutMs: 20_000 } },
    });
    await first.send(host, {
      t: 'action',
      action: { t: 'startHand', seed: 55, dealer: 0 },
    });
    const turnDeadline = Date.now() + 20_000;
    expect(backing.getAlarm()).toBe(turnDeadline);

    // Hibernate and wake on a chat message -> alarm remains turnDeadline (never clobbered by 120s heartbeat).
    vi.setSystemTime(Date.now() + 4_000);
    const woken = await mountMatchRoom({ code: 'NOGA1', storage: backing, cold: true });
    const hostWake = woken.addConn('cHost', { playerId: 'pHost', spectate: false });
    await woken.room.setName('NOGA1');
    await woken.send(hostWake, { t: 'chat', text: 'no getAlarm fallback' });

    expect(backing.getAlarm()).toBe(turnDeadline);
  });

  it('coordinates earlier lobby retry against a later game deadline and restores game deadline on recovery (awake & hibernated)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let registryStatus = 200;
    const registryFetch = async () => new Response('status', { status: registryStatus });

    const backing = createFakeDoStorage();
    const first = await mountMatchRoom({ code: 'RTRY1', storage: backing, registryFetch });
    const host = first.addConn('cHost');

    await first.send(host, {
      t: 'hello',
      playerId: 'pHost',
      displayName: 'Host',
      matchCode: 'RTRY1',
    });
    for (const seat of [1, 2, 3] as const) {
      await first.send(host, { t: 'seatBot', seat, kind: 'passive' });
    }
    await first.send(host, {
      t: 'action',
      action: { t: 'setRules', rules: { turnTimeoutMs: 60_000 } },
    });

    // Fail LobbyRegistry right as the hand starts -> 15s retry is earlier than 60s turn timeout.
    registryStatus = 500;
    await first.send(host, {
      t: 'action',
      action: { t: 'startHand', seed: 7, dealer: 0 },
    });
    const turnDeadline = Date.now() + 60_000;
    const retryDeadline = Date.now() + 15_000;
    expect(backing.getAlarm()).toBe(retryDeadline);

    // Case A (awake): LobbyRegistry recovers and a ping retries immediately -> alarm restores to turnDeadline!
    vi.setSystemTime(Date.now() + 2_000);
    registryStatus = 200;
    await first.send(host, { t: 'ping' });
    expect(backing.getAlarm()).toBe(turnDeadline);

    // Case B (hibernated): fail LobbyRegistry again on spectator join -> 15s retry overrides 60s turn deadline.
    registryStatus = 500;
    const spec = first.addConn('cSpec');
    await first.send(spec, {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Spec',
      matchCode: 'RTRY1',
      spectate: true,
    });
    const retryDeadline2 = Date.now() + 15_000;
    expect(backing.getAlarm()).toBe(retryDeadline2);

    // Hibernate, then wake on alarm when the 15s lobby retry fires -> LobbyRegistry recovers AND turnDeadline is re-armed!
    vi.setSystemTime(retryDeadline2);
    registryStatus = 200;
    backing.setRawAlarm(null); // mimic Cloudflare DO runtime consuming the fired alarm
    const woken = await mountMatchRoom({
      code: 'RTRY1',
      storage: backing,
      cold: true,
      registryFetch,
    });
    woken.addConn('cHost', { playerId: 'pHost', spectate: false });
    woken.addConn('cSpec', { spectate: true });
    await woken.room.alarm();

    expect(backing.getAlarm()).toBe(turnDeadline);
    expect(woken.registryCalls.some((c) => c.url.endsWith('/register'))).toBe(true);
  });

  it('transitions cleanly to lobby heartbeat on hand resolution without intermediate deleteAlarm churn', async () => {
    const backing = createFakeDoStorage();
    const first = await mountMatchRoom({ code: 'RESV1', storage: backing });
    const host = first.addConn('cHost');

    await first.send(host, {
      t: 'hello',
      playerId: 'pHost',
      displayName: 'Host',
      matchCode: 'RESV1',
    });
    for (const seat of [1, 2, 3] as const) {
      await first.send(host, { t: 'seatBot', seat, kind: 'passive' });
    }
    await first.send(host, {
      t: 'action',
      action: { t: 'setRules', rules: { faanMin: 0, turnTimeoutMs: 15_000 } },
    });
    await first.send(host, {
      t: 'action',
      action: { t: 'startHand', seed: 19, dealer: 0 },
    });

    // Inject a winning 14-tile hand for seat 0, wake room, and self-draw win to clear game alarms.
    const snap = backing.map.get('session-snapshot') as StoredRoomShape;
    snap.state = {
      ...snap.state,
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: {
        ...(snap.state.hands as Record<number, unknown[]>),
        0: WINNING_14_TILES,
      },
    };
    backing.map.set('session-snapshot', snap);

    const woken = await mountMatchRoom({ code: 'RESV1', storage: backing, cold: true });
    const hostWake = woken.addConn('cHost', { playerId: 'pHost', spectate: false });
    await woken.room.setName('RESV1');

    const deletesBeforeWin = backing.getDeleteAlarmCalls();
    await woken.send(hostWake, {
      t: 'action',
      action: { t: 'declareWin', seat: 0, selfDraw: true },
    });

    expect(backing.getDeleteAlarmCalls()).toBe(deletesBeforeWin);
    expect(backing.getAlarm()).toBe(Date.now() + LOBBY_HEARTBEAT_MS);
  });

  it('persists lastRecordedHandKey & lastRecordedMatchKey so hibernation wakes do zero redundant D1 writes, and resets cleanly on rematch', async () => {
    const d1 = createCountingSqliteD1();
    try {
      const backing = createFakeDoStorage();
      const first = await mountMatchRoom({ code: 'D1HIB', storage: backing, statsDb: d1.db });
      const host = first.addConn('cHost');

      await first.send(host, {
        t: 'hello',
        playerId: 'pHost',
        displayName: 'Host',
        matchCode: 'D1HIB',
      });
      await first.send(host, { t: 'seatBot', seat: 1, kind: 'strong' });
      await first.send(host, { t: 'seatBot', seat: 2, kind: 'passive' });
      await first.send(host, { t: 'seatBot', seat: 3, kind: 'passive' });
      await first.send(host, {
        t: 'action',
        action: { t: 'setRules', rules: { matchLength: 'east', faanMin: 0 } },
      });
      await first.send(host, {
        t: 'action',
        action: { t: 'startHand', seed: 101, dealer: 0 },
      });

      // Fast-forward to Hand 4 of an East match so seat 0 self-draw completes both the hand and East match.
      const snap = backing.map.get('session-snapshot') as StoredRoomShape;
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
          0: WINNING_14_TILES,
        },
      };
      backing.map.set('session-snapshot', snap);

      const finishRoom = await mountMatchRoom({
        code: 'D1HIB',
        storage: backing,
        statsDb: d1.db,
        cold: true,
      });
      const hostFinish = finishRoom.addConn('cHost', { playerId: 'pHost', spectate: false });
      await finishRoom.room.setName('D1HIB');
      expect(d1.getBatchCalls()).toBe(0);

      await finishRoom.send(hostFinish, {
        t: 'action',
        action: { t: 'declareWin', seat: 0, selfDraw: true },
      });

      // Exactly 2 D1 batch calls: 1 for hands, 1 for matches.
      expect(d1.getBatchCalls()).toBe(2);
      expect(d1.sqlite.prepare('SELECT * FROM hands').all()).toHaveLength(1);
      expect(d1.sqlite.prepare('SELECT * FROM matches').all()).toHaveLength(1);

      const persistedAfterComplete = backing.map.get('session-snapshot') as StoredRoomShape;
      expect(persistedAfterComplete.lastRecordedHandKey).toMatch(/^srv:online:D1HIB:/);
      expect(persistedAfterComplete.lastRecordedMatchKey).toMatch(/^srv:match:D1HIB:east:/);

      // Multiple hibernation wakes, pings, and alarm ticks on the resolved room must execute ZERO D1 writes and ZERO DO storage rewrites.
      const putsAfterComplete = backing.getPutCalls();
      for (let i = 0; i < 3; i++) {
        vi.setSystemTime(Date.now() + 10_000);
        const woken = await mountMatchRoom({
          code: 'D1HIB',
          storage: backing,
          statsDb: d1.db,
          cold: true,
        });
        const hostWake = woken.addConn('cHost', { playerId: 'pHost', spectate: false });
        await woken.room.setName('D1HIB');
        await woken.send(hostWake, { t: 'ping' });
        await woken.room.alarm();
      }
      expect(d1.getBatchCalls()).toBe(2);
      expect(backing.getPutCalls()).toBe(putsAfterComplete);

      // Trigger a rematch (`resetMatch: true`): must clear both persisted keys in StoredRoom.
      const rematchRoom = await mountMatchRoom({
        code: 'D1HIB',
        storage: backing,
        statsDb: d1.db,
        cold: true,
      });
      const hostRematch = rematchRoom.addConn('cHost', { playerId: 'pHost', spectate: false });
      await rematchRoom.room.setName('D1HIB');
      await rematchRoom.send(hostRematch, {
        t: 'action',
        action: { t: 'startHand', seed: 202, resetMatch: true },
      });
      expect(d1.getBatchCalls()).toBe(2);

      const persistedAfterRematch = backing.map.get('session-snapshot') as StoredRoomShape;
      expect(persistedAfterRematch.lastRecordedHandKey).toBeUndefined();
      expect(persistedAfterRematch.lastRecordedMatchKey).toBeUndefined();

      // Fast-forward rematch to final East hand, hibernate once mid-rematch, then finish it.
      persistedAfterRematch.handNo = 4;
      persistedAfterRematch.state = {
        ...persistedAfterRematch.state,
        phase: 'turn',
        dealer: 3,
        roundStartDealer: 0,
        prevailingWind: 'E',
        turn: 0,
        hasDrawn: true,
        drewThisTurn: true,
        hands: {
          ...(persistedAfterRematch.state.hands as Record<number, unknown[]>),
          0: WINNING_14_TILES,
        },
      };
      backing.map.set('session-snapshot', persistedAfterRematch);

      const rematchFinish = await mountMatchRoom({
        code: 'D1HIB',
        storage: backing,
        statsDb: d1.db,
        cold: true,
      });
      const hostRematchFinish = rematchFinish.addConn('cHost', {
        playerId: 'pHost',
        spectate: false,
      });
      await rematchFinish.room.setName('D1HIB');
      await rematchFinish.send(hostRematchFinish, {
        t: 'action',
        action: { t: 'declareWin', seat: 0, selfDraw: true },
      });

      // Fresh D1 writes executed for both the rematch hand and the rematch East match!
      expect(d1.getBatchCalls()).toBe(4);
      expect(d1.sqlite.prepare('SELECT * FROM hands').all()).toHaveLength(2);
      expect(d1.sqlite.prepare('SELECT * FROM matches').all()).toHaveLength(2);

      // Subsequent hibernation wake after rematch completion again does ZERO D1 writes.
      const postRematchWake = await mountMatchRoom({
        code: 'D1HIB',
        storage: backing,
        statsDb: d1.db,
        cold: true,
      });
      postRematchWake.addConn('cHost', { playerId: 'pHost', spectate: false });
      await postRematchWake.room.setName('D1HIB');
      expect(d1.getBatchCalls()).toBe(4);
    } finally {
      d1.close();
    }
  });

  it('upgrades legacy resolved snapshots without recorded keys and retries after transient D1 failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const d1 = createCountingSqliteD1();
    try {
      const backing = createFakeDoStorage();
      const first = await mountMatchRoom({ code: 'LEG01', storage: backing, statsDb: d1.db });
      const host = first.addConn('cHost');

      await first.send(host, {
        t: 'hello',
        playerId: 'pHost',
        displayName: 'Host',
        matchCode: 'LEG01',
      });
      for (const seat of [1, 2, 3] as const) {
        await first.send(host, { t: 'seatBot', seat, kind: 'passive' });
      }
      await first.send(host, {
        t: 'action',
        action: { t: 'setRules', rules: { faanMin: 0 } },
      });
      await first.send(host, {
        t: 'action',
        action: { t: 'startHand', seed: 77, dealer: 0 },
      });

      const snap = backing.map.get('session-snapshot') as StoredRoomShape;
      snap.state = {
        ...snap.state,
        phase: 'turn',
        turn: 0,
        hasDrawn: true,
        drewThisTurn: true,
        hands: {
          ...(snap.state.hands as Record<number, unknown[]>),
          0: WINNING_14_TILES,
        },
      };
      backing.map.set('session-snapshot', snap);

      // 1. Transient D1 failure during hand resolution must NOT persist lastRecordedHandKey.
      d1.setShouldThrow(true);
      const failingWake = await mountMatchRoom({
        code: 'LEG01',
        storage: backing,
        statsDb: d1.db,
        cold: true,
      });
      const hostFail = failingWake.addConn('cHost', { playerId: 'pHost', spectate: false });
      await failingWake.room.setName('LEG01');
      await failingWake.send(hostFail, {
        t: 'action',
        action: { t: 'declareWin', seat: 0, selfDraw: true },
      });
      expect(d1.getBatchCalls()).toBe(1);
      expect(
        (backing.map.get('session-snapshot') as StoredRoomShape).lastRecordedHandKey,
      ).toBeUndefined();

      // 2. Once D1 recovers, the next wake writes once and persists lastRecordedHandKey.
      d1.setShouldThrow(false);
      const recoveryWake = await mountMatchRoom({
        code: 'LEG01',
        storage: backing,
        statsDb: d1.db,
        cold: true,
      });
      recoveryWake.addConn('cHost', { playerId: 'pHost', spectate: false });
      await recoveryWake.room.setName('LEG01');
      expect(d1.getBatchCalls()).toBe(2);
      expect(d1.sqlite.prepare('SELECT * FROM hands').all()).toHaveLength(1);
      expect((backing.map.get('session-snapshot') as StoredRoomShape).lastRecordedHandKey).toMatch(
        /^srv:online:LEG01:/,
      );

      // 3. Subsequent wake does zero D1 writes.
      const quietWake = await mountMatchRoom({
        code: 'LEG01',
        storage: backing,
        statsDb: d1.db,
        cold: true,
      });
      quietWake.addConn('cHost', { playerId: 'pHost', spectate: false });
      await quietWake.room.setName('LEG01');
      expect(d1.getBatchCalls()).toBe(2);

      // 4. Legacy resolved snapshot (no lastRecordedHandKey field) upgrades cleanly on wake without duplicating rows.
      const { lastRecordedHandKey: _droppedKey, ...legacy } = structuredClone(
        backing.map.get('session-snapshot'),
      ) as StoredRoomShape;
      backing.map.set('session-snapshot', legacy);

      const legacyWake = await mountMatchRoom({
        code: 'LEG01',
        storage: backing,
        statsDb: d1.db,
        cold: true,
      });
      legacyWake.addConn('cHost', { playerId: 'pHost', spectate: false });
      await legacyWake.room.setName('LEG01');
      expect(d1.getBatchCalls()).toBe(3);
      expect(d1.sqlite.prepare('SELECT * FROM hands').all()).toHaveLength(1);
      expect((backing.map.get('session-snapshot') as StoredRoomShape).lastRecordedHandKey).toMatch(
        /^srv:online:LEG01:/,
      );

      // Next wake after legacy upgrade does zero D1 writes.
      const postUpgradeWake = await mountMatchRoom({
        code: 'LEG01',
        storage: backing,
        statsDb: d1.db,
        cold: true,
      });
      postUpgradeWake.addConn('cHost', { playerId: 'pHost', spectate: false });
      await postUpgradeWake.room.setName('LEG01');
      expect(d1.getBatchCalls()).toBe(3);
    } finally {
      d1.close();
    }
  });
});
