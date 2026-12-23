import { EXTENDED_YAKU_RULE_NAMES } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { SCORING_CATEGORY_ORDER, filterScoringRulesByCategory } from './scoringRulesFilter';

describe('scoringRulesFilter', () => {
  it('returns all 5 categories sorted by ascending faan when query is empty', () => {
    const groups = filterScoringRulesByCategory('', true);
    expect(groups.map((g) => g.category)).toEqual([...SCORING_CATEGORY_ORDER]);
    for (const group of groups) {
      for (let i = 1; i < group.rules.length; i++) {
        expect(group.rules[i]!.faan).toBeGreaterThanOrEqual(group.rules[i - 1]!.faan);
      }
    }
  });

  it('matches rules across English, Traditional/Simplified Chinese, and pinyin/Cantonese queries', () => {
    const english = filterScoringRulesByCategory('full flush', true);
    expect(english.flatMap((g) => g.rules.map((r) => r.name))).toContain('清一色');

    const pinyin = filterScoringRulesByCategory('qingyise', true);
    expect(pinyin.flatMap((g) => g.rules.map((r) => r.name))).toContain('清一色');

    const simplified = filterScoringRulesByCategory('一条龙', true);
    expect(simplified.flatMap((g) => g.rules.map((r) => r.name))).toContain('一條龍');

    const empty = filterScoringRulesByCategory('nonexistent-yaku-xyz', true);
    expect(empty).toHaveLength(0);
  });

  it('excludes extended HK yaku when includeExtended is false', () => {
    const withoutExtended = filterScoringRulesByCategory('', false);
    const names = new Set(withoutExtended.flatMap((g) => g.rules.map((r) => r.name)));
    for (const extName of EXTENDED_YAKU_RULE_NAMES) {
      expect(names.has(extName)).toBe(false);
    }

    const withExtended = filterScoringRulesByCategory('', true);
    const allNames = new Set(withExtended.flatMap((g) => g.rules.map((r) => r.name)));
    for (const extName of EXTENDED_YAKU_RULE_NAMES) {
      expect(allNames.has(extName)).toBe(true);
    }
  });
});
