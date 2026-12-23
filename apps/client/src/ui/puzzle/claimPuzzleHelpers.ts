import type {
  Claim,
  ClaimComparisonReport,
  ClaimOptionScore,
  ClaimOrPassPuzzle,
} from '@mahjong/game-logic';

import type { Locale } from '../../i18n';
import { formatComparisonReason } from '../replay/discardCompareHelpers';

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

/** The engine returns English prose. Use the snapshots for localized tactical notes. */
export function localizeClaimComparison(
  report: ClaimComparisonReport,
  locale: Locale,
): ClaimComparisonReport {
  if (locale === 'en') return report;
  const { optimal, chosen } = report;
  const reasons: string[] = [];
  if (optimal.shanten >= 0 && optimal.shanten < chosen.shanten)
    reasons.push(formatComparisonReason('better-shanten', locale));
  if (optimal.ukeire > chosen.ukeire && optimal.shanten <= chosen.shanten)
    reasons.push(formatComparisonReason('more-live-waits', locale));
  if (chosen.tenpaiGrade?.grade === 'dead' && optimal.tenpaiGrade?.grade !== 'dead') {
    reasons.push(
      formatComparisonReason(
        chosen.tenpaiGrade.reasons.includes('below-faan-min')
          ? 'meets-faan-min'
          : 'avoids-dead-wait',
        locale,
      ),
    );
  }
  return { ...report, reasons };
}
