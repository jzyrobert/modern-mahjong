import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TILE_INK } from '../../ui/tileInk';
import {
  drawFaceCell,
  FACE_COUNT,
  INK_BLACK,
  INK_GREEN,
  INK_RED,
  MAN_NUMERAL_STROKE,
  MAN_SUIT_STROKE,
  WIND_STROKE,
} from './faceAtlas';

const font = vi.hoisted(() => ({ draws: true, boost: 0 }));
vi.mock('../../ui/tileInkFont', () => ({
  fontDrawsTileInk: () => font.draws,
  windInkBoost: () => font.boost,
}));

const CHARS = [...'一二三四五六七八九萬東南西北中發'];

class FakePath {
  constructor(readonly d: string) {}
}

/** What one cell writes with the font, and which of our strokes it draws. */
function draw(cell: number) {
  const written: string[] = [];
  const outlined: Array<{ char: string; width: number; color: string; join: string; at: string }> =
    [];
  const stroked: Array<{ d: string; color: string; left: number; top: number; size: number }> = [];
  let depth = 0;
  let [left, top, scale] = [0, 0, 1];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'createRadialGradient') return () => ({ addColorStop: () => {} });
      if (prop === 'fillText') return (s: string) => written.push(s);
      if (prop === 'strokeText')
        return (char: string, x: number, y: number) =>
          outlined.push({
            char,
            width: Number(target.lineWidth),
            color: String(target.strokeStyle),
            join: String(target.lineJoin),
            at: `${x},${y} ${String(target.font).split('px')[0]}`,
          });
      if (prop === 'save') return () => depth++;
      if (prop === 'restore') return () => depth--;
      if (prop === 'translate')
        return (x: number, y: number) => {
          [left, top] = [x, y];
        };
      if (prop === 'scale')
        return (x: number) => {
          scale = x;
        };
      if (prop === 'stroke')
        return (path?: unknown) => {
          if (path instanceof FakePath)
            stroked.push({
              d: path.d,
              color: String(target.strokeStyle),
              left,
              top,
              size: scale * 100,
            });
        };
      return () => {};
    },
  });
  drawFaceCell(ctx as unknown as CanvasRenderingContext2D, cell);
  expect(depth).toBe(0);
  return { written, outlined, stroked };
}

beforeEach(() => {
  font.draws = true;
  font.boost = 0;
  vi.stubGlobal('Path2D', FakePath);
});
afterEach(() => vi.unstubAllGlobals());

it('writes the characters with a font that has them', () => {
  font.draws = true;
  const cells = Array.from({ length: FACE_COUNT }, (_, cell) => draw(cell));
  expect(new Set(cells.flatMap((c) => c.written))).toEqual(new Set(CHARS));
  expect(cells.flatMap((c) => c.stroked)).toEqual([]);
});

it('thickens the four winds by what the font needs, and no other honour', () => {
  font.draws = true;
  const outlines = (boost: number) => {
    font.boost = boost;
    return Array.from({ length: FACE_COUNT }, (_, cell) => draw(cell).outlined);
  };
  const light = outlines(1);
  const bold = outlines(0);
  for (const [faces, width] of [
    [light, WIND_STROKE],
    [outlines(0.5), WIND_STROKE / 2],
  ] as const)
    expect(faces.slice(27)).toEqual([
      ...[...'東南西北'].map((char) => [
        { char, width, color: INK_BLACK, join: 'round', at: '18,25.5 700 24' },
      ]),
      [],
      [],
      [],
    ]);
  expect(bold.slice(27).flat()).toEqual([]);
  // The suits do not look at the font's weight.
  expect(light.slice(0, 27)).toEqual(bold.slice(0, 27));
  for (const man of light.slice(0, 9))
    expect(man.map((o) => o.width)).toEqual([MAN_NUMERAL_STROKE, MAN_SUIT_STROKE]);
  expect(light.slice(9, 27).flat()).toEqual([]);
});

it('draws our strokes in the same ink and place without one', () => {
  font.draws = false;
  const cells = Array.from({ length: FACE_COUNT }, (_, cell) => draw(cell));
  expect(cells.flatMap((c) => c.written)).toEqual([]);
  expect(new Set(cells.flatMap((c) => c.stroked.map((s) => s.d)))).toEqual(
    new Set(CHARS.map((char) => TILE_INK[char]!.d)),
  );
  const [numeral, wan] = cells[4]!.stroked;
  expect(numeral).toMatchObject({ d: TILE_INK.五!.d, color: INK_BLACK });
  expect(wan).toMatchObject({ d: TILE_INK.萬!.d, color: INK_RED });
  // Both centred across the 36-wide face, 萬 clear below the numeral.
  for (const s of [numeral!, wan!]) expect(s.left + s.size / 2).toBeCloseTo(18);
  expect(wan!.top).toBeGreaterThan(numeral!.top + numeral!.size);
  // E S W N, then 中 and 發; the white dragon, last, needs no character.
  expect(cells.slice(27).map((c) => c.stroked.map((s) => s.color))).toEqual([
    [INK_BLACK],
    [INK_BLACK],
    [INK_BLACK],
    [INK_BLACK],
    [INK_RED],
    [INK_GREEN],
    [],
  ]);
});
