import { SCORING_RULES } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { patternDescription, patternLabel } from '../i18n/patterns';
import { resolveScoreRuleTooltip } from './scoreRuleTooltip';

describe('scoreRuleTooltip', () => {
  it('resolves every pattern in SCORING_RULES across en, zh-HK, and zh-Hans', () => {
    for (const rule of SCORING_RULES) {
      for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
        const tip = resolveScoreRuleTooltip(rule.name, locale);
        expect(tip, `${rule.name} (${locale})`).not.toBeNull();
        expect(tip?.label).toBe(patternLabel(rule, locale));
        expect(tip?.summary).toBe(patternDescription(rule, locale));
        expect(tip?.category).toBe(rule.category);
        expect(tip?.categoryLabel.trim().length).toBeGreaterThan(0);
        expect(tip?.faan).toBe(rule.faan);
      }
    }
  });

  it('resolves dynamic honor-suffixed entries emitted by scoreHand at runtime', () => {
    for (const dynamicName of [
      '三元牌 Z',
      '三元牌 F',
      '三元牌 B',
      '圈風 E',
      '圈風 S',
      '門風 W',
      '門風 N',
    ]) {
      const tip = resolveScoreRuleTooltip(dynamicName, 'en');
      expect(tip, dynamicName).not.toBeNull();
      expect(tip?.summary.length).toBeGreaterThan(10);
    }
  });

  it('returns null for blank or unrecognized pattern names', () => {
    expect(resolveScoreRuleTooltip('')).toBeNull();
    expect(resolveScoreRuleTooltip('   ')).toBeNull();
    expect(resolveScoreRuleTooltip('Unknown Pattern')).toBeNull();
  });
});
