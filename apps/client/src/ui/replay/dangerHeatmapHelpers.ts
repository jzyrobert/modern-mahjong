import {
  type DangerLevel,
  type DangerReason,
  type FrameDangerSummary,
  type GameState,
  type OpponentThreatEstimate,
  type OpponentThreatInfo,
  type Seat,
  type Suit,
  summarizeFrameDanger,
  type ThreatPressureLevel,
  type ThreatSignal,
  type Tile,
  type TileDangerAssessment,
} from '@mahjong/game-logic';
import type { Locale } from '../../i18n';

export interface CurrentDiscardDanger {
  tile: Tile;
  from: Seat;
  assessment: TileDangerAssessment;
}

export interface ReplayDangerSnapshot {
  summary: FrameDangerSummary;
  currentDiscard: CurrentDiscardDanger | null;
  highestDangerTiles: TileDangerAssessment[];
  safestTiles: TileDangerAssessment[];
  activeThreatSeats: OpponentThreatInfo[];
  opponentThreats: OpponentThreatEstimate[];
  elevatedOpponentThreats: OpponentThreatEstimate[];
}

export const DANGER_LEVEL_META: Record<DangerLevel, { color: string; bg: string; border: string }> =
  {
    safe: {
      color: '#6dd19c',
      bg: 'rgba(58,160,102,0.18)',
      border: 'rgba(109,209,156,0.45)',
    },
    low: {
      color: '#9ecae1',
      bg: 'rgba(116,173,209,0.16)',
      border: 'rgba(158,202,225,0.42)',
    },
    medium: {
      color: '#f0b27a',
      bg: 'rgba(240,178,122,0.16)',
      border: 'rgba(240,178,122,0.45)',
    },
    high: {
      color: '#f2a397',
      bg: 'rgba(177,77,58,0.22)',
      border: 'rgba(235,143,128,0.52)',
    },
  };

/** Dark-ink danger palette tuned for ≥ 4.5:1 contrast on classic cream paper surfaces. */
export const DANGER_LEVEL_META_PAPER: Record<
  DangerLevel,
  { color: string; bg: string; border: string }
> = {
  safe: {
    color: '#1c6b41',
    bg: 'rgba(45,134,82,0.12)',
    border: 'rgba(28,107,65,0.38)',
  },
  low: {
    color: '#1c577c',
    bg: 'rgba(45,115,158,0.12)',
    border: 'rgba(28,87,124,0.38)',
  },
  medium: {
    color: '#8a4b0c',
    bg: 'rgba(196,118,28,0.13)',
    border: 'rgba(138,75,12,0.40)',
  },
  high: {
    color: '#9b2c20',
    bg: 'rgba(177,77,58,0.13)',
    border: 'rgba(155,44,32,0.42)',
  },
};

export const THREAT_PRESSURE_META: Record<
  ThreatPressureLevel,
  { color: string; bg: string; border: string }
> = {
  low: {
    color: '#9ecae1',
    bg: 'rgba(116,173,209,0.14)',
    border: 'rgba(158,202,225,0.38)',
  },
  elevated: {
    color: '#f0b27a',
    bg: 'rgba(240,178,122,0.16)',
    border: 'rgba(240,178,122,0.46)',
  },
  critical: {
    color: '#f2a397',
    bg: 'rgba(177,77,58,0.24)',
    border: 'rgba(235,143,128,0.56)',
  },
};

/** Dark-ink threat-pressure palette tuned for ≥ 4.5:1 contrast on classic cream paper surfaces. */
export const THREAT_PRESSURE_META_PAPER: Record<
  ThreatPressureLevel,
  { color: string; bg: string; border: string }
> = {
  low: {
    color: '#1c577c',
    bg: 'rgba(45,115,158,0.12)',
    border: 'rgba(28,87,124,0.38)',
  },
  elevated: {
    color: '#8a4b0c',
    bg: 'rgba(196,118,28,0.13)',
    border: 'rgba(138,75,12,0.42)',
  },
  critical: {
    color: '#9b2c20',
    bg: 'rgba(177,77,58,0.14)',
    border: 'rgba(155,44,32,0.44)',
  },
};

export function getDangerLevelMeta(theme: 'glass' | 'paper') {
  return theme === 'glass' ? DANGER_LEVEL_META : DANGER_LEVEL_META_PAPER;
}

export function getThreatPressureMeta(theme: 'glass' | 'paper') {
  return theme === 'glass' ? THREAT_PRESSURE_META : THREAT_PRESSURE_META_PAPER;
}

const LEVEL_LABELS: Record<Locale, Record<DangerLevel, string>> = {
  en: { safe: 'Very low', low: 'Low', medium: 'Medium', high: 'High' },
  'zh-HK': { safe: '極低危', low: '低危', medium: '中危', high: '高危' },
  'zh-Hans': { safe: '极低危', low: '低危', medium: '中危', high: '高危' },
};

const PRESSURE_LABELS: Record<Locale, Record<ThreatPressureLevel, string>> = {
  en: { low: 'Low', elevated: 'Elevated', critical: 'Critical' },
  'zh-HK': { low: '低壓', elevated: '警戒', critical: '高危叫糊' },
  'zh-Hans': { low: '低压', elevated: '警戒', critical: '高危听牌' },
};

const SUIT_LABELS: Record<Locale, Record<Suit, string>> = {
  en: { man: 'Man 萬', pin: 'Pin 筒', sou: 'Sou 索' },
  'zh-HK': { man: '萬子', pin: '筒子', sou: '索子' },
  'zh-Hans': { man: '万子', pin: '筒子', sou: '索子' },
};

