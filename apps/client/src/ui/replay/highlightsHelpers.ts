import {
  type MatchHighlight,
  type MatchHighlightKind,
  type ReplayFrameLike,
  type Seat,
  extractMatchHighlights,
} from '@mahjong/game-logic';
import type { Locale, MessageCatalog } from '../../i18n';
import { mapRawSeqToVisibleCursor } from './analysisHelpers';

export interface HighlightCategoryPalette {
  color: string;
  bg: string;
  border: string;
}

const HIGHLIGHT_PALETTES: Record<MatchHighlightKind, HighlightCategoryPalette> = {
  'big-hand': {
    color: '#f3d188',
    bg: 'rgba(216,168,90,0.22)',
    border: 'rgba(243,209,136,0.52)',
  },
  'clutch-win': {
    color: '#f0b27a',
    bg: 'rgba(240,178,122,0.20)',
    border: 'rgba(240,178,122,0.50)',
  },
  'tenpai-race': {
    color: '#7ec8e3',
    bg: 'rgba(126,200,227,0.18)',
    border: 'rgba(126,200,227,0.46)',
  },
  'turning-point': {
    color: '#eb8f80',
    bg: 'rgba(177,77,58,0.22)',
    border: 'rgba(235,143,128,0.50)',
  },
  'bold-fold': {
    color: '#6dd19c',
    bg: 'rgba(58,160,102,0.20)',
    border: 'rgba(109,209,156,0.48)',
  },
};

/** High-contrast visual tokens for each `MatchHighlightKind` category badge. */
export function getHighlightPalette(kind: MatchHighlightKind): HighlightCategoryPalette {
  return HIGHLIGHT_PALETTES[kind];
}

/** Localized badge label for a `MatchHighlightKind`. */
export function formatHighlightKindLabel(
  kind: MatchHighlightKind,
  t: Pick<
    MessageCatalog,
    | 'replayHighlightBigHand'
    | 'replayHighlightClutchWin'
    | 'replayHighlightTenpaiRace'
    | 'replayHighlightTurningPoint'
    | 'replayHighlightBoldFold'
  >,
): string {
  switch (kind) {
    case 'big-hand':
      return t.replayHighlightBigHand;
    case 'clutch-win':
      return t.replayHighlightClutchWin;
    case 'tenpai-race':
      return t.replayHighlightTenpaiRace;
    case 'turning-point':
      return t.replayHighlightTurningPoint;
    case 'bold-fold':
      return t.replayHighlightBoldFold;
  }
}

export interface MappedMatchHighlight extends MatchHighlight {
  /** Visible timeline cursor index suitable for `playback.goto(visibleCursor)`. */
  visibleCursor: number;
}

/**
 * Extract ranked match highlights from raw replay frames and map each
 * highlight's `frameIndex` onto its nearest visible timeline cursor.
 */
export function buildReplayHighlights(
  rawFrames: readonly ReplayFrameLike[],
  visibleSeqs: readonly number[],
  opts?: { povSeat?: Seat; maxHighlights?: number },
): MappedMatchHighlight[] {
  if (rawFrames.length < 2) return [];
  try {
    const highlights = extractMatchHighlights(rawFrames, {
      ...(opts?.povSeat !== undefined ? { povSeat: opts.povSeat } : {}),
      maxHighlights: opts?.maxHighlights ?? 6,
    });
    return highlights.map((h) => {
      const rawSeq = rawFrames[h.frameIndex]?.seq ?? h.frameIndex;
      return {
        ...h,
        visibleCursor: mapRawSeqToVisibleCursor(rawSeq, visibleSeqs),
      };
    });
  } catch {
    return [];
  }
}

/** Format concise hand & optional faan metadata for a highlight card. */
export function formatHighlightMeta(
  highlight: Pick<MatchHighlight, 'handNumber' | 'faan'>,
  locale: Locale,
  t: Pick<MessageCatalog, 'reviewHandPrefix' | 'tenpaiFaanUnit'>,
): string {
  const handLabel =
    locale === 'en'
      ? `${t.reviewHandPrefix} ${highlight.handNumber}`
      : `${t.reviewHandPrefix}${highlight.handNumber}局`;
  if (typeof highlight.faan === 'number' && highlight.faan > 0) {
    return `${handLabel} · ${highlight.faan} ${t.tenpaiFaanUnit}`;
  }
  return handLabel;
}
