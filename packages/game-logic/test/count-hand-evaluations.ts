import { vi } from 'vitest';
import * as shantenModule from '../src/shanten.js';

/**
 * Counts the hands `run` puts through the shanten search, the expensive step in
 * replay analysis, puzzles and coaching. Unlike elapsed time, the count is the
 * same on an idle laptop and a busy CI runner, so a test can put a limit on it.
 */
export function countHandEvaluations<T>(run: () => T): { result: T; evaluations: number } {
  const spies = [vi.spyOn(shantenModule, 'shanten'), vi.spyOn(shantenModule, 'isWinning')];
  try {
    const result = run();
    return { result, evaluations: spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0) };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}
