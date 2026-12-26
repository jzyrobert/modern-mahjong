import { hasDangerousObjectKeys } from '@mahjong/protocol';
import * as Clipboard from 'expo-clipboard';
import { newRandomId } from '../identity';
import { MAX_IMPORT_FRAMES, decodeCloudReplayPayloadResult } from './cloud';
import { serializeReplayEnvelope } from './exportFile';
import { saveRecord } from './storage';
import type { ReplayEnvelope, ReplayRecord } from './types';

export { MAX_IMPORT_FRAMES };

/**
 * Copy a `ReplayRecord` to the clipboard as JSON. Returns the byte
 * length of the payload so the caller can show "Copied N KB" feedback.
 */
export async function exportRecordToClipboard(record: ReplayRecord): Promise<number> {
  const json = serializeReplayEnvelope(record);
  await Clipboard.setStringAsync(json);
  return json.length;
}

export type ImportResult = { kind: 'ok'; record: ReplayRecord } | { kind: 'error'; error: string };

/**
 * Try to parse the user's pasted JSON as a replay, in the `delta-v1` form or
 * with its frames in full. On success, assigns a fresh id (so duplicates
 * don't collide with anything already saved) and writes to storage.
 * Lightweight envelope validation only — engine state shape is enforced by
 * playback rendering.
 */
export function tryImportRecord(
  text: string,
  quota: number,
  corruptCompactError?: string,
): ImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { kind: 'error', error: `Not valid JSON: ${(e as Error).message}` };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { kind: 'error', error: 'Top level must be a JSON object' };
  }
  if ((parsed as { encoding?: unknown }).encoding === 'delta-v1') {
    const decoded = decodeCloudReplayPayloadResult(parsed, MAX_IMPORT_FRAMES);
    return decoded.ok
      ? saveImported(decoded.record, quota)
      : { kind: 'error', error: corruptCompactError ?? decoded.error };
  }
  if (hasDangerousObjectKeys(parsed)) {
    return { kind: 'error', error: 'Replay payload contains disallowed keys' };
  }
  const env = parsed as Partial<ReplayEnvelope>;
  if (env.version !== 1) {
    return { kind: 'error', error: `Unsupported replay version: ${String(env.version)}` };
  }
  const rec = env.record;
  if (!rec || typeof rec !== 'object') {
    return { kind: 'error', error: 'Missing `record` field' };
  }
  if (!Array.isArray(rec.frames) || rec.frames.length === 0) {
    return { kind: 'error', error: 'Replay has no frames' };
  }
  if (rec.frames.length > MAX_IMPORT_FRAMES) {
    return {
      kind: 'error',
      error: `Replay exceeds maximum frame count (${rec.frames.length} > ${MAX_IMPORT_FRAMES})`,
    };
  }
  if (!rec.header || typeof rec.header !== 'object') {
    return { kind: 'error', error: 'Missing `header`' };
  }
  if (!Array.isArray(rec.bookmarks)) {
    return { kind: 'error', error: 'Missing `bookmarks`' };
  }
  return saveImported(rec, quota);
}

function saveImported(rec: ReplayRecord, quota: number): ImportResult {
  // Re-id so an imported replay never collides with an existing one.
  const fresh: ReplayRecord = {
    ...rec,
    header: { ...rec.header, id: newRandomId() },
  };
  if (!saveRecord(fresh, quota)) {
    return { kind: 'error', error: 'Storage full — clear old replays first' };
  }
  return { kind: 'ok', record: fresh };
}
