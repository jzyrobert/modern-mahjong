import {
  type ClientMessage,
  type ListLobbiesResponse,
  PROTOCOL_VERSION,
  type ServerMessage,
} from '@mahjong/protocol';
import { type LobbyListFilters, buildLobbyListUrl } from './lobby-filters';

export type TransportStatus = 'connecting' | 'open' | 'closed';

export interface Transport {
  send(msg: ClientMessage): void;
  onMessage(cb: (msg: ServerMessage) => void): () => void;
  onStatus(cb: (s: TransportStatus) => void): () => void;
  status(): TransportStatus;
  close(): void;
}

export interface HeartbeatOptions {
  /** Idle interval before sending a liveness probe (ms). 0 disables heartbeat. */
  pingIntervalMs?: number;
  /** Maximum wait for a server reply before treating the socket as zombie and closing (ms). */
  pongTimeoutMs?: number;
}

export interface WsTransportOptions {
  /** Fully-formed WebSocket URL. */
  wsUrl: string;
  /** Hello payload to send immediately on `open`. */
  hello: ClientMessage & { t: 'hello' };
  /** Periodic ping/pong liveness check tuning (defaults: 25 s interval, 10 s timeout). */
  heartbeat?: HeartbeatOptions | undefined;
  /** Injectable WebSocket constructor for unit tests. */
  WebSocketImpl?: typeof WebSocket | undefined;
}

export const DEFAULT_PING_INTERVAL_MS = 25_000;
export const DEFAULT_PONG_TIMEOUT_MS = 10_000;

/**
 * Generic WebSocket-backed `Transport` factory shared by online + LAN flows.
 * Runs a lightweight periodic liveness probe when the socket has been idle
 * for `pingIntervalMs`; if no inbound message arrives within `pongTimeoutMs`,
 * closes the socket so the caller's backoff reconnect loop recovers zombie
 * connections (e.g. silent NAT / mobile radio drops).
 */
export function createWsTransport(opts: WsTransportOptions): Transport {
  const WS = opts.WebSocketImpl ?? WebSocket;
  const ws = new WS(opts.wsUrl);
  const messageListeners = new Set<(m: ServerMessage) => void>();
  const statusListeners = new Set<(s: TransportStatus) => void>();
  let _status: TransportStatus = 'connecting';

  const pingIntervalMs = opts.heartbeat?.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS;
  const pongTimeoutMs = opts.heartbeat?.pongTimeoutMs ?? DEFAULT_PONG_TIMEOUT_MS;
  let lastActivityAt = Date.now();
  let awaitingPong = false;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let pongTimer: ReturnType<typeof setTimeout> | null = null;

  function clearHeartbeat() {
    if (pingTimer !== null) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    if (pongTimer !== null) {
      clearTimeout(pongTimer);
      pongTimer = null;
    }
    awaitingPong = false;
  }

  function startHeartbeat() {
    clearHeartbeat();
    if (pingIntervalMs <= 0) return;
    pingTimer = setInterval(
      () => {
        if (_status !== 'open' || awaitingPong) return;
        if (Date.now() - lastActivityAt < pingIntervalMs) return;
        awaitingPong = true;
        try {
          ws.send(JSON.stringify({ t: 'ping' }));
        } catch {
          clearHeartbeat();
          ws.close();
          return;
        }
        pongTimer = setTimeout(() => {
          pongTimer = null;
          if (_status === 'open' && awaitingPong) {
            clearHeartbeat();
            ws.close();
          }
        }, pongTimeoutMs);
      },
      Math.min(pingIntervalMs, 5_000),
    );
  }

  function setStatus(s: TransportStatus) {
    if (_status === s) return;
    _status = s;
    for (const cb of statusListeners) cb(s);
  }

  ws.addEventListener('open', () => {
    lastActivityAt = Date.now();
    setStatus('open');
    ws.send(JSON.stringify(opts.hello));
    startHeartbeat();
  });
  ws.addEventListener('close', () => {
    clearHeartbeat();
    setStatus('closed');
  });
  ws.addEventListener('message', (ev) => {
    lastActivityAt = Date.now();
    const hadPendingPing = awaitingPong;
    if (awaitingPong) {
      awaitingPong = false;
      if (pongTimer !== null) {
        clearTimeout(pongTimer);
        pongTimer = null;
      }
    }
    try {
      const m = JSON.parse(typeof ev.data === 'string' ? ev.data : '') as ServerMessage;
      // Older servers without an explicit `ping` handler reply with
      // `BAD_MESSAGE`, which still confirms the TCP socket is alive.
      // Swallow that synthetic probe error so UI/wire-router logs stay clean.
      if (hadPendingPing && m.t === 'error' && m.code === 'BAD_MESSAGE') return;
      for (const cb of messageListeners) cb(m);
    } catch {
      /* ignore */
    }
  });

  return {
    send(msg) {
      if (_status === 'open') ws.send(JSON.stringify(msg));
    },
    onMessage(cb) {
      messageListeners.add(cb);
      return () => messageListeners.delete(cb);
    },
    onStatus(cb) {
      statusListeners.add(cb);
      cb(_status);
      return () => statusListeners.delete(cb);
    },
    status() {
      return _status;
    },
    close() {
      clearHeartbeat();
      // Closing takes a moment, and a room that ends because this player left
      // it still says goodbye: that message is for the others.
      messageListeners.clear();
      ws.close();
    },
  };
}

