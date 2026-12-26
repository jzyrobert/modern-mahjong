import { safeStorage } from '../safeStorage';
import { repairHeader } from './repairHeader';
import type { ReplayHeader } from './types';

/**
 * Lightweight replay index and header persistence helpers.
 *
 * Split from `storage.ts` so routes that only display replay metadata
 * (such as `/` lobby stats) do not pull in `fflate`, `base64-js`,
 * `cloud.ts`, or `exportFile.ts`.
 */

export const INDEX_KEY = 'mj.replay.v1.index';
const RECORD_PREFIX = 'mj.replay.v1.';
export const RESERVE_KEY = 'mj.replay.v1.reserve';
const OPEN_KEY = 'mj.replay.v1.open';
const RESERVED_KEYS: ReadonlySet<string> = new Set([INDEX_KEY, RESERVE_KEY, OPEN_KEY]);

export interface ReplayIndex {
  version: 1;
  headers: ReplayHeader[];
}

export function recordKey(id: string): string {
  return `${RECORD_PREFIX}${id}`;
}

export function isReservedRecordId(id: string): boolean {
  return RESERVED_KEYS.has(recordKey(String(id)));
}

export function readIndex(): ReplayIndex {
  try {
    const raw = safeStorage.getItem(INDEX_KEY);
    if (!raw) return { version: 1, headers: [] };
    const parsed = JSON.parse(raw) as Partial<ReplayIndex>;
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

export function writeIndex(index: ReplayIndex): boolean {
  return safeStorage.setItem(INDEX_KEY, JSON.stringify(index));
}

/**
 * Returns headers most-recent-first. Cheap — only reads the index, not
 * the frame blobs.
 */
export function listHeaders(): ReplayHeader[] {
  return readIndex().headers;
}
