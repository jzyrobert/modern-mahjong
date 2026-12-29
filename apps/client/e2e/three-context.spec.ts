import { tileId } from '@mahjong/game-logic';
import type { Page } from '@playwright/test';
import { tileName } from '../src/i18n/tiles';
import { expect, hermeticTest as test } from './_helpers';
import {
  handTileBoxes,
  setupThreeTableHooks,
  startSolo,
  waitForDealSettled,
} from './_helpers-three-table';

/**
 * What happens to the 3D table when the browser takes its WebGL context away,
 * never gives one, or is asked for one after another.
 */
setupThreeTableHooks();
test.slow();

type Probe = typeof globalThis & {
  __contexts?: { gl: WebGL2RenderingContext; canvas: HTMLCanvasElement }[];
  __loss?: WEBGL_lose_context | null;
};

const TABLE_CANVAS = '[data-testid="table-3d-scene"] canvas';

function loseContext(page: Page): Promise<void> {
  return page.locator(TABLE_CANVAS).evaluate((canvas) => {
    const g = globalThis as Probe;
    const gl = (canvas as HTMLCanvasElement).getContext('webgl2');
    // Kept: a lost context no longer hands its extensions out.
    g.__loss = gl?.getExtension('WEBGL_lose_context') ?? null;
    g.__loss?.loseContext();
  });
}

const restoreContext = (page: Page): Promise<void> =>
  page.evaluate(() => (globalThis as Probe).__loss?.restoreContext());

const veil = (page: Page) => page.getByText('Restoring table…');

/**
 * Mean brightness (0..255) of the screen over the user's hand: ivory tiles,
 * a dark empty table, or the white of a canvas that has lost its context.
 */
async function handBrightness(page: Page): Promise<number> {
  const boxes = await handTileBoxes(page);
  const x = Math.min(...boxes.map((b) => b.x));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const { y, height } = boxes[0]!;
  const png = await page.screenshot({ clip: { x, y, width: right - x, height } });
  return page.evaluate(
    async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const { data } = ctx.getImageData(0, 0, img.width, img.height);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += (data[i]! + data[i + 1]! + data[i + 2]!) / 3;
      return sum / (data.length / 4);
    },
    `data:image/png;base64,${png.toString('base64')}`,
  );
}

const drawCalls = (page: Page): Promise<number> =>
  page.evaluate(() => globalThis.__MAHJONG_PERF__?.drawCalls ?? -1);

/** The hand looks as bright as it did when the table was whole. */
const expectHandDrawn = (page: Page, brightness: number, message: string) =>
  expect
    .poll(async () => Math.abs((await handBrightness(page)) - brightness), {
      message,
      timeout: 30_000,
    })
    .toBeLessThan(4);

const savedRenderer = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => JSON.parse(localStorage.getItem('mj.settings.v1') ?? '{}').renderer);

/** Show, or take away, the result of a won hand; the turn stays as it is. */
const setLastResult = (page: Page, won: boolean): Promise<void> =>
  page.evaluate((show) => {
    const store = globalThis.__MAHJONG_TEST_GET_STATE__!();
    const state = store.state!;
    const tile = state.hands[0][0]!;
    store.setState({
      ...state,
      lastResult: show
        ? { kind: 'win', winner: 0, from: 0, tile, selfDraw: true, faan: 3, breakdown: [] }
        : undefined,
    });
  }, won);

/** Lose the context a third time, after which the match goes on in 2D. */
async function loseContextForGood(page: Page): Promise<void> {
  for (let loss = 1; loss <= 2; loss++) {
    await loseContext(page);
    await expect(veil(page)).toBeVisible();
    await restoreContext(page);
    await expect(veil(page)).toBeHidden();
  }
  await loseContext(page);
  await expect(page.getByTestId('table-3d')).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('canvas')).toHaveCount(0);
}

/** The player's tiles and all they have thrown, from the live game. */
const ownTiles = (page: Page) =>
  page.evaluate(() => {
    const state = globalThis.__MAHJONG_TEST_GET_STATE__!().state!;
    const thrown = state.discardOrder.filter((d) => d.from === 0).map((d) => d.tile);
    return { hand: state.hands[0], thrown };
  });

const holdInLeftHand = (page: Page): Promise<void> =>
  page.evaluate(() =>
    globalThis.__MAHJONG_TEST_GET_STATE__!().setSettings({ thumbSide: 'left', renderer: '3d' }),
  );

async function expectLeftGrip(page: Page): Promise<void> {
  const controls = page.getByTestId('thumb-controls');
  await expect(controls).toBeVisible({ timeout: 20_000 });
  expect((await controls.boundingBox())!.x).toBeLessThanOrEqual(20);
}

