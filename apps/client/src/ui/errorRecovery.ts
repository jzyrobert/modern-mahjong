import { clearSoloSnapshot } from '../state/solo-persist';

const CACHE_KEYS_TO_CLEAR = ['mj.settings.v1', 'mj.activeMatch.solo.v1'] as const;

/**
 * Wipe persisted client cache keys that can cause a broken boot or
 * unrecoverable render state (saved settings, solo match snapshot),
 * leaving the user's device identity and saved replays intact.
 */
export function resetClientLocalCache(): void {
  clearSoloSnapshot();
  if (typeof localStorage === 'undefined') return;
  for (const key of CACHE_KEYS_TO_CLEAR) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* storage unavailable — silent skip */
    }
  }
}

/** Sanitise an arbitrary thrown value into a readable one-line message. */
export function formatRecoveryError(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  if (typeof error === 'string' && error.trim().length > 0) {
    return error.trim();
  }
  return 'An unexpected client error interrupted rendering.';
}
