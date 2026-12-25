import { type ScoringRuleCategory, findScoringRule } from '@mahjong/game-logic';
import type { Locale } from '../i18n';
import { patternDescription, patternLabel } from '../i18n/patterns';

export interface ScoreRuleTooltip {
  label: string;
  summary: string;
  category: ScoringRuleCategory;
  categoryLabel: string;
  faan: number;
}

const CATEGORY_LABELS: Record<Locale, Record<ScoringRuleCategory, string>> = {
  en: {
    'win-condition': 'Win condition',
    composition: 'Suits & terminals',
    honors: 'Dragons & winds',
    shape: 'Shape & structure',
    blessing: 'Blessing limit',
  },
  'zh-HK': {
    'win-condition': '食糊條件',
    composition: '花色與么九',
    honors: '三元與風牌',
    shape: '牌型結構',
    blessing: '天糊例牌',
  },
  'zh-Hans': {
    'win-condition': '和牌条件',
    composition: '花色与幺九',
    honors: '三元与风牌',
    shape: '牌型结构',
    blessing: '天和例牌',
  },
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
    categoryLabel: CATEGORY_LABELS[locale][rule.category],
    faan: rule.faan,
  };
}
