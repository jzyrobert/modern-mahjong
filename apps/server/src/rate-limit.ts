/**
 * Lightweight per-isolate sliding-window rate limiter keyed by client IP.
 * Enforces a strict `maxKeys` cap (default 10,000) with expired-bucket sweeps
 * before LRU eviction so high-cardinality IP floods cannot OOM an isolate or
 * evict actively rate-limited abusive IPs prematurely.
 */
export const DEFAULT_MAX_LIMITER_KEYS = 10_000;
const MAX_CLIENT_IP_LEN = 128;

export class SlidingWindowLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;

  constructor(maxRequests: number, windowMs: number, maxKeys = DEFAULT_MAX_LIMITER_KEYS) {
    this.maxRequests =
      Number.isFinite(maxRequests) && maxRequests >= 1 ? Math.trunc(maxRequests) : 1;
    this.windowMs = Number.isFinite(windowMs) && windowMs >= 1 ? Math.trunc(windowMs) : 1;
    this.maxKeys = Number.isFinite(maxKeys) && maxKeys >= 1 ? Math.trunc(maxKeys) : 1;
  }

  check(key: string, now: number): { allowed: true } | { allowed: false; retryAfterSec: number } {
    const safeNow = Number.isFinite(now) ? now : Date.now();
    const cutoff = safeNow - this.windowMs;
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
      const oldest = timestamps[0] ?? safeNow;
      const maxRetrySec = Math.max(1, Math.ceil(this.windowMs / 1000));
      const rawRetrySec = Math.ceil((oldest + this.windowMs - safeNow) / 1000);
      const retryAfterSec = Math.min(maxRetrySec, Math.max(1, rawRetrySec));
      return { allowed: false, retryAfterSec };
    }

    // Preserve non-decreasing order even if the clock jumps backwards so
    // oldest/newest invariants and sweepExpired remain exact.
    if (timestamps.length === 0 || safeNow >= timestamps[timestamps.length - 1]!) {
      timestamps.push(safeNow);
    } else {
      let idx = timestamps.length - 1;
      while (idx > 0 && timestamps[idx - 1]! > safeNow) {
        idx--;
      }
      timestamps.splice(idx, 0, safeNow);
    }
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

/**
 * The key every limiter and dedup cache knows a client by: an IPv4 address, or an
 * IPv6 /64, because one subscriber can send from any address in theirs.
 */
export function clientIpOf(req: Request): string {
  const ip = req.headers.get('cf-connecting-ip')?.trim().slice(0, MAX_CLIENT_IP_LEN);
  if (!ip) return 'anonymous';
  const isIpv6 = ip.includes(':') && !ip.includes('.'); // `::ffff:203.0.113.9` is an IPv4 client
  if (!isIpv6) return ip;
  const [head = '', tail = ''] = ip.split('::');
  const groups = head.split(':').filter(Boolean);
  const rest = tail.split(':').filter(Boolean);
  while (groups.length + rest.length < 8) groups.push('0');
  return `${[...groups, ...rest].slice(0, 4).join(':')}::/64`;
}
