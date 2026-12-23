import type { Locale } from '../i18n';

const STORAGE_KEY = 'mj.replay.deleteTokens.v1';
export const MAX_REPLAY_DELETE_TOKENS = 200;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

type TokenEntry = [id: string, token: string];

function resolveStorage(custom?: StorageLike): StorageLike | null {
  if (custom) return custom;
  try {
    if (
      typeof globalThis !== 'undefined' &&
      'localStorage' in globalThis &&
      globalThis.localStorage
    ) {
      return globalThis.localStorage;
    }
  } catch {
    // Restricted privacy mode / SSR without localStorage
  }
  return null;
}

function readEntries(storage: StorageLike | null): TokenEntry[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const entries: TokenEntry[] = [];
    for (const item of parsed) {
      if (
        Array.isArray(item) &&
        item.length === 2 &&
        typeof item[0] === 'string' &&
        typeof item[1] === 'string' &&
        item[0].length > 0 &&
        item[1].length > 0
      ) {
        entries.push([item[0], item[1]]);
      }
    }
    return entries;
  } catch {
    return [];
  }
}

function writeEntries(storage: StorageLike | null, entries: readonly TokenEntry[]): boolean {
  if (!storage) return false;
  try {
    const trimmed =
      entries.length > MAX_REPLAY_DELETE_TOKENS
        ? entries.slice(entries.length - MAX_REPLAY_DELETE_TOKENS)
        : entries;
    storage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    return true;
  } catch {
    return false;
  }
}

/**
 * Persist a one-time cloud replay `deleteToken` keyed by `replayId` inside a
 * bounded LRU store (`MAX_REPLAY_DELETE_TOKENS` = 200). Safe in SSR/private mode.
 */
export function saveReplayDeleteToken(
  id: string,
  deleteToken: string,
  customStorage?: StorageLike,
): boolean {
  const cleanId = id.trim();
  const cleanToken = deleteToken.trim();
  if (!cleanId || !cleanToken) return false;
  const storage = resolveStorage(customStorage);
  if (!storage) return false;
  const filtered = readEntries(storage).filter(([existingId]) => existingId !== cleanId);
  filtered.push([cleanId, cleanToken]);
  return writeEntries(storage, filtered);
}

/** Retrieve the stored deletion token for `replayId`, or `null` if unavailable. */
export function getReplayDeleteToken(id: string, customStorage?: StorageLike): string | null {
  const cleanId = id.trim();
  if (!cleanId) return null;
  const storage = resolveStorage(customStorage);
  if (!storage) return null;
  const entries = readEntries(storage);
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i]![0] === cleanId) return entries[i]![1];
  }
  return null;
}

/** Remove the stored deletion token for `replayId`. */
export function removeReplayDeleteToken(id: string, customStorage?: StorageLike): boolean {
  const cleanId = id.trim();
  if (!cleanId) return false;
  const storage = resolveStorage(customStorage);
  if (!storage) return false;
  const entries = readEntries(storage);
  const next = entries.filter(([existingId]) => existingId !== cleanId);
  if (next.length === entries.length) return false;
  return writeEntries(storage, next);
}

/** Return a plain `replayId -> deleteToken` snapshot map for rendering community rows. */
export function listReplayDeleteTokens(customStorage?: StorageLike): Record<string, string> {
  const storage = resolveStorage(customStorage);
  const out: Record<string, string> = {};
  for (const [id, token] of readEntries(storage)) {
    out[id] = token;
  }
  return out;
}

export interface ReplayDeleteCopy {
  unshare: string;
  confirmUnshare: string;
  unsharing: string;
  cancel: string;
  deletedNotice: string;
}

const DELETE_COPY: Record<Locale, ReplayDeleteCopy> = {
  en: {
    unshare: 'Unshare',
    confirmUnshare: 'Confirm unshare?',
    unsharing: 'Unsharing…',
    cancel: 'Cancel',
    deletedNotice: 'Shared replay removed.',
  },
  'zh-HK': {
    unshare: '取消分享',
    confirmUnshare: '確認取消分享？',
    unsharing: '移除中…',
    cancel: '取消',
    deletedNotice: '已移除分享回放。',
  },
  'zh-Hans': {
    unshare: '取消分享',
    confirmUnshare: '确认取消分享？',
    unsharing: '移除中…',
    cancel: '取消',
    deletedNotice: '已移除分享回放。',
  },
};

export function getReplayDeleteCopy(locale: Locale): ReplayDeleteCopy {
  return DELETE_COPY[locale];
}
