import type { LobbySummary, ServerMessage } from '@mahjong/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LobbyRegistry } from '../src/LobbyRegistry.js';
import { MatchRoom } from '../src/MatchRoom.js';

function createRegistryState(initialEntries: Record<string, unknown> = {}) {
  const map = new Map<string, unknown>(Object.entries(initialEntries));
  const state = {
    storage: {
      async get<T>(key: string): Promise<T | undefined> {
        return map.get(key) as T | undefined;
      },
      async put(key: string, value: unknown): Promise<void> {
        map.set(key, value);
      },
      async delete(key: string | string[]): Promise<boolean | number> {
        if (Array.isArray(key)) {
          let count = 0;
          for (const k of key) if (map.delete(k)) count++;
          return count;
        }
        return map.delete(key);
      },
      async list<T>(): Promise<Map<string, T>> {
        return new Map(map as Map<string, T>);
      },
    },
    blockConcurrencyWhile(fn: () => Promise<void>) {
      return fn();
    },
  } as unknown as DurableObjectState;
  return { state, map };
}

function makeLobby(code: string, overrides: Partial<LobbySummary> = {}): LobbySummary {
  const base: LobbySummary = {
    code,
    hostName: `Host-${code}`,
    humanCount: 1,
    botCount: 0,
    totalSeats: 4,
    isInProgress: false,
    viewers: 0,
    matchLength: 'endless',
    payoutMode: 'linear',
    extendedYaku: false,
    rules: {
      faanMin: 0,
      allowSevenPairs: true,
      allowThirteenOrphans: true,
      turnTimeoutMs: 0,
      claimWindowMs: 3000,
    },
  };
  return {
    ...base,
    ...overrides,
    rules: { ...base.rules, ...(overrides.rules ?? {}) },
  };
}

