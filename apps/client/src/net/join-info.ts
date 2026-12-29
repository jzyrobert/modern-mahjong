import { linkedServer } from './linked-server';

/**
 * Re-create info captured every time someone joins a match. The
 * provider mirrors this into both React state (so route components
 * can reconstruct the URL on reload — `/match?code=…&host=…` or
 * `?solo=1`) and a parallel ref (so callbacks that need the latest
 * value can read it without forcing a re-render).
 *
 * Lives in its own module so the `use-wire-router` and `use-reconnect`
 * hooks can import the type + helper without pulling in
 * `transport-context.tsx`'s React surface.
 */
export type JoinInfo =
  | { kind: 'online'; host: string; code: string; spectate?: boolean; quickMatch?: boolean }
  | { kind: 'lan'; hostUrl: string; code: string }
  /** `lesson` while the hand on the table is one that a tutorial lesson set up. */
  | { kind: 'solo'; lesson?: boolean };

/** The match code we stamp into the recorder header for a given join.
 *  Solo sessions don't have a server-assigned code, so they all share
 *  the sentinel `'SOLO'`. */
export function matchCodeFor(join: JoinInfo): string {
  return join.kind === 'solo' ? 'SOLO' : join.code;
}

/** The route of the match just joined. `app/match.tsx` reads it back on a reload. */
export function matchUrlFor(info: JoinInfo | null): string {
  if (!info) return '/match';
  // Solo gets `?solo=1` so a reload of the route can tell the auto-
  // rejoin effect (`app/match.tsx`) to look in localStorage for the
  // persisted engine snapshot rather than fall through to the
  // "stranded" recovery screen. The actual state-of-the-world lives
  // in `mj.activeMatch.solo.v1` — the URL param is just a hint that
  // there *should* be something to rebuild.
  if (info.kind === 'solo') return '/match?solo=1';
  const url = `/match?code=${encodeURIComponent(info.code)}`;
  // LAN — both code + hostUrl are required for a returning client to
  // re-establish the WS, so we encode both.
  if (info.kind === 'lan') return `${url}&host=${encodeURIComponent(info.hostUrl)}`;
  const seat = info.spectate ? `${url}&spectate=1` : url;
  const server = linkedServer();
  return server ? `${seat}&serverUrl=${encodeURIComponent(server)}` : seat;
}
