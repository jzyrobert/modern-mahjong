import {
  type LobbyAggregateSummary,
  type LobbySummary,
  lobbyAggregateSchema,
  type RuleConfig,
} from '@mahjong/protocol';
import type { I18n } from '../i18n';

export interface LobbyListFilters {
  faanMin?: RuleConfig['faanMin'] | undefined;
  matchLength?: 'endless' | 'east' | 'full' | undefined;
  hasOpenSeat?: boolean | undefined;
}

/**
 * Build the `GET /lobbies` URL from a server host (rewriting `ws(s):` to
 * `http(s):`) with optional validated query parameters (`faanMin`,
 * `matchLength`, `hasOpenSeat`).
 */
export function buildLobbyListUrl(host: string, filters?: LobbyListFilters): string {
  const url = new URL('/lobbies', host);
  if (url.protocol === 'ws:') url.protocol = 'http:';
  else if (url.protocol === 'wss:') url.protocol = 'https:';

  if (filters?.faanMin !== undefined) {
    url.searchParams.set('faanMin', String(filters.faanMin));
  }
  if (filters?.matchLength !== undefined) {
    url.searchParams.set('matchLength', filters.matchLength);
  }
  if (filters?.hasOpenSeat === true) {
    url.searchParams.set('hasOpenSeat', 'true');
  }
  return url.toString();
}

/**
 * Extract compact rule badges (`East`, `4-Wind`, `HK doubling`, `Extended patterns`)
 * from a `LobbySummary`, reading top-level enriched metadata with fallback
 * to `lobby.rules`.
 */
export function lobbyRuleBadges(lobby: LobbySummary, { t, m }: Pick<I18n, 't' | 'm'>): string[] {
  const badges: string[] = [];
  const length = lobby.matchLength ?? lobby.rules.matchLength ?? 'endless';
  if (length === 'east') badges.push(t.browseLengthEast);
  else if (length === 'full') badges.push(t.browseLengthFull);

  const payout = lobby.payoutMode ?? lobby.rules.payoutMode ?? 'linear';
  if (payout === 'hk-exponential') badges.push(m.payoutModes['hk-exponential']);

  const ext = lobby.extendedYaku ?? lobby.rules.extendedYaku ?? false;
  if (ext) badges.push(t.browseExtended);

  return badges;
}

/**
 * Build the `GET /lobbies/summary` URL from a server host, rewriting `ws(s):`
 * schemes to `http(s):`.
 */
export function buildLobbySummaryUrl(host: string): string {
  const url = new URL('/lobbies/summary', host);
  if (url.protocol === 'ws:') url.protocol = 'http:';
  else if (url.protocol === 'wss:') url.protocol = 'https:';
  return url.toString();
}

const DEFAULT_SUMMARY_TIMEOUT_MS = 3_500;

/**
 * Fetch lightweight aggregate live lobby/player counts (`GET /lobbies/summary`)
 * validated against `lobbyAggregateSchema`. Returns `null` silently on any
 * network, timeout, offline, or schema error so the lobby never shows error noise.
 */
export async function fetchLobbySummary(
  serverUrl: string,
  opts?: { fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<LobbyAggregateSummary | null> {
  const fetchFn = opts?.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) return null;

  let endpoint: string;
  try {
    endpoint = buildLobbySummaryUrl(serverUrl);
  } catch {
    return null;
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_SUMMARY_TIMEOUT_MS;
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
    if (!res.ok) return null;
    const raw: unknown = await res.json();
    const parsed = lobbyAggregateSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/**
 * Format a compact live online activity label (e.g. `"2 open · 6 playing"`).
 * Returns `null` when offline or when there are zero open lobbies & active matches.
 */
export function formatLiveActivityLabel(
  summary: LobbyAggregateSummary | null,
  labels: { open: string; playing: string; watching: string },
): string | null {
  if (!summary) return null;
  if (summary.openLobbies <= 0 && summary.activeMatches <= 0) return null;
  const parts: string[] = [];
  if (summary.openLobbies > 0) parts.push(`${summary.openLobbies} ${labels.open}`);
  if (summary.totalPlayers > 0) parts.push(`${summary.totalPlayers} ${labels.playing}`);
  if (summary.totalViewers > 0) parts.push(`${summary.totalViewers} ${labels.watching}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}
