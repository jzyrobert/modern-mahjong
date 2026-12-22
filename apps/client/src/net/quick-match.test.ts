import { describe, expect, test, vi } from 'vitest';
import { requestQuickMatch, toHttpHost } from './quick-match';

describe('quick-match', () => {
  test('rewrites ws/wss hosts to http/https', () => {
    expect(toHttpHost('ws://127.0.0.1:8787/')).toBe('http://127.0.0.1:8787');
    expect(toHttpHost('wss://mahjong.example.com/')).toBe('https://mahjong.example.com');
    expect(toHttpHost('https://mahjong.example.com')).toBe('https://mahjong.example.com');
  });

  test('posts faanMin and returns validated match code', async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe('https://mahjong.example.com/quick-match');
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({ faanMin: 3 });
      return new Response(JSON.stringify({ matchCode: 'hkmnp', created: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const res = await requestQuickMatch('wss://mahjong.example.com', {
      faanMin: 3,
      fetchImpl: mockFetch,
    });
    expect(res).toEqual({ ok: true, matchCode: 'HKMNP', created: false });
  });

  test('handles HTTP errors, invalid codes, and network failures gracefully', async () => {
    const err404 = vi.fn(
      async () => new Response('not found', { status: 404 }),
    ) as unknown as typeof fetch;
    expect(await requestQuickMatch('https://example.com', { fetchImpl: err404 })).toEqual({
      ok: false,
      error: 'Quick Match is not supported by this server yet.',
    });

    const badCode = vi.fn(
      async () =>
        new Response(JSON.stringify({ matchCode: '00000', created: true }), { status: 200 }),
    ) as unknown as typeof fetch;
    expect(await requestQuickMatch('https://example.com', { fetchImpl: badCode })).toEqual({
      ok: false,
      error: 'Server returned an invalid match code.',
    });

    const offline = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    expect(await requestQuickMatch('https://example.com', { fetchImpl: offline })).toEqual({
      ok: false,
      error: 'Could not reach the match server. Check your connection.',
    });
  });
});
