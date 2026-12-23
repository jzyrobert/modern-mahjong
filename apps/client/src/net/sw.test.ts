import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const SW_PATH = path.resolve(__dirname, '../../public/sw.js');

describe('offline service worker (public/sw.js)', () => {
  it('parses cleanly, precaches offline routes including /puzzle, and guards cache.put against 206 responses', () => {
    const source = fs.readFileSync(SW_PATH, 'utf8');
    // Syntax check via vm.Script (catches any JS typo immediately).
    expect(() => new vm.Script(source, { filename: 'sw.js' })).not.toThrow();

    // Evaluate helper functions inside a minimal sandboxed SW global.
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const sandbox: Record<string, unknown> = {
      self: {
        location: { origin: 'https://example.com' },
        addEventListener: (name: string, fn: (...args: unknown[]) => void) => {
          listeners.set(name, fn);
        },
        skipWaiting: () => Promise.resolve(),
        clients: { claim: () => Promise.resolve() },
      },
    };
    vm.runInNewContext(
      `${source}\n;globalThis.__swExports = { PRECACHE_URLS, isBypassPath, isImmutableAsset, isCacheableResponse };`,
      sandbox,
    );

    const exported = sandbox.__swExports as {
      PRECACHE_URLS: string[];
      isBypassPath: (p: string) => boolean;
      isImmutableAsset: (p: string) => boolean;
      isCacheableResponse: (res: { status: number; type: string }) => boolean;
    };

    expect(listeners.has('install')).toBe(true);
    expect(listeners.has('activate')).toBe(true);
    expect(listeners.has('fetch')).toBe(true);

    expect(exported.PRECACHE_URLS).toContain('/');
    expect(exported.PRECACHE_URLS).toContain('/puzzle');
    expect(exported.PRECACHE_URLS).toContain('/calculator');
    expect(exported.PRECACHE_URLS).toContain('/learn');
    expect(exported.PRECACHE_URLS).toContain('/tiles');

    expect(exported.isBypassPath('/health')).toBe(true);
    expect(exported.isBypassPath('/lobbies')).toBe(true);
    expect(exported.isBypassPath('/stats/summary')).toBe(true);
    expect(exported.isBypassPath('/ws')).toBe(true);
    expect(exported.isBypassPath('/puzzle')).toBe(false);
    expect(exported.isBypassPath('/calculator')).toBe(false);

    expect(exported.isImmutableAsset('/_expo/static/js/web/entry-abc.js')).toBe(true);
    expect(exported.isImmutableAsset('/puzzle')).toBe(false);

    // 200 basic is cacheable; 206 Partial Content & opaque responses must NOT be passed to cache.put().
    expect(exported.isCacheableResponse({ status: 200, type: 'basic' })).toBe(true);
    expect(exported.isCacheableResponse({ status: 206, type: 'basic' })).toBe(false);
    expect(exported.isCacheableResponse({ status: 200, type: 'opaque' })).toBe(false);
  });
});
