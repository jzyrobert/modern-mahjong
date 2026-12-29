import {
  type LiveConnectionInfo,
  MatchSession,
  type MatchSessionSnapshot,
  type Outbound,
} from '@mahjong/match-session';
import { type LobbySummary, MAX_WS_MESSAGE_BYTES, type ServerMessage } from '@mahjong/protocol';
import { type Connection, type ConnectionContext, Server, type WSMessage } from 'partyserver';
import { logEvent } from './log.js';
import { dayOf } from './stats.js';

export { botByKind } from '@mahjong/match-session';

interface MatchRoomEnv {
  LobbyRegistry?: DurableObjectNamespace;
  STATS?: D1Database;
  STATS_DB?: D1Database;
  QUICK_MATCH_COUNTDOWN_MS?: string;
}

const STORAGE_KEY = 'session-snapshot';
const LOBBY_RETRY_KEY = 'lobby-retry';
/** Refresh `LobbyRegistry` every 2 min (< its 5-min stale cap) while active. */
export const LOBBY_HEARTBEAT_MS = 2 * 60 * 1000;
/** Wait after a failed `LobbyRegistry` call. Doubles per failure in a row, up to the heartbeat. */
const LOBBY_RETRY_MS = 15 * 1000;

/** Per-WS state we persist via partyserver `Connection.setState`. Survives DO hibernation. */
interface ConnState {
  playerId?: string;
  spectate?: boolean;
}

interface StoredRoom extends MatchSessionSnapshot {
  /** Match code, so an alarm can name a cold room before a request or socket does. */
  room?: string;
  /** Last known game/grace alarm deadline from `MatchSession`, restored across hibernation. */
  sessionAlarmDeadline?: number;
  /** Deterministic key of the last completed hand already written to D1. */
  lastRecordedHandKey?: string;
  /** Deterministic key of the last completed east/full match already written to D1. */
  lastRecordedMatchKey?: string;
}

/** `LobbyRegistry` calls failing in a row. Stored, because idle rooms hibernate between retries. */
interface LobbyRetry {
  failures: number;
  at: number;
  /** Pending registry operation (`register` when omitted for backwards compatibility). */
  action?: 'register' | 'unregister';
  /** Room code fallback so an alarm can retry `/unregister` even after `STORAGE_KEY` is deleted. */
  room?: string;
}

/** Immutable snapshot of a completed hand captured synchronously before async `ioQueue` execution. */
interface PendingHandRecord {
  readonly handKey: string;
  readonly room: string | null;
  readonly publicHandSeed: number;
  readonly handNo: number;
  readonly outcome: 'win' | 'draw';
  readonly winnerKind: 'human' | 'bot' | null;
  readonly selfDraw: number | null;
  readonly faan: number | null;
  readonly patterns: string | null;
  readonly startedAtMs: number | null;
  readonly discards: number;
  readonly recordedAtMs: number;
}

/** Immutable snapshot of a completed east/full match captured synchronously before async `ioQueue` execution. */
interface PendingMatchRecord {
  readonly matchKey: string;
  readonly room: string | null;
  readonly matchLength: 'east' | 'full';
  readonly totalHands: number;
  readonly draws: number;
  readonly windsCompleted: number;
  readonly winnerSeat: number | null;
  readonly humans: number;
  readonly bots: number;
  readonly botKindsStr: string | null;
  readonly startedAtMs: number | null;
  readonly recordedAtMs: number;
}

/** Lightweight in-memory operational counters per DO room (never persisted to DO storage). */
export interface MatchRoomMetrics {
  messagesHandled: number;
  errorsReturned: number;
  rateLimitedCount: number;
  hibernationWakes: number;
}

interface TokenBucket {
  tokens: number;
  lastRefillMs: number;
}

const GENERAL_BURST = 30;
const GENERAL_RATE_PER_MS = 10 / 1_000;
const CHAT_BURST = 5;
const CHAT_RATE_PER_MS = 0.5 / 1_000;
/** Hard upper bound on per-socket rate-limit buckets tracked in memory per DO room. */
export const MAX_SOCKET_BUCKETS = 256;
/** Hard upper bound on concurrent WebSocket connections accepted by a single MatchRoom DO. */
export const MAX_ROOM_CONNECTIONS = 64;

const textEncoder = new TextEncoder();

function consumeToken(bucket: TokenBucket, max: number, ratePerMs: number, now: number): boolean {
  const elapsed = Math.max(0, now - bucket.lastRefillMs);
  bucket.tokens = Math.min(max, bucket.tokens + elapsed * ratePerMs);
  bucket.lastRefillMs = now;
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}

function byteLengthOf(raw: WSMessage): number {
  if (typeof raw === 'string') return textEncoder.encode(raw).byteLength;
  return raw.byteLength;
}

/**
 * Authoritative match room. One Durable Object per match code. Owns a
 * `MatchSession` that handles all game logic; this class translates
 * partyserver lifecycle calls into session inputs and dispatches
 * `Outbound` effects to sockets, DO storage, alarms, `LobbyRegistry`,
 * and authoritative D1 hand stats.
 */
export class MatchRoom extends Server {
  static override options = { hibernate: true };

