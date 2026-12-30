import type { GameState } from '@mahjong/game-logic';
import type { Locator, Page } from '@playwright/test';
import { expect, hermeticTest as test } from './_helpers';
import { readyToDraw, saveSoloMatch } from './_helpers-claims';
import { type Box, handTileBoxes, overlaps, waitForDealSettled } from './_helpers-three-table';

/**
 * A ready hand must not hide the player's turn. The hand waits on all thirteen
 * tiles, which makes the widest badge there is, and the player is to draw.
 */
test.use({ hasTouch: true, isMobile: true });
test.setTimeout(90_000);

const POLL = { timeout: 15_000 };
const UPRIGHT = { width: 320, height: 568 };
const SIDEWAYS = { width: 568, height: 320 };

/** The control is whole on the screen, and a touch on its middle lands on it. */
async function touchable(control: Locator): Promise<Box> {
  await expect(control).toHaveCount(1, POLL);
  await expect(control).toBeVisible(POLL);
  await expect(control).toBeInViewport({ ratio: 0.99, ...POLL });
  await expect
    .poll(
      () =>
        control.evaluate((el) => {
          const { left, top, width, height } = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
        }),
      POLL,
    )
    .toBe(true);
  return (await control.boundingBox())!;
}

async function touch(page: Page, control: Locator): Promise<void> {
  const { x, y, width, height } = await touchable(control);
  await page.touchscreen.tap(x + width / 2, y + height / 2);
}

/** The hand's size, and how many tiles the player has thrown. */
const played = (page: Page) =>
  page.evaluate(() => {
    const { state } = (
      globalThis as unknown as { __MAHJONG_TEST_GET_STATE__: () => { state: GameState } }
    ).__MAHJONG_TEST_GET_STATE__();
    return [state.hands[0].length, state.discardOrder.filter((d) => d.from === 0).length];
  });

/** A saved hand that is ready and has a tile to draw, in the renderer named. */
async function openReadyHand(
  page: Page,
  renderer: 'classic' | '3d',
  thumbSide: 'off' | 'left' | 'right' = 'off',
  size = UPRIGHT,
): Promise<void> {
  await page.addInitScript(
    ([renderer, settings]) => {
      (globalThis as { __MAHJONG_TEST_RENDERER__?: string }).__MAHJONG_TEST_RENDERER__ = renderer;
      localStorage.setItem('mj.settings.v1', settings);
    },
    [renderer, JSON.stringify({ locale: 'en', thumbSide })] as const,
  );
  await saveSoloMatch(page, readyToDraw());
  await page.setViewportSize(size);
  await page.goto('/match?solo=1');
}