interface MatchOptions {
  matchCode: string;
  playerId: string;
  displayName: string;
  /**
   * Force spectate mode on `hello` even when seats are open. The server
   * skips seat assignment and routes the connection into the viewer
   * pool, so the client lands on `you === 'spectator'`. Used by the
   * lobby-browser "Watch" affordance.
   */
  spectate?: boolean | undefined;
  /**
   * Optional per-match secret reconnect token returned by the server in the
   * initial `state` message, sent on `hello` to authenticate mid-drop seat
   * takeovers.
   */
  reconnectToken?: string | undefined;
  heartbeat?: HeartbeatOptions | undefined;
}

/** Online transport via partysocket-routed WebSocket. */
export function createOnlineTransport(opts: { host: string } & MatchOptions): Transport {
  const url = new URL(`/parties/match-room/${opts.matchCode}`, opts.host);
  url.searchParams.set('playerId', opts.playerId);
  url.searchParams.set('name', opts.displayName);
  return createWsTransport({
    wsUrl: url.toString().replace(/^http/, 'ws'),
    hello: helloFor(opts),
    heartbeat: opts.heartbeat,
  });
}

/**
 * LAN transport: connects to the host's bundled WebSocket server. The
 * `hostUrl` is a typed-in or QR-scanned `http://lan-ip:port` (or
 * `ws://lan-ip:port`, or just `lan-ip:port`) that the host advertises; we
 * always upgrade to a `ws://...path` URL pointing at the well-known `/ws`
 * endpoint exposed by the host's native LanServer plugin.
 */
export function createLanTransport(opts: { hostUrl: string } & MatchOptions): Transport {
  const url = new URL(opts.hostUrl.includes('://') ? opts.hostUrl : `http://${opts.hostUrl}`);
  // Force the websocket protocol; the LAN host is plain http (no LAN cert).
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  if (!url.pathname || url.pathname === '/') url.pathname = '/ws';
  url.searchParams.set('matchCode', opts.matchCode);
  url.searchParams.set('playerId', opts.playerId);
  url.searchParams.set('name', opts.displayName);
  return createWsTransport({
    wsUrl: url.toString(),
    hello: helloFor(opts),
    heartbeat: opts.heartbeat,
  });
}

function helloFor(opts: MatchOptions): ClientMessage & { t: 'hello' } {
  return {
    t: 'hello',
    playerId: opts.playerId,
    displayName: opts.displayName,
    matchCode: opts.matchCode,
    protocolVersion: PROTOCOL_VERSION,
    ...(opts.spectate ? { spectate: true } : {}),
    ...(opts.reconnectToken ? { reconnectToken: opts.reconnectToken } : {}),
  };
}

/**
 * Fetch the server's public lobby list. Returns `null` on any network /
 * parse error; the caller is expected to surface a "Couldn't reach
 * server" affordance in that case. Older servers (no `/lobbies`
 * endpoint) return a 404 → mapped to null so the lobby-browser UI
 * degrades gracefully.
 *
 * Accepts both http(s):// and ws(s):// hosts — the e2e test setup
 * passes `ws://` via the `?serverUrl=…` override, so we rewrite to
 * http(s) for the fetch (the test server exposes both protocols on
 * the same port). Mirrors `createOnlineTransport`'s symmetric
 * rewrite of http → ws on the WS upgrade URL.
 */
export async function fetchLobbyList(
  host: string,
  filters?: LobbyListFilters,
): Promise<ListLobbiesResponse | null> {
  try {
    const endpoint = buildLobbyListUrl(host, filters);
    const res = await fetch(endpoint, { method: 'GET' });
    if (!res.ok) return null;
    return (await res.json()) as ListLobbiesResponse;
  } catch {
    return null;
  }
}

/**
 * True when the page is being served from a private-range LAN IP — i.e.,
 * the user opened a host's QR URL in their browser. We use this to
 * default the lobby UX into "LAN guest" mode.
 */
export function isLanOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') return false;
  return (
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /\.local$/.test(host)
  );
}
