import { DEFAULT_RULES, type RuleConfig } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { MESSAGES } from '../../i18n';
import { RULE_PRESETS, matchingPresetId, presetLabel, presetRulePatch } from './rulePresets';

describe('rulePresets helpers', () => {
  it('matches default rules to casual and detects every preset after applying its patch', () => {
    expect(matchingPresetId(DEFAULT_RULES)).toBe('casual');

    for (const preset of RULE_PRESETS) {
      const merged: RuleConfig = { ...DEFAULT_RULES, ...presetRulePatch(preset.id) };
      expect(matchingPresetId(merged)).toBe(preset.id);
    }
    expect(RULE_PRESETS.map((p) => presetLabel(p.id, MESSAGES.en))).toEqual([
      'Casual',
      'Classic 3-Faan',
      'Competitive East',
      'Full 4-Wind HK',
    ]);
  });

  it('clears a previous faanMax cap when switching back to casual', () => {
    const capped: RuleConfig = { ...DEFAULT_RULES, ...presetRulePatch('classic-3faan') };
    expect(capped.faanMax).toBe(10);
    const backToCasual: RuleConfig = { ...capped, ...presetRulePatch('casual') };
    expect(backToCasual.faanMax).toBe(100);
    expect(matchingPresetId(backToCasual)).toBe('casual');
  });

  it('returns null when rules diverge from every named preset', () => {
    const custom: RuleConfig = { ...DEFAULT_RULES, faanMin: 5 };
    expect(matchingPresetId(custom)).toBeNull();
  });
});
