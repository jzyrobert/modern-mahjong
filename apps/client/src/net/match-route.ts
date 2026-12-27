import type { JoinInfo } from './join-info';

export interface MatchRouteParams {
  code?: string | undefined;
  host?: string | undefined;
  solo?: string | undefined;
  spectate?: string | string[] | undefined;
}

export interface PendingRouteJoin {
  code: string;
  host?: string | undefined;
  spectate?: string | undefined;
}

const FULLSCREEN_PROMPT_HIDDEN_PREFIXES = ['/learn', '/tiles', '/calculator', '/puzzle'] as const;

/** Normalize the `spectate` query param to its canonical `'1'` flag or `undefined`. */
export function normalizeSpectateParam(spectate: string | string[] | undefined): '1' | undefined {
  const raw = Array.isArray(spectate) ? spectate[0] : spectate;
  return raw?.trim() === '1' ? '1' : undefined;
}

/** True when the route `spectate` query param requests spectator mode. */
export function isSpectateParam(spectate: string | string[] | undefined): boolean {
  return normalizeSpectateParam(spectate) === '1';
}

/**
 * Stable key for a `/match` route address. Includes normalized `spectate` so
 * switching between playing (`?code=ABCD`) and spectating
 * (`?code=ABCD&spectate=1`) the same room code triggers reconnection.
 */
export function matchRouteAddress(params: MatchRouteParams): string {
  return JSON.stringify([
    params.code,
    params.host,
    params.solo,
    normalizeSpectateParam(params.spectate),
  ]);
}

/** Map an active `JoinInfo` back to the `/match` query params that describe it. */
export function matchRouteParamsForJoin(info: JoinInfo): {
  code: string | undefined;
  host: string | undefined;
  spectate: '1' | undefined;
  solo: '1' | undefined;
} {
  if (info.kind === 'solo') {
    return { code: undefined, host: undefined, spectate: undefined, solo: '1' };
  }
  if (info.kind === 'lan') {
    return { code: info.code, host: info.hostUrl, spectate: undefined, solo: undefined };
  }
  return {
    code: info.code,
    host: undefined,
    spectate: info.spectate ? '1' : undefined,
    solo: undefined,
  };
}

/**
 * Canonicalize a LAN host URL so equivalent inputs (`192.168.1.42:7777`,
 * `http://192.168.1.42:7777/`, `ws://192.168.1.42:7777/ws`) compare equal
 * while distinct LAN hosts or ports compare unequal.
 */
export function normalizeLanHostUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed.includes('://') ? trimmed : `http://${trimmed}`);
    url.protocol = url.protocol === 'https:' || url.protocol === 'wss:' ? 'https:' : 'http:';
    const path = url.pathname.replace(/\/+$/, '');
    url.pathname = !path || path === '/' ? '/ws' : path;
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return trimmed.replace(/\/+$/, '').toLowerCase();
  }
}

/**
 * True when an active transport already matches the requested `/match` target
 * (same room, same transport kind, same normalized LAN host URL for LAN rooms,
 * and for online rooms the same spectate mode).
 */
export function isSameActiveMatchTarget(
  joinInfo: JoinInfo | null,
  target: PendingRouteJoin,
  opts: { isLanOrigin: boolean; currentOrigin?: string | undefined },
): boolean {
  if (!joinInfo || joinInfo.kind === 'solo') return false;
  if (joinInfo.code !== target.code) return false;
  const explicitHost =
    typeof target.host === 'string' && target.host.trim().length > 0 ? target.host : undefined;
  const targetIsLan = explicitHost !== undefined || opts.isLanOrigin;
  if (targetIsLan) {
    if (joinInfo.kind !== 'lan') return false;
    const targetHost = explicitHost ?? opts.currentOrigin;
    if (targetHost === undefined) return true;
    return normalizeLanHostUrl(joinInfo.hostUrl) === normalizeLanHostUrl(targetHost);
  }
  if (joinInfo.kind !== 'online') return false;
  return (joinInfo.spectate === true) === isSpectateParam(target.spectate);
}

/**
 * True on non-match utility routes where the root floating `FullscreenPrompt`
 * chip should stay hidden so it does not crowd utility headers or controls.
 * `/replays` stays enabled because `ReplayLibrary` reserves `CHIP_STRIP_W` for
 * the chip (and `three-menu.spec.ts` asserts alignment against it).
 */
export function shouldHideFullscreenPrompt(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return FULLSCREEN_PROMPT_HIDDEN_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}
