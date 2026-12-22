import { isValidMatchCode } from '@mahjong/protocol';

export interface InviteQuery {
  kind: 'join' | 'spectate';
  code: string;
}

const DEFAULT_PUBLIC_ORIGIN = 'https://modern-mahjong.pages.dev';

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
 * Build a shareable one-tap invite URL for an online room (`/?join=<CODE>`).
 * Uses the active browser origin on web (when http/https) and falls back to
 * the canonical public web origin on native builds.
 */
export function buildOnlineInviteUrl(
  code: string,
  opts?: { origin?: string | undefined; spectate?: boolean | undefined },
): string {
  const normalized = code.trim().toUpperCase();
  const base = resolveInviteOrigin(opts?.origin);
  const key = opts?.spectate ? 'spectate' : 'join';
  return `${base}/?${key}=${encodeURIComponent(normalized)}`;
}

function resolveInviteOrigin(explicit?: string): string {
  if (explicit && /^https?:\/\//i.test(explicit.trim())) {
    return explicit.trim().replace(/\/+$/, '');
  }
  if (
    typeof window !== 'undefined' &&
    window.location?.origin &&
    /^https?:\/\//i.test(window.location.origin)
  ) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return DEFAULT_PUBLIC_ORIGIN;
}