  private session: MatchSession;
  private lastSummaryJSON: string | null = null;
  private lastSummarySentAt = 0;
  private mayBeRegisteredInLobby = false;
  private lobbyRetry: LobbyRetry | null = null;
  private hasStoredSnapshot = false;
  private lastPersistedRevision = -1;
  private lastPersistedAlarmDeadline: number | null = null;
  private lastPersistedHandKey: string | null = null;
  private lastPersistedMatchKey: string | null = null;
  private sessionAlarmDeadline: number | null = null;
  private armedAlarmDeadline: number | null = null;
  private lastLobbySyncDeadline: number | null = null;
  private lastRecordedHandKey: string | null = null;
  private lastRecordedMatchKey: string | null = null;
  private inFlightHandKey: string | null = null;
  private inFlightMatchKey: string | null = null;
  private pendingHandRecords = new Map<string, PendingHandRecord>();
  private pendingMatchRecords = new Map<string, PendingMatchRecord>();
  private ioQueue: Promise<void> = Promise.resolve();
  private generalBuckets = new Map<string, TokenBucket>();
  private chatBuckets = new Map<string, TokenBucket>();
  private messagesHandled = 0;
  private errorsReturned = 0;
  private rateLimitedCount = 0;
  private hibernationWakes = 0;

  constructor(ctx: DurableObjectState, env: MatchRoomEnv) {
    super(ctx, env as Cloudflare.Env);
    const rawCountdown = env?.QUICK_MATCH_COUNTDOWN_MS;
    const parsedCountdown =
      typeof rawCountdown === 'string' && rawCountdown.trim().length > 0
        ? Number(rawCountdown)
        : Number.NaN;
    this.session = new MatchSession(
      Number.isFinite(parsedCountdown) && parsedCountdown >= 0
        ? { quickMatchCountdownMs: parsedCountdown }
        : undefined,
    );
  }

  /**
   * Match code, or `null` while nothing has named this instance yet:
   * partyserver's own `name` throws until then.
   */
  private get code(): string | null {
    try {
      return this.name || null;
    } catch {
      return null;
    }
  }

  /**
   * Bootstrap the room name via `setName()` on runtimes that do not yet
   * populate `ctx.id.name` (e.g. local Wrangler 3 / older workerd), so the
   * `__ps_name` fallback is persisted in DO storage and survives hibernation.
   * Modern runtimes with `ctx.id.name` bypass this completely.
   */
  override async fetch(request: Request): Promise<Response> {
    if (!this.ctx?.id?.name && this.code === null) {
      const room = request.headers.get('x-partykit-room');
      if (room) await this.setName(room);
    }
    return super.fetch(request);
  }

  override async onStart(): Promise<void> {
    this.hibernationWakes += 1;
    if (this.code) this.session.setExpectedMatchCode(this.code);
    const snap = await this.ctx?.storage?.get<StoredRoom>(STORAGE_KEY);
    const hadConnectedHumanBeforeWake =
      snap !== undefined &&
      snap !== null &&
      typeof snap === 'object' &&
      snap.seats !== undefined &&
      snap.seats !== null &&
      typeof snap.seats === 'object'
        ? Object.values(snap.seats).some(
            (seat) =>
              seat !== null &&
              typeof seat === 'object' &&
              seat.playerId !== null &&
              seat.disconnectedSinceMs === null,
          )
        : false;
    if (snap) {
      this.hasStoredSnapshot = true;
      this.session.restore(snap);
      this.lastPersistedRevision = this.session.getStateRevision();
      this.sessionAlarmDeadline =
        typeof snap.sessionAlarmDeadline === 'number' && Number.isFinite(snap.sessionAlarmDeadline)
          ? snap.sessionAlarmDeadline
          : null;
      this.lastRecordedHandKey =
        typeof snap.lastRecordedHandKey === 'string' ? snap.lastRecordedHandKey : null;
      this.lastRecordedMatchKey =
        typeof snap.lastRecordedMatchKey === 'string' ? snap.lastRecordedMatchKey : null;
      this.lastPersistedAlarmDeadline = this.sessionAlarmDeadline;
      this.lastPersistedHandKey = this.lastRecordedHandKey;
      this.lastPersistedMatchKey = this.lastRecordedMatchKey;
    }
    this.lobbyRetry = (await this.ctx?.storage?.get<LobbyRetry>(LOBBY_RETRY_KEY)) ?? null;
    this.lastLobbySyncDeadline = this.lobbyRetry?.at ?? null;
    const live: LiveConnectionInfo[] = [];
    const liveIds = new Set<string>();
    for (const conn of this.getConnections<ConnState>()) {
      liveIds.add(conn.id);
      live.push({
        connectionId: conn.id,
        playerId: conn.state?.playerId ?? null,
        spectate: conn.state?.spectate === true,
      });
    }
    this.pruneStaleBuckets(liveIds);
    logEvent('info', 'room_start', {
      room: this.code,
      restored: Boolean(snap),
      liveConnections: live.length,
      diagnostics: this.session.getDiagnostics(),
    });
    if (snap || live.length > 0) {
      const outs = this.session.reconcileConnections(live);
      const summaryAfterWake = this.buildLobbySummary();
      if (snap && (hadConnectedHumanBeforeWake || summaryAfterWake !== null)) {
        this.mayBeRegisteredInLobby = true;
      }
      const forceUnregister = hadConnectedHumanBeforeWake && summaryAfterWake === null;
      await this.dispatch(outs, forceUnregister ? { forceUnregister: true } : undefined);
    }
  }

