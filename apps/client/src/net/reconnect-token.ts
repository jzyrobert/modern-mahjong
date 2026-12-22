/**
 * Per-match reconnect token store.
 *
 * The server issues a secret `reconnectToken` in the initial `state`
 * response for seated players (PR #445). Persisting it in memory and
 * `sessionStorage` keyed by `matchCode` lets mid-drop reconnects,
 * foreground rejoins, and same-tab reloads authenticate their seat
 * takeover via `hello.reconnectToken` without leaking tokens across
 * browser sessions or unrelated rooms.
 */

const STORAGE_PREFIX = 'mj.reconnectToken.v1.';
const memoryTokens = new Map<string, string>();

function normalizeCode(matchCode: string): string {
  return matchCode.trim().toUpperCase();
}

function storageKey(code: string): string {
  return `${STORAGE_PREFIX}${code}`;
}

function readSessionStorage(key: string): string | null {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSessionStorage(key: string, value: string): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* private mode / quota — memory map still holds it */
  }
}

function removeSessionStorage(key: string): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* silent */
  }
}

export function getReconnectToken(matchCode: string): string | undefined {
  const code = normalizeCode(matchCode);
  if (!code) return undefined;
  const cached = memoryTokens.get(code);
  if (cached) return cached;
  const persisted = readSessionStorage(storageKey(code));
  if (persisted) {
    memoryTokens.set(code, persisted);
    return persisted;
  }
  return undefined;
}

export function setReconnectToken(matchCode: string, token: string): void {
  const code = normalizeCode(matchCode);
  const trimmed = token.trim();
  if (!code || !trimmed) return;
  memoryTokens.set(code, trimmed);
  writeSessionStorage(storageKey(code), trimmed);
}

export function clearReconnectToken(matchCode: string): void {
  const code = normalizeCode(matchCode);
  if (!code) return;
  memoryTokens.delete(code);
  removeSessionStorage(storageKey(code));
}

export function clearAllReconnectTokens(): void {
  for (const code of memoryTokens.keys()) {
    removeSessionStorage(storageKey(code));
  }
  memoryTokens.clear();
  if (typeof sessionStorage === 'undefined') return;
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
