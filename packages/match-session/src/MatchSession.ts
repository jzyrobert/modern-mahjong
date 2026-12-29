import {
  type AnyBotKind,
  type Bot,
  type BotTurnAction,
  easyBot,
  heuristicBot,
  passiveBot,
  simpleBot,
  standInBot,
  strongBot,
} from '@mahjong/bots';
import {
  type Action,
  buildWall,
  type Claim,
  DEFAULT_RULES,
  type Event,
  emptyState,
  type GameState,
  IllegalActionError,
  nextRoundState,
  nextSeat,
  reduce,
  SEATS,
  type Seat,
  sameFace,
  shuffleWith,
  type Tile,
} from '@mahjong/game-logic';
import {
  type BotKind,
  type ClientMessage,
  type LobbySummary,
  MAX_SPECTATOR_HISTORY,
  type MatchSummary,
  PROTOCOL_VERSION,
  type PublicPlayer,
  parseClientMessage,
  pickRandomBotName,
  botDisplayName as protocolBotDisplayName,
  SESSION_BOT_KINDS,
  type ServerMessage,
  type SessionBotKind,
  type SpectatorFrame,
  sanitizeWireText,
  type WireAction,
} from '@mahjong/protocol';
import {
  addHandResult,
  buildMatchSummary,
  emptyMatchStats,
  isMatchComplete,
  type MatchStats,
} from './match-summary';
import { projectStateFor, redactEventsFor } from './projection';

interface SeatState {
  playerId: string | null;
  displayName: string | null;
  bot: Bot<AnyBotKind> | null;
  /** Connection ID of the currently-attached client, if any. */
  connectionId: string | null;
  /** Server time when the seat's owner disconnected, or null if connected/empty. */
  disconnectedSinceMs: number | null;
  /**
   * True iff `bot` was installed automatically by `detachConnection` or
   * mid-hand `leave` (vs. placed deliberately via `seatBot`).
   */
  botAutoInstalled: boolean;
  /**
   * After grace expires, the original `playerId` moves here so a returning
   * player can still reclaim their original seat from the auto-bot stand-in
   * via `findOrAssignSeat`.
   */
  formerPlayerId: string | null;
  /**
   * Per-match secret reconnect token issued to the seat owner on join.
   * Never broadcast in `lobby` — sent only via targeted `sendTo` `state`
   * so only the genuine seat owner can perform a live-socket takeover.
   */
  reconnectToken: string | null;
}

export type Outbound =
  | { kind: 'sendTo'; connectionId: string; msg: ServerMessage }
  | { kind: 'broadcast'; msg: ServerMessage }
  | { kind: 'closeConnection'; connectionId: string }
  | { kind: 'scheduleAlarm'; deadlineMs: number }
  | { kind: 'clearAlarm' };

export interface LiveConnectionInfo {
  connectionId: string;
  playerId?: string | null;
  spectate?: boolean;
}

export interface MatchSessionOptions {
  /**
   * How long a seat is held for its owner after they drop. Default 5 minutes.
   */
  reconnectGraceMs?: number;
  /**
   * Minimum delay between a bot's draw and its discard, in milliseconds.
   * Default 3000ms; tests pass 0 to short-circuit alarm-driven pacing.
   */
  botPaceMs?: number;
  /** Clock source (defaults to `Date.now`). Injectable for deterministic tests. */
  now?: () => number;
  /** Maximum concurrent spectator connections per room. Default 50. */
  maxSpectators?: number;
  /** Optional generator for per-seat reconnect tokens. */
  tokenGenerator?: () => string;
  /**
   * Picks each new hand's dice seed and wall (default: shuffled from that seed).
   * Unless set, both are random and the seed the host asked for is ignored:
   * tests use `(seed) => ({ seed })` to know every hand in advance.
   */
  dealHand?: (requestedSeed: number) => { seed: number; wall?: Tile[] };
  /**
   * Optional room match code that `hello.matchCode` must match. When omitted
   * (e.g. unit tests or LAN), any non-empty matchCode is accepted.
   */
  expectedMatchCode?: string;
  /**
   * How long a room with zero connected humans may linger before an
   * abandonment alarm dissolves it and clears persisted DO storage.
   * Default 30 minutes; set `<= 0` to disable.
   */
  abandonedRoomTtlMs?: number;
  /**
   * Countdown duration (ms) before quick-match waiting rooms auto-fill open
   * seats with bots and start. Default `DEFAULT_QUICK_MATCH_COUNTDOWN_MS` (20s).
   */
  quickMatchCountdownMs?: number;
}

export interface HandMetadata {
  handNo: number;
  publicHandSeed: number;
  startedAtMs: number | null;
  winnerKind: 'human' | 'bot' | null;
}

export interface MatchSessionDiagnostics {
  phase: GameState['phase'];
  handNo: number;
  seatedHumans: number;
  seatedBots: number;
  spectators: number;
  recentFrames: number;
  revokedTokens: number;
  dissolved: boolean;
  hasPendingAlarm: boolean;
}

const DEFAULT_BOT_PACE_MS = 3_000;
export const DEFAULT_QUICK_MATCH_COUNTDOWN_MS = 20_000;
/** A player sent to a room with less time than this left might find it already started. */
const QUICK_MATCH_JOIN_MARGIN_MS = 2_000;

/** True when matchmaking should send nobody new to this Quick Match room. */
export function startsTooSoonToJoin(
  { quickMatchDeadlineMs }: Pick<LobbySummary, 'quickMatchDeadlineMs'>,
  nowMs: number,
): boolean {
  return (
    quickMatchDeadlineMs !== undefined && quickMatchDeadlineMs - nowMs <= QUICK_MATCH_JOIN_MARGIN_MS
  );
}

/**
 * How long a stand-in leaves the claims and turn of a player who dropped alone.
 * Switching to another tab and back closes the socket for a moment too.
 */
const STAND_IN_DELAY_MS = 5_000;
const DEFAULT_MAX_SPECTATORS = 50;
const DEFAULT_ABANDONED_ROOM_TTL_MS = 30 * 60 * 1000;
const MAX_REVOKED_TOKENS = 64;
const MAX_KICKED_PLAYER_IDS = 64;
const VALID_PHASES = new Set(['waiting', 'dealing', 'turn', 'awaitingClaims', 'resolved']);
const VALID_BOT_KINDS = new Set<string>(SESSION_BOT_KINDS);

/** Current DO snapshot schema version written by `MatchSession.snapshot()`. */
export const CURRENT_SNAPSHOT_VERSION = 1 as const;

interface SerializableSeat {
  playerId: string | null;
  displayName: string | null;
  botKind: SessionBotKind | null;
  disconnectedSinceMs: number | null;
  botAutoInstalled: boolean;
  /** Added later; older snapshots without this field default to null on restore. */
  formerPlayerId?: string | null;
  /** Added later; older snapshots without this field default to null on restore. */
  reconnectToken?: string | null;
}

/**
 * Plain-object snapshot of a `MatchSession`'s persisted state. Deliberately
 * excludes per-connection runtime fields (`connectionId`, `lastEmittedDeadline`).
 */
export interface MatchSessionSnapshot {
  version: 1;
  /** Explicit schema version for forward/backward DO migrations (optional on legacy inputs). */
  snapshotVersion?: 1;
  state: GameState;
  hostPlayerId: string | null;
  seats: Record<Seat, SerializableSeat>;
  /**
   * Server-clock deadline for the currently-pending bot discard, if any.
   */
  botActionDeadline: number | null;
  /**
   * Per-hand seed shown on the wire: it identifies the hand and rolls its
   * dice. Differs from `state.seed` only in a hand dealt before walls were
   * shuffled separately, whose `state.seed` must stay hidden.
   */
  publicHandSeed?: number;
  /** 1-based counter of hands started in this room. */
  handNo?: number;
  /** Server-clock timestamp when the current hand started. */
  handStartedAtMs?: number | null;
  /** Server-clock timestamp when the room became human-empty, or null. */
  abandonedSinceMs?: number | null;
  /** Accumulated per-seat hand statistics for structured match summaries. */
  matchStats?: MatchStats;
  /** Bounded list of reconnect tokens invalidated via `kickSeat` or tokenless reconnect rotation. */
  revokedTokens?: string[];
  /** Bounded list of playerIds kicked via `kickSeat` so kicked players cannot rejoin even without a token. */
  kickedPlayerIds?: string[];
  /** True for quick-match rooms, false for private/manual rooms, null while empty. */
  isQuickMatch?: boolean | null;
  /** Server-clock deadline for quick-match bot-fill & auto-start, or null. */
  quickMatchDeadlineMs?: number | null;
}

/**
 * Authoritative match logic, decoupled from the partyserver runtime so it
 * can be unit-tested directly. Every public method returns an `Outbound[]`
 * the caller is expected to dispatch.
 */
export class MatchSession {
  private state: GameState = emptyState(DEFAULT_RULES);
  private hostPlayerId: string | null = null;
  private seats: Record<Seat, SeatState> = {
    0: emptySeat(),
    1: emptySeat(),
    2: emptySeat(),
    3: emptySeat(),
  };
  private spectators: Set<string> = new Set();
  private readonly reconnectGraceMs: number;
  private readonly botPaceMs: number;
  private readonly abandonedRoomTtlMs: number;
  private readonly quickMatchCountdownMs: number;
  private readonly now: () => number;
  private readonly maxSpectators: number;
  private readonly generateToken: () => string;
  private readonly dealHand: NonNullable<MatchSessionOptions['dealHand']>;
  private botActionDeadline: number | null = null;
  private isQuickMatch: boolean | null = null;
  private quickMatchDeadlineMs: number | null = null;
  private lastEmittedDeadline: number | null = null;
  private publicHandSeed = 0;
  private handNo = 0;
  private handStartedAtMs: number | null = null;
  private abandonedSinceMs: number | null = null;
  private matchStats: MatchStats = emptyMatchStats();
  private revokedTokens: Set<string> = new Set();
  private kickedPlayerIds: Set<string> = new Set();
  /** In-memory ring buffer of spectator-safe projected frames for live rewind (never persisted to DO storage). */
  private spectatorHistory: SpectatorFrame[] = [];
  private spectatorSeq = 0;
  private expectedMatchCode: string | null = null;
  private stateRevision = 0;
  private dissolved = false;

