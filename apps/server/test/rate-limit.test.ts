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

    const reqWhitespace = new Request('https://worker.test/health', {
      headers: { 'cf-connecting-ip': '    \t  ' },
    });
    expect(clientIpOf(reqWhitespace)).toBe('anonymous');
  });

  it('identifies an IPv6 client by its /64 network and an IPv4 client by its address', () => {
    const keyOf = (ip: string) =>
      clientIpOf(new Request('https://worker.test/', { headers: { 'cf-connecting-ip': ip } }));
    const home = keyOf('2001:db8:1:2:aaaa:bbbb:cccc:dddd');
    for (const sameNetwork of ['2001:db8:1:2::', '2001:db8:1:2::1', '2001:db8:1:2:3:4:5:6']) {
      expect(keyOf(sameNetwork), sameNetwork).toBe(home);
    }
    const others = ['2001:db8:1:3::1', '2001:db8:1::2', '2001:db8::1:2:3:4', '::1', '1::'];
    expect(new Set([home, ...others.map(keyOf)]).size).toBe(others.length + 1);

    expect(keyOf('203.0.113.9')).toBe('203.0.113.9');
    expect(keyOf('::ffff:203.0.113.9')).not.toBe(keyOf('::ffff:203.0.113.10'));
  });

  it('uses LRU eviction among non-expired buckets when at maxKeys capacity', () => {
    const limiter = new SlidingWindowLimiter(2, 60_000, 3);

    // Fill capacity with a, b, c at t=1_000.
    expect(limiter.check('ip-a', 1_000).allowed).toBe(true);
    expect(limiter.check('ip-b', 1_000).allowed).toBe(true);
    expect(limiter.check('ip-c', 1_000).allowed).toBe(true);
    expect(limiter.size()).toBe(3);

    // Touch ip-a again at t=2_000 so ip-a becomes most-recently-used and hits its limit;
    // ip-b is now the least-recently-used key.
    expect(limiter.check('ip-a', 2_000).allowed).toBe(true);
    expect(limiter.check('ip-a', 2_500).allowed).toBe(false);

    // Arriving ip-d evicts least-recently-used ip-b, preserving active abuser ip-a.
    expect(limiter.check('ip-d', 3_000).allowed).toBe(true);
    expect(limiter.size()).toBe(3);

    expect(limiter.check('ip-a', 3_100).allowed).toBe(false);
    // ip-b was evicted so it gets a fresh 2-request window (not blocked on its 2nd call).
    expect(limiter.check('ip-b', 3_200).allowed).toBe(true);
    expect(limiter.check('ip-b', 3_200).allowed).toBe(true);
  });

  it('enforces exact window boundary expiry and ceiling Retry-After rounding', () => {
    const limiter = new SlidingWindowLimiter(1, 60_000, 10);
    expect(limiter.check('client', 10_000).allowed).toBe(true);

    // Immediately at t=10_000 -> 60_000ms remaining -> 60s.
    const r0 = limiter.check('client', 10_000);
    expect(r0).toEqual({ allowed: false, retryAfterSec: 60 });

    // At t=68_999 -> 1_001ms remaining -> ceil(1.001) = 2s.
    const r2 = limiter.check('client', 68_999);
    expect(r2).toEqual({ allowed: false, retryAfterSec: 2 });

    // At t=69_000 -> 1_000ms remaining -> ceil(1.000) = 1s.
    const r1Exact = limiter.check('client', 69_000);
    expect(r1Exact).toEqual({ allowed: false, retryAfterSec: 1 });

    // At t=69_999 -> 1ms remaining -> ceil(0.001) = 1s.
    const r1Ms = limiter.check('client', 69_999);
    expect(r1Ms).toEqual({ allowed: false, retryAfterSec: 1 });

    // Exact boundary t=70_000 -> oldest (10_000) <= cutoff (10_000) -> expires cleanly!
    expect(limiter.check('client', 70_000)).toEqual({ allowed: true });
  });

  it('handles zero, negative, non-finite, and backwards-jumping timestamps safely', () => {
    // Zero and negative timestamps.
    const negLimiter = new SlidingWindowLimiter(2, 10_000, 10);
    expect(negLimiter.check('neg', -5_000)).toEqual({ allowed: true });
    expect(negLimiter.check('neg', 0)).toEqual({ allowed: true });
    const negBlocked = negLimiter.check('neg', 0);
    expect(negBlocked).toEqual({ allowed: false, retryAfterSec: 5 });
    expect(negLimiter.check('neg', 5_000)).toEqual({ allowed: true });

    // Non-finite timestamps (NaN / Infinity) fall back cleanly without NaN retryAfterSec.
    const nanLimiter = new SlidingWindowLimiter(1, 10_000, 10);
    expect(nanLimiter.check('nan', Number.NaN)).toEqual({ allowed: true });
    const nanBlocked = nanLimiter.check('nan', Number.POSITIVE_INFINITY);
    expect(nanBlocked.allowed).toBe(false);
    if (!nanBlocked.allowed) {
      expect(Number.isFinite(nanBlocked.retryAfterSec)).toBe(true);
      expect(nanBlocked.retryAfterSec).toBeGreaterThanOrEqual(1);
      expect(nanBlocked.retryAfterSec).toBeLessThanOrEqual(10);
    }

    // Backwards clock jump preserves sorted timestamps, enforces limit, clamps Retry-After,
    // and keeps sweepExpired accurate when capacity is full.
    const skewLimiter = new SlidingWindowLimiter(2, 10_000, 2);
    expect(skewLimiter.check('skew', 20_000)).toEqual({ allowed: true });
    // Clock jumps backwards by 4s; still allowed as 2nd request and inserted in sorted order [16_000, 20_000].
    expect(skewLimiter.check('skew', 16_000)).toEqual({ allowed: true });
    // Clock jumps further backwards to 5_000 -> blocked with retryAfterSec clamped to windowMs/1000 (10s).
    const skewBlocked = skewLimiter.check('skew', 5_000);
    expect(skewBlocked).toEqual({ allowed: false, retryAfterSec: 10 });

    // Fill second slot with an old key and trigger sweepExpired at t=27_000:
    // 'skew' has newest timestamp 20_000 (> cutoff 17_000), so it MUST NOT be swept prematurely!
    expect(skewLimiter.check('old', 10_000)).toEqual({ allowed: true });
    expect(skewLimiter.check('new', 27_000)).toEqual({ allowed: true });
    // At t=27_000, 'skew' expired its 16_000 entry, leaving [20_000], so 1 request is allowed and the next blocks.
    expect(skewLimiter.check('skew', 27_000)).toEqual({ allowed: true });
    expect(skewLimiter.check('skew', 27_000).allowed).toBe(false);
  });

  it('normalizes invalid constructor bounds and isolates independent IPs across reset()', () => {
    const clamped = new SlidingWindowLimiter(0, -100, 0);
    expect(clamped.check('a', 1_000)).toEqual({ allowed: true });
    expect(clamped.check('a', 1_000)).toEqual({ allowed: false, retryAfterSec: 1 });
    expect(clamped.check('b', 1_000)).toEqual({ allowed: true });
    expect(clamped.size()).toBe(1);

    clamped.reset();
    expect(clamped.size()).toBe(0);
    expect(clamped.check('a', 1_000)).toEqual({ allowed: true });
  });
});
