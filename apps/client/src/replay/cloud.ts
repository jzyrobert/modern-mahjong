import {
  type CompactFrameStream,
  type Event as EngineEvent,
  SEATS,
  decodeValidatedCompactFrameStream,
  encodeFrameDeltas,
} from '@mahjong/game-logic';
import {
  type CloudReplayCreateResponse,
  type CloudReplayListItem,
  type CloudReplayListResponse,
  type CloudReplayResponse,
  type CloudReplaySort,
  type CloudReplaySummary,
  REPLAY_ID_RE,
  REPLAY_MAX_BYTES,
  REPLAY_MAX_FRAMES,
  cloudReplayDeleteResponseSchema,
  dropReplayPlayerIds,
  hasDangerousObjectKeys,
  publicReplayHeader,
} from '@mahjong/protocol';
import type { ReplayMessages } from '../i18n/replay';
import { shareOrigin } from '../net/origin';
import { toHttpHost } from '../net/quick-match';
import { saveReplayDeleteToken } from './deleteTokens';
import { repairHeader } from './repairHeader';
import type { ReplayFrame, ReplayJoinKind, ReplayRecord } from './types';
import { unzipFrames, zipFrames } from './zippedFrames';

export interface CompactReplayFrameMeta {
  seq: number;
  ts: number;
  events: EngineEvent[];
}

export interface CompactCloudReplayFrames {
  stream: CompactFrameStream;
  meta: CompactReplayFrameMeta[];
}

export interface CompactCloudReplayPayload {
  version: 1;
  encoding: 'delta-v1';
  title?: string | undefined;
  summary: CloudReplaySummary;
  record: {
    header: ReplayRecord['header'];
    frames: [];
    bookmarks: ReplayRecord['bookmarks'];
  };
  compactFrames: CompactCloudReplayFrames;
}

export type SharedReplaySort = CloudReplaySort;
export type SharedReplayMode = 'online' | 'solo' | 'lan';

export type CloudReplayListResult =
  | {
      ok: true;
      replays: CloudReplayListItem[];
      totalCount: number;
      hasMore: boolean;
    }
  | { ok: false; error: string };

export type CloudReplayUploadResult =
  | { ok: true; id: string; shareUrl: string; createdAt: number; deleteToken?: string }
  | { ok: false; error: string };

export type CloudReplayDeleteResult =
  | { ok: true; id: string; deleted: true }
  | { ok: false; error: string; status?: number };

export type CloudReplayFetchResult =
  | { ok: true; id: string; title: string | null; views: number; record: ReplayRecord }
  | { ok: false; error: string };

/** Parse `?share=<id>` from a URL search string. Returns null if missing or malformed. */
export function parseShareParam(search: string): string | null {
  if (!search) return null;
  try {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const raw = params.get('share');
    if (!raw) return null;
    const trimmed = raw.trim();
    return REPLAY_ID_RE.test(trimmed) ? trimmed : null;
  } catch {
    return null;
  }
}

export function buildReplayShareUrl(id: string, origin?: string): string {
  return `${shareOrigin(origin)}/replays?share=${encodeURIComponent(id)}`;
}

/**
 * Build the portable `.json` download endpoint (`GET /replays/:id/raw`)
 * for a shared cloud replay. Returns `null` if the host URL or ID is invalid.
 */
export function buildRawReplayDownloadUrl(serverUrl: string, id: string): string | null {
  const trimmed = id.trim();
  if (!REPLAY_ID_RE.test(trimmed)) return null;
  try {
    const base = toHttpHost(serverUrl);
    return `${base}/replays/${encodeURIComponent(trimmed)}/raw`;
  } catch {
    return null;
  }
}

/**
 * Trigger a portable `.json` download of a shared cloud replay in browser contexts.
 * Returns `true` if a download was initiated.
 */
export function triggerRawReplayDownload(serverUrl: string, id: string): boolean {
  const url = buildRawReplayDownloadUrl(serverUrl, id);
  if (!url || typeof document === 'undefined') return false;
  const a = document.createElement('a');
  a.href = url;
  a.download = `mahjong-replay-${id.trim()}.json`;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return true;
}

