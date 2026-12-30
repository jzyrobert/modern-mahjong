import { useSyncExternalStore } from 'react';
import { TILE_INK } from './tileInk';

/** Which pixels of one drawn character hold ink, row by row. */
export type InkMask = ReadonlyArray<boolean>;

/** The font the tiles and the marks beside players ask for. */
export const TILE_FONT = "'Noto Serif TC'";

/** Side of the square each character is drawn in, and the font size. */
export const INK_CELL = 32;
const FONT_PX = 24;
/** Alpha that counts as ink. Browsers that blur canvas reads stay below. */
const INK_ALPHA = 64;
const MIN_INK = 12;
/** Pixels two drawings of one shape may differ by. */
const SAME_WITHIN = 8;

const WINDS = [...'東南西北'];
/**
 * Share of the em square the four winds fill on average. A font at `THIN_INK`
 * or under gets all of the tiles' extra wind weight, one at `FULL_INK` or over
 * gets none, and the weight tapers in between. WenQuanYi Zen Hei reads about
 * 0.27, and Noto Serif TC 0.32 in Chromium and 0.33 in WebKit. The full weight
 * closes the gaps inside 南 in the serif, and about 0.3 of it keeps them open at
 * every atlas scale. The serif with synthetic bold reads 0.36 and has no room
 * for more.
 */
const THIN_INK = 0.27;
const FULL_INK = 0.35;

/** The mark drawn beside the characters to tell whether a read is honest. */
const MARK = { from: 8, size: 16 };

function differences(a: InkMask, b: InkMask): number {
  return a.reduce((n, on, i) => n + (on !== b[i] ? 1 : 0), 0);
}

function bounds(mask: InkMask) {
  let left = INK_CELL;
  let top = INK_CELL;
  let right = -1;
  let bottom = -1;
  mask.forEach((on, i) => {
    if (!on) return;
    const x = i % INK_CELL;
    const y = Math.floor(i / INK_CELL);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  });
  return { left, top, right, bottom, width: right - left + 1, height: bottom - top + 1 };
}

/** Ink along all four sides: the box a font draws for a character it lacks. */
function isBoxed(mask: InkMask): boolean {
  const b = bounds(mask);
  let top = 0;
  let bottom = 0;
  let left = 0;
  let right = 0;
  for (let x = b.left; x <= b.right; x++) {
    if (mask[b.top * INK_CELL + x]) top++;
    if (mask[b.bottom * INK_CELL + x]) bottom++;
  }
  for (let y = b.top; y <= b.bottom; y++) {
    if (mask[y * INK_CELL + b.left]) left++;
    if (mask[y * INK_CELL + b.right]) right++;
  }
  return Math.min(top, bottom) >= b.width * 0.85 && Math.min(left, right) >= b.height * 0.85;
}

/**
 * Whether drawn characters are the real ones. A missing character is
 * blank, the same shape as the next one, or a box with its code inside:
 * 一 has to be one flat bar, which no box is. 四 is a box by nature.
 */
export function readsAsTileInk(masks: ReadonlyMap<string, InkMask>): boolean {
  const seen: InkMask[] = [];
  for (const [char, mask] of masks) {
    if (mask.filter(Boolean).length < MIN_INK) return false;
    if (char === '一') {
      const b = bounds(mask);
      if (b.height > b.width * 0.4) return false;
    } else if (char !== '四' && isBoxed(mask)) return false;
    if (seen.some((other) => differences(mask, other) <= SAME_WITHIN)) return false;
    seen.push(mask);
  }
  return true;
}

/** What one look at a font tells. */
export interface TileFontInk {
  /** It has the tile characters. */
  draws: boolean;
  /** How much of the tiles' extra wind weight it needs, from 0 to 1. */
  windBoost: number;
}

function lookAt(fontStack: string): TileFontInk {
  const chars = Object.keys(TILE_INK);
  const canvas = document.createElement('canvas');
  canvas.width = INK_CELL * (chars.length + 1);
  canvas.height = INK_CELL;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return UNSEEN;
  ctx.fillRect(MARK.from, MARK.from, MARK.size, MARK.size);
  ctx.font = `700 ${FONT_PX}px ${fontStack}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  chars.forEach((char, i) => {
    ctx.fillText(char, INK_CELL * (i + 1.5), INK_CELL / 2);
  });
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const cell = (n: number): InkMask =>
    Array.from({ length: INK_CELL * INK_CELL }, (_, i) => {
      const x = n * INK_CELL + (i % INK_CELL);
      const y = Math.floor(i / INK_CELL);
      return (data[(y * canvas.width + x) * 4 + 3] ?? 0) >= INK_ALPHA;
    });
  // Some privacy settings answer a read with noise or one flat colour.
  const inMark = (v: number) => v >= MARK.from && v < MARK.from + MARK.size;
  const mark = Array.from(
    { length: INK_CELL * INK_CELL },
    (_, i) => inMark(i % INK_CELL) && inMark(Math.floor(i / INK_CELL)),
  );
  if (differences(cell(0), mark) > SAME_WITHIN) return MISSING;
  if (!readsAsTileInk(new Map(chars.map((char, i) => [char, cell(i + 1)])))) return MISSING;
  let windInk = 0;
  for (const wind of WINDS) {
    const left = INK_CELL * (chars.indexOf(wind) + 1);
    for (let y = 0; y < INK_CELL; y++)
      for (let x = left; x < left + INK_CELL; x++)
        windInk += (data[(y * canvas.width + x) * 4 + 3] ?? 0) / 255;
  }
  const coverage = windInk / (WINDS.length * FONT_PX * FONT_PX);
  const boost = (FULL_INK - coverage) / (FULL_INK - THIN_INK);
  return { draws: true, windBoost: Math.min(1, Math.max(0, boost)) };
}

/** With nothing to look with, the font stays as it is. */
const UNSEEN: TileFontInk = { draws: true, windBoost: 0 };
const MISSING: TileFontInk = { draws: false, windBoost: 0 };
const checked = new Map<string, TileFontInk>();

function look(fontStack: string): TileFontInk {
  if (typeof document === 'undefined' || typeof CanvasRenderingContext2D === 'undefined')
    return UNSEEN;
  const known = checked.get(fontStack);
  if (known) return known;
  let seen = MISSING;
  try {
    seen = lookAt(fontStack);
  } catch {
    // The read was refused.
  }
  checked.set(fontStack, seen);
  return seen;
}

/**
 * Whether this system can draw the tile characters in `fontStack` (a CSS
 * `font-family` list). Looked at once for each stack. Where there is no
 * canvas to look with (server export, native) the font stays. Where there is
 * one but the read is refused or scrambled the answer is no: our strokes can
 * be read on every system, and the font may be missing.
 */
export function fontDrawsTileInk(fontStack: string): boolean {
  return look(fontStack).draws;
}

/**
 * How much of the tiles' extra wind weight `fontStack` needs, from 0 to 1.
 * It comes from the same look as `fontDrawsTileInk`, and is 0 without one.
 */
export function windInkBoost(fontStack: string): number {
  return look(fontStack).windBoost;
}

const never = () => () => {};

/** The look at a font, for a component. The exported page is drawn with the
 *  font at its own weight, so the first render in the browser has to match it. */
export function useTileFontInk(fontStack: string): TileFontInk {
  return useSyncExternalStore(
    never,
    () => look(fontStack),
    () => UNSEEN,
  );
}

/** `fontDrawsTileInk` for a component. */
export function useFontDrawsTileInk(fontStack: string): boolean {
  return useTileFontInk(fontStack).draws;
}
