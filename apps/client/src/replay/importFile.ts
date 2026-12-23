import { type ImportResult, tryImportRecord } from './exportImport';
import type { ReplayRecord } from './types';

/** Maximum local `.json` replay file size accepted by file import (512 KiB). */
export const MAX_LOCAL_REPLAY_IMPORT_BYTES = 512 * 1024;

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
): { ok: true } | { ok: false; error: string } {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return { ok: false, error: 'Selected replay file is empty.' };
  }
  if (bytes > MAX_LOCAL_REPLAY_IMPORT_BYTES) {
    return {
      ok: false,
      error: `Replay file exceeds the ${Math.round(MAX_LOCAL_REPLAY_IMPORT_BYTES / 1024)} KB import limit.`,
    };
  }
  return { ok: true };
}

/** Validate size cap and import a replay JSON text payload via `tryImportRecord`. */
export function importReplayJsonText(text: string, quota: number): ImportResult {
  const sizeCheck = validateReplayImportFileSize(utf8ByteLength(text));
  if (!sizeCheck.ok) {
    return { kind: 'error', error: sizeCheck.error };
  }
  return tryImportRecord(text, quota);
}

/**
 * Open a browser file picker for `.json` replay files, enforce the 512 KiB cap,
 * validate and save via `tryImportRecord`, and resolve with the imported record.
 */
export function pickLocalReplayJsonFile(quota: number): Promise<LocalReplayImportFileResult> {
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
      const sizeCheck = validateReplayImportFileSize(file.size);
      if (!sizeCheck.ok) {
        finish({ kind: 'error', error: sizeCheck.error });
        return;
      }
      void file
        .text()
        .then((text) => {
          const imported = importReplayJsonText(text, quota);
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
