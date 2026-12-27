import {
  type Event as EngineEvent,
  type GameState,
  type Seat,
  findScoringRule,
  tileId,
} from '@mahjong/game-logic';
import { create } from 'zustand';
import { safeStorage } from '../safeStorage';

/**
 * Local-first personal play statistics persisted in `localStorage`.
 * Zero accounts or backend required — tracks every non-tutorial hand
 * completed by the local player across solo, online, and LAN matches.
 */

export interface PersonalStats {
  version: 1;
  handsPlayed: number;
  wins: number;
  selfDrawWins: number;
  draws: number;
  losses: number;
  highestFaan: number;
  totalFaan: number;
  currentStreak: number;
  bestStreak: number;
  /** Count of wins containing each scoring pattern (keyed by canonical 中文 name). */
  discoveredYaku: Record<string, number>;
  updatedAt: number;
}

export const PERSONAL_STATS_STORAGE_KEY = 'mj.personalStats.v1';
export const PERSONAL_STATS_HAND_KEYS_STORAGE_KEY = 'mj.personalStats.handKeys.v1';
const MAX_RECORDED_HAND_KEYS = 64;

export function emptyPersonalStats(): PersonalStats {
  return {
    version: 1,
    handsPlayed: 0,
    wins: 0,
    selfDrawWins: 0,
    draws: 0,
    losses: 0,
    highestFaan: 0,
    totalFaan: 0,
    currentStreak: 0,
    bestStreak: 0,
    discoveredYaku: {},
    updatedAt: 0,
  };
}

function nonNegInt(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
}

/**
 * Catalogue name for a scored entry. The engine names honor triplets after
 * their tile ('三元牌 Z', '圈風 E'), and stats count the pattern, not the tile.
 */
function yakuName(entryName: string): string {
  return findScoringRule(entryName)?.name ?? entryName;
}

/** Saved maps may hold the engine's per-tile names, which fold into their pattern. */
function sanitizeYakuMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const count = nonNegInt(v);
    const name = yakuName(k);
    if (name.length > 0 && count > 0) out[name] = (out[name] ?? 0) + count;
  }
  return out;
}

export function loadPersonalStats(): PersonalStats {
  try {
    const raw = safeStorage.getItem(PERSONAL_STATS_STORAGE_KEY);
    if (!raw) return emptyPersonalStats();
    const parsed = JSON.parse(raw) as Partial<PersonalStats>;
    if (!parsed || typeof parsed !== 'object') return emptyPersonalStats();
    return {
      version: 1,
      handsPlayed: nonNegInt(parsed.handsPlayed),
      wins: nonNegInt(parsed.wins),
      selfDrawWins: nonNegInt(parsed.selfDrawWins),
      draws: nonNegInt(parsed.draws),
      losses: nonNegInt(parsed.losses),
      highestFaan: nonNegInt(parsed.highestFaan),
      totalFaan: nonNegInt(parsed.totalFaan),
      currentStreak: nonNegInt(parsed.currentStreak),
      bestStreak: nonNegInt(parsed.bestStreak),
      discoveredYaku: sanitizeYakuMap(parsed.discoveredYaku),
      updatedAt: nonNegInt(parsed.updatedAt),
    };
  } catch {
    return emptyPersonalStats();
  }
}

function persistPersonalStats(stats: PersonalStats): void {
  safeStorage.setItem(PERSONAL_STATS_STORAGE_KEY, JSON.stringify(stats));
}

