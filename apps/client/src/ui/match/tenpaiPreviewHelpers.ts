import type { TenpaiGrade, TenpaiQualityGrade, TenpaiWaitEntry } from '@mahjong/game-logic';
import type { MessageCatalog } from '../../i18n';
import type { MatchMessages } from '../../i18n/match';

/** A copy may be drawable, claimable, both, or neither. Count it only once in the total. */
export function countWaitOptions(waits: readonly TenpaiWaitEntry[], minimum: number) {
  let unseen = 0;
  let qualifying = 0;
  let selfDraw = 0;
  let onDiscard = 0;
  for (const w of waits) {
    unseen += w.remainingCopies;
    if (w.tsumoFaan >= minimum) selfDraw += w.remainingCopies;
    if (w.ronFaan >= minimum) onDiscard += w.remainingCopies;
    if (Math.max(w.tsumoFaan, w.ronFaan) >= minimum) qualifying += w.remainingCopies;
  }
  return { unseen, qualifying, selfDraw, onDiscard };
}

/** Use the same short label on a single wait or a proposed discard's entire wait list. */
export function waitLimitLabel(
  waits: readonly TenpaiWaitEntry[],
  minimum: number,
  t: MessageCatalog,
): string | null {
  const { unseen, qualifying, selfDraw, onDiscard } = countWaitOptions(waits, minimum);
  if (!unseen) return t.tenpaiDead;
  if (!qualifying) return t.calcBelowMinFaan;
  if (qualifying < unseen) return t.tenpaiRestricted;
  if (!onDiscard) return t.tenpaiSelfDrawOnly;
  if (!selfDraw) return t.tenpaiDiscardOnly;
  if (selfDraw < unseen || onDiscard < unseen) return t.tenpaiMixedMethods;
  return null;
}

export interface TenpaiSummary {
  totalLiveCopies: number;
  maxRonFaan: number;
  maxTsumoFaan: number;
  hasQualifyingWait: boolean;
  hasBlockedWait: boolean;
  hasDeadWait: boolean;
}

/**
 * Aggregate metrics for a tenpai hand's wait breakdown (`tenpaiWaitBreakdown`).
 */
export function summarizeTenpaiWaits(entries: readonly TenpaiWaitEntry[]): TenpaiSummary {
  let totalLiveCopies = 0;
  let maxRonFaan = 0;
  let maxTsumoFaan = 0;
  let hasQualifyingWait = false;
  let hasBlockedWait = false;
  let hasDeadWait = false;

  for (const e of entries) {
    totalLiveCopies += e.remainingCopies;
    if (e.ronFaan > maxRonFaan) maxRonFaan = e.ronFaan;
    if (e.tsumoFaan > maxTsumoFaan) maxTsumoFaan = e.tsumoFaan;
    if (e.meetsFaanMin) hasQualifyingWait = true;
    else hasBlockedWait = true;
    if (e.remainingCopies === 0) hasDeadWait = true;
  }

  return {
    totalLiveCopies,
    maxRonFaan,
    maxTsumoFaan,
    hasQualifyingWait,
    hasBlockedWait,
    hasDeadWait,
  };
}

/** Concise per-wait status label for the Tenpai Faan Preview modal. */
export function formatWaitStatus(
  entry: TenpaiWaitEntry,
  faanMin: number,
  m: MatchMessages,
): string {
  const parts = [
    m.copiesLeft(entry.remainingCopies),
    m.offDiscardOrDraw(entry.ronFaan, entry.tsumoFaan),
  ];
  if (!entry.meetsFaanMin) parts.push(m.belowMin(faanMin));
  return parts.join(' · ');
}

export interface TenpaiGradePalette {
  color: string;
  bg: string;
  border: string;
}

const GRADE_PALETTES: Record<TenpaiGrade, TenpaiGradePalette> = {
  elite: {
    color: '#f3d188',
    bg: 'rgba(216,168,90,0.22)',
    border: 'rgba(243,209,136,0.55)',
  },
  strong: {
    color: '#6dd19c',
    bg: 'rgba(58,160,102,0.20)',
    border: 'rgba(109,209,156,0.48)',
  },
  playable: {
    color: '#7ec8e3',
    bg: 'rgba(126,200,227,0.16)',
    border: 'rgba(126,200,227,0.42)',
  },
  weak: {
    color: '#f0b27a',
    bg: 'rgba(240,178,122,0.16)',
    border: 'rgba(240,178,122,0.45)',
  },
  dead: {
    color: '#eb8f80',
    bg: 'rgba(177,77,58,0.20)',
    border: 'rgba(235,143,128,0.50)',
  },
};

/** High-contrast color tokens for each Tenpai Quality grade badge. */
export function getTenpaiGradePalette(grade: TenpaiGrade): TenpaiGradePalette {
  return GRADE_PALETTES[grade];
}

/** Localized display label for a `TenpaiGrade` tier. */
export function formatTenpaiGradeLabel(grade: TenpaiGrade, t: MessageCatalog): string {
  switch (grade) {
    case 'elite':
      return t.tenpaiGradeElite;
    case 'strong':
      return t.tenpaiGradeStrong;
    case 'playable':
      return t.tenpaiGradePlayable;
    case 'weak':
      return t.tenpaiGradeWeak;
    case 'dead':
      return t.tenpaiGradeDead;
  }
}

/** A fraction tells the player how many of the unseen copies clear the minimum. */
export function formatWaitCopies(qualifying: number, unseen: number): string {
  return qualifying < unseen ? `${qualifying}/${unseen}` : String(unseen);
}

/** Include method restrictions where the individual wait scores are available. */
export function formatTenpaiGradeBadge(
  info: TenpaiQualityGrade,
  t: MessageCatalog,
  limit: string | null = null,
): string {
  const outs = formatWaitCopies(info.scorableLiveCopies, info.totalLiveCopies);
  if (info.totalLiveCopies > 0 && info.scorableLiveCopies === 0) {
    return `${t.calcBelowMinFaan} · ${outs}`;
  }
  const badge = `${formatTenpaiGradeLabel(info.grade, t)} · ${outs} ${t.tenpaiOutsUnit}`;
  // Partial and exhausted waits already show the relevant count in the badge.
  return limit && info.totalLiveCopies > 0 && info.scorableLiveCopies === info.totalLiveCopies
    ? `${badge} · ${limit}`
    : badge;
}

/**
 * Concise warning/advisory callout for `TenpaiPreview` when waits are dead
 * or fail to satisfy the table's `faanMin` threshold.
 */
export function resolveTenpaiCallout(
  info: TenpaiQualityGrade,
  summary: TenpaiSummary,
  t: MessageCatalog,
): string | null {
  if (info.reasons.includes('no-live-waits') || info.totalLiveCopies === 0) {
    return t.tenpaiCalloutNoLive;
  }
  if (info.reasons.includes('below-faan-min') || !summary.hasQualifyingWait) {
    return t.tenpaiCalloutBelowMin;
  }
  if (summary.hasDeadWait) {
    return t.tenpaiCalloutHasDead;
  }
  if (info.reasons.includes('partial-scorable') || summary.hasBlockedWait) {
    return t.tenpaiCalloutPartialScorable;
  }
  return null;
}
