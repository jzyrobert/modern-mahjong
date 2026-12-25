import { DEFAULT_RULES, type GameState, emptyState } from '@mahjong/game-logic';
import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-clipboard', () => ({
  setStringAsync: vi.fn(),
  getStringAsync: vi.fn(),
}));

import { MAX_SHARED_FRAMES, encodeCloudReplayPayload } from './cloud';
import { serializeReplayEnvelope } from './exportFile';
import { buildReplayFixture } from './fixture';
import {
  MAX_LOCAL_REPLAY_IMPORT_BYTES,
  canPickLocalReplayFile,
  importReplayJsonText,
  pickLocalReplayJsonFile,
  validateReplayImportFileSize,
} from './importFile';
import { clearAll, listHeaders, loadRecord } from './storage';
import type { ReplayRecord } from './types';

function sampleRecord(id = 'rec_import_1'): ReplayRecord {
  return {
    header: {
      id,
      matchCode: 'ABCDE',
      joinKind: 'solo',
      startedAt: 1_700_000_000_000,
      endedAt: 1_700_000_030_000,
      durationMs: 30_000,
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

describe('replay/importFile', () => {
  it('enforces the 100 MiB file size cap and rejects empty payloads', () => {
    expect(MAX_LOCAL_REPLAY_IMPORT_BYTES).toBe(100 * 1024 * 1024);
    expect(validateReplayImportFileSize(0).ok).toBe(false);
    expect(validateReplayImportFileSize(1024).ok).toBe(true);
    expect(validateReplayImportFileSize(MAX_LOCAL_REPLAY_IMPORT_BYTES).ok).toBe(true);
    const over = validateReplayImportFileSize(MAX_LOCAL_REPLAY_IMPORT_BYTES + 1);
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error).toContain('100 MB');

    const custom = validateReplayImportFileSize(MAX_LOCAL_REPLAY_IMPORT_BYTES + 1, {
      tooLargeError: '回放檔案超過 100 MB 匯入上限。',
    });
    expect(custom).toEqual({ ok: false, error: '回放檔案超過 100 MB 匯入上限。' });

    const oversized = 'x'.repeat(MAX_LOCAL_REPLAY_IMPORT_BYTES + 10);
    const res = importReplayJsonText(oversized, 10);
    expect(res.kind).toBe('error');
  });

  describe('opens again', () => {
    /** Import `json` and return the replay as the library then has it. */
    function reopen(json: string): ReplayRecord | null {
      clearAll();
      const res = importReplayJsonText(json, 10);
      if (res.kind === 'error') throw new Error(res.error);
      return loadRecord(res.record.header.id);
    }

    it('the export of a 16-hand match, and the much larger one of older versions', () => {
      const record = buildReplayFixture({ hands: 16 });
      const inFull = JSON.stringify({ version: 1, record });
      expect(inFull.length).toBeGreaterThan(8 * 1024 * 1024);
      for (const json of [serializeReplayEnvelope(record), inFull]) {
        const reopened = reopen(json)!;
        expect(reopened.frames).toHaveLength(record.frames.length);
        expect(reopened.frames.at(-1)).toEqual(record.frames.at(-1));
        expect(reopened.bookmarks).toEqual(record.bookmarks);
        expect(reopened.header).toEqual({ ...record.header, id: reopened.header.id });
      }
    });

    it('a match with more frames than can be shared online', () => {
      const record = sampleRecord();
      const { state } = record.frames[0]!;
      record.frames = Array.from({ length: MAX_SHARED_FRAMES + 1 }, (_, seq) => ({
        seq,
        ts: seq,
        state,
        events: [],
      }));
      expect(reopen(serializeReplayEnvelope(record))?.frames).toHaveLength(MAX_SHARED_FRAMES + 1);
    });

    it('a replay from before the engine tracked draws, which the compact form cannot hold', () => {
      const record = buildReplayFixture({ hands: 1 });
      record.frames = record.frames.map((frame) => {
        const { drewThisTurn: _untracked, ...state } = frame.state;
        return { ...frame, state: state as GameState };
      });
      expect(reopen(serializeReplayEnvelope(record))?.frames).toEqual(record.frames);
    });
  });

  it('imports a valid serialized ReplayEnvelope round-trip via browser file picker', async () => {
    clearAll();
    const json = serializeReplayEnvelope(sampleRecord());
    const listeners = new Map<string, () => void>();
    const input = {
      type: '',
      accept: '',
      style: { display: '' },
      files: [{ name: 'mahjong-replay-test.json', size: json.length, text: async () => json }],
      parentNode: { removeChild: vi.fn() },
      addEventListener: vi.fn((evt: string, fn: () => void) => {
        listeners.set(evt, fn);
      }),
      click: vi.fn(() => {
        listeners.get('change')?.();
      }),
    };

    const origDocument = globalThis.document;
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        createElement: vi.fn(() => input),
        body: { appendChild: vi.fn() },
      },
    });

    try {
      expect(canPickLocalReplayFile()).toBe(true);
      const res = await pickLocalReplayJsonFile(10);
      expect(res.kind).toBe('ok');
      if (res.kind === 'ok') {
        expect(res.filename).toBe('mahjong-replay-test.json');
        expect(res.record.header.matchCode).toBe('ABCDE');
      }
      expect(listHeaders()).toHaveLength(1);
    } finally {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: origDocument,
      });
      clearAll();
    }
  });

  it('transparently imports compact delta-v1 cloud replay JSON envelopes', () => {
    clearAll();
    const rec = sampleRecord('rec_delta_import');
    const compactJson = JSON.stringify(encodeCloudReplayPayload(rec, 'SOLO · 1 hand'));
    const res = importReplayJsonText(compactJson, 10);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.record.header.matchCode).toBe('SOLO');
      expect(res.record.frames).toEqual(rec.frames);
    }
    expect(listHeaders()).toHaveLength(1);
    clearAll();

    // Corrupt delta-v1 stream returns a clean localized error without throwing.
    const corrupt = encodeCloudReplayPayload(rec, 'Corrupt');
    const badJson = JSON.stringify({
      ...corrupt,
      compactFrames: {
        ...corrupt.compactFrames,
        stream: { ...corrupt.compactFrames.stream, v: 2 },
      },
    });
    const badRes = importReplayJsonText(badJson, 10, {
      corruptCompactError: 'Compact replay file is corrupted or malformed.',
    });
    expect(badRes).toEqual({
      kind: 'error',
      error: 'Compact replay file is corrupted or malformed.',
    });
  });

  it('returns an error gracefully when document is unavailable (native / SSR)', async () => {
    const origDocument = globalThis.document;
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: undefined,
    });
    try {
      expect(canPickLocalReplayFile()).toBe(false);
      const res = await pickLocalReplayJsonFile(10);
      expect(res.kind).toBe('error');
    } finally {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: origDocument,
      });
    }
  });
});
