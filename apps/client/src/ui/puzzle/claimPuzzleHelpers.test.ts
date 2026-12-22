import { generateTacticalPuzzle } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { formatClaimChoice, gradeClaimChoice } from './claimPuzzleHelpers';

describe('claimPuzzleHelpers', () => {
  it('formats all claim kinds and grades optimal vs suboptimal picks', () => {
    expect(formatClaimChoice('hu')).toBe('Win (糊)');
    expect(formatClaimChoice('pass')).toBe('Pass (過)');

    const puzzle = generateTacticalPuzzle('2026-12-22:claim', { kind: 'claim-or-pass' });
    const optimal = gradeClaimChoice(puzzle, puzzle.optimalClaim.kind);
    expect(optimal.isOptimal).toBe(true);
    expect(optimal.optimalKind).toBe(puzzle.optimalClaim.kind);

    const alt = puzzle.legalClaims.find((k) => k !== puzzle.optimalClaim.kind);
    if (alt) {
      const wrong = gradeClaimChoice(puzzle, alt);
      expect(wrong.isOptimal).toBe(false);
    }
  });
});
