import { DEFAULT_RULES, emptyState } from '@mahjong/game-logic';
import { describe, expect, it, vi } from 'vitest';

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

import { MAX_IMPORT_FRAMES } from './cloud';
import {
  canDownloadReplay,
  downloadLocalReplayJson,
  downloadSharedReplayJson,
  replayFilename,
  serializeReplayEnvelope,
} from './exportFile';
import type { ReplayRecord } from './types';

function sampleRecord(id = 'rec_abc123'): ReplayRecord {
  return {
    header: {
      id,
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

describe('replay/exportFile', () => {
  it('builds safe filenames and canonical v1 ReplayEnvelope JSON', () => {
    const rec = sampleRecord('bad/id?../42');
    expect(replayFilename(rec)).toBe('mahjong-replay-badid42.json');
    expect(replayFilename(sampleRecord('///'))).toBe('mahjong-replay-match.json');

    const json = serializeReplayEnvelope(rec);
    const parsed = JSON.parse(json) as { version: number; record: ReplayRecord };
    expect(parsed.version).toBe(1);
    expect(parsed.record.header.matchCode).toBe('HKMNP');
  });

  it('triggers a Blob anchor download and revokes the object URL when DOM APIs exist', () => {
    vi.useFakeTimers();
    const click = vi.fn();
    const appendChild = vi.fn();
    const removeChild = vi.fn();
    const anchor = { href: '', download: '', rel: '', click };
    const createObjectURL = vi.fn(() => 'blob:mahjong-test-url');
    const revokeObjectURL = vi.fn();

    const origDocument = globalThis.document;
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;

    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        createElement: vi.fn(() => anchor),
        body: { appendChild, removeChild },
      },
    });
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;

    try {
      expect(canDownloadReplay()).toBe(true);
      const res = downloadLocalReplayJson(sampleRecord('local_99'));
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.filename).toBe('mahjong-replay-local_99.json');
        expect(res.bytes).toBeGreaterThan(50);
      }
      expect(anchor.href).toBe('blob:mahjong-test-url');
      expect(anchor.download).toBe('mahjong-replay-local_99.json');
      expect(click).toHaveBeenCalledTimes(1);
      expect(appendChild).toHaveBeenCalledTimes(1);
      expect(removeChild).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1000);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mahjong-test-url');
    } finally {
      vi.useRealTimers();
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: origDocument,
      });
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('refuses server errors, a fallback HTML shell and empty JSON downloads', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } }),
      )
      .mockResolvedValueOnce(
        new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } }),
      )
      .mockResolvedValueOnce(new Response('', { headers: { 'Content-Type': 'application/json' } }))
      .mockRejectedValueOnce(new Error('offline'));
    const create = vi.fn();
    vi.stubGlobal('document', { createElement: create });
    vi.stubGlobal(
      'URL',
      class extends URL {
        static override createObjectURL = vi.fn(() => 'blob:unexpected');
      },
    );
    vi.stubGlobal('fetch', fetch);
    try {
      expect(canDownloadReplay()).toBe(true);
      expect(await downloadSharedReplayJson('https://api.example.com', 'bad/id')).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
      for (let i = 0; i < 4; i++) {
        expect(await downloadSharedReplayJson('https://api.example.com', 'shared-9')).toBe(false);
      }
      expect(fetch).toHaveBeenCalledTimes(4);
      expect(create).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('returns { ok: false } gracefully when document is unavailable (native / SSR)', () => {
    const origDocument = globalThis.document;
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: undefined,
    });
    try {
      expect(canDownloadReplay()).toBe(false);
      expect(downloadLocalReplayJson(sampleRecord())).toEqual({ ok: false });
    } finally {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: origDocument,
      });
    }
  });

  it('validates compactEnvelope via validateCompactFrameStream without allocating decoded frames', () => {
    const rec = sampleRecord('zero_alloc_check');
    codecSpies.validateCompactFrameStream.mockClear();
    codecSpies.decodeFrameDeltas.mockClear();
    codecSpies.decodeValidatedCompactFrameStream.mockClear();

    const json = serializeReplayEnvelope(rec);
    const parsed = JSON.parse(json) as { encoding?: string };
    expect(parsed.encoding).toBe('delta-v1');
    expect(codecSpies.validateCompactFrameStream).toHaveBeenCalledTimes(1);
    expect(codecSpies.validateCompactFrameStream).toHaveBeenCalledWith(expect.anything(), {
      maxFrames: MAX_IMPORT_FRAMES,
    });
    expect(codecSpies.decodeFrameDeltas).not.toHaveBeenCalled();
    expect(codecSpies.decodeValidatedCompactFrameStream).not.toHaveBeenCalled();
  });

  it('falls back to full envelope without calling codec when frame count exceeds MAX_IMPORT_FRAMES', () => {
    const rec = sampleRecord('huge_local');
    const frame0 = rec.frames[0]!;
    rec.frames = Array.from({ length: MAX_IMPORT_FRAMES + 1 }, () => frame0);

    codecSpies.validateCompactFrameStream.mockClear();
    const json = serializeReplayEnvelope(rec);
    const parsed = JSON.parse(json) as { encoding?: string; record: ReplayRecord };
    expect(parsed.encoding).toBeUndefined();
    expect(parsed.record.frames).toHaveLength(MAX_IMPORT_FRAMES + 1);
    expect(codecSpies.validateCompactFrameStream).not.toHaveBeenCalled();
  });
});
