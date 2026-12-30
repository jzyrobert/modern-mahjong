import { buildWall, emptyState, type GameState, soloRulesFrom, tileId } from '@mahjong/game-logic';
import type { CDPSession, Page } from '@playwright/test';
import { expect, hermeticTest as test } from './_helpers';
import { saveSoloMatch } from './_helpers-claims';
import { type Box, waitForCameraSettled, waitForDealSettled } from './_helpers-three-table';

/**
 * Upright 3D phone: holding or sliding on the rivers shows a discard in the
 * tray's tile and frames it on the board. A tap there still zooms.
 */
test.use({ hasTouch: true, isMobile: true });
test.setTimeout(120_000);

const POLL = { timeout: 15_000 };
const HOLD_MS = 600;

/** The player is to draw, after `count` discards. */
function midHand(count: number): GameState {
  const deck = buildWall();
  // Every seventh tile: no hand waits on anything and the discards all differ.
  const mixed = [0, 1, 2, 3, 4, 5, 6].flatMap((n) => deck.filter((_, i) => i % 7 === n));
  const take = (n: number) => mixed.splice(0, n);
  const hands = { 0: take(13), 1: take(13), 2: take(13), 3: take(13) };
  const thrown = take(count);
  const river = (seat: number) => thrown.filter((_, i) => i % 4 === seat);
  return {
    ...emptyState(soloRulesFrom()),
    seed: 1,
    phase: 'turn',
    turn: 0,
    hasDrawn: false,
    hands,
    discards: { 0: river(0), 1: river(1), 2: river(2), 3: river(3) },
    discardOrder: thrown.map((tile, i) => ({ tile, from: (i % 4) as 0 | 1 | 2 | 3 })),
    deadWall: take(14),
    wall: mixed,
  };
}
const STATE = midHand(16);
const IDS = STATE.discardOrder.map((d) => tileId(d.tile));

async function open(
  page: Page,
  size: [number, number],
  thumbSide: 'off' | 'left' | 'right',
  state = STATE,
) {
  await page.addInitScript(
    (settings) => {
      (globalThis as { __MAHJONG_TEST_RENDERER__?: string }).__MAHJONG_TEST_RENDERER__ = '3d';
      localStorage.setItem('mj.settings.v1', settings);
    },
    JSON.stringify({ locale: 'en', thumbSide }),
  );
  await saveSoloMatch(page, state);
  await page.setViewportSize({ width: size[0], height: size[1] });
  await page.goto('/match?solo=1');
  await expect(page.getByTestId('table-chip-tile')).toBeVisible({ timeout: 30_000 });
  await waitForDealSettled(page);
}

/** The printed face of a tile that lies on the table, from its box in the scene. */
const faceOf = (page: Page, id: number): Promise<Box> =>
  page.evaluate((id) => {
    type Corner = { y: number; sx: number; sy: number };
    const debug = (
      globalThis as unknown as {
        __MAHJONG_TABLE_3D_DEBUG__: (o: { corners: boolean }) => {
          tiles: { id: number; corners: Corner[] }[];
        };
      }
    ).__MAHJONG_TABLE_3D_DEBUG__({ corners: true });
    const corners = [...debug.tiles.find((t) => t.id === id)!.corners];
    const top = corners.sort((a, b) => b.y - a.y).slice(0, 4);
    const xs = top.map((c) => c.sx);
    const ys = top.map((c) => c.sy);
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  }, id);
const middleOf = async (page: Page, id: number) => {
  const face = await faceOf(page, id);
  return { x: face.x + face.width / 2, y: face.y + face.height / 2 };
};
const touch = (
  cdp: CDPSession,
  type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
  at?: { x: number; y: number },
  /** When it happened, in seconds since 1970. Without it, when it arrives. */
  timestamp?: number,
) =>
  cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: at ? [at] : [],
    ...(timestamp === undefined ? {} : { timestamp }),
  });

const frame = (page: Page) => page.getByTestId('browse-frame');
const chip = (page: Page) => page.getByTestId('table-chip');
const zoomed = (page: Page) => page.getByTestId('table-3d').getAttribute('data-river-zoom');

/** The frame hugs this tile's face. */
async function expectFramed(page: Page, id: number) {
  await expect(frame(page)).toHaveAttribute('data-tile-id', String(id), POLL);
  await expect(async () => {
    const [box, face] = [(await frame(page).boundingBox())!, await faceOf(page, id)];
    for (const side of ['x', 'y', 'width', 'height'] as const)
      expect(Math.abs(box[side] - face[side]), side).toBeLessThan(1);
  }).toPass(POLL);
}

