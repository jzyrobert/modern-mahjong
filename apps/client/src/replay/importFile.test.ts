import { DEFAULT_RULES, emptyState } from '@mahjong/game-logic';
import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-clipboard', () => ({
  setStringAsync: vi.fn(),
  getStringAsync: vi.fn(),
}));

import { serializeReplayEnvelope } from './exportFile';
import {
  MAX_LOCAL_REPLAY_IMPORT_BYTES,
  canPickLocalReplayFile,
  importReplayJsonText,
  pickLocalReplayJsonFile,
  validateReplayImportFileSize,
} from './importFile';
import { clearAll, listHeaders } from './storage';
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

describe('replay/importFile', () => {
  it('enforces the 512 KiB file size cap and rejects empty payloads', () => {
    expect(validateReplayImportFileSize(0).ok).toBe(false);
    expect(validateReplayImportFileSize(1024).ok).toBe(true);
    expect(validateReplayImportFileSize(MAX_LOCAL_REPLAY_IMPORT_BYTES).ok).toBe(true);
    expect(validateReplayImportFileSize(MAX_LOCAL_REPLAY_IMPORT_BYTES + 1).ok).toBe(false);

    const oversized = 'x'.repeat(MAX_LOCAL_REPLAY_IMPORT_BYTES + 10);
    const res = importReplayJsonText(oversized, 10);
    expect(res.kind).toBe('error');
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
