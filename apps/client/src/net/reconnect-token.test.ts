import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  clearAllReconnectTokens,
  clearReconnectToken,
  getReconnectToken,
  setReconnectToken,
} from './reconnect-token';
import { createLanTransport, createOnlineTransport } from './transport';

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => Array.from(data.keys())[i] ?? null,
    removeItem: (k) => {
      data.delete(k);
    },
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
}

describe('reconnect-token persistence', () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    vi.stubGlobal('sessionStorage', storage);
    clearAllReconnectTokens();
  });

  afterEach(() => {
    clearAllReconnectTokens();
    vi.unstubAllGlobals();
  });

  test('stores, normalizes case, and retrieves tokens per match code', () => {
    expect(getReconnectToken('ABCDE')).toBeUndefined();
    setReconnectToken('abcde', 'tok_secret_123');
    expect(getReconnectToken('ABCDE')).toBe('tok_secret_123');
    expect(getReconnectToken(' abcde ')).toBe('tok_secret_123');
    expect(storage.getItem('mj.reconnectToken.v1.ABCDE')).toBe('tok_secret_123');
  });

  test('clearReconnectToken removes only the specified match code', () => {
    setReconnectToken('ABCDE', 'tok_1');
    setReconnectToken('WXYZ9', 'tok_2');
    clearReconnectToken('abcde');
    expect(getReconnectToken('ABCDE')).toBeUndefined();
    expect(getReconnectToken('WXYZ9')).toBe('tok_2');
  });

  test('ignores blank tokens and blank codes', () => {
    setReconnectToken('ABCDE', '   ');
    setReconnectToken('   ', 'tok_1');
    expect(getReconnectToken('ABCDE')).toBeUndefined();
  });

  test('createOnlineTransport and createLanTransport include reconnectToken in hello', () => {
    const sent: string[] = [];
    class FakeWS {
      listeners = new Map<string, ((ev: unknown) => void)[]>();
      constructor(public url: string) {}
      addEventListener(type: string, cb: (ev: unknown) => void) {
        const list = this.listeners.get(type) ?? [];
        list.push(cb);
        this.listeners.set(type, list);
      }
      send(data: string) {
        sent.push(data);
      }
      close() {}
      triggerOpen() {
        for (const cb of this.listeners.get('open') ?? []) cb({});
      }
    }
    const instances: FakeWS[] = [];
    const StubWS = class extends FakeWS {
      constructor(url: string) {
        super(url);
        instances.push(this);
      }
    } as unknown as typeof WebSocket;
    vi.stubGlobal('WebSocket', StubWS);

    const online = createOnlineTransport({
      host: 'https://example.com',
      matchCode: 'ABCDE',
      playerId: 'p1',
      displayName: 'Alice',
      reconnectToken: 'tok_online_1',
      heartbeat: { pingIntervalMs: 0 },
    });
    instances[0]!.triggerOpen();

    const lan = createLanTransport({
      hostUrl: 'http://192.168.1.42:7777',
      matchCode: 'WXYZ9',
      playerId: 'p2',
      displayName: 'Bob',
      reconnectToken: 'tok_lan_2',
      heartbeat: { pingIntervalMs: 0 },
    });
    instances[1]!.triggerOpen();

    expect(JSON.parse(sent[0]!)).toMatchObject({
      t: 'hello',
      matchCode: 'ABCDE',
      reconnectToken: 'tok_online_1',
    });
    expect(JSON.parse(sent[1]!)).toMatchObject({
      t: 'hello',
      matchCode: 'WXYZ9',
      reconnectToken: 'tok_lan_2',
    });
    online.close();
    lan.close();
  });
});
