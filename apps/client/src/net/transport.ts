import {
  type ClientMessage,
  type ListLobbiesResponse,
  type LobbySummary,
  lobbySummarySchema,
  PROTOCOL_VERSION,
  type RuleConfig,
  type ServerMessage,
} from '@mahjong/protocol';
import { buildLobbyListUrl, type LobbyListFilters } from './lobby-filters';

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
/** How long an online connection may take to deliver the match before it counts as lost. */
export const FIRST_STATE_TIMEOUT_MS = 12_000;
/** How long, and how many, messages wait for the first listener of a new connection. */
export const EARLY_MESSAGES_MS = 5_000;
export const EARLY_MESSAGES_MAX = 32;

/**
 * Generic WebSocket-backed `Transport` factory shared by online + LAN flows.
 * Runs a lightweight periodic liveness probe when the socket has been idle
 * for `pingIntervalMs`; if no inbound message arrives within `pongTimeoutMs`,
 * closes the socket so the caller's backoff reconnect loop recovers zombie
 * connections (e.g. silent NAT / mobile radio drops).
 *
 * The app listens from React effects, which can run after a fast server has
 * answered. Messages from before the first listener wait for it, for a short
 * while, and so does the news that the server has closed the connection.
 */
export function createWsTransport(opts: WsTransportOptions): Transport {
  const WS = opts.WebSocketImpl ?? WebSocket;
  const ws = new WS(opts.wsUrl);
  const messageListeners = new Set<(m: ServerMessage) => void>();
  const statusListeners = new Set<(s: TransportStatus) => void>();
  let _status: TransportStatus = 'connecting';
  /** What status listeners know. Behind `_status` while early messages wait. */
  let shownStatus: TransportStatus = _status;
  let closed = false;
  /** Messages nobody has heard yet, or null once the first listener has been served. */
  let early: ServerMessage[] | null = [];
  let earlyTimer: ReturnType<typeof setTimeout> | null = null;

  const pingIntervalMs = opts.heartbeat?.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS;
  const pongTimeoutMs = opts.heartbeat?.pongTimeoutMs ?? DEFAULT_PONG_TIMEOUT_MS;
  let lastActivityAt = Date.now();
  let awaitingPong = false;
  let pingTimer: ReturnType<typeof setTimeout> | null = null;
  let pongTimer: ReturnType<typeof setTimeout> | null = null;

  function clearHeartbeat() {
    if (pingTimer !== null) {
      clearTimeout(pingTimer);
      pingTimer = null;
    }
    if (pongTimer !== null) {
      clearTimeout(pongTimer);
      pongTimer = null;
    }
    awaitingPong = false;
  }

  function scheduleHeartbeat() {
    if (pingTimer !== null) {
      clearTimeout(pingTimer);
      pingTimer = null;
    }
    if (closed || _status !== 'open' || pingIntervalMs <= 0 || awaitingPong) return;
    const delayMs = Math.max(50, pingIntervalMs - (Date.now() - lastActivityAt));
    pingTimer = setTimeout(() => {
      pingTimer = null;
      if (closed || _status !== 'open' || awaitingPong) return;
      const remaining = pingIntervalMs - (Date.now() - lastActivityAt);
      if (remaining > 0) {
        scheduleHeartbeat();
        return;
      }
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
        if (!closed && _status === 'open' && awaitingPong) {
          clearHeartbeat();
          ws.close();
        }
      }, pongTimeoutMs);
    }, delayMs);
  }

  function setStatus(s: TransportStatus) {
    _status = s;
    if (s === 'closed' && early !== null && early.length > 0) {
      if (messageListeners.size > 0) flushEarly();
      return;
    }
    showStatus();
  }

  function showStatus() {
    if (shownStatus === _status) return;
    shownStatus = _status;
    for (const cb of statusListeners) cb(_status);
  }

  function deliver(m: ServerMessage) {
    try {
      for (const cb of messageListeners) {
        if (closed) break;
        cb(m);
      }
    } catch {
      /* ignore */
    }
  }

  function dropEarly() {
    early = null;
    if (earlyTimer !== null) {
      clearTimeout(earlyTimer);
      earlyTimer = null;
    }
  }

  /** Nobody came for them. */
  function giveUpEarly() {
    dropEarly();
    showStatus();
  }

  function flushEarly() {
    if (early === null) return;
    // A listener may close the connection, which drops the rest.
    for (let i = 0; early !== null && i < early.length; i++) deliver(early[i] as ServerMessage);
    if (closed) return;
    dropEarly();
    showStatus();
  }

  function receive(m: ServerMessage) {
    if (messageListeners.size > 0) flushEarly();
    if (early === null) {
      deliver(m);
      return;
    }
    if (early.length >= EARLY_MESSAGES_MAX) {
      giveUpEarly();
      return;
    }
    early.push(m);
    earlyTimer ??= setTimeout(giveUpEarly, EARLY_MESSAGES_MS);
  }

  ws.addEventListener('open', () => {
    if (closed) {
      ws.close();
      return;
    }
    lastActivityAt = Date.now();
    setStatus('open');
    if (closed) return;
    ws.send(JSON.stringify(opts.hello));
    scheduleHeartbeat();
  });
  ws.addEventListener('close', () => {
    clearHeartbeat();
    if (closed) return;
    setStatus('closed');
  });
  ws.addEventListener('message', (ev) => {
    if (closed) return;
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
      receive(m);
    } catch {
      /* ignore */
    } finally {
      scheduleHeartbeat();
    }
  });

  return {
    send(msg) {
      if (closed || _status !== 'open') return;
      ws.send(JSON.stringify(msg));
    },
    onMessage(cb) {
      if (closed) return () => {};
      // In a microtask, so that listeners added together all hear them.
      if (early !== null && messageListeners.size === 0) void Promise.resolve().then(flushEarly);
      messageListeners.add(cb);
      return () => messageListeners.delete(cb);
    },
    onStatus(cb) {
      if (closed) {
        cb(_status);
        return () => {};
      }
      statusListeners.add(cb);
      cb(shownStatus);
      return () => statusListeners.delete(cb);
    },
    status() {
      return _status;
    },
    close() {
      if (closed) return;
      closed = true;
      _status = 'closed';
      clearHeartbeat();
      dropEarly();
      // Closing takes a moment, and a room that ends because this player left
      // it still says goodbye: that message is for the others. Also clear
      // status listeners so an explicit close does not fire a stale async
      // `'closed'` event into a caller that has already swapped transports.
      messageListeners.clear();
      statusListeners.clear();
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
  /** Opt in to quick-match countdown & automatic bot-fill when joining via Quick Match. */
  quickMatch?: boolean | undefined;
  /** Preferred minimum faan to seed when creating/opening a quick-match room. */
  faanMin?: RuleConfig['faanMin'] | undefined;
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
    ...(opts.quickMatch
      ? {
          quickMatch: true,
          ...(opts.faanMin !== undefined ? { faanMin: opts.faanMin } : {}),
        }
      : {}),
    ...(opts.reconnectToken ? { reconnectToken: opts.reconnectToken } : {}),
  };
}

