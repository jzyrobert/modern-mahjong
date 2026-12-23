import { DEFAULT_RULES, emptyState } from '@mahjong/game-logic';
import { REPLAY_MAX_BYTES } from '@mahjong/protocol';
import { describe, expect, test, vi } from 'vitest';
import {
  buildRawReplayDownloadUrl,
  buildReplayShareUrl,
  fetchCloudReplay,
  fetchSharedReplays,
  formatCommunityReplayMeta,
  parseShareParam,
  uploadCloudReplay,
} from './cloud';
import type { ReplayRecord } from './types';

function sampleRecord(): ReplayRecord {
  return {
    header: {
      id: 'rec_1',
      matchCode: 'HKMNP',
      joinKind: 'solo',
      startedAt: 1_700_000_000_000,
      endedAt: 1_700_000_060_000,
      durationMs: 60_000,
      handsPlayed: 1,
      engineVersion: '1',
      localPlayerId: 'p0',
      localDisplayName: 'Alice',
      localSeat: 0,
      players: {
        0: { playerId: 'p0', displayName: 'Alice', isBot: false },
        1: { playerId: 'b1', displayName: 'Aiko', isBot: true },
        2: { playerId: 'b2', displayName: 'Bao', isBot: true },
        3: { playerId: 'b3', displayName: 'Dao', isBot: true },
      },
      finalScoreboard: { 0: 3, 1: 0, 2: 0, 3: 0 },
      rules: DEFAULT_RULES,
    },
    frames: [{ seq: 0, ts: 0, state: emptyState(DEFAULT_RULES), events: [] }],
    bookmarks: [],
  };
}

