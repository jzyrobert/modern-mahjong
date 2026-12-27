import { type QuickMatchResponse, type RuleConfig, isValidMatchCode } from '@mahjong/protocol';

export const QUICK_MATCH_TIMEOUT_MS = 10_000;

export type QuickMatchErrorCode =
  | 'network_unavailable'
  | 'invalid_server_url'
  | 'unsupported'
  | 'rate_limited'
  | 'server_error'
  | 'invalid_match_code'
  | 'timeout'
  | 'unreachable'
  | 'aborted';

export interface QuickMatchFailure {
  ok: false;
  errorCode: QuickMatchErrorCode;
  status?: number | undefined;
}

export type QuickMatchResult =
  | { ok: true; matchCode: string; created: boolean }
  | QuickMatchFailure;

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
    signal?: AbortSignal | undefined;
    timeoutMs?: number | undefined;
  },
): Promise<QuickMatchResult> {
  if (opts?.signal?.aborted) {
    return { ok: false, errorCode: 'aborted' };
  }
  const doFetch = opts?.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) {
    return { ok: false, errorCode: 'network_unavailable' };
  }
  let endpoint: string;
  try {
    endpoint = `${toHttpHost(host)}/quick-match`;
  } catch {
    return { ok: false, errorCode: 'invalid_server_url' };
  }

  const timeoutMs = opts?.timeoutMs ?? QUICK_MATCH_TIMEOUT_MS;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;
  let externalAborted = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const onExternalAbort = () => {
    externalAborted = true;
    controller?.abort();
  };
  opts?.signal?.addEventListener('abort', onExternalAbort, { once: true });

  if (timeoutMs > 0 && controller) {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }

  try {
    const body = opts?.faanMin !== undefined ? { faanMin: opts.faanMin } : {};
    const res = await doFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (externalAborted || opts?.signal?.aborted) {
      return { ok: false, errorCode: 'aborted' };
    }
    if (timedOut) {
      return { ok: false, errorCode: 'timeout' };
    }
    if (!res.ok) {
      if (res.status === 404) {
        return { ok: false, errorCode: 'unsupported' };
      }
      if (res.status === 429) {
        return { ok: false, errorCode: 'rate_limited' };
      }
      return { ok: false, errorCode: 'server_error', status: res.status };
    }
    const data = (await res.json()) as Partial<QuickMatchResponse>;
    if (externalAborted || opts?.signal?.aborted) {
      return { ok: false, errorCode: 'aborted' };
    }
    if (timedOut) {
      return { ok: false, errorCode: 'timeout' };
    }
    const code = typeof data.matchCode === 'string' ? data.matchCode.trim().toUpperCase() : '';
    if (!isValidMatchCode(code)) {
      return { ok: false, errorCode: 'invalid_match_code' };
    }
    return { ok: true, matchCode: code, created: Boolean(data.created) };
  } catch {
    if (externalAborted || opts?.signal?.aborted) {
      return { ok: false, errorCode: 'aborted' };
    }
    if (timedOut) {
      return { ok: false, errorCode: 'timeout' };
    }
    return { ok: false, errorCode: 'unreachable' };
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
    opts?.signal?.removeEventListener('abort', onExternalAbort);
  }
}
