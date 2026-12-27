import {
  FAAN_OPTIONS,
  type GameState,
  HONORS,
  SEATS,
  SUITS,
  type Seat,
  WINDS,
} from '@mahjong/game-logic';
import { type MatchStats, isMatchComplete } from '@mahjong/match-session';
import { SESSION_BOT_KINDS } from '@mahjong/protocol';
import { safeStorage } from '../safeStorage';
import type { LobbyState } from './game';

/**
 * Persistence layer for solo-match reload survival. Solo has no
 * server snapshot to fall back on (it's an in-process bot loop), so
 * the only way `/match` can rebuild the engine after a reload is to
 * mirror the live state to localStorage on every `setState` /
 * `setLobby` and rehydrate from there on the next mount. The lobby
 * offers the match again when the app was closed in the middle of it.
 *
 * We persist the engine `state`, the lobby projection, the local seat
 * (`you`), and the hand results behind the final standings. Bot skills
 * already round-trip through `mj.settings.v1` (see `state/game.ts`), so
 * the resumed transport just reads them from settings and we don't
 * duplicate them here.
 *
 * Online + LAN matches don't use this — they have their own URL +
 * server-rebind contract (`matchUrlFor` in `net/join-info.ts`).
 *
 * Key bumped on schema changes; on a version mismatch we drop the
 * snapshot rather than mis-restore.
 */

const STORAGE_KEY = 'mj.activeMatch.solo.v1';

const SUIT_SET: ReadonlySet<string> = new Set(SUITS);
const HONOR_SET: ReadonlySet<string> = new Set(HONORS);
const WIND_SET: ReadonlySet<string> = new Set(WINDS);
const PHASE_SET: ReadonlySet<string> = new Set([
  'waiting',
  'dealing',
  'turn',
  'awaitingClaims',
  'resolved',
]);
const MELD_KIND_SET: ReadonlySet<string> = new Set([
  'chi',
  'peng',
  'gang-exposed',
  'gang-concealed',
  'gang-promoted',
]);
const MATCH_LENGTH_SET: ReadonlySet<string> = new Set(['endless', 'east', 'full']);
const PAYOUT_MODE_SET: ReadonlySet<string> = new Set(['linear', 'hk-exponential']);
const BOT_KIND_SET: ReadonlySet<string> = new Set(SESSION_BOT_KINDS);
const FAAN_MIN_SET: ReadonlySet<number> = new Set(FAAN_OPTIONS);
const SEAT_KEY_SET: ReadonlySet<string> = new Set(['0', '1', '2', '3']);

export interface SoloSnapshot {
  version: 1;
  state: GameState;
  lobby: LobbyState;
  you: Seat | 'spectator';
  /** Absent in snapshots saved by older app versions. */
  matchStats?: MatchStats | undefined;
}

const listeners = new Set<() => void>();
let memoryFallback: string | null = null;
let clearingCorrupt = false;

