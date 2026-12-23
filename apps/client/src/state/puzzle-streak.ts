import { DRILL_CATEGORIES, type DrillCategoryId } from '@mahjong/game-logic';
import { create } from 'zustand';

export const DAILY_MODES = ['daily-discard', 'daily-waits', 'daily-claim', 'daily-score'] as const;
export type DailyMode = (typeof DAILY_MODES)[number];

export interface PuzzleStreakState {
  currentStreak: number;
  bestStreak: number;
  totalSolved: number;
  lastSolvedDate: string | null;
  /** Up to the 90 most recent YYYY-MM-DD daily keys solved. */
  solvedDates: string[];
  /** Completions on lastSolvedDate. Older v1 saves only recorded the day. */
  solvedModes?: DailyMode[];
  /** Per-category solved counts for Skill Drills (`DRILL_CATEGORIES`). */
  drillCounts: Partial<Record<DrillCategoryId, number>>;
}

export const EMPTY_PUZZLE_STREAK: PuzzleStreakState = {
  currentStreak: 0,
  bestStreak: 0,
  totalSolved: 0,
  lastSolvedDate: null,
  solvedDates: [],
  drillCounts: {},
};

const VALID_DRILL_IDS = new Set<string>(DRILL_CATEGORIES.map((c) => c.id));

const STORAGE_KEY = 'mj.puzzle-streak.v1';
const MAX_SOLVED_HISTORY = 90;

/** Local calendar date key (`YYYY-MM-DD`) so daily puzzles roll over at local midnight. */
export function todayDateKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Return the `YYYY-MM-DD` date key immediately preceding `dateKey`. */
export function previousDateKey(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return '';
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  dt.setUTCDate(dt.getUTCDate() - 1);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Record a solved daily puzzle for `dateKey`. Idempotent when `dateKey` is
 * already recorded; extends `currentStreak` when `lastSolvedDate` is yesterday,
 * otherwise starts a fresh streak of 1.
 */
export function recordDailyPuzzleSolve(
  prev: PuzzleStreakState,
  dateKey: string,
  mode?: DailyMode,
): PuzzleStreakState {
  if (prev.solvedDates.includes(dateKey)) {
    if (!mode || dateKey !== prev.lastSolvedDate || prev.solvedModes?.includes(mode)) return prev;
    return { ...prev, solvedModes: [...(prev.solvedModes ?? []), mode] };
  }
  const isConsecutive =
    prev.lastSolvedDate !== null && prev.lastSolvedDate === previousDateKey(dateKey);
  const currentStreak = isConsecutive ? prev.currentStreak + 1 : 1;
  const bestStreak = Math.max(prev.bestStreak, currentStreak);
  const solvedDates = [...prev.solvedDates, dateKey].slice(-MAX_SOLVED_HISTORY);
  return {
    currentStreak,
    bestStreak,
    totalSolved: prev.totalSolved + 1,
    lastSolvedDate: dateKey,
    solvedDates,
    solvedModes: mode ? [mode] : [],
    drillCounts: prev.drillCounts,
  };
}

/** Increment the solved count for a Skill Drill category. */
export function recordDrillSolve(
  prev: PuzzleStreakState,
  category: DrillCategoryId,
): PuzzleStreakState {
  const current = prev.drillCounts[category] ?? 0;
  return {
    ...prev,
    drillCounts: {
      ...prev.drillCounts,
      [category]: current + 1,
    },
  };
}

/** Return the solved count for `category` (0 when none solved yet). */
export function drillSolvedCount(state: PuzzleStreakState, category: DrillCategoryId): number {
  return state.drillCounts[category] ?? 0;
}

function sanitizeDrillCounts(raw: unknown): Partial<Record<DrillCategoryId, number>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Partial<Record<DrillCategoryId, number>> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (VALID_DRILL_IDS.has(k) && typeof v === 'number' && Number.isFinite(v) && v > 0) {
      out[k as DrillCategoryId] = Math.floor(v);
    }
  }
  return out;
}

export function loadPuzzleStreak(): PuzzleStreakState {
  try {
    if (typeof localStorage === 'undefined') return EMPTY_PUZZLE_STREAK;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_PUZZLE_STREAK;
    const parsed = JSON.parse(raw) as Partial<PuzzleStreakState>;
    const solvedDates = Array.isArray(parsed.solvedDates)
      ? parsed.solvedDates
          .filter((d): d is string => typeof d === 'string')
          .slice(-MAX_SOLVED_HISTORY)
      : [];
    return {
      currentStreak:
        typeof parsed.currentStreak === 'number' && parsed.currentStreak >= 0
          ? Math.floor(parsed.currentStreak)
          : 0,
      bestStreak:
        typeof parsed.bestStreak === 'number' && parsed.bestStreak >= 0
          ? Math.floor(parsed.bestStreak)
          : 0,
      totalSolved:
        typeof parsed.totalSolved === 'number' && parsed.totalSolved >= 0
          ? Math.floor(parsed.totalSolved)
          : solvedDates.length,
      lastSolvedDate: typeof parsed.lastSolvedDate === 'string' ? parsed.lastSolvedDate : null,
      solvedDates,
      solvedModes: DAILY_MODES.filter(
        (mode) => Array.isArray(parsed.solvedModes) && parsed.solvedModes.includes(mode),
      ),
      drillCounts: sanitizeDrillCounts(parsed.drillCounts),
    };
  } catch {
    return EMPTY_PUZZLE_STREAK;
  }
}

export function persistPuzzleStreak(state: PuzzleStreakState): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Private browsing or quota full — keep in-memory state.
  }
}

interface PuzzleStreakStore {
  streak: PuzzleStreakState;
  markDailySolved: (dateKey?: string, mode?: DailyMode) => void;
  markDrillSolved: (category: DrillCategoryId) => void;
  reset: () => void;
}

export const usePuzzleStreak = create<PuzzleStreakStore>((set) => ({
  streak: loadPuzzleStreak(),
  markDailySolved: (dateKey, mode) =>
    set((prev) => {
      const next = recordDailyPuzzleSolve(prev.streak, dateKey ?? todayDateKey(), mode);
      if (next === prev.streak) return prev;
      persistPuzzleStreak(next);
      return { streak: next };
    }),
  markDrillSolved: (category) =>
    set((prev) => {
      const next = recordDrillSolve(prev.streak, category);
      persistPuzzleStreak(next);
      return { streak: next };
    }),
  reset: () =>
    set(() => {
      persistPuzzleStreak(EMPTY_PUZZLE_STREAK);
      return { streak: EMPTY_PUZZLE_STREAK };
    }),
}));