for (const [size, thumbSide] of [
  [[412, 915], 'off'],
  [[412, 700], 'right'],
  [[320, 568], 'left'],
] as const) {
  test(`holding and sliding reads discards at ${size.join('×')}, grip ${thumbSide}`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await open(page, [...size], thumbSide);
    const cdp = await page.context().newCDPSession(page);
    const newest = (await chip(page).getAttribute('aria-label'))!;
    const region = page.getByTestId('shared-discards-region');
    const drawId = thumbSide === 'off' ? 'turn-chip' : 'thumb-draw';

    for (const zoom of ['false', 'true']) {
      expect(await zoomed(page)).toBe(zoom);
      const tray = (await page.getByTestId('action-tray').boundingBox())!;
      const seen = new Set<string>();
      // The first throw of each seat, so every river and both sideways ones.
      const [first, ...rest] = IDS.slice(0, 4) as [number, ...number[]];
      await touch(cdp, 'touchStart', await middleOf(page, first));
      await page.waitForTimeout(HOLD_MS);
      for (const id of [first, ...rest]) {
        if (id !== first) await touch(cdp, 'touchMove', await middleOf(page, id));
        await expectFramed(page, id);
        seen.add((await chip(page).getAttribute('aria-label'))!);
        // The way on stays in reach meanwhile, and the tray keeps its size.
        const draw = zoom === 'true' && thumbSide === 'off' ? 'wall-draw-next' : drawId;
        await expect(page.getByTestId(draw)).toBeVisible();
        expect(await page.getByTestId('action-tray').boundingBox()).toEqual(tray);
      }
      expect(seen.size).toBe(4);
      // Rest on the last discard, as a reader would. When the finger lifted straight
      // after that long, fast slide, Chromium lost the next tap in 2 of 11 runs,
      // and in none of 11 after this pause.
      await page.waitForTimeout(150);
      await expectFramed(page, rest.at(-1)!);
      await touch(cdp, 'touchEnd');
      await expect(frame(page)).toHaveCount(0);
      await expect(chip(page)).toHaveAttribute('aria-label', newest);
      await page.waitForTimeout(400);
      expect(await zoomed(page), 'letting go does not zoom').toBe(zoom);

      const since = await page.evaluate(() => performance.now());
      const at = (await region.boundingBox())!;
      const point = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
      if (zoom === 'false') await page.touchscreen.tap(point.x, point.y);
      else {
        // A slow tap that drifts. It is stamped as 200 ms long, because on a busy
        // machine the events can arrive far enough apart to count as a hold.
        const down = Date.now() / 1000;
        await touch(cdp, 'touchStart', point, down);
        await page.waitForTimeout(200);
        await touch(cdp, 'touchMove', { x: point.x + 6, y: point.y }, down + 0.2);
        await touch(cdp, 'touchEnd', undefined, down + 0.2);
      }
      await expect
        .poll(() => zoomed(page), { message: 'a tap zooms', ...POLL })
        .toBe(zoom === 'false' ? 'true' : 'false');
      await waitForCameraSettled(page, since);
    }

    // From the tray, up and back down, with the finger on the tile and on the name.
    for (const part of ['table-chip-tile', 'table-chip-text']) {
      const box = (await page.getByTestId(part).boundingBox())!;
      const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await touch(cdp, 'touchStart', from);
      await page.waitForTimeout(HOLD_MS);
      await expectFramed(page, IDS.at(-1)!);
      await touch(cdp, 'touchMove', { x: from.x, y: from.y - 14 * 5 - 4 });
      await expectFramed(page, IDS.at(-6)!);
      await touch(cdp, 'touchMove', { x: from.x, y: from.y - 14 - 4 });
      await expectFramed(page, IDS.at(-2)!);
      await touch(cdp, 'touchEnd');
      await expect(frame(page)).toHaveCount(0);
      await page.waitForTimeout(400);
      expect(await zoomed(page), 'the tray never zooms').toBe('false');
    }
    await cdp.detach();
    expect(errors).toEqual([]);
  });
}