export const FETCH_LOBBY_LIST_TIMEOUT_MS = 10_000;

export interface FetchLobbyListOptions {
  /** Optional caller abort signal (e.g. filter change, refresh, modal close). */
  signal?: AbortSignal | undefined;
  /** Request timeout in ms. `0` disables the timeout timer. Defaults to 10 s. */
  timeoutMs?: number | undefined;
}

/**
 * Fetch the server's public lobby list. Returns `null` on any network,
 * abort, timeout, HTTP, or schema-validation error; the caller is expected
 * to surface a "Couldn't reach server" affordance in that case. Older
 * servers (no `/lobbies` endpoint) return a 404 → mapped to null so the
 * lobby-browser UI degrades gracefully.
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
  opts?: FetchLobbyListOptions,
): Promise<ListLobbiesResponse | null> {
  if (opts?.signal?.aborted) return null;
  const timeoutMs = opts?.timeoutMs ?? FETCH_LOBBY_LIST_TIMEOUT_MS;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const onExternalAbort = () => controller?.abort();
  opts?.signal?.addEventListener('abort', onExternalAbort, { once: true });
  if (timeoutMs > 0 && controller) {
    timeoutId = setTimeout(() => {
      controller.abort();
    }, timeoutMs);
  }
  try {
    const endpoint = buildLobbyListUrl(host, filters);
    const res = await fetch(endpoint, {
      method: 'GET',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (opts?.signal?.aborted || controller?.signal.aborted || !res.ok) return null;
    const data: unknown = await res.json();
    if (opts?.signal?.aborted || controller?.signal.aborted) return null;
    if (
      typeof data !== 'object' ||
      data === null ||
      Array.isArray(data) ||
      !Array.isArray((data as { lobbies?: unknown }).lobbies)
    ) {
      return null;
    }
    const rawLobbies = (data as { lobbies: unknown[] }).lobbies;
    const lobbies: LobbySummary[] = [];
    for (const entry of rawLobbies) {
      const parsed = lobbySummarySchema.safeParse(entry);
      if (!parsed.success) return null;
      lobbies.push(parsed.data as LobbySummary);
    }
    return { lobbies };
  } catch {
    return null;
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
    opts?.signal?.removeEventListener('abort', onExternalAbort);
  }
}
