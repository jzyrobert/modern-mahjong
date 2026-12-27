import { afterEach, describe, expect, test, vi } from 'vitest';
import { QUICK_MATCH_TIMEOUT_MS, requestQuickMatch, toHttpHost } from './quick-match';

describe('quick-match', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test('rewrites ws/wss hosts to http/https', () => {
    expect(toHttpHost('ws://127.0.0.1:8787/')).toBe('http://127.0.0.1:8787');
    expect(toHttpHost('wss://mahjong.example.com/')).toBe('https://mahjong.example.com');
    expect(toHttpHost('https://mahjong.example.com')).toBe('https://mahjong.example.com');
  });

  test('posts faanMin and returns validated match code', async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe('https://mahjong.example.com/quick-match');
      expect(init?.method).toBe('POST');
      expect(init?.signal).toBeInstanceOf(AbortSignal);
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

  test('returns typed error codes for HTTP errors, invalid codes, bad URLs, and network failures', async () => {
    expect(
      await requestQuickMatch('not a url', { fetchImpl: vi.fn() as unknown as typeof fetch }),
    ).toEqual({
      ok: false,
      errorCode: 'invalid_server_url',
    });

    const err404 = vi.fn(
      async () => new Response('not found', { status: 404 }),
    ) as unknown as typeof fetch;
    expect(await requestQuickMatch('https://example.com', { fetchImpl: err404 })).toEqual({
      ok: false,
      errorCode: 'unsupported',
    });

    const err429 = vi.fn(
      async () => new Response('rate limited', { status: 429 }),
    ) as unknown as typeof fetch;
    expect(await requestQuickMatch('https://example.com', { fetchImpl: err429 })).toEqual({
      ok: false,
      errorCode: 'rate_limited',
    });

    const err502 = vi.fn(
      async () => new Response('bad gateway', { status: 502 }),
    ) as unknown as typeof fetch;
    expect(await requestQuickMatch('https://example.com', { fetchImpl: err502 })).toEqual({
      ok: false,
      errorCode: 'server_error',
      status: 502,
    });

    const badCode = vi.fn(
      async () =>
        new Response(JSON.stringify({ matchCode: '00000', created: true }), { status: 200 }),
    ) as unknown as typeof fetch;
    expect(await requestQuickMatch('https://example.com', { fetchImpl: badCode })).toEqual({
      ok: false,
      errorCode: 'invalid_match_code',
    });

    const offline = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    expect(await requestQuickMatch('https://example.com', { fetchImpl: offline })).toEqual({
      ok: false,
      errorCode: 'unreachable',
    });

    vi.stubGlobal('fetch', undefined);
    expect(await requestQuickMatch('https://example.com')).toEqual({
      ok: false,
      errorCode: 'network_unavailable',
    });
  });

  test('aborts and returns timeout after 10 s when server stalls', async () => {
    vi.useFakeTimers();
    let capturedSignal: AbortSignal | null | undefined;
    const stallingFetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          capturedSignal = init?.signal;
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        }),
    ) as unknown as typeof fetch;

    const pending = requestQuickMatch('https://example.com', { fetchImpl: stallingFetch });
    expect(capturedSignal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(QUICK_MATCH_TIMEOUT_MS);
    expect(capturedSignal?.aborted).toBe(true);
    expect(await pending).toEqual({ ok: false, errorCode: 'timeout' });
  });

  test('returns aborted immediately when caller signal aborts', async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    const neverCalled = vi.fn() as unknown as typeof fetch;
    expect(
      await requestQuickMatch('https://example.com', {
        fetchImpl: neverCalled,
        signal: preAborted.signal,
      }),
    ).toEqual({ ok: false, errorCode: 'aborted' });
    expect(neverCalled).not.toHaveBeenCalled();

    const controller = new AbortController();
    let capturedSignal: AbortSignal | null | undefined;
    const hangingFetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          capturedSignal = init?.signal;
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        }),
    ) as unknown as typeof fetch;

    const pending = requestQuickMatch('https://example.com', {
      fetchImpl: hangingFetch,
      signal: controller.signal,
    });
    controller.abort();
    expect(capturedSignal?.aborted).toBe(true);
    expect(await pending).toEqual({ ok: false, errorCode: 'aborted' });
  });
});
