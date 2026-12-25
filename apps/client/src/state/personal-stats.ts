import { type Event as EngineEvent, type Seat, findScoringRule } from '@mahjong/game-logic';
import { create } from 'zustand';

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
  if (typeof localStorage === 'undefined') return emptyPersonalStats();
  try {
    const raw = localStorage.getItem(PERSONAL_STATS_STORAGE_KEY);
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
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PERSONAL_STATS_STORAGE_KEY, JSON.stringify(stats));
  } catch {
    /* private mode / quota full — keep in-memory state */
  }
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
  recordEvents: (events: readonly EngineEvent[], you: Seat | 'spectator' | null) => void;
  resetStats: () => void;
  reload: () => void;
}

export const usePersonalStats = create<PersonalStatsStore>((set) => ({
  stats: loadPersonalStats(),
  recordEvents: (events, you) =>
    set((prev) => {
      const next = applyHandEventsToStats(prev.stats, events, you);
      if (next === prev.stats) return prev;
      persistPersonalStats(next);
      return { stats: next };
    }),
  resetStats: () => {
    const fresh = emptyPersonalStats();
    persistPersonalStats(fresh);
    set({ stats: fresh });
  },
  reload: () => set({ stats: loadPersonalStats() }),
}));