function loadRecordedHandKeys(): string[] {
  try {
    const raw = safeStorage.getItem(PERSONAL_STATS_HAND_KEYS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((k): k is string => typeof k === 'string' && k.length > 0)
      .slice(-MAX_RECORDED_HAND_KEYS);
  } catch {
    return [];
  }
}

function persistRecordedHandKeys(keys: readonly string[]): void {
  safeStorage.setItem(PERSONAL_STATS_HAND_KEYS_STORAGE_KEY, JSON.stringify(keys));
}

/**
 * Stable identity key for a resolved hand so reconnect `state` snapshots and
 * `delta` broadcasts for the same hand never double-count in `PersonalStats`.
 * Returns `null` while the hand is still in progress or lacks `lastResult`.
 */
export function resolvedHandKey(state: GameState, scope?: string): string | null {
  if (state.phase !== 'resolved' || !state.lastResult) return null;
  const r = state.lastResult;
  const result =
    r.kind === 'win'
      ? ['win', r.winner, r.from, r.selfDraw ? 1 : 0, r.faan, tileId(r.tile)]
      : ['draw', r.reason];
  return JSON.stringify([
    scope ?? '',
    state.seed,
    state.prevailingWind,
    state.dealer,
    state.roundStartDealer ?? null,
    state.discardOrder.length,
    state.scoreboard[0],
    state.scoreboard[1],
    state.scoreboard[2],
    state.scoreboard[3],
    result,
  ]);
}

/** Synthesize the hand-ending engine event from a resolved `GameState` snapshot. */
export function resolvedStateToEvents(state: GameState): EngineEvent[] {
  if (state.phase !== 'resolved' || !state.lastResult) return [];
  if (state.lastResult.kind === 'win') {
    const { kind: _kind, winner, ...win } = state.lastResult;
    return [{ t: 'won', seat: winner, ...win }];
  }
  return [{ t: 'drawn-game', reason: state.lastResult.reason }];
}

/**
 * Pure reducer applying a batch of engine events for the local player's seat.
 * Returns the original reference unchanged when no hand-ending event occurred.
 * Drawn hands count toward `handsPlayed` and `draws` without resetting an
 * active win streak.
 */
export function applyHandEventsToStats(
  prev: PersonalStats,
  events: readonly EngineEvent[],
  you: Seat | 'spectator' | null,
  nowMs: number = Date.now(),
): PersonalStats {
  if (typeof you !== 'number' || events.length === 0) return prev;
  let next: PersonalStats | null = null;
  const ensureMutable = (): PersonalStats => {
    if (!next) {
      next = {
        ...prev,
        discoveredYaku: { ...prev.discoveredYaku },
      };
    }
    return next;
  };

  for (const event of events) {
    if (event.t === 'won') {
      const s = ensureMutable();
      s.handsPlayed += 1;
      s.updatedAt = nowMs;
      if (event.seat === you) {
        s.wins += 1;
        if (event.selfDraw) s.selfDrawWins += 1;
        const faan = Math.max(0, Math.floor(event.faan));
        s.totalFaan += faan;
        if (faan > s.highestFaan) s.highestFaan = faan;
        s.currentStreak += 1;
        if (s.currentStreak > s.bestStreak) s.bestStreak = s.currentStreak;
        for (const name of new Set(event.breakdown.map((item) => yakuName(item.name)))) {
          if (name) s.discoveredYaku[name] = (s.discoveredYaku[name] ?? 0) + 1;
        }
      } else {
        s.losses += 1;
        s.currentStreak = 0;
      }
    } else if (event.t === 'drawn-game') {
      const s = ensureMutable();
      s.handsPlayed += 1;
      s.draws += 1;
      s.updatedAt = nowMs;
    }
  }

  return next ?? prev;
}

interface PersonalStatsStore {
  stats: PersonalStats;
  recordedHandKeys: string[];
  recordEvents: (
    events: readonly EngineEvent[],
    you: Seat | 'spectator' | null,
    handKey?: string | null,
  ) => void;
  recordResolvedState: (state: GameState, you: Seat | 'spectator' | null, scope?: string) => void;
  resetStats: () => void;
  reload: () => void;
}

function recordWithDedupe(
  prev: { stats: PersonalStats; recordedHandKeys: string[] },
  events: readonly EngineEvent[],
  you: Seat | 'spectator' | null,
  handKey?: string | null,
): { stats: PersonalStats; recordedHandKeys: string[] } | null {
  if (handKey && prev.recordedHandKeys.includes(handKey)) return null;
  const next = applyHandEventsToStats(prev.stats, events, you);
  if (next === prev.stats) return null;
  persistPersonalStats(next);
  if (!handKey) return { stats: next, recordedHandKeys: prev.recordedHandKeys };
  const recordedHandKeys = [...prev.recordedHandKeys, handKey].slice(-MAX_RECORDED_HAND_KEYS);
  persistRecordedHandKeys(recordedHandKeys);
  return { stats: next, recordedHandKeys };
}

export const usePersonalStats = create<PersonalStatsStore>((set) => ({
  stats: loadPersonalStats(),
  recordedHandKeys: loadRecordedHandKeys(),
  recordEvents: (events, you, handKey) =>
    set((prev) => recordWithDedupe(prev, events, you, handKey) ?? prev),
  recordResolvedState: (state, you, scope) => {
    const handKey = resolvedHandKey(state, scope);
    if (!handKey) return;
    const events = resolvedStateToEvents(state);
    if (events.length === 0) return;
    set((prev) => recordWithDedupe(prev, events, you, handKey) ?? prev);
  },
  resetStats: () => {
    const fresh = emptyPersonalStats();
    persistPersonalStats(fresh);
    safeStorage.removeItem(PERSONAL_STATS_HAND_KEYS_STORAGE_KEY);
    set({ stats: fresh, recordedHandKeys: [] });
  },
  reload: () => set({ stats: loadPersonalStats(), recordedHandKeys: loadRecordedHandKeys() }),
}));
