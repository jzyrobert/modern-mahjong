import { vi } from 'vitest';
import { INK_BOX, TILE_INK } from './tileInk';
import { INK_CELL, type InkMask } from './tileInkFont';

type Segment = [number, number, number, number];

/** Path data as short straight pieces. Throws on anything but `M L H V Q Z`. */
export function segmentsOf(d: string): Segment[] {
  const out: Segment[] = [];
  let [x, y, startX, startY] = [0, 0, 0, 0];
  const to = (nx: number, ny: number) => {
    out.push([x, y, nx, ny]);
    [x, y] = [nx, ny];
  };
  for (const [, command, rest = ''] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const n = (rest.match(/-?[\d.]+/g) ?? []).map(Number);
    const [a = Number.NaN, b = Number.NaN, c = Number.NaN, e = Number.NaN] = n;
    const wants = { M: 2, L: 2, H: 1, V: 1, Q: 4, Z: 0 }[command as 'M'];
    if (n.length !== wants) throw new Error(`Unexpected "${command}${rest}"`);
    if (command === 'M') [x, y, startX, startY] = [a, b, a, b];
    else if (command === 'L') to(a, b);
    else if (command === 'H') to(a, y);
    else if (command === 'V') to(x, a);
    else if (command === 'Z') to(startX, startY);
    else {
      const [x0, y0] = [x, y];
      for (let i = 1; i <= 12; i++) {
        const t = i / 12;
        const u = 1 - t;
        to(u * u * x0 + 2 * u * t * a + t * t * c, u * u * y0 + 2 * u * t * b + t * t * e);
      }
    }
  }
  return out;
}

function distance(px: number, py: number, [x1, y1, x2, y2]: Segment): number {
  const [dx, dy] = [x2 - x1, y2 - y1];
  const length = dx * dx + dy * dy;
  const t = length ? Math.min(1, Math.max(0, ((px - x1) * dx + (py - y1) * dy) / length)) : 0;
  return Math.hypot(px - x1 - t * dx, py - y1 - t * dy);
}

export type Drawing = (x: number, y: number) => boolean;

export const maskOf = (drawing: Drawing): InkMask =>
  Array.from({ length: INK_CELL * INK_CELL }, (_, i) =>
    drawing(i % INK_CELL, Math.floor(i / INK_CELL)),
  );

/** One of our characters, `size` pixels wide in the middle of a cell, `bolder` by some units. */
export function ours(char: string, size = 24, bolder = 0): Drawing {
  const ink = TILE_INK[char];
  if (!ink) throw new Error(`No strokes for ${char}`);
  const segments = segmentsOf(ink.d);
  const at = (v: number) => ((v + 0.5 - (INK_CELL - size) / 2) * INK_BOX) / size;
  return (x, y) => segments.some((s) => distance(at(x), at(y), s) <= (ink.width + bolder) / 2);
}

export const blank: Drawing = () => false;

/** The empty box most fonts draw for a character they lack. */
export const box: Drawing = (x, y) =>
  x >= 7 && x <= 24 && y >= 5 && y <= 26 && (x < 9 || x > 22 || y < 7 || y > 24);

/** Firefox's box, with the character's code inside: no two are the same. */
export const codedBox =
  (char: string): Drawing =>
  (x, y) =>
    box(x, y) ||
    (x >= 11 &&
      x < 21 &&
      y >= 9 &&
      y < 23 &&
      ((char.charCodeAt(0) * 2654435761) >>> ((x + y * 5) % 31)) % 2 === 1);

/** A canvas whose font draws each character as `draw` says. */
export function stubFont(
  draw: (char: string) => Drawing,
  read: (data: Uint8ClampedArray) => void = () => {},
) {
  // jsdom has no 2D canvas, and the check looks for one first.
  vi.stubGlobal('CanvasRenderingContext2D', class {});
  return vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    const { width, height } = this;
    const data = new Uint8ClampedArray(width * height * 4);
    const paint = (left: number, top: number, w: number, h: number, on: Drawing) => {
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
          if (on(x, y)) data[((top + y) * width + left + x) * 4 + 3] = 255;
    };
    return {
      fillRect: (x: number, y: number, w: number, h: number) => paint(x, y, w, h, () => true),
      fillText: (char: string, x: number, y: number) =>
        paint(x - INK_CELL / 2, y - INK_CELL / 2, INK_CELL, INK_CELL, draw(char)),
      getImageData: () => {
        read(data);
        return { data, width, height };
      },
    } as unknown as CanvasRenderingContext2D;
  } as never);
}
