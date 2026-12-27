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

  const online = (code: string) => ({ kind: 'online', host: 'https://server.test', code }) as const;
  const lan = (hostUrl: string, code: string) => ({ kind: 'lan', hostUrl, code }) as const;

  test('stores, normalizes case, and retrieves tokens per match code', () => {
    expect(getReconnectToken(online('ABCDE'))).toBeUndefined();
    setReconnectToken(online('abcde'), 'tok_secret_123');
    expect(getReconnectToken(online('ABCDE'))).toBe('tok_secret_123');
    expect(getReconnectToken(online(' abcde '))).toBe('tok_secret_123');
  });

  test('clearReconnectToken removes only the specified match code', () => {
    setReconnectToken(online('ABCDE'), 'tok_1');
    setReconnectToken(online('WXYZ9'), 'tok_2');
    clearReconnectToken(online('abcde'));
    expect(getReconnectToken(online('ABCDE'))).toBeUndefined();
    expect(getReconnectToken(online('WXYZ9'))).toBe('tok_2');
  });

  test('ignores blank tokens', () => {
    setReconnectToken(online('ABCDE'), '   ');
    expect(getReconnectToken(online('ABCDE'))).toBeUndefined();
  });

  describe('after a reload', () => {
    /** A fresh page in the same tab: only what is in `sessionStorage` is left. */
    const reload = async () => {
      vi.resetModules();
      return import('./reconnect-token');
    };

    test('a token goes back to the server it came from, and to no other', async () => {
      setReconnectToken(online('ABCDE'), 'tok_online');
      setReconnectToken(lan('http://192.168.1.42:7777', 'ABCDE'), 'tok_lan');
      const tokens = await reload();
      expect(tokens.getReconnectToken(online('ABCDE'))).toBe('tok_online');
      expect(tokens.getReconnectToken(lan('http://192.168.1.42:7777', 'ABCDE'))).toBe('tok_lan');

      expect(tokens.getReconnectToken(lan('https://evil.test', 'ABCDE'))).toBeUndefined();
      const elsewhere = { ...online('ABCDE'), host: 'ws://192.168.1.66:8787' };
      expect(tokens.getReconnectToken(elsewhere)).toBeUndefined();
    });

    // Written by an app version that filed tokens under the code alone.
    const key = 'mj.reconnectToken.v1.ABCDE';

    test('a token filed under the code alone still opens the online seat it belongs to', async () => {
      storage.setItem(key, 'tok_old');
      let tokens = await reload();
      expect(tokens.getReconnectToken(lan('https://evil.test', 'ABCDE'))).toBeUndefined();
      expect(tokens.getReconnectToken(online('ABCDE'))).toBe('tok_old');

      tokens = await reload();
      expect(tokens.getReconnectToken(online('ABCDE'))).toBe('tok_old');
      tokens.clearReconnectToken(online('ABCDE'));
      expect((await reload()).getReconnectToken(online('ABCDE'))).toBeUndefined();
    });

    test('a token filed under the code alone still opens a seat at the LAN host serving the page', async () => {
      storage.setItem(key, 'tok_old');
      vi.stubGlobal('location', new URL('http://192.168.1.42:7777/match?code=ABCDE'));
      const tokens = await reload();
      expect(tokens.getReconnectToken(lan('http://192.168.1.66:7777', 'ABCDE'))).toBeUndefined();
      expect(tokens.getReconnectToken(lan('http://192.168.1.42:7777', 'ABCDE'))).toBe('tok_old');
    });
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
    // The address of a socket ends up in server logs, so it names the room and not the player.
    expect(instances.map((ws) => ws.url)).toEqual([
      'wss://example.com/parties/match-room/ABCDE',
      'ws://192.168.1.42:7777/ws?matchCode=WXYZ9',
    ]);
    online.close();
    lan.close();
  });
});
