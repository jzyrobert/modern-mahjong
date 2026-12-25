import type { JoinInfo } from './join-info';

/**
 * Per-match reconnect token store.
 *
 * The server issues a secret `reconnectToken` in the initial `state`
 * response for seated players (PR #445). Persisting it in memory and
 * `sessionStorage` lets mid-drop reconnects, foreground rejoins, and
 * same-tab reloads authenticate their seat takeover via
 * `hello.reconnectToken` without leaking tokens across browser sessions
 * or unrelated rooms.
 *
 * Whoever holds the token holds the seat, and a link can name any LAN host
 * along with the code of a room elsewhere. So a token is filed under its
 * server as well as its room, and only ever goes back to that server.
 */

type ServerJoin = Exclude<JoinInfo, { kind: 'solo' }>;

const STORAGE_PREFIX = 'mj.reconnectToken.v1.';
/** By storage key. */
const memoryTokens = new Map<string, string>();

function normalizeCode(matchCode: string): string {
  return matchCode.trim().toUpperCase();
}

function storageKey(join: ServerJoin): string {
  const server = join.kind === 'lan' ? join.hostUrl : join.host;
  return `${STORAGE_PREFIX}${server} ${normalizeCode(join.code)}`;
}

function readSessionStorage(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSessionStorage(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* full, blocked or absent — memory map still holds it */
  }
}

function removeSessionStorage(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* silent */
  }
}

/**
 * Tabs that are open across an update hold their token under the room code
 * alone. It came from the server that goes with the page: the LAN host that
 * serves it, or else the online one.
 */
function adoptTokenWithoutServer(join: ServerJoin): string | null {
  const key = `${STORAGE_PREFIX}${normalizeCode(join.code)}`;
  const token = readSessionStorage(key);
  if (!token || (join.kind === 'lan' && join.hostUrl !== window.location.origin)) return null;
  removeSessionStorage(key);
  setReconnectToken(join, token);
  return token;
}

export function getReconnectToken(join: ServerJoin): string | undefined {
  const key = storageKey(join);
  return (
    memoryTokens.get(key) ?? readSessionStorage(key) ?? adoptTokenWithoutServer(join) ?? undefined
  );
}

export function setReconnectToken(join: ServerJoin, token: string): void {
  const trimmed = token.trim();
  if (!trimmed) return;
  const key = storageKey(join);
  memoryTokens.set(key, trimmed);
  writeSessionStorage(key, trimmed);
}

export function clearReconnectToken(join: ServerJoin): void {
  const key = storageKey(join);
  memoryTokens.delete(key);
  removeSessionStorage(key);
}

export function clearAllReconnectTokens(): void {
  memoryTokens.clear();
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k?.startsWith(STORAGE_PREFIX)) toRemove.push(k);
    }
    for (const k of toRemove) sessionStorage.removeItem(k);
  } catch {
    /* silent */
  }
}