  override onConnect(conn: Connection, ctx: ConnectionContext): void {
    void ctx;
    if (this.code) this.session.setExpectedMatchCode(this.code);
    if (this.countActiveConnections(conn.id) > MAX_ROOM_CONNECTIONS) {
      this.errorsReturned += 1;
      logEvent('warn', 'room_connection_cap_exceeded', {
        room: this.code,
        connId: conn.id,
        maxConnections: MAX_ROOM_CONNECTIONS,
      });
      try {
        conn.send(
          JSON.stringify({
            t: 'error',
            code: 'ROOM_FULL',
            detail: 'too many connections to room',
          } satisfies ServerMessage),
        );
      } catch {
        // Ignore send errors on a socket we are immediately closing.
      }
      conn.close(1013, 'room connection limit reached');
      return;
    }
    conn.send(JSON.stringify({ t: 'pong' } satisfies ServerMessage));
  }

  override async onMessage(conn: Connection, raw: WSMessage): Promise<void> {
    this.messagesHandled += 1;
    if (this.code) this.session.setExpectedMatchCode(this.code);
    const now = Date.now();
    if (!this.allowMessage(conn.id, now, false)) {
      this.rateLimitedCount += 1;
      this.errorsReturned += 1;
      logEvent('warn', 'rate_limited', { room: this.code, connId: conn.id, kind: 'ws' });
      conn.send(
        JSON.stringify({
          t: 'error',
          code: 'RATE_LIMIT',
          detail: 'too many messages',
        } satisfies ServerMessage),
      );
      return;
    }

    if (byteLengthOf(raw) > MAX_WS_MESSAGE_BYTES) {
      this.errorsReturned += 1;
      logEvent('warn', 'frame_too_large', { room: this.code, connId: conn.id });
      conn.send(
        JSON.stringify({
          t: 'error',
          code: 'TOO_LARGE',
          detail: 'message exceeds size limit',
        } satisfies ServerMessage),
      );
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      this.errorsReturned += 1;
      conn.send(
        JSON.stringify({
          t: 'error',
          code: 'PARSE',
          detail: 'invalid JSON',
        } satisfies ServerMessage),
      );
      return;
    }

    const msgType =
      typeof parsed === 'object' && parsed !== null ? (parsed as { t?: unknown }).t : undefined;

    if (msgType === 'chat' && !this.allowMessage(conn.id, now, true)) {
      this.rateLimitedCount += 1;
      this.errorsReturned += 1;
      logEvent('warn', 'rate_limited', { room: this.code, connId: conn.id, kind: 'chat' });
      conn.send(
        JSON.stringify({
          t: 'error',
          code: 'RATE_LIMIT',
          detail: 'chat rate limit exceeded',
        } satisfies ServerMessage),
      );
      return;
    }

    const outs = this.session.applyClientMessage(conn.id, parsed);

    // Only persist `conn.setState` AFTER `MatchSession` validates `hello`
    // and confirms seat or spectator assignment. Never store an unverified
    // `playerId` or attach a seated `playerId` onto a spectator socket.
    if (msgType === 'hello') {
      const assignedSeat = this.session.seatForConnection(conn.id);
      if (assignedSeat !== null) {
        const confirmedPlayerId = this.session.playerIdForConnection(conn.id);
        if (confirmedPlayerId) {
          conn.setState({ playerId: confirmedPlayerId, spectate: false } satisfies ConnState);
        }
      } else if (this.session.isSpectator(conn.id)) {
        conn.setState({ spectate: true } satisfies ConnState);
      }
    }

    await this.dispatch(outs);
  }

  override async onClose(conn: Connection): Promise<void> {
    this.dropSocketBuckets(conn.id);
    const outs = this.session.detachConnection(conn.id);
    logEvent('info', 'room_close', {
      room: this.code,
      connId: conn.id,
      diagnostics: this.session.getDiagnostics(),
      metrics: this.getRoomMetrics(),
    });
    await this.dispatch(outs, { unregisterIfEmpty: true });
  }

  override async onError(conn: Connection, error: unknown): Promise<void> {
    this.dropSocketBuckets(conn.id);
    try {
      conn.setState({} satisfies ConnState);
    } catch {
      // Ignore state-clearing errors on an already-errored socket.
    }
    try {
      conn.close(1011, 'socket error');
    } catch {
      // Ignore close errors on an already-errored socket.
    }
    const outs = this.session.detachConnection(conn.id);
    logEvent('warn', 'room_ws_error', {
      room: this.code,
      connId: conn.id,
      error: String(error),
      diagnostics: this.session.getDiagnostics(),
    });
    await this.dispatch(outs, { unregisterIfEmpty: true });
  }

  /**
   * An alarm is often the first thing a hibernated room hears, before any request
   * or socket has named it. Name it here, then let partyserver restore the session
   * through `onStart()` before `onAlarm()` runs: skipping that step dispatches a
   * blank session, which overwrites the stored match.
   */
  override async alarm(): Promise<void> {
    if (this.code === null) {
      const stored = await this.ctx.storage.get<StoredRoom>(STORAGE_KEY);
      const retry = stored?.room ? null : await this.ctx.storage.get<LobbyRetry>(LOBBY_RETRY_KEY);
      const code = stored?.room ?? retry?.room ?? this.codeFromSockets();
      if (code) await this.setName(code);
    }
    await super.alarm();
  }

