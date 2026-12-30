import type { Locale } from '../../i18n';

/** Px the ready-hand badge takes: its tiles, and all the rest. */
const SIZES = {
  full: { base: 120, tile: 28 },
  dense: { base: 44, tile: 22 },
  /** With the word READY in place of 聽. */
  denseWord: { base: 80, tile: 22 },
};
type ReadySize = keyof typeof SIZES;
type DenseSize = Exclude<ReadySize, 'full'>;

/**
 * The low badge has only 聽, or in English the word for it: on the upright 3D
 * table (`quiet`), and where no font has the character.
 */
export function denseReadySize(locale: Locale, chineseFont: boolean, quiet = false): DenseSize {
  return locale === 'en' && (quiet || !chineseFont) ? 'denseWord' : 'dense';
}

/** Whether the badge can name its waits on one line. If not, it shows how many there are. */
export function readyTilesFit(waits: number, room: number, size: ReadySize): boolean {
  const { base, tile } = SIZES[size];
  return base + tile * waits <= room;
}

/** The most waits the low badge names in the 144 px beside the one-thumb menu. */
export const THUMB_READY_MOST: Record<DenseSize, number> = { dense: 3, denseWord: 2 };