function postJson(path: string, body: unknown): Request {
  return new Request(`http://internal${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function createFakeRoomStorage() {
  const map = new Map<string, unknown>();
  let alarm: number | null = null;
  const storage: Record<string, unknown> = {
    async get<T>(key: string): Promise<T | undefined> {
      const val = map.get(key);
      return val === undefined ? undefined : (structuredClone(val) as T);
    },
    async put(key: string, value: unknown): Promise<void> {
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
      alarm = ms;
    },
    async deleteAlarm(): Promise<void> {
      alarm = null;
    },
    async getAlarm(): Promise<number | null> {
      return alarm;
    },
  };
  return { map, storage, getAlarm: () => alarm };
}

interface FakeConn {
  id: string;
  server: string;
  state: unknown;
  sent: ServerMessage[];
  closed: boolean;
  send(data: string): void;
  close(): void;
  setState(next: unknown): void;
}

function makeConn(id: string, server: string, initialState: unknown = null): FakeConn {
  return {
    id,
    server,
    state: initialState,
    sent: [],
    closed: false,
    send(data: string) {
      this.sent.push(JSON.parse(data) as ServerMessage);
    },
    close() {
      this.closed = true;
    },
    setState(next: unknown) {
      this.state = next;
    },
  };
}

/** A real `MatchRoom` that lists itself in a real `LobbyRegistry`. */
async function mountRoom(code: string, registry: LobbyRegistry) {
  const backing = createFakeRoomStorage();
  const env = {
    QUICK_MATCH_COUNTDOWN_MS: '5000',
    LobbyRegistry: {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: (input: RequestInfo | URL, init?: RequestInit) =>
          registry.fetch(input instanceof Request ? input : new Request(input, init)),
      }),
    },
  };
  const conns = new Map<string, FakeConn>();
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
    value: (raw: string) => {
      const parsed = JSON.parse(raw) as ServerMessage;
      for (const c of conns.values()) c.sent.push(parsed);
    },
    configurable: true,
  });
  await room.setName(code);
  return { room, conns };
}

async function quickMatch(registry: LobbyRegistry) {
  const res = await registry.fetch(postJson('/quick-match', {}));
  return (await res.json()) as { matchCode: string; created: boolean };
}

describe('LobbyRegistry & MatchRoom quick matchmaking', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('pairs concurrent POST /quick-match calls into one room, overflows at 4 seats, excludes private rooms, and keeps storage consistent', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000_000);

    let seq = 0;
    const codes = ['QM001', 'QM002', 'QM003'];
    const { state, map } = createRegistryState();
    const registry = new LobbyRegistry(state, undefined, () => codes[seq++] ?? `EX${seq}`);
    await Promise.resolve();

    // Pre-existing private/manual room (quickMatch: false) must NEVER receive quick-match players.
    await registry.fetch(
      postJson('/register', {
        code: 'PRIV1',
        summary: makeLobby('PRIV1', { humanCount: 1, quickMatch: false }),
      }),
    );

    const results = await Promise.all(
      Array.from({ length: 5 }, () => registry.fetch(postJson('/quick-match', {}))),
    );
    const payloads = (await Promise.all(results.map((r) => r.json()))) as {
      matchCode: string;
      created: boolean;
    }[];

    expect(payloads[0]).toEqual({ matchCode: 'QM001', created: true });
    expect(payloads[1]).toEqual({ matchCode: 'QM001', created: false });
    expect(payloads[2]).toEqual({ matchCode: 'QM001', created: false });
    expect(payloads[3]).toEqual({ matchCode: 'QM001', created: false });
    expect(payloads[4]).toEqual({ matchCode: 'QM002', created: true });
    expect(payloads.some((p) => p.matchCode === 'PRIV1')).toBe(false);

    // Once QM001 registers with 2 humans, storage size still matches /list exactly.
    await registry.fetch(
      postJson('/register', {
        code: 'QM001',
        summary: makeLobby('QM001', {
          humanCount: 2,
          quickMatch: true,
          quickMatchDeadlineMs: 10_020_000,
        }),
      }),
    );

    const finalList = (await (
      await registry.fetch(new Request('http://internal/list'))
    ).json()) as {
      lobbies: LobbySummary[];
    };
    expect(finalList.lobbies.map((l) => l.code).sort()).toEqual(['PRIV1', 'QM001']);
    expect(map.size).toBe(finalList.lobbies.length);
  });

  it('persists quick-match countdown across DO hibernation and bot-fills on alarm', async () => {
    vi.useFakeTimers();
    const t0 = 50_000_000;
    vi.setSystemTime(t0);

    const backing = createFakeRoomStorage();
    const registryCalls: { url: string; body: unknown }[] = [];
    const env = {
      QUICK_MATCH_COUNTDOWN_MS: '3000',
      LobbyRegistry: {
        idFromName: (name: string) => name,
        get: () => ({
          async fetch(input: RequestInfo | URL, init?: RequestInit) {
            registryCalls.push({
              url: typeof input === 'string' ? input : input.toString(),
              body: init?.body ? JSON.parse(String(init.body)) : undefined,
            });
            return new Response('ok', { status: 200 });
          },
        }),
      },
    };

    const mount = async (cold: boolean, restoredConns: FakeConn[] = []) => {
      const conns = new Map<string, FakeConn>(restoredConns.map((c) => [c.id, c]));
      const ctx = {
        id: { toString: () => 'QM777' },
        storage: backing.storage,
        getWebSockets: () => (cold ? restoredConns : []),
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
        value: (raw: string) => {
          const parsed = JSON.parse(raw) as ServerMessage;
          for (const c of conns.values()) c.sent.push(parsed);
        },
        configurable: true,
      });
      if (!cold) await room.setName('QM777');
      return { room, conns };
    };

    const first = await mount(false);
    const hostConn = makeConn('c-host', 'QM777');
    first.conns.set(hostConn.id, hostConn);
    await first.room.onMessage(
      hostConn as never,
      JSON.stringify({
        t: 'hello',
        playerId: 'p-host',
        displayName: 'Host',
        matchCode: 'QM777',
        quickMatch: true,
      }),
    );

    expect(backing.getAlarm()).toBe(t0 + 3_000);
    const initialLobby = hostConn.sent.find((m) => m.t === 'lobby');
    expect(initialLobby).toMatchObject({
      t: 'lobby',
      matchmaking: { deadlineMs: t0 + 3_000, totalMs: 3_000 },
    });

    // Simulate DO hibernation wake right at countdown expiry: reconstruct MatchRoom cold from storage.
    vi.setSystemTime(t0 + 3_000);
    hostConn.sent = [];
    const woken = await mount(true, [hostConn]);
    await woken.room.alarm();

    const postAlarmLobby = hostConn.sent.filter((m) => m.t === 'lobby').pop();
    expect(postAlarmLobby?.t === 'lobby' ? postAlarmLobby.players : []).toHaveLength(4);
    expect(
      postAlarmLobby?.t === 'lobby' ? postAlarmLobby.players.filter((p) => p.isBot) : [],
    ).toHaveLength(3);
    expect(postAlarmLobby?.t === 'lobby' ? (postAlarmLobby.matchmaking ?? null) : null).toBeNull();

    const postAlarmState = hostConn.sent.filter((m) => m.t === 'delta' || m.t === 'state').pop();
    expect(
      postAlarmState && (postAlarmState.t === 'delta' || postAlarmState.t === 'state')
        ? postAlarmState.state.phase
        : 'waiting',
    ).not.toBe('waiting');
    const lastReg = registryCalls.filter((c) => c.url.endsWith('/register')).pop()?.body as
      | { summary?: LobbySummary }
      | undefined;
    expect(lastReg?.summary).toMatchObject({
      isInProgress: true,
      humanCount: 1,
      botCount: 3,
    });
  });

  it('keeps requested faanMin=3 reservation aligned when MatchRoom registers before client setRules arrives', async () => {
    vi.useFakeTimers();
    const t0 = 60_000_000;
    vi.setSystemTime(t0);

    let seq = 0;
    const codes = ['QM001', 'QM002', 'QM003'];
    const { state } = createRegistryState();
    const registry = new LobbyRegistry(state, undefined, () => codes[seq++] ?? `EX${seq}`);
    await Promise.resolve();

    // Caller 1 requests Quick Match with faanMin: 3 -> reserved as QM001.
    const q1 = (await (await registry.fetch(postJson('/quick-match', { faanMin: 3 }))).json()) as {
      matchCode: string;
      created: boolean;
    };
    expect(q1).toEqual({ matchCode: 'QM001', created: true });

    // Caller 1 opens MatchRoom('QM001') and sends hello before useLobbyPrefsApply sends setRules({ faanMin: 3 }).
    const { room, conns } = await mountRoom('QM001', registry);

    const c1 = makeConn('c1', 'QM001');
    conns.set(c1.id, c1);
    await room.onMessage(
      c1 as never,
      JSON.stringify({
        t: 'hello',
        playerId: 'p1',
        displayName: 'P1',
        matchCode: 'QM001',
        quickMatch: true,
      }),
    );

    // Caller 2 also queues with faanMin: 3 right after P1's hello -> must pair into QM001, not split into QM002.
    const q2 = (await (await registry.fetch(postJson('/quick-match', { faanMin: 3 }))).json()) as {
      matchCode: string;
      created: boolean;
    };
    expect(q2).toEqual({ matchCode: 'QM001', created: false });

    // Caller 3 queues with faanMin: 0 -> must NOT be placed into P1's faanMin: 3 room.
    const q3 = (await (await registry.fetch(postJson('/quick-match', { faanMin: 0 }))).json()) as {
      matchCode: string;
      created: boolean;
    };
    expect(q3).toEqual({ matchCode: 'QM002', created: true });
  });

  it('keeps pairing players into a room whose host dropped, until everyone is gone', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(70_000_000);
    const codes = ['QM001', 'QM002'];
    const registry = new LobbyRegistry(
      createRegistryState().state,
      undefined,
      () => codes.shift() ?? 'EXTRA',
    );
    expect(await quickMatch(registry)).toEqual({ matchCode: 'QM001', created: true });

    const { room, conns } = await mountRoom('QM001', registry);
    const join = async (id: string) => {
      const conn = makeConn(id, 'QM001');
      conns.set(id, conn);
      const hello = { t: 'hello', playerId: id, displayName: id, matchCode: 'QM001' };
      await room.onMessage(conn as never, JSON.stringify({ ...hello, quickMatch: true }));
      return conn;
    };
    const drop = async (conn: FakeConn) => {
      conns.delete(conn.id);
      await room.onClose(conn as never);
    };
    const host = await join('host');
    const guest = await join('guest');

    await drop(host);
    expect(await quickMatch(registry)).toEqual({ matchCode: 'QM001', created: false });

    await drop(guest);
    expect(await quickMatch(registry)).toEqual({ matchCode: 'QM002', created: true });
  });

  it('sends nobody new to a room that starts within two seconds', async () => {
    vi.useFakeTimers();
    const now = 80_000_000;
    vi.setSystemTime(now);
    const registry = new LobbyRegistry(createRegistryState().state, undefined, () => 'QM001');
    const register = (code: string, msLeft: number) =>
      registry.fetch(
        postJson('/register', {
          code,
          summary: makeLobby(code, { quickMatch: true, quickMatchDeadlineMs: now + msLeft }),
        }),
      );

    await register('SOON1', 2_000);
    expect(await quickMatch(registry)).toEqual({ matchCode: 'QM001', created: true });
    // The room just reserved has no countdown yet, so it goes on filling up.
    expect(await quickMatch(registry)).toEqual({ matchCode: 'QM001', created: false });

    await register('OPEN1', 2_001);
    expect(await quickMatch(registry)).toEqual({ matchCode: 'OPEN1', created: false });

    // Only the search passes it over: the lobby browser still shows it.
    const list = (await (await registry.fetch(new Request('http://internal/list'))).json()) as {
      lobbies: LobbySummary[];
    };
    expect(list.lobbies.map((l) => l.code)).toContain('SOON1');
  });
});