/** Choose a tile with an arrow and discard it: that one goes, and no other. */
async function discardWithThumb(page: Page): Promise<void> {
  const before = await ownTiles(page);
  expect(before.thrown).toEqual([]);
  const discard = page.getByTestId('thumb-discard');
  await page.getByTestId('thumb-next').click();
  await expect(discard).toBeEnabled();
  const label = await discard.getAttribute('aria-label');
  await discard.click();
  await expect.poll(async () => (await ownTiles(page)).thrown.length).toBe(1);
  const after = await ownTiles(page);
  const thrown = after.thrown[0]!;
  expect(label).toBe(`Discard ${tileName(thrown, 'en')}`);
  expect([...after.hand, thrown].map(tileId).sort()).toEqual(before.hand.map(tileId).sort());
}

async function leaveMatch(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Open menu' }).first().click();
  await page.getByRole('button', { name: 'Leave match' }).click();
  await expect(page.getByRole('button', { name: 'Play vs bots' })).toBeVisible({ timeout: 20_000 });
}

test('a WebGL context that is lost and restored brings the whole table back', async ({ page }) => {
  await startSolo(page, []);
  await waitForDealSettled(page);
  const tiles = await handBrightness(page);
  const calls = await drawCalls(page);
  expect(calls).toBeGreaterThan(5);

  // Twice: the second restore rebuilds a table that was itself rebuilt.
  for (const round of [1, 2]) {
    await loseContext(page);
    await expect(veil(page)).toBeVisible();
    await restoreContext(page);
    await expect(veil(page)).toBeHidden();
    await expectHandDrawn(page, tiles, `hand after restore ${round}`);
    await expect.poll(() => drawCalls(page), { timeout: 20_000 }).toBe(calls);
  }

  await page.getByTestId('own-hand-tile').first().click();
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(13, { timeout: 10_000 });
  await expect(page.getByTestId('table-3d')).toBeVisible();
});

test('a table whose context was lost while it was off screen is built afresh', async ({ page }) => {
  await startSolo(page, []);
  await waitForDealSettled(page);
  const tiles = await handBrightness(page);
  const parked = await page.locator(TABLE_CANVAS).evaluateHandle((el) => {
    const canvas = el as HTMLCanvasElement;
    const gl = canvas.getContext('webgl2')!;
    return { canvas, gl, loss: gl.getExtension('WEBGL_lose_context')! };
  });
  await leaveMatch(page);
  await parked.evaluate(({ loss }) => loss.loseContext());

  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(14, { timeout: 20_000 });
  await expectHandDrawn(page, tiles, 'hand in the second match');

  // Should the browser hand the old context back, it is released again.
  const revived = await parked.evaluate(async ({ canvas, gl, loss }) => {
    const restored = new Promise((done) => canvas.addEventListener('webglcontextrestored', done));
    loss.restoreContext();
    await restored;
    return !gl.isContextLost();
  });
  expect(revived).toBe(false);
});

test('a third lost context hands the match to the classic table and keeps the setting', async ({
  page,
}) => {
  await startSolo(page, []);
  await waitForDealSettled(page);
  const setting = await savedRenderer(page);
  await loseContextForGood(page);

  // The fallback has the same non-blocking seal and working score controls.
  await setLastResult(page, true);
  await expect(page.getByTestId('win-stamp')).toHaveCount(1);
  await expect(page.getByTestId('view-breakdown')).toBeVisible();
  await expect(page.getByText('Tap anywhere to dismiss', { exact: true })).toHaveCount(0);
  await setLastResult(page, false);

  // The same hand goes on: its tiles are on screen and the turn is still ours.
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(14);
  await page.getByTestId('own-hand-tile').first().click();
  await expect
    .poll(() =>
      page.evaluate(() => globalThis.__MAHJONG_TEST_GET_STATE__?.().state?.hands[0].length),
    )
    .toBe(13);
  expect(await savedRenderer(page)).toBe(setting);
});

test('a third lost context leaves a one-handed player the same hand, grip and setting', async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await startSolo(page, []);
  await holdInLeftHand(page);
  await waitForDealSettled(page);
  await expectLeftGrip(page);
  await expect(page.getByTestId('table-3d')).toBeVisible();
  const { hand } = await ownTiles(page);
  expect(hand).toHaveLength(14);

  await loseContextForGood(page);
  await expectLeftGrip(page);
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(14);
  expect((await ownTiles(page)).hand).toEqual(hand);
  await discardWithThumb(page);
  expect(await savedRenderer(page)).toBe('3d');
});

