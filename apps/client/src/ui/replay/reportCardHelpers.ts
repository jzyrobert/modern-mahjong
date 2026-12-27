import {
  buildPlayerReportCard,
  type DrillCategory,
  type PlayerReportCard,
  type ReplayAnalysisContext,
  type ReplayFrameLike,
  type ReportCardGrade,
  type ReportCardPillarId,
  type Seat,
} from '@mahjong/game-logic';
import type { Locale } from '../../i18n';

export interface ReportCardGradePalette {
  color: string;
  bg: string;
  border: string;
}

const GRADE_PALETTES: Record<ReportCardGrade, ReportCardGradePalette> = {
  S: {
    color: '#f3d188',
    bg: 'rgba(216,168,90,0.22)',
    border: 'rgba(243,209,136,0.55)',
  },
  A: {
    color: '#6dd19c',
    bg: 'rgba(58,160,102,0.20)',
    border: 'rgba(109,209,156,0.48)',
  },
  B: {
    color: '#7ec8e3',
    bg: 'rgba(126,200,227,0.16)',
    border: 'rgba(126,200,227,0.42)',
  },
  C: {
    color: '#f0b27a',
    bg: 'rgba(240,178,122,0.16)',
    border: 'rgba(240,178,122,0.45)',
  },
  D: {
    color: '#f2a397',
    bg: 'rgba(177,77,58,0.20)',
    border: 'rgba(235,143,128,0.50)',
  },
};

export function getReportCardGradePalette(grade: ReportCardGrade): ReportCardGradePalette {
  return GRADE_PALETTES[grade];
}

export interface ReportCardCopy {
  title: string;
  overallLabel: string;
  strengthsLabel: string;
  focusLabel: string;
  practicePrefix: string;
  noClaims: string;
  noThreats: string;
  optUnit: string;
  windowsUnit: string;
  safeUnit: string;
  dealInUnit: string;
  winsUnit: string;
  maxFaanUnit: string;
  pillars: Record<ReportCardPillarId, string>;
  drills: Record<DrillCategory, string>;
}

const REPORT_CARD_COPY: Record<Locale, ReportCardCopy> = {
  en: {
    title: 'Match Report Card',
    overallLabel: 'Overall',
    strengthsLabel: 'Strengths',
    focusLabel: 'Focus areas',
    practicePrefix: 'Practice',
    noClaims: 'No claim windows',
    noThreats: 'No elevated threats',
    optUnit: 'opt',
    windowsUnit: 'calls',
    safeUnit: 'low-risk',
    dealInUnit: 'deal-in',
    winsUnit: 'wins',
    maxFaanUnit: 'max faan',
    pillars: {
      efficiency: 'Efficiency',
      claims: 'Claim Discipline',
      defense: 'Defense',
      tenpai: 'Tenpai & Scoring',
    },
    drills: {
      'wait-reading': 'Wait Reading',
      'flush-building': 'Flush Building',
      'yakuhai-timing': 'Yakuhai Timing',
      'seven-pairs': 'Seven Pairs',
      'defense-folding': 'Defense Folding',
    },
  },
  'zh-HK': {
    title: '對局成績單',
    overallLabel: '綜合評級',
    strengthsLabel: '表現亮點',
    focusLabel: '改進重點',
    practicePrefix: '練習',
    noClaims: '未有吃碰槓機會',
    noThreats: '無高危警戒',
    optUnit: '最佳',
    windowsUnit: '次吃碰槓',
    safeUnit: '低危',
    dealInUnit: '出沖',
    winsUnit: '勝局',
    maxFaanUnit: '最高番',
    pillars: {
      efficiency: '牌效準確度',
      claims: '吃碰槓取捨',
      defense: '防守意識',
      tenpai: '叫糊與食糊',
    },
    drills: {
      'wait-reading': '叫糊判斷',
      'flush-building': '做清混一色',
      'yakuhai-timing': '番子取捨',
      'seven-pairs': '七對子決策',
      'defense-folding': '棄糊防守',
    },
  },
  'zh-Hans': {
    title: '对局成绩单',
    overallLabel: '综合评级',
    strengthsLabel: '表现亮点',
    focusLabel: '改进重点',
    practicePrefix: '练习',
    noClaims: '没有吃碰杠机会',
    noThreats: '无高危警戒',
    optUnit: '最佳',
    windowsUnit: '次吃碰杠',
    safeUnit: '低危',
    dealInUnit: '点炮',
    winsUnit: '胜局',
    maxFaanUnit: '最高番',
    pillars: {
      efficiency: '牌效准确度',
      claims: '吃碰杠取舍',
      defense: '防守意识',
      tenpai: '听牌与和牌',
    },
    drills: {
      'wait-reading': '听牌判断',
      'flush-building': '做清混一色',
      'yakuhai-timing': '字牌取舍',
      'seven-pairs': '七对子决策',
      'defense-folding': '弃和防守',
    },
  },
};

