import { describe, expect, it } from 'vitest';
import { emptyPersonalStats } from '../../state/personal-stats';
import {
  buildYakuMasterySummary,
  classifyYakuTier,
  computeOutcomeDistribution,
  filterYakuMasteryEntries,
  getPersonalStatsCopy,
} from './personalStatsHelpers';

describe('ui/stats/personalStatsHelpers', () => {
  it('classifies yaku tiers and computes overall + per-tier mastery progress', () => {
    expect(classifyYakuTier(1)).toBe('common');
    expect(classifyYakuTier(3)).toBe('common');
    expect(classifyYakuTier(4)).toBe('rare');
    expect(classifyYakuTier(8)).toBe('rare');
    expect(classifyYakuTier(10)).toBe('limit');
    expect(classifyYakuTier(13)).toBe('limit');

    const summary = buildYakuMasterySummary({
      自摸: 4,
      清一色: 2,
      十三幺: 1,
    });
    expect(summary.totalCount).toBeGreaterThanOrEqual(20);
    expect(summary.unlockedCount).toBe(3);
    expect(summary.pct).toBe(Math.round((3 / summary.totalCount) * 100));
    expect(summary.tiers.common.unlocked).toBe(1);
    expect(summary.tiers.rare.unlocked).toBe(1);
    expect(summary.tiers.limit.unlocked).toBe(1);
    expect(summary.tiers.common.total + summary.tiers.rare.total + summary.tiers.limit.total).toBe(
      summary.totalCount,
    );
  });

  it('filters yaku mastery entries by unlock status and tier cleanly', () => {
    const summary = buildYakuMasterySummary({
      自摸: 3,
      清一色: 1,
    });
    const unlocked = filterYakuMasteryEntries(summary.entries, 'unlocked', 'all');
    expect(unlocked.map((e) => e.rule.name).sort()).toEqual(['清一色', '自摸']);

    const locked = filterYakuMasteryEntries(summary.entries, 'locked', 'all');
    expect(locked.length).toBe(summary.totalCount - 2);

    const unlockedRare = filterYakuMasteryEntries(summary.entries, 'unlocked', 'rare');
    expect(unlockedRare.map((e) => e.rule.name)).toEqual(['清一色']);

    const unlockedLimit = filterYakuMasteryEntries(summary.entries, 'unlocked', 'limit');
    expect(unlockedLimit).toHaveLength(0);
  });

  it('computes match outcome distribution and self-draw share safely', () => {
    expect(computeOutcomeDistribution(emptyPersonalStats())).toEqual({
      handsPlayed: 0,
      winPct: 0,
      drawPct: 0,
      lossPct: 0,
      selfDrawSharePct: 0,
    });

    const dist = computeOutcomeDistribution({
      ...emptyPersonalStats(),
      handsPlayed: 10,
      wins: 4,
      selfDrawWins: 3,
      draws: 2,
      losses: 4,
    });
    expect(dist).toEqual({
      handsPlayed: 10,
      winPct: 40,
      drawPct: 20,
      lossPct: 40,
      selfDrawSharePct: 75,
    });
  });

  it('provides non-empty localized copy across en, zh-HK, and zh-Hans', () => {
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      const copy = getPersonalStatsCopy(locale);
      expect(copy.outcomeBarTitle.length).toBeGreaterThan(0);
      expect(copy.confirmResetCta.length).toBeGreaterThan(0);
      expect(copy.tiers.common.length).toBeGreaterThan(0);
      expect(copy.tiers.rare.length).toBeGreaterThan(0);
      expect(copy.tiers.limit.length).toBeGreaterThan(0);
    }
    expect(getPersonalStatsCopy('zh-HK').confirmResetCta).toBe('確認重設');
    expect(getPersonalStatsCopy('zh-Hans').confirmResetCta).toBe('确认重置');
  });
});
