import { DRILL_CATEGORIES, type DrillCategoryId } from '@mahjong/game-logic';
import { create } from 'zustand';
import { safeStorage } from '../safeStorage';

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
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidDateKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE_KEY_RE.exec(value);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Local calendar date key (`YYYY-MM-DD`) so daily puzzles roll over at local midnight. */
export function todayDateKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Return the `YYYY-MM-DD` date key immediately preceding `dateKey`. */
export function previousDateKey(dateKey: string): string {
  if (!isValidDateKey(dateKey)) return '';
  const match = DATE_KEY_RE.exec(dateKey);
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
 * preserves a newer `lastSolvedDate` on westward timezone travel, and otherwise
 * starts a fresh streak of 1.
 */
export function recordDailyPuzzleSolve(
  prev: PuzzleStreakState,
  dateKey: string,
  mode?: DailyMode,
): PuzzleStreakState {
  if (!isValidDateKey(dateKey)) return prev;
  if (prev.solvedDates.includes(dateKey)) {
    if (!mode || dateKey !== prev.lastSolvedDate || prev.solvedModes?.includes(mode)) return prev;
    return { ...prev, solvedModes: [...(prev.solvedModes ?? []), mode] };
  }
  if (prev.lastSolvedDate !== null && dateKey < prev.lastSolvedDate) {
    if (prev.solvedDates.length >= MAX_SOLVED_HISTORY && dateKey < prev.solvedDates[0]!) {
      return prev;
    }
    const solvedDates = [...prev.solvedDates, dateKey].sort().slice(-MAX_SOLVED_HISTORY);
    return {
      ...prev,
      totalSolved: prev.totalSolved + 1,
      solvedDates,
    };
  }
  const isConsecutive =
    prev.lastSolvedDate !== null && prev.lastSolvedDate === previousDateKey(dateKey);
  const currentStreak = isConsecutive ? prev.currentStreak + 1 : 1;
  const bestStreak = Math.max(prev.bestStreak, currentStreak);
  const solvedDates = [...prev.solvedDates, dateKey].sort().slice(-MAX_SOLVED_HISTORY);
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
    const raw = safeStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_PUZZLE_STREAK;
    const parsedRaw: unknown = JSON.parse(raw);
    if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
      return EMPTY_PUZZLE_STREAK;
    }
    const parsed = parsedRaw as Partial<PuzzleStreakState>;
    const solvedDates = Array.isArray(parsed.solvedDates)
      ? Array.from(new Set(parsed.solvedDates.filter(isValidDateKey)))
          .sort()
          .slice(-MAX_SOLVED_HISTORY)
      : [];
    const currentStreak =
      typeof parsed.currentStreak === 'number' &&
      Number.isFinite(parsed.currentStreak) &&
      parsed.currentStreak >= 0
        ? Math.floor(parsed.currentStreak)
        : 0;
    const rawBestStreak =
      typeof parsed.bestStreak === 'number' &&
      Number.isFinite(parsed.bestStreak) &&
      parsed.bestStreak >= 0
        ? Math.floor(parsed.bestStreak)
        : 0;
    const bestStreak = Math.max(rawBestStreak, currentStreak);
    const rawTotalSolved =
      typeof parsed.totalSolved === 'number' &&
      Number.isFinite(parsed.totalSolved) &&
      parsed.totalSolved >= 0
        ? Math.floor(parsed.totalSolved)
        : solvedDates.length;
    const totalSolved = Math.max(rawTotalSolved, solvedDates.length);
    const validLast = isValidDateKey(parsed.lastSolvedDate) ? parsed.lastSolvedDate : null;
    const latestSolved = solvedDates.length > 0 ? solvedDates[solvedDates.length - 1]! : null;
    const lastSolvedDate =
      validLast !== null && (latestSolved === null || validLast >= latestSolved)
        ? validLast
        : latestSolved;
    const preserveModes = lastSolvedDate !== null && lastSolvedDate === validLast;
    const solvedModes = preserveModes
      ? DAILY_MODES.filter(
          (mode) => Array.isArray(parsed.solvedModes) && parsed.solvedModes.includes(mode),
        )
      : [];
    return {
      currentStreak,
      bestStreak,
      totalSolved,
      lastSolvedDate,
      solvedDates,
      solvedModes,
      drillCounts: sanitizeDrillCounts(parsed.drillCounts),
    };
  } catch {
    return EMPTY_PUZZLE_STREAK;
  }
}

export function persistPuzzleStreak(state: PuzzleStreakState): void {
  safeStorage.setItem(STORAGE_KEY, JSON.stringify(state));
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