  constructor(opts: MatchSessionOptions = {}) {
    this.reconnectGraceMs = opts.reconnectGraceMs ?? 300_000;
    this.botPaceMs = opts.botPaceMs ?? DEFAULT_BOT_PACE_MS;
    this.abandonedRoomTtlMs = opts.abandonedRoomTtlMs ?? DEFAULT_ABANDONED_ROOM_TTL_MS;
    this.quickMatchCountdownMs =
      opts.quickMatchCountdownMs !== undefined &&
      Number.isFinite(opts.quickMatchCountdownMs) &&
      opts.quickMatchCountdownMs >= 0
        ? opts.quickMatchCountdownMs
        : DEFAULT_QUICK_MATCH_COUNTDOWN_MS;
    this.now = opts.now ?? Date.now;
    this.maxSpectators = opts.maxSpectators ?? DEFAULT_MAX_SPECTATORS;
    this.generateToken = opts.tokenGenerator ?? defaultTokenGenerator;
    this.dealHand = opts.dealHand ?? dealRandomHand;
    this.expectedMatchCode = opts.expectedMatchCode ?? null;
  }

  /** Number of seats currently held by a connected human player. */
  connectedHumanCount(): number {
    let n = 0;
    for (const s of SEATS) {
      if (this.seats[s].playerId !== null && this.seats[s].connectionId !== null) n++;
    }
    return n;
  }

  /** True when a structured match (`east` or `full`) has finished its final wind. */
  isMatchComplete(): boolean {
    return isMatchComplete(this.state);
  }

  /**
   * Returns a ranked standings & hand-statistics summary when a structured
   * match (`east` / `full`) has completed, or `null` otherwise.
   */
  getMatchSummary(): MatchSummary | null {
    const player = (seat: Seat) => {
      const slot = this.seats[seat];
      return {
        displayName: slot.displayName ?? (slot.bot ? botDisplayName(slot.bot) : `Seat ${seat + 1}`),
        isBot: slot.bot !== null && slot.playerId === null,
      };
    };
    return buildMatchSummary(
      this.state,
      { ...this.matchStats, totalHands: Math.max(this.matchStats.totalHands, this.handNo) },
      { 0: player(0), 1: player(1), 2: player(2), 3: player(3) },
    );
  }

  /** Sorted bot strategy kinds for pure-bot seats (used for authoritative match telemetry). */
  getSeatBotKinds(): SessionBotKind[] {
    const kinds: SessionBotKind[] = [];
    for (const s of SEATS) {
      const slot = this.seats[s];
      if (slot.bot !== null && slot.playerId === null) {
        kinds.push(slot.bot.kind);
      }
    }
    return kinds.sort();
  }

  /** Set or clear the expected room match code checked on `hello`. */
  setExpectedMatchCode(code: string | null): void {
    this.expectedMatchCode = code && code.length > 0 ? code : null;
  }

  /** Authoritative metadata for the current/most-recent hand (used for server stats). */
  getHandMetadata(): HandMetadata {
    const result = this.state.lastResult;
    let winnerKind: 'human' | 'bot' | null = null;
    if (result?.kind === 'win') {
      const winnerSlot = this.seats[result.winner];
      winnerKind = winnerSlot.bot !== null && winnerSlot.playerId === null ? 'bot' : 'human';
    }
    return {
      handNo: this.handNo,
      publicHandSeed: this.publicHandSeed,
      startedAtMs: this.handStartedAtMs,
      winnerKind,
    };
  }

  getState(): GameState {
    return this.state;
  }

  /** Monotonic revision incremented only when persisted session state mutates. */
  getStateRevision(): number {
    return this.stateRevision;
  }

  /** True after a `HOST_LEFT` dissolution until a new player joins. */
  isDissolved(): boolean {
    return this.dissolved;
  }

  /** Public read-only seat lookup for runtime adapters (e.g. `MatchRoom.setState`). */
  seatForConnection(connectionId: string): Seat | null {
    return this.seatFor(connectionId);
  }

  /** Public read-only playerId lookup for runtime adapters. */
  playerIdForConnection(connectionId: string): string | null {
    return this.playerIdFor(connectionId);
  }

  /** Public read-only spectator check for runtime adapters. */
  isSpectator(connectionId: string): boolean {
    return this.spectators.has(connectionId);
  }

  /**
   * Public-safe snapshot for the lobby browser. Returns null when the
   * session shouldn't be advertised (e.g. no connected humans, or waiting/resolved
   * lobby whose host is offline and cannot start the hand). A Quick Match
   * countdown starts the hand without the host.
   */
  publicSummary(matchCode: string): LobbySummary | null {
    if (this.hostPlayerId === null) return null;
    let hostName: string | null = null;
    let hostConnected = false;
    let humanCount = 0;
    let botCount = 0;
    for (const seat of SEATS) {
      const slot = this.seats[seat];
      if (slot.playerId !== null && slot.playerId === this.hostPlayerId) {
        hostName = slot.displayName;
        hostConnected = slot.connectionId !== null;
      }
      if (slot.playerId !== null && slot.connectionId !== null) {
        humanCount++;
      } else if (slot.bot !== null) {
        botCount++;
      }
    }
    if (humanCount === 0) return null;
    const isInProgress = this.state.phase === 'turn' || this.state.phase === 'awaitingClaims';
    const startsByItself =
      this.isQuickMatch === true &&
      this.state.phase === 'waiting' &&
      this.quickMatchDeadlineMs !== null;
    if (!isInProgress && !hostConnected && !startsByItself) return null;
    return {
      code: matchCode,
      hostName,
      humanCount,
      botCount,
      totalSeats: 4,
      isInProgress,
      rules: this.state.rules,
      viewers: this.spectators.size,
      matchLength: this.state.rules.matchLength ?? 'endless',
      payoutMode: this.state.rules.payoutMode ?? 'linear',
      extendedYaku: this.state.rules.extendedYaku ?? false,
      quickMatch: this.isQuickMatch === true && this.state.phase === 'waiting',
      ...(this.isQuickMatch === true &&
      this.state.phase === 'waiting' &&
      this.quickMatchDeadlineMs !== null
        ? { quickMatchDeadlineMs: this.quickMatchDeadlineMs }
        : {}),
    };
  }

  /**
   * True when the session holds meaningful room state (host, seats, hand
   * progress, abandonment timestamp, or revocation/kick records) that should
   * be persisted to Durable Object storage. Empty rooms touched only by
   * probes, `ping`, or rejected `hello` return false.
   */
  hasPersistableState(): boolean {
    return (
      this.hasAnyRoomState() ||
      this.abandonedSinceMs !== null ||
      this.revokedTokens.size > 0 ||
      this.kickedPlayerIds.size > 0
    );
  }

  /** Structured snapshot of live session counters & lifecycle state for observability. */
  getDiagnostics(): MatchSessionDiagnostics {
    let seatedHumans = 0;
    let seatedBots = 0;
    for (const seat of SEATS) {
      const slot = this.seats[seat];
      if (slot.bot !== null && slot.playerId === null) seatedBots++;
      else if (slot.playerId !== null) seatedHumans++;
    }
    return {
      phase: this.state.phase,
      handNo: this.handNo,
      seatedHumans,
      seatedBots,
      spectators: this.spectators.size,
      recentFrames: this.spectatorHistory.length,
      revokedTokens: this.revokedTokens.size,
      dissolved: this.dissolved,
      hasPendingAlarm: this.computeSoonestAlarmDeadline() !== null,
    };
  }

  /** Test/seeding helper: place a bot in a specific seat. */
  seatBot(seat: Seat, bot: Bot<AnyBotKind>, displayName?: string): void {
    this.seats[seat] = {
      ...emptySeat(),
      displayName: displayName ?? this.allocateBotName(seat),
      bot,
    };
    this.markDirty();
  }

  private allocateBotName(forSeat: Seat): string {
    const taken: string[] = [];
    for (const s of SEATS) {
      if (s === forSeat) continue;
      const dn = this.seats[s].displayName;
      if (dn) taken.push(dn);
    }
    return pickRandomBotName(taken);
  }

  snapshot(): MatchSessionSnapshot {
    const seats = {} as Record<Seat, SerializableSeat>;
    for (const seat of SEATS) {
      const slot = this.seats[seat];
      seats[seat] = {
        playerId: slot.playerId,
        displayName: slot.displayName,
        botKind: slot.bot?.kind ?? null,
        disconnectedSinceMs: slot.disconnectedSinceMs,
        botAutoInstalled: slot.botAutoInstalled,
        formerPlayerId: slot.formerPlayerId,
        reconnectToken: slot.reconnectToken,
      };
    }
    return {
      version: 1,
      snapshotVersion: CURRENT_SNAPSHOT_VERSION,
      state: this.state,
      hostPlayerId: this.hostPlayerId,
      seats,
      botActionDeadline: this.botActionDeadline,
      publicHandSeed: this.publicHandSeed,
      handNo: this.handNo,
      handStartedAtMs: this.handStartedAtMs,
      abandonedSinceMs: this.abandonedSinceMs,
      matchStats: cloneMatchStats(this.matchStats),
      isQuickMatch: this.isQuickMatch,
      quickMatchDeadlineMs: this.quickMatchDeadlineMs,
      ...(this.revokedTokens.size > 0 ? { revokedTokens: [...this.revokedTokens] } : {}),
      ...(this.kickedPlayerIds.size > 0 ? { kickedPlayerIds: [...this.kickedPlayerIds] } : {}),
    };
  }

  restore(snap: MatchSessionSnapshot): void {
    const migrated = migrateMatchSessionSnapshot(snap);
    if (!migrated) {
      console.warn('MatchSession: ignoring invalid or unsupported snapshot');
      return;
    }
    this.state = migrated.state;
    this.hostPlayerId = migrated.hostPlayerId;
    this.botActionDeadline = migrated.botActionDeadline;
    this.isQuickMatch = migrated.isQuickMatch ?? null;
    this.quickMatchDeadlineMs = migrated.quickMatchDeadlineMs ?? null;
    this.publicHandSeed = migrated.publicHandSeed ?? migrated.state.seed;
    this.handNo = migrated.handNo ?? 0;
    this.handStartedAtMs = migrated.handStartedAtMs ?? null;
    this.abandonedSinceMs = migrated.abandonedSinceMs ?? null;
    this.matchStats = migrated.matchStats
      ? cloneMatchStats(migrated.matchStats)
      : emptyMatchStats();
    this.revokedTokens = new Set(migrated.revokedTokens ?? []);
    this.kickedPlayerIds = new Set(migrated.kickedPlayerIds ?? []);
    this.spectatorHistory = [];
    this.spectatorSeq = 0;
    this.lastEmittedDeadline = null;
    this.dissolved = false;
    for (const seat of SEATS) {
      const ser = migrated.seats[seat];
      this.seats[seat] = {
        playerId: ser.playerId,
        displayName: ser.displayName,
        bot: ser.botAutoInstalled ? standInBot : ser.botKind ? botByKind(ser.botKind) : null,
        connectionId: null,
        disconnectedSinceMs: ser.disconnectedSinceMs,
        botAutoInstalled: ser.botAutoInstalled,
        formerPlayerId: ser.formerPlayerId ?? null,
        reconnectToken: ser.reconnectToken ?? null,
      };
    }
  }