function utf8ByteLength(str: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str).byteLength;
  return str.length;
}

/**
 * Compute lightweight summary metadata (`handsCount`, `maxFaan`, `mode`) for D1
 * list/filter extraction on compact `delta-v1` cloud replay uploads.
 */
export function summarizeReplayForCloud(record: ReplayRecord): CloudReplaySummary {
  let maxFaan = 0;
  for (const frame of record.frames) {
    const res = frame.state.lastResult;
    if (res && res.kind === 'win' && typeof res.faan === 'number' && res.faan > maxFaan) {
      maxFaan = Math.floor(res.faan);
    }
  }
  const handsCount = Math.max(0, Math.min(10_000, Math.floor(record.header.handsPlayed)));
  return {
    handsCount,
    maxFaan: Math.max(0, Math.min(100, maxFaan)),
    mode: record.header.joinKind,
  };
}

/**
 * Encode a `ReplayRecord` into a lossless `delta-v1` cloud replay upload payload
 * using `encodeFrameDeltas` from `@mahjong/game-logic` (achieving 10×–40× JSON
 * size reduction on full multi-hand replays while keeping every frame & event exact).
 */
export function encodeCloudReplayPayload(
  record: ReplayRecord,
  title?: string,
): CompactCloudReplayPayload {
  const stream = encodeFrameDeltas(record.frames.map((f) => f.state));
  const meta: CompactReplayFrameMeta[] = record.frames.map(({ seq, ts, events }) => ({
    seq,
    ts,
    events,
  }));
  return {
    version: 1,
    encoding: 'delta-v1',
    ...(title !== undefined ? { title } : {}),
    summary: summarizeReplayForCloud(record),
    record: {
      header: publicReplayHeader(record.header),
      frames: [],
      bookmarks: record.bookmarks,
    },
    compactFrames: { stream, meta },
  };
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const DANGEROUS_TOP_LEVEL_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

const VALID_LEGACY_PHASES: ReadonlySet<string> = new Set([
  'waiting',
  'dealing',
  'turn',
  'awaitingClaims',
  'resolved',
]);

function isValidLegacyFrame(value: unknown): value is ReplayFrame {
  if (!isRecordObject(value)) return false;
  if (typeof value.seq !== 'number' || !Number.isFinite(value.seq)) return false;
  if (typeof value.ts !== 'number' || !Number.isFinite(value.ts)) return false;
  if (!Array.isArray(value.events)) return false;
  for (let i = 0; i < value.events.length; i++) {
    const evt = value.events[i];
    if (!isRecordObject(evt) || typeof evt.t !== 'string') return false;
  }
  const state = value.state;
  if (!isRecordObject(state)) return false;
  if (typeof state.phase !== 'string' || !VALID_LEGACY_PHASES.has(state.phase)) return false;
  if (
    !Array.isArray(state.wall) ||
    !Array.isArray(state.deadWall) ||
    !Array.isArray(state.discardOrder)
  ) {
    return false;
  }
  if (
    !isRecordObject(state.hands) ||
    !isRecordObject(state.melds) ||
    !isRecordObject(state.discards) ||
    !isRecordObject(state.scoreboard)
  ) {
    return false;
  }
  for (const seat of SEATS) {
    if (
      !Array.isArray(state.hands[seat]) ||
      !Array.isArray(state.melds[seat]) ||
      !Array.isArray(state.discards[seat])
    ) {
      return false;
    }
    const score = state.scoreboard[seat];
    if (typeof score !== 'number' || !Number.isFinite(score)) return false;
  }
  return true;
}

export type CloudReplayDecodeResult =
  | { ok: true; record: ReplayRecord }
  | { ok: false; error: string };

/** Most frames opened from a share link. A four-wind match with a 3-faan minimum has some 10,000. */
export const MAX_SHARED_FRAMES = 20_000;

/** Upper bound for local JSON imports and compact envelope validation to prevent OOM on hostile delta streams. */
export const MAX_IMPORT_FRAMES = 50_000;

/**
 * Transparently validate and decode either a `delta-v1` compact cloud replay
 * payload (single-pass via `decodeValidatedCompactFrameStream`) or a legacy
 * `'full'` replay envelope back into a canonical `ReplayRecord`.
 */
export function decodeCloudReplayPayloadResult(
  payload: unknown,
  maxFrames = MAX_SHARED_FRAMES,
): CloudReplayDecodeResult {
  if (!isRecordObject(payload)) {
    return { ok: false, error: 'Shared replay payload is malformed.' };
  }
  for (const key of Object.keys(payload)) {
    if (DANGEROUS_TOP_LEVEL_KEYS.has(key)) {
      return { ok: false, error: 'Shared replay payload contains disallowed keys.' };
    }
  }
  const rawRecord = payload.record;
  if (!isRecordObject(rawRecord)) {
    return { ok: false, error: 'Shared replay payload is missing record data.' };
  }
  const rawHeader = rawRecord.header;
  const bookmarks = rawRecord.bookmarks as ReplayRecord['bookmarks'] | undefined;
  if (!isRecordObject(rawHeader) || !Array.isArray(bookmarks)) {
    return { ok: false, error: 'Shared replay header or bookmarks are malformed.' };
  }

  if (payload.encoding === 'delta-v1') {
    if (hasDangerousObjectKeys(rawRecord)) {
      return { ok: false, error: 'Shared replay record contains disallowed keys.' };
    }
    const header = repairHeader(
      dropReplayPlayerIds(rawHeader as unknown as ReplayRecord['header']),
    );

    let compact: unknown;
    try {
      compact = unzipFrames(payload.compactFrames);
    } catch {
      return { ok: false, error: 'Compact replay frames could not be unpacked.' };
    }
    if (!isRecordObject(compact)) {
      return { ok: false, error: 'Compact replay payload is missing frame stream data.' };
    }
    const streamCandidate = isRecordObject(compact.stream) ? compact.stream : compact;
    const decodedStream = decodeValidatedCompactFrameStream(streamCandidate, { maxFrames });
    if (!decodedStream.ok) {
      return { ok: false, error: `Compact replay stream is invalid: ${decodedStream.error}` };
    }

    const metaList = Array.isArray(compact.meta)
      ? (compact.meta as CompactReplayFrameMeta[])
      : Array.isArray(rawRecord.frameMeta)
        ? (rawRecord.frameMeta as CompactReplayFrameMeta[])
        : null;
    if (metaList !== null && hasDangerousObjectKeys(metaList)) {
      return { ok: false, error: 'Compact replay frame metadata contains disallowed keys.' };
    }

    const { states } = decodedStream;
    if (states.length === 0) {
      return { ok: false, error: 'Compact replay stream contains no frames.' };
    }
    if (metaList !== null && metaList.length !== states.length) {
      return { ok: false, error: 'Compact replay frame metadata length mismatch.' };
    }

    const frames: ReplayFrame[] = states.map((state, idx) => {
      const m = metaList?.[idx];
      return {
        seq: typeof m?.seq === 'number' && Number.isFinite(m.seq) ? m.seq : idx,
        ts: typeof m?.ts === 'number' && Number.isFinite(m.ts) ? m.ts : idx * 1000,
        state,
        events: Array.isArray(m?.events) ? m.events : [],
      };
    });
    return { ok: true, record: { header, frames, bookmarks } };
  }

  if (hasDangerousObjectKeys(payload)) {
    return { ok: false, error: 'Shared replay payload contains disallowed keys.' };
  }
  const rawFrames = rawRecord.frames;
  if (!Array.isArray(rawFrames) || rawFrames.length === 0) {
    return { ok: false, error: 'Shared replay payload has no frames.' };
  }
  if (rawFrames.length > maxFrames) {
    return {
      ok: false,
      error: `Shared replay exceeds maximum frame count (${rawFrames.length} > ${maxFrames}).`,
    };
  }
  for (let i = 0; i < rawFrames.length; i++) {
    if (!isValidLegacyFrame(rawFrames[i])) {
      return { ok: false, error: `Shared replay frame ${i} is malformed.` };
    }
  }
  const header = repairHeader(dropReplayPlayerIds(rawHeader as unknown as ReplayRecord['header']));
  return { ok: true, record: { header, frames: rawFrames as ReplayFrame[], bookmarks } };
}

/**
 * Transparently decode either a `delta-v1` compact cloud replay payload or a
 * legacy `'full'` replay envelope back into a canonical `ReplayRecord`.
 * Returns `null` if the payload is malformed or fails validation.
 */
export function decodeCloudReplayPayload(payload: unknown): ReplayRecord | null {
  const res = decodeCloudReplayPayloadResult(payload);
  return res.ok ? res.record : null;
}

/**
 * Upload a saved replay to `POST /replays` using lossless `delta-v1` frame
 * compression and return a shareable `/replays?share=<id>` URL. A match too
 * long for the server to read is sent with its frames zipped; one that is too
 * long even then fails before hitting the network.
 */
export async function uploadCloudReplay(
  record: ReplayRecord,
  opts: {
    host: string;
    origin?: string | undefined;
    title?: string | undefined;
    fetchImpl?: typeof fetch | undefined;
  },
): Promise<CloudReplayUploadResult> {
  const doFetch = opts.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) return { ok: false, error: 'Network unavailable.' };

  const title =
    opts.title ??
    `${record.header.joinKind.toUpperCase()} · ${record.header.handsPlayed} hand${
      record.header.handsPlayed === 1 ? '' : 's'
    }`;
  const payload = encodeCloudReplayPayload(record, title);
  let body = JSON.stringify(payload);
  let shareable =
    record.frames.length <= REPLAY_MAX_FRAMES && utf8ByteLength(body) <= REPLAY_MAX_BYTES;
  if (!shareable) {
    const zipped = { ...payload, compactFrames: zipFrames(payload.compactFrames) };
    body = JSON.stringify(zipped);
    // The server doesn't look inside, so check that whoever gets the link can open it.
    shareable =
      utf8ByteLength(body) <= REPLAY_MAX_BYTES && decodeCloudReplayPayloadResult(zipped).ok;
  }
  if (!shareable) {
    return {
      ok: false,
      error: `Replay exceeds the ${Math.round(REPLAY_MAX_BYTES / 1024)} KB cloud share limit — use JSON Export instead.`,
    };
  }

  let endpoint: string;
  try {
    endpoint = `${toHttpHost(opts.host)}/replays`;
  } catch {
    return { ok: false, error: 'Invalid match server URL.' };
  }

  try {
    const res = await doFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    if (!res.ok) {
      if (res.status === 413) {
        return { ok: false, error: 'Replay is too large to share via link — use JSON Export.' };
      }
      if (res.status === 503) {
        return { ok: false, error: 'Cloud replay sharing is not enabled on this server.' };
      }
      if (res.status === 429) {
        return { ok: false, error: 'Too many uploads — try again shortly.' };
      }
      return { ok: false, error: `Share failed (HTTP ${res.status}).` };
    }
    const data = (await res.json()) as Partial<CloudReplayCreateResponse>;
    if (typeof data.id !== 'string' || !REPLAY_ID_RE.test(data.id)) {
      return { ok: false, error: 'Server returned an invalid share ID.' };
    }
    const deleteToken =
      typeof data.deleteToken === 'string' && data.deleteToken.trim().length > 0
        ? data.deleteToken.trim()
        : undefined;
    if (deleteToken !== undefined) {
      saveReplayDeleteToken(data.id, deleteToken);
    }
    return {
      ok: true,
      id: data.id,
      createdAt: typeof data.createdAt === 'number' ? data.createdAt : Date.now(),
      shareUrl: buildReplayShareUrl(data.id, opts?.origin),
      ...(deleteToken !== undefined ? { deleteToken } : {}),
    };
  } catch {
    return { ok: false, error: 'Could not reach the server to upload replay.' };
  }
}

