import { dropReplayPlayerIds } from '@mahjong/protocol';
import { fromByteArray, toByteArray } from 'base64-js';
import { Gunzip, gzipSync, strFromU8, strToU8 } from 'fflate';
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
 * Record payloads are gzip-compressed and base64-encoded (`mjgz1:...`)
 * using pure-JS `fflate` and `base64-js` so both web and Expo native
 * (Hermes + `expo-sqlite/localStorage/install`) stay well under web's
 * ~5–10 MB origin cap without Node-only APIs. Legacy raw JSON envelopes
 * are still read transparently.
 *
 * Quota errors surface via `saveRecord` returning `false` so the caller
 * can show the user a "storage full — clear old replays" toast.
 * Quota-based pruning keeps the total bounded so steady-state usage
 * doesn't drift over.
 */

const INDEX_KEY = 'mj.replay.v1.index';
const RECORD_PREFIX = 'mj.replay.v1.';
const COMPRESSED_PREFIX = 'mjgz1:';

function gunzipStreamed(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 18) {
    throw new Error('Truncated gzip stream');
  }
  const chunks: Uint8Array[] = [];
  let totalLen = 0;
  let finalSeen = false;
  const gunzip = new Gunzip((chunk, final) => {
    if (chunk.length > 0) {
      chunks.push(chunk);
      totalLen += chunk.length;
    }
    if (final) {
      finalSeen = true;
    }
  });
  gunzip.push(bytes, true);
  if (!finalSeen) {
    throw new Error('Truncated gzip stream');
  }
  const expectedIsize = new DataView(
    bytes.buffer,
    bytes.byteOffset + bytes.length - 4,
    4,
  ).getUint32(0, true);
  if (totalLen >>> 0 !== expectedIsize) {
    throw new Error('Gzip size mismatch');
  }
  if (chunks.length === 1) {
    return chunks[0]!;
  }
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function encodeEnvelope(envelope: ReplayEnvelope): string {
  const json = JSON.stringify(envelope);
  const compressed = gzipSync(strToU8(json));
  return `${COMPRESSED_PREFIX}${fromByteArray(compressed)}`;
}

function decodeEnvelope(raw: string): ReplayEnvelope | null {
  const json = raw.startsWith(COMPRESSED_PREFIX)
    ? strFromU8(gunzipStreamed(toByteArray(raw.slice(COMPRESSED_PREFIX.length))))
    : raw;
  const parsed = JSON.parse(json) as Partial<ReplayEnvelope>;
  if (parsed.version !== 1 || !parsed.record || typeof parsed.record !== 'object') {
    return null;
  }
  return parsed as ReplayEnvelope;
}

interface Index {
  version: 1;
  headers: ReplayHeader[];
}

function readIndex(): Index {
  if (typeof localStorage === 'undefined') return { version: 1, headers: [] };
  try {
    const raw = localStorage.getItem(INDEX_KEY);
    if (!raw) return { version: 1, headers: [] };
    const parsed = JSON.parse(raw) as Partial<Index>;
    if (parsed.version !== 1 || !Array.isArray(parsed.headers)) {
      return { version: 1, headers: [] };
    }
    return parsed as Index;
  } catch {
    return { version: 1, headers: [] };
  }
}

function writeIndex(index: Index): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(index));
    return true;
  } catch {
    return false;
  }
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
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(recordKey(id));
    if (!raw) return null;
    const parsed = decodeEnvelope(raw);
    // Records saved by older builds carry player ids that must not be exported or shared.
    return parsed ? { ...parsed.record, header: dropReplayPlayerIds(parsed.record.header) } : null;
  } catch {
    return null;
  }
}

/**
 * Insert or update a record. On insert, prunes the oldest entries past
 * `quota`. Returns `false` when localStorage rejected the write
 * (typically web quota exceeded) so the caller can surface an error.
 */
export function saveRecord(record: ReplayRecord, quota: number): boolean {
  if (typeof localStorage === 'undefined') return false;
  const envelope: ReplayEnvelope = { version: 1, record };
  let payload: string;
  try {
    payload = encodeEnvelope(envelope);
  } catch {
    return false;
  }
  const index = readIndex();
  const key = recordKey(record.header.id);
  let previousPayload: string | null;
  try {
    previousPayload = localStorage.getItem(key);
    localStorage.setItem(key, payload);
  } catch {
    return false;
  }
  const filtered = index.headers.filter((h) => h.id !== record.header.id);
  filtered.unshift(record.header);
  // Quota prune: drop oldest beyond the cap.
  let pruned = filtered;
  let toDrop: ReplayHeader[] = [];
  if (filtered.length > quota) {
    pruned = filtered.slice(0, quota);
    toDrop = filtered.slice(quota);
  }
  if (!writeIndex({ version: 1, headers: pruned })) {
    try {
      if (previousPayload !== null) {
        localStorage.setItem(key, previousPayload);
      } else {
        localStorage.removeItem(key);
      }
    } catch {
      /* best-effort rollback */
    }
    return false;
  }
  for (const drop of toDrop) {
    try {
      localStorage.removeItem(recordKey(drop.id));
    } catch {
      /* silent — best-effort cleanup */
    }
  }
  return true;
}

export function deleteRecord(id: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(recordKey(id));
  } catch {
    /* silent */
  }
  const index = readIndex();
  const filtered = index.headers.filter((h) => h.id !== id);
  if (filtered.length !== index.headers.length) {
    writeIndex({ version: 1, headers: filtered });
  }
}

export function clearAll(): void {
  if (typeof localStorage === 'undefined') return;
  const index = readIndex();
  for (const h of index.headers) {
    try {
      localStorage.removeItem(recordKey(h.id));
    } catch {
      /* silent */
    }
  }
  writeIndex({ version: 1, headers: [] });
}

/**
 * Sum of payload bytes across stored records. Cheap-ish — reads each
 * record string but doesn't parse them. Used by the settings panel to
 * show "12.4 MB used" without an O(M) JSON.parse pass.
 */
export function approximateStorageBytes(): number {
  if (typeof localStorage === 'undefined') return 0;
  const index = readIndex();
  let total = 0;
  for (const h of index.headers) {
    const raw = localStorage.getItem(recordKey(h.id));
    if (raw) total += raw.length;
  }
  return total;
}
