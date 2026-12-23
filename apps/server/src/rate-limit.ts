/**
 * Lightweight per-isolate sliding-window rate limiter keyed by client IP.
 * Enforces a strict `maxKeys` cap (default 10,000) with expired-bucket sweeps
 * before FIFO eviction so high-cardinality IP floods cannot OOM an isolate or
 * evict actively rate-limited abusive IPs prematurely.
 */
export const DEFAULT_MAX_LIMITER_KEYS = 10_000;
const MAX_CLIENT_IP_LEN = 128;

export class SlidingWindowLimiter {
  private readonly buckets = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly maxKeys = DEFAULT_MAX_LIMITER_KEYS,
  ) {}

  check(key: string, now: number): { allowed: true } | { allowed: false; retryAfterSec: number } {
    const cutoff = now - this.windowMs;
    let timestamps = this.buckets.get(key);
    if (!timestamps) {
      if (this.buckets.size >= this.maxKeys) {
        this.sweepExpired(cutoff);
      }
      while (this.buckets.size >= this.maxKeys) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey === undefined) break;
        this.buckets.delete(oldestKey);
      }
      timestamps = [];
      this.buckets.set(key, timestamps);
    } else {
      // Prune expired timestamps from the front and refresh recency order so
      // active abusive keys are not evicted ahead of idle keys under flood.
      let keepIdx = 0;
      while (keepIdx < timestamps.length && timestamps[keepIdx]! <= cutoff) {
        keepIdx++;
      }
      if (keepIdx > 0) timestamps.splice(0, keepIdx);
      this.buckets.delete(key);
      this.buckets.set(key, timestamps);
    }

    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSec };
    }

    timestamps.push(now);
    return { allowed: true };
  }

  /** Number of tracked keys currently held in memory. */
  size(): number {
    return this.buckets.size;
  }

  reset(): void {
    this.buckets.clear();
  }

  private sweepExpired(cutoff: number): void {
    for (const [k, ts] of this.buckets) {
      if (ts.length === 0 || ts[ts.length - 1]! <= cutoff) {
        this.buckets.delete(k);
      }
    }
  }
}

export function clientIpOf(req: Request): string {
  const raw = req.headers.get('cf-connecting-ip')?.trim();
  if (!raw) return 'anonymous';
  return raw.length > MAX_CLIENT_IP_LEN ? raw.slice(0, MAX_CLIENT_IP_LEN) : raw;
}
