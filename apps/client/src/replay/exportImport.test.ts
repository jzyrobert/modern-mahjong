import { DEFAULT_RULES, emptyState } from '@mahjong/game-logic';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorText } from '../i18n/errors';
import type { ReplayRecord } from './types';

const copyMock = vi.fn();
vi.mock('../copyText', () => ({
  copyText: (text: string) => copyMock(text),
}));

import { encodeCloudReplayPayload, MAX_IMPORT_FRAMES } from './cloud';
import { exportRecordToClipboard, tryImportRecord } from './exportImport';
import { buildReplayFixture } from './fixture';
import { listHeaders, loadRecord } from './storage';
import { zipFrames } from './zippedFrames';

function makeRecord(overrides: Partial<ReplayRecord['header']> = {}): ReplayRecord {
  return {
    header: {
      id: 'fixed-id',
      matchCode: 'TEST',
      joinKind: 'solo',
      startedAt: 1700000000000,
      endedAt: 1700000060000,
      durationMs: 60000,
      localSeat: 0,
      localDisplayName: 'Tester',
      players: { 0: null, 1: null, 2: null, 3: null },
      finalScoreboard: { 0: 0, 1: 0, 2: 0, 3: 0 },
      handsPlayed: 1,
      engineVersion: 'test',
      rules: {
        faanMin: 3,
        allowSevenPairs: true,
        allowThirteenOrphans: true,
        turnTimeoutMs: 0,
        claimWindowMs: 0,
      },
      ...overrides,
    },
    frames: [
      {
        seq: 0,
        ts: 0,
        state: emptyState(DEFAULT_RULES),
        events: [],
      },
    ],
    bookmarks: [],
  };
}

beforeEach(() => {
  localStorage.clear();
  copyMock.mockReset();
  copyMock.mockResolvedValue(true);
});

afterEach(() => {
  localStorage.clear();
});

describe('exportRecordToClipboard', () => {
  it('never reports a copied size if the browser rejects the write', async () => {
    copyMock.mockResolvedValueOnce(false);
    const result = await exportRecordToClipboard(makeRecord());
    expect(result).toEqual({ copied: false, json: copyMock.mock.calls[0]![0] });
  });

  it('serialises the record into an envelope and copies it', async () => {
    const rec = makeRecord();
    const result = await exportRecordToClipboard(rec);
    expect(copyMock).toHaveBeenCalledTimes(1);
    const arg = copyMock.mock.calls[0]![0] as string;
    const parsed = JSON.parse(arg);
    expect(parsed.version).toBe(1);
    expect(parsed.record.header.id).toBe('fixed-id');
    expect(result).toEqual({ copied: true, bytes: new TextEncoder().encode(arg).byteLength });
  });
});

