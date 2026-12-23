import { decodeCloudReplayPayloadResult } from './cloud';
import { type ImportResult, tryImportRecord } from './exportImport';
import type { ReplayRecord } from './types';

/** Maximum local `.json` replay file size accepted by file import (8 MiB). */
export const MAX_LOCAL_REPLAY_IMPORT_BYTES = 8 * 1024 * 1024;

export interface ReplayImportErrorMessages {
  emptyError?: string | undefined;
  tooLargeError?: string | undefined;
  corruptCompactError?: string | undefined;
}

export type LocalReplayImportFileResult =
  | { kind: 'ok'; record: ReplayRecord; filename: string }
  | { kind: 'cancelled' }
  | { kind: 'error'; error: string };

/** True when the runtime supports browser `<input type="file">` picking (web only). */
export function canPickLocalReplayFile(): boolean {
  return typeof document !== 'undefined';
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).byteLength;
  return text.length;
}

/** Validate a candidate replay JSON file size against `MAX_LOCAL_REPLAY_IMPORT_BYTES`. */
export function validateReplayImportFileSize(
  bytes: number,
  messages?: ReplayImportErrorMessages,
): { ok: true } | { ok: false; error: string } {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return { ok: false, error: messages?.emptyError ?? 'Selected replay file is empty.' };
  }
  if (bytes > MAX_LOCAL_REPLAY_IMPORT_BYTES) {
    const mb = Math.round(MAX_LOCAL_REPLAY_IMPORT_BYTES / (1024 * 1024));
    return {
      ok: false,
      error: messages?.tooLargeError ?? `Replay file exceeds the ${mb} MB import limit.`,
    };
  }
  return { ok: true };
}

/**
 * Validate size cap and import a replay JSON text payload (supporting both
 * legacy `'full'` envelopes and compact `'delta-v1'` cloud downloads) via
 * `tryImportRecord`.
 */
export function importReplayJsonText(
  text: string,
  quota: number,
  messages?: ReplayImportErrorMessages,
): ImportResult {
  const sizeCheck = validateReplayImportFileSize(utf8ByteLength(text), messages);
  if (!sizeCheck.ok) {
    return { kind: 'error', error: sizeCheck.error };
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (
      parsed !== null &&
      typeof parsed === 'object' &&
      (parsed as { encoding?: unknown }).encoding === 'delta-v1'
    ) {
      const decoded = decodeCloudReplayPayloadResult(parsed);
      if (!decoded.ok) {
        return {
          kind: 'error',
          error: messages?.corruptCompactError ?? decoded.error,
        };
      }
      return tryImportRecord(JSON.stringify({ version: 1, record: decoded.record }), quota);
    }
  } catch {
    // Fall through to `tryImportRecord` which reports the JSON parse error cleanly.
  }
  return tryImportRecord(text, quota);
}

/**
 * Open a browser file picker for `.json` replay files, enforce the 8 MiB cap,
 * validate and save via `tryImportRecord`, and resolve with the imported record.
 */
export function pickLocalReplayJsonFile(
  quota: number,
  messages?: ReplayImportErrorMessages,
): Promise<LocalReplayImportFileResult> {
  if (!canPickLocalReplayFile()) {
    return Promise.resolve({
      kind: 'error',
      error: 'File import is only available in a web browser.',
    });
  }

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.style.display = 'none';

    let settled = false;
    const finish = (result: LocalReplayImportFileResult) => {
      if (settled) return;
      settled = true;
      if (input.parentNode) {
        input.parentNode.removeChild(input);
      }
      resolve(result);
    };

    input.addEventListener('cancel', () => finish({ kind: 'cancelled' }));
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) {
        finish({ kind: 'cancelled' });
        return;
      }
      const sizeCheck = validateReplayImportFileSize(file.size, messages);
      if (!sizeCheck.ok) {
        finish({ kind: 'error', error: sizeCheck.error });
        return;
      }
      void file
        .text()
        .then((text) => {
          const imported = importReplayJsonText(text, quota, messages);
          if (imported.kind === 'ok') {
            finish({ kind: 'ok', record: imported.record, filename: file.name });
          } else {
            finish({ kind: 'error', error: imported.error });
          }
        })
        .catch(() => {
          finish({ kind: 'error', error: 'Could not read the selected replay file.' });
        });
    });

    document.body.appendChild(input);
    input.click();
  });
}
