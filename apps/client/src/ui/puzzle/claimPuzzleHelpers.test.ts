import { generateTacticalPuzzle } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { buildPuzzleClaimComparison } from '../replay/claimCompareHelpers';
import { formatClaimChoice, gradeClaimChoice, localizeClaimComparison } from './claimPuzzleHelpers';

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

it('retains the claim snapshots and presents localized comparison notes', () => {
  const puzzle = generateTacticalPuzzle('2026-12-23:claim', { kind: 'claim-or-pass' });
  const other = puzzle.legalClaims.find((k) => k !== puzzle.optimalClaim.kind);
  if (!other) throw new Error('Expected an alternate claim');
  const report = buildPuzzleClaimComparison(puzzle, other);
  if (!report) throw new Error('Expected a claim comparison');
  expect(localizeClaimComparison(report, 'en')).toBe(report);
  for (const locale of ['zh-HK', 'zh-Hans'] as const) {
    const localized = localizeClaimComparison(report, locale);
    expect(localized.optimal).toBe(report.optimal);
    expect(localized.reasons.join('')).toMatch(/向聽|向听/);
  }
});
