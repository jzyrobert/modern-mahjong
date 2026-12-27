import { type ScoringRuleCategory, findScoringRule } from '@mahjong/game-logic';
import type { Locale } from '../i18n';
import { RULES_SHEET, patternDescription, patternLabel } from '../i18n/patterns';

export interface ScoreRuleTooltip {
  label: string;
  summary: string;
  category: ScoringRuleCategory;
  categoryLabel: string;
  faan: number;
}

const ENGLISH_CATEGORY_LABELS: Record<ScoringRuleCategory, string> = {
  'win-condition': 'Win condition',
  composition: 'Suits & terminals',
  honors: 'Dragons & winds',
  shape: 'Shape & structure',
  blessing: 'Blessing limit',
};

/**
 * Resolve a concise catalog explanation for any runtime `FaanBreakdown.name`
 * emitted by `scoreHand` (including dynamic `'三元牌 Z/F/B'`, `'圈風 E/S/W/N'`,
 * and `'門風 E/S/W/N'`). Returns `null` only for unknown entry names.
 */
export function resolveScoreRuleTooltip(
  entryName: string,
  locale: Locale = 'en',
): ScoreRuleTooltip | null {
  const rule = findScoringRule(entryName);
  if (!rule) return null;
  return {
    label: patternLabel(rule, locale),
    summary: patternDescription(rule, locale),
    category: rule.category,
    categoryLabel:
      locale === 'en'
        ? ENGLISH_CATEGORY_LABELS[rule.category]
        : RULES_SHEET[locale].categories[rule.category].title,
    faan: rule.faan,
  };
}
