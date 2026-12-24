import { DRILL_CATEGORIES, faceKey, generateCategoryDrill } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { getMessages } from '../../i18n';
import {
  drillSeedKey,
  formatDrillCategory,
  gradeDiscardDrill,
  gradeWaitReadingDrill,
  gradeYakuhaiDrill,
} from './drillHelpers';

describe('drillHelpers', () => {
  it('provides localized titles and descriptions for all 5 drill categories across all locales', () => {
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      for (const cat of DRILL_CATEGORIES) {
        const localized = formatDrillCategory(cat.id, locale);
        expect(localized.title.trim().length).toBeGreaterThan(0);
        expect(localized.description.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('teaches genbutsu as the safer discard, not as a safe one', () => {
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      for (const text of [
        formatDrillCategory('defense-folding', locale).description,
        getMessages(locale).skillDrillsOpponentDiscards,
      ]) {
        expect(text).not.toMatch(/100%|百分百|\bsafe\b|(?<![較较最])安全/i);
      }
    }
  });

  it('builds deterministic drill seed keys', () => {
    expect(drillSeedKey('2026-12-23', 1)).toBe('2026-12-23-1');
    expect(drillSeedKey('2026-12-23', 0)).toBe('2026-12-23-1');
    expect(drillSeedKey('2026-12-23', 4.9)).toBe('2026-12-23-4');
  });

  it('grades wait-reading, discard, and yakuhai-timing drills accurately', () => {
    const waitDrill = generateCategoryDrill('wait-reading', '2026-12-23-1');
    expect(gradeWaitReadingDrill(waitDrill, waitDrill.waits.map(faceKey)).isExact).toBe(true);
    expect(gradeWaitReadingDrill(waitDrill, []).isExact).toBe(false);

    for (const cat of ['flush-building', 'seven-pairs', 'defense-folding'] as const) {
      const discardDrill = generateCategoryDrill(cat, '2026-12-23-1');
      const bestKey = faceKey(discardDrill.optimalTiles[0]!);
      expect(gradeDiscardDrill(discardDrill, bestKey).isOptimal).toBe(true);
      const wrongTile = discardDrill.hand.find(
        (t) => !discardDrill.optimalTiles.some((opt) => faceKey(opt) === faceKey(t)),
      );
      if (wrongTile) {
        expect(gradeDiscardDrill(discardDrill, faceKey(wrongTile)).isOptimal).toBe(false);
      }
    }

    const yakuhaiDrill = generateCategoryDrill('yakuhai-timing', '2026-12-23-1');
    expect(gradeYakuhaiDrill(yakuhaiDrill, yakuhaiDrill.optimalClaim.kind).isOptimal).toBe(true);
    const wrongKind = yakuhaiDrill.legalClaims.find((k) => k !== yakuhaiDrill.optimalClaim.kind);
    if (wrongKind) {
      expect(gradeYakuhaiDrill(yakuhaiDrill, wrongKind).isOptimal).toBe(false);
    }
  });
});