test('the tray reaches the oldest of 64 discards on a short phone', async ({ page }) => {
  const state = midHand(64);
  await open(page, [320, 568], 'off', state);
  const cdp = await page.context().newCDPSession(page);
  const box = (await page.getByTestId('table-chip-text').boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await touch(cdp, 'touchStart', from);
  await touch(cdp, 'touchMove', { x: from.x, y: from.y / 2 });
  await expect(frame(page)).toHaveCount(1);
  await touch(cdp, 'touchMove', { x: from.x, y: 40 });
  await expectFramed(page, tileId(state.discardOrder[0]!.tile));
  await touch(cdp, 'touchEnd');
  await expect(frame(page)).toHaveCount(0);
  await cdp.detach();
});

test('other discards or a lost touch end it, and keys do the same as a finger', async ({
  page,
}) => {
  await open(page, [390, 844], 'off');
  const cdp = await page.context().newCDPSession(page);
  const newest = (await chip(page).getAttribute('aria-label'))!;
  /** A new state: the same discards, or without the first of them. */
  const change = (gone: number) =>
    page.evaluate((gone) => {
      type Store = {
        state: Pick<GameState, 'discards' | 'discardOrder'>;
        setState: (s: object) => void;
      };
      const { state, setState } = (
        globalThis as unknown as { __MAHJONG_TEST_GET_STATE__: () => Store }
      ).__MAHJONG_TEST_GET_STATE__();
      setState({
        ...state,
        discards: { ...state.discards, 0: state.discards[0].slice(gone) },
        discardOrder: state.discardOrder.slice(gone),
      });
    }, gone);
  const claimed = () => change(1);

  for (const end of [() => touch(cdp, 'touchCancel'), claimed]) {
    await touch(cdp, 'touchStart', await middleOf(page, IDS[0]!));
    await page.waitForTimeout(HOLD_MS);
    await expectFramed(page, IDS[0]!);
    await change(0);
    await page.waitForTimeout(200);
    await expectFramed(page, IDS[0]!);
    await end();
    await expect(frame(page)).toHaveCount(0);
    await expect(chip(page)).toHaveAttribute('aria-label', newest);
    if (end === claimed) await touch(cdp, 'touchEnd');
    await page.waitForTimeout(400);
    expect(await zoomed(page)).toBe('false');
  }
  await cdp.detach();

  const oldest = IDS[1]!;
  const region = page.getByTestId('shared-discards-region');
  await expect(region).toHaveAccessibleName('Zoom into the discards');
  await expect(region).toHaveAccessibleDescription(/arrow keys/);
  await region.focus();
  await page.keyboard.press('ArrowLeft');
  await expectFramed(page, IDS.at(-2)!);
  const said = (await chip(page).getAttribute('aria-label'))!;
  await expect(page.getByTestId('browse-live')).toHaveText(said);
  await page.keyboard.press('Home');
  await expectFramed(page, oldest);
  await page.keyboard.press('Escape');
  await expect(frame(page)).toHaveCount(0);
  await expect(chip(page)).toHaveAttribute('aria-label', newest);

  // The frame follows the camera, and leaving the button puts the newest back.
  await page.keyboard.press('Home');
  const since = await page.evaluate(() => performance.now());
  await page.keyboard.press('Enter');
  await expect.poll(() => zoomed(page), POLL).toBe('true');
  await waitForCameraSettled(page, since);
  await expectFramed(page, oldest);
  await page.keyboard.press('Tab');
  await expect(frame(page)).toHaveCount(0);
});

test('the dot in “Your turn · draw” never ends a line', async ({ page }) => {
  await open(page, [320, 568], 'off');
  for (const width of [320, 344, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 700 });
    const status = page.getByTestId('turn-chip');
    await expect(status).toHaveText(/^Your turn · draw/, POLL);
    await expect(status).toHaveAttribute('aria-label', /^Your turn · draw/);
    const { broken, dot } = await page.getByTestId('turn-dot').evaluate((el) => {
      const lineOf = (node: Node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect().top;
      };
      const words = Array.from(el.parentNode!.childNodes).filter((n) => n.nodeType === 3);
      return {
        broken: Math.abs(lineOf(words[0]!) - lineOf(words.at(-1)!)) > 4,
        dot: Array.from(el.getClientRects()).reduce((sum, r) => sum + r.width, 0),
      };
    });
    if (broken) expect(dot, `${width} px`).toBeLessThan(0.5);
    else expect(dot, `${width} px`).toBeGreaterThan(3);
  }
});
