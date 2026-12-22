import type { WaitShapeKind } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { formatWaitShapeBadge } from './waitShapeLabels';

const ALL_KINDS: readonly WaitShapeKind[] = [
  'ryanmen',
  'kanchan',
  'penchan',
  'shanpon',
  'tanki',
  'multi',
  'seven-pairs',
  'thirteen-orphans',
];

describe('waitShapeLabels', () => {
  it('returns non-empty localized labels for every wait shape across all 3 locales', () => {
    for (const kind of ALL_KINDS) {
      expect(formatWaitShapeBadge(kind, 'en').length).toBeGreaterThan(0);
      expect(formatWaitShapeBadge(kind, 'zh-HK').length).toBeGreaterThan(0);
      expect(formatWaitShapeBadge(kind, 'zh-Hans').length).toBeGreaterThan(0);
    }
    expect(formatWaitShapeBadge('ryanmen', 'en')).toBe('兩面 Two-sided');
    expect(formatWaitShapeBadge('kanchan', 'zh-HK')).toBe('嵌張');
    expect(formatWaitShapeBadge('seven-pairs', 'zh-Hans')).toBe('七对子');
  });
});
