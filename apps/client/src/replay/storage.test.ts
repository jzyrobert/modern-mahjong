import { fromByteArray } from 'base64-js';
import { gzipSync, strToU8 } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { summariseReplays } from '../ui/menu/replaySubtitle';
import { summarise } from '../ui/replay/summary';
import { filterReplayHeaders } from './filter';
import { buildReplayFixture } from './fixture';
import { listHeaders as listHeadersFromHeaders } from './headers';
import {
  approximateStorageBytes,
  clearAll,
  deleteRecord,
  listHeaders,
  loadRecord,
  saveRecord,
} from './storage';
import type { ReplayRecord } from './types';

function makeRecord(overrides: Partial<ReplayRecord['header']> = {}): ReplayRecord {
  const id = overrides.id ?? Math.random().toString(36).slice(2);
  return {
    header: {
      id,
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
    frames: [],
    bookmarks: [],
  };
}

beforeEach(() => {
  clearAll();
  localStorage.clear();
});

afterEach(() => {
  clearAll();
  localStorage.clear();
});

describe('replay storage', () => {
  it('round-trips a saved record through loadRecord', () => {
    const rec = makeRecord({ id: 'r1' });
    expect(saveRecord(rec, 50)).toBe(true);
    const loaded = loadRecord('r1');
    expect(loaded).not.toBeNull();
    expect(loaded?.header.id).toBe('r1');
    expect(loaded?.header.matchCode).toBe('TEST');
  });

  it('lists headers most-recent-first', () => {
    saveRecord(makeRecord({ id: 'a' }), 50);
    saveRecord(makeRecord({ id: 'b' }), 50);
    saveRecord(makeRecord({ id: 'c' }), 50);
    const headers = listHeaders();
    expect(headers.map((h) => h.id)).toEqual(['c', 'b', 'a']);
    expect(listHeadersFromHeaders).toBe(listHeaders);
    expect(listHeadersFromHeaders().map((h) => h.id)).toEqual(['c', 'b', 'a']);
  });

  it('updates an existing record in place without duplicating the header entry', () => {
    saveRecord(makeRecord({ id: 'r1', handsPlayed: 1 }), 50);
    saveRecord(makeRecord({ id: 'r1', handsPlayed: 5 }), 50);
    const headers = listHeaders();
    expect(headers).toHaveLength(1);
    expect(headers[0]!.handsPlayed).toBe(5);
  });

  it('prunes the oldest entries past the quota cap and deletes their record keys', () => {
    for (let i = 0; i < 5; i++) saveRecord(makeRecord({ id: `r${i}` }), 50);
    // Save 3 more with quota = 3 → r0/r1/r2/r3/r4 + 3 newest = 8 total,
    // newest-first; quota = 3 keeps the 3 most-recent.
    saveRecord(makeRecord({ id: 'r5' }), 3);
    saveRecord(makeRecord({ id: 'r6' }), 3);
    saveRecord(makeRecord({ id: 'r7' }), 3);
    const headers = listHeaders();
    expect(headers.map((h) => h.id)).toEqual(['r7', 'r6', 'r5']);
    // The pruned ones should be gone from disk too.
    expect(loadRecord('r0')).toBeNull();
    expect(loadRecord('r4')).toBeNull();
    expect(loadRecord('r5')).not.toBeNull();
  });

  it('deleteRecord removes both the index entry and the payload', () => {
    saveRecord(makeRecord({ id: 'r1' }), 50);
    saveRecord(makeRecord({ id: 'r2' }), 50);
    deleteRecord('r1');
    expect(loadRecord('r1')).toBeNull();
    expect(listHeaders().map((h) => h.id)).toEqual(['r2']);
  });

  it('approximateStorageBytes sums all stored payload lengths', () => {
    expect(approximateStorageBytes()).toBe(0);
    saveRecord(makeRecord({ id: 'r1' }), 50);
    const after = approximateStorageBytes();
    expect(after).toBeGreaterThan(0);
  });

  it('returns false from saveRecord when the underlying setItem throws', () => {
    // jsdom's localStorage methods aren't directly assignable, but
    // vi.spyOn handles the descriptor dance. Throw once (the record
    // write) — saveRecord catches and returns false before reaching
    // the index write.
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError');
    });
    try {
      const ok = saveRecord(makeRecord({ id: 'r-failing' }), 50);
      expect(ok).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('loadRecord returns null for malformed JSON or wrong-version envelopes', () => {
    localStorage.setItem('mj.replay.v1.junk', 'this is not JSON');
    expect(loadRecord('junk')).toBeNull();
    localStorage.setItem('mj.replay.v1.v2', JSON.stringify({ version: 2, record: {} }));
    expect(loadRecord('v2')).toBeNull();
  });

  it('listHeaders recovers from a malformed index and skips reserved ids', () => {
    localStorage.setItem('mj.replay.v1.index', '{not json');
    expect(listHeadersFromHeaders()).toEqual([]);
    localStorage.setItem(
      'mj.replay.v1.index',
      JSON.stringify({ version: 99, headers: [{ id: 'x' }] }),
    );
    expect(listHeadersFromHeaders()).toEqual([]);
    localStorage.setItem(
      'mj.replay.v1.index',
      JSON.stringify({
        version: 1,
        headers: [{ id: 'index' }, { id: 'reserve' }, { id: 'open' }, { id: 'ok' }],
      }),
    );
    expect(listHeadersFromHeaders().map((h) => h.id)).toEqual(['ok']);
  });

  it('reads legacy uncompressed JSON envelopes transparently', () => {
    const legacy = makeRecord({ id: 'legacy-1', localDisplayName: 'Legacy Player' });
    localStorage.setItem('mj.replay.v1.legacy-1', JSON.stringify({ version: 1, record: legacy }));
    const loaded = loadRecord('legacy-1');
    expect(loaded).toEqual(legacy);
  });

  it('reads gzipped envelopes that hold their frames in full', () => {
    const rec = buildReplayFixture({ hands: 1 });
    const gz = gzipSync(strToU8(JSON.stringify({ version: 1, record: rec })));
    localStorage.setItem('mj.replay.v1.full-gz', `mjgz1:${fromByteArray(gz)}`);
    expect(loadRecord('full-gz')).toEqual(rec);
  });

  it('returns null for corrupt compressed payloads without throwing', () => {
    const rec = makeRecord({ id: 'ok' });
    expect(saveRecord(rec, 50)).toBe(true);
    const validRaw = localStorage.getItem('mj.replay.v1.ok')!;
    expect(validRaw.startsWith('mjgz2:')).toBe(true);

    localStorage.setItem('mj.replay.v1.empty-gz', 'mjgz1:');
    expect(loadRecord('empty-gz')).toBeNull();

    localStorage.setItem('mj.replay.v1.bad-b64-chars', 'mjgz1:not!valid@base64');
    expect(loadRecord('bad-b64-chars')).toBeNull();

    localStorage.setItem('mj.replay.v1.bad-b64-len', 'mjgz1:abc');
    expect(loadRecord('bad-b64-len')).toBeNull();

    localStorage.setItem('mj.replay.v1.bad-gz-bytes', 'mjgz1:AAAA');
    expect(loadRecord('bad-gz-bytes')).toBeNull();

    localStorage.setItem('mj.replay.v1.truncated-gz', validRaw.slice(0, validRaw.length - 8));
    expect(loadRecord('truncated-gz')).toBeNull();

    const bogusIsize = gzipSync(strToU8(JSON.stringify({ version: 1, record: rec })));
    bogusIsize.set([0xff, 0xff, 0xff, 0xff], bogusIsize.length - 4);
    localStorage.setItem('mj.replay.v1.bogus-isize', `mjgz1:${fromByteArray(bogusIsize)}`);
    expect(loadRecord('bogus-isize')).toBeNull();

    const wrongVerB64 = Buffer.from(
      gzipSync(strToU8(JSON.stringify({ version: 2, record: {} }))),
    ).toString('base64');
    localStorage.setItem('mj.replay.v1.gz-v2', `mjgz1:${wrongVerB64}`);
    expect(loadRecord('gz-v2')).toBeNull();

    const badJsonB64 = Buffer.from(gzipSync(strToU8('{not valid json'))).toString('base64');
    localStorage.setItem('mj.replay.v1.gz-bad-json', `mjgz1:${badJsonB64}`);
    expect(loadRecord('gz-bad-json')).toBeNull();
  });

  it('round-trips Unicode characters (CJK, mahjong tiles, emoji) losslessly', () => {
    const rec = makeRecord({
      id: 'unicode-1',
      localDisplayName: '雀神 🀄 東風 🎲',
      players: {
        0: { displayName: '明華 🀅', isBot: false },
        1: { displayName: 'Café 🚀', isBot: true },
        2: null,
        3: null,
      },
    });
    rec.bookmarks = [{ seq: 0, kind: 'win', label: '自摸十三幺 🀄🏆' }];
    expect(saveRecord(rec, 50)).toBe(true);
    expect(loadRecord('unicode-1')).toEqual(rec);
  });

  it('drops the player ids older builds recorded', () => {
    const rec = makeRecord({ id: 'old-1' });
    const old = {
      ...rec.header,
      localPlayerId: 'my-device',
      players: { 0: { playerId: 'their-device', displayName: 'Bob', isBot: false } },
    };
    expect(saveRecord({ ...rec, header: old as unknown as typeof rec.header }, 50)).toBe(true);
    const loaded = loadRecord('old-1');
    expect(JSON.stringify(loaded)).not.toContain('device');
    expect(loaded?.header.players[0]).toEqual({ displayName: 'Bob', isBot: false });
  });

  describe('with a header that came from elsewhere', () => {
    const save = (header: object) =>
      saveRecord({ ...makeRecord(), header: header as ReplayRecord['header'] }, 50);

    it('opens and lists a replay whose header is missing nearly everything', () => {
      const good = makeRecord({ id: 'good', finalScoreboard: { 0: 8, 1: -8, 2: 0, 3: 0 } });
      expect(saveRecord(good, 50)).toBe(true);
      expect(save({ id: 'bare' })).toBe(true);
      expect(
        save({
          ...good.header,
          id: 'garbled',
          joinKind: 'carrier pigeon',
          localSeat: 7,
          localDisplayName: null,
          players: { 0: 'Ann', 1: { displayName: { en: 'Bo' } }, 2: { displayName: 'Cy' } },
          finalScoreboard: { 0: 'lots', 2: 5 },
          startedAt: 'today',
        }),
      ).toBe(true);

      const [garbled, bare, untouched] = listHeaders();
      expect(untouched).toEqual(good.header);
      expect(bare).toEqual({
        id: 'bare',
        matchCode: '',
        joinKind: 'solo',
        startedAt: 0,
        endedAt: 0,
        durationMs: 0,
        localSeat: 'spectator',
        localDisplayName: '',
        players: { 0: null, 1: null, 2: null, 3: null },
        finalScoreboard: { 0: 0, 1: 0, 2: 0, 3: 0 },
        handsPlayed: 0,
      });
      expect(garbled).toEqual({
        ...good.header,
        id: 'garbled',
        joinKind: 'solo',
        localSeat: 'spectator',
        localDisplayName: '',
        players: { 0: null, 1: null, 2: { displayName: 'Cy', isBot: false }, 3: null },
        finalScoreboard: { 0: 0, 1: 0, 2: 5, 3: 0 },
        startedAt: 0,
      });
      expect(loadRecord('bare')?.header).toEqual(bare);
      expect(loadRecord('garbled')?.header).toEqual(garbled);

      // What the home screen and the library work out from every header.
      expect(summariseReplays(listHeaders())).toEqual({ wins: 1, streak: 1 });
      expect(summarise(listHeaders()).wins).toBe(1);
      expect(filterReplayHeaders(listHeaders(), 'all', 'cy').map((h) => h.id)).toEqual(['garbled']);
    });

    it('can delete a replay saved without an id', () => {
      expect(save({ matchCode: 'ABCDE' })).toBe(true);
      const { id } = listHeaders()[0]!;
      expect(loadRecord(id)?.header.matchCode).toBe('ABCDE');
      deleteRecord(id);
      expect(listHeaders()).toEqual([]);
      expect(loadRecord(id)).toBeNull();
    });

    it.each(['index', 'reserve', 'open'])(
      'rejects reserved storage id "%s" without clobbering internal keys or the library',
      (id) => {
        saveRecord(makeRecord({ id: 'mine' }), 50);
        localStorage.setItem('mj.replay.v1.open', 'mine');
        const indexBefore = localStorage.getItem('mj.replay.v1.index');

        expect(save({ ...makeRecord().header, id })).toBe(false);
        expect(listHeaders().map((h) => h.id)).toEqual(['mine']);
        expect(loadRecord('mine')).not.toBeNull();
        expect(loadRecord(id)).toBeNull();
        expect(localStorage.getItem('mj.replay.v1.index')).toBe(indexBefore);
        expect(localStorage.getItem('mj.replay.v1.open')).toBe('mine');
        expect(localStorage.getItem('mj.replay.v1.reserve')).toBeNull();

        deleteRecord(id);
        expect(localStorage.getItem('mj.replay.v1.index')).toBe(indexBefore);
        expect(localStorage.getItem('mj.replay.v1.open')).toBe('mine');
        expect(listHeaders().map((h) => h.id)).toEqual(['mine']);
      },
    );
  });

  it('round-trips the seeded four-hand fixture with substantial size savings', () => {
    const rec = buildReplayFixture({ seed: 5, hands: 4 });
    const rawJsonLen = JSON.stringify({ version: 1, record: rec }).length;
    expect(saveRecord(rec, 50)).toBe(true);

    const stored = localStorage.getItem(`mj.replay.v1.${rec.header.id}`);
    expect(stored).not.toBeNull();
    expect(stored!.startsWith('mjgz2:')).toBe(true);
    expect(approximateStorageBytes()).toBeLessThan(rawJsonLen * 0.01);

    const loaded = loadRecord(rec.header.id);
    expect(loaded).toEqual(rec);
  });

  it('round-trips an online match, whose hidden tiles are placeholders', () => {
    const rec = buildReplayFixture({ hands: 1, online: true });
    expect(saveRecord(rec, 50)).toBe(true);
    expect(loadRecord(rec.header.id)).toEqual(rec);
  });

  it('does not prune existing records or leave orphans if index write hits quota', () => {
    expect(saveRecord(makeRecord({ id: 'r1' }), 2)).toBe(true);
    expect(saveRecord(makeRecord({ id: 'r2' }), 2)).toBe(true);

    const origSetItem = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === 'mj.replay.v1.index') {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      }
      return origSetItem.call(this, key, value);
    });
    try {
      expect(saveRecord(makeRecord({ id: 'r3' }), 2)).toBe(false);
    } finally {
      spy.mockRestore();
    }

    expect(listHeaders().map((h) => h.id)).toEqual(['r2', 'r1']);
    expect(loadRecord('r1')).not.toBeNull();
    expect(loadRecord('r2')).not.toBeNull();
    expect(loadRecord('r3')).toBeNull();
  });

  it('restores the previous payload when overwriting an existing record and index write hits quota', () => {
    expect(saveRecord(makeRecord({ id: 'r1', handsPlayed: 1 }), 2)).toBe(true);

    const origSetItem = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === 'mj.replay.v1.index') {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      }
      return origSetItem.call(this, key, value);
    });
    try {
      expect(saveRecord(makeRecord({ id: 'r1', handsPlayed: 9 }), 2)).toBe(false);
    } finally {
      spy.mockRestore();
    }

    expect(listHeaders().map((h) => h.handsPlayed)).toEqual([1]);
    expect(loadRecord('r1')?.header.handsPlayed).toBe(1);
  });
});