  applyClientMessage(connectionId: string, raw: unknown): Outbound[] {
    const r = parseClientMessage(raw);
    if (!r.ok) return [errMsg(connectionId, 'SCHEMA', r.error)];
    return this.handle(connectionId, r.msg);
  }

  /**
   * Re-bind seats to live connection ids after a hibernation cycle.
   * Retained for backwards compatibility with existing callers/tests;
   * `MatchRoom.onStart` calls `reconcileConnections` to also restore
   * live spectators and recover dead-socket seats.
   */
  attachAll(byPlayerId: Map<string, string>): Outbound[] {
    let changed = false;
    for (const seat of SEATS) {
      const slot = this.seats[seat];
      if (slot.playerId === null) continue;
      const connId = byPlayerId.get(slot.playerId);
      if (connId !== undefined && slot.connectionId !== connId) {
        slot.connectionId = connId;
        changed = true;
      }
    }
    return changed ? [this.lobbyBroadcast()] : [];
  }

  /**
   * Full hibernation-wake reconciliation:
   * 1. Re-binds seated `playerId`s to live non-spectator connections.
   * 2. Re-populates `this.spectators` from live sockets with `spectate === true`.
   * 3. Any seat whose `playerId` is set (previously connected) but whose
   *    socket did not survive hibernation is treated as disconnected:
   *    installs a stand-in bot and arms its grace deadline so
   *    matches never stall on dead-socket zombie seats.
   */
  reconcileConnections(
    liveConnections: Iterable<LiveConnectionInfo>,
    nowMs: number = this.now(),
  ): Outbound[] {
    let lobbyChanged = false;
    let botsNeeded = false;
    const byPlayerId = new Map<string, string>();
    const liveList = [...liveConnections];

    for (const conn of liveList) {
      if (!conn.spectate && conn.playerId) {
        byPlayerId.set(conn.playerId, conn.connectionId);
      }
    }

    const boundConnIds = new Set<string>();
    for (const seat of SEATS) {
      const slot = this.seats[seat];
      if (slot.playerId === null) continue;
      const connId = byPlayerId.get(slot.playerId);
      if (connId !== undefined) {
        if (slot.connectionId !== connId) {
          slot.connectionId = connId;
          lobbyChanged = true;
        }
        if (slot.bot !== null || slot.botAutoInstalled || slot.disconnectedSinceMs !== null) {
          slot.bot = null;
          slot.botAutoInstalled = false;
          slot.disconnectedSinceMs = null;
          this.markDirty();
          lobbyChanged = true;
        }
        if (
          this.botActionDeadline !== null &&
          this.state.phase === 'turn' &&
          this.state.turn === seat
        ) {
          this.botActionDeadline = null;
          this.markDirty();
        }
        boundConnIds.add(connId);
      } else if (slot.connectionId === null && slot.bot === null) {
        // Socket vanished while hibernated — install passive stand-in + grace timer.
        slot.bot = standInBot;
        slot.botAutoInstalled = true;
        slot.disconnectedSinceMs = slot.disconnectedSinceMs ?? nowMs;
        this.markDirty();
        lobbyChanged = true;
        botsNeeded = true;
      }
    }

    for (const conn of liveList) {
      if (boundConnIds.has(conn.connectionId)) continue;
      if (conn.spectate === true) {
        if (!this.spectators.has(conn.connectionId) && this.spectators.size < this.maxSpectators) {
          this.spectators.add(conn.connectionId);
          lobbyChanged = true;
        }
      }
    }

    const out: Outbound[] = [];
    this.refreshAbandonment(nowMs);
    if (lobbyChanged) out.push(this.lobbyBroadcast());
    if (botsNeeded) out.push(...this.runBots(nowMs));
    out.push(...this.maybeScheduleAlarm());
    return out;
  }

  /** True when every seat holds a connected human or a bot. */
  private allSeatsFilled(): boolean {
    for (const s of SEATS) {
      const slot = this.seats[s];
      if (slot.playerId === null && slot.bot === null) return false;
    }
    return true;
  }

  detachConnection(connectionId: string, nowMs: number = this.now()): Outbound[] {
    let changed = false;
    for (const seat of SEATS) {
      const slot = this.seats[seat];
      if (slot.connectionId === connectionId) {
        slot.connectionId = null;
        if (slot.playerId !== null && slot.bot === null) {
          slot.bot = standInBot;
          slot.botAutoInstalled = true;
          slot.disconnectedSinceMs = nowMs;
          this.markDirty();
        }
        changed = true;
      }
    }
    if (this.spectators.delete(connectionId)) changed = true;
    if (!changed) return [];
    this.refreshAbandonment(nowMs);
    const out: Outbound[] = [this.lobbyBroadcast()];
    out.push(...this.runBots(nowMs));
    out.push(...this.maybeFinishClaimWindow(nowMs));
    out.push(...this.maybeScheduleAlarm());
    return out;
  }

  fireAlarm(nowMs: number): Outbound[] {
    // The runtime just consumed the previously armed alarm; clear our
    // cached deadline so `maybeScheduleAlarm` always re-arms if any
    // deadline still remains (even if it equals the prior timestamp).
    this.lastEmittedDeadline = null;

    if (this.dissolved) {
      return [{ kind: 'clearAlarm' }];
    }

    // Abandoned-room TTL cleanup: if no human has been connected for
    // `abandonedRoomTtlMs`, dissolve the room and clear storage so reused
    // match codes never resurrect stale games.
    if (
      this.abandonedSinceMs !== null &&
      this.abandonedRoomTtlMs > 0 &&
      nowMs - this.abandonedSinceMs >= this.abandonedRoomTtlMs &&
      this.connectedHumanCount() === 0
    ) {
      const out: Outbound[] = [];
      if (this.spectators.size > 0) {
        out.push({
          kind: 'broadcast',
          msg: { t: 'error', code: 'ROOM_EXPIRED', detail: 'room closed due to inactivity' },
        });
        for (const specConn of this.spectators) {
          out.push({ kind: 'closeConnection', connectionId: specConn });
        }
      }
      this.resetDissolved();
      out.push({ kind: 'clearAlarm' });
      return out;
    }

    const out: Outbound[] = [];
    out.push(...this.expireGraceTimers(nowMs));
    if (
      this.state.phase === 'waiting' &&
      this.isQuickMatch === true &&
      this.quickMatchDeadlineMs !== null &&
      nowMs >= this.quickMatchDeadlineMs
    ) {
      this.markDirty();
      if (this.connectedHumanCount() >= 1) {
        for (const seat of SEATS) {
          const slot = this.seats[seat];
          if (slot.playerId === null && slot.bot === null) {
            this.seats[seat] = {
              ...emptySeat(),
              displayName: this.allocateBotName(seat),
              bot: simpleBot,
              botAutoInstalled: false,
            };
          }
        }
        out.push(...this.startQuickMatch(nowMs));
      } else {
        this.quickMatchDeadlineMs = null;
        out.push(this.lobbyBroadcast());
      }
    }
    if (this.state.phase === 'awaitingClaims' && this.state.pendingClaims) {
      const pending = this.state.pendingClaims;
      const allHumansSubmitted = this.allHumansSubmittedFor(pending, nowMs);
      const requiredDeadline = pending.hardDeadlineMs ?? pending.deadlineMs;
      if ((allHumansSubmitted && nowMs >= pending.deadlineMs) || nowMs >= requiredDeadline) {
        try {
          out.push(...this.resolveClaimWindow(nowMs));
          out.push(...this.runBots(nowMs));
          out.push(...this.maybeFinishClaimWindow(nowMs));
        } catch (e) {
          console.error('alarm reduce error', e);
        }
      }
    }
    if (this.botActionDeadline !== null && nowMs >= this.botActionDeadline) {
      try {
        out.push(...this.runBots(nowMs));
        out.push(...this.maybeFinishClaimWindow(nowMs));
      } catch (e) {
        console.error('alarm bot-pace error', e);
      }
    }
    if (
      this.state.phase === 'turn' &&
      this.state.turnDeadlineMs !== undefined &&
      nowMs >= this.state.turnDeadlineMs &&
      this.isActiveSeatStalledHuman()
    ) {
      try {
        out.push(...this.forceTurnAutoDiscard(nowMs));
      } catch (e) {
        console.error('alarm turn-timeout error', e);
      }
    }
    const alarmOut = this.maybeScheduleAlarm();
    if (alarmOut.length > 0) {
      out.push(...alarmOut);
    } else if (this.lastEmittedDeadline === null) {
      // No future deadlines remain: emit an idempotent `clearAlarm` so any
      // duplicate/stale runtime alarm is explicitly cleared.
      out.push({ kind: 'clearAlarm' });
    }
    return out;
  }

  private forceTurnAutoDiscard(nowMs: number): Outbound[] {
    const out: Outbound[] = [];
    const seat = this.state.turn;
    if (this.botActionDeadline !== null) {
      this.botActionDeadline = null;
    }
    if (!this.state.hasDrawn) {
      out.push(...this.apply({ t: 'draw', seat }, nowMs));
      if (this.state.phase !== 'turn') {
        out.push(...this.runBots(nowMs));
        out.push(...this.maybeFinishClaimWindow(nowMs));
        return out;
      }
    }
    const tile = this.safeBotDiscard(passiveBot, seat);
    if (tile) {
      out.push(...this.apply({ t: 'discard', seat, tile }, nowMs));
      out.push(...this.runBots(nowMs));
      out.push(...this.maybeFinishClaimWindow(nowMs));
    }
    return out;
  }

  /** When a stand-in may act for `seat`; 0 for every other bot. */
  private standInFromMs(seat: Seat): number {
    const since = this.seats[seat].disconnectedSinceMs;
    return since === null ? 0 : since + STAND_IN_DELAY_MS;
  }

  /** Bot seats and the discarder are skipped; bots are polled at resolution. */
  private allHumansSubmittedFor(
    pending: NonNullable<GameState['pendingClaims']>,
    nowMs: number,
  ): boolean {
    return SEATS.every(
      (s) =>
        s === pending.discard.from ||
        pending.submitted[s] !== undefined ||
        (this.seats[s].bot !== null && nowMs >= this.standInFromMs(s)),
    );
  }

