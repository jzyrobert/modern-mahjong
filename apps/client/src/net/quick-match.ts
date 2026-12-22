import { type QuickMatchResponse, type RuleConfig, isValidMatchCode } from '@mahjong/protocol';

export type QuickMatchResult =
  | { ok: true; matchCode: string; created: boolean }
  | { ok: false; error: string };

/**
 * Normalize an online server host (`http(s)://` or `ws(s)://`) to an HTTP URL
 * for REST requests (`POST /quick-match`, `/replays`, etc.).
 */
export function toHttpHost(host: string): string {
  const url = new URL(host);
  if (url.protocol === 'ws:') url.protocol = 'http:';
  else if (url.protocol === 'wss:') url.protocol = 'https:';
  return url.toString().replace(/\/+$/, '');
}

/**
 * Call `POST /quick-match` on the match server to join an open waiting room
 * matching `faanMin`, or allocate a fresh 5-char match code when none exist.
 */
export async function requestQuickMatch(
  host: string,
  opts?: {
    faanMin?: RuleConfig['faanMin'] | undefined;
    fetchImpl?: typeof fetch | undefined;
  },
): Promise<QuickMatchResult> {
  const doFetch = opts?.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) {
    return { ok: false, error: 'Network unavailable on this device.' };
  }
  let endpoint: string;
  try {
    endpoint = `${toHttpHost(host)}/quick-match`;
  } catch {
    return { ok: false, error: 'Invalid match server URL.' };
  }

  try {
    const body = opts?.faanMin !== undefined ? { faanMin: opts.faanMin } : {};
    const res = await doFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      if (res.status === 404) {
        return { ok: false, error: 'Quick Match is not supported by this server yet.' };
      }
      if (res.status === 429) {
        return { ok: false, error: 'Too many requests — try again in a moment.' };
      }
      return { ok: false, error: `Match server returned ${res.status}.` };
    }
    const data = (await res.json()) as Partial<QuickMatchResponse>;
    const code = typeof data.matchCode === 'string' ? data.matchCode.trim().toUpperCase() : '';
    if (!isValidMatchCode(code)) {
      return { ok: false, error: 'Server returned an invalid match code.' };
    }
    return { ok: true, matchCode: code, created: Boolean(data.created) };
  } catch {
    return { ok: false, error: 'Could not reach the match server. Check your connection.' };
  }
}
