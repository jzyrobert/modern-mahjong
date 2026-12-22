import type { Claim, ClaimOptionScore, ClaimOrPassPuzzle } from '@mahjong/game-logic';

export interface ClaimPuzzleGrade {
  isOptimal: boolean;
  optimalKind: Claim['kind'];
  pickedOption: ClaimOptionScore | null;
}

const CLAIM_DISPLAY_LABELS: Record<Claim['kind'], string> = {
  hu: 'Win (糊)',
  gang: 'Gang (槓)',
  peng: 'Peng (碰)',
  chi: 'Chi (吃)',
  pass: 'Pass (過)',
};

export function formatClaimChoice(kind: Claim['kind']): string {
  return CLAIM_DISPLAY_LABELS[kind];
}

/**
 * Grade the player's claim choice in a `'claim-or-pass'` puzzle against the
 * engine-verified `puzzle.optimalClaim` and find the matching option score.
 */
export function gradeClaimChoice(
  puzzle: ClaimOrPassPuzzle,
  pickedKind: Claim['kind'],
): ClaimPuzzleGrade {
  const optimalKind = puzzle.optimalClaim.kind;
  const pickedOption = puzzle.analysis.options.find((opt) => opt.claim.kind === pickedKind) ?? null;
  return {
    isOptimal: pickedKind === optimalKind,
    optimalKind,
    pickedOption,
  };
}
