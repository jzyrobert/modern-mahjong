import {
  buildWall,
  DEFAULT_RULES,
  emptyState,
  validateCompactFrameStream,
} from '@mahjong/game-logic';
import { cloudReplayUploadSchema, REPLAY_MAX_BYTES } from '@mahjong/protocol';
import { fromByteArray } from 'base64-js';
import { gzipSync, strToU8 } from 'fflate';
import { describe, expect, test, vi } from 'vitest';

const codecSpies = vi.hoisted(() => ({
  decodeFrameDeltas: vi.fn(),
  validateCompactFrameStream: vi.fn(),
  decodeValidatedCompactFrameStream: vi.fn(),
}));

vi.mock('@mahjong/game-logic', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mahjong/game-logic')>();
  codecSpies.decodeFrameDeltas.mockImplementation(actual.decodeFrameDeltas);
  codecSpies.validateCompactFrameStream.mockImplementation(actual.validateCompactFrameStream);
  codecSpies.decodeValidatedCompactFrameStream.mockImplementation(
    actual.decodeValidatedCompactFrameStream,
  );
  return {
    ...actual,
    decodeFrameDeltas: codecSpies.decodeFrameDeltas,
    validateCompactFrameStream: codecSpies.validateCompactFrameStream,
    decodeValidatedCompactFrameStream: codecSpies.decodeValidatedCompactFrameStream,
  };
});

