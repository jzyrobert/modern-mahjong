import { type FaanBreakdown, rawFaan } from '@mahjong/game-logic';
import type { Locale } from '../i18n';

const LIMIT_NOTE: Record<Locale, (raw: number) => string> = {
  en: (raw) => `Limit · ${raw} before cap`,
  'zh-HK': (raw) => `封頂 · 原計 ${raw} 番`,
  'zh-Hans': (raw) => `封顶 · 原计 ${raw} 番`,
};

/**
 * Why a scored total is lower than the sum of its rows: the table's faan cap
 * cut it. `null` when the rows already add up to `faan`.
 */
export function faanLimitNote(
  faan: number,
  breakdown: readonly FaanBreakdown[],
  locale: Locale,
): string | null {
  const raw = rawFaan(breakdown);
  return raw > faan ? LIMIT_NOTE[locale](raw) : null;
}