  private resolveClaimWindow(nowMs: number): Outbound[] {
    const out: Outbound[] = [];
    for (const seat of SEATS) {
      const cur = this.state;
      if (cur.phase !== 'awaitingClaims' || !cur.pendingClaims) break;
      if (seat === cur.pendingClaims.discard.from) continue;
      if (cur.pendingClaims.submitted[seat] !== undefined) continue;
      const bot = this.seats[seat].bot;
      if (!bot) continue;
      let claim: Claim;
      try {
        claim = bot.pickClaim({ state: cur, seat });
      } catch (e) {
        console.error('bot pickClaim threw', e);
        claim = { kind: 'pass' };
      }
      try {
        out.push(...this.apply({ t: 'declareClaim', seat, claim }, nowMs));
      } catch (e) {
        if (e instanceof IllegalActionError) {
          out.push(...this.apply({ t: 'declareClaim', seat, claim: { kind: 'pass' } }, nowMs));
        } else {
          throw e;
        }
      }
    }
    if (this.state.phase === 'awaitingClaims') {
      out.push(...this.apply({ t: 'resolveClaims', nowMs }, nowMs));
    }
    return out;
  }

  private expireGraceTimers(nowMs: number): Outbound[] {
    let evicted = false;
    for (const seat of SEATS) {
      const slot = this.seats[seat];
      if (slot.disconnectedSinceMs === null) continue;
      if (nowMs - slot.disconnectedSinceMs < this.reconnectGraceMs) continue;
      const wasHost = slot.playerId !== null && slot.playerId === this.hostPlayerId;
      slot.formerPlayerId = slot.playerId;
      slot.playerId = null;
      slot.displayName = slot.bot ? this.allocateBotName(seat) : null;
      slot.disconnectedSinceMs = null;
      if (wasHost) this.hostPlayerId = this.firstConnectedPlayerId();
      evicted = true;
    }
    if (evicted) this.markDirty();
    return evicted ? [this.lobbyBroadcast()] : [];
  }

  private firstConnectedPlayerId(excludeSeat?: Seat): string | null {
    for (const seat of SEATS) {
      if (seat === excludeSeat) continue;
      const slot = this.seats[seat];
      if (slot.playerId !== null && slot.connectionId !== null) return slot.playerId;
    }
    return null;
  }

  private handle(connectionId: string, msg: ClientMessage): Outbound[] {
    switch (msg.t) {
      case 'hello':
        return this.onHello(connectionId, msg);
      case 'action':
        return this.onAction(connectionId, msg.action);
      case 'chat':
        return this.onChat(connectionId, msg.text);
      case 'leave':
        return this.onLeave(connectionId);
      case 'ping':
        return [{ kind: 'sendTo', connectionId, msg: { t: 'pong' } }];
      case 'seatBot':
        return this.onSeatBot(connectionId, msg.seat, msg.kind);
      case 'unseatBot':
        return this.onUnseatBot(connectionId, msg.seat);
      case 'transferHost':
        return this.onTransferHost(connectionId, msg.seat);
      case 'kickSeat':
        return this.onKickSeat(connectionId, msg.seat);
    }
  }

  /**
   * Explicit leave from a seated player or spectator:
   * - Between hands (`waiting` / `resolved`): frees the seat to `emptySeat()`.
   * - Mid-hand (`turn` / `awaitingClaims`): installs a replaceable `standInBot`
   *   stand-in (`playerId: null, botAutoInstalled: true`) so the hand finishes
   *   instead of deadlocking while a new joiner can still claim the seat.
   * - If the host leaves and no other connected humans remain, dissolves the
   *   room, notifies remaining sockets with `HOST_LEFT`, closes them, clears
   *   alarms, and resets session state.
   */
  private onLeave(connectionId: string): Outbound[] {
    const out: Outbound[] = [];
    const leaverSeat = this.seatFor(connectionId);
    if (leaverSeat !== null) {
      const wasHost = this.seats[leaverSeat].playerId === this.hostPlayerId;
      const inHand = this.state.phase === 'turn' || this.state.phase === 'awaitingClaims';

      if (wasHost) {
        const nextHost = this.firstConnectedPlayerId(leaverSeat);
        if (nextHost === null) {
          out.push({ kind: 'broadcast', msg: { t: 'error', code: 'HOST_LEFT' } });
          for (const s of SEATS) {
            const other = this.seats[s].connectionId;
            if (other !== null && other !== connectionId) {
              out.push({ kind: 'closeConnection', connectionId: other });
            }
          }
          for (const specConn of this.spectators) {
            if (specConn !== connectionId) {
              out.push({ kind: 'closeConnection', connectionId: specConn });
            }
          }
          out.push({ kind: 'closeConnection', connectionId });
          this.resetDissolved();
          if (this.lastEmittedDeadline !== null) {
            this.lastEmittedDeadline = null;
            out.push({ kind: 'clearAlarm' });
          }
          return out;
        }
        this.hostPlayerId = nextHost;
      }

      if (inHand) {
        this.seats[leaverSeat] = {
          playerId: null,
          displayName: this.allocateBotName(leaverSeat),
          bot: standInBot,
          connectionId: null,
          disconnectedSinceMs: null,
          botAutoInstalled: true,
          formerPlayerId: null,
          reconnectToken: null,
        };
      } else {
        this.seats[leaverSeat] = emptySeat();
      }
      this.markDirty();
      const nowMs = this.now();
      if (this.connectedHumanCount() === 0 && this.quickMatchDeadlineMs !== null) {
        this.quickMatchDeadlineMs = null;
      }
      this.refreshAbandonment(nowMs);
      out.push(this.lobbyBroadcast());
      if (inHand) {
        out.push(...this.runBots(nowMs));
        out.push(...this.maybeFinishClaimWindow(nowMs));
      }
      out.push(...this.maybeScheduleAlarm());
      out.push({ kind: 'closeConnection', connectionId });
      return out;
    }

    if (this.spectators.delete(connectionId)) {
      out.push(this.lobbyBroadcast());
    }
    out.push({ kind: 'closeConnection', connectionId });
    return out;
  }

  private resetDissolved(): void {
    this.state = emptyState(DEFAULT_RULES);
    this.hostPlayerId = null;
    this.seats = {
      0: emptySeat(),
      1: emptySeat(),
      2: emptySeat(),
      3: emptySeat(),
    };
    this.spectators.clear();
    this.botActionDeadline = null;
    this.isQuickMatch = null;
    this.quickMatchDeadlineMs = null;
    this.publicHandSeed = 0;
    this.handNo = 0;
    this.handStartedAtMs = null;
    this.abandonedSinceMs = null;
    this.matchStats = emptyMatchStats();
    this.revokedTokens.clear();
    this.kickedPlayerIds.clear();
    this.spectatorHistory = [];
    this.spectatorSeq = 0;
    this.dissolved = true;
    this.markDirty();
  }

  private clearSpectatorHistory(): void {
    this.spectatorHistory = [];
    this.spectatorSeq = 0;
  }

  private recordSpectatorFrame(state: GameState): GameState | null {
    if (state.phase === 'waiting' || state.phase === 'dealing') return null;
    const projected = projectStateFor(state, 'spectator', this.publicHandSeed);
    this.spectatorHistory.push({ seq: this.spectatorSeq++, state: projected });
    if (this.spectatorHistory.length > MAX_SPECTATOR_HISTORY) {
      this.spectatorHistory.splice(0, this.spectatorHistory.length - MAX_SPECTATOR_HISTORY);
    }
    return projected;
  }

  private revokeToken(token: string | null): void {
    if (!token) return;
    if (this.revokedTokens.has(token)) return;
    if (this.revokedTokens.size >= MAX_REVOKED_TOKENS) {
      const oldest = this.revokedTokens.values().next().value;
      if (oldest !== undefined) this.revokedTokens.delete(oldest);
    }
    this.revokedTokens.add(token);
  }

  private recordKickedPlayer(playerId: string | null): void {
    if (!playerId) return;
    if (this.kickedPlayerIds.has(playerId)) return;
    if (this.kickedPlayerIds.size >= MAX_KICKED_PLAYER_IDS) {
      const oldest = this.kickedPlayerIds.values().next().value;
      if (oldest !== undefined) this.kickedPlayerIds.delete(oldest);
    }
    this.kickedPlayerIds.add(playerId);
  }

  private hasAnyRoomState(): boolean {
    if (this.hostPlayerId !== null || this.state.phase !== 'waiting' || this.handNo > 0) {
      return true;
    }
    for (const s of SEATS) {
      const slot = this.seats[s];
      if (slot.playerId !== null || slot.bot !== null || slot.formerPlayerId !== null) return true;
    }
    return false;
  }

  private refreshAbandonment(nowMs: number): void {
    if (this.abandonedRoomTtlMs <= 0 || this.dissolved) {
      this.abandonedSinceMs = null;
      return;
    }
    if (this.connectedHumanCount() > 0) {
      if (this.abandonedSinceMs !== null) {
        this.abandonedSinceMs = null;
        this.markDirty();
      }
      return;
    }
    if (this.abandonedSinceMs === null && this.hasAnyRoomState()) {
      this.abandonedSinceMs = nowMs;
      this.markDirty();
    }
  }

  private stateMsgFor(
    viewer: Seat | 'spectator',
    reconnectToken?: string,
    includeRecentFrames = false,
  ): Extract<ServerMessage, { t: 'state' }> {
    const matchSummary = this.getMatchSummary();
    const recentFrames =
      viewer === 'spectator' && includeRecentFrames && this.spectatorHistory.length > 0
        ? this.spectatorHistory.slice()
        : undefined;
    return {
      t: 'state',
      state: projectStateFor(this.state, viewer, this.publicHandSeed),
      you: viewer,
      ...(reconnectToken !== undefined ? { reconnectToken } : {}),
      protocolVersion: PROTOCOL_VERSION,
      ...(matchSummary !== null ? { matchSummary } : {}),
      ...(recentFrames !== undefined ? { recentFrames } : {}),
      serverNow: this.now(),
    };
  }

