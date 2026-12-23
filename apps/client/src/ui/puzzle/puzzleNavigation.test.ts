import { DRILL_CATEGORIES } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { DAILY_MODES } from '../../state/puzzle-streak';
import { practiceFor, resolvePuzzleStart } from './puzzleNavigation';

describe('puzzle deep links', () => {
  it.each([...DAILY_MODES, ...Object.values(practiceFor), 'skill-drills'])('opens %s', (mode) => {
    expect(resolvePuzzleStart(mode, undefined).initialMode).toBe(mode);
  });
  it.each(DRILL_CATEGORIES)('opens a replay shortcut to $id', ({ id }) => {
    expect(resolvePuzzleStart(undefined, id)).toEqual({
      initialMode: 'skill-drills',
      initialCategory: id,
    });
    expect(resolvePuzzleStart('skill-drills', id)).toEqual(resolvePuzzleStart(undefined, id));
  });
  it('prefers the first explicit valid mode and ignores unknown query values', () => {
    expect(resolvePuzzleStart(['daily-score', 'daily-waits'], 'defense-folding').initialMode).toBe(
      'daily-score',
    );
    expect(resolvePuzzleStart('invalid', ['seven-pairs'])).toEqual({
      initialMode: 'skill-drills',
      initialCategory: 'seven-pairs',
    });
    expect(resolvePuzzleStart('constructor', 'invalid')).toEqual({
      initialMode: 'daily-discard',
      initialCategory: 'wait-reading',
    });
  });
});