describe('tryImportRecord', () => {
  it('saves a fresh record under a freshly-minted id', () => {
    const rec = makeRecord({ id: 'imported-1' });
    const json = JSON.stringify({ version: 1, record: rec });
    const result = tryImportRecord(json, 50);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.record.header.id).not.toBe('imported-1');
      expect(loadRecord(result.record.header.id)).not.toBeNull();
    }
    expect(listHeaders()).toHaveLength(1);
  });

  it('takes a replay in the compact form', () => {
    const rec = buildReplayFixture({ hands: 1 });
    const result = tryImportRecord(JSON.stringify(encodeCloudReplayPayload(rec)), 50);
    expect(result.kind).toBe('ok');
    expect(loadRecord(listHeaders()[0]!.id)?.frames).toEqual(rec.frames);
  });

  it('errors on malformed JSON', () => {
    const result = tryImportRecord('{not json', 50);
    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      expect(result.error).toMatch(/Not valid JSON/);
    }
  });

  it('errors on a wrong-version envelope', () => {
    const json = JSON.stringify({ version: 2, record: makeRecord() });
    const result = tryImportRecord(json, 50);
    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      expect(result.error).toMatch(/Unsupported replay version/);
    }
  });

  it('errors when the record field is missing', () => {
    const json = JSON.stringify({ version: 1 });
    const result = tryImportRecord(json, 50);
    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      expect(result.error).toMatch(/missing record/i);
      expect(errorText(result.error, 'zh-HK')).toMatch(/^\p{Script=Han}/u);
      expect(errorText(result.error, 'zh-Hans')).toMatch(/^\p{Script=Han}/u);
    }
    expect(listHeaders()).toEqual([]);
  });

  it('errors when frames is empty or not an array', () => {
    const rec = makeRecord();
    const json = JSON.stringify({ version: 1, record: { ...rec, frames: [] } });
    const result = tryImportRecord(json, 50);
    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      expect(result.error).toMatch(/no frames/);
    }
    expect(listHeaders()).toEqual([]);
  });

  it('errors when header is missing', () => {
    const json = JSON.stringify({
      version: 1,
      record: { frames: [makeRecord().frames[0]!], bookmarks: [] },
    });
    const result = tryImportRecord(json, 50);
    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      expect(result.error).toMatch(/header or bookmarks are malformed/i);
    }
    expect(listHeaders()).toEqual([]);
  });

  it('errors when bookmarks is missing', () => {
    const rec = makeRecord();
    delete (rec as Partial<ReplayRecord>).bookmarks;
    const json = JSON.stringify({ version: 1, record: rec });
    const result = tryImportRecord(json, 50);
    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      expect(result.error).toMatch(/header or bookmarks are malformed/i);
    }
    expect(listHeaders()).toEqual([]);
  });

  it('errors when the top level is not an object', () => {
    const json = JSON.stringify('a bare string');
    const result = tryImportRecord(json, 50);
    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      expect(result.error).toMatch(/JSON object/);
    }
  });

  it('rejects delta-v1 imports exceeding MAX_IMPORT_FRAMES (including zipped empty-delta bombs)', () => {
    const rec = buildReplayFixture({ hands: 1 });
    const single = encodeCloudReplayPayload({ ...rec, frames: [rec.frames[0]!] });
    const overDeltas = Array.from({ length: MAX_IMPORT_FRAMES }, () => ({}));
    const hostileStream = {
      ...single.compactFrames.stream,
      deltas: overDeltas,
    };
    const zippedBomb = {
      ...single,
      compactFrames: zipFrames({ stream: hostileStream, meta: [] }),
    };

    const result = tryImportRecord(JSON.stringify(zippedBomb), 50);
    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      expect(result.error).toMatch(/maximum frame count/);
    }
    expect(listHeaders()).toEqual([]);
  });

  it('rejects legacy full imports with dangerous keys or exceeding MAX_IMPORT_FRAMES', () => {
    const rec = makeRecord();
    const polluted = JSON.stringify({ version: 1, record: rec }).replace(
      '"bookmarks":[]',
      '"bookmarks":[],"__proto__":{"polluted":true}',
    );
    const pollutedRes = tryImportRecord(polluted, 50);
    expect(pollutedRes.kind).toBe('error');

    const overFull = makeRecord();
    const frame0 = overFull.frames[0]!;
    overFull.frames = Array.from({ length: MAX_IMPORT_FRAMES + 1 }, () => frame0);
    const overRes = tryImportRecord(JSON.stringify({ version: 1, record: overFull }), 50);
    expect(overRes.kind).toBe('error');
    if (overRes.kind === 'error') {
      expect(overRes.error).toMatch(/maximum frame count/);
      expect(errorText(overRes.error, 'zh-HK')).toMatch(/^\p{Script=Han}/u);
    }
    expect(listHeaders()).toEqual([]);
  });

  it('rejects corrupt legacy full-frame payloads before writing to storage', () => {
    const base = makeRecord();
    const badState = {
      ...base,
      frames: [{ seq: 0, ts: 0, state: {}, events: [] }],
    };
    const badPhase = {
      ...base,
      frames: [
        {
          ...base.frames[0]!,
          state: { ...base.frames[0]!.state, phase: 'corrupt' },
        },
      ],
    };
    const badScore = {
      ...base,
      frames: [
        {
          ...base.frames[0]!,
          state: {
            ...base.frames[0]!.state,
            scoreboard: { 0: 0, 1: 'NaN', 2: 0, 3: 0 },
          },
        },
      ],
    };
    const badEvent = {
      ...base,
      frames: [{ ...base.frames[0]!, events: [{ nope: true }] }],
    };

    for (const bad of [badState, badPhase, badScore, badEvent]) {
      const res = tryImportRecord(JSON.stringify({ version: 1, record: bad }), 50);
      expect(res.kind).toBe('error');
      if (res.kind === 'error') {
        expect(res.error).toBe('Shared replay frame 0 is malformed.');
        expect(errorText(res.error, 'zh-HK')).toBe('這個回放的第 0 步資料已損毀。');
        expect(errorText(res.error, 'zh-Hans')).toBe('这个回放的第 0 步数据已损坏。');
      }
    }

    // Nested dangerous key inside a legacy frame is rejected as well.
    const nestedPolluted = JSON.stringify({ version: 1, record: base }).replace(
      '"events":[]',
      '"events":[],"constructor":{"prototype":{"evil":true}}',
    );
    const nestedRes = tryImportRecord(nestedPolluted, 50);
    expect(nestedRes).toEqual({
      kind: 'error',
      error: 'Shared replay payload contains disallowed keys.',
    });
    expect(listHeaders()).toEqual([]);
  });

  it('strips playerIds and repairs legacy headers on import', () => {
    const rec = makeRecord();
    const withPlayerIds = {
      version: 1,
      record: {
        ...rec,
        header: {
          ...rec.header,
          matchCode: undefined,
          players: {
            0: { playerId: 'secret-id', displayName: 'Alice', isBot: false },
            1: null,
            2: null,
            3: null,
          },
        },
      },
    };
    const res = tryImportRecord(JSON.stringify(withPlayerIds), 50);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.record.header.matchCode).toBe('');
      expect(res.record.header.players[0]).toEqual({ displayName: 'Alice', isBot: false });
      expect('playerId' in (res.record.header.players[0] ?? {})).toBe(false);
    }
  });
});