  private onHello(
    connectionId: string,
    msg: {
      playerId: string;
      displayName: string;
      matchCode: string;
      spectate?: boolean;
      reconnectToken?: string;
      protocolVersion?: number;
      quickMatch?: boolean;
      faanMin?: number;
    },
  ): Outbound[] {
    if (msg.protocolVersion !== undefined && msg.protocolVersion !== PROTOCOL_VERSION) {
      return [
        errMsg(
          connectionId,
          'VERSION',
          `unsupported protocol version ${msg.protocolVersion}; expected ${PROTOCOL_VERSION}`,
        ),
      ];
    }
    if (this.expectedMatchCode !== null && msg.matchCode !== this.expectedMatchCode) {
      return [errMsg(connectionId, 'MATCH_CODE', 'matchCode does not match room')];
    }

    const displayName = sanitizeWireText(msg.displayName).slice(0, 32);
    if (displayName.length === 0) {
      return [errMsg(connectionId, 'SCHEMA', 'displayName must not be empty')];
    }
    if (msg.reconnectToken !== undefined && this.revokedTokens.has(msg.reconnectToken)) {
      return [errMsg(connectionId, 'AUTH', 'reconnect token has been revoked')];
    }
    if (this.kickedPlayerIds.has(msg.playerId)) {
      return [errMsg(connectionId, 'KICKED', 'removed by host')];
    }

    const out: Outbound[] = [];
    const currentSeat = this.seatFor(connectionId);

    // Explicit spectate request (including downgrading a non-host seated guest between hands).
    if (msg.spectate) {
      if (currentSeat !== null) {
        const held = this.seats[currentSeat];
        if (held.playerId !== null && held.playerId === this.hostPlayerId) {
          return [errMsg(connectionId, 'HOST', 'host must transfer host before spectating')];
        }
        if (this.state.phase !== 'waiting' && this.state.phase !== 'resolved') {
          return [errMsg(connectionId, 'PHASE', 'cannot switch to spectator mid-hand')];
        }
        if (!this.spectators.has(connectionId) && this.spectators.size >= this.maxSpectators) {
          return [errMsg(connectionId, 'ROOM_FULL', 'spectator limit reached')];
        }
        // Cleanly vacate the guest's seat between hands (no zombie passive stand-in).
        this.seats[currentSeat] = emptySeat();
        this.markDirty();
        this.refreshAbandonment(this.now());
      } else if (!this.spectators.has(connectionId) && this.spectators.size >= this.maxSpectators) {
        return [
          errMsg(connectionId, 'ROOM_FULL', 'spectator limit reached'),
          { kind: 'closeConnection', connectionId },
        ];
      }
      this.dissolved = false;
      this.spectators.add(connectionId);
      out.push(
        {
          kind: 'sendTo',
          connectionId,
          msg: this.stateMsgFor('spectator', undefined, true),
        },
        this.lobbyBroadcast(),
        ...this.maybeScheduleAlarm(),
      );
      return out;
    }

    // Prevent a single live socket from claiming multiple seats simultaneously.
    if (currentSeat !== null) {
      const held = this.seats[currentSeat];
      if (held.playerId !== msg.playerId) {
        return [errMsg(connectionId, 'ALREADY_SEATED', 'connection already holds another seat')];
      }
      // Idempotent re-hello on the same connection: refresh displayName and resend state.
      if (held.displayName !== displayName) {
        held.displayName = displayName;
        this.markDirty();
      }
      const token = held.reconnectToken ?? this.generateToken();
      held.reconnectToken = token;
      this.dissolved = false;
      const nowMs = this.now();
      if (
        this.state.phase === 'waiting' &&
        this.isQuickMatch === true &&
        this.quickMatchDeadlineMs === null &&
        this.quickMatchCountdownMs > 0
      ) {
        this.quickMatchDeadlineMs = nowMs + this.quickMatchCountdownMs;
        this.markDirty();
      }
      this.refreshAbandonment(nowMs);
      return [
        {
          kind: 'sendTo',
          connectionId,
          msg: this.stateMsgFor(currentSeat, token),
        },
        this.lobbyBroadcast(),
        ...this.maybeScheduleAlarm(),
      ];
    }

    const seat = this.findOrAssignSeat(msg.playerId);
    if (msg.quickMatch === true && this.isTooLateForQuickMatch(seat, msg.playerId)) {
      return [
        errMsg(connectionId, 'ROOM_FULL', 'quick match already started or full'),
        { kind: 'closeConnection', connectionId },
      ];
    }
    if (seat === null) {
      if (!this.spectators.has(connectionId) && this.spectators.size >= this.maxSpectators) {
        return [
          errMsg(connectionId, 'ROOM_FULL', 'spectator limit reached'),
          { kind: 'closeConnection', connectionId },
        ];
      }
      this.dissolved = false;
      this.spectators.add(connectionId);
      return [
        {
          kind: 'sendTo',
          connectionId,
          msg: this.stateMsgFor('spectator', undefined, true),
        },
        this.lobbyBroadcast(),
      ];
    }

    const existing = this.seats[seat];
    const isSameOwner =
      existing.playerId === msg.playerId || existing.formerPlayerId === msg.playerId;

    // Seat hijacking guard: refuse overwriting an actively-connected seat
    // unless the caller presents the server-issued `reconnectToken`.
    if (existing.connectionId !== null && existing.connectionId !== connectionId) {
      if (existing.reconnectToken !== null && msg.reconnectToken === existing.reconnectToken) {
        out.push(
          errMsg(existing.connectionId, 'SUPERSEDED', 'this seat was opened in another window'),
          { kind: 'closeConnection', connectionId: existing.connectionId },
        );
      } else {
        return [errMsg(connectionId, 'SEAT_TAKEN', 'seat is already connected on another socket')];
      }
    } else if (
      isSameOwner &&
      existing.reconnectToken !== null &&
      msg.reconnectToken !== undefined &&
      msg.reconnectToken !== existing.reconnectToken
    ) {
      return [errMsg(connectionId, 'AUTH', 'invalid reconnect token')];
    }

    // Remove from spectator set if a viewer is upgrading into an open seat.
    this.dissolved = false;
    this.spectators.delete(connectionId);

    let token: string;
    if (
      isSameOwner &&
      existing.reconnectToken !== null &&
      msg.reconnectToken === existing.reconnectToken
    ) {
      token = existing.reconnectToken;
    } else {
      if (isSameOwner && existing.reconnectToken !== null && msg.reconnectToken === undefined) {
        // Tokenless disconnected-owner reclaim (e.g. a second window sharing localStorage
        // playerId after the first window closed): rotate and revoke the prior token so it
        // is never exfiltrated and can no longer be reused.
        this.revokeToken(existing.reconnectToken);
      }
      token = this.generateToken();
    }

    const nowMs = this.now();
    const wasEmptyWaiting =
      this.state.phase === 'waiting' && this.hostPlayerId === null && this.isQuickMatch === null;

    this.seats[seat] = {
      ...emptySeat(),
      playerId: msg.playerId,
      displayName,
      connectionId,
      reconnectToken: token,
    };
    if (
      this.botActionDeadline !== null &&
      this.state.phase === 'turn' &&
      this.state.turn === seat
    ) {
      this.botActionDeadline = null;
    }
    if (this.hostPlayerId === null) this.hostPlayerId = msg.playerId;

    if (wasEmptyWaiting) {
      this.isQuickMatch = msg.quickMatch === true;
      if (
        msg.quickMatch === true &&
        (msg.faanMin === 0 || msg.faanMin === 1 || msg.faanMin === 3 || msg.faanMin === 5)
      ) {
        this.state = {
          ...this.state,
          rules: { ...this.state.rules, faanMin: msg.faanMin },
        };
      }
    } else if (this.isQuickMatch === null && this.hostPlayerId !== null) {
      // Legacy waiting rooms created without quickMatch remain isolated private rooms.
      this.isQuickMatch = false;
    }

    if (this.state.phase === 'waiting' && this.isQuickMatch === true) {
      if (this.quickMatchDeadlineMs === null && this.quickMatchCountdownMs > 0) {
        this.quickMatchDeadlineMs = nowMs + this.quickMatchCountdownMs;
      }
      const allReady =
        this.allSeatsFilled() && SEATS.every((s) => this.seats[s].disconnectedSinceMs === null);
      if (allReady) {
        this.refreshAbandonment(nowMs);
        this.markDirty();
        out.push(
          {
            kind: 'sendTo',
            connectionId,
            msg: this.stateMsgFor(seat, token),
          },
          ...this.startQuickMatch(nowMs),
          ...this.maybeScheduleAlarm(),
        );
        return out;
      }
    }

    this.refreshAbandonment(nowMs);
    this.markDirty();

    out.push(
      {
        kind: 'sendTo',
        connectionId,
        msg: this.stateMsgFor(seat, token),
      },
      this.lobbyBroadcast(),
    );
    out.push(...this.maybeScheduleAlarm());
    return out;
  }

  /**
   * Quick Match promises a new game, so once this one is full or under way a
   * newcomer is turned away to search again, neither watching it nor taking
   * over a seat somebody left. Players with a seat of their own come back to it.
   */
  private isTooLateForQuickMatch(seat: Seat | null, playerId: string): boolean {
    if (this.isQuickMatch !== true) return false;
    if (seat === null) return true;
    const slot = this.seats[seat];
    const isOwner = slot.playerId === playerId || slot.formerPlayerId === playerId;
    return !isOwner && this.state.phase !== 'waiting';
  }

  /**
   * Deals the first hand of a full Quick Match table. Clients need the names of
   * everyone at the table before the hand, but a waiting room without a countdown
   * looks like an ordinary one the host has to start. So the lobby goes out with
   * the countdown still in it, and once more without it after the deal.
   */
  private startQuickMatch(nowMs: number): Outbound[] {
    const out: Outbound[] = [this.lobbyBroadcast()];
    try {
      out.push(...this.apply({ t: 'startHand', seed: this.dealSeed() }, nowMs));
      out.push(...this.runBots(nowMs));
      out.push(...this.maybeFinishClaimWindow(nowMs));
    } catch (e) {
      console.error('quick-match start error', e);
    }
    // Also when the deal failed, or the expired countdown would fire again at once.
    this.quickMatchDeadlineMs = null;
    out.push(this.lobbyBroadcast());
    return out;
  }

  private findOrAssignSeat(playerId: string): Seat | null {
    // 1. Live playerId match — within grace, or never disconnected.
    for (const s of SEATS) {
      if (this.seats[s].playerId === playerId) return s;
    }
    // 2. Post-grace reclaim — original owner returning after grace expired.
    for (const s of SEATS) {
      if (this.seats[s].playerId === null && this.seats[s].formerPlayerId === playerId) return s;
    }
    // 3. Empty seat — no playerId, no bot.
    for (const s of SEATS) {
      if (this.seats[s].playerId === null && this.seats[s].bot === null) return s;
    }
    // 4. Any abandoned auto-bot stand-in — last-resort claim for a new joiner.
    for (const s of SEATS) {
      if (this.seats[s].playerId === null && this.seats[s].botAutoInstalled) return s;
    }
    return null;
  }

