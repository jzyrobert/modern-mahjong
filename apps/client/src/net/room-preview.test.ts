import { DEFAULT_RULES } from '@mahjong/game-logic';
import type { LobbySummary } from '@mahjong/protocol';
import { describe, expect, it, vi } from 'vitest';
import { buildRoomPreviewUrl, fetchRoomPreview, formatRoomPreviewLabel } from './room-preview';

const SAMPLE_LOBBY: LobbySummary = {
  code: 'HKMNP',
  hostName: 'Alice',
  humanCount: 2,
  botCount: 0,
  totalSeats: 4,
  isInProgress: false,
  rules: { ...DEFAULT_RULES, faanMin: 3, matchLength: 'east' },
  matchLength: 'east',
};

describe('net/room-preview', () => {
  it('builds HTTP(S) room preview URLs for valid 5-char match codes and rejects invalid ones', () => {
    expect(buildRoomPreviewUrl('wss://api.example.com', ' hkmnp ')).toBe(
      'https://api.example.com/lobbies/HKMNP',
    );
    expect(buildRoomPreviewUrl('ws://localhost:1999', 'ABCDE')).toBe(
      'http://localhost:1999/lobbies/ABCDE',
    );
    expect(buildRoomPreviewUrl('https://api.example.com', 'ABCD')).toBeNull();
    expect(buildRoomPreviewUrl('https://api.example.com', '00000')).toBeNull();
    expect(buildRoomPreviewUrl('not-a-url', 'HKMNP')).toBeNull();
  });

  it('validates 200 room preview payloads and handles 404, malformed JSON, network errors, and aborts without throwing', async () => {
    const okFetch = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toBe('https://api.example.com/lobbies/HKMNP');
      return new Response(JSON.stringify({ ok: true, lobby: SAMPLE_LOBBY }), { status: 200 });
    }) as unknown as typeof fetch;

    const found = await fetchRoomPreview('https://api.example.com', 'hkmnp', {
      fetchImpl: okFetch,
    });
    expect(found).toEqual({ status: 'found', lobby: SAMPLE_LOBBY });

    // Invalid code short-circuits without hitting the network.
    const spyFetch = vi.fn() as unknown as typeof fetch;
    expect(
      await fetchRoomPreview('https://api.example.com', 'BAD', { fetchImpl: spyFetch }),
    ).toEqual({ status: 'not-found' });
    expect(spyFetch).not.toHaveBeenCalled();

    // 404 returns not-found cleanly.
    const notFoundFetch = vi.fn(
      async () => new Response(JSON.stringify({ error: 'lobby not found' }), { status: 404 }),
    ) as unknown as typeof fetch;
    expect(
      await fetchRoomPreview('https://api.example.com', 'HKMNP', { fetchImpl: notFoundFetch }),
    ).toEqual({ status: 'not-found' });

    // Schema mismatch returns offline without throwing.
    const badSchemaFetch = vi.fn(
      async () => new Response(JSON.stringify({ ok: true, lobby: { code: '' } }), { status: 200 }),
    ) as unknown as typeof fetch;
    expect(
      await fetchRoomPreview('https://api.example.com', 'HKMNP', { fetchImpl: badSchemaFetch }),
    ).toEqual({ status: 'offline' });

    // Network rejection returns offline without throwing.
    const offlineFetch = vi.fn(async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    expect(
      await fetchRoomPreview('https://api.example.com', 'HKMNP', { fetchImpl: offlineFetch }),
    ).toEqual({ status: 'offline' });

    // Pre-aborted signal short-circuits cleanly.
    const ac = new AbortController();
    ac.abort();
    expect(
      await fetchRoomPreview('https://api.example.com', 'HKMNP', {
        fetchImpl: spyFetch,
        signal: ac.signal,
      }),
    ).toEqual({ status: 'offline' });
    expect(spyFetch).not.toHaveBeenCalled();
  });

  it('formats compact single-line room preview labels', () => {
    expect(
      formatRoomPreviewLabel(SAMPLE_LOBBY, {
        open: 'Open',
        inProgress: 'In progress',
        hostFallback: 'Room',
        faanUnit: 'faan',
      }),
    ).toBe('Alice · 2/4 · Open · 3 faan+ · East');

    expect(
      formatRoomPreviewLabel(
        {
          ...SAMPLE_LOBBY,
          hostName: null,
          humanCount: 3,
          botCount: 1,
          isInProgress: true,
          rules: { ...DEFAULT_RULES, faanMin: 0 },
          matchLength: 'endless',
        },
        {
          open: 'Open',
          inProgress: 'In progress',
          hostFallback: 'Room',
          faanUnit: 'faan',
        },
      ),
    ).toBe('Room HKMNP · 4/4 · In progress');
  });
});