  /** Rooms stored before their code was still carry it on every hibernated socket. */
  private codeFromSockets(): string | null {
    for (const conn of this.getConnections()) {
      if (conn.server) return conn.server;
    }
    return null;
  }

  override async onAlarm(): Promise<void> {
    this.sessionAlarmDeadline = null;
    this.armedAlarmDeadline = null;
    this.pruneStaleBuckets();
    await this.dispatch(this.session.fireAlarm(Date.now()), { fromAlarm: true });
  }

  /** Read-only count of active per-socket rate-limit buckets (for diagnostics & tests). */
  getRateLimiterStats(): { general: number; chat: number } {
    return { general: this.generalBuckets.size, chat: this.chatBuckets.size };
  }

  /** Read-only snapshot of lightweight in-memory operational counters for this room. */
  getRoomMetrics(): MatchRoomMetrics {
    return {
      messagesHandled: this.messagesHandled,
      errorsReturned: this.errorsReturned,
      rateLimitedCount: this.rateLimitedCount,
      hibernationWakes: this.hibernationWakes,
    };
  }

  private dropSocketBuckets(connId: string): void {
    this.generalBuckets.delete(connId);
    this.chatBuckets.delete(connId);
  }

  private pruneStaleBuckets(knownLiveIds?: ReadonlySet<string>): void {
    if (this.generalBuckets.size === 0 && this.chatBuckets.size === 0) return;
    let liveIds = knownLiveIds;
    if (!liveIds) {
      const ids = new Set<string>();
      for (const conn of this.getConnections()) ids.add(conn.id);
      liveIds = ids;
    }
    for (const id of this.generalBuckets.keys()) {
      if (!liveIds.has(id)) this.generalBuckets.delete(id);
    }
    for (const id of this.chatBuckets.keys()) {
      if (!liveIds.has(id)) this.chatBuckets.delete(id);
    }
  }