/**
 * Fetch a shared cloud replay from `GET /replays/:id` so it can be opened
 * directly in the replay player.
 */
export async function fetchCloudReplay(
  shareId: string,
  opts: {
    host: string;
    fetchImpl?: typeof fetch | undefined;
  },
): Promise<CloudReplayFetchResult> {
  const trimmed = shareId.trim();
  if (!REPLAY_ID_RE.test(trimmed)) {
    return { ok: false, error: 'Invalid replay share link.' };
  }
  const doFetch = opts.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) return { ok: false, error: 'Network unavailable.' };

  let endpoint: string;
  try {
    endpoint = `${toHttpHost(opts.host)}/replays/${encodeURIComponent(trimmed)}`;
  } catch {
    return { ok: false, error: 'Invalid match server URL.' };
  }

  try {
    const res = await doFetch(endpoint, { method: 'GET' });
    if (res.status === 404) {
      return { ok: false, error: 'This shared replay link has expired or does not exist.' };
    }
    if (!res.ok) {
      return { ok: false, error: `Could not load shared replay (HTTP ${res.status}).` };
    }
    const data = (await res.json()) as Partial<CloudReplayResponse>;
    const decoded = decodeCloudReplayPayloadResult(data.payload);
    if (!decoded.ok) {
      return { ok: false, error: decoded.error };
    }
    return {
      ok: true,
      id: typeof data.id === 'string' ? data.id : trimmed,
      title: typeof data.title === 'string' ? data.title : null,
      views: typeof data.views === 'number' ? data.views : 0,
      record: decoded.record,
    };
  } catch {
    return { ok: false, error: 'Could not reach the server to load this shared replay.' };
  }
}

