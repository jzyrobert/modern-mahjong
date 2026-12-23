import {
  DRILL_CATEGORIES,
  generateCategoryDrill,
  generatePatternQuiz,
  generateTacticalPuzzle,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { tacticalLabel } from './puzzleMeta';

describe('puzzle table metadata', () => {
  it('omits missing and unknown engine tags', () => {
    expect(tacticalLabel(undefined, 'en')).toBeUndefined();
    expect(tacticalLabel('unknown', 'zh-HK')).toBeUndefined();
  });
  it('covers all challenge kinds, all drill categories and all languages', () => {
    const tags = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const seed = String(i);
      const puzzles = [
        ...DRILL_CATEGORIES.map((c) => generateCategoryDrill(c.id, seed)),
        generatePatternQuiz(seed),
        generateTacticalPuzzle(seed, { kind: 'best-discard' }),
        generateTacticalPuzzle(seed, { kind: 'claim-or-pass' }),
        generateTacticalPuzzle(seed, { kind: 'find-waits' }),
      ];
      for (const puzzle of puzzles) {
        if (puzzle.tacticalTag) tags.add(puzzle.tacticalTag);
      }
    }
    expect(tags.size).toBeGreaterThan(10);
    for (const tag of tags) {
      expect(tacticalLabel(tag, 'en'), tag).toMatch(/[a-z]/i);
      for (const locale of ['zh-HK', 'zh-Hans'] as const)
        expect(tacticalLabel(tag, locale), tag).toMatch(/\p{Script=Han}/u);
    }
  });
});
