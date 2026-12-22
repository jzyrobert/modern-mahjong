import {
  RULE_PRESETS,
  type RuleConfig,
  type RulePresetId,
  getRulePreset,
} from '@mahjong/game-logic';

export const PRESET_SHORT_LABELS: Record<RulePresetId, string> = {
  casual: 'Casual',
  'classic-3faan': 'Classic 3-Faan',
  'competitive-east': 'Competitive East',
  'full-4wind-hk': 'Full 4-Wind HK',
};

/**
 * Return the `RuleConfig` patch for applying a named HK preset atomically.
 * Normalizes uncapped presets (`faanMax: undefined`) to `faanMax: 100`
 * (the wire-safe uncapped ceiling in `RulePanel`) so switching from a
 * capped preset back to Casual clears any prior cap cleanly.
 */
export function presetRulePatch(id: RulePresetId): Partial<RuleConfig> {
  const preset = getRulePreset(id);
  return {
    ...preset.rules,
    faanMax: preset.rules.faanMax ?? 100,
  };
}

/**
 * Return the `RulePresetId` that matches the active `rules`, or `null` if
 * the host customized individual knobs off any named preset.
 */
export function matchingPresetId(rules: RuleConfig): RulePresetId | null {
  const curLength = rules.matchLength ?? 'endless';
  const curPayout = rules.payoutMode ?? 'linear';
  const curExtended = rules.extendedYaku === true;
  const curFaanMax = rules.faanMax === undefined || rules.faanMax >= 100 ? 100 : rules.faanMax;

  for (const preset of RULE_PRESETS) {
    const p = preset.rules;
    const pLength = p.matchLength ?? 'endless';
    const pPayout = p.payoutMode ?? 'linear';
    const pExtended = p.extendedYaku === true;
    const pFaanMax = p.faanMax === undefined || p.faanMax >= 100 ? 100 : p.faanMax;
    if (
      rules.faanMin === p.faanMin &&
      curLength === pLength &&
      curPayout === pPayout &&
      curExtended === pExtended &&
      curFaanMax === pFaanMax
    ) {
      return preset.id;
    }
  }
  return null;
}

export { RULE_PRESETS, type RulePresetId };
