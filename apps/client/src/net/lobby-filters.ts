import type { LobbySummary, RuleConfig } from '@mahjong/protocol';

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
 * Extract compact rule badges (`East`, `4-Wind`, `HK 2^faan`, `Ext. Yaku`)
 * from a `LobbySummary`, reading top-level enriched metadata with fallback
 * to `lobby.rules`.
 */
export function lobbyRuleBadges(lobby: LobbySummary): string[] {
  const badges: string[] = [];
  const length = lobby.matchLength ?? lobby.rules.matchLength ?? 'endless';
  if (length === 'east') badges.push('East');
  else if (length === 'full') badges.push('4-Wind');

  const payout = lobby.payoutMode ?? lobby.rules.payoutMode ?? 'linear';
  if (payout === 'hk-exponential') badges.push('HK 2^faan');

  const ext = lobby.extendedYaku ?? lobby.rules.extendedYaku ?? false;
  if (ext) badges.push('Ext. Yaku');

  return badges;
}
