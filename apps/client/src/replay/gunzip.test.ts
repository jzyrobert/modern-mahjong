import { gzipSync } from 'fflate';
import { expect, it } from 'vitest';
import { gunzip } from './gunzip';

it('stops at the limit instead of unpacking the rest first', () => {
  const bomb = gzipSync(new Uint8Array(32 * 1024 * 1024));
  // Without its end, a stream that is read through to there is reported as truncated.
  expect(() => gunzip(bomb.subarray(0, -100), 1024)).toThrow('exceeds 1024 bytes');
});
