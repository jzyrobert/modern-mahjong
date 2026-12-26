import type { ClientMessage, ServerMessage } from '@mahjong/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSoloTransport } from './solo-transport';
import { type TransportStatus, createWsTransport } from './transport';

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
