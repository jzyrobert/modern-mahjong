import { DEFAULT_RULES, emptyState } from '@mahjong/game-logic';
import { describe, expect, it, vi } from 'vitest';
import {
  canDownloadLocalReplay,
  downloadLocalReplayJson,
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
      expect(canDownloadLocalReplay()).toBe(true);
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
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mahjong-test-url');
    } finally {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: origDocument,
      });
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('returns { ok: false } gracefully when document is unavailable (native / SSR)', () => {
    const origDocument = globalThis.document;
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: undefined,
    });
    try {
      expect(canDownloadLocalReplay()).toBe(false);
      expect(downloadLocalReplayJson(sampleRecord())).toEqual({ ok: false });
    } finally {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: origDocument,
      });
    }
  });
});
