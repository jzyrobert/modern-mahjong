import { hasDangerousObjectKeys } from '@mahjong/protocol';
import { fromByteArray, toByteArray } from 'base64-js';
import { gzipSync, strFromU8, strToU8 } from 'fflate';
import type { CompactCloudReplayFrames } from './cloud';
import { gunzip } from './gunzip';

/** Most that the frames behind a share link may unpack to: about twice the longest match that fits (8 MiB). */
export const MAX_UNZIPPED_BYTES = 8 * 1024 * 1024;

/**
 * What `compactFrames` holds when a match is too long to share as plain JSON. An
 * app that can't read it reports an unsupported codec version (2).
 */
interface ZippedFrames {
  v: 2;
  /** Base64 of the gzipped JSON of the `CompactCloudReplayFrames`. */
  gz: string;
}

export function zipFrames(frames: CompactCloudReplayFrames): ZippedFrames {
  return { v: 2, gz: fromByteArray(gzipSync(strToU8(JSON.stringify(frames)))) };
}

/**
 * Undo `zipFrames`; plain frames pass through. The server stores zipped frames
 * unread, so what it refuses in plain ones is refused here, by throwing.
 */
export function unzipFrames(compactFrames: unknown): unknown {
  const { v, gz } = (compactFrames ?? {}) as Partial<ZippedFrames>;
  if (v !== 2 || typeof gz !== 'string') return compactFrames;
  const json = strFromU8(gunzip(toByteArray(gz), MAX_UNZIPPED_BYTES));
  const frames: unknown = JSON.parse(json);
  if (hasDangerousObjectKeys(frames)) throw new Error('Forbidden keys');
  return frames;
}
