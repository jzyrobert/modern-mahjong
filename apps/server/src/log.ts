/**
 * Lightweight structured JSON logger & request-correlation helpers for
 * Cloudflare Workers Logs (`[observability] enabled = true` in `wrangler.toml`).
 * Emits single-line JSON objects so log queries can filter cleanly by
 * `event`, `requestId`, `room`, or `level`.
 */

export type LogLevel = 'info' | 'warn' | 'error';

const SAFE_REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * Derive a correlation ID for an incoming HTTP request: reuses Cloudflare's
 * `cf-ray` header when present and safe, otherwise generates a 16-char hex ID.
 */
export function requestIdOf(req: Request): string {
  const cfRay = req.headers.get('cf-ray')?.trim();
  if (cfRay && SAFE_REQUEST_ID_RE.test(cfRay)) return cfRay;
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Attach `X-Request-Id` to a Worker HTTP response (preserving `101` WebSocket
 * upgrade responses untouched) and expose it to cross-origin browsers when CORS
 * is enabled.
 */
export function withRequestId(res: Response, requestId: string): Response {
  if (res.status === 101) return res;
  const headers = new Headers(res.headers);
  headers.set('X-Request-Id', requestId);
  if (headers.has('Access-Control-Allow-Origin')) {
    const existing = headers.get('Access-Control-Expose-Headers');
    if (!existing) {
      headers.set('Access-Control-Expose-Headers', 'X-Request-Id');
    } else if (!existing.toLowerCase().includes('x-request-id')) {
      headers.set('Access-Control-Expose-Headers', `${existing}, X-Request-Id`);
    }
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

export function logEvent(level: LogLevel, event: string, fields?: Record<string, unknown>): void {
  const payload: Record<string, unknown> = {
    level,
    event,
    ts: Date.now(),
    ...fields,
  };
  const line = JSON.stringify(payload);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}
