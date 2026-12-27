import {
  type LobbySummary,
  lobbyRoomPreviewResponseSchema,
  normalizeMatchCode,
} from '@mahjong/protocol';
import type { I18n } from '../i18n';
import { lobbyRuleBadges } from './lobby-filters';

export type RoomPreviewResult =
  | { status: 'found'; lobby: LobbySummary }
  | { status: 'not-found' }
  | { status: 'offline' };

const DEFAULT_PREVIEW_TIMEOUT_MS = 3_000;

/**
 * Build the `GET /lobbies/:code` preview URL for a valid 5-character match code,
 * rewriting `ws(s):` server hosts to `http(s):`. Returns `null` when the code
 * or server host is invalid.
 */
export function buildRoomPreviewUrl(host: string, rawCode: string): string | null {
  const code = normalizeMatchCode(rawCode);
  if (!code) return null;
  try {
    const url = new URL(`/lobbies/${encodeURIComponent(code)}`, host);
    if (url.protocol === 'ws:') url.protocol = 'http:';
    else if (url.protocol === 'wss:') url.protocol = 'https:';
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Fetch a live single-room preview (`GET /lobbies/:code`) validated against
 * `lobbyRoomPreviewResponseSchema`. Abortable and strictly non-throwing so
 * offline/private rooms never interrupt the Online Join flow.
 */
export async function fetchRoomPreview(
  serverUrl: string,
  rawCode: string,
  opts?: {
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<RoomPreviewResult> {
  const endpoint = buildRoomPreviewUrl(serverUrl, rawCode);
  if (!endpoint) return { status: 'not-found' };

  const fetchFn = opts?.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) return { status: 'offline' };

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const externalSignal = opts?.signal;
  if (externalSignal?.aborted) return { status: 'offline' };

  const onExternalAbort = () => controller?.abort();
  if (externalSignal && controller) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timeoutMs = opts?.timeoutMs ?? DEFAULT_PREVIEW_TIMEOUT_MS;
  const timer =
    controller !== null
      ? setTimeout(() => {
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    const res = await fetchFn(endpoint, {
      method: 'GET',
      headers: { accept: 'application/json' },
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (res.status === 404 || res.status === 400) {
      return { status: 'not-found' };
    }
    if (!res.ok) {
      return { status: 'offline' };
    }
    const raw: unknown = await res.json();
    const parsed = lobbyRoomPreviewResponseSchema.safeParse(raw);
    if (!parsed.success) {
      return { status: 'offline' };
    }
    return { status: 'found', lobby: parsed.data.lobby as LobbySummary };
  } catch {
    return { status: 'offline' };
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (externalSignal && controller) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Format a compact single-line preview label for an active room pill
 * (e.g. `"Alice · 2/4 · Open · 3番 · East"`).
 */
export function formatRoomPreviewLabel(lobby: LobbySummary, words: Pick<I18n, 't' | 'm'>): string {
  const { t } = words;
  const host = lobby.hostName?.trim() || `${t.roomPreviewHostFallback} ${lobby.code}`;
  const seats = `${lobby.humanCount + lobby.botCount}/${lobby.totalSeats}`;
  const status = lobby.isInProgress ? t.roomPreviewInProgress : t.roomPreviewOpen;
  const parts = [host, seats, status];
  if (lobby.rules.faanMin > 0) {
    parts.push(`${lobby.rules.faanMin} ${t.tenpaiFaanUnit}+`);
  }
  const badges = lobbyRuleBadges(lobby, words);
  if (badges.length > 0) {
    parts.push(badges[0]!);
  }
  return parts.join(' · ');
}
