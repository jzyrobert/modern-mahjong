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

function drawsTileInk(fontStack: string): boolean {
  const chars = Object.keys(TILE_INK);
  const canvas = document.createElement('canvas');
  canvas.width = INK_CELL * (chars.length + 1);
  canvas.height = INK_CELL;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return true;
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
  if (differences(cell(0), mark) > SAME_WITHIN) return false;
  return readsAsTileInk(new Map(chars.map((char, i) => [char, cell(i + 1)])));
}

const checked = new Map<string, boolean>();

/**
 * Whether this system can draw the tile characters in `fontStack` (a CSS
 * `font-family` list). Looked at once for each stack. Where there is no
 * canvas to look with (server export, native) the font stays. Where there is
 * one but the read is refused or scrambled the answer is no: our strokes can
 * be read on every system, and the font may be missing.
 */
export function fontDrawsTileInk(fontStack: string): boolean {
  if (typeof document === 'undefined' || typeof CanvasRenderingContext2D === 'undefined')
    return true;
  const known = checked.get(fontStack);
  if (known !== undefined) return known;
  let draws = false;
  try {
    draws = drawsTileInk(fontStack);
  } catch {
    // The read was refused.
  }
  checked.set(fontStack, draws);
  return draws;
}

const never = () => () => {};

/** `fontDrawsTileInk` for a component: the exported page is drawn with the
 *  font, so the first render in the browser has to match it. */
export function useFontDrawsTileInk(fontStack: string): boolean {
  return useSyncExternalStore(
    never,
    () => fontDrawsTileInk(fontStack),
    () => true,
  );
}
