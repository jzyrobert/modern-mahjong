/**
 * Exponential backoff with symmetric jitter and a hard retry ceiling for
 * online / LAN WebSocket reconnection. Prevents tight reconnect loops
 * when the network is offline or a LAN host is unreachable.
 */
export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_MAX_MS = 30_000;
export const BACKOFF_MAX_RETRIES = 6;
export const BACKOFF_JITTER_RATIO = 0.25;

/**
 * Compute delay in milliseconds for a 0-based retry attempt.
 *   attempt 0 → ~1s, 1 → ~2s, 2 → ~4s, 3 → ~8s, 4 → ~16s, 5 → ~30s
 * Applies symmetric ±25% jitter using `rng` (in [0, 1)) so clients
 * reconnecting after a server restart don't stampede in lockstep.
 */
export function computeBackoffMs(attempt: number, rng: () => number = Math.random): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const raw = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** safeAttempt);
  const sample = Math.min(1, Math.max(0, rng()));
  const factor = 1 + (sample * 2 - 1) * BACKOFF_JITTER_RATIO;
  return Math.max(0, Math.round(raw * factor));
}

/** True while another automatic retry is permitted under the cap. */
export function shouldRetry(attempt: number, maxRetries = BACKOFF_MAX_RETRIES): boolean {
  return attempt >= 0 && attempt < maxRetries;
}
