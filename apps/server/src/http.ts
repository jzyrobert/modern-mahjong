/**
 * Unified HTTP response security, CORS, and request-correlation middleware
 * shared across all Cloudflare Worker routes (`index.ts`, `stats.ts`,
 * `replays.ts`).
 */

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
} as const;

export const DEFAULT_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, If-None-Match, X-Delete-Token',
  'Access-Control-Expose-Headers': 'ETag, X-Request-Id, X-Replay-Encoding',
  'Access-Control-Max-Age': '86400',
} as const;

export const DASHBOARD_SECURITY_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
} as const;

/** Build a hardened CORS preflight (`OPTIONS`) response. */
export function corsPreflightResponse(
  methods: string = DEFAULT_CORS_HEADERS['Access-Control-Allow-Methods'],
  allowHeaders: string = DEFAULT_CORS_HEADERS['Access-Control-Allow-Headers'],
): Response {
  return new Response(null, {
    status: 200,
    headers: {
      ...DEFAULT_CORS_HEADERS,
      'Access-Control-Allow-Methods': methods,
      'Access-Control-Allow-Headers': allowHeaders,
      ...SECURITY_HEADERS,
    },
  });
}

/** Build a hardened JSON response with CORS and security headers. */
export function jsonResponse(
  body: unknown,
  opts: {
    status?: number;
    cacheControl?: string;
    headers?: Record<string, string>;
  } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: opts.status ?? 200,
    headers: {
      ...DEFAULT_CORS_HEADERS,
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json',
      'Cache-Control': opts.cacheControl ?? 'no-store',
      ...opts.headers,
    },
  });
}

/** Build a hardened `405 Method Not Allowed` response with an `Allow` header. */
export function methodNotAllowedResponse(allow: string): Response {
  return jsonResponse({ error: 'method not allowed' }, { status: 405, headers: { Allow: allow } });
}

/**
 * Normalize a URL pathname by stripping redundant trailing slashes
 * (e.g. `/health/` -> `/health`, `/replays///` -> `/replays`) while
 * preserving the root path `/`.
 */
export function normalizePathname(pathname: string): string {
  if (pathname.length <= 1) return pathname;
  const stripped = pathname.replace(/\/+$/, '');
  return stripped.length > 0 ? stripped : '/';
}

/**
 * Safely percent-decode a single URL path segment, returning `null` on
 * malformed percent escapes (e.g. `%E0%A4%A`) instead of throwing `URIError`.
 */
export function safeDecodePathSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * Read a request body incrementally up to `maxBytes` UTF-8 bytes so an
 * attacker sending a multi-MB payload is rejected with 413 without
 * buffering the entire body in Worker isolate memory.
 */
export async function readTextWithByteLimit(
  req: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; tooLarge: true }> {
  const contentLength = req.headers.get('content-length');
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, tooLarge: true };
    }
  }
  if (!req.body) {
    return { ok: true, text: '' };
  }
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, tooLarge: true };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}

/**
 * Apply unified security headers (`X-Content-Type-Options`, `Referrer-Policy`),
 * `X-Request-Id`, and CORS exposure to any Worker HTTP response while leaving
 * `101` WebSocket upgrade responses untouched.
 */
export function hardenResponse(res: Response, requestId: string): Response {
  if (res.status === 101) return res;
  const headers = new Headers(res.headers);
  if (!headers.has('X-Content-Type-Options')) {
    headers.set('X-Content-Type-Options', 'nosniff');
  }
  if (!headers.has('Referrer-Policy')) {
    headers.set('Referrer-Policy', 'no-referrer');
  }
  headers.set('X-Request-Id', requestId);

  const isHtml = (headers.get('Content-Type') ?? '').toLowerCase().includes('text/html');
  if (!isHtml && !headers.has('Access-Control-Allow-Origin')) {
    headers.set('Access-Control-Allow-Origin', '*');
  }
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