describe('replay/cloud', () => {
  test('parses valid ?share=<id> and rejects malformed ids', () => {
    expect(parseShareParam('?share=abcDEF_123')).toBe('abcDEF_123');
    expect(parseShareParam('?foo=1&share=short')).toBeNull();
    expect(parseShareParam('?share=bad/id')).toBeNull();
    expect(parseShareParam('')).toBeNull();
  });

  test('builds canonical share URLs', () => {
    expect(buildReplayShareUrl('abcDEF_123', 'https://play.example.com/')).toBe(
      'https://play.example.com/replays?share=abcDEF_123',
    );
  });

  test('builds raw portable JSON download URLs and rejects invalid ids or hosts', () => {
    expect(buildRawReplayDownloadUrl('https://api.example.com/', 'abcDEF_123')).toBe(
      'https://api.example.com/replays/abcDEF_123/raw',
    );
    expect(buildRawReplayDownloadUrl('wss://api.example.com', 'abcDEF_123')).toBe(
      'https://api.example.com/replays/abcDEF_123/raw',
    );
    expect(buildRawReplayDownloadUrl('https://api.example.com', 'bad/id')).toBeNull();
    expect(buildRawReplayDownloadUrl('https://api.example.com', 'short')).toBeNull();
  });

  test('uploads a replay and returns a shareable URL', async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe('https://api.example.com/replays');
      expect(init?.method).toBe('POST');
      return new Response(JSON.stringify({ id: 'AbCdEf1234', createdAt: 1_700_000_000_000 }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const res = await uploadCloudReplay(sampleRecord(), {
      host: 'https://api.example.com',
      origin: 'https://play.example.com',
      fetchImpl: mockFetch,
    });
    expect(res).toEqual({
      ok: true,
      id: 'AbCdEf1234',
      createdAt: 1_700_000_000_000,
      shareUrl: 'https://play.example.com/replays?share=AbCdEf1234',
    });
  });

  test('rejects oversized replays client-side before fetching', async () => {
    const huge = sampleRecord();
    huge.bookmarks = Array.from({ length: 2000 }, (_, i) => ({
      seq: i,
      kind: 'win',
      label: 'x'.repeat(100),
    }));
    expect(JSON.stringify({ version: 1, record: huge }).length).toBeGreaterThan(REPLAY_MAX_BYTES);
    const mockFetch = vi.fn() as unknown as typeof fetch;
    const res = await uploadCloudReplay(huge, {
      host: 'https://api.example.com',
      fetchImpl: mockFetch,
    });
    expect(res.ok).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('fetches a cloud replay by share id and handles 404', async () => {
    const rec = sampleRecord();
    const okFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          id: 'AbCdEf1234',
          createdAt: 123,
          title: 'SOLO · 1 hand',
          views: 5,
          payload: { version: 1, record: rec },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const ok = await fetchCloudReplay('AbCdEf1234', {
      host: 'https://api.example.com',
      fetchImpl: okFetch,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.views).toBe(5);
      expect(ok.record.header.matchCode).toBe('HKMNP');
    }

    const notFound = vi.fn(
      async () => new Response('missing', { status: 404 }),
    ) as unknown as typeof fetch;
    const miss = await fetchCloudReplay('AbCdEf1234', {
      host: 'https://api.example.com',
      fetchImpl: notFound,
    });
    expect(miss.ok).toBe(false);
  });

  test('lists community shared replays with sort, search, limit, and offset', async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const parsed = new URL(String(url));
      expect(parsed.pathname).toBe('/replays');
      expect(parsed.searchParams.get('sort')).toBe('views');
      expect(parsed.searchParams.get('q')).toBe('SOLO');
      expect(parsed.searchParams.get('limit')).toBe('25');
      expect(parsed.searchParams.get('offset')).toBe('10');
      return new Response(
        JSON.stringify({
          replays: [
            {
              id: 'AbCdEf1234',
              createdAt: 1_700_000_000_000,
              title: 'SOLO · 2 hands',
              views: 12,
              sizeBytes: 4096,
            },
            { id: 'bad/id', createdAt: 1, title: 'ignored', views: 0, sizeBytes: 1 },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const res = await fetchSharedReplays({
      host: 'https://api.example.com',
      sort: 'views',
      q: ' SOLO ',
      limit: 25,
      offset: 10,
      fetchImpl: mockFetch,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.replays).toHaveLength(1);
      expect(res.replays[0]?.id).toBe('AbCdEf1234');
      expect(res.replays[0]?.views).toBe(12);
    }

    const offlineFetch = vi.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    const offline = await fetchSharedReplays({
      host: 'https://api.example.com',
      fetchImpl: offlineFetch,
    });
    expect(offline.ok).toBe(false);
  });

  test('passes mode and minFaan filters to GET /replays when set and omits when unset/zero', async () => {
    const captured: URL[] = [];
    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      captured.push(new URL(String(url)));
      return new Response(JSON.stringify({ replays: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    await fetchSharedReplays({
      host: 'https://api.example.com',
      sort: 'recent',
      mode: 'online',
      minFaan: 6,
      fetchImpl: mockFetch,
    });
    await fetchSharedReplays({
      host: 'https://api.example.com',
      sort: 'recent',
      minFaan: 0,
      fetchImpl: mockFetch,
    });

    expect(captured).toHaveLength(2);
    expect(captured[0]?.searchParams.get('mode')).toBe('online');
    expect(captured[0]?.searchParams.get('minFaan')).toBe('6');
    expect(captured[1]?.searchParams.has('mode')).toBe(false);
    expect(captured[1]?.searchParams.has('minFaan')).toBe(false);
  });

  test('formats optional community replay metadata badges', () => {
    expect(
      formatCommunityReplayMeta({
        id: 'AbCdEf1234',
        createdAt: 1,
        title: null,
        views: 3,
        sizeBytes: 1024,
        handsCount: 2,
        maxFaan: 6,
        mode: 'online',
      }),
    ).toBe('2 hands · 6 faan · ONLINE');

    expect(
      formatCommunityReplayMeta({
        id: 'AbCdEf1234',
        createdAt: 1,
        title: null,
        views: 0,
        sizeBytes: 1024,
      }),
    ).toBeNull();
  });
});
