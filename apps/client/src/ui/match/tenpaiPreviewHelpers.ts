import type { TenpaiGrade, TenpaiQualityGrade, TenpaiWaitEntry } from '@mahjong/game-logic';
import type { MessageCatalog } from '../../i18n';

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
export function formatWaitStatus(entry: TenpaiWaitEntry, faanMin: number): string {
  const copies = entry.remainingCopies === 0 ? '0 left (dead)' : `${entry.remainingCopies} left`;
  const ron = `Ron ${entry.ronFaan}番`;
  const tsumo = `Tsumo ${entry.tsumoFaan}番`;
  const gate = entry.meetsFaanMin ? '' : ` · < ${faanMin}番 min`;
  return `${copies} · ${ron} / ${tsumo}${gate}`;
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

/** Concise badge copy combining grade label + live outs count (e.g. `Strong · 8 live`). */
export function formatTenpaiGradeBadge(info: TenpaiQualityGrade, t: MessageCatalog): string {
  const outs =
    info.scorableLiveCopies < info.totalLiveCopies && info.totalLiveCopies > 0
      ? `${info.scorableLiveCopies}/${info.totalLiveCopies}`
      : `${info.totalLiveCopies}`;
  return `${formatTenpaiGradeLabel(info.grade, t)} · ${outs} ${t.tenpaiOutsUnit}`;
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
