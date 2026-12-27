import { describe, expect, it, vi } from 'vitest';
import {
  DAILY_MODES,
  EMPTY_PUZZLE_STREAK,
  drillSolvedCount,
  loadPuzzleStreak,
  persistPuzzleStreak,
  previousDateKey,
  recordDailyPuzzleSolve,
  recordDrillSolve,
  todayDateKey,
} from './puzzle-streak';

describe('puzzle-streak', () => {
  it('formats local date keys and computes previous day across month/year boundaries', () => {
    expect(todayDateKey(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(previousDateKey('2026-03-01')).toBe('2026-02-28');
    expect(previousDateKey('2024-03-01')).toBe('2024-02-29');
    expect(previousDateKey('2026-01-01')).toBe('2025-12-31');
  });

  it('tracks consecutive daily streaks, idempotency, and resets on gaps', () => {
    const s1 = recordDailyPuzzleSolve(EMPTY_PUZZLE_STREAK, '2026-12-20');
    expect(s1.currentStreak).toBe(1);
    expect(s1.bestStreak).toBe(1);
    expect(s1.totalSolved).toBe(1);

    // Solving same day twice is a no-op.
    const s1Dup = recordDailyPuzzleSolve(s1, '2026-12-20');
    expect(s1Dup).toBe(s1);

    // Consecutive next day increments streak.
    const s2 = recordDailyPuzzleSolve(s1, '2026-12-21');
    expect(s2.currentStreak).toBe(2);
    expect(s2.bestStreak).toBe(2);
    expect(s2.totalSolved).toBe(2);

    // Skipping a day resets currentStreak to 1 while preserving bestStreak.
    const s3 = recordDailyPuzzleSolve(s2, '2026-12-23');
    expect(s3.currentStreak).toBe(1);
    expect(s3.bestStreak).toBe(2);
    expect(s3.totalSolved).toBe(3);
    expect(s3.solvedDates).toEqual(['2026-12-20', '2026-12-21', '2026-12-23']);
  });

  it('tracks per-category Skill Drill solved counts independently of daily streak', () => {
    expect(drillSolvedCount(EMPTY_PUZZLE_STREAK, 'wait-reading')).toBe(0);
    const s1 = recordDrillSolve(EMPTY_PUZZLE_STREAK, 'wait-reading');
    const s2 = recordDrillSolve(s1, 'wait-reading');
    const s3 = recordDrillSolve(s2, 'defense-folding');

    expect(drillSolvedCount(s3, 'wait-reading')).toBe(2);
    expect(drillSolvedCount(s3, 'defense-folding')).toBe(1);
    expect(drillSolvedCount(s3, 'seven-pairs')).toBe(0);
    expect(s3.currentStreak).toBe(0);

    // Daily solve preserves drillCounts cleanly.
    const s4 = recordDailyPuzzleSolve(s3, '2026-12-23');
    expect(drillSolvedCount(s4, 'wait-reading')).toBe(2);
    expect(s4.currentStreak).toBe(1);
  });
});

describe('daily challenge progress', () => {
  const date = '2026-12-23';
  it('credits four unique challenges but only one streak day, then starts fresh', () => {
    let state = EMPTY_PUZZLE_STREAK;
    for (const mode of DAILY_MODES) {
      state = recordDailyPuzzleSolve(state, date, mode);
      expect(recordDailyPuzzleSolve(state, date, mode)).toBe(state);
    }
    expect(state.solvedModes).toEqual(DAILY_MODES);
    expect(state.totalSolved).toBe(1);
    expect(state.currentStreak).toBe(1);
    const tomorrow = recordDailyPuzzleSolve(state, '2026-12-24', 'daily-claim');
    expect(tomorrow.solvedModes).toEqual(['daily-claim']);
    expect(tomorrow.currentStreak).toBe(2);
    expect(recordDailyPuzzleSolve(tomorrow, date, 'daily-score')).toBe(tomorrow);
  });

  it('upgrades date-only v1 data without guessing modes and sanitizes restored progress', () => {
    let saved = JSON.stringify({
      ...EMPTY_PUZZLE_STREAK,
      solvedDates: [date],
      lastSolvedDate: date,
      currentStreak: 1,
      totalSolved: 1,
    });
    vi.stubGlobal('localStorage', {
      getItem: () => saved,
      setItem: (_key: string, value: string) => {
        saved = value;
      },
    });
    try {
      const legacy = loadPuzzleStreak();
      expect(legacy.solvedModes).toEqual([]);
      const next = recordDailyPuzzleSolve(legacy, date, 'daily-waits');
      expect(next.totalSolved).toBe(1);
      persistPuzzleStreak(next);
      expect(loadPuzzleStreak()).toEqual(next);
      saved = JSON.stringify({
        ...next,
        solvedModes: ['daily-score', 'daily-score', null, 'random-claim'],
      });
      expect(loadPuzzleStreak().solvedModes).toEqual(['daily-score']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects invalid YYYY-MM-DD date keys cleanly without mutating state', () => {
    expect(previousDateKey('')).toBe('');
    expect(previousDateKey('not-a-date')).toBe('');
    expect(previousDateKey('2026-02-30')).toBe('');
    expect(previousDateKey('2026-13-01')).toBe('');

    const base = recordDailyPuzzleSolve(EMPTY_PUZZLE_STREAK, '2026-12-23', 'daily-discard');
    for (const bad of ['', 'invalid', '2026-2-5', '2026-02-30', '2026-13-01', '2026-00-10']) {
      expect(recordDailyPuzzleSolve(base, bad, 'daily-waits')).toBe(base);
    }
  });

  it('handles westward timezone travel without regressing lastSolvedDate, resetting streak, or locking a newer date at 0/4', () => {
    // Player builds a 3-day streak ending 2026-12-25 in Tokyo, with 1/4 daily solved on Dec 25.
    let state = recordDailyPuzzleSolve(EMPTY_PUZZLE_STREAK, '2026-12-22', 'daily-discard');
    state = recordDailyPuzzleSolve(state, '2026-12-23', 'daily-discard');
    state = recordDailyPuzzleSolve(state, '2026-12-25', 'daily-discard');
    state = { ...state, currentStreak: 3, bestStreak: 5 };

    // Player travels west to LA where local date is 2026-12-24 (unsolved) and solves a daily.
    const afterWest = recordDailyPuzzleSolve(state, '2026-12-24', 'daily-waits');
    expect(afterWest.lastSolvedDate).toBe('2026-12-25');
    expect(afterWest.currentStreak).toBe(3);
    expect(afterWest.bestStreak).toBe(5);
    expect(afterWest.totalSolved).toBe(4);
    expect(afterWest.solvedDates).toEqual(['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25']);
    expect(afterWest.solvedModes).toEqual(['daily-discard']);

    // Solving 2026-12-24 again is idempotent.
    expect(recordDailyPuzzleSolve(afterWest, '2026-12-24', 'daily-claim')).toBe(afterWest);

    // When LA reaches 2026-12-25, the player is NOT locked at 0/4 and can complete all 4/4 modes.
    let dec25 = recordDailyPuzzleSolve(afterWest, '2026-12-25', 'daily-waits');
    dec25 = recordDailyPuzzleSolve(dec25, '2026-12-25', 'daily-claim');
    dec25 = recordDailyPuzzleSolve(dec25, '2026-12-25', 'daily-score');
    expect(dec25.lastSolvedDate).toBe('2026-12-25');
    expect(dec25.solvedModes).toEqual(DAILY_MODES);
    expect(dec25.totalSolved).toBe(4);

    // Next day (2026-12-26) extends the consecutive streak normally.
    const dec26 = recordDailyPuzzleSolve(dec25, '2026-12-26', 'daily-discard');
    expect(dec26.lastSolvedDate).toBe('2026-12-26');
    expect(dec26.currentStreak).toBe(4);
    expect(dec26.bestStreak).toBe(5);
    expect(dec26.solvedModes).toEqual(['daily-discard']);
  });

  it('sanitizes malformed storage payloads: finite checks, date validation, deduplication, bestStreak >= currentStreak, and regressed lastSolvedDate repair', () => {
    let saved = 'null';
    vi.stubGlobal('localStorage', {
      getItem: () => saved,
      setItem: (_key: string, value: string) => {
        saved = value;
      },
    });
    try {
      expect(loadPuzzleStreak()).toEqual(EMPTY_PUZZLE_STREAK);

      saved = JSON.stringify([1, 2, 3]);
      expect(loadPuzzleStreak()).toEqual(EMPTY_PUZZLE_STREAK);

      saved = JSON.stringify({
        currentStreak: 6.8,
        bestStreak: 2,
        totalSolved: 1,
        lastSolvedDate: '2026-02-30',
        solvedDates: ['2026-12-25', '2026-12-24', '2026-12-25', 'invalid-date', '2026-02-30', 42],
        solvedModes: ['daily-discard'],
        drillCounts: { 'wait-reading': 3.7, bogus: 5, 'seven-pairs': -1 },
      });
      const loaded = loadPuzzleStreak();
      expect(loaded.currentStreak).toBe(6);
      expect(loaded.bestStreak).toBe(6);
      expect(loaded.solvedDates).toEqual(['2026-12-24', '2026-12-25']);
      expect(loaded.totalSolved).toBe(2);
      expect(loaded.lastSolvedDate).toBe('2026-12-25');
      expect(loaded.solvedModes).toEqual([]);
      expect(loaded.drillCounts).toEqual({ 'wait-reading': 3 });

      // Pre-fix westward-regressed save (`lastSolvedDate` older than latest `solvedDates`) repairs cleanly.
      saved = JSON.stringify({
        currentStreak: 1,
        bestStreak: 3,
        totalSolved: 2,
        lastSolvedDate: '2026-12-24',
        solvedDates: ['2026-12-25', '2026-12-24'],
        solvedModes: ['daily-waits'],
      });
      const repaired = loadPuzzleStreak();
      expect(repaired.lastSolvedDate).toBe('2026-12-25');
      expect(repaired.solvedDates).toEqual(['2026-12-24', '2026-12-25']);
      expect(repaired.solvedModes).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
