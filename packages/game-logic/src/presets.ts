import { FAAN_UNCAPPED, type RuleConfig } from './state.js';

export type RulePresetId = 'casual' | 'classic-3faan' | 'competitive-east' | 'full-4wind-hk';

export interface RulePreset {
  id: RulePresetId;
  name: string;
  description: string;
  rules: Partial<RuleConfig>;
}

/**
 * Curated, validated Hong Kong Mahjong rule presets ready for lobby rule
 * selectors and quick-match presets. Every preset's `rules` patch passes
 * `setRules` validation cleanly.
 */
export const RULE_PRESETS: readonly RulePreset[] = [
  {
    id: 'casual',
    name: 'Casual (0 Faan)',
    description: 'No minimum faan, linear scoring, endless hands — great for learning.',
    rules: {
      faanMin: 0,
      faanMax: FAAN_UNCAPPED,
      payoutMode: 'linear',
      discarderPaysAll: true,
      matchLength: 'endless',
      extendedYaku: false,
    },
  },
  {
    id: 'classic-3faan',
    name: 'Classic HK (3 Faan)',
    description: 'Traditional 3-faan minimum with 10-faan cap and endless table play.',
    rules: {
      faanMin: 3,
      faanMax: 10,
      payoutMode: 'linear',
      discarderPaysAll: true,
      matchLength: 'endless',
      extendedYaku: false,
    },
  },
  {
    id: 'competitive-east',
    name: 'Competitive East Round',
    description:
      '4-dealer East match with 3-faan minimum, HK 2^faan payouts (10-faan cap), and extended yaku.',
    rules: {
      faanMin: 3,
      faanMax: 10,
      payoutMode: 'hk-exponential',
      discarderPaysAll: true,
      matchLength: 'east',
      extendedYaku: true,
    },
  },
  {
    id: 'full-4wind-hk',
    name: 'Full 4-Wind HK',
    description:
      'Complete East–South–West–North match with 3-faan minimum, HK 2^faan payouts (13-faan limit), and extended yaku.',
    rules: {
      faanMin: 3,
      faanMax: 13,
      payoutMode: 'hk-exponential',
      discarderPaysAll: true,
      matchLength: 'full',
      extendedYaku: true,
    },
  },
] as const;

export function getRulePreset(id: RulePresetId): RulePreset {
  const found = RULE_PRESETS.find((p) => p.id === id);
  if (!found) {
    throw new Error(`Unknown rule preset: ${id}`);
  }
  return found;
}
