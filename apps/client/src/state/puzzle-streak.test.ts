import { describe, expect, it } from 'vitest';
import {
  EMPTY_PUZZLE_STREAK,
  previousDateKey,
  recordDailyPuzzleSolve,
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
});
