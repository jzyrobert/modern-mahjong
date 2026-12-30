import type { Locator, Page } from '@playwright/test';
import { FAMILIES, type Face, faceName } from '../src/ui/learn/faces';
import { expect, test } from './_helpers';

/**
 * A device without a Chinese font must still show every tile face. The test
 * takes the font away: a canvas draws no Chinese characters, and neither does
 * the page's own text on a tile. Only drawn shapes can then leave ink.
 */

// Tall enough for all 34 faces at once.
test.use({ viewport: { width: 1000, height: 2400 }, deviceScaleFactor: 2 });

const FACES = FAMILIES.flatMap((family) => family.faces);

// Each face is measured on the same grid: 2.5 cells to a unit of the 36×50 tile.
const COLS = 72;
const ROWS = 100;
/** Between a Character tile's numeral and its 萬. */
const MIDDLE = 54;
const BLANK = '.';
/** One letter per cell: `k` dark, `r` red, `g` green or `BLANK`. */
type Mask = string;

async function removeChineseFont(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const chinese = /\p{Script=Han}/u;
    for (const context of [
      CanvasRenderingContext2D,
      globalThis.OffscreenCanvasRenderingContext2D,
    ]) {
      if (!context) continue;
      const { prototype } = context;
      for (const method of ['fillText', 'strokeText'] as const) {
        const draw = prototype[method];
        prototype[method] = function (this: unknown, text, ...rest) {
          if (!chinese.test(text)) draw.call(this, text, ...rest);
        };
      }
    }
  });
}

/** The ink on each tile, all from one screenshot. */
async function readInk(page: Page, tiles: Locator): Promise<Mask[]> {
  const boxes = await tiles.evaluateAll((els) =>
    els.map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );
  const x = Math.floor(Math.min(...boxes.map((b) => b.x)));
  const y = Math.floor(Math.min(...boxes.map((b) => b.y)));
  const width = Math.ceil(Math.max(...boxes.map((b) => b.x + b.width))) - x;
  const height = Math.ceil(Math.max(...boxes.map((b) => b.y + b.height))) - y;
  const clip = { x, y, width, height };
  const screen = page.viewportSize()!;
  expect(Math.min(x, y), 'tiles on screen').toBeGreaterThanOrEqual(0);
  expect(x + width, 'tiles on screen').toBeLessThanOrEqual(screen.width);
  expect(y + height, 'tiles on screen').toBeLessThanOrEqual(screen.height);
  const png = await page.screenshot({ clip });
  return page.evaluate(
    async ({ src, clip, boxes, cols, rows, blank }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const scale = img.width / clip.width;
      const canvas = document.createElement('canvas');
      canvas.width = cols;
      canvas.height = rows;
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      return boxes.map((box) => {
        // Inside the tile's rounded edge and above its thickness.
        ctx.drawImage(
          img,
          (box.x - clip.x + box.width * 0.1) * scale,
          (box.y - clip.y + box.height * 0.07) * scale,
          box.width * 0.8 * scale,
          box.height * 0.8 * scale,
          0,
          0,
          cols,
          rows,
        );
        const { data } = ctx.getImageData(0, 0, cols, rows);
        let mask = '';
        for (let i = 0; i < data.length; i += 4) {
          const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
          if (r * 0.3 + g * 0.59 + b * 0.11 > 170) mask += blank;
          else if (r - g > 50) mask += 'r';
          else if (g - r > 25) mask += 'g';
          else mask += 'k';
        }
        return mask;
      });
    },
    {
      src: `data:image/png;base64,${png.toString('base64')}`,
      clip,
      boxes,
      cols: COLS,
      rows: ROWS,
      blank: BLANK,
    },
  );
}

const count = (mask: Mask, ink: string) => mask.split(ink).length - 1;
const numeral = (mask: Mask) => mask.slice(0, MIDDLE * COLS);
const wan = (mask: Mask) => mask.slice(MIDDLE * COLS);

/** The cells of `a` with no such ink in `b` there or right beside it. */
function unmatched(a: Mask, b: Mask): number {
  let cells = 0;
  for (let i = 0; i < a.length; i++) {
    const ink = a[i];
    if (ink === BLANK) continue;
    const near = [-COLS, 0, COLS].some((row) => [-1, 0, 1].some((col) => b[i + row + col] === ink));
    if (!near) cells++;
  }
  return cells;
}

function expectCharacter(mask: Mask, face: string): void {
  expect(count(numeral(mask), 'k'), `${face}: dark numeral`).toBeGreaterThanOrEqual(25);
  expect(count(wan(mask), 'r'), `${face}: red 萬`).toBeGreaterThanOrEqual(60);
}

test('every tile face can be told apart without a Chinese font', async ({ page }) => {
  await removeChineseFont(page);
  await page.goto('/tiles');
  await page.addStyleTag({
    content: '[data-testid^="face-"] [role="img"] [dir="auto"] { color: transparent !important; }',
  });
  const tiles = page.locator('[data-testid^="face-"] [role="img"]');
  await expect(tiles).toHaveCount(FACES.length);

  await expect(async () => {
    const masks = await readInk(page, tiles);
    const inkOf = (face: Face) => masks[FACES.indexOf(face)]!;
    for (const face of FACES) {
      const mask = inkOf(face);
      expect(mask.length - count(mask, BLANK), `${face}: ink`).toBeGreaterThanOrEqual(100);
      if (face.startsWith('m')) expectCharacter(mask, face);
    }
    for (const [face, ink] of [
      ['E', 'k'],
      ['S', 'k'],
      ['W', 'k'],
      ['N', 'k'],
      ['Z', 'r'],
      ['F', 'g'],
    ] as const) {
      expect(count(inkOf(face), ink), `${face}: its own colour`).toBeGreaterThanOrEqual(100);
    }

    const alike: string[] = [];
    FACES.forEach((a, i) => {
      for (const b of FACES.slice(i + 1)) {
        const difference = unmatched(inkOf(a), inkOf(b)) + unmatched(inkOf(b), inkOf(a));
        if (difference < 30) alike.push(`${a} and ${b}: ${difference}`);
      }
    });
    expect(alike, 'faces that look the same').toEqual([]);
  }).toPass({ timeout: 15_000 });

  // The close-up shows the same tile, with its name.
  await page.getByTestId('face-m5').click();
  const detail = page.getByTestId('face-detail');
  await expect(detail).toContainText(faceName('m5'));
  await expect(async () => {
    const [mask] = await readInk(page, detail.getByRole('img').first());
    expectCharacter(mask!, 'm5 close-up');
  }).toPass({ timeout: 5_000 });
});