export function getReportCardCopy(locale: Locale): ReportCardCopy {
  return REPORT_CARD_COPY[locale];
}

export interface ReportCardPillarRow {
  id: ReportCardPillarId;
  label: string;
  grade: ReportCardGrade;
  score: number;
  metricLine: string;
}

/** Build the 4 localized pillar summary rows for `PlayerReportCardView`. */
export function buildPillarSummaryRows(
  card: PlayerReportCard,
  locale: Locale,
): ReportCardPillarRow[] {
  const copy = getReportCardCopy(locale);
  const { efficiency, claims, defense, tenpai } = card.pillars;

  const claimsMetric =
    claims.totalWindows > 0
      ? `${claims.accuracyPct}% · ${claims.optimalClaims}/${claims.totalWindows} ${copy.windowsUnit}`
      : copy.noClaims;

  const defenseMetric =
    defense.threatenedDiscards > 0 || defense.dealInCount > 0
      ? `${defense.safeDiscardRatePct}% ${copy.safeUnit} · ${defense.dealInCount} ${copy.dealInUnit}`
      : copy.noThreats;

  const tenpaiMetric = `${tenpai.wins} ${copy.winsUnit} · ${tenpai.maxFaan} ${copy.maxFaanUnit}`;

  return [
    {
      id: 'efficiency',
      label: copy.pillars.efficiency,
      grade: efficiency.grade,
      score: efficiency.score,
      metricLine: `${efficiency.accuracyPct}% · ${efficiency.optimalDiscards}/${efficiency.totalDiscards} ${copy.optUnit}`,
    },
    {
      id: 'claims',
      label: copy.pillars.claims,
      grade: claims.grade,
      score: claims.score,
      metricLine: claimsMetric,
    },
    {
      id: 'defense',
      label: copy.pillars.defense,
      grade: defense.grade,
      score: defense.score,
      metricLine: defenseMetric,
    },
    {
      id: 'tenpai',
      label: copy.pillars.tenpai,
      grade: tenpai.grade,
      score: tenpai.score,
      metricLine: tenpaiMetric,
    },
  ];
}

/** Format the localized CTA button label (`"Practice Wait Reading"` / `"練習叫糊判斷"`). */
export function formatPracticeDrillButtonLabel(drill: DrillCategory, locale: Locale): string {
  const copy = getReportCardCopy(locale);
  return `${copy.practicePrefix} ${copy.drills[drill]}`;
}

/**
 * Safely build a `PlayerReportCard` from raw replay frames, returning `null` for empty clips
 * and for a seat whose hand the recording never shows.
 */
export function buildReplayReportCard(
  rawFrames: readonly ReplayFrameLike[],
  seat: Seat,
  context?: ReplayAnalysisContext,
): PlayerReportCard | null {
  if (rawFrames.length < 2) return null;
  try {
    const card = buildPlayerReportCard(rawFrames, seat, context ? { context } : undefined);
    return card.handsPlayed > 0 ? card : null;
  } catch {
    return null;
  }
}
