import type { ServerMessage } from '@mahjong/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BACKOFF_BASE_MS,
  BACKOFF_JITTER_RATIO,
  BACKOFF_MAX_MS,
  BACKOFF_MAX_RETRIES,
  computeBackoffMs,
  shouldRetry,
} from './reconnect-backoff';
import { createWsTransport } from './transport';

describe('reconnect-backoff', () => {
  it('doubles delay per attempt up to BACKOFF_MAX_MS when jitter is neutral (0.5)', () => {
    const mid = () => 0.5;
    expect(computeBackoffMs(0, mid)).toBe(BACKOFF_BASE_MS);
    expect(computeBackoffMs(1, mid)).toBe(2_000);
    expect(computeBackoffMs(2, mid)).toBe(4_000);
    expect(computeBackoffMs(3, mid)).toBe(8_000);
    expect(computeBackoffMs(4, mid)).toBe(16_000);
    expect(computeBackoffMs(5, mid)).toBe(BACKOFF_MAX_MS);
    expect(computeBackoffMs(10, mid)).toBe(BACKOFF_MAX_MS);
  });

  it('applies symmetric jitter bounded by BACKOFF_JITTER_RATIO', () => {
    const low = computeBackoffMs(1, () => 0);
    const high = computeBackoffMs(1, () => 1);
    expect(low).toBe(Math.round(2_000 * (1 - BACKOFF_JITTER_RATIO)));
    expect(high).toBe(Math.round(2_000 * (1 + BACKOFF_JITTER_RATIO)));
  });

  it('enforces the retry cap via shouldRetry', () => {
    expect(shouldRetry(0)).toBe(true);
    expect(shouldRetry(BACKOFF_MAX_RETRIES - 1)).toBe(true);
    expect(shouldRetry(BACKOFF_MAX_RETRIES)).toBe(false);
    expect(shouldRetry(-1)).toBe(false);
  });
});

class FakeWebSocket {
  sent: string[] = [];
  closed = false;
  private listeners = new Map<string, Set<(ev: unknown) => void>>();

  constructor(public readonly url: string) {}

  addEventListener(type: string, cb: (ev: unknown) => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(cb);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.emit('close', {});
  }

  emit(type: string, ev: unknown) {
    for (const cb of this.listeners.get(type) ?? []) cb(ev);
  }
}

describe('createWsTransport heartbeat', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(pingIntervalMs = 1_000, pongTimeoutMs = 500) {
    let fake!: FakeWebSocket;
    class StubWS extends FakeWebSocket {
      constructor(url: string) {
        super(url);
        fake = this;
      }
    }
    const messages: ServerMessage[] = [];
    const statuses: string[] = [];
    const transport = createWsTransport({
      wsUrl: 'ws://example.test/ws',
      hello: { t: 'hello', playerId: 'p1', displayName: 'Tester', matchCode: 'ABCDE' },
      heartbeat: { pingIntervalMs, pongTimeoutMs },
      WebSocketImpl: StubWS as unknown as typeof WebSocket,
    });
    transport.onMessage((m) => messages.push(m));
    transport.onStatus((s) => statuses.push(s));
    fake.emit('open', {});
    return { fake, transport, messages, statuses };
  }

  it('sends a ping probe after idle interval and stays open on pong', () => {
    const { fake, transport, statuses } = setup(1_000, 500);
    expect(fake.sent).toHaveLength(1); // hello
    vi.advanceTimersByTime(1_000);
    expect(fake.sent).toHaveLength(2);
    expect(JSON.parse(fake.sent[1]!)).toEqual({ t: 'ping' });

    fake.emit('message', { data: JSON.stringify({ t: 'pong' }) });
    vi.advanceTimersByTime(600);
    expect(fake.closed).toBe(false);
    expect(statuses[statuses.length - 1]).toBe('open');
    transport.close();
  });

  it('swallows synthetic ping BAD_MESSAGE reply from older servers while confirming liveness', () => {
    const { fake, transport, messages } = setup(1_000, 500);
    vi.advanceTimersByTime(1_000);
    expect(fake.sent).toHaveLength(2);

    fake.emit('message', {
      data: JSON.stringify({ t: 'error', code: 'BAD_MESSAGE', detail: 'unknown' }),
    });
    vi.advanceTimersByTime(600);
    expect(fake.closed).toBe(false);
    expect(messages).toEqual([]);
    transport.close();
  });

  it('closes zombie sockets when no message arrives within pongTimeoutMs', () => {
    const { fake, statuses } = setup(1_000, 500);
    vi.advanceTimersByTime(1_000);
    expect(fake.sent).toHaveLength(2);
    expect(fake.closed).toBe(false);

    vi.advanceTimersByTime(500);
    expect(fake.closed).toBe(true);
    expect(statuses[statuses.length - 1]).toBe('closed');
  });
});
