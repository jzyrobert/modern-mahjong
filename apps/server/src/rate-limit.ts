/**
 * Lightweight per-isolate sliding-window rate limiter keyed by client IP.
 * Bounds map size so an attacker spraying distinct IPs cannot leak memory.
 */
export class SlidingWindowLimiter {
  private readonly buckets = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly maxKeys = 1024,
  ) {}

  check(key: string, now: number): { allowed: true } | { allowed: false; retryAfterSec: number } {
    const cutoff = now - this.windowMs;
    let timestamps = this.buckets.get(key);
    if (!timestamps) {
      if (this.buckets.size >= this.maxKeys) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey !== undefined) this.buckets.delete(oldestKey);
      }
      timestamps = [];
      this.buckets.set(key, timestamps);
    } else {
      // Prune expired timestamps from the front.
      let keepIdx = 0;
      while (keepIdx < timestamps.length && timestamps[keepIdx]! <= cutoff) {
        keepIdx++;
      }
      if (keepIdx > 0) timestamps.splice(0, keepIdx);
    }

    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSec };
    }

    timestamps.push(now);
    return { allowed: true };
  }

  reset(): void {
    this.buckets.clear();
  }
}

export function clientIpOf(req: Request): string {
  return req.headers.get('cf-connecting-ip')?.trim() || 'anonymous';
}