/**
 * Browse community shared cloud replays via `GET /replays?sort=recent|views|faan&q=&mode=&minFaan=&limit=&offset=`.
 */
export async function fetchSharedReplays(opts: {
  host: string;
  q?: string | undefined;
  sort?: SharedReplaySort | undefined;
  mode?: SharedReplayMode | undefined;
  minFaan?: number | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
  fetchImpl?: typeof fetch | undefined;
}): Promise<CloudReplayListResult> {
  const doFetch = opts.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) return { ok: false, error: 'Network unavailable.' };

  let base: string;
  try {
    base = toHttpHost(opts.host);
  } catch {
    return { ok: false, error: 'Invalid match server URL.' };
  }

  const params = new URLSearchParams();
  if (opts.sort === 'recent' || opts.sort === 'views' || opts.sort === 'faan') {
    params.set('sort', opts.sort);
  }
  const trimmedQ = opts.q?.trim() ?? '';
  if (trimmedQ.length > 0) params.set('q', trimmedQ);
  if (opts.mode === 'online' || opts.mode === 'solo' || opts.mode === 'lan') {
    params.set('mode', opts.mode);
  }
  if (typeof opts.minFaan === 'number' && Number.isFinite(opts.minFaan) && opts.minFaan > 0) {
    params.set('minFaan', String(Math.floor(opts.minFaan)));
  }
  const requestedLimit =
    typeof opts.limit === 'number' && Number.isFinite(opts.limit) && opts.limit > 0
      ? Math.floor(opts.limit)
      : undefined;
  const requestedOffset =
    typeof opts.offset === 'number' && Number.isFinite(opts.offset) && opts.offset > 0
      ? Math.floor(opts.offset)
      : 0;
  if (requestedLimit !== undefined) {
    params.set('limit', String(requestedLimit));
  }
  if (requestedOffset > 0) {
    params.set('offset', String(requestedOffset));
  }
  const qs = params.toString();
  const endpoint = `${base}/replays${qs ? `?${qs}` : ''}`;

  try {
    const res = await doFetch(endpoint, { method: 'GET' });
    if (res.status === 503) {
      return { ok: false, error: 'Community replays are not enabled on this server.' };
    }
    if (!res.ok) {
      return { ok: false, error: `Could not load community replays (HTTP ${res.status}).` };
    }
    const data = (await res.json()) as Partial<CloudReplayListResponse>;
    if (!Array.isArray(data.replays)) {
      return { ok: false, error: 'Server returned an invalid replay list.' };
    }
    const replays: CloudReplayListItem[] = data.replays.filter(
      (item): item is CloudReplayListItem =>
        item !== null &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        REPLAY_ID_RE.test(item.id) &&
        typeof item.createdAt === 'number' &&
        typeof item.views === 'number' &&
        typeof item.sizeBytes === 'number',
    );
    const hasValidServerTotal =
      typeof data.totalCount === 'number' &&
      Number.isFinite(data.totalCount) &&
      data.totalCount >= 0;
    const totalCount = hasValidServerTotal
      ? Math.max(replays.length, Math.floor(data.totalCount!))
      : requestedOffset + replays.length;
    const hasMore =
      typeof data.hasMore === 'boolean'
        ? data.hasMore
        : hasValidServerTotal
          ? requestedOffset + replays.length < totalCount
          : requestedLimit !== undefined && replays.length >= requestedLimit;
    return { ok: true, replays, totalCount, hasMore };
  } catch {
    return { ok: false, error: 'Could not reach the server to browse community replays.' };
  }
}