/** Subscribe to snapshot writes, clears, and corrupt-data evictions. */
export function subscribeSoloSnapshot(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyListeners(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

function clearCorruptAndNotify(): null {
  memoryFallback = null;
  safeStorage.removeItem(STORAGE_KEY);
  if (!clearingCorrupt) {
    clearingCorrupt = true;
    try {
      notifyListeners();
    } finally {
      clearingCorrupt = false;
    }
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegativeFinite(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isSeat(value: unknown): value is Seat {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

function isCopy(value: unknown): boolean {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

function isSeatRecord(value: unknown, check: (entry: unknown) => boolean): boolean {
  if (!isRecord(value)) return false;
  for (const seat of SEATS) {
    if (!Object.prototype.hasOwnProperty.call(value, seat)) return false;
    if (!check(value[seat])) return false;
  }
  return true;
}

function isPartialSeatRecord(value: unknown, check: (entry: unknown) => boolean): boolean {
  if (!isRecord(value)) return false;
  for (const [key, entry] of Object.entries(value)) {
    if (!SEAT_KEY_SET.has(key)) return false;
    if (entry !== undefined && !check(entry)) return false;
  }
  return true;
}

function isValidTile(value: unknown): boolean {
  if (!isRecord(value) || !isCopy(value.copy)) return false;
  if (value.kind === 'suit') {
    return (
      typeof value.suit === 'string' &&
      SUIT_SET.has(value.suit) &&
      typeof value.rank === 'number' &&
      Number.isInteger(value.rank) &&
      value.rank >= 1 &&
      value.rank <= 9
    );
  }
  if (value.kind === 'honor') {
    return typeof value.honor === 'string' && HONOR_SET.has(value.honor);
  }
  return false;
}

function isValidMeld(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    typeof value.kind === 'string' &&
    MELD_KIND_SET.has(value.kind) &&
    Array.isArray(value.tiles) &&
    value.tiles.every(isValidTile) &&
    (value.from === undefined || isSeat(value.from))
  );
}

function isValidDiscardEntry(value: unknown): boolean {
  return isRecord(value) && isValidTile(value.tile) && isSeat(value.from);
}

function isValidFaanBreakdown(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    typeof value.english === 'string' &&
    isFiniteNumber(value.faan) &&
    Array.isArray(value.tiles) &&
    value.tiles.every(isValidTile)
  );
}

function isValidHandResult(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.kind === 'draw') return value.reason === 'wall-empty';
  if (value.kind === 'win') {
    return (
      isSeat(value.winner) &&
      isSeat(value.from) &&
      isValidTile(value.tile) &&
      typeof value.selfDraw === 'boolean' &&
      isFiniteNumber(value.faan) &&
      Array.isArray(value.breakdown) &&
      value.breakdown.every(isValidFaanBreakdown)
    );
  }
  return false;
}

function isValidClaim(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (
    value.kind === 'pass' ||
    value.kind === 'peng' ||
    value.kind === 'gang' ||
    value.kind === 'hu'
  ) {
    return true;
  }
  return (
    value.kind === 'chi' &&
    Array.isArray(value.with) &&
    value.with.length === 2 &&
    isValidTile(value.with[0]) &&
    isValidTile(value.with[1])
  );
}

function isValidClaimRound(value: unknown): boolean {
  return (
    isRecord(value) &&
    isValidDiscardEntry(value.discard) &&
    isFiniteNumber(value.deadlineMs) &&
    (value.softExpiryMs === undefined || isFiniteNumber(value.softExpiryMs)) &&
    (value.hardDeadlineMs === undefined || isFiniteNumber(value.hardDeadlineMs)) &&
    isPartialSeatRecord(value.submitted, isValidClaim)
  );
}

function isDiePair(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    Number.isInteger(value[0]) &&
    Number.isInteger(value[1])
  );
}

function isValidOpeningRolls(value: unknown): boolean {
  return (
    isRecord(value) &&
    isPartialSeatRecord(value.dice, isDiePair) &&
    typeof value.breakPosition === 'number' &&
    Number.isInteger(value.breakPosition) &&
    typeof value.fullRoll === 'boolean'
  );
}

function isValidRuleConfig(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (typeof value.faanMin !== 'number' || !FAAN_MIN_SET.has(value.faanMin)) return false;
  if (
    value.faanMax !== undefined &&
    (!isNonNegativeInt(value.faanMax) || value.faanMax < 1 || value.faanMax > 100)
  ) {
    return false;
  }
  if (typeof value.allowSevenPairs !== 'boolean') return false;
  if (typeof value.allowThirteenOrphans !== 'boolean') return false;
  if (value.extendedYaku !== undefined && typeof value.extendedYaku !== 'boolean') return false;
  if (
    value.payoutMode !== undefined &&
    (typeof value.payoutMode !== 'string' || !PAYOUT_MODE_SET.has(value.payoutMode))
  ) {
    return false;
  }
  if (value.discarderPaysAll !== undefined && typeof value.discarderPaysAll !== 'boolean') {
    return false;
  }
  if (
    value.matchLength !== undefined &&
    (typeof value.matchLength !== 'string' || !MATCH_LENGTH_SET.has(value.matchLength))
  ) {
    return false;
  }
  if (!isNonNegativeFinite(value.turnTimeoutMs)) return false;
  if (!isNonNegativeFinite(value.claimWindowMs)) return false;
  if (value.claimSoftWindowMs !== undefined && !isNonNegativeFinite(value.claimSoftWindowMs)) {
    return false;
  }
  if (value.claimHardWindowMs !== undefined && !isNonNegativeFinite(value.claimHardWindowMs)) {
    return false;
  }
  return true;
}

function isValidTileArray(value: unknown): boolean {
  return Array.isArray(value) && value.every(isValidTile);
}

function isValidMeldArray(value: unknown): boolean {
  return Array.isArray(value) && value.every(isValidMeld);
}

function isValidGameState(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (typeof value.phase !== 'string' || !PHASE_SET.has(value.phase)) return false;
  if (!isValidRuleConfig(value.rules)) return false;
  if (!isFiniteNumber(value.seed)) return false;
  if (typeof value.prevailingWind !== 'string' || !WIND_SET.has(value.prevailingWind)) {
    return false;
  }
  if (!isSeat(value.dealer)) return false;
  if (value.roundStartDealer !== undefined && !isSeat(value.roundStartDealer)) return false;
  if (!isSeat(value.turn)) return false;
  if (typeof value.hasDrawn !== 'boolean') return false;
  if (typeof value.drewThisTurn !== 'boolean') return false;
  if (!isValidTileArray(value.wall)) return false;
  if (!isValidTileArray(value.deadWall)) return false;
  if (!isSeatRecord(value.hands, isValidTileArray)) return false;
  if (!isSeatRecord(value.melds, isValidMeldArray)) return false;
  if (!isSeatRecord(value.discards, isValidTileArray)) return false;
  if (!Array.isArray(value.discardOrder) || !value.discardOrder.every(isValidDiscardEntry)) {
    return false;
  }
  if (value.lastDiscard !== undefined && !isValidDiscardEntry(value.lastDiscard)) return false;
  if (value.pendingClaims !== undefined && !isValidClaimRound(value.pendingClaims)) return false;
  if (value.pendingPromotedGang !== undefined) {
    const pg = value.pendingPromotedGang;
    if (
      !isRecord(pg) ||
      !isSeat(pg.seat) ||
      !isValidTile(pg.tile) ||
      !isNonNegativeInt(pg.meldIdx)
    ) {
      return false;
    }
  }
  if (value.turnDeadlineMs !== undefined && !isFiniteNumber(value.turnDeadlineMs)) return false;
  if (!isSeatRecord(value.scoreboard, isFiniteNumber)) return false;
  if (value.lastResult !== undefined && !isValidHandResult(value.lastResult)) return false;
  if (value.openingRolls !== undefined && !isValidOpeningRolls(value.openingRolls)) return false;
  if (!isNonNegativeInt(value.gangReplacementCount)) return false;
  return true;
}

function isValidPublicPlayer(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (typeof value.playerId !== 'string') return false;
  if (typeof value.displayName !== 'string') return false;
  if (value.seat !== null && !isSeat(value.seat)) return false;
  if (typeof value.connected !== 'boolean') return false;
  if (typeof value.isBot !== 'boolean') return false;
  if (
    value.botKind !== undefined &&
    (typeof value.botKind !== 'string' || !BOT_KIND_SET.has(value.botKind))
  ) {
    return false;
  }
  return true;
}

function isValidLobbyState(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (!Array.isArray(value.players) || !value.players.every(isValidPublicPlayer)) return false;
  if (value.host !== null && typeof value.host !== 'string') return false;
  if (!isValidRuleConfig(value.rules)) return false;
  if (value.viewers !== undefined && !isNonNegativeFinite(value.viewers)) return false;
  return true;
}

function isValidMatchStats(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    isNonNegativeInt(value.totalHands) &&
    isNonNegativeInt(value.draws) &&
    isSeatRecord(value.wins, isNonNegativeInt) &&
    isSeatRecord(value.selfDrawWins, isNonNegativeInt) &&
    isSeatRecord(value.highestFaan, isNonNegativeInt)
  );
}

function isValidSoloSnapshot(value: unknown): value is SoloSnapshot {
  if (!isRecord(value)) return false;
  if (value.version !== 1) return false;
  if (value.you !== 0) return false;
  if (!isValidGameState(value.state)) return false;
  if (!isValidLobbyState(value.lobby)) return false;
  if (value.matchStats !== undefined && !isValidMatchStats(value.matchStats)) return false;
  return true;
}

export function saveSoloSnapshot(snap: Omit<SoloSnapshot, 'version'>): void {
  const payload: SoloSnapshot = { version: 1, ...snap };
  let serialized: string;
  try {
    serialized = JSON.stringify(payload);
  } catch {
    memoryFallback = null;
    safeStorage.removeItem(STORAGE_KEY);
    notifyListeners();
    return;
  }
  if (safeStorage.setItem(STORAGE_KEY, serialized)) {
    memoryFallback = null;
  } else {
    // Evict any stale earlier snapshot from persistent storage so quota
    // exhaustion cannot resurrect an abandoned/completed match on reload,
    // while keeping the latest snapshot in memory for blocked-storage tabs.
    safeStorage.removeItem(STORAGE_KEY);
    memoryFallback = serialized;
  }
  notifyListeners();
}

export function readSoloSnapshot(): SoloSnapshot | null {
  const stored = safeStorage.getItem(STORAGE_KEY);
  let raw: string | null;
  if (stored !== null) {
    memoryFallback = null;
    raw = stored;
  } else {
    raw = memoryFallback;
  }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isValidSoloSnapshot(parsed)) return clearCorruptAndNotify();
    return parsed;
  } catch {
    return clearCorruptAndNotify();
  }
}

/** The saved match if there is something left to play in it, for the lobby to offer. */
export function readUnfinishedSolo(): SoloSnapshot | null {
  const snap = readSoloSnapshot();
  // App versions that did not save `matchStats` saved tutorial lessons as matches.
  if (!snap?.matchStats || snap.state.phase === 'waiting') return null;
  try {
    if (isMatchComplete(snap.state)) return null;
  } catch {
    return clearCorruptAndNotify();
  }
  return snap;
}

export function clearSoloSnapshot(): void {
  memoryFallback = null;
  safeStorage.removeItem(STORAGE_KEY);
  notifyListeners();
}
