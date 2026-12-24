import {
  FAAN_UNCAPPED,
  RULE_PRESETS,
  type RuleConfig,
  type RulePresetId,
  faanCapOf,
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
 * Normalizes uncapped presets (`faanMax: undefined`) to `FAAN_UNCAPPED` so
 * switching from a capped preset back to Casual clears any prior cap cleanly.
 */
export function presetRulePatch(id: RulePresetId): Partial<RuleConfig> {
  const preset = getRulePreset(id);
  return {
    ...preset.rules,
    faanMax: preset.rules.faanMax ?? FAAN_UNCAPPED,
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
  const curFaanCap = faanCapOf(rules);

  for (const preset of RULE_PRESETS) {
    const p = preset.rules;
    const pLength = p.matchLength ?? 'endless';
    const pPayout = p.payoutMode ?? 'linear';
    const pExtended = p.extendedYaku === true;
    if (
      rules.faanMin === p.faanMin &&
      curLength === pLength &&
      curPayout === pPayout &&
      curExtended === pExtended &&
      curFaanCap === faanCapOf(p)
    ) {
      return preset.id;
    }
  }
  return null;
}

export { RULE_PRESETS, type RulePresetId };
