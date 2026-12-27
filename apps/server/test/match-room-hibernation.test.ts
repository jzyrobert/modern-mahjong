import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LOBBY_HEARTBEAT_MS,
  MAX_ROOM_CONNECTIONS,
  MAX_SOCKET_BUCKETS,
  MatchRoom,
} from '../src/MatchRoom.js';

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
  closeCode?: number | undefined;
  closeReason?: string | undefined;
  send(data: string): void;
  close(code?: number, reason?: string): void;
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
  let roomPutCalls = 0;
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
      if (key !== '__ps_name') roomPutCalls++;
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
    /** Counts DO storage puts excluding partyserver's internal `__ps_name` fallback key. */
    getRoomPutCalls: () => roomPutCalls,
    /** Returns stored keys excluding partyserver's internal `__ps_name` fallback key. */
    getRoomKeys: () => [...map.keys()].filter((k) => k !== '__ps_name'),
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
    close(code?: number, reason?: string) {
      this.closed = true;
      this.closeCode = code;
      this.closeReason = reason;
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
    id: { toString: () => code },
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

      // Multiple hibernation wakes, pings, and alarm ticks on the resolved room must execute ZERO D1 writes and ZERO MatchRoom DO storage rewrites.
      const putsAfterComplete = backing.getRoomPutCalls();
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
      expect(backing.getRoomPutCalls()).toBe(putsAfterComplete);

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

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('MatchRoom serialized async I/O, connection cap, and LRU rate-limit eviction', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(20_000_000);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('never re-arms alarms or ghost-registers when room dissolves during an in-flight LobbyRegistry call', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const registerStatus of [200, 500] as const) {
      let pendingRegister: Deferred<Response> | null = null;
      const registerStarted = createDeferred<void>();
      const registryFetch = async (url: string): Promise<Response> => {
        if (url.endsWith('/register') && pendingRegister) {
          const d = pendingRegister;
          pendingRegister = null;
          registerStarted.resolve();
          return d.promise;
        }
        return new Response('ok', { status: 200 });
      };

      const backing = createFakeDoStorage();
      const { addConn, removeConn, send, registryCalls } = await mountMatchRoom({
        code: registerStatus === 200 ? 'IO200' : 'IO500',
        storage: backing,
        registryFetch,
      });
      const host = addConn('cHost');

      // Defer the initial /register triggered by hello.
      pendingRegister = createDeferred<Response>();
      const registerGate = pendingRegister;
      const helloPromise = send(host, {
        t: 'hello',
        playerId: 'pHost',
        displayName: 'Host',
        matchCode: registerStatus === 200 ? 'IO200' : 'IO500',
      });

      // Deterministically wait until hello is actually inside the deferred /register fetch.
      await registerStarted.promise;
      expect(registryCalls.some((c) => c.url.endsWith('/register'))).toBe(true);

      // While /register is still in-flight, host leaves and disconnects, dissolving the room.
      removeConn('cHost');
      const leavePromise = send(host, { t: 'leave' });

      // Now complete the stale in-flight /register (both 200 OK and 500 retry-triggering error).
      registerGate.resolve(
        new Response(registerStatus === 200 ? 'ok' : 'err', { status: registerStatus }),
      );
      await Promise.all([helloPromise, leavePromise]);

      // Dissolved room must have no armed alarm, no resurrected storage keys (including lobby-retry),
      // and /unregister must be the final LobbyRegistry call (never ghost-registered).
      expect(backing.getAlarm()).toBeNull();
      expect(backing.map.size).toBe(0);
      expect(registryCalls.at(-1)?.url).toMatch(/\/unregister$/);
    }
  });

  it('never re-arms alarms or ghost-registers when room dissolves during an in-flight D1 write', async () => {
    const d1 = createCountingSqliteD1();
    try {
      let pendingD1: Deferred<void> | null = null;
      let d1Started: Deferred<void> | null = null;
      const gatedDb: D1Database = {
        prepare: d1.db.prepare.bind(d1.db),
        async batch(stmts: D1PreparedStatement[]) {
          if (pendingD1) {
            const gate = pendingD1;
            pendingD1 = null;
            d1Started?.resolve();
            await gate.promise;
          }
          return d1.db.batch(stmts);
        },
      } as unknown as D1Database;

      const backing = createFakeDoStorage();
      const first = await mountMatchRoom({ code: 'D1DSL', storage: backing, statsDb: gatedDb });
      const host = first.addConn('cHost');
      await first.send(host, {
        t: 'hello',
        playerId: 'pHost',
        displayName: 'Host',
        matchCode: 'D1DSL',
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
        action: { t: 'startHand', seed: 31, dealer: 0 },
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

      const active = await mountMatchRoom({
        code: 'D1DSL',
        storage: backing,
        statsDb: gatedDb,
        cold: true,
      });
      const hostActive = active.addConn('cHost', { playerId: 'pHost', spectate: false });
      await active.room.setName('D1DSL');
      const regCallsBeforeWin = active.registryCalls.length;

      pendingD1 = createDeferred<void>();
      d1Started = createDeferred<void>();
      const d1Gate = pendingD1;
      const winPromise = active.send(hostActive, {
        t: 'action',
        action: { t: 'declareWin', seat: 0, selfDraw: true },
      });

      // Deterministically wait until declareWin is actually inside the deferred D1 write.
      await d1Started.promise;

      // Host leaves while D1 batch is still pending.
      active.removeConn('cHost');
      const leavePromise = active.send(hostActive, { t: 'leave' });

      d1Gate.resolve();
      await Promise.all([winPromise, leavePromise]);

      expect(backing.getAlarm()).toBeNull();
      expect(backing.map.size).toBe(0);
      const callsAfterWin = active.registryCalls
        .slice(regCallsBeforeWin)
        .map((c) => new URL(c.url).pathname);
      expect(callsAfterWin).not.toContain('/register');
      expect(callsAfterWin.at(-1)).toBe('/unregister');
    } finally {
      d1.close();
    }
  });

  it('serializes concurrent ping and startHand during an in-flight D1 write: issues 1 batch and clears recorded key', async () => {
    const d1 = createCountingSqliteD1();
    try {
      let pendingD1: Deferred<void> | null = null;
      let d1Started: Deferred<void> | null = null;
      const gatedDb: D1Database = {
        prepare: d1.db.prepare.bind(d1.db),
        async batch(stmts: D1PreparedStatement[]) {
          if (pendingD1) {
            const gate = pendingD1;
            pendingD1 = null;
            d1Started?.resolve();
            await gate.promise;
          }
          return d1.db.batch(stmts);
        },
      } as unknown as D1Database;

      const backing = createFakeDoStorage();
      const first = await mountMatchRoom({ code: 'D1CON', storage: backing, statsDb: gatedDb });
      const host = first.addConn('cHost');
      await first.send(host, {
        t: 'hello',
        playerId: 'pHost',
        displayName: 'Host',
        matchCode: 'D1CON',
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
        action: { t: 'startHand', seed: 44, dealer: 0 },
      });

      const injectWinningHand = () => {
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
      };

      // Part A: concurrent pings during D1 write -> exactly 1 D1 batch and key persisted.
      injectWinningHand();
      const roomA = await mountMatchRoom({
        code: 'D1CON',
        storage: backing,
        statsDb: gatedDb,
        cold: true,
      });
      const hostA = roomA.addConn('cHost', { playerId: 'pHost', spectate: false });
      await roomA.room.setName('D1CON');

      pendingD1 = createDeferred<void>();
      d1Started = createDeferred<void>();
      const gateA = pendingD1;
      const winA = roomA.send(hostA, {
        t: 'action',
        action: { t: 'declareWin', seat: 0, selfDraw: true },
      });
      await d1Started.promise;
      const ping1 = roomA.send(hostA, { t: 'ping' });
      const ping2 = roomA.send(hostA, { t: 'ping' });
      gateA.resolve();
      await Promise.all([winA, ping1, ping2]);

      expect(d1.getBatchCalls()).toBe(1);
      expect(d1.sqlite.prepare('SELECT * FROM hands').all()).toHaveLength(1);
      expect((backing.map.get('session-snapshot') as StoredRoomShape).lastRecordedHandKey).toMatch(
        /^srv:online:D1CON:/,
      );

      // Part B: start next hand, resolve it, and overlap ping + startHand while D1 batch is in-flight.
      // Must issue only 1 batch for Hand 2 and leave lastRecordedHandKey cleared (not clobbered by Hand 2's key).
      await roomA.send(hostA, {
        t: 'action',
        action: { t: 'startHand', seed: 45, dealer: 0 },
      });
      injectWinningHand();
      const roomB = await mountMatchRoom({
        code: 'D1CON',
        storage: backing,
        statsDb: gatedDb,
        cold: true,
      });
      const hostB = roomB.addConn('cHost', { playerId: 'pHost', spectate: false });
      await roomB.room.setName('D1CON');

      pendingD1 = createDeferred<void>();
      d1Started = createDeferred<void>();
      const gateB = pendingD1;
      const winB = roomB.send(hostB, {
        t: 'action',
        action: { t: 'declareWin', seat: 0, selfDraw: true },
      });
      await d1Started.promise;

      const concurrentPing = roomB.send(hostB, { t: 'ping' });
      const concurrentStartHand = roomB.send(hostB, {
        t: 'action',
        action: { t: 'startHand', seed: 46, dealer: 0 },
      });
      gateB.resolve();
      await Promise.all([winB, concurrentPing, concurrentStartHand]);

      // Only 1 new batch call (total 2 across Hand 1 + Hand 2), and StoredRoom key is cleared for Hand 3!
      expect(d1.getBatchCalls()).toBe(2);
      expect(d1.sqlite.prepare('SELECT * FROM hands').all()).toHaveLength(2);
      const afterConcurrentStart = backing.map.get('session-snapshot') as StoredRoomShape;
      expect(afterConcurrentStart.lastRecordedHandKey).toBeUndefined();
      expect(afterConcurrentStart.state.phase).toBe('turn');
    } finally {
      d1.close();
    }
  });

  it('enforces MAX_ROOM_CONNECTIONS (64) in MatchRoom.onConnect and rejects the 65th socket cleanly before hello', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { room, addConn, removeConn } = await mountMatchRoom({ code: 'CAP64' });
    const fakeCtx = {} as never;

    expect(MAX_ROOM_CONNECTIONS).toBe(64);
    const accepted: FakeConn[] = [];
    for (let i = 0; i < MAX_ROOM_CONNECTIONS; i++) {
      const conn = addConn(`c${i}`);
      room.onConnect(conn as never, fakeCtx);
      expect(conn.closed).toBe(false);
      expect(conn.sent).toEqual([{ t: 'pong' }]);
      accepted.push(conn);
    }

    // 65th socket is rejected cleanly with ROOM_FULL error + close(1013) before hello.
    const excess = addConn('c64');
    room.onConnect(excess as never, fakeCtx);
    expect(excess.closed).toBe(true);
    expect(excess.closeCode).toBe(1013);
    expect(excess.sent).toEqual([
      { t: 'error', code: 'ROOM_FULL', detail: 'too many connections to room' },
    ]);
    removeConn('c64');

    // Once one existing socket leaves, a replacement connection is accepted again.
    removeConn(accepted[0]!.id);
    const replacement = addConn('cReplacement');
    room.onConnect(replacement as never, fakeCtx);
    expect(replacement.closed).toBe(false);
    expect(replacement.sent).toEqual([{ t: 'pong' }]);
  });

  it('refreshes LRU recency in MatchRoom.allowMessage so active rate-limited sockets are not evicted ahead of idle ones', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { room, addConn, send } = await mountMatchRoom({ code: 'LRU01' });

    // Exhaust abuser's 30-token general burst bucket (inserted first at the oldest Map slot).
    const abuser = addConn('cAbuser');
    for (let i = 0; i < 30; i++) {
      await send(abuser, { t: 'ping' });
    }
    abuser.sent.length = 0;
    await send(abuser, { t: 'ping' });
    expect(abuser.sent).toEqual([{ t: 'error', code: 'RATE_LIMIT', detail: 'too many messages' }]);

    // Fill the remaining MAX_SOCKET_BUCKETS - 1 slots with idle sockets.
    for (let i = 0; i < MAX_SOCKET_BUCKETS - 1; i++) {
      const idle = addConn(`cIdle_${i}`);
      await send(idle, { t: 'ping' });
    }
    expect(room.getRateLimiterStats().general).toBe(MAX_SOCKET_BUCKETS);

    // Abuser hits allowMessage again -> refreshes its LRU recency to the tail of the Map.
    abuser.sent.length = 0;
    await send(abuser, { t: 'ping' });
    expect(abuser.sent).toEqual([{ t: 'error', code: 'RATE_LIMIT', detail: 'too many messages' }]);

    // A brand-new socket arrives at full capacity -> must evict cIdle_0 (LRU), NOT cAbuser!
    const newcomer = addConn('cNewcomer');
    await send(newcomer, { t: 'ping' });
    expect(room.getRateLimiterStats().general).toBe(MAX_SOCKET_BUCKETS);

    // Abuser must STILL be rate-limited (bucket preserved, not reset).
    abuser.sent.length = 0;
    await send(abuser, { t: 'ping' });
    expect(abuser.sent).toEqual([{ t: 'error', code: 'RATE_LIMIT', detail: 'too many messages' }]);
  });

  it('retries failed /unregister via lobbyRetry + alarm when waiting host drops (guest connected) or room empties or dissolves', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    // Case 1: Host + Guest in waiting room -> Host disconnects -> publicSummary() drops to null ->
    // /unregister fails (500) -> persists lobby-retry + arms alarm -> recovers across hibernation wake!
    let unregisterStatus = 500;
    const registryFetch1 = async (url: string) =>
      url.endsWith('/unregister')
        ? new Response('err', { status: unregisterStatus })
        : new Response('ok', { status: 200 });

    const backing1 = createFakeDoStorage();
    const room1 = await mountMatchRoom({
      code: 'UNRG1',
      storage: backing1,
      registryFetch: registryFetch1,
    });
    const host1 = room1.addConn('cHost');
    const guest1 = room1.addConn('cGuest');
    await room1.send(host1, {
      t: 'hello',
      playerId: 'pHost',
      displayName: 'Host',
      matchCode: 'UNRG1',
    });
    await room1.send(guest1, {
      t: 'hello',
      playerId: 'pGuest',
      displayName: 'Guest',
      matchCode: 'UNRG1',
    });

    // Host disconnects while Guest remains connected -> triggers /unregister (fails 500).
    room1.removeConn('cHost');
    await room1.room.onClose(host1 as never);
    expect(room1.registryCalls.at(-1)?.url).toMatch(/\/unregister$/);
    expect(backing1.map.has('lobby-retry')).toBe(true);
    const retryAt1 = backing1.getAlarm()!;
    expect(retryAt1).toBe(Date.now() + 15_000);

    // Hibernate and wake on retry alarm when LobbyRegistry recovers.
    vi.setSystemTime(retryAt1);
    unregisterStatus = 200;
    backing1.setRawAlarm(null);
    const woken1 = await mountMatchRoom({
      code: 'UNRG1',
      storage: backing1,
      cold: true,
      registryFetch: registryFetch1,
    });
    woken1.addConn('cGuest', { playerId: 'pGuest', spectate: false });
    await woken1.room.alarm();
    expect(woken1.registryCalls.some((c) => c.url.endsWith('/unregister'))).toBe(true);
    expect(backing1.map.has('lobby-retry')).toBe(false);

    // Case 2: Dissolved room (HOST_LEFT) whose /unregister fails -> persists lobby-retry with room code,
    // recovers code on cold wake alarm, retries /unregister, and leaves storage + alarm clean!
    unregisterStatus = 500;
    const backing2 = createFakeDoStorage();
    const room2 = await mountMatchRoom({
      code: 'UNRG2',
      storage: backing2,
      registryFetch: registryFetch1,
    });
    const host2 = room2.addConn('cHost');
    await room2.send(host2, {
      t: 'hello',
      playerId: 'pHost',
      displayName: 'Host',
      matchCode: 'UNRG2',
    });
    room2.removeConn('cHost');
    await room2.send(host2, { t: 'leave' });

    // Snapshot was deleted on dissolve, but lobby-retry + alarm were armed to finish /unregister.
    expect(backing2.map.has('session-snapshot')).toBe(false);
    expect(backing2.map.has('lobby-retry')).toBe(true);
    const retryAt2 = backing2.getAlarm()!;
    expect(retryAt2).toBe(Date.now() + 15_000);

    // Cold wake on alarm with 0 sockets and no session-snapshot recovers code from lobby-retry and unregisters.
    vi.setSystemTime(retryAt2);
    unregisterStatus = 200;
    backing2.setRawAlarm(null);
    const woken2 = await mountMatchRoom({
      code: 'UNRG2',
      storage: backing2,
      cold: true,
      registryFetch: registryFetch1,
    });
    await woken2.room.alarm();
    expect(woken2.registryCalls.some((c) => c.url.endsWith('/unregister'))).toBe(true);
    expect(backing2.getRoomKeys()).toEqual([]);
    expect(backing2.getAlarm()).toBeNull();
  });

  it('flushes captured PendingHandRecord and PendingMatchRecord to D1 even when startHand or host leave mutates live state before ioQueue runs', async () => {
    const d1 = createCountingSqliteD1();
    try {
      // Scenario A: Fast startHand arrives while an earlier /register holds ioQueue.
      let pendingReg: Deferred<Response> | null = null;
      let regStarted: Deferred<void> | null = null;
      const registryFetch = async (url: string): Promise<Response> => {
        if (url.endsWith('/register') && pendingReg) {
          const gate = pendingReg;
          pendingReg = null;
          regStarted?.resolve();
          return gate.promise;
        }
        return new Response('ok', { status: 200 });
      };

      const backingA = createFakeDoStorage();
      const firstA = await mountMatchRoom({
        code: 'D1QUE',
        storage: backingA,
        statsDb: d1.db,
        registryFetch,
      });
      const hostA = firstA.addConn('cHost');
      await firstA.send(hostA, {
        t: 'hello',
        playerId: 'pHost',
        displayName: 'Host',
        matchCode: 'D1QUE',
      });
      for (const seat of [1, 2, 3] as const) {
        await firstA.send(hostA, { t: 'seatBot', seat, kind: 'passive' });
      }
      await firstA.send(hostA, {
        t: 'action',
        action: { t: 'setRules', rules: { faanMin: 0 } },
      });
      await firstA.send(hostA, {
        t: 'action',
        action: { t: 'startHand', seed: 61, dealer: 0 },
      });

      const snapA = backingA.map.get('session-snapshot') as StoredRoomShape;
      snapA.state = {
        ...snapA.state,
        phase: 'turn',
        turn: 0,
        hasDrawn: true,
        drewThisTurn: true,
        hands: {
          ...(snapA.state.hands as Record<number, unknown[]>),
          0: WINNING_14_TILES,
        },
      };
      backingA.map.set('session-snapshot', snapA);

      const roomA = await mountMatchRoom({
        code: 'D1QUE',
        storage: backingA,
        statsDb: d1.db,
        registryFetch,
        cold: true,
      });
      const hostWakeA = roomA.addConn('cHost', { playerId: 'pHost', spectate: false });
      await roomA.room.setName('D1QUE');

      // Block ioQueue with a spectator join /register call.
      pendingReg = createDeferred<Response>();
      regStarted = createDeferred<void>();
      const gateA = pendingReg;
      const specA = roomA.addConn('cSpec');
      const specHello = roomA.send(specA, {
        t: 'hello',
        playerId: 'pSpec',
        displayName: 'Watcher',
        matchCode: 'D1QUE',
        spectate: true,
      });
      await regStarted.promise;

      // While ioQueue is blocked: declareWin resolves Hand 1 AND startHand immediately starts Hand 2!
      const winP = roomA.send(hostWakeA, {
        t: 'action',
        action: { t: 'declareWin', seat: 0, selfDraw: true },
      });
      const nextHandP = roomA.send(hostWakeA, {
        t: 'action',
        action: { t: 'startHand', seed: 62, dealer: 0 },
      });
      gateA.resolve(new Response('ok', { status: 200 }));
      await Promise.all([specHello, winP, nextHandP]);

      expect(d1.sqlite.prepare('SELECT * FROM hands').all()).toHaveLength(1);
      const afterA = backingA.map.get('session-snapshot') as StoredRoomShape;
      expect(afterA.state.phase).toBe('turn');
      expect(afterA.lastRecordedHandKey).toBeUndefined();

      // Scenario B: Final hand of East match resolves AND host immediately leaves (dissolving room)
      // while an earlier /register holds ioQueue -> BOTH hand & match rows MUST still land in D1!
      const backingB = createFakeDoStorage();
      const firstB = await mountMatchRoom({
        code: 'D1QMT',
        storage: backingB,
        statsDb: d1.db,
        registryFetch,
      });
      const hostB = firstB.addConn('cHost');
      await firstB.send(hostB, {
        t: 'hello',
        playerId: 'pHost',
        displayName: 'Host',
        matchCode: 'D1QMT',
      });
      for (const seat of [1, 2, 3] as const) {
        await firstB.send(hostB, { t: 'seatBot', seat, kind: 'passive' });
      }
      await firstB.send(hostB, {
        t: 'action',
        action: { t: 'setRules', rules: { matchLength: 'east', faanMin: 0 } },
      });
      await firstB.send(hostB, {
        t: 'action',
        action: { t: 'startHand', seed: 71, dealer: 0 },
      });

      const snapB = backingB.map.get('session-snapshot') as StoredRoomShape;
      snapB.handNo = 4;
      snapB.state = {
        ...snapB.state,
        phase: 'turn',
        dealer: 3,
        roundStartDealer: 0,
        prevailingWind: 'E',
        turn: 0,
        hasDrawn: true,
        drewThisTurn: true,
        hands: {
          ...(snapB.state.hands as Record<number, unknown[]>),
          0: WINNING_14_TILES,
        },
      };
      backingB.map.set('session-snapshot', snapB);

      const roomB = await mountMatchRoom({
        code: 'D1QMT',
        storage: backingB,
        statsDb: d1.db,
        registryFetch,
        cold: true,
      });
      const hostWakeB = roomB.addConn('cHost', { playerId: 'pHost', spectate: false });
      await roomB.room.setName('D1QMT');

      pendingReg = createDeferred<Response>();
      regStarted = createDeferred<void>();
      const gateB = pendingReg;
      const specB = roomB.addConn('cSpec');
      const specHelloB = roomB.send(specB, {
        t: 'hello',
        playerId: 'pSpec',
        displayName: 'Watcher',
        matchCode: 'D1QMT',
        spectate: true,
      });
      await regStarted.promise;

      const winMatchP = roomB.send(hostWakeB, {
        t: 'action',
        action: { t: 'declareWin', seat: 0, selfDraw: true },
      });
      roomB.removeConn('cSpec');
      roomB.removeConn('cHost');
      const leaveMatchP = roomB.send(hostWakeB, { t: 'leave' });

      gateB.resolve(new Response('ok', { status: 200 }));
      await Promise.all([specHelloB, winMatchP, leaveMatchP]);

      expect(d1.sqlite.prepare('SELECT * FROM hands').all()).toHaveLength(2);
      expect(d1.sqlite.prepare('SELECT * FROM matches').all()).toHaveLength(1);
      expect(backingB.map.size).toBe(0);
      expect(backingB.getAlarm()).toBeNull();
    } finally {
      d1.close();
    }
  });

  it('never writes immortal orphan session-snapshot rows to DO storage for probes, ping, rejected hello, or spectator-only sockets', async () => {
    const backing = createFakeDoStorage();
    const { room, addConn, removeConn, send, registryCalls } = await mountMatchRoom({
      code: 'PRB01',
      storage: backing,
    });
    const probe = addConn('cProbe');
    room.onConnect(probe as never, {} as never);

    await send(probe, { t: 'ping' });
    await room.onMessage(probe as never, '{not-json');
    await send(probe, { t: 'hello', playerId: '' });
    await send(probe, {
      t: 'hello',
      playerId: 'p1',
      displayName: 'WrongCode',
      matchCode: 'ZZZZZ',
    });
    await send(probe, {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Watcher',
      matchCode: 'PRB01',
      spectate: true,
    });

    removeConn('cProbe');
    await room.onClose(probe as never);

    expect(backing.getRoomPutCalls()).toBe(0);
    expect(backing.getRoomKeys()).toEqual([]);
    expect(backing.getAlarm()).toBeNull();
    expect(registryCalls).toHaveLength(0);
  });

  it('onError clears socket state and closes with 1011 so hibernation wake never creates a hybrid zombie seat', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const backing = createFakeDoStorage();
    const first = await mountMatchRoom({ code: 'ERR01', storage: backing });
    const host = first.addConn('cHost');
    await first.send(host, {
      t: 'hello',
      playerId: 'pHost',
      displayName: 'Host',
      matchCode: 'ERR01',
    });
    for (const seat of [1, 2, 3] as const) {
      await first.send(host, { t: 'seatBot', seat, kind: 'passive' });
    }
    await first.send(host, {
      t: 'action',
      action: { t: 'startHand', seed: 11, dealer: 0 },
    });

    // Socket errors out while still present -> onError must clear state and close(1011).
    await first.room.onError(host as never, new Error('simulated transport reset'));
    expect(host.state).toEqual({});
    expect(host.closed).toBe(true);
    expect(host.closeCode).toBe(1011);
    expect(host.closeReason).toBe('socket error');

    // Simulate hibernation wake where the errored socket (with cleared state {}) somehow lingers:
    // seat 0 must stay cleanly disconnected with stand-in bot, NOT bound as a hybrid zombie seat.
    const wokenCleared = await mountMatchRoom({ code: 'ERR01', storage: backing, cold: true });
    wokenCleared.addConn('cHost', host.state);
    await wokenCleared.room.setName('ERR01');
    const snapAfterClearedWake = backing.map.get('session-snapshot') as StoredRoomShape & {
      seats: Record<
        number,
        { playerId: string | null; botAutoInstalled: boolean; disconnectedSinceMs: number | null }
      >;
    };
    expect(snapAfterClearedWake.seats[0]!.botAutoInstalled).toBe(true);
    expect(snapAfterClearedWake.seats[0]!.disconnectedSinceMs).not.toBeNull();

    // Also verify resilience when conn.setState or conn.close throws inside onError.
    const throwingRoom = await mountMatchRoom({ code: 'ERR02' });
    const flaky = throwingRoom.addConn('cFlaky');
    await throwingRoom.send(flaky, {
      t: 'hello',
      playerId: 'pFlaky',
      displayName: 'Flaky',
      matchCode: 'ERR02',
    });
    flaky.setState = () => {
      throw new Error('state failed');
    };
    flaky.close = () => {
      throw new Error('close failed');
    };
    await expect(
      throwingRoom.room.onError(flaky as never, new Error('boom')),
    ).resolves.toBeUndefined();

    // Defense-in-depth: even if a legacy snapshot has a detached stand-in seat AND a live socket
    // with { playerId: 'pHost' } survives hibernation, onStart reconciles cleanly (no hybrid seat).
    const wokenLive = await mountMatchRoom({ code: 'ERR01', storage: backing, cold: true });
    const survivedHost = wokenLive.addConn('cHost', { playerId: 'pHost', spectate: false });
    await wokenLive.room.setName('ERR01');

    const lobbyMsg = survivedHost.sent.find(
      (m): m is { t: 'lobby'; players: { seat: number; connected: boolean; isBot: boolean }[] } =>
        typeof m === 'object' && m !== null && (m as { t?: unknown }).t === 'lobby',
    );
    expect(lobbyMsg?.players[0]).toMatchObject({ seat: 0, connected: true, isBot: false });
    const repairedSnap = backing.map.get('session-snapshot') as StoredRoomShape & {
      botActionDeadline: number | null;
      seats: Record<
        number,
        { playerId: string | null; botAutoInstalled: boolean; disconnectedSinceMs: number | null }
      >;
    };
    expect(repairedSnap.seats[0]!.playerId).toBe('pHost');
    expect(repairedSnap.seats[0]!.botAutoInstalled).toBe(false);
    expect(repairedSnap.seats[0]!.disconnectedSinceMs).toBeNull();
    expect(repairedSnap.botActionDeadline).toBeNull();
  });

  it('unregisters ghost waiting lobby when host drops after a failed post-hibernation /register while a guest remains connected', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    let registerStatus = 200;
    let unregisterStatus = 200;
    const registryFetch = async (url: string) =>
      url.endsWith('/unregister')
        ? new Response('status', { status: unregisterStatus })
        : new Response('status', { status: registerStatus });

    // 1. Pre-hibernation: Host + Guest join waiting room -> /register succeeds (200).
    const backing = createFakeDoStorage();
    const first = await mountMatchRoom({ code: 'GHOST1', storage: backing, registryFetch });
    const host1 = first.addConn('cHost');
    const guest1 = first.addConn('cGuest');
    await first.send(host1, {
      t: 'hello',
      playerId: 'pHost',
      displayName: 'Host',
      matchCode: 'GHOST1',
    });
    await first.send(guest1, {
      t: 'hello',
      playerId: 'pGuest',
      displayName: 'Guest',
      matchCode: 'GHOST1',
    });
    expect(first.registryCalls.at(-1)?.url).toMatch(/\/register$/);

    // 2. Wake from hibernation while /register fails (500): lastSummaryJSON stays null,
    //    lobby-retry is persisted with action: 'register'.
    registerStatus = 500;
    const woken = await mountMatchRoom({
      code: 'GHOST1',
      storage: backing,
      cold: true,
      registryFetch,
    });
    const hostWake = woken.addConn('cHost', { playerId: 'pHost', spectate: false });
    const guestWake = woken.addConn('cGuest', { playerId: 'pGuest', spectate: false });
    await woken.room.setName('GHOST1');
    expect(woken.registryCalls.map((c) => new URL(c.url).pathname)).toEqual(['/register']);
    expect(backing.map.get('lobby-retry')).toMatchObject({ action: 'register', room: 'GHOST1' });

    // 3. Host disconnects while Guest REMAINS connected -> MUST call /unregister immediately
    //    (NOT delete lobby-retry and leave a ghost waiting room in LobbyRegistry)!
    registerStatus = 200;
    unregisterStatus = 200;
    woken.removeConn('cHost');
    await woken.room.onClose(hostWake as never);

    expect(woken.registryCalls.map((c) => new URL(c.url).pathname)).toEqual([
      '/register',
      '/unregister',
    ]);
    expect(backing.map.has('lobby-retry')).toBe(false);

    // Subsequent guest messages must NOT spam extra /unregister calls once cleanly unregistered.
    const callsAfterUnregister = woken.registryCalls.length;
    await woken.send(guestWake, { t: 'ping' });
    await woken.send(guestWake, { t: 'chat', text: 'host left' });
    expect(woken.registryCalls).toHaveLength(callsAfterUnregister);

    // 4. Double-failure variant: post-wake /register fails (500), then host drops via onError
    //    while guest stays connected AND /unregister also fails (500) -> persists unregister retry
    //    and succeeds on the next wake alarm!
    const backing2 = createFakeDoStorage();
    registerStatus = 200;
    unregisterStatus = 200;
    const first2 = await mountMatchRoom({ code: 'GHOST2', storage: backing2, registryFetch });
    const h2 = first2.addConn('cHost');
    const g2 = first2.addConn('cGuest');
    await first2.send(h2, {
      t: 'hello',
      playerId: 'pHost',
      displayName: 'Host',
      matchCode: 'GHOST2',
    });
    await first2.send(g2, {
      t: 'hello',
      playerId: 'pGuest',
      displayName: 'Guest',
      matchCode: 'GHOST2',
    });

    registerStatus = 500;
    unregisterStatus = 500;
    const woken2 = await mountMatchRoom({
      code: 'GHOST2',
      storage: backing2,
      cold: true,
      registryFetch,
    });
    const h2Wake = woken2.addConn('cHost', { playerId: 'pHost', spectate: false });
    woken2.addConn('cGuest', { playerId: 'pGuest', spectate: false });
    await woken2.room.setName('GHOST2');
    expect(backing2.map.get('lobby-retry')).toMatchObject({ action: 'register', room: 'GHOST2' });

    woken2.removeConn('cHost');
    await woken2.room.onError(h2Wake as never, new Error('host socket dropped'));
    expect(woken2.registryCalls.map((c) => new URL(c.url).pathname)).toEqual([
      '/register',
      '/unregister',
    ]);
    expect(backing2.map.get('lobby-retry')).toMatchObject({ action: 'unregister', room: 'GHOST2' });
    const retryAt = backing2.getAlarm()!;
    expect(retryAt).toBe(Date.now() + 15_000);

    // Recover across hibernation wake on alarm -> completes /unregister and clears lobby-retry.
    vi.setSystemTime(retryAt);
    unregisterStatus = 200;
    backing2.setRawAlarm(null);
    const woken2Retry = await mountMatchRoom({
      code: 'GHOST2',
      storage: backing2,
      cold: true,
      registryFetch,
    });
    woken2Retry.addConn('cGuest', { playerId: 'pGuest', spectate: false });
    await woken2Retry.room.alarm();
    expect(woken2Retry.registryCalls.some((c) => c.url.endsWith('/unregister'))).toBe(true);
    expect(backing2.map.has('lobby-retry')).toBe(false);
  });
});
