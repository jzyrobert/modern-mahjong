import {
  type CloudReplayCreateResponse,
  type CloudReplayListItem,
  type CloudReplayListResponse,
  type CloudReplayResponse,
  REPLAY_ID_RE,
  REPLAY_MAX_BYTES,
} from '@mahjong/protocol';
import { toHttpHost } from '../net/quick-match';
import type { ReplayRecord } from './types';

export type SharedReplaySort = 'recent' | 'views';
export type SharedReplayMode = 'online' | 'solo' | 'lan';

export type CloudReplayListResult =
  | { ok: true; replays: CloudReplayListItem[] }
  | { ok: false; error: string };

const DEFAULT_PUBLIC_ORIGIN = 'https://modern-mahjong.pages.dev';

export type CloudReplayUploadResult =
  | { ok: true; id: string; shareUrl: string; createdAt: number }
  | { ok: false; error: string };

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
  const base =
    origin && /^https?:\/\//i.test(origin.trim())
      ? origin.trim().replace(/\/+$/, '')
      : typeof window !== 'undefined' &&
          window.location?.origin &&
          /^https?:\/\//i.test(window.location.origin)
        ? window.location.origin.replace(/\/+$/, '')
        : DEFAULT_PUBLIC_ORIGIN;
  return `${base}/replays?share=${encodeURIComponent(id)}`;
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
 * Upload a saved replay to `POST /replays` and return a shareable
 * `/replays?share=<id>` URL. Enforces `REPLAY_MAX_BYTES` client-side
 * before hitting the network so oversized matches fail fast.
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
  const body = JSON.stringify({ version: 1, title, record });
  if (utf8ByteLength(body) > REPLAY_MAX_BYTES) {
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
    return {
      ok: true,
      id: data.id,
      createdAt: typeof data.createdAt === 'number' ? data.createdAt : Date.now(),
      shareUrl: buildReplayShareUrl(data.id, opts?.origin),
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
    const record = data.payload?.record as ReplayRecord | undefined;
    if (
      !record ||
      !record.header ||
      !Array.isArray(record.frames) ||
      record.frames.length === 0 ||
      !Array.isArray(record.bookmarks)
    ) {
      return { ok: false, error: 'Shared replay payload is malformed.' };
    }
    return {
      ok: true,
      id: typeof data.id === 'string' ? data.id : trimmed,
      title: typeof data.title === 'string' ? data.title : null,
      views: typeof data.views === 'number' ? data.views : 0,
      record,
    };
  } catch {
    return { ok: false, error: 'Could not reach the server to load this shared replay.' };
  }
}

/**
 * Browse community shared cloud replays via `GET /replays?sort=recent|views&q=&mode=&minFaan=&limit=&offset=`.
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
  if (opts.sort === 'recent' || opts.sort === 'views') params.set('sort', opts.sort);
  const trimmedQ = opts.q?.trim() ?? '';
  if (trimmedQ.length > 0) params.set('q', trimmedQ);
  if (opts.mode === 'online' || opts.mode === 'solo' || opts.mode === 'lan') {
    params.set('mode', opts.mode);
  }
  if (typeof opts.minFaan === 'number' && Number.isFinite(opts.minFaan) && opts.minFaan > 0) {
    params.set('minFaan', String(Math.floor(opts.minFaan)));
  }
  if (typeof opts.limit === 'number' && Number.isFinite(opts.limit) && opts.limit > 0) {
    params.set('limit', String(Math.floor(opts.limit)));
  }
  if (typeof opts.offset === 'number' && Number.isFinite(opts.offset) && opts.offset > 0) {
    params.set('offset', String(Math.floor(opts.offset)));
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
    return { ok: true, replays };
  } catch {
    return { ok: false, error: 'Could not reach the server to browse community replays.' };
  }
}

/**
 * Format compact metadata badges (e.g. `"2 hands · 6 faan · ONLINE"`) for a
 * community replay list item when the server supplied extracted metadata.
 */
export function formatCommunityReplayMeta(item: CloudReplayListItem): string | null {
  const parts: string[] = [];
  if (typeof item.handsCount === 'number' && item.handsCount > 0) {
    parts.push(`${item.handsCount} hand${item.handsCount === 1 ? '' : 's'}`);
  }
  if (typeof item.maxFaan === 'number' && item.maxFaan > 0) {
    parts.push(`${item.maxFaan} faan`);
  }
  if (item.mode === 'online' || item.mode === 'solo' || item.mode === 'lan') {
    parts.push(item.mode.toUpperCase());
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}
