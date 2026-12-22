import type { TenpaiWaitEntry } from '@mahjong/game-logic';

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
