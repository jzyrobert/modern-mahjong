import { validateCompactFrameStream } from '@mahjong/game-logic';
import {
  buildRawReplayDownloadUrl,
  type CompactCloudReplayPayload,
  encodeCloudReplayPayload,
  MAX_IMPORT_FRAMES,
} from './cloud';
import type { ReplayEnvelope, ReplayRecord } from './types';

/**
 * Build a portable `.json` filename for a locally saved replay.
 */
export function replayFilename(record: ReplayRecord): string {
  const safeId = record.header.id.replace(/[^A-Za-z0-9_-]/g, '') || 'match';
  return `mahjong-replay-${safeId}.json`;
}

/**
 * Serialize a `ReplayRecord` as portable JSON, in the lossless `delta-v1` form of a
 * downloaded cloud replay: every frame in full would come to 10 MB or more for
 * a four-wind match. A replay the codec can't hold, such as one from before the
 * engine tracked draws, keeps its frames in full.
 */
export function serializeReplayEnvelope(record: ReplayRecord): string {
  return JSON.stringify(
    compactEnvelope(record) ?? ({ version: 1, record } satisfies ReplayEnvelope),
  );
}

/** Null when the replay could not be read back from this form. */
function compactEnvelope(record: ReplayRecord): CompactCloudReplayPayload | null {
  if (record.frames.length === 0 || record.frames.length > MAX_IMPORT_FRAMES) return null;
  try {
    const payload = encodeCloudReplayPayload(record);
    const { stream, meta } = payload.compactFrames;
    if (meta.length !== record.frames.length) return null;
    if (!validateCompactFrameStream(stream, { maxFrames: MAX_IMPORT_FRAMES }).ok) return null;
    // The player's own copy keeps its whole header, unlike one that is shared.
    return { ...payload, record: { ...payload.record, header: record.header } };
  } catch {
    return null;
  }
}

/**
 * True when the runtime supports browser Blob file downloads (web only; gracefully
 * returns `false` on React Native / SSR).
 */
export function canDownloadReplay(): boolean {
  return (
    typeof document !== 'undefined' &&
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  );
}

export type LocalReplayDownloadResult =
  { ok: true; filename: string; bytes: number } | { ok: false };

/**
 * Download a locally saved `ReplayRecord` directly as `mahjong-replay-<id>.json`
 * via a transient Blob anchor element. Returns `{ ok: false }` cleanly when Blob
 * downloads are unavailable (e.g. React Native).
 */
export function downloadLocalReplayJson(record: ReplayRecord): LocalReplayDownloadResult {
  if (!canDownloadReplay()) return { ok: false };
  const json = serializeReplayEnvelope(record);
  const filename = replayFilename(record);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  saveReplayFile(blob, filename);
  return { ok: true, filename, bytes: blob.size };
}

/** Read the server's original file without re-encoding the record. A direct
 * link to the API could navigate away from playback or save a JSON error. */
export async function downloadSharedReplayJson(serverUrl: string, id: string): Promise<boolean> {
  const url = buildRawReplayDownloadUrl(serverUrl, id);
  if (!url || !canDownloadReplay()) return false;
  try {
    const response = await fetch(url);
    if (!response.ok) return false;
    const blob = await response.blob();
    if (!blob.size || blob.type.split(';')[0]?.trim().toLowerCase() !== 'application/json')
      return false;
    saveReplayFile(blob, `mahjong-replay-${id.trim()}.json`);
    return true;
  } catch {
    return false;
  }
}

function saveReplayFile(blob: Blob, filename: string): void {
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
      // Let the browser start reading the download before releasing its URL.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
}