  private onAction(connectionId: string, action: WireAction): Outbound[] {
    if (action.t === 'resolveClaims') {
      return [errMsg(connectionId, 'FORBIDDEN', 'resolveClaims is server-only')];
    }
    if (action.t === 'declareWin' && !action.selfDraw) {
      return [errMsg(connectionId, 'FORBIDDEN', 'ron must be declared via declareClaim hu')];
    }

    if (action.t === 'startHand' || action.t === 'setRules') {
      const sender = this.playerIdFor(connectionId);
      if (sender === null || sender !== this.hostPlayerId) {
        return [errMsg(connectionId, 'HOST', 'only the host can perform this action')];
      }
    } else {
      const callerSeat = this.seatFor(connectionId);
      if (callerSeat === null || action.seat !== callerSeat) {
        return [errMsg(connectionId, 'SEAT', 'cannot act for another seat')];
      }
    }

    if (action.t === 'startHand' && !this.allSeatsFilled()) {
      return [errMsg(connectionId, 'SEATS', 'all seats must be filled before starting')];
    }

    // Automatic round-wind progression, match-length enforcement, and
    // in-room rematch (`resetMatch: true`) between hands.
    let effectiveAction: Action;
    if (action.t === 'startHand') {
      const { resetMatch, ...startHandBase } = action;
      if (resetMatch === true) {
        if (this.state.phase !== 'waiting' && this.state.phase !== 'resolved') {
          return [errMsg(connectionId, 'PHASE', 'resetMatch is only allowed between hands')];
        }
        // Reset scoreboard, match stats, wind, and hand counter while preserving room rules & seats.
        this.state = emptyState(this.state.rules);
        this.quickMatchDeadlineMs = null;
        this.matchStats = emptyMatchStats();
        this.handNo = 0;
        this.handStartedAtMs = null;
        this.clearSpectatorHistory();
        this.markDirty();
        effectiveAction = {
          ...startHandBase,
          prevailingWind: startHandBase.prevailingWind ?? 'E',
        };
      } else if (this.state.phase === 'resolved') {
        const nextRound = nextRoundState(this.state);
        if (nextRound.matchComplete) {
          return [errMsg(connectionId, 'MATCH_COMPLETE', 'configured match length has completed')];
        }
        if (startHandBase.dealer === undefined && startHandBase.prevailingWind === undefined) {
          effectiveAction = {
            ...startHandBase,
            dealer: nextRound.dealer,
            prevailingWind: nextRound.prevailingWind,
          };
        } else if (
          startHandBase.prevailingWind === undefined &&
          startHandBase.dealer === nextRound.dealer
        ) {
          effectiveAction = {
            ...startHandBase,
            prevailingWind: nextRound.prevailingWind,
          };
        } else {
          effectiveAction = startHandBase;
        }
      } else {
        effectiveAction = startHandBase;
      }
    } else {
      effectiveAction = action;
    }

    if (effectiveAction.t === 'declareClaim' && effectiveAction.claim.kind === 'chi') {
      const chiErr = this.validateChiClaim(effectiveAction.seat, effectiveAction.claim.with);
      if (chiErr !== null) return [errMsg(connectionId, 'CLAIM', chiErr)];
    }

    const nowMs = this.now();
    const hadNoActiveBot = this.state.phase !== 'turn' || this.seats[this.state.turn].bot === null;
    let out: Outbound[];
    try {
      out = this.apply(effectiveAction, nowMs);
    } catch (e) {
      if (e instanceof IllegalActionError) {
        return [errMsg(connectionId, e.code, e.message)];
      }
      console.error('onAction apply error', e);
      return [errMsg(connectionId, 'INTERNAL', 'internal error')];
    }
    if (hadNoActiveBot && this.botActionDeadline !== null) {
      this.botActionDeadline = null;
    }

    // Action already mutated `this.state` and produced its deltas; never drop
    // `out` if subsequent bot/claim automation hits an unexpected error.
    try {
      out.push(...this.runBots(nowMs));
      out.push(...this.maybeFinishClaimWindow(nowMs));
    } catch (e) {
      console.error('onAction follow-up error', e);
    }
    out.push(...this.maybeScheduleAlarm());
    return out;
  }

  /**
   * Defense-in-depth validation of `chi` tile pairs before `declareClaim`
   * persists them into `pendingClaims.submitted`. Prevents invalid `with`
   * tiles from crashing `applyClaim` later during claim resolution.
   */
  private validateChiClaim(seat: Seat, withTiles: [Tile, Tile]): string | null {
    if (this.state.phase !== 'awaitingClaims' || !this.state.pendingClaims) {
      return 'no claim window open';
    }
    if (this.state.pendingPromotedGang) {
      return 'chi is not legal during a rob window';
    }
    if (seat !== nextSeat(this.state.pendingClaims.discard.from)) {
      return 'only the next seat can chi';
    }
    const discard = this.state.pendingClaims.discard.tile;
    const [a, b] = withTiles;
    if (discard.kind !== 'suit' || a.kind !== 'suit' || b.kind !== 'suit') {
      return 'chi requires suit tiles';
    }
    if (a.suit !== discard.suit || b.suit !== discard.suit) {
      return 'chi tiles must match discard suit';
    }
    const ranks = [discard.rank, a.rank, b.rank].sort((x, y) => x - y);
    if (ranks[1] !== ranks[0]! + 1 || ranks[2] !== ranks[1]! + 1) {
      return 'chi tiles must form a consecutive sequence';
    }
    const hand = this.state.hands[seat];
    const idxA = hand.findIndex((t) => sameFace(t, a));
    if (idxA < 0) return 'chi tile not in hand';
    const idxB = hand.findIndex((t, i) => i !== idxA && sameFace(t, b));
    if (idxB < 0) return 'chi tile not in hand';
    return null;
  }

  private maybeFinishClaimWindow(nowMs: number): Outbound[] {
    if (this.state.phase !== 'awaitingClaims' || !this.state.pendingClaims) return [];
    const pending = this.state.pendingClaims;
    if (!this.allHumansSubmittedFor(pending, nowMs)) return [];
    if (nowMs < pending.deadlineMs) return [];
    const out = this.resolveClaimWindow(nowMs);
    out.push(...this.runBots(nowMs));
    return out;
  }

  private requireHostBetweenHands(connectionId: string, verb: string): Outbound[] | null {
    const sender = this.playerIdFor(connectionId);
    if (sender === null || sender !== this.hostPlayerId) {
      return [errMsg(connectionId, 'HOST', `only the host can ${verb}`)];
    }
    if (this.state.phase !== 'waiting' && this.state.phase !== 'resolved') {
      return [errMsg(connectionId, 'PHASE', `bot ${verb} only allowed between hands`)];
    }
    return null;
  }

  private onSeatBot(connectionId: string, seat: Seat, kind: SessionBotKind): Outbound[] {
    const gate = this.requireHostBetweenHands(connectionId, 'seat bots');
    if (gate) return gate;
    const slot = this.seats[seat];
    if (slot.connectionId !== null) {
      return [errMsg(connectionId, 'OCCUPIED', 'seat is held by a connected player')];
    }
    if (slot.playerId !== null) {
      return [errMsg(connectionId, 'OCCUPIED', 'seat is held for a disconnected player')];
    }
    const bot = botByKind(kind);
    const existingName = slot.bot !== null && slot.playerId === null ? slot.displayName : null;
    this.seats[seat] = {
      playerId: null,
      displayName: existingName ?? this.allocateBotName(seat),
      bot,
      connectionId: null,
      disconnectedSinceMs: null,
      botAutoInstalled: false,
      formerPlayerId: null,
      reconnectToken: null,
    };
    this.markDirty();
    return [this.lobbyBroadcast(), ...this.maybeScheduleAlarm()];
  }

  private onUnseatBot(connectionId: string, seat: Seat): Outbound[] {
    const gate = this.requireHostBetweenHands(connectionId, 'unseat bots');
    if (gate) return gate;
    const slot = this.seats[seat];
    if (slot.bot === null) {
      return [errMsg(connectionId, 'EMPTY', 'seat does not hold a bot')];
    }
    if (slot.botAutoInstalled && slot.playerId !== null) {
      return [errMsg(connectionId, 'AUTO_BOT', 'cannot unseat a stand-in for a graced player')];
    }
    this.seats[seat] = emptySeat();
    this.markDirty();
    return [this.lobbyBroadcast(), ...this.maybeScheduleAlarm()];
  }

  /**
   * Host-only transfer of host privileges to another connected human player.
   * Allowed in `waiting` or `resolved` (between hands); rejects bots, empty
   * seats, disconnected players, self-transfer, and non-hosts.
   */
  private onTransferHost(connectionId: string, seat: Seat): Outbound[] {
    const gate = this.requireHostBetweenHands(connectionId, 'transfer host');
    if (gate) return gate;
    const slot = this.seats[seat];
    if (slot.playerId === null) {
      return [errMsg(connectionId, 'INVALID_TARGET', 'target seat does not hold a human player')];
    }
    if (slot.playerId === this.hostPlayerId) {
      return [errMsg(connectionId, 'INVALID_TARGET', 'cannot transfer host to yourself')];
    }
    if (slot.connectionId === null) {
      return [errMsg(connectionId, 'INVALID_TARGET', 'target player must be connected')];
    }
    this.hostPlayerId = slot.playerId;
    this.markDirty();
    return [this.lobbyBroadcast()];
  }

  /**
   * Host-only seat removal in the `waiting` room. Removes a guest human or bot
   * from `seat`; if human and connected, notifies them with a `KICKED` error
   * and closes their socket. Cannot kick self, empty seats, or mid-hand/post-hand.
   */
  private onKickSeat(connectionId: string, seat: Seat): Outbound[] {
    const sender = this.playerIdFor(connectionId);
    if (sender === null || sender !== this.hostPlayerId) {
      return [errMsg(connectionId, 'HOST', 'only the host can kick seats')];
    }
    if (this.state.phase !== 'waiting') {
      return [errMsg(connectionId, 'PHASE', 'kicking seats is only allowed in the waiting room')];
    }
    const slot = this.seats[seat];
    if (
      slot.connectionId === connectionId ||
      (slot.playerId !== null && slot.playerId === this.hostPlayerId)
    ) {
      return [errMsg(connectionId, 'INVALID_TARGET', 'host cannot kick themselves')];
    }
    if (slot.playerId === null && slot.bot === null) {
      return [errMsg(connectionId, 'EMPTY', 'seat is already empty')];
    }

    const kickedConnId = slot.connectionId;
    const wasHuman = slot.playerId !== null;
    this.revokeToken(slot.reconnectToken);
    this.recordKickedPlayer(slot.playerId);
    this.seats[seat] = emptySeat();
    this.markDirty();

    const out: Outbound[] = [];
    if (wasHuman && kickedConnId !== null) {
      out.push({
        kind: 'sendTo',
        connectionId: kickedConnId,
        msg: { t: 'error', code: 'KICKED', detail: 'removed by host' },
      });
      out.push({ kind: 'closeConnection', connectionId: kickedConnId });
    }
    out.push(this.lobbyBroadcast());
    out.push(...this.maybeScheduleAlarm());
    return out;
  }

