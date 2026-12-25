import { Gunzip } from 'fflate';

/**
 * Bytes unpacked at a time. Deflate expands at most about a thousandfold, so a
 * stream is stopped within some 16 MB of passing its limit.
 */
const SLICE_BYTES = 16 * 1024;

/**
 * Unpack a gzip stream. Throws when it is cut short, when its length disagrees
 * with its trailer, and when it unpacks to more than `maxBytes`.
 */
export function gunzip(bytes: Uint8Array, maxBytes = Number.POSITIVE_INFINITY): Uint8Array {
  if (bytes.length < 18) {
    throw new Error('Truncated gzip stream');
  }
  const chunks: Uint8Array[] = [];
  let totalLen = 0;
  let finalSeen = false;
  const stream = new Gunzip((chunk, final) => {
    chunks.push(chunk);
    totalLen += chunk.length;
    if (totalLen > maxBytes) throw new Error(`Gzip stream exceeds ${maxBytes} bytes`);
    if (final) finalSeen = true;
  });
  for (let i = 0; i < bytes.length; i += SLICE_BYTES) {
    stream.push(bytes.subarray(i, i + SLICE_BYTES), i + SLICE_BYTES >= bytes.length);
  }
  if (!finalSeen) {
    throw new Error('Truncated gzip stream');
  }
  const expectedIsize = new DataView(
    bytes.buffer,
    bytes.byteOffset + bytes.length - 4,
    4,
  ).getUint32(0, true);
  if (totalLen >>> 0 !== expectedIsize) {
    throw new Error('Gzip size mismatch');
  }
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