  private allowMessage(connId: string, now: number, isChat: boolean): boolean {
    const map = isChat ? this.chatBuckets : this.generalBuckets;
    const max = isChat ? CHAT_BURST : GENERAL_BURST;
    const rate = isChat ? CHAT_RATE_PER_MS : GENERAL_RATE_PER_MS;
    let bucket = map.get(connId);
    if (!bucket) {
      if (map.size >= MAX_SOCKET_BUCKETS) {
        this.pruneStaleBuckets();
      }
      while (map.size >= MAX_SOCKET_BUCKETS) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
      }
      bucket = { tokens: max, lastRefillMs: now };
      map.set(connId, bucket);
    } else {
      // Refresh LRU recency on hit so active rate-limited sockets are not evicted ahead of idle ones.
      map.delete(connId);
      map.set(connId, bucket);
    }
    return consumeToken(bucket, max, rate, now);
  }

  private countActiveConnections(includingConnId?: string): number {
    let count = 0;
    let sawIncluded = false;
    for (const conn of this.getConnections()) {
      count += 1;
      if (includingConnId !== undefined && conn.id === includingConnId) {
        sawIncluded = true;
      }
    }
    if (includingConnId !== undefined && !sawIncluded) {
      count += 1;
    }
    return count;
  }

  private hasAnyConnection(): boolean {
    for (const _conn of this.getConnections()) return true;
    return false;
  }

  private isDissolvedAndEmpty(): boolean {
    return this.session.isDissolved() && !this.hasAnyConnection();
  }

  private enqueueIo(task: () => Promise<void>): Promise<void> {
    const run = this.ioQueue.then(task, task);
    // Keep the tail resolved so an unexpected failure in one task never wedges later I/O.
    this.ioQueue = run.catch(() => undefined);
    return run;
  }

  /** A socket that fails must not cost the others their updates, the alarm or the save. */
  private withConnection(id: string, use: (conn: Connection<ConnState>) => void): void {
    try {
      const conn = this.getConnection<ConnState>(id);
      if (conn) use(conn);
    } catch (e) {
      logEvent('error', 'socket_failed', { room: this.code, connId: id, error: String(e) });
    }
  }

  private async dispatch(
    outs: Outbound[],
    opts?: { fromAlarm?: boolean; unregisterIfEmpty?: boolean; forceUnregister?: boolean },
  ): Promise<void> {
    let sessionAlarmMutated = false;
    for (const out of outs) {
      switch (out.kind) {
        case 'sendTo': {
          if (out.msg.t === 'error') this.errorsReturned += 1;
          this.withConnection(out.connectionId, (conn) => conn.send(JSON.stringify(out.msg)));
          break;
        }
        case 'broadcast':
          if (out.msg.t === 'error') this.errorsReturned += 1;
          this.broadcast(JSON.stringify(out.msg));
          break;
        case 'closeConnection': {
          this.dropSocketBuckets(out.connectionId);
          this.withConnection(out.connectionId, (conn) => {
            // Clear persisted partyserver socket state before closing so a
            // kicked or superseded socket cannot carry stale playerId across
            // hibernation before TCP teardown completes.
            conn.setState({} satisfies ConnState);
            conn.close();
          });
          break;
        }
        case 'scheduleAlarm':
          this.sessionAlarmDeadline = out.deadlineMs;
          sessionAlarmMutated = true;
          break;
        case 'clearAlarm':
          this.sessionAlarmDeadline = null;
          sessionAlarmMutated = true;
          break;
      }
    }
    if (!this.session.getDiagnostics().hasPendingAlarm) {
      this.sessionAlarmDeadline = null;
    }
    this.clearStaleRecordedKeys();
    this.capturePendingD1Records();
    await this.enqueueIo(async () => {
      await this.flushPendingD1Records();
      const dissolved = await this.persist();
      if (dissolved) return;
      const lobbyDueAt = await this.syncLobbyRegistry({
        forceUnregister:
          opts?.forceUnregister === true ||
          (opts?.unregisterIfEmpty === true &&
            !this.hasAnyConnection() &&
            (this.hasStoredSnapshot ||
              this.lastSummaryJSON !== null ||
              this.mayBeRegisteredInLobby ||
              this.lobbyRetry !== null)),
      });
      if (this.isDissolvedAndEmpty()) return;
      await this.reconcileAlarm(lobbyDueAt, {
        sessionAlarmMutated,
        fromAlarm: opts?.fromAlarm === true,
      });
    });
  }

  private currentResolvedHandKey(): string | null {
    const state = this.session.getState();
    if (state.phase !== 'resolved' || !state.lastResult) return null;
    const meta = this.session.getHandMetadata();
    return `srv:online:${this.code ?? 'unknown'}:${meta.publicHandSeed}:${meta.handNo}`;
  }

  private currentCompletedMatchKey(): string | null {
    const summary = this.session.getMatchSummary();
    if (!summary || (summary.matchLength !== 'east' && summary.matchLength !== 'full')) {
      return null;
    }
    const meta = this.session.getHandMetadata();
    return `srv:match:${this.code ?? 'unknown'}:${summary.matchLength}:${meta.publicHandSeed}:${summary.totalHands}`;
  }

  private clearStaleRecordedKeys(): void {
    const state = this.session.getState();
    if (state.phase !== 'resolved' || !state.lastResult) {
      this.lastRecordedHandKey = null;
    }
    const summary = this.session.getMatchSummary();
    if (!summary || (summary.matchLength !== 'east' && summary.matchLength !== 'full')) {
      this.lastRecordedMatchKey = null;
    }
  }

  private hasUnpersistedRecordedKeys(): boolean {
    return (
      this.lastRecordedHandKey !== this.lastPersistedHandKey ||
      this.lastRecordedMatchKey !== this.lastPersistedMatchKey
    );
  }

  private async persist(): Promise<boolean> {
    if (this.isDissolvedAndEmpty()) {
      this.sessionAlarmDeadline = null;
      this.armedAlarmDeadline = null;
      this.lastLobbySyncDeadline = null;
      this.lastPersistedRevision = -1;
      this.lastPersistedAlarmDeadline = null;
      this.lastPersistedHandKey = null;
      this.lastPersistedMatchKey = null;
      this.lastRecordedHandKey = null;
      this.lastRecordedMatchKey = null;
      this.inFlightHandKey = null;
      this.inFlightMatchKey = null;
      this.generalBuckets.clear();
      this.chatBuckets.clear();
      logEvent('info', 'room_dissolved', {
        room: this.code,
        diagnostics: this.session.getDiagnostics(),
        metrics: this.getRoomMetrics(),
      });
      this.messagesHandled = 0;
      this.errorsReturned = 0;
      this.rateLimitedCount = 0;
      this.hibernationWakes = 0;
      if (this.ctx?.storage?.deleteAlarm) await this.ctx.storage.deleteAlarm();
      if (this.ctx?.storage?.deleteAll) {
        await this.ctx.storage.deleteAll();
      } else if (this.ctx?.storage?.delete) {
        await this.ctx.storage.delete(STORAGE_KEY);
      }
      this.hasStoredSnapshot = false;
      await this.unregisterFromLobbyRegistry();
      return true;
    }
    if (!this.hasStoredSnapshot && !this.session.hasPersistableState()) {
      return false;
    }
    const rev = this.session.getStateRevision();
    if (
      rev === this.lastPersistedRevision &&
      this.sessionAlarmDeadline === this.lastPersistedAlarmDeadline &&
      !this.hasUnpersistedRecordedKeys()
    ) {
      return false;
    }
    if (this.ctx?.storage?.put) {
      const stored: StoredRoom = {
        ...this.session.snapshot(),
        ...(this.code !== null ? { room: this.code } : {}),
        ...(this.sessionAlarmDeadline !== null
          ? { sessionAlarmDeadline: this.sessionAlarmDeadline }
          : {}),
        ...(this.lastRecordedHandKey !== null
          ? { lastRecordedHandKey: this.lastRecordedHandKey }
          : {}),
        ...(this.lastRecordedMatchKey !== null
          ? { lastRecordedMatchKey: this.lastRecordedMatchKey }
          : {}),
      };
      await this.ctx.storage.put(STORAGE_KEY, stored);
      this.hasStoredSnapshot = true;
      this.lastPersistedRevision = rev;
      this.lastPersistedAlarmDeadline = this.sessionAlarmDeadline;
      this.lastPersistedHandKey = this.lastRecordedHandKey;
      this.lastPersistedMatchKey = this.lastRecordedMatchKey;
    }
    return false;
  }

  /**
   * Synchronously capture immutable snapshots of any newly resolved hand or
   * completed structured (`east` / `full`) match BEFORE `enqueueIo`, so a fast
   * subsequent `startHand` or `leave`/dissolve cannot mutate live session state
   * and drop authoritative D1 stats.
   */
  private capturePendingD1Records(): void {
    const env = this.env as MatchRoomEnv | undefined;
    if (!(env?.STATS ?? env?.STATS_DB)) return;

    const state = this.session.getState();
    if (state.phase === 'resolved' && state.lastResult) {
      const meta = this.session.getHandMetadata();
      const room = this.code;
      const handKey = `srv:online:${room ?? 'unknown'}:${meta.publicHandSeed}:${meta.handNo}`;
      if (
        handKey !== this.lastRecordedHandKey &&
        handKey !== this.inFlightHandKey &&
        !this.pendingHandRecords.has(handKey)
      ) {
        const result = state.lastResult;
        const isWin = result.kind === 'win';
        this.pendingHandRecords.set(handKey, {
          handKey,
          room,
          publicHandSeed: meta.publicHandSeed,
          handNo: meta.handNo,
          outcome: result.kind,
          winnerKind: meta.winnerKind,
          selfDraw: isWin ? (result.selfDraw ? 1 : 0) : null,
          faan: isWin ? result.faan : null,
          patterns: isWin ? JSON.stringify(result.breakdown.map((b) => b.english || b.name)) : null,
          startedAtMs: meta.startedAtMs,
          discards: state.discardOrder.length,
          recordedAtMs: Date.now(),
        });
      }
    }

    const summary = this.session.getMatchSummary();
    if (summary && (summary.matchLength === 'east' || summary.matchLength === 'full')) {
      const meta = this.session.getHandMetadata();
      const room = this.code;
      const matchKey = `srv:match:${room ?? 'unknown'}:${summary.matchLength}:${meta.publicHandSeed}:${summary.totalHands}`;
      if (
        matchKey !== this.lastRecordedMatchKey &&
        matchKey !== this.inFlightMatchKey &&
        !this.pendingMatchRecords.has(matchKey)
      ) {
        const humans = summary.standings.filter((s) => !s.isBot).length;
        const bots = summary.standings.length - humans;
        const botKinds = this.session.getSeatBotKinds();
        this.pendingMatchRecords.set(matchKey, {
          matchKey,
          room,
          matchLength: summary.matchLength,
          totalHands: summary.totalHands,
          draws: summary.draws,
          windsCompleted: summary.windsCompleted,
          winnerSeat: summary.standings[0]?.seat ?? null,
          humans,
          bots,
          botKindsStr: botKinds.length > 0 ? botKinds.join(',') : null,
          startedAtMs: meta.startedAtMs,
          recordedAtMs: Date.now(),
        });
      }
    }
  }

  private async flushPendingD1Records(): Promise<void> {
    while (this.pendingHandRecords.size > 0) {
      const next = this.pendingHandRecords.entries().next().value;
      if (!next) break;
      const [handKey, record] = next;
      this.pendingHandRecords.delete(handKey);
      await this.writeAuthoritativeHandRecord(record);
    }
    while (this.pendingMatchRecords.size > 0) {
      const next = this.pendingMatchRecords.entries().next().value;
      if (!next) break;
      const [matchKey, record] = next;
      this.pendingMatchRecords.delete(matchKey);
      await this.writeAuthoritativeMatchRecord(record);
    }
  }

  /**
   * Authoritatively record a captured online hand into D1 (`STATS` / `STATS_DB`).
   * Uses a deterministic `match_id` (`srv:online:<code>:<publicHandSeed>:<handNo>`)
   * with `WHERE NOT EXISTS` so repeated dispatches or hibernation restarts never
   * double-insert, and uses the wire `publicHandSeed` so `stats.ts`'s `UNIQUE_HAND`
   * deduplicates cleanly with any client beacons for the same hand.
   */
  private async writeAuthoritativeHandRecord(record: PendingHandRecord): Promise<void> {
    const { handKey, room } = record;
    if (handKey === this.lastRecordedHandKey || handKey === this.inFlightHandKey) return;

    const env = this.env as MatchRoomEnv | undefined;
    const db = env?.STATS ?? env?.STATS_DB;
    if (!db) return;

    const now = record.recordedAtMs;
    const day = dayOf(now);
    const lookbackDay = dayOf(now - 86_400_000);
    const durationMs = record.startedAtMs !== null ? Math.max(0, now - record.startedAtMs) : null;

    this.inFlightHandKey = handKey;
    try {
      await db.batch([
        db
          .prepare(
            `INSERT INTO hands
               (match_id, day, ts, mode, room, seed, hand_no, outcome, winner,
                self_draw, faan, patterns, duration_ms, discards, country)
             SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
             WHERE NOT EXISTS (
               SELECT 1 FROM hands
               WHERE mode = 'online' AND day >= ? AND match_id = ?
             )`,
          )
          .bind(
            handKey,
            day,
            now,
            'online',
            room,
            record.publicHandSeed,
            record.handNo,
            record.outcome,
            record.winnerKind,
            record.selfDraw,
            record.faan,
            record.patterns,
            durationMs,
            record.discards,
            null,
            lookbackDay,
            handKey,
          ),
      ]);
      if (this.currentResolvedHandKey() === handKey) {
        this.lastRecordedHandKey = handKey;
      }
      logEvent('info', 'room_hand_recorded', {
        room,
        handKey,
        outcome: record.outcome,
        faan: record.faan,
      });
    } catch (e) {
      logEvent('warn', 'stats_write_error', {
        room,
        handKey,
        error: String(e),
      });
    } finally {
      if (this.inFlightHandKey === handKey) {
        this.inFlightHandKey = null;
      }
    }
  }

  /**
   * Authoritatively record completion of a captured structured (`east` / `full`)
   * online match into D1 `matches`. Uses a deterministic primary key (`matchKey`)
   * with `INSERT OR IGNORE` so repeated dispatches or hibernation restarts never
   * double-write, skips cleanly when D1 is unbound, and catches transient errors.
   */
  private async writeAuthoritativeMatchRecord(record: PendingMatchRecord): Promise<void> {
    const { matchKey, room } = record;
    if (matchKey === this.lastRecordedMatchKey || matchKey === this.inFlightMatchKey) return;

    const env = this.env as MatchRoomEnv | undefined;
    const db = env?.STATS ?? env?.STATS_DB;
    if (!db) return;

    const now = record.recordedAtMs;
    const day = dayOf(now);

    this.inFlightMatchKey = matchKey;
    try {
      await db.batch([
        db
          .prepare(
            `INSERT OR IGNORE INTO matches
               (id, player, mode, room, humans, bots, bot_kinds, platform,
                country, region, city, continent, day, started_at, last_at,
                hands_started, hands_finished)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            matchKey,
            'server',
            'online',
            room,
            record.humans,
            record.bots,
            record.botKindsStr,
            'server',
            null,
            null,
            null,
            null,
            day,
            record.startedAtMs ?? now,
            now,
            record.totalHands,
            record.totalHands,
          ),
      ]);
      if (this.currentCompletedMatchKey() === matchKey) {
        this.lastRecordedMatchKey = matchKey;
      }
      logEvent('info', 'room_match_completed', {
        room,
        matchKey,
        matchLength: record.matchLength,
        totalHands: record.totalHands,
        draws: record.draws,
        windsCompleted: record.windsCompleted,
        winnerSeat: record.winnerSeat,
      });
    } catch (e) {
      logEvent('warn', 'match_summary_write_error', {
        room,
        matchKey,
        error: String(e),
      });
    } finally {
      if (this.inFlightMatchKey === matchKey) {
        this.inFlightMatchKey = null;
      }
    }
  }

  /** Build the enriched public lobby summary (with top-level rule metadata) for `LobbyRegistry`. */
  buildLobbySummary(): LobbySummary | null {
    const code = this.code;
    if (!code) return null;
    const summary = this.session.publicSummary(code);
    if (!summary) return null;
    return {
      ...summary,
      matchLength: summary.matchLength ?? summary.rules.matchLength ?? 'endless',
      payoutMode: summary.payoutMode ?? summary.rules.payoutMode ?? 'linear',
      extendedYaku: summary.extendedYaku ?? summary.rules.extendedYaku ?? false,
    };
  }

  /**
   * Push the current public summary to the singleton lobby registry, and return
   * when to do so again (`null` for a room that is not listed and has no pending
   * unregister retry). Refreshes every `LOBBY_HEARTBEAT_MS` even when unchanged
   * so active lobbies aren't evicted by `LobbyRegistry`'s 5-min stale cap.
   * Failed `/register` and `/unregister` calls both persist `lobbyRetry` and
   * arm an alarm with exponential backoff up to `LOBBY_HEARTBEAT_MS`.
   */
  private async syncLobbyRegistry(opts?: { forceUnregister?: boolean }): Promise<number | null> {
    const code = this.code;
    if (!code || !(this.env as MatchRoomEnv | undefined)?.LobbyRegistry) return null;
    if (this.isDissolvedAndEmpty()) return null;

    // Alarms keep the bots of an abandoned hand playing, but nobody can join it.
    const summary = this.hasAnyConnection() ? this.buildLobbySummary() : null;
    const payload = summary === null ? null : JSON.stringify(summary);
    const now = Date.now();

    const needsUnregister =
      summary === null &&
      (this.lastSummaryJSON !== null ||
        this.mayBeRegisteredInLobby ||
        opts?.forceUnregister === true ||
        this.lobbyRetry !== null);

    if (summary === null && !needsUnregister) {
      return null;
    }

    const action: 'register' | 'unregister' = summary === null ? 'unregister' : 'register';
    const retryMatchesAction =
      this.lobbyRetry !== null && (this.lobbyRetry.action ?? 'register') === action;

    if (summary !== null && payload === this.lastSummaryJSON && !retryMatchesAction) {
      const nextHeartbeat = this.lastSummarySentAt + LOBBY_HEARTBEAT_MS;
      if (now < nextHeartbeat) return nextHeartbeat;
    }
    if (retryMatchesAction && this.lobbyRetry!.failures > 1 && now < this.lobbyRetry!.at) {
      return this.lobbyRetry!.at;
    }

    const ok =
      action === 'unregister'
        ? await this.callLobbyRegistry('/unregister', { code })
        : await this.callLobbyRegistry('/register', { code, summary });
    if (this.isDissolvedAndEmpty()) return null;
    if (!ok) {
      const failures = (retryMatchesAction ? this.lobbyRetry!.failures : 0) + 1;
      const delay = Math.min(LOBBY_HEARTBEAT_MS, LOBBY_RETRY_MS * 2 ** (failures - 1));
      this.lobbyRetry = { failures, at: Date.now() + delay, action, room: code };
      await this.ctx?.storage?.put?.(LOBBY_RETRY_KEY, this.lobbyRetry);
      return this.lobbyRetry.at;
    }
    if (this.lobbyRetry) {
      this.lobbyRetry = null;
      await this.ctx?.storage?.delete?.(LOBBY_RETRY_KEY);
    }
    this.lastSummaryJSON = payload;
    this.lastSummarySentAt = now;
    this.mayBeRegisteredInLobby = payload !== null;
    return payload === null ? null : now + LOBBY_HEARTBEAT_MS;
  }

  private async getStoredAlarm(): Promise<number | null> {
    if (typeof this.ctx?.storage?.getAlarm === 'function') {
      const existing = await this.ctx.storage.getAlarm();
      return typeof existing === 'number' && Number.isFinite(existing) ? existing : null;
    }
    return this.armedAlarmDeadline;
  }

  /**
   * Authoritatively reconcile the DO's single alarm slot across the session's
   * game/grace deadline, the next `LobbyRegistry` heartbeat/retry deadline,
   * and any existing alarm already armed in DO storage.
   */
  private async reconcileAlarm(
    lobbyDueAt: number | null,
    opts: { sessionAlarmMutated: boolean; fromAlarm: boolean },
  ): Promise<void> {
    if (this.isDissolvedAndEmpty()) return;
    const existingAlarm = await this.getStoredAlarm();
    if (this.isDissolvedAndEmpty()) return;

    let desired: number | null = null;
    if (this.sessionAlarmDeadline !== null && lobbyDueAt !== null) {
      desired = Math.min(this.sessionAlarmDeadline, lobbyDueAt);
    } else {
      desired = this.sessionAlarmDeadline ?? lobbyDueAt;
    }

    // When the session did not explicitly schedule or clear an alarm on this
    // dispatch, never allow a later lobby heartbeat to push back an earlier
    // alarm already armed in DO storage (unless that earlier alarm was our own
    // previous lobby sync/retry alarm that is now being superseded).
    if (
      !opts.sessionAlarmMutated &&
      !opts.fromAlarm &&
      existingAlarm !== null &&
      existingAlarm !== this.lastLobbySyncDeadline &&
      (desired === null || existingAlarm < desired)
    ) {
      desired = existingAlarm;
    }

    this.lastLobbySyncDeadline = lobbyDueAt;

    if (desired === null) {
      if (existingAlarm !== null || opts.sessionAlarmMutated || opts.fromAlarm) {
        if (this.ctx?.storage?.deleteAlarm) await this.ctx.storage.deleteAlarm();
      }
      this.armedAlarmDeadline = null;
      return;
    }

    if ((opts.fromAlarm || existingAlarm !== desired) && this.ctx?.storage?.setAlarm) {
      await this.ctx.storage.setAlarm(desired);
    }
    this.armedAlarmDeadline = desired;
  }

  private async unregisterFromLobbyRegistry(): Promise<void> {
    const code = this.code;
    if (!code || !(this.env as MatchRoomEnv | undefined)?.LobbyRegistry) return;
    const now = Date.now();
    if (
      this.lobbyRetry?.action === 'unregister' &&
      this.lobbyRetry.failures > 1 &&
      now < this.lobbyRetry.at
    ) {
      await this.ctx?.storage?.put?.(LOBBY_RETRY_KEY, this.lobbyRetry);
      if (this.ctx?.storage?.setAlarm) {
        await this.ctx.storage.setAlarm(this.lobbyRetry.at);
      }
      this.armedAlarmDeadline = this.lobbyRetry.at;
      this.lastLobbySyncDeadline = this.lobbyRetry.at;
      return;
    }
    const ok = await this.callLobbyRegistry('/unregister', { code });
    if (ok) {
      this.lastSummaryJSON = null;
      this.lastSummarySentAt = Date.now();
      this.mayBeRegisteredInLobby = false;
      if (this.lobbyRetry) {
        this.lobbyRetry = null;
        await this.ctx?.storage?.delete?.(LOBBY_RETRY_KEY);
      }
      return;
    }
    const prevFailures = this.lobbyRetry?.action === 'unregister' ? this.lobbyRetry.failures : 0;
    const failures = prevFailures + 1;
    const delay = Math.min(LOBBY_HEARTBEAT_MS, LOBBY_RETRY_MS * 2 ** (failures - 1));
    this.lobbyRetry = { failures, at: Date.now() + delay, action: 'unregister', room: code };
    await this.ctx?.storage?.put?.(LOBBY_RETRY_KEY, this.lobbyRetry);
    if (this.ctx?.storage?.setAlarm) {
      await this.ctx.storage.setAlarm(this.lobbyRetry.at);
    }
    this.armedAlarmDeadline = this.lobbyRetry.at;
    this.lastLobbySyncDeadline = this.lobbyRetry.at;
  }

  private async callLobbyRegistry(
    path: '/register' | '/unregister',
    body: unknown,
  ): Promise<boolean> {
    const registry = (this.env as MatchRoomEnv | undefined)?.LobbyRegistry;
    if (!registry) return false;
    try {
      const stub = registry.get(registry.idFromName('global'));
      const res = await stub.fetch(`http://internal${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        logEvent('warn', 'lobby_registry_error', {
          room: this.code,
          path,
          status: res.status,
        });
        return false;
      }
      return true;
    } catch (e) {
      logEvent('warn', 'lobby_registry_error', {
        room: this.code,
        path,
        error: String(e),
      });
      return false;
    }
  }
}
