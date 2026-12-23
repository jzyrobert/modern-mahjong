import { describe, expect, it } from 'vitest';
import { DEFAULT_MAX_LIMITER_KEYS, SlidingWindowLimiter, clientIpOf } from '../src/rate-limit.js';

describe('SlidingWindowLimiter — memory bounds & expired sweep', () => {
  it('defaults to 10,000 maxKeys and enforces strict cap under high-cardinality IP floods', () => {
    expect(DEFAULT_MAX_LIMITER_KEYS).toBe(10_000);

    const limiter = new SlidingWindowLimiter(5, 60_000, 100);
    for (let i = 0; i < 250; i++) {
      expect(limiter.check(`10.0.${Math.floor(i / 256)}.${i % 256}`, 1_000).allowed).toBe(true);
    }
    expect(limiter.size()).toBeLessThanOrEqual(100);
  });

  it('sweeps expired buckets before FIFO eviction so active abusive IPs stay rate-limited', () => {
    const limiter = new SlidingWindowLimiter(2, 10_000, 5);
    let now = 10_000;

    // Seed 4 idle IPs at t=10_000 that will expire by t=25_000.
    for (let i = 0; i < 4; i++) {
      expect(limiter.check(`idle-${i}`, now).allowed).toBe(true);
    }

    // Active abusive IP hits its limit at t=24_000 (still active at t=25_000).
    now = 24_000;
    expect(limiter.check('abuser', now).allowed).toBe(true);
    expect(limiter.check('abuser', now).allowed).toBe(true);
    expect(limiter.check('abuser', now).allowed).toBe(false);
    expect(limiter.size()).toBe(5);

    // At t=25_000, new IPs arrive -> expired `idle-*` buckets are swept first, preserving `abuser`.
    now = 25_000;
    expect(limiter.check('fresh-1', now).allowed).toBe(true);
    expect(limiter.check('fresh-2', now).allowed).toBe(true);
    expect(limiter.size()).toBe(3);

    const stillBlocked = limiter.check('abuser', now);
    expect(stillBlocked.allowed).toBe(false);
    if (!stillBlocked.allowed) {
      expect(stillBlocked.retryAfterSec).toBeGreaterThanOrEqual(1);
    }
  });

  it('trims and clamps oversized cf-connecting-ip headers', () => {
    const reqAnon = new Request('https://worker.test/health');
    expect(clientIpOf(reqAnon)).toBe('anonymous');

    const reqTrim = new Request('https://worker.test/health', {
      headers: { 'cf-connecting-ip': '  203.0.113.9  ' },
    });
    expect(clientIpOf(reqTrim)).toBe('203.0.113.9');

    const reqHuge = new Request('https://worker.test/health', {
      headers: { 'cf-connecting-ip': 'a'.repeat(500) },
    });
    expect(clientIpOf(reqHuge)).toHaveLength(128);
  });
});
