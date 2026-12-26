import { generateTacticalPuzzle } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { buildPuzzleClaimComparison, localizeClaimComparison } from '../replay/claimCompareHelpers';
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

  it('preserves 3-faan minimum details when passing raw buildPuzzleClaimComparison to claimCompareHelpers.localizeClaimComparison', () => {
    // Find a deterministic faanMin: 3 disciplined-pass puzzle whose raw report cites 3-faan.
    let matchedReport = null as ReturnType<typeof buildPuzzleClaimComparison>;
    for (let i = 0; i < 60; i++) {
      const puzzle = generateTacticalPuzzle(`faan3-claim-seed-${i}`, { kind: 'claim-or-pass' });
      if (puzzle.rules.faanMin !== 3 || puzzle.optimalClaim.kind !== 'pass') continue;
      const alt = puzzle.legalClaims.find((k) => k !== 'pass');
      if (!alt) continue;
      const report = buildPuzzleClaimComparison(puzzle, alt);
      if (report?.reasons.some((r) => r.includes('3-faan'))) {
        matchedReport = report;
        break;
      }
    }
    expect(matchedReport).not.toBeNull();
    for (const locale of ['zh-HK', 'zh-Hans'] as const) {
      const localized = localizeClaimComparison(matchedReport!, locale);
      expect(localized.optimal).toBe(matchedReport!.optimal);
      expect(localized.reasons.join(' ')).toContain('3 番');
    }
  });
});