test('a failed waiting-room scene reclaims its space and starts the same room in 2D', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 720 });
  await page.addInitScript(() => {
    localStorage.setItem('mj.settings.v1', JSON.stringify({ renderer: '3d' }));
    // Permit the initial WebGL2 capability probe, fail the room's scene mount.
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      ...args: unknown[]
    ) {
      if (
        String(args[0]).startsWith('webgl') &&
        document.querySelector('[data-testid="lobby-table-3d"]')
      ) {
        document.documentElement.dataset.lobbyGlFailed = 'true';
        return null;
      }
      return Reflect.apply(get, this, args);
    } as typeof get;
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-lobby-gl-failed', 'true', {
    timeout: 20_000,
  });
  await expect(page.getByTestId('lobby-glass')).toBeVisible();
  await expect(page.getByTestId('lobby-3d-backdrop')).toHaveCount(0);
  const start = page.getByRole('button', { name: 'Start match' });
  await expect(start).toBeInViewport({ ratio: 1 });
  await start.click();
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(14, { timeout: 20_000 });
  await expect(page.getByTestId('table-3d')).toHaveCount(0);
  expect(await savedRenderer(page)).toBe('3d');
});

test('a saved 3D choice shows the classic table in a browser without WebGL2', async ({ page }) => {
  await page.addInitScript(() => {
    globalThis.__MAHJONG_TEST_RENDERER__ = undefined;
    localStorage.setItem('mj.settings.v1', JSON.stringify({ renderer: '3d' }));
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      ...args: unknown[]
    ) {
      return String(args[0]).startsWith('webgl') ? null : Reflect.apply(getContext, this, args);
    } as typeof getContext;
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(14, { timeout: 20_000 });
  await expect(page.getByTestId('own-hand-tile').first()).toBeVisible();
  await expect(page.getByTestId('table-3d')).toHaveCount(0);
  expect(await savedRenderer(page)).toBe('3d');

  await page.setViewportSize({ width: 320, height: 568 });
  await setLastResult(page, true);
  const heading = page.getByTestId('winner-heading');
  const stamp = page.getByTestId('win-stamp');
  await expect(stamp).toBeInViewport({ ratio: 1 });
  await expect
    .poll(async () => {
      const title = await heading.boundingBox();
      const seal = await stamp.boundingBox();
      return !!title && !!seal && title.x + title.width <= seal.x;
    })
    .toBe(true);
  await expect(heading).toHaveCSS('font-size', '24px');
  await expect(heading).toBeInViewport({ ratio: 1 });
  const hand = page.getByTestId('winning-hand');
  await expect(hand).toBeInViewport({ ratio: 1 });
  // Fourteen tiles and the winning frame fit on one row.
  await expect.poll(() => hand.evaluate((el) => el.clientHeight)).toBeLessThanOrEqual(38);

  // Back in the hand, the one-handed controls work here too.
  await setLastResult(page, false);
  await holdInLeftHand(page);
  await expectLeftGrip(page);
  await discardWithThumb(page);
  expect(await savedRenderer(page)).toBe('3d');
});

test('going back and forth between the menu and matches releases every WebGL context it is done with', async ({
  page,
}) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const contexts: NonNullable<Probe['__contexts']> = [];
    (globalThis as Probe).__contexts = contexts;
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      ...args: unknown[]
    ) {
      const ctx = Reflect.apply(getContext, this, args);
      if (ctx instanceof WebGL2RenderingContext && !contexts.some((c) => c.gl === ctx)) {
        contexts.push({ gl: ctx, canvas: this });
      }
      return ctx;
    } as typeof getContext;
  });
  /** Contexts still holding graphics memory whose canvas has left the page. */
  const abandoned = () =>
    page.evaluate(
      () =>
        (globalThis as Probe).__contexts!.filter(
          ({ gl, canvas }) => !canvas.isConnected && !gl.isContextLost(),
        ).length,
    );
  const hero = page.locator('[data-testid="menu-3d-hero"] canvas');

  await page.goto('/');
  await expect(hero).toBeVisible({ timeout: 30_000 });
  await startSolo(page, []);
  await expect(page.locator(TABLE_CANVAS)).toBeVisible();
  await expect.poll(abandoned, { message: 'the menu scene' }).toBe(0);

  await leaveMatch(page);
  await expect(hero).toBeVisible({ timeout: 30_000 });
  // The table waits a while for the next match…
  expect(await abandoned()).toBe(1);
  // …and is let go when none comes.
  await page.clock.fastForward(21_000);
  await expect.poll(abandoned, { message: 'the parked table' }).toBe(0);
});
