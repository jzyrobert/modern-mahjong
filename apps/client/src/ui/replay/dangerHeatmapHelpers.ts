import {
  type DangerLevel,
  type DangerReason,
  type FrameDangerSummary,
  type GameState,
  type OpponentThreatInfo,
  type Seat,
  type Tile,
  type TileDangerAssessment,
  summarizeFrameDanger,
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
      color: '#eb8f80',
      bg: 'rgba(177,77,58,0.22)',
      border: 'rgba(235,143,128,0.52)',
    },
  };

const LEVEL_LABELS: Record<Locale, Record<DangerLevel, string>> = {
  en: { safe: 'Safe', low: 'Low', medium: 'Medium', high: 'High' },
  'zh-HK': { safe: '安全', low: '低危', medium: '中危', high: '高危' },
  'zh-Hans': { safe: '安全', low: '低危', medium: '中危', high: '高危' },
};

const REASON_LABELS: Record<Locale, Record<DangerReason, string>> = {
  en: {
    genbutsu: 'Genbutsu',
    'all-copies-visible': 'All copies visible',
    'recent-pass': 'Recent pass',
    'suji-safe': 'Suji safe',
    'exposed-flush-threat': 'Exposed flush threat',
    'multi-meld-threat': 'Multi-meld threat',
    'late-middle-tile': 'Late middle tile',
    'live-honor': 'Live honor',
  },
  'zh-HK': {
    genbutsu: '現物安全',
    'all-copies-visible': '四張已現',
    'recent-pass': '剛過安全',
    'suji-safe': '筋牌安全',
    'exposed-flush-threat': '副露染手威脅',
    'multi-meld-threat': '多副露威脅',
    'late-middle-tile': '終局中張',
    'live-honor': '生張字牌',
  },
  'zh-Hans': {
    genbutsu: '现物安全',
    'all-copies-visible': '四张已现',
    'recent-pass': '刚过安全',
    'suji-safe': '筋牌安全',
    'exposed-flush-threat': '副露染手威胁',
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
 */
export function buildReplayDangerSnapshot(
  state: GameState,
  viewerSeat: Seat,
): ReplayDangerSnapshot {
  const summary = summarizeFrameDanger(state, viewerSeat);
  // Before a hand is dealt (`phase === 'waiting'`), `state.wall` is empty —
  // avoid flagging spurious late-wall danger on pre-deal frame 0.
  if (state.phase === 'waiting') {
    return {
      summary,
      currentDiscard: null,
      highestDangerTiles: [],
      safestTiles: [],
      activeThreatSeats: [],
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

  return {
    summary,
    currentDiscard,
    highestDangerTiles: summary.highestRiskFaces.filter((entry) => entry.danger >= 2),
    safestTiles: summary.safestFaces.filter((entry) => entry.danger <= 1 && hasSafetyReason(entry)),
    activeThreatSeats: summary.activeThreats,
  };
}
