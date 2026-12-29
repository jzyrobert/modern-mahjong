import type { ClientMessage, LobbySummary, ServerMessage } from '@mahjong/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSoloTransport } from './solo-transport';
import {
  createWsTransport,
  EARLY_MESSAGES_MAX,
  EARLY_MESSAGES_MS,
  fetchLobbyList,
  type TransportStatus,
} from './transport';

class FakeWebSocket {
  sent: ClientMessage[] = [];
  closed = false;
  closeCalls = 0;
  private readonly listeners = new Map<string, Set<(ev: { data?: string }) => void>>();

  constructor(readonly url: string) {}

  addEventListener(type: string, cb: (ev: { data?: string }) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(cb);
  }

  send(raw: string): void {
    this.sent.push(JSON.parse(raw) as ClientMessage);
  }

  close(): void {
    this.closeCalls += 1;
    if (this.closed) return;
    this.closed = true;
    setTimeout(() => this.emit('close'), 0);
  }

  emit(type: string, ev: { data?: string } = {}): void {
    for (const cb of this.listeners.get(type) ?? []) cb(ev);
  }
}

describe('createWsTransport close lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function createHarness(pingIntervalMs = 1_000, pongTimeoutMs = 500) {
    let socket!: FakeWebSocket;
    class StubWS extends FakeWebSocket {
      constructor(url: string) {
        super(url);
        socket = this;
      }
    }
    const messages: ServerMessage[] = [];
    const statuses: TransportStatus[] = [];
    const transport = createWsTransport({
      wsUrl: 'ws://example.test/ws',
      hello: { t: 'hello', playerId: 'p1', displayName: 'Tester', matchCode: 'ABCDE' },
      heartbeat: { pingIntervalMs, pongTimeoutMs },
      WebSocketImpl: StubWS as unknown as typeof WebSocket,
    });
    transport.onMessage((m) => messages.push(m));
    transport.onStatus((s) => statuses.push(s));
    return { socket, transport, messages, statuses };
  }

  it('suppresses onStatus("closed") and message delivery after explicit close()', () => {
    const { socket, transport, messages, statuses } = createHarness();
    socket.emit('open');
    expect(statuses).toEqual(['connecting', 'open']);

    transport.close();
    expect(transport.status()).toBe('closed');
    expect(socket.closed).toBe(true);

    // Underlying socket emits async close + a stray message after close().
    vi.advanceTimersByTime(0);
    socket.emit('message', { data: JSON.stringify({ t: 'pong' }) });
    transport.send({ t: 'leave' });

    expect(statuses).toEqual(['connecting', 'open']);
    expect(messages).toEqual([]);
    // Only the initial hello was sent.
    expect(socket.sent).toHaveLength(1);
    expect(socket.sent[0]).toMatchObject({ t: 'hello' });
    // Heartbeat timers must be fully cleared.
    expect(vi.getTimerCount()).toBe(0);
  });

  it('closes immediately without sending hello or starting heartbeat if open arrives after close()', () => {
    const { socket, transport, statuses } = createHarness(1_000, 500);
    expect(statuses).toEqual(['connecting']);

    // Close while still connecting, before `open` fires.
    transport.close();
    expect(transport.status()).toBe('closed');
    expect(socket.closeCalls).toBe(1);

    // Clear the async close timer scheduled by FakeWebSocket.close(), then
    // simulate a late `open` race from the underlying WebSocket.
    vi.advanceTimersByTime(0);
    socket.emit('open');

    expect(socket.closeCalls).toBe(2);
    expect(transport.status()).toBe('closed');
    expect(statuses).toEqual(['connecting']);
    expect(socket.sent).toEqual([]);
    // No 5 s / 1 s heartbeat interval or pong timeout was leaked.
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(socket.sent).toEqual([]);
  });

  it('clears an in-flight heartbeat pong timer on explicit close()', () => {
    const { socket, transport, statuses } = createHarness(1_000, 500);
    socket.emit('open');
    vi.advanceTimersByTime(1_000);
    expect(socket.sent).toHaveLength(2); // hello + ping

    transport.close();
    vi.advanceTimersByTime(0);
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(10_000);
    expect(statuses).toEqual(['connecting', 'open']);
    expect(socket.sent).toHaveLength(2);
  });

  it('still notifies onStatus("closed") when the remote socket closes unexpectedly', () => {
    const { socket, transport, statuses } = createHarness(1_000, 500);
    socket.emit('open');
    expect(statuses).toEqual(['connecting', 'open']);

    socket.emit('close');
    expect(transport.status()).toBe('closed');
    expect(statuses).toEqual(['connecting', 'open', 'closed']);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('createWsTransport before anyone listens', () => {
  // The app listens from React effects, which can run after the server's answer.
  const setUp = () => {
    let socket!: FakeWebSocket;
    class StubWS extends FakeWebSocket {
      constructor(url: string) {
        super(url);
        socket = this;
      }
    }
    const transport = createWsTransport({
      wsUrl: 'ws://example.test/ws',
      hello: { t: 'hello', playerId: 'p1', displayName: 'Tester', matchCode: 'ABCDE' },
      heartbeat: { pingIntervalMs: 0 },
      WebSocketImpl: StubWS as unknown as typeof WebSocket,
    });
    const receive = (code: string) =>
      socket.emit('message', { data: JSON.stringify({ t: 'error', code }) });
    return { socket, transport, receive };
  };
  const codeOf = (m: ServerMessage) => (m.t === 'error' ? m.code : m.t);

  it('gives early messages to both first listeners, once each and in order', async () => {
    const { socket, transport, receive } = setUp();
    socket.emit('open');
    receive('FIRST');
    receive('SECOND');

    const router: string[] = [];
    const sideChannel: string[] = [];
    transport.onMessage((m) => router.push(codeOf(m)));
    transport.onMessage((m) => sideChannel.push(codeOf(m)));
    await Promise.resolve();
    receive('THIRD');

    expect(router).toEqual(['FIRST', 'SECOND', 'THIRD']);
    expect(sideChannel).toEqual(['FIRST', 'SECOND', 'THIRD']);
  });

  it('gives an early message before the news that the server has closed', async () => {
    const { socket, transport, receive } = setUp();
    socket.emit('open');
    receive('ROOM_FULL');
    socket.emit('close');

    const heard: string[] = [];
    transport.onStatus((s) => heard.push(s));
    transport.onMessage((m) => heard.push(codeOf(m)));
    await Promise.resolve();

    expect(heard.filter((h) => h !== 'open')).toEqual(['ROOM_FULL', 'closed']);
    expect(transport.status()).toBe('closed');
  });

  it('drops early messages when it is closed here first', async () => {
    const { socket, transport, receive } = setUp();
    socket.emit('open');
    receive('FIRST');

    const heard: string[] = [];
    transport.onMessage((m) => heard.push(codeOf(m)));
    transport.close();
    transport.onMessage((m) => heard.push(codeOf(m)));
    await Promise.resolve();
    receive('SECOND');

    expect(heard).toEqual([]);
    expect(transport.status()).toBe('closed');
  });

  it('keeps nothing for later once the first listener has come and gone', async () => {
    const { socket, transport, receive } = setUp();
    socket.emit('open');
    receive('FIRST');

    const before: string[] = [];
    const stop = transport.onMessage((m) => before.push(codeOf(m)));
    await Promise.resolve();
    stop();
    receive('SECOND');

    const after: string[] = [];
    transport.onMessage((m) => after.push(codeOf(m)));
    await Promise.resolve();
    receive('THIRD');

    expect(before).toEqual(['FIRST']);
    expect(after).toEqual(['THIRD']);
  });

  it('drops the rest when a listener closes it on an early message', async () => {
    const { socket, transport, receive } = setUp();
    socket.emit('open');
    receive('FIRST');
    receive('SECOND');

    const heard: string[] = [];
    transport.onMessage((m) => {
      heard.push(codeOf(m));
      transport.close();
    });
    transport.onMessage((m) => heard.push(codeOf(m)));
    await Promise.resolve();

    expect(heard).toEqual(['FIRST']);
  });

  describe('with nobody listening for messages', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('still tells a status listener that the server has closed, and sends nothing more', () => {
      const { socket, transport, receive } = setUp();
      const statuses: TransportStatus[] = [];
      transport.onStatus((s) => statuses.push(s));
      socket.emit('open');
      receive('ROOM_FULL');
      socket.emit('close');

      expect(transport.status()).toBe('closed');
      transport.send({ t: 'leave' });
      expect(socket.sent).toHaveLength(1);

      vi.advanceTimersByTime(EARLY_MESSAGES_MS);
      expect(statuses).toEqual(['connecting', 'open', 'closed']);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('forgets early messages after a while', async () => {
      const { socket, transport, receive } = setUp();
      socket.emit('open');
      receive('FIRST');
      vi.advanceTimersByTime(EARLY_MESSAGES_MS);
      receive('SECOND');

      const heard: string[] = [];
      transport.onMessage((m) => heard.push(codeOf(m)));
      await Promise.resolve();
      receive('THIRD');

      expect(heard).toEqual(['THIRD']);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('gives up on a flood of early messages', async () => {
      const { socket, transport, receive } = setUp();
      socket.emit('open');
      for (let i = 0; i <= EARLY_MESSAGES_MAX; i++) receive(`EARLY_${i}`);
      expect(vi.getTimerCount()).toBe(0);

      const heard: string[] = [];
      transport.onMessage((m) => heard.push(codeOf(m)));
      await Promise.resolve();
      receive('LATER');

      expect(heard).toEqual(['LATER']);
    });

    it('leaves no timer behind when it is closed here', () => {
      const { socket, transport, receive } = setUp();
      socket.emit('open');
      receive('FIRST');
      expect(vi.getTimerCount()).toBe(1);
      transport.close();
      vi.advanceTimersByTime(0);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});

describe('createSoloTransport close lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('clears listeners before setting status to closed so close() does not fire onStatus("closed")', () => {
    const transport = createSoloTransport({ playerId: 'p1', displayName: 'Tester' });
    const statuses: TransportStatus[] = [];
    const messages: ServerMessage[] = [];
    transport.onStatus((s) => statuses.push(s));
    transport.onMessage((m) => messages.push(m));
    expect(statuses).toEqual(['open']);

    transport.close();
    expect(transport.status()).toBe('closed');
    expect(statuses).toEqual(['open']);

    // Deferred init timer is cancelled and further sends are ignored.
    vi.advanceTimersByTime(10_000);
    transport.send({ t: 'chat', text: 'hello after close' });
    expect(messages).toEqual([]);
  });
});

function makeValidLobby(overrides: Partial<LobbySummary> = {}): LobbySummary {
  return {
    code: 'ABCDE',
    hostName: 'Ada',
    humanCount: 1,
    botCount: 2,
    totalSeats: 4,
    isInProgress: false,
    rules: {
      faanMin: 3,
      allowSevenPairs: true,
      allowThirteenOrphans: true,
      turnTimeoutMs: 20_000,
      claimWindowMs: 5_000,
    },
    ...overrides,
  };
}

describe('fetchLobbyList validation, abort, and timeout', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('returns validated lobbies and rewrites ws:// hosts with filter query params', async () => {
    const lobby = makeValidLobby({ code: 'HKMNP', hostName: 'Lin' });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ lobbies: [lobby] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchLobbyList('ws://127.0.0.1:8787', {
      faanMin: 3,
      matchLength: 'east',
      hasOpenSeat: true,
    });

    expect(res).toEqual({ lobbies: [lobby] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:8787/lobbies?faanMin=3&matchLength=east&hasOpenSeat=true');
    expect(init.method).toBe('GET');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ['null payload', null],
    ['primitive payload', 'oops'],
    ['array payload', []],
    ['missing lobbies key', {}],
    ['non-array lobbies', { lobbies: 'nope' }],
    ['null lobbies', { lobbies: null }],
    ['malformed lobby entry', { lobbies: [{ code: 'ABCDE' }] }],
    ['mixed valid and malformed entries', { lobbies: [makeValidLobby(), { bad: true }] }],
  ])('returns null for invalid response shape: %s', async (_label, payload) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => payload,
      }),
    );

    const res = await fetchLobbyList('https://mahjong.example.com');
    expect(res).toBeNull();
  });

  it('returns null on HTTP error or rejected fetch', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
      }),
    );
    expect(await fetchLobbyList('https://mahjong.example.com')).toBeNull();

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await fetchLobbyList('https://mahjong.example.com')).toBeNull();
  });

  it('returns null immediately without calling fetch when signal is already aborted', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    controller.abort();

    const res = await fetchLobbyList('https://mahjong.example.com', undefined, {
      signal: controller.signal,
    });
    expect(res).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('aborts in-flight fetch when caller signal aborts mid-request', async () => {
    let capturedSignal: AbortSignal | undefined;
    let resolveFetch!: (value: { ok: boolean; json: () => Promise<unknown> }) => void;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<{ ok: boolean; json: () => Promise<unknown> }>((resolve) => {
        resolveFetch = resolve;
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const controller = new AbortController();
    const pending = fetchLobbyList('https://mahjong.example.com', undefined, {
      signal: controller.signal,
      timeoutMs: 0,
    });

    controller.abort();
    expect(capturedSignal?.aborted).toBe(true);

    // Even if a mock fetch ignores signal and resolves later, result must be null.
    resolveFetch({ ok: true, json: async () => ({ lobbies: [makeValidLobby()] }) });
    expect(await pending).toBeNull();
  });

  it('aborts and returns null when timeoutMs elapses, and clears timer on success', async () => {
    vi.useFakeTimers();

    let capturedSignal: AbortSignal | undefined;
    let resolveLate!: (value: { ok: boolean; json: () => Promise<unknown> }) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined;
        return new Promise<{ ok: boolean; json: () => Promise<unknown> }>((resolve) => {
          resolveLate = resolve;
        });
      }),
    );

    const timedOut = fetchLobbyList('https://mahjong.example.com', undefined, { timeoutMs: 250 });
    vi.advanceTimersByTime(250);
    expect(capturedSignal?.aborted).toBe(true);
    resolveLate({ ok: true, json: async () => ({ lobbies: [makeValidLobby()] }) });
    expect(await timedOut).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ lobbies: [] }),
      }),
    );
    const ok = await fetchLobbyList('https://mahjong.example.com', undefined, { timeoutMs: 5_000 });
    expect(ok).toEqual({ lobbies: [] });
    expect(vi.getTimerCount()).toBe(0);
  });
});
