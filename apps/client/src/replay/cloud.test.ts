import { DEFAULT_RULES, emptyState } from '@mahjong/game-logic';
import { REPLAY_MAX_BYTES } from '@mahjong/protocol';
import { describe, expect, test, vi } from 'vitest';
import { buildReplayShareUrl, fetchCloudReplay, parseShareParam, uploadCloudReplay } from './cloud';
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
});
