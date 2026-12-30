import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TILE_INK } from '../../ui/tileInk';
import { drawFaceCell, FACE_COUNT, INK_BLACK, INK_GREEN, INK_RED } from './faceAtlas';

const font = vi.hoisted(() => ({ draws: true }));
vi.mock('../../ui/tileInkFont', () => ({ fontDrawsTileInk: () => font.draws }));

const CHARS = [...'一二三四五六七八九萬東南西北中發'];

class FakePath {
  constructor(readonly d: string) {}
}

/** What one cell writes with the font, and which of our strokes it draws. */
function draw(cell: number) {
  const written: string[] = [];
  const stroked: Array<{ d: string; color: string; left: number; top: number; size: number }> = [];
  let depth = 0;
  let [left, top, scale] = [0, 0, 1];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'createRadialGradient') return () => ({ addColorStop: () => {} });
      if (prop === 'fillText') return (s: string) => written.push(s);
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
  return { written, stroked };
}

beforeEach(() => vi.stubGlobal('Path2D', FakePath));
afterEach(() => vi.unstubAllGlobals());

it('writes the characters with a font that has them', () => {
  font.draws = true;
  const cells = Array.from({ length: FACE_COUNT }, (_, cell) => draw(cell));
  expect(new Set(cells.flatMap((c) => c.written))).toEqual(new Set(CHARS));
  expect(cells.flatMap((c) => c.stroked)).toEqual([]);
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
