import { dropReplayPlayerIds } from '@mahjong/protocol';
import { fromByteArray, toByteArray } from 'base64-js';
import { gzipSync, strFromU8, strToU8 } from 'fflate';
import { safeStorage } from '../safeStorage';
import { MAX_IMPORT_FRAMES, decodeCloudReplayPayloadResult } from './cloud';
import { serializeReplayEnvelope } from './exportFile';
import { gunzip } from './gunzip';
import { repairHeader } from './repairHeader';
import type { ReplayEnvelope, ReplayHeader, ReplayRecord } from './types';

/**
 * localStorage-backed replay persistence.
 *
 * One key per record (`mj.replay.v1.<id>`) plus an index key
 * (`mj.replay.v1.index`) holding the list of headers in
 * most-recent-first order. We split header from full record so the
 * library route can list ~50 entries without paying the cost of
 * deserialising every multi-megabyte frame array.
 *
 * Record payloads are the `.json` export of the replay (`exportFile.ts`),
 * gzip-compressed and base64-encoded (`mjgz2:...`) using pure-JS `fflate`
 * and `base64-js`, which work on both web and Expo native (Hermes +
 * `expo-sqlite/localStorage/install`). Two forms that older builds wrote
 * are still read: gzipped whole frames (`mjgz1:...`) and raw JSON.
 *
 * A browser gives the whole origin some 5 million characters. The replay
 * quota bounds how many replays share them, and `saveRecord` refuses one
 * that would crowd out everything else the app stores: it returns `false`
 * so the caller can tell the player to delete old replays.
 */

const INDEX_KEY = 'mj.replay.v1.index';
const RECORD_PREFIX = 'mj.replay.v1.';
const COMPRESSED_PREFIX = 'mjgz2:';
const WHOLE_FRAMES_PREFIX = 'mjgz1:';

/** What replays leave free for settings, statistics and the running solo match. */
const RESERVED_CHARS = 64 * 1024;
const RESERVE_KEY = 'mj.replay.v1.reserve';
const OPEN_KEY = 'mj.replay.v1.open';
const RESERVED_KEYS: ReadonlySet<string> = new Set([INDEX_KEY, RESERVE_KEY, OPEN_KEY]);

function isReservedRecordId(id: string): boolean {
  return RESERVED_KEYS.has(recordKey(String(id)));
}

function encodeEnvelope(record: ReplayRecord): string {
  const compressed = gzipSync(strToU8(serializeReplayEnvelope(record)));
  return `${COMPRESSED_PREFIX}${fromByteArray(compressed)}`;
}

function decodeEnvelope(raw: string): ReplayEnvelope | null {
  const prefix = [COMPRESSED_PREFIX, WHOLE_FRAMES_PREFIX].find((p) => raw.startsWith(p));
  const json = prefix ? strFromU8(gunzip(toByteArray(raw.slice(prefix.length)))) : raw;
  const parsed = JSON.parse(json) as Partial<ReplayEnvelope> & { encoding?: unknown };
  if (parsed.version !== 1 || !parsed.record || typeof parsed.record !== 'object') {
    return null;
  }
  if (parsed.encoding !== 'delta-v1') return parsed as ReplayEnvelope;
  const decoded = decodeCloudReplayPayloadResult(parsed, MAX_IMPORT_FRAMES);
  return decoded.ok ? { version: 1, record: decoded.record } : null;
}

interface Index {
  version: 1;
  headers: ReplayHeader[];
}

function readIndex(): Index {
  try {
    const raw = safeStorage.getItem(INDEX_KEY);
    if (!raw) return { version: 1, headers: [] };
    const parsed = JSON.parse(raw) as Partial<Index>;
    if (parsed.version !== 1 || !Array.isArray(parsed.headers)) {
      return { version: 1, headers: [] };
    }
    const headers = parsed.headers
      .filter((h) => typeof h === 'object' && h !== null)
      .map(repairHeader)
      // The id of a shared replay can name one of the library's own keys.
      .filter((h) => !isReservedRecordId(h.id));
    return { version: 1, headers };
  } catch {
    return { version: 1, headers: [] };
  }
}

function writeIndex(index: Index): boolean {
  return safeStorage.setItem(INDEX_KEY, JSON.stringify(index));
}

