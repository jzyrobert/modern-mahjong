import { type MutableRefObject, useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useGame } from '../state/game';
import type { JoinInfo } from './join-info';
import type { Transport } from './transport';

interface UseReconnectOnForegroundArgs {
  reconnectInfoRef: MutableRefObject<JoinInfo | null>;
  /** Why the server turned this client away, or null: only the player may retry then. */
  refusalRef: MutableRefObject<string | null>;
  /** The connection in use, or null once it is lost. */
  transportRef: MutableRefObject<Transport | null>;
  joinOnline: (code: string, opts?: { asSpectator?: boolean }) => void;
  joinLan: (hostUrl: string, code: string) => void;
}

/**
 * Listens for `AppState` inactive/background → active transitions and
 * re-joins the last online or LAN match, unless the server refused it.
 * A browser that gets its network back also re-joins a lost online match
 * at once, instead of waiting out the backoff or its last retry.
 *
 * We don't proactively close the socket on background — short screen
 * locks shouldn't kick the user off their match. On foreground we
 * always rebuild the online/LAN socket because on Android the OS can
 * suspend the underlying WebSocket within seconds of the app being
 * backgrounded WITHOUT firing a `close` event — the socket sits in a
 * zombie `open` state until TCP-level retransmits eventually time out,
 * which the user perceives as the lobby being stuck reconnecting for
 * 20–30 s. The pre-2026-05 logic only rejoined when `transport` was
 * already null (the iOS pattern, where a long-suspended WS does flip
 * to `closed`); the Android zombie window had no such trigger.
 *
 * Forcing a fresh socket on every foreground edge is safe: the
 * caller's `swap` closes the previous transport, the server's
 * 5-minute reconnect grace reseats us by playerId, and
 * `MatchSession.snapshot/restore` round-trips the engine state so the
 * user lands back where they were. Solo has no socket and stays alive
 * across visibility flips by design — the in-process bot loop has no
 * server snapshot to restore.
 */
export function useReconnectOnForeground({
  reconnectInfoRef,
  refusalRef,
  transportRef,
  joinOnline,
  joinLan,
}: UseReconnectOnForegroundArgs): void {
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      const prev = appStateRef.current;
      appStateRef.current = next;
      if (prev.match(/inactive|background/) && next === 'active') {
        const info = reconnectInfoRef.current;
        if (!info || info.kind === 'solo' || refusalRef.current !== null) return;
        // Do not re-dial an unestablished or abandoned join (e.g. a failed
        // lobby join left behind after the user navigated to /puzzle or /calculator).
        if (useGame.getState().state === null) return;
        if (info.kind === 'online') {
          joinOnline(info.code, info.spectate ? { asSpectator: true } : undefined);
        } else if (info.kind === 'lan') joinLan(info.hostUrl, info.code);
      }
    });
    return () => sub.remove();
  }, [joinOnline, joinLan, reconnectInfoRef, refusalRef]);

  useEffect(() => {
    // React Native has a `window` without events.
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const onOnline = () => {
      const info = reconnectInfoRef.current;
      if (info?.kind !== 'online' || transportRef.current !== null) return;
      if (refusalRef.current !== null || useGame.getState().state === null) return;
      // Coming back to the page re-joins by itself.
      if (AppState.currentState !== 'active') return;
      joinOnline(info.code, info.spectate ? { asSpectator: true } : undefined);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [joinOnline, reconnectInfoRef, refusalRef, transportRef]);
}
