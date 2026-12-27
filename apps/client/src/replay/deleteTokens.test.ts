import { describe, expect, it } from 'vitest';
import {
  MAX_REPLAY_DELETE_TOKENS,
  type StorageLike,
  getReplayDeleteCopy,
  getReplayDeleteToken,
  listReplayDeleteTokens,
  removeReplayDeleteToken,
  saveReplayDeleteToken,
} from './deleteTokens';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe('replay/deleteTokens', () => {
  it('saves, retrieves, lists, and removes replay delete tokens cleanly', () => {
    const store = createMemoryStorage();
    expect(getReplayDeleteToken('AbCdEf1234', store)).toBeNull();

    expect(saveReplayDeleteToken('AbCdEf1234', 'tok_secret_1', store)).toBe(true);
    expect(saveReplayDeleteToken('ZyXwVu9876', 'tok_secret_2', store)).toBe(true);

    expect(getReplayDeleteToken('AbCdEf1234', store)).toBe('tok_secret_1');
    expect(listReplayDeleteTokens(store)).toEqual({
      AbCdEf1234: 'tok_secret_1',
      ZyXwVu9876: 'tok_secret_2',
    });

    // Updating an existing id refreshes its token without duplicating entries.
    expect(saveReplayDeleteToken('AbCdEf1234', 'tok_secret_1b', store)).toBe(true);
    expect(getReplayDeleteToken('AbCdEf1234', store)).toBe('tok_secret_1b');

    expect(removeReplayDeleteToken('AbCdEf1234', store)).toBe(true);
    expect(getReplayDeleteToken('AbCdEf1234', store)).toBeNull();
    expect(removeReplayDeleteToken('AbCdEf1234', store)).toBe(false);
  });

  it('evicts the oldest entries past the bounded LRU capacity of 200', () => {
    const store = createMemoryStorage();
    for (let i = 0; i < MAX_REPLAY_DELETE_TOKENS + 15; i++) {
      saveReplayDeleteToken(`id_${i}`, `tok_${i}`, store);
    }
    const snapshot = listReplayDeleteTokens(store);
    expect(Object.keys(snapshot)).toHaveLength(MAX_REPLAY_DELETE_TOKENS);
    expect(getReplayDeleteToken('id_0', store)).toBeNull();
    expect(getReplayDeleteToken('id_14', store)).toBeNull();
    expect(getReplayDeleteToken('id_15', store)).toBe('tok_15');
    expect(getReplayDeleteToken(`id_${MAX_REPLAY_DELETE_TOKENS + 14}`, store)).toBe(
      `tok_${MAX_REPLAY_DELETE_TOKENS + 14}`,
    );
  });

  it('handles throwing or corrupt storage safely without throwing', () => {
    const throwingStore: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    expect(saveReplayDeleteToken('AbCdEf1234', 'tok_1', throwingStore)).toBe(false);
    expect(getReplayDeleteToken('AbCdEf1234', throwingStore)).toBeNull();
    expect(listReplayDeleteTokens(throwingStore)).toEqual({});

    const corruptStore = createMemoryStorage();
    corruptStore.setItem('mj.replay.deleteTokens.v1', '{not-json');
    expect(listReplayDeleteTokens(corruptStore)).toEqual({});
    expect(saveReplayDeleteToken('AbCdEf1234', 'tok_recovered', corruptStore)).toBe(true);
    expect(getReplayDeleteToken('AbCdEf1234', corruptStore)).toBe('tok_recovered');
  });

  it('provides localized unshare copy for all 3 locales', () => {
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      const copy = getReplayDeleteCopy(locale);
      expect(copy.unshare.length).toBeGreaterThan(0);
      expect(copy.confirmUnshare.length).toBeGreaterThan(0);
      expect(copy.deletedNotice.length).toBeGreaterThan(0);
    }
  });
});
