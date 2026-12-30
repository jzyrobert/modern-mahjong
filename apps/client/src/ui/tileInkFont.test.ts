import { afterEach, describe, expect, it, vi } from 'vitest';
import { INK_BOX, TILE_INK } from './tileInk';
import {
  blank,
  box,
  codedBox,
  type Drawing,
  maskOf,
  ours,
  segmentsOf,
  stubFont,
} from './tileInkCanvas.testkit';
import { fontDrawsTileInk, readsAsTileInk, windInkBoost } from './tileInkFont';

const CHARS = [...'一二三四五六七八九萬東南西北中發'];

const masks = (draw: (char: string) => Drawing) =>
  new Map(CHARS.map((char) => [char, maskOf(draw(char))]));

const but = (missing: string, drawing: Drawing) => (char: string) =>
  missing.includes(char) ? drawing : ours(char);

/** Change each value of a canvas read. */
const each = (change: (v: number, i: number) => number) => (data: Uint8ClampedArray) =>
  data.set(data.map(change));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('our own strokes', () => {
  it('cover each character on the tiles and nothing else', () => {
    expect(Object.keys(TILE_INK).sort()).toEqual([...CHARS].sort());
  });

  it.each(CHARS)('%s stays inside its box, round ends included', (char) => {
    const ink = TILE_INK[char]!;
    const segments = segmentsOf(ink.d);
    expect(segments.length).toBeGreaterThan(0);
    for (const v of segments.flat()) {
      expect(v).toBeGreaterThanOrEqual(ink.width / 2);
      expect(v).toBeLessThanOrEqual(INK_BOX - ink.width / 2);
    }
  });

  it.each([24, 13])('tell all sixteen apart at %i px', (size) => {
    expect(readsAsTileInk(masks((char) => ours(char, size)))).toBe(true);
  });
});

describe('readsAsTileInk', () => {
  it.each<[string, (char: string) => Drawing]>([
    ['every character blank', () => blank],
    ['the same box for each', () => box],
    ['a box with a code in it for each', codedBox],
    ['one blank', but('萬', blank)],
    ['one box', but('發', box)],
    ['one box with a code in it', but('東', codedBox('東'))],
    ['the same odd shape for two', but('東萬', (x, y) => x > 8 && x < 24 && y > x)],
    ['一 as something other than a flat bar', but('一', (x, y) => x > 12 && x < 20 && y > 4)],
  ])('says no to %s', (_, draw) => {
    expect(readsAsTileInk(masks(draw))).toBe(false);
  });

  it('accepts a 一 with a serif', () => {
    const serif: Drawing = (x, y) =>
      x >= 5 && x <= 26 && y <= 17 && (y >= 16 || (x >= 22 && y >= 13 && y - 13 >= 25 - x));
    expect(readsAsTileInk(masks(but('一', serif)))).toBe(true);
  });
});

describe('windInkBoost', () => {
  /** What the winds fill, drawn `bolder` by some units. */
  const coverage = (bolder: number) =>
    [...'東南西北'].flatMap((char) => maskOf(ours(char, 24, bolder))).filter(Boolean).length /
    (4 * 24 * 24);

  it('is all for a thin font and none for a bold one, in the look that found the characters', () => {
    const thin = stubFont((char) => ours(char, 24, -3));
    expect(fontDrawsTileInk('Thin')).toBe(true);
    expect(windInkBoost('Thin')).toBe(1);
    expect(thin).toHaveBeenCalledTimes(1);
    thin.mockRestore();
    const bold = stubFont((char) => ours(char, 24, 3));
    expect(windInkBoost('Bold')).toBe(0);
    expect(fontDrawsTileInk('Bold')).toBe(true);
    expect(bold).toHaveBeenCalledTimes(1);
  });

  it('tapers between the two', () => {
    const filled = coverage(-1.5);
    expect(filled).toBeGreaterThan(0.27);
    expect(filled).toBeLessThan(0.35);
    stubFont((char) => ours(char, 24, -1.5));
    expect(windInkBoost('Between')).toBeCloseTo((0.35 - filled) / 0.08, 5);
  });

  it('goes by the winds alone', () => {
    stubFont((char) => ours(char, 24, '東南西北'.includes(char) ? 3 : -3));
    expect(fontDrawsTileInk('Bold winds')).toBe(true);
    expect(windInkBoost('Bold winds')).toBe(0);
  });

  it('is none for a font without the characters, a refused read and no canvas', () => {
    expect(windInkBoost('Thin, no canvas')).toBe(0);
    stubFont(() => blank);
    expect(windInkBoost('Thin, blank')).toBe(0);
    vi.restoreAllMocks();
    stubFont(
      (char) => ours(char, 24, -3),
      () => {
        throw new DOMException('no', 'SecurityError');
      },
    );
    expect(windInkBoost('Thin, refused')).toBe(0);
  });
});

// Each case names its own font, because the answer is kept for each one.
describe('fontDrawsTileInk', () => {
  it('keeps the font where it draws the characters', () => {
    stubFont((char) => ours(char));
    expect(fontDrawsTileInk("'Whole'")).toBe(true);
  });

  it.each<[string, (char: string) => Drawing]>([
    ['Blank', () => blank],
    ['Boxes', () => box],
    ['Coded', codedBox],
  ])('gives up a font without them (%s)', (name, draw) => {
    stubFont(draw);
    expect(fontDrawsTileInk(name)).toBe(false);
  });

  it('looks once for each font, and tells fonts apart', () => {
    const missing = stubFont(() => blank);
    expect(fontDrawsTileInk('First')).toBe(false);
    expect(fontDrawsTileInk('First')).toBe(false);
    expect(missing).toHaveBeenCalledTimes(1);
    missing.mockRestore();
    const whole = stubFont((char) => ours(char));
    expect(fontDrawsTileInk('Second')).toBe(true);
    expect(fontDrawsTileInk('First')).toBe(false);
    expect(whole).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (data: Uint8ClampedArray) => void]>([
    ['Flat read', each(() => 255)],
    ['Empty read', each(() => 0)],
    ['Noisy read', each((_, i) => (i * 7919) % 256)],
    [
      'Refused read',
      () => {
        throw new DOMException('no', 'SecurityError');
      },
    ],
  ])('uses our strokes when the read cannot be trusted (%s)', (name, read) => {
    // Even over a whole font: nothing here can tell it from a missing one.
    const looks = stubFont((char) => ours(char), read);
    expect(fontDrawsTileInk(name)).toBe(false);
    expect(fontDrawsTileInk(name)).toBe(false);
    expect(looks).toHaveBeenCalledTimes(1);
  });

  it('sees the characters through a read that is off by a little', () => {
    stubFont(
      (char) => ours(char),
      each((v, i) => v + (i % 3) - 1),
    );
    expect(fontDrawsTileInk('Slightly off')).toBe(true);
  });

  it('keeps the font without a 2D canvas, and never asks for one', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
    expect(fontDrawsTileInk('No canvas')).toBe(true);
    expect(getContext).not.toHaveBeenCalled();
  });

  it('keeps the font when the canvas gives no context', () => {
    stubFont(() => blank).mockReturnValue(null);
    expect(fontDrawsTileInk('No context')).toBe(true);
  });

  it('keeps the font without a page, and looks again once there is one', () => {
    stubFont(() => blank);
    vi.stubGlobal('document', undefined);
    expect(fontDrawsTileInk('Export')).toBe(true);
    vi.unstubAllGlobals();
    stubFont(() => blank);
    expect(fontDrawsTileInk('Export')).toBe(false);
  });
});
