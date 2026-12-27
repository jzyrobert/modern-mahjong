import { copyText } from '../copyText';
import { newRandomId } from '../identity';
import { decodeCloudReplayPayloadResult, MAX_IMPORT_FRAMES, utf8ByteLength } from './cloud';
import { serializeReplayEnvelope } from './exportFile';
import { saveRecord } from './storage';
import type { ReplayRecord } from './types';

export { MAX_IMPORT_FRAMES };

/**
 * Report the copied byte count, or return the same serialized JSON so
 * someone without clipboard permission can still select and copy it.
 */
export async function exportRecordToClipboard(
  record: ReplayRecord,
): Promise<{ copied: true; bytes: number } | { copied: false; json: string }> {
  const json = serializeReplayEnvelope(record);
  if (!(await copyText(json))) return { copied: false, json };
  return { copied: true, bytes: utf8ByteLength(json) };
}

export type ImportResult = { kind: 'ok'; record: ReplayRecord } | { kind: 'error'; error: string };

/**
 * Try to parse the user's pasted JSON as a replay, in the `delta-v1` form or
 * with its frames in full. Both formats go through
 * `decodeCloudReplayPayloadResult` so headers, frames, bounds, and disallowed
 * keys are validated before anything touches storage. On success, assigns a
 * fresh id (so duplicates don't collide with anything already saved) and
 * writes to storage.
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
  const env = parsed as { version?: unknown; encoding?: unknown };
  const isDelta = env.encoding === 'delta-v1';
  if (!isDelta && env.version !== 1) {
    return { kind: 'error', error: `Unsupported replay version: ${String(env.version)}` };
  }
  const decoded = decodeCloudReplayPayloadResult(parsed, MAX_IMPORT_FRAMES);
  if (!decoded.ok) {
    return {
      kind: 'error',
      error: isDelta ? (corruptCompactError ?? decoded.error) : decoded.error,
    };
  }
  return saveImported(decoded.record, quota);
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
