import { SCORING_RULES, type ScoringRule } from '@mahjong/game-logic';
import type { Locale } from '../../i18n';
import type { PersonalStats } from '../../state/personal-stats';

export type YakuMasteryStatusFilter = 'all' | 'unlocked' | 'locked';
export type YakuTier = 'common' | 'rare' | 'limit';
export type YakuTierFilter = 'all' | YakuTier;

export interface YakuMasteryEntry {
  rule: ScoringRule;
  count: number;
  unlocked: boolean;
  tier: YakuTier;
}

export interface YakuTierProgress {
  tier: YakuTier;
  unlocked: number;
  total: number;
  pct: number;
}

export interface YakuMasterySummary {
  entries: YakuMasteryEntry[];
  unlockedCount: number;
  totalCount: number;
  pct: number;
  tiers: Record<YakuTier, YakuTierProgress>;
}

export interface OutcomeDistribution {
  handsPlayed: number;
  winPct: number;
  drawPct: number;
  lossPct: number;
  selfDrawSharePct: number;
}

/** Group scoring patterns into Common (<=3 faan), Rare (4–9 faan), and Limit (10+ faan). */
export function classifyYakuTier(faan: number): YakuTier {
  if (faan >= 10) return 'limit';
  if (faan >= 4) return 'rare';
  return 'common';
}

/**
 * Deduplicate `SCORING_RULES` by canonical name and compute overall + per-tier
 * Yaku Mastery progress against `discoveredYaku`.
 */
export function buildYakuMasterySummary(
  discoveredYaku: Readonly<Record<string, number>>,
): YakuMasterySummary {
  const seen = new Set<string>();
  const entries: YakuMasteryEntry[] = [];
  const tierCounts: Record<YakuTier, { unlocked: number; total: number }> = {
    common: { unlocked: 0, total: 0 },
    rare: { unlocked: 0, total: 0 },
    limit: { unlocked: 0, total: 0 },
  };

  let unlockedCount = 0;
  for (const rule of SCORING_RULES) {
    if (seen.has(rule.name)) continue;
    seen.add(rule.name);
    const count = Math.max(0, Math.floor(discoveredYaku[rule.name] ?? 0));
    const unlocked = count > 0;
    const tier = classifyYakuTier(rule.faan);
    entries.push({ rule, count, unlocked, tier });
    tierCounts[tier].total += 1;
    if (unlocked) {
      unlockedCount += 1;
      tierCounts[tier].unlocked += 1;
    }
  }

  const totalCount = entries.length;
  const pct = totalCount > 0 ? Math.round((unlockedCount / totalCount) * 100) : 0;

  const makeTierProgress = (tier: YakuTier): YakuTierProgress => {
    const { unlocked, total } = tierCounts[tier];
    return {
      tier,
      unlocked,
      total,
      pct: total > 0 ? Math.round((unlocked / total) * 100) : 0,
    };
  };

  return {
    entries,
    unlockedCount,
    totalCount,
    pct,
    tiers: {
      common: makeTierProgress('common'),
      rare: makeTierProgress('rare'),
      limit: makeTierProgress('limit'),
    },
  };
}

/** Filter Yaku Mastery entries by unlock status and tier. */
export function filterYakuMasteryEntries(
  entries: readonly YakuMasteryEntry[],
  status: YakuMasteryStatusFilter,
  tier: YakuTierFilter,
): YakuMasteryEntry[] {
  return entries.filter((entry) => {
    if (status === 'unlocked' && !entry.unlocked) return false;
    if (status === 'locked' && entry.unlocked) return false;
    if (tier !== 'all' && entry.tier !== tier) return false;
    return true;
  });
}

/** Compute win / draw / loss percentages and self-draw share for outcome bars. */
export function computeOutcomeDistribution(stats: PersonalStats): OutcomeDistribution {
  const total = Math.max(0, stats.handsPlayed);
  if (total === 0) {
    return {
      handsPlayed: 0,
      winPct: 0,
      drawPct: 0,
      lossPct: 0,
      selfDrawSharePct: 0,
    };
  }
  const winPct = Math.round((stats.wins / total) * 100);
  const drawPct = Math.round((stats.draws / total) * 100);
  const lossPct = Math.max(0, 100 - winPct - drawPct);
  const selfDrawSharePct = stats.wins > 0 ? Math.round((stats.selfDrawWins / stats.wins) * 100) : 0;
  return {
    handsPlayed: total,
    winPct,
    drawPct,
    lossPct,
    selfDrawSharePct,
  };
}

export interface PersonalStatsCopy {
  outcomeBarTitle: string;
  winsLabel: string;
  drawsLabel: string;
  lossesLabel: string;
  selfDrawSharePrefix: string;
  filterAll: string;
  filterUnlocked: string;
  filterLocked: string;
  tierAll: string;
  tiers: Record<YakuTier, string>;
  tapRuleHint: string;
  emptyFilter: string;
  lockedBadge: string;
  confirmResetCta: string;
  faanUnit: string;
}

const STATS_COPY: Record<Locale, PersonalStatsCopy> = {
  en: {
    outcomeBarTitle: 'Outcome breakdown',
    winsLabel: 'Wins',
    drawsLabel: 'Draws',
    lossesLabel: 'Losses',
    selfDrawSharePrefix: 'Self-draw share',
    filterAll: 'All',
    filterUnlocked: 'Unlocked',
    filterLocked: 'Locked',
    tierAll: 'All tiers',
    tiers: {
      common: 'Common (1–3)',
      rare: 'Rare (4–9)',
      limit: 'Limit (10+)',
    },
    tapRuleHint: 'Tap any pattern to read how to score it.',
    emptyFilter: 'No scoring patterns match this filter.',
    lockedBadge: 'Locked',
    confirmResetCta: 'Confirm reset',
    faanUnit: 'faan',
  },
  'zh-HK': {
    outcomeBarTitle: '對局分佈',
    winsLabel: '勝',
    drawsLabel: '流局',
    lossesLabel: '負',
    selfDrawSharePrefix: '自摸比例',
    filterAll: '全部',
    filterUnlocked: '已解鎖',
    filterLocked: '未解鎖',
    tierAll: '全部等級',
    tiers: {
      common: '常見 (1–3番)',
      rare: '罕見 (4–9番)',
      limit: '例牌 (10+番)',
    },
    tapRuleHint: '點選任意番種可查看計番說明。',
    emptyFilter: '此篩選條件下暫無番種。',
    lockedBadge: '未解鎖',
    confirmResetCta: '確認重置',
    faanUnit: '番',
  },
  'zh-Hans': {
    outcomeBarTitle: '对局分布',
    winsLabel: '胜',
    drawsLabel: '流局',
    lossesLabel: '负',
    selfDrawSharePrefix: '自摸比例',
    filterAll: '全部',
    filterUnlocked: '已解锁',
    filterLocked: '未解锁',
    tierAll: '全部等级',
    tiers: {
      common: '常见 (1–3番)',
      rare: '罕见 (4–9番)',
      limit: '例牌 (10+番)',
    },
    tapRuleHint: '点击任意番种可查看计番说明。',
    emptyFilter: '此筛选条件下暂无番种。',
    lockedBadge: '未解锁',
    confirmResetCta: '确认重置',
    faanUnit: '番',
  },
};

export function getPersonalStatsCopy(locale: Locale): PersonalStatsCopy {
  return STATS_COPY[locale];
}