function recordKey(id: string): string {
  return `${RECORD_PREFIX}${id}`;
}

/**
 * Returns headers most-recent-first. Cheap — only reads the index, not
 * the frame blobs.
 */
export function listHeaders(): ReplayHeader[] {
  return readIndex().headers;
}

export function loadRecord(id: string): ReplayRecord | null {
  if (isReservedRecordId(id)) return null;
  try {
    const raw = safeStorage.getItem(recordKey(id));
    if (!raw) return null;
    const parsed = decodeEnvelope(raw);
    if (!parsed) return null;
    // Records saved by older builds carry player ids that must not be exported or shared.
    const header = repairHeader(dropReplayPlayerIds(parsed.record.header));
    return { ...parsed.record, header };
  } catch {
    return null;
  }
}

/** Whether everything else the app stores still has room to be written. */
function leavesReserve(): boolean {
  const free = safeStorage.setItem(RESERVE_KEY, ' '.repeat(RESERVED_CHARS));
  safeStorage.removeItem(RESERVE_KEY);
  return free;
}

/** Re-save the oldest replay an older build stored in a larger form. False when none is left. */
function shrinkOldReplay(): boolean {
  for (const { id } of readIndex().headers.reverse()) {
    const key = recordKey(id);
    const raw = safeStorage.getItem(key);
    if (!raw || raw.startsWith(COMPRESSED_PREFIX)) continue;
    const record = loadRecord(id);
    const smaller = record && encodeEnvelope(record);
    if (smaller && smaller.length < raw.length && safeStorage.setItem(key, smaller)) return true;
  }
  return false;
}

/** Try `write` until it succeeds, shrinking an old replay after each failure. */
function makeRoomFor(write: () => boolean): boolean {
  while (!write()) {
    if (!shrinkOldReplay()) return false;
  }
  return true;
}

/** Free up the reserve in a store that older builds filled to the brim. */
export function restoreReserve(): void {
  makeRoomFor(leavesReserve);
}

/**
 * Insert or update a record. On insert, prunes the oldest entries past
 * `quota`. Returns `false`, with the library as it was, when there is no
 * room for the replay so the caller can surface an error.
 */
export function saveRecord(record: ReplayRecord, quota: number): boolean {
  const id = String(record.header.id);
  if (isReservedRecordId(id)) return false;
  let payload: string;
  try {
    payload = encodeEnvelope(record);
  } catch {
    return false;
  }
  const headers = [record.header, ...readIndex().headers.filter((h) => h.id !== id)];
  const dropped = headers.splice(quota).map((h) => recordKey(h.id));
  const before = [recordKey(id), ...dropped, INDEX_KEY].map(
    (key) => [key, safeStorage.getItem(key)] as const,
  );
  for (const key of dropped) safeStorage.removeItem(key);
  const saved = makeRoomFor(
    () =>
      safeStorage.setItem(recordKey(id), payload) &&
      writeIndex({ version: 1, headers }) &&
      leavesReserve(),
  );
  if (saved) return true;
  for (const [key, value] of before) {
    if (value === null) safeStorage.removeItem(key);
    else safeStorage.setItem(key, value);
  }
  return false;
}

export function deleteRecord(id: string): void {
  if (isReservedRecordId(id)) return;
  safeStorage.removeItem(recordKey(id));
  const index = readIndex();
  const filtered = index.headers.filter((h) => h.id !== id);
  if (filtered.length !== index.headers.length) {
    writeIndex({ version: 1, headers: filtered });
  }
}

export function clearAll(): void {
  for (const h of readIndex().headers) safeStorage.removeItem(recordKey(h.id));
  writeIndex({ version: 1, headers: [] });
}

/**
 * Sum of payload bytes across stored records. Cheap-ish — reads each
 * record string but doesn't parse them. Used by the settings panel to
 * show "12.4 MB used" without an O(M) JSON.parse pass.
 */
export function approximateStorageBytes(): number {
  const index = readIndex();
  let total = 0;
  for (const h of index.headers) {
    const raw = safeStorage.getItem(recordKey(h.id));
    if (raw) total += raw.length;
  }
  return total;
}
