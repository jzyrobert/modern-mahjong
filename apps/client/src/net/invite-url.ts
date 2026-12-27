import { isValidMatchCode } from '@mahjong/protocol';
import type { JoinInfo } from './join-info';
import { shareOrigin } from './origin';

export interface InviteQuery {
  kind: 'join' | 'spectate';
  code: string;
}

/**
 * Parse `?join=<CODE>` or `?spectate=<CODE>` from a URL search string.
 * Normalizes the code to uppercase and validates against the 5-char
 * protocol match-code alphabet (`isValidMatchCode`). Returns `null`
 * when absent or invalid.
 */
export function parseInviteQuery(search: string): InviteQuery | null {
  if (!search) return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  } catch {
    return null;
  }

  const joinRaw = params.get('join');
  if (joinRaw !== null) {
    const code = joinRaw.trim().toUpperCase();
    if (isValidMatchCode(code)) return { kind: 'join', code };
  }

  const spectateRaw = params.get('spectate');
  if (spectateRaw !== null) {
    const code = spectateRaw.trim().toUpperCase();
    if (isValidMatchCode(code)) return { kind: 'spectate', code };
  }

  return null;
}

/**
 * Parse `?join=<CODE>` or `?spectate=<CODE>` from a web `Location`'s `search`
 * and `hash`. Expo Router web rewrites `/?join=ABCDE#section` into
 * `/#section?join=ABCDE`, emptying `window.location.search`; check `search`
 * first and fall back to any query string relocated after `#...`.
 */
export function parseInviteFromLocation(search: string, hash = ''): InviteQuery | null {
  const fromSearch = parseInviteQuery(search);
  if (fromSearch) return fromSearch;
  if (!hash) return null;
  const qIdx = hash.indexOf('?');
  if (qIdx < 0) return null;
  return parseInviteQuery(hash.slice(qIdx + 1));
}

function stripInviteParamsFromQuery(query: string): { next: string; changed: boolean } {
  const params = new URLSearchParams(query);
  if (!params.has('join') && !params.has('spectate')) {
    return { next: query, changed: false };
  }
  params.delete('join');
  params.delete('spectate');
  return { next: params.toString(), changed: true };
}

/**
 * Strip `join` and `spectate` query params from a relative or absolute URL,
 * including params relocated after `#fragment?…` by Expo Router web. Preserves
 * unrelated query params (such as `?renderer=` and `?serverUrl=`) and the
 * `#fragment`.
 */
export function stripInviteFromUrl(url: string): string {
  if (!url) return url;
  const hashIdx = url.indexOf('#');
  const beforeHash = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  const rawHash = hashIdx >= 0 ? url.slice(hashIdx + 1) : null;

  const searchIdx = beforeHash.indexOf('?');
  let nextBeforeHash = beforeHash;
  let changed = false;
  if (searchIdx >= 0) {
    const pathPart = beforeHash.slice(0, searchIdx);
    const searchPart = beforeHash.slice(searchIdx + 1);
    const stripped = stripInviteParamsFromQuery(searchPart);
    if (stripped.changed) {
      changed = true;
      nextBeforeHash = stripped.next ? `${pathPart}?${stripped.next}` : pathPart;
    }
  }

  let nextHash = rawHash;
  if (rawHash !== null) {
    const hashQueryIdx = rawHash.indexOf('?');
    if (hashQueryIdx >= 0) {
      const fragment = rawHash.slice(0, hashQueryIdx);
      const hashQuery = rawHash.slice(hashQueryIdx + 1);
      const stripped = stripInviteParamsFromQuery(hashQuery);
      if (stripped.changed) {
        changed = true;
        if (stripped.next) {
          nextHash = `${fragment}?${stripped.next}`;
        } else {
          nextHash = fragment || null;
        }
      }
    }
  }

  if (!changed) return url;
  return nextHash !== null ? `${nextBeforeHash}#${nextHash}` : nextBeforeHash;
}

/**
 * Build a shareable one-tap invite URL for an online room (`/?join=<CODE>`).
 */
export function buildOnlineInviteUrl(
  code: string,
  opts?: { origin?: string | undefined; spectate?: boolean | undefined },
): string {
  const normalized = code.trim().toUpperCase();
  const key = opts?.spectate ? 'spectate' : 'join';
  return `${shareOrigin(opts?.origin)}/?${key}=${encodeURIComponent(normalized)}`;
}

/**
 * The link to a room on a LAN host: the host's own server also serves the web
 * app, so this one URL works in any browser on the same Wi-Fi.
 */
export function buildLanInviteUrl(hostUrl: string, code: string): string {
  const base = hostUrl.trim().replace(/\/+$/, '');
  return base ? `${base}/match?code=${encodeURIComponent(code)}` : '';
}

/** What any player in the waiting room can pass on to bring a friend to it. */
export function buildInviteUrl(joinInfo: JoinInfo | null, code: string): string {
  return joinInfo?.kind === 'lan'
    ? buildLanInviteUrl(joinInfo.hostUrl, code)
    : buildOnlineInviteUrl(code);
}