for (const renderer of ['classic', '3d'] as const) {
  for (const thumbSide of ['off', 'left', 'right'] as const) {
    const view = renderer === '3d' ? '3D' : '2D';
    test(`${view}, one-handed ${thumbSide}: Draw and Ready both take a touch, turned or not`, async ({
      page,
    }) => {
      await openReadyHand(page, renderer, thumbSide);

      const ready = page.getByTestId('ready-hand-badge');
      const chip = page.getByTestId('turn-chip');
      const preview = page.getByTestId('tenpai-preview-modal');
      const usualDraw = renderer === '3d' ? chip : page.getByTestId('wall-draw-next');
      const docked = thumbSide !== 'off';

      const expectBoth = async (draw: Locator, sideways = false) => {
        if (renderer === 'classic') {
          // Turning the phone swaps the shell, and the old one has a badge too.
          const [shown, gone] = sideways
            ? ['landscape-player', 'portrait-pool']
            : ['portrait-pool', 'landscape-player'];
          await expect(page.getByTestId(shown)).toBeVisible({ timeout: 30_000 });
          await expect(page.getByTestId(gone)).toHaveCount(0, POLL);
        }
        await expect(ready).toBeVisible({ timeout: 30_000 });
        if (renderer === '3d') {
          await waitForDealSettled(page);
          await expect(chip).toHaveText(/Your turn · draw/i, POLL);
        }
        // Sideways, the 2D badge is in a side panel that scrolls.
        if (renderer === 'classic' && sideways) await ready.scrollIntoViewIfNeeded();
        await expect(async () => {
          const drawBox = await touchable(draw);
          const readyBox = await touchable(ready);
          // The 2D tile to draw has a glow around it.
          const glow = draw === usualDraw && renderer === 'classic' ? 16 : 0;
          const drawn = {
            x: drawBox.x - glow,
            y: drawBox.y - glow,
            width: drawBox.width + 2 * glow,
            height: drawBox.height + 2 * glow,
          };
          expect(overlaps(drawn, readyBox), 'Draw over Ready').toBe(false);
          const tiles = await handTileBoxes(page);
          expect(tiles.filter((tile) => overlaps(tile, readyBox))).toEqual([]);
        }).toPass(POLL);
        await touch(page, ready);
        await expect(preview).toBeVisible(POLL);
        await page.keyboard.press('Escape');
        await expect(preview).toBeHidden(POLL);
        // Looking at the waits played nothing.
        expect(await played(page)).toEqual([13, 0]);
      };

      const uprightDraw = docked ? page.getByTestId('thumb-draw') : usualDraw;
      await expectBoth(uprightDraw);
      if (!docked) {
        // The waits are more than fit, and a keyboard reads them all.
        await ready.focus();
        await page.keyboard.press('Enter');
        await expect(
          page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }),
        ).toBeFocused(POLL);
        const scroller = page.getByRole('region', { name: 'Tenpai wait breakdown', exact: true });
        await expect(scroller).toHaveAttribute('data-testid', 'tenpai-preview-modal', POLL);
        await expect(scroller).toHaveAttribute('tabindex', '0');
        await page.keyboard.press('Tab');
        await expect(scroller).toBeFocused();
        const cue = page.getByTestId('sheet-scroll-cue');
        await expect(cue).toBeVisible();
        const offset = () =>
          scroller.evaluate((el) => ({
            top: el.scrollTop,
            left: el.scrollHeight - el.clientHeight - el.scrollTop,
          }));
        expect((await offset()).top).toBe(0);
        await page.keyboard.press('End');
        await expect.poll(async () => (await offset()).left, POLL).toBeLessThanOrEqual(1);
        expect((await offset()).top).toBeGreaterThan(0);
        // Nothing covers the last row.
        await expect(cue).toHaveCount(0, POLL);
        await page.keyboard.press('Escape');
        await expect(preview).toBeHidden(POLL);
        await expect(ready).toBeFocused(POLL);
        expect(await played(page)).toEqual([13, 0]);
      }
      await page.setViewportSize(SIDEWAYS);
      await expectBoth(usualDraw, true);
      await page.setViewportSize(UPRIGHT);
      await expectBoth(uprightDraw);

      // Zoomed in, the 3D wall is away and the tray has the only Draw button.
      if (renderer === '3d' && !docked) {
        await page.getByRole('button', { name: 'Zoom into the discards' }).dispatchEvent('click');
        await expect(page.getByTestId('table-3d')).toHaveAttribute('data-river-zoom', 'true');
        await touchable(ready);
        await touch(page, page.getByTestId('action-tray').getByTestId('wall-draw-next'));
      } else {
        await touch(page, uprightDraw);
      }
      await expect.poll(() => played(page), POLL).toEqual([14, 0]);
      await expect(ready).toHaveCount(0);
      if (renderer === '3d') await expect(chip).toHaveText(/Your turn · discard/i, POLL);
    });
  }
}

for (const size of [UPRIGHT, { width: 412, height: 915 }]) {
  test(`2D: the turn badge draws too, and only once with the tile (${size.width}×${size.height})`, async ({
    page,
  }) => {
    await openReadyHand(page, 'classic', 'off', size);
    const badge = page.getByTestId('turn-badge-draw');
    const tile = page.getByTestId('wall-draw-next');
    await touchable(badge);
    await touchable(tile);
    await touchable(page.getByTestId('ready-hand-badge'));

    // Both, before the page can answer the first.
    await page.evaluate(() => {
      for (const id of ['turn-badge-draw', 'wall-draw-next'])
        document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click();
    });
    await expect.poll(() => played(page), POLL).toEqual([14, 0]);
    await expect(badge).toHaveCount(0);
    await expect(page.getByText(/^YOUR TURN\W+DISCARD$/)).toBeVisible();
    expect(await played(page)).toEqual([14, 0]);
  });
}

test('2D: a touch on the turn badge draws', async ({ page }) => {
  await openReadyHand(page, 'classic');
  await touch(page, page.getByTestId('turn-badge-draw'));
  await expect.poll(() => played(page), POLL).toEqual([14, 0]);
});