/**
 * Delete an uploaded shared cloud replay via `DELETE /replays/:id` using the
 * uploader's one-time `X-Delete-Token` header.
 */
export async function deleteSharedReplay(
  serverUrl: string,
  id: string,
  deleteToken: string,
  opts?: { fetchImpl?: typeof fetch | undefined },
): Promise<CloudReplayDeleteResult> {
  const trimmedId = id.trim();
  const trimmedToken = deleteToken.trim();
  if (!REPLAY_ID_RE.test(trimmedId)) {
    return { ok: false, error: 'Invalid replay ID.' };
  }
  if (!trimmedToken) {
    return { ok: false, error: 'Missing delete token.' };
  }
  const doFetch = opts?.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) return { ok: false, error: 'Network unavailable.' };

  let endpoint: string;
  try {
    endpoint = `${toHttpHost(serverUrl)}/replays/${encodeURIComponent(trimmedId)}`;
  } catch {
    return { ok: false, error: 'Invalid match server URL.' };
  }

  try {
    const res = await doFetch(endpoint, {
      method: 'DELETE',
      headers: { 'X-Delete-Token': trimmedToken },
    });
    if (res.status === 404) {
      return { ok: false, status: 404, error: 'Shared replay was already removed or expired.' };
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, status: res.status, error: 'Not authorized to remove this replay.' };
    }
    if (res.status === 429) {
      return { ok: false, status: 429, error: 'Too many delete requests — try again shortly.' };
    }
    if (res.status === 503) {
      return { ok: false, status: 503, error: 'Replay deletion is not available on this server.' };
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: `Could not remove replay (HTTP ${res.status}).`,
      };
    }
    const raw: unknown = await res.json();
    const parsed = cloudReplayDeleteResponseSchema.safeParse(raw);
    if (!parsed.success) {
      return { ok: false, error: 'Server returned an unexpected delete response.' };
    }
    return { ok: true, id: parsed.data.id, deleted: true };
  } catch {
    return { ok: false, error: 'Could not reach the server to remove this replay.' };
  }
}

/** A shared replay's title in the player's language; the app gives every one the same form. */
export function formatSharedReplayTitle(title: string, r: ReplayMessages): string {
  const [, mode, hands] = /^(ONLINE|SOLO|LAN) · (\d+) hands?$/.exec(title) ?? [];
  if (!mode) return title;
  return `${r.mode[mode.toLowerCase() as ReplayJoinKind]} · ${r.hands(Number(hands))}`;
}

/**
 * Format compact metadata badges (e.g. `"2 hands · 6 faan · ONLINE"`) for a
 * community replay list item when the server supplied extracted metadata.
 */
export function formatCommunityReplayMeta(
  item: CloudReplayListItem,
  r: ReplayMessages,
): string | null {
  const parts: string[] = [];
  if (typeof item.handsCount === 'number' && item.handsCount > 0) {
    parts.push(r.hands(item.handsCount));
  }
  if (typeof item.maxFaan === 'number' && item.maxFaan > 0) {
    parts.push(r.topFaan(item.maxFaan));
  }
  if (item.mode === 'online' || item.mode === 'solo' || item.mode === 'lan') {
    parts.push(r.mode[item.mode]);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}
