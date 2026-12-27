import {
  FAAN_UNCAPPED,
  RULE_PRESETS,
  type RuleConfig,
  type RulePresetId,
  faanCapOf,
  getRulePreset,
} from '@mahjong/game-logic';
import type { MessageCatalog } from '../../i18n';

const LABEL_KEYS = {
  casual: 'presetCasual',
  'classic-3faan': 'presetClassic3Faan',
  'competitive-east': 'presetCompetitiveEast',
  'full-4wind-hk': 'presetFull4Wind',
} as const satisfies Record<RulePresetId, keyof MessageCatalog>;

export function presetLabel(id: RulePresetId, t: MessageCatalog): string {
  return t[LABEL_KEYS[id]];
}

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