const THREAT_SIGNAL_LABELS: Record<Locale, Record<ThreatSignal, string>> = {
  en: {
    'multiple-melds': '2+ melds',
    'three-plus-melds': '3+ melds',
    'exposed-flush-tell': 'Flush tell',
    'all-triplets-tell': 'All-triplets tell',
    'late-wall-pressure': 'Late wall',
    'early-middle-discards': 'Early middle discards',
    'heavy-offsuit-discards': 'Off-suit shedding',
  },
  'zh-HK': {
    'multiple-melds': '兩副露以上',
    'three-plus-melds': '三副露以上',
    'exposed-flush-tell': '做一色牌傾向',
    'all-triplets-tell': '對對糊傾向',
    'late-wall-pressure': '殘局牌牆',
    'early-middle-discards': '早切中張',
    'heavy-offsuit-discards': '連切他門',
  },
  'zh-Hans': {
    'multiple-melds': '两副露以上',
    'three-plus-melds': '三副露以上',
    'exposed-flush-tell': '做一色牌倾向',
    'all-triplets-tell': '对对和倾向',
    'late-wall-pressure': '残局牌墙',
    'early-middle-discards': '早切中张',
    'heavy-offsuit-discards': '连切他门',
  },
};

const REASON_LABELS: Record<Locale, Record<DangerReason, string>> = {
  en: {
    genbutsu: 'Genbutsu',
    'all-copies-visible': 'All copies visible',
    'recent-pass': 'Recent pass',
    'suji-safe': 'Suji (safer)',
    'exposed-flush-threat': 'Exposed flush threat',
    'multi-meld-threat': 'Multi-meld threat',
    'late-middle-tile': 'Late middle tile',
    'live-honor': 'Live honor',
  },
  'zh-HK': {
    genbutsu: '熟張較安全',
    'all-copies-visible': '四隻已現',
    'recent-pass': '剛過較安全',
    'suji-safe': '筋牌較安全',
    'exposed-flush-threat': '副露做一色牌威脅',
    'multi-meld-threat': '多副露威脅',
    'late-middle-tile': '終局中張',
    'live-honor': '生張字牌',
  },
  'zh-Hans': {
    genbutsu: '熟张较安全',
    'all-copies-visible': '四张已现',
    'recent-pass': '刚过较安全',
    'suji-safe': '筋牌较安全',
    'exposed-flush-threat': '副露做一色牌威胁',
    'multi-meld-threat': '多副露威胁',
    'late-middle-tile': '终局中张',
    'live-honor': '生张字牌',
  },
};

export function formatDangerLevel(level: DangerLevel, locale: Locale): string {
  return LEVEL_LABELS[locale][level];
}

export function formatDangerReason(reason: DangerReason, locale: Locale): string {
  return REASON_LABELS[locale][reason];
}

export function formatThreatPressure(level: ThreatPressureLevel, locale: Locale): string {
  return PRESSURE_LABELS[locale][level];
}

export function formatThreatSignal(signal: ThreatSignal, locale: Locale): string {
  return THREAT_SIGNAL_LABELS[locale][signal];
}

export function formatThreatSuit(suit: Suit, locale: Locale): string {
  return SUIT_LABELS[locale][suit];
}

function hasSafetyReason(entry: TileDangerAssessment): boolean {
  return (
    entry.reasons.includes('genbutsu') ||
    entry.reasons.includes('all-copies-visible') ||
    entry.reasons.includes('recent-pass') ||
    entry.reasons.includes('suji-safe')
  );
}

/**
 * Compute a per-frame Discard Danger Heatmap snapshot for `viewerSeat` by
 * delegating directly to `summarizeFrameDanger` from `@mahjong/game-logic`.
 * `handShown` is false when the recording hides that seat's tiles, in which
 * case its concealed gangs hold placeholders and are left out.
 */
export function buildReplayDangerSnapshot(
  state: GameState,
  viewerSeat: Seat,
  handShown: boolean,
): ReplayDangerSnapshot {
  const melds = handShown
    ? state.melds
    : {
        ...state.melds,
        [viewerSeat]: state.melds[viewerSeat].filter((m) => m.kind !== 'gang-concealed'),
      };
  const summary = summarizeFrameDanger({ ...state, melds }, viewerSeat);
  // Before a hand is dealt (`phase === 'waiting'`), `state.wall` is empty —
  // avoid flagging spurious late-wall danger on pre-deal frame 0.
  if (state.phase === 'waiting') {
    return {
      summary,
      currentDiscard: null,
      highestDangerTiles: [],
      safestTiles: [],
      activeThreatSeats: [],
      opponentThreats: [],
      elevatedOpponentThreats: [],
    };
  }

  const latestEntry =
    state.lastDiscard ??
    (state.discardOrder.length > 0 ? state.discardOrder[state.discardOrder.length - 1]! : null);
  const currentDiscard: CurrentDiscardDanger | null =
    latestEntry && summary.lastDiscardDanger
      ? {
          tile: latestEntry.tile,
          from: latestEntry.from,
          assessment: summary.lastDiscardDanger,
        }
      : null;

  const opponentThreats = summary.opponentThreats ?? [];
  const elevatedOpponentThreats = opponentThreats.filter((th) => th.pressureLevel !== 'low');

  return {
    summary,
    currentDiscard,
    highestDangerTiles: summary.highestRiskFaces.filter((entry) => entry.danger >= 2),
    safestTiles: summary.safestFaces.filter((entry) => entry.danger <= 1 && hasSafetyReason(entry)),
    activeThreatSeats: summary.activeThreats,
    opponentThreats,
    elevatedOpponentThreats,
  };
}