  private playerIdFor(connectionId: string): string | null {
    for (const s of SEATS) {
      if (this.seats[s].connectionId === connectionId) return this.seats[s].playerId;
    }
    return null;
  }

  private seatFor(connectionId: string): Seat | null {
    for (const s of SEATS) {
      if (this.seats[s].connectionId === connectionId) return s;
    }
    return null;
  }

  private onChat(connectionId: string, text: string): Outbound[] {
    const trimmed = sanitizeWireText(text).slice(0, 280);
    if (trimmed.length === 0) return [];
    const seat = this.seatFor(connectionId);
    if (seat === null && !this.spectators.has(connectionId)) {
      return [errMsg(connectionId, 'FORBIDDEN', 'join the room before chatting')];
    }
    return [
      {
        kind: 'broadcast',
        msg: {
          t: 'chat',
          from: seat ?? 'spectator',
          text: trimmed,
          ts: this.now(),
        },
      },
    ];
  }

  /** Apply an action through the engine and return per-viewer projected deltas. */
  private apply(action: Action, nowMs: number = this.now()): Outbound[] {
    const prevPhase = this.state.phase;
    const wasComplete = this.isMatchComplete();
    const dealt: Action =
      action.t === 'startHand' ? { ...action, ...this.dealHand(action.seed) } : action;
    const { state: next, events } = reduce(this.state, dealt, nowMs);
    if (action.t === 'startHand') {
      this.botActionDeadline = null;
      this.quickMatchDeadlineMs = null;
      this.publicHandSeed = next.seed;
      this.handNo += 1;
      this.handStartedAtMs = nowMs;
      this.clearSpectatorHistory();
    }
    if (prevPhase !== 'resolved' && next.phase === 'resolved' && next.lastResult) {
      this.matchStats = addHandResult(this.matchStats, next.lastResult);
    }
    this.state = next;
    const isIntermediateClaim = action.t === 'declareClaim' && next.phase === 'awaitingClaims';
    let projectedSpecState: GameState | null = null;
    if (action.t !== 'setRules' && !isIntermediateClaim) {
      projectedSpecState = this.recordSpectatorFrame(next);
    }
    this.markDirty();
    let out: Outbound[];
    if (isIntermediateClaim) {
      const claimerConnId = this.seats[action.seat].connectionId;
      out =
        claimerConnId !== null
          ? [
              {
                kind: 'sendTo',
                connectionId: claimerConnId,
                msg: {
                  t: 'delta',
                  events: redactEventsFor(events, action.seat, this.publicHandSeed),
                  state: projectStateFor(this.state, action.seat, this.publicHandSeed),
                  serverNow: this.now(),
                },
              },
            ]
          : [];
    } else {
      out = this.deltaBroadcast(events, projectedSpecState);
    }
    if (!wasComplete && this.isMatchComplete()) {
      out.push(...this.matchCompleteStateBroadcast());
    }
    return out;
  }

  /**
   * Push a targeted `state` message carrying `matchSummary` to every live
   * participant and spectator when a structured (`east` / `full`) match
   * completes — on a result, or when the host shortens `matchLength` between
   * hands — so clients can present the match-end podium immediately.
   */
  private matchCompleteStateBroadcast(): Outbound[] {
    const out: Outbound[] = [];
    for (const seat of SEATS) {
      const connId = this.seats[seat].connectionId;
      if (connId === null) continue;
      out.push({
        kind: 'sendTo',
        connectionId: connId,
        msg: this.stateMsgFor(seat),
      });
    }
    if (this.spectators.size > 0) {
      const specMsg = this.stateMsgFor('spectator');
      for (const connId of this.spectators) {
        out.push({ kind: 'sendTo', connectionId: connId, msg: specMsg });
      }
    }
    return out;
  }

  private markDirty(): void {
    this.stateRevision++;
  }

  private computeSoonestAlarmDeadline(): number | null {
    let soonest: number | null = null;
    if (this.state.phase === 'awaitingClaims' && this.state.pendingClaims) {
      const pending = this.state.pendingClaims;
      const awaited = SEATS.filter(
        (s) => s !== pending.discard.from && pending.submitted[s] === undefined,
      );
      soonest = pending.hardDeadlineMs ?? pending.deadlineMs;
      if (awaited.every((s) => this.seats[s].bot !== null)) {
        const standInsFrom = Math.max(0, ...awaited.map((s) => this.standInFromMs(s)));
        soonest = Math.min(soonest, Math.max(pending.deadlineMs, standInsFrom));
      }
    }
    if (
      this.state.phase === 'turn' &&
      this.state.turnDeadlineMs !== undefined &&
      this.isActiveSeatStalledHuman()
    ) {
      const deadline = this.state.turnDeadlineMs;
      if (soonest === null || deadline < soonest) soonest = deadline;
    }
    if (
      this.botActionDeadline !== null &&
      this.state.phase === 'turn' &&
      this.seats[this.state.turn].bot !== null
    ) {
      if (soonest === null || this.botActionDeadline < soonest) {
        soonest = this.botActionDeadline;
      }
    }
    for (const seat of SEATS) {
      const slot = this.seats[seat];
      if (slot.disconnectedSinceMs === null) continue;
      const deadline = slot.disconnectedSinceMs + this.reconnectGraceMs;
      if (soonest === null || deadline < soonest) soonest = deadline;
    }
    if (
      this.state.phase === 'waiting' &&
      this.isQuickMatch === true &&
      this.quickMatchDeadlineMs !== null
    ) {
      if (soonest === null || this.quickMatchDeadlineMs < soonest) {
        soonest = this.quickMatchDeadlineMs;
      }
    }
    if (this.abandonedSinceMs !== null && this.abandonedRoomTtlMs > 0) {
      const deadline = this.abandonedSinceMs + this.abandonedRoomTtlMs;
      if (soonest === null || deadline < soonest) soonest = deadline;
    }
    return soonest;
  }

  private maybeScheduleAlarm(): Outbound[] {
    const soonest = this.computeSoonestAlarmDeadline();
    if (soonest === this.lastEmittedDeadline) return [];
    const hadAlarm = this.lastEmittedDeadline !== null;
    this.lastEmittedDeadline = soonest;
    if (soonest !== null) return [{ kind: 'scheduleAlarm', deadlineMs: soonest }];
    return hadAlarm ? [{ kind: 'clearAlarm' }] : [];
  }

  private isActiveSeatStalledHuman(): boolean {
    if (this.state.phase !== 'turn') return false;
    const slot = this.seats[this.state.turn];
    return slot.bot === null && slot.connectionId !== null;
  }

  private safeBotDiscard(bot: Bot<AnyBotKind>, seat: Seat): Tile | null {
    try {
      const picked = bot.pickDiscard({ state: this.state, seat });
      if (picked) return picked;
    } catch (e) {
      console.error('bot pickDiscard threw', e);
    }
    try {
      const fallback = passiveBot.pickDiscard({ state: this.state, seat });
      if (fallback) return fallback;
    } catch (e) {
      console.error('passiveBot pickDiscard threw', e);
    }
    return this.state.hands[seat][0] ?? null;
  }

  private runBots(nowMs: number): Outbound[] {
    const out: Outbound[] = [];
    for (let i = 0; i < 256; i++) {
      const state = this.state;
      if (state.phase === 'awaitingClaims' && state.pendingClaims) {
        const pending = state.pendingClaims;
        let polledBot = false;
        for (const seat of SEATS) {
          if (seat === pending.discard.from) continue;
          if (pending.submitted[seat] !== undefined) continue;
          const bot = this.seats[seat].bot;
          if (!bot || nowMs < this.standInFromMs(seat)) continue;
          let claim: Claim;
          try {
            claim = bot.pickClaim({ state: this.state, seat });
          } catch (e) {
            console.error('bot pickClaim threw', e);
            claim = { kind: 'pass' };
          }
          try {
            out.push(...this.apply({ t: 'declareClaim', seat, claim }, nowMs));
          } catch (e) {
            if (e instanceof IllegalActionError) {
              out.push(...this.apply({ t: 'declareClaim', seat, claim: { kind: 'pass' } }, nowMs));
            } else {
              throw e;
            }
          }
          polledBot = true;
          break;
        }
        if (polledBot) continue;
        if (this.botActionDeadline !== null) {
          this.botActionDeadline = null;
          this.markDirty();
        }
        return out;
      }
      if (state.phase !== 'turn') {
        if (this.botActionDeadline !== null) {
          this.botActionDeadline = null;
          this.markDirty();
        }
        return out;
      }
      const seat = state.turn;
      const bot = this.seats[seat].bot;
      if (!bot) {
        if (this.botActionDeadline !== null) {
          this.botActionDeadline = null;
          this.markDirty();
        }
        return out;
      }
      if (!state.hasDrawn) {
        try {
          out.push(...this.apply({ t: 'draw', seat }, nowMs));
        } catch (e) {
          if (e instanceof IllegalActionError) return out;
          throw e;
        }
        if (this.state.phase !== 'turn') continue;
      }
      if (this.botActionDeadline === null) {
        this.botActionDeadline = Math.max(nowMs + this.botPaceMs, this.standInFromMs(seat));
        this.markDirty();
      }
      if (nowMs < this.botActionDeadline) return out;
      this.botActionDeadline = null;
      this.markDirty();
      try {
        out.push(...this.apply({ t: 'declareWin', seat, selfDraw: true }, nowMs));
        continue;
      } catch (e) {
        if (!(e instanceof IllegalActionError)) throw e;
      }
      if (bot.pickTurnAction && this.state.deadWall.length > 0) {
        let turnAction: BotTurnAction | null = null;
        try {
          turnAction = bot.pickTurnAction({ state: this.state, seat });
        } catch (e) {
          console.error('bot pickTurnAction threw', e);
        }
        if (turnAction !== null) {
          try {
            out.push(...this.apply(turnAction, nowMs));
            continue;
          } catch (e) {
            if (!(e instanceof IllegalActionError)) throw e;
          }
        }
      }
      const tile = this.safeBotDiscard(bot, seat);
      if (!tile) return out;
      try {
        out.push(...this.apply({ t: 'discard', seat, tile }, nowMs));
      } catch (e) {
        if (e instanceof IllegalActionError) {
          const fallback = this.state.hands[seat][0];
          if (!fallback) return out;
          out.push(...this.apply({ t: 'discard', seat, tile: fallback }, nowMs));
        } else {
          throw e;
        }
      }
    }
    return out;
  }

