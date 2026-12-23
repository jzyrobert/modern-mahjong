import type { ReplayEnvelope, ReplayRecord } from './types';

/**
 * Build a portable `.json` filename for a locally saved replay.
 */
export function replayFilename(record: ReplayRecord): string {
  const safeId = record.header.id.replace(/[^A-Za-z0-9_-]/g, '') || 'match';
  return `mahjong-replay-${safeId}.json`;
}

/**
 * Serialize a `ReplayRecord` into the canonical version-1 `ReplayEnvelope` JSON string.
 */
export function serializeReplayEnvelope(record: ReplayRecord): string {
  return JSON.stringify({ version: 1, record } satisfies ReplayEnvelope);
}

/**
 * True when the runtime supports browser Blob file downloads (web only; gracefully
 * returns `false` on React Native / SSR).
 */
export function canDownloadLocalReplay(): boolean {
  return (
    typeof document !== 'undefined' &&
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  );
}

export type LocalReplayDownloadResult =
  | { ok: true; filename: string; bytes: number }
  | { ok: false };

/**
 * Download a locally saved `ReplayRecord` directly as `mahjong-replay-<id>.json`
 * via a transient Blob anchor element. Returns `{ ok: false }` cleanly when Blob
 * downloads are unavailable (e.g. React Native).
 */
export function downloadLocalReplayJson(record: ReplayRecord): LocalReplayDownloadResult {
  if (!canDownloadLocalReplay()) return { ok: false };
  const json = serializeReplayEnvelope(record);
  const filename = replayFilename(record);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    document.body.removeChild(a);
    if (typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  }
  return { ok: true, filename, bytes: json.length };
}