import type { Locale } from '../i18n';
import { REPLAY_MESSAGES } from '../i18n/replay';
import { deriveBookmarks } from './bookmarks';
import {
  buildRawReplayDownloadUrl,
  buildReplayShareUrl,
  decodeCloudReplayPayload,
  decodeCloudReplayPayloadResult,
  deleteSharedReplay,
  encodeCloudReplayPayload,
  fetchCloudReplay,
  fetchSharedReplays,
  formatCommunityReplayMeta,
  formatSharedReplayTitle,
  MAX_SHARED_FRAMES,
  parseShareParam,
  uploadCloudReplay,
} from './cloud';
import { buildReplayFixture } from './fixture';
import { computeVisibleSeqs } from './playback';
import type { ReplayRecord } from './types';
import { MAX_UNZIPPED_BYTES, zipFrames } from './zippedFrames';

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
      localDisplayName: 'Alice',
      localSeat: 0,
      players: {
        0: { displayName: 'Alice', isBot: false },
        1: { displayName: 'Aiko', isBot: true },
        2: { displayName: 'Bao', isBot: true },
        3: { displayName: 'Dao', isBot: true },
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
    huge.bookmarks = Array.from({ length: 5000 }, (_, i) => ({
      seq: i,
      kind: 'win',
      label: 'x'.repeat(100),
    }));
    expect(JSON.stringify(encodeCloudReplayPayload(huge)).length).toBeGreaterThan(REPLAY_MAX_BYTES);
    const mockFetch = vi.fn() as unknown as typeof fetch;
    const res = await uploadCloudReplay(huge, {
      host: 'https://api.example.com',
      fetchImpl: mockFetch,
    });
    expect(res.ok).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  describe('a match too long to share as plain JSON', () => {
    const host = 'https://api.example.com';
    const id = 'AbCdEf1234';

    test('is shared with its frames zipped, and opens from the link', async () => {
      // Four hands played over and over.
      const { frames, ...rest } = buildReplayFixture({ hands: 4 });
      const rec: ReplayRecord = {
        ...rest,
        frames: Array.from({ length: 8 }, () => frames)
          .flat()
          .map((frame, seq) => ({ ...frame, seq })),
      };
      expect(JSON.stringify(encodeCloudReplayPayload(rec)).length).toBeGreaterThan(
        REPLAY_MAX_BYTES,
      );

      let body = '';
      const uploaded = await uploadCloudReplay(rec, {
        host,
        fetchImpl: async (_url, init) => {
          body = String(init?.body);
          return new Response(JSON.stringify({ id, createdAt: 1 }), { status: 201 });
        },
      });
      expect(uploaded).toMatchObject({ ok: true, id });
      expect(body.length).toBeLessThan(REPLAY_MAX_BYTES);
      const payload = cloudReplayUploadSchema.parse(JSON.parse(body));

      const opened = await fetchCloudReplay(id, {
        host,
        fetchImpl: async () => new Response(JSON.stringify({ id, createdAt: 1, payload })),
      });
      if (!opened.ok) throw new Error(opened.error);
      expect(opened.record.frames).toHaveLength(rec.frames.length);
      expect(opened.record.frames.at(-1)).toEqual(rec.frames.at(-1));
    });

    test('is not uploaded when nobody could open it', async () => {
      const rec = sampleRecord();
      const { state } = rec.frames[0]!;
      rec.frames = Array.from({ length: MAX_SHARED_FRAMES + 1 }, (_, seq) => ({
        seq,
        ts: seq,
        state,
        events: [],
      }));
      const fetchImpl = vi.fn();
      const res = await uploadCloudReplay(rec, { host, fetchImpl });
      expect(res).toMatchObject({ ok: false, error: expect.stringContaining('JSON Export') });
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    test('is refused when its frames unpack past the limit or hold forbidden keys', () => {
      const payload = encodeCloudReplayPayload(sampleRecord());
      const open = (zipped: Uint8Array) =>
        decodeCloudReplayPayloadResult({
          ...payload,
          compactFrames: { v: 2, gz: fromByteArray(zipped) },
        });
      const zip = (json: string) => gzipSync(strToU8(json));
      const refused = { ok: false, error: 'Compact replay frames could not be unpacked.' };

      const json = JSON.stringify(payload.compactFrames);
      expect(open(zip(json)).ok).toBe(true);
      expect(open(zip(json + ' '.repeat(MAX_UNZIPPED_BYTES)))).toEqual(refused);
      expect(open(zip(json.replace('{', '{"__proto__":{},')))).toEqual(refused);
      expect(open(zip(json).subarray(0, 40))).toEqual(refused);
    });

    test('is reported as an unsupported version by apps that predate zipped frames', () => {
      const frames = zipFrames(encodeCloudReplayPayload(sampleRecord()).compactFrames);
      expect(validateCompactFrameStream(frames)).toMatchObject({
        ok: false,
        error: expect.stringContaining('unsupported codec version (2)'),
      });
    });
  });

  test('compresses a >1 MB 150-frame multi-hand replay under 100 KiB via delta-v1 and round-trips losslessly', async () => {
    const rec = sampleRecord();
    rec.header.handsPlayed = 3;
    const fullWall = buildWall();
    const baseState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn' as const,
      hands: {
        0: fullWall.slice(0, 14),
        1: fullWall.slice(14, 27),
        2: fullWall.slice(27, 40),
        3: fullWall.slice(40, 53),
      },
      wall: fullWall.slice(53, 122),
      deadWall: fullWall.slice(122, 136),
    };
    rec.frames = Array.from({ length: 150 }, (_, i) => {
      const drawn = i % 50;
      const discarded = fullWall.slice(53 + 69 - drawn, 53 + 69);
      return {
        seq: i,
        ts: i * 500,
        state: {
          ...baseState,
          wall: baseState.wall.slice(0, baseState.wall.length - drawn),
          discards: {
            0: discarded.filter((_, idx) => idx % 4 === 0),
            1: discarded.filter((_, idx) => idx % 4 === 1),
            2: discarded.filter((_, idx) => idx % 4 === 2),
            3: discarded.filter((_, idx) => idx % 4 === 3),
          },
          discardOrder: discarded.map((tile, idx) => ({ tile, from: (idx % 4) as 0 | 1 | 2 | 3 })),
          turn: (i % 4) as 0 | 1 | 2 | 3,
          ...(i === 149
            ? {
                phase: 'resolved' as const,
                lastResult: {
                  kind: 'win' as const,
                  winner: 0 as const,
                  from: 0 as const,
                  tile: fullWall[0]!,
                  selfDraw: true,
                  faan: 6,
                  breakdown: [],
                },
              }
            : {}),
        },
        events: [],
      };
    });

    const rawUncompressedBytes = JSON.stringify({ version: 1, record: rec }).length;
    expect(rawUncompressedBytes).toBeGreaterThan(1_000_000);

    const compactPayload = encodeCloudReplayPayload(rec, 'SOLO · 3 hands');
    const compactJson = JSON.stringify(compactPayload);
    expect(compactJson.length).toBeLessThan(100 * 1024);
    expect(compactPayload.encoding).toBe('delta-v1');
    expect(compactPayload.summary).toEqual({ handsCount: 3, maxFaan: 6, mode: 'solo' });

    const validated = cloudReplayUploadSchema.safeParse(JSON.parse(compactJson));
    expect(validated.success).toBe(true);

    const decoded = decodeCloudReplayPayload(validated.success ? validated.data : null);
    const shared = { ...rec, header: { ...rec.header, matchCode: 'SOLO' } };
    expect(decoded).toEqual(shared);

    // Fetch path transparently decodes a delta-v1 payload from GET /replays/:id.
    const compactFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          id: 'DeltaV1_1234',
          createdAt: 456,
          title: 'SOLO · 3 hands',
          views: 2,
          payload: validated.success ? validated.data : compactPayload,
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const fetched = await fetchCloudReplay('DeltaV1_1234', {
      host: 'https://api.example.com',
      fetchImpl: compactFetch,
    });
    expect(fetched.ok).toBe(true);
    if (fetched.ok) {
      expect(fetched.record).toEqual(shared);
    }
  });

  test('rejects corrupt or malformed delta-v1 compact streams cleanly via validateCompactFrameStream without throwing', async () => {
    const rec = sampleRecord();
    const valid = encodeCloudReplayPayload(rec, 'SOLO · 1 hand');

    // Bad version
    const badVersion = {
      ...valid,
      compactFrames: { ...valid.compactFrames, stream: { ...valid.compactFrames.stream, v: 99 } },
    };
    const r1 = decodeCloudReplayPayloadResult(badVersion);
    expect(r1.ok).toBe(false);

    // Invalid tile code (999)
    const badTile = {
      ...valid,
      compactFrames: {
        ...valid.compactFrames,
        stream: {
          ...valid.compactFrames.stream,
          base: { ...valid.compactFrames.stream.base!, w: [999] },
        },
      },
    };
    const r2 = decodeCloudReplayPayloadResult(badTile);
    expect(r2.ok).toBe(false);

    // Out-of-bounds wall pop delta
    const badPop = {
      ...valid,
      compactFrames: {
        stream: { ...valid.compactFrames.stream, deltas: [{ w: { pop: 500 } }] },
        meta: [valid.compactFrames.meta[0]!, valid.compactFrames.meta[0]!],
      },
    };
    const r3 = decodeCloudReplayPayloadResult(badPop);
    expect(r3.ok).toBe(false);

    // fetchCloudReplay surfaces a clean error message rather than throwing.
    const corruptFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            id: 'Corrupt_123',
            createdAt: 1,
            title: 'Corrupt',
            views: 0,
            payload: badTile,
          }),
          { status: 200 },
        ),
    ) as unknown as typeof fetch;

    const fetched = await fetchCloudReplay('Corrupt_123', {
      host: 'https://api.example.com',
      fetchImpl: corruptFetch,
    });
    expect(fetched.ok).toBe(false);
    if (!fetched.ok) {
      expect(fetched.error.toLowerCase()).toContain('invalid');
    }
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

  test('words the title a shared replay got from its header, and leaves any other alone', () => {
    const title = (text: string, locale: Locale) =>
      formatSharedReplayTitle(text, REPLAY_MESSAGES[locale]);
    for (const text of ['SOLO · 1 hand', 'ONLINE · 3 hands', 'My best game']) {
      expect(title(text, 'en')).toBe(text);
    }
    expect(title('ONLINE · 3 hands', 'zh-HK')).toBe('線上 · 3 局');
    expect(title('SOLO · 1 hand', 'zh-Hans')).toBe('单人 · 1 局');
    expect(title('My best game', 'zh-HK')).toBe('My best game');
  });

  test('formats optional community replay metadata badges', () => {
    expect(
      formatCommunityReplayMeta(
        {
          id: 'AbCdEf1234',
          createdAt: 1,
          title: null,
          views: 3,
          sizeBytes: 1024,
          handsCount: 2,
          maxFaan: 6,
          mode: 'online',
        },
        REPLAY_MESSAGES.en,
      ),
    ).toBe('2 hands · 6 faan · ONLINE');

    expect(
      formatCommunityReplayMeta(
        {
          id: 'AbCdEf1234',
          createdAt: 1,
          title: null,
          views: 0,
          sizeBytes: 1024,
        },
        REPLAY_MESSAGES.en,
      ),
    ).toBeNull();
  });

  test('propagates server totalCount/hasMore pagination fields and derives safe fallbacks for older servers', async () => {
    const withPagination = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          replays: [
            {
              id: 'AbCdEf1001',
              createdAt: 1_700_000_000_000,
              title: 'Page 1 item',
              views: 4,
              sizeBytes: 1024,
            },
          ],
          totalCount: 48,
          hasMore: true,
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const r1 = await fetchSharedReplays({
      host: 'https://api.example.com',
      limit: 1,
      offset: 0,
      fetchImpl: withPagination,
    });
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.totalCount).toBe(48);
      expect(r1.hasMore).toBe(true);
    }

    // Legacy server omitting totalCount/hasMore derives fallback from limit & offset.
    const legacyFullPage = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          replays: [
            {
              id: 'AbCdEf2001',
              createdAt: 1_700_000_000_000,
              title: 'Legacy item 1',
              views: 2,
              sizeBytes: 1024,
            },
            {
              id: 'AbCdEf2002',
              createdAt: 1_700_000_000_000,
              title: 'Legacy item 2',
              views: 1,
              sizeBytes: 1024,
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const r2 = await fetchSharedReplays({
      host: 'https://api.example.com',
      limit: 2,
      offset: 4,
      fetchImpl: legacyFullPage,
    });
    expect(r2.ok).toBe(true);
    if (r2.ok) {
      expect(r2.totalCount).toBe(6);
      expect(r2.hasMore).toBe(true);
    }

    const r3 = await fetchSharedReplays({
      host: 'https://api.example.com',
      limit: 10,
      offset: 4,
      fetchImpl: legacyFullPage,
    });
    expect(r3.ok).toBe(true);
    if (r3.ok) {
      expect(r3.totalCount).toBe(6);
      expect(r3.hasMore).toBe(false);
    }
  });

  test('captures deleteToken on upload and deletes shared replays via DELETE /replays/:id with X-Delete-Token', async () => {
    const uploadFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          id: 'DelTok1234',
          createdAt: 1_700_000_000_000,
          deleteToken: 'secret_delete_token_abc',
        }),
        { status: 201 },
      );
    }) as unknown as typeof fetch;

    const uploaded = await uploadCloudReplay(sampleRecord(), {
      host: 'https://api.example.com',
      fetchImpl: uploadFetch,
    });
    expect(uploaded.ok).toBe(true);
    if (uploaded.ok) {
      expect(uploaded.deleteToken).toBe('secret_delete_token_abc');
    }

    const deleteFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe('https://api.example.com/replays/DelTok1234');
      expect(init?.method).toBe('DELETE');
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.['X-Delete-Token']).toBe('secret_delete_token_abc');
      return new Response(JSON.stringify({ ok: true, id: 'DelTok1234', deleted: true }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const deleted = await deleteSharedReplay(
      'https://api.example.com',
      'DelTok1234',
      'secret_delete_token_abc',
      { fetchImpl: deleteFetch },
    );
    expect(deleted).toEqual({ ok: true, id: 'DelTok1234', deleted: true });

    const forbiddenFetch = vi.fn(
      async () => new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }),
    ) as unknown as typeof fetch;
    const denied = await deleteSharedReplay('https://api.example.com', 'DelTok1234', 'wrong', {
      fetchImpl: forbiddenFetch,
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.status).toBe(403);
    }
  });

  test('passes sort=faan (Highest faan) to GET /replays', async () => {
    const captured: URL[] = [];
    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      captured.push(new URL(String(url)));
      return new Response(JSON.stringify({ replays: [], totalCount: 0, hasMore: false }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const res = await fetchSharedReplays({
      host: 'https://api.example.com',
      sort: 'faan',
      fetchImpl: mockFetch,
    });
    expect(res.ok).toBe(true);
    expect(captured[0]?.searchParams.get('sort')).toBe('faan');
  });

  test('decodes delta-v1 payloads in a single pass without calling validateCompactFrameStream or decodeFrameDeltas', () => {
    const rec = buildReplayFixture({ hands: 1 });
    const payload = encodeCloudReplayPayload(rec, 'SOLO · 1 hand');

    codecSpies.decodeValidatedCompactFrameStream.mockClear();
    codecSpies.validateCompactFrameStream.mockClear();
    codecSpies.decodeFrameDeltas.mockClear();

    const decoded = decodeCloudReplayPayloadResult(payload);
    expect(decoded.ok).toBe(true);
    expect(codecSpies.decodeValidatedCompactFrameStream).toHaveBeenCalledTimes(1);
    expect(codecSpies.validateCompactFrameStream).not.toHaveBeenCalled();
    expect(codecSpies.decodeFrameDeltas).not.toHaveBeenCalled();
  });

  test('repairs malformed header: {} and strips player ids so deriveBookmarks never crashes', () => {
    const rec = buildReplayFixture({ hands: 1 });
    const deltaPayload = encodeCloudReplayPayload(rec);

    // Malformed empty header on delta-v1
    const deltaRes = decodeCloudReplayPayloadResult({
      ...deltaPayload,
      record: { ...deltaPayload.record, header: {} },
    });
    expect(deltaRes.ok).toBe(true);
    if (deltaRes.ok) {
      expect(() =>
        deriveBookmarks(deltaRes.record.frames, deltaRes.record.header.players),
      ).not.toThrow();
      expect(deltaRes.record.header.players).toEqual({ 0: null, 1: null, 2: null, 3: null });
    }

    // Malformed empty header + leaked playerIds on legacy full payload
    const legacyRes = decodeCloudReplayPayloadResult({
      version: 1,
      record: {
        header: {
          localPlayerId: 'secret-device',
          players: { 0: { playerId: 'other-device', displayName: 'Ann', isBot: false } },
        },
        frames: rec.frames,
        bookmarks: [],
      },
    });
    expect(legacyRes.ok).toBe(true);
    if (legacyRes.ok) {
      expect(JSON.stringify(legacyRes.record.header)).not.toContain('device');
      expect(legacyRes.record.header.players[0]).toEqual({ displayName: 'Ann', isBot: false });
      expect(() =>
        deriveBookmarks(legacyRes.record.frames, legacyRes.record.header.players),
      ).not.toThrow();
      expect(() => computeVisibleSeqs(legacyRes.record.frames)).not.toThrow();
    }
  });

  test('rejects malformed legacy full frames, dangerous keys, and frames exceeding maxFrames', () => {
    const rec = sampleRecord();

    // frames: [{}] must be rejected so computeVisibleSeqs cannot crash
    expect(
      decodeCloudReplayPayloadResult({
        version: 1,
        record: { header: rec.header, frames: [{}], bookmarks: [] },
      }).ok,
    ).toBe(false);

    // Frame with missing state fields
    expect(
      decodeCloudReplayPayloadResult({
        version: 1,
        record: {
          header: rec.header,
          frames: [{ seq: 0, ts: 0, state: { phase: 'turn' }, events: [] }],
          bookmarks: [],
        },
      }).ok,
    ).toBe(false);

    // Frame with malformed events array
    expect(
      decodeCloudReplayPayloadResult({
        version: 1,
        record: {
          header: rec.header,
          frames: [{ seq: 0, ts: 0, state: emptyState(DEFAULT_RULES), events: [null] }],
          bookmarks: [],
        },
      }).ok,
    ).toBe(false);

    // Dangerous keys in legacy full payload and in delta-v1 metadata
    const pollutedLegacy: unknown = JSON.parse(
      JSON.stringify({ version: 1, record: rec }).replace(
        '"bookmarks":[]',
        '"bookmarks":[],"__proto__":{"polluted":true}',
      ),
    );
    expect(decodeCloudReplayPayloadResult(pollutedLegacy).ok).toBe(false);

    const deltaPayload = encodeCloudReplayPayload(rec);
    const pollutedMeta: unknown = JSON.parse(
      JSON.stringify(deltaPayload).replace(
        '"events":[]',
        '"events":[],"__proto__":{"polluted":true}',
      ),
    );
    expect(decodeCloudReplayPayloadResult(pollutedMeta).ok).toBe(false);

    // Legacy full payload exceeding maxFrames
    const tooManyFrames = Array.from({ length: 5 }, (_, seq) => ({
      seq,
      ts: seq * 100,
      state: emptyState(DEFAULT_RULES),
      events: [],
    }));
    const overMax = decodeCloudReplayPayloadResult(
      { version: 1, record: { header: rec.header, frames: tooManyFrames, bookmarks: [] } },
      4,
    );
    expect(overMax.ok).toBe(false);
    if (!overMax.ok) {
      expect(overMax.error).toMatch(/maximum frame count/);
    }
  });
});