  /**
   * Emit per-connection projected `delta` messages to every seated player
   * and every connected spectator so no hidden hands, wall order, deadWall,
   * PRNG seed, pending claims, or opponent drawn tiles leak over the wire.
   */
  private deltaBroadcast(events: Event[], cachedSpecState: GameState | null = null): Outbound[] {
    const out: Outbound[] = [];
    const serverNow = this.now();
    for (const seat of SEATS) {
      const connId = this.seats[seat].connectionId;
      if (connId === null) continue;
      out.push({
        kind: 'sendTo',
        connectionId: connId,
        msg: {
          t: 'delta',
          events: redactEventsFor(events, seat, this.publicHandSeed),
          state: projectStateFor(this.state, seat, this.publicHandSeed),
          serverNow,
        },
      });
    }
    if (this.spectators.size > 0) {
      const specMsg: ServerMessage = {
        t: 'delta',
        events: redactEventsFor(events, 'spectator', this.publicHandSeed),
        state: cachedSpecState ?? projectStateFor(this.state, 'spectator', this.publicHandSeed),
        serverNow,
      };
      for (const connId of this.spectators) {
        out.push({ kind: 'sendTo', connectionId: connId, msg: specMsg });
      }
    }
    return out;
  }

  /**
   * Seat roster for everyone in the room. A player's real id lets them reclaim
   * their seat after a drop, so others only ever see a per-seat stand-in.
   */
  private lobbyBroadcast(): Outbound {
    const publicIdOf = (seat: Seat) =>
      this.seats[seat].playerId === null ? `bot-${seat}` : `seat-${seat}`;
    const hostSeat =
      this.hostPlayerId === null
        ? undefined
        : SEATS.find((seat) => this.seats[seat].playerId === this.hostPlayerId);
    const players: PublicPlayer[] = SEATS.map((seat) => {
      const slot = this.seats[seat];
      return {
        playerId: publicIdOf(seat),
        displayName: slot.displayName ?? (slot.bot ? botDisplayName(slot.bot) : `Seat ${seat + 1}`),
        seat,
        connected: slot.connectionId !== null,
        isBot: slot.bot !== null,
        ...(slot.bot ? { botKind: slot.bot.kind as BotKind } : {}),
      };
    });
    const matchmaking =
      this.isQuickMatch === true &&
      this.state.phase === 'waiting' &&
      this.quickMatchDeadlineMs !== null
        ? { deadlineMs: this.quickMatchDeadlineMs, totalMs: this.quickMatchCountdownMs }
        : null;
    return {
      kind: 'broadcast',
      msg: {
        t: 'lobby',
        players,
        host: hostSeat === undefined ? null : publicIdOf(hostSeat),
        rules: this.state.rules,
        viewers: this.spectators.size,
        matchmaking,
        serverNow: this.now(),
      },
    };
  }

  private dealSeed(): number {
    return 1 + Math.floor(randomUnit() * 0x7ffffffe);
  }
}

function errMsg(connectionId: string, code: string, detail?: string): Outbound {
  const msg: ServerMessage =
    detail !== undefined ? { t: 'error', code, detail } : { t: 'error', code };
  return { kind: 'sendTo', connectionId, msg };
}

function cloneMatchStats(stats: MatchStats): MatchStats {
  return {
    totalHands: stats.totalHands,
    draws: stats.draws,
    wins: { ...stats.wins },
    selfDrawWins: { ...stats.selfDrawWins },
    highestFaan: { ...stats.highestFaan },
  };
}

function emptySeat(): SeatState {
  return {
    playerId: null,
    displayName: null,
    bot: null,
    connectionId: null,
    disconnectedSinceMs: null,
    botAutoInstalled: false,
    formerPlayerId: null,
    reconnectToken: null,
  };
}

function defaultTokenGenerator(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tok-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
}

/**
 * A deal no player can work out: the seed behind the dice everyone sees says
 * nothing about the wall, which has far more randomness than a seed could hold.
 */
function dealRandomHand(): { seed: number; wall: Tile[] } {
  return {
    seed: 1 + Math.floor(randomUnit() * 0x7ffffffe),
    wall: shuffleWith(buildWall(), randomUnit),
  };
}

/** Uniform in `[0, 1)`. Hermes has no `crypto`, but there the host's own device is the server. */
function randomUnit(): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    return crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;
  }
  return Math.random();
}

function botDisplayName(bot: Bot<AnyBotKind>): string {
  return protocolBotDisplayName(bot.kind);
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asNullableString(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function asNullableFiniteNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function asNonNegInt(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : 0;
}

function sanitizeSeatNumbers(raw: unknown): Record<Seat, number> {
  const rec = isPlainRecord(raw) ? raw : {};
  return {
    0: asNonNegInt(rec[0]),
    1: asNonNegInt(rec[1]),
    2: asNonNegInt(rec[2]),
    3: asNonNegInt(rec[3]),
  };
}

function sanitizeMatchStats(raw: unknown): MatchStats {
  if (!isPlainRecord(raw)) return emptyMatchStats();
  return {
    totalHands: asNonNegInt(raw.totalHands),
    draws: asNonNegInt(raw.draws),
    wins: sanitizeSeatNumbers(raw.wins),
    selfDrawWins: sanitizeSeatNumbers(raw.selfDrawWins),
    highestFaan: sanitizeSeatNumbers(raw.highestFaan),
  };
}

function hasValidSeatMap(raw: unknown, expectArrays: boolean): boolean {
  if (!isPlainRecord(raw)) return false;
  for (const s of SEATS) {
    const val = raw[s];
    if (expectArrays ? !Array.isArray(val) : typeof val !== 'number' || !Number.isFinite(val)) {
      return false;
    }
  }
  return true;
}

/**
 * Defensively validates and migrates a persisted DO snapshot (including
 * pre-versioned snapshots missing `snapshotVersion` or newer optional fields)
 * into a clean v1 `MatchSessionSnapshot`. Returns `null` if the snapshot is
 * structurally unusable or from an unsupported future version so `MatchRoom.onStart`
 * never crashes on corrupted storage.
 */
export function migrateMatchSessionSnapshot(raw: unknown): MatchSessionSnapshot | null {
  if (!isPlainRecord(raw)) return null;

  // Reject unknown future versions while accepting legacy pre-versioned snapshots
  // (where `snapshotVersion` and/or `version` may be absent).
  if (raw.snapshotVersion !== undefined && raw.snapshotVersion !== CURRENT_SNAPSHOT_VERSION) {
    return null;
  }
  if (raw.version !== undefined && raw.version !== 1) {
    return null;
  }

  const rawState = raw.state;
  if (!isPlainRecord(rawState)) return null;
  if (typeof rawState.phase !== 'string' || !VALID_PHASES.has(rawState.phase)) return null;
  if (!isPlainRecord(rawState.rules)) return null;
  if (
    !hasValidSeatMap(rawState.hands, true) ||
    !hasValidSeatMap(rawState.melds, true) ||
    !hasValidSeatMap(rawState.discards, true) ||
    !hasValidSeatMap(rawState.scoreboard, false)
  ) {
    return null;
  }

  const state: GameState = {
    ...(rawState as unknown as GameState),
    rules: { ...DEFAULT_RULES, ...(rawState.rules as Partial<GameState['rules']>) },
    seed: typeof rawState.seed === 'number' && Number.isFinite(rawState.seed) ? rawState.seed : 0,
    wall: Array.isArray(rawState.wall) ? (rawState.wall as Tile[]) : [],
    deadWall: Array.isArray(rawState.deadWall) ? (rawState.deadWall as Tile[]) : [],
    discardOrder: Array.isArray(rawState.discardOrder)
      ? (rawState.discardOrder as GameState['discardOrder'])
      : [],
    hasDrawn: Boolean(rawState.hasDrawn),
    drewThisTurn: Boolean(rawState.drewThisTurn),
    gangReplacementCount: asNonNegInt(rawState.gangReplacementCount),
  };

  const rawSeats = isPlainRecord(raw.seats) ? raw.seats : {};
  const seats = {} as Record<Seat, SerializableSeat>;
  for (const seat of SEATS) {
    const entry = isPlainRecord(rawSeats[seat]) ? rawSeats[seat] : null;
    const rawBotKind = entry?.botKind;
    const botKind: SessionBotKind | null =
      typeof rawBotKind === 'string' && VALID_BOT_KINDS.has(rawBotKind)
        ? (rawBotKind as SessionBotKind)
        : null;
    const botAutoInstalled = Boolean(entry?.botAutoInstalled);
    seats[seat] = {
      playerId: asNullableString(entry?.playerId),
      displayName: asNullableString(entry?.displayName),
      botKind: botKind ?? (botAutoInstalled ? 'passive' : null),
      disconnectedSinceMs: asNullableFiniteNumber(entry?.disconnectedSinceMs),
      botAutoInstalled,
      formerPlayerId: asNullableString(entry?.formerPlayerId),
      reconnectToken: asNullableString(entry?.reconnectToken),
    };
  }

  const revokedTokens = Array.isArray(raw.revokedTokens)
    ? raw.revokedTokens
        .filter((t): t is string => typeof t === 'string' && t.length > 0 && t.length <= 128)
        .slice(-MAX_REVOKED_TOKENS)
    : undefined;

  const kickedPlayerIds = Array.isArray(raw.kickedPlayerIds)
    ? raw.kickedPlayerIds
        .filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 128)
        .slice(-MAX_KICKED_PLAYER_IDS)
    : undefined;

  const isQuickMatch = typeof raw.isQuickMatch === 'boolean' ? raw.isQuickMatch : null;
  const quickMatchDeadlineMs = asNullableFiniteNumber(raw.quickMatchDeadlineMs);

  return {
    version: 1,
    snapshotVersion: CURRENT_SNAPSHOT_VERSION,
    state,
    hostPlayerId: asNullableString(raw.hostPlayerId),
    seats,
    botActionDeadline: asNullableFiniteNumber(raw.botActionDeadline),
    publicHandSeed: asNullableFiniteNumber(raw.publicHandSeed) ?? state.seed,
    handNo: asNonNegInt(raw.handNo),
    handStartedAtMs: asNullableFiniteNumber(raw.handStartedAtMs),
    abandonedSinceMs: asNullableFiniteNumber(raw.abandonedSinceMs),
    matchStats: sanitizeMatchStats(raw.matchStats),
    isQuickMatch,
    quickMatchDeadlineMs,
    ...(revokedTokens && revokedTokens.length > 0 ? { revokedTokens } : {}),
    ...(kickedPlayerIds && kickedPlayerIds.length > 0 ? { kickedPlayerIds } : {}),
  };
}

export function botByKind(kind: SessionBotKind): Bot<AnyBotKind> {
  switch (kind) {
    case 'simple':
      return simpleBot;
    case 'heuristic':
      return heuristicBot;
    case 'passive':
      return easyBot;
    case 'strong':
      return strongBot;
  }
}
