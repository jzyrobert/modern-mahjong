import type { GameState } from '@mahjong/game-logic';
import { expect, test } from './_helpers';

// Regression for the match shell on portrait-mobile phones. The
// earlier layout placed `GameStatusBar` + `TopBar` inside the
// scrollable body. On a 320 px iPhone SE-class viewport the body
// overflowed and the browser's `overflow-anchor` adjustment scrolled
// the chrome past the top edge whenever the body grew (e.g. on the
// `waiting` → `rolling` phase transition triggered by "Start match").
// The visible symptom was the chrome / settings ⚙ / Leave button
// missing entirely from the visible viewport — i.e. a user couldn't
// reach Settings or leave the match.
//
// The chrome row now lives outside the ScrollView as a pinned
// header. This test locks that in: at 320×568 with the match in
// progress, the ☰ menu pill must still be in the visible viewport
// — it's the user's entry into Settings / Game log / Tile reference
// / Leave on a phone, so reachability is the regression to lock.
test('match chrome stays in viewport on iPhone SE portrait', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();

  // Sleep through the dice ceremony auto-dismiss so the steady-state
  // match chrome is what we measure.
  await page.waitForTimeout(4500);

  const menuButton = page.getByLabel('Open menu');
  await expect(menuButton).toBeVisible();
  const box = await menuButton.boundingBox();
  if (!box) throw new Error('Menu pill has no bounding box');
  expect(
    box.y,
    `Menu pill y=${box.y} should be within the 320×568 viewport (was off-screen above before the chrome was pinned).`,
  ).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(568);
});

test('changing turns keeps the room badge, menu and scores in place on small phones', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.assign(globalThis, { __MAHJONG_TEST_SEED__: 5 });
    localStorage.setItem('mahjong.displayName', 'Alexandria Bartholomew-Chen III');
  });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(14);
  const bar = page.getByTestId('game-status-bar');
  const menu = page.getByLabel('Open menu');
  const badge = bar.getByText('SOLO', { exact: true });
  const active = bar.getByRole('button', { name: /Your turn/ });
  await expect(active).toBeVisible();
  await expect(menu.locator('svg')).toBeVisible();
  expect(await menu.boundingBox()).toMatchObject({ width: 44, height: 44 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  // Change the displayed snapshot without waiting for a particular bot's pacing.
  const turn = async (seat: 0 | 1, scored: boolean) => {
    await page.evaluate(
      ({ seat, scored }) => {
        const game = (
          globalThis as unknown as {
            __MAHJONG_TEST_GET_STATE__: () => {
              state: GameState;
              setState: (s: GameState) => void;
            };
          }
        ).__MAHJONG_TEST_GET_STATE__();
        const scoreboard = scored ? { 0: 128, 1: -64, 2: -32, 3: -32 } : { 0: 0, 1: 0, 2: 0, 3: 0 };
        game.setState({ ...game.state, turn: seat, scoreboard });
      },
      { seat, scored },
    );
    await expect(active).toHaveCount(seat === 0 ? 1 : 0);
    await expect(bar.getByText('+128', { exact: true })).toHaveCount(scored ? 1 : 0);
    await expect(badge).toBeInViewport({ ratio: 1 });
    await expect(menu).toBeInViewport({ ratio: 1 });
    const { height, fits } = await bar.evaluate((el) => ({
      height: el.clientHeight,
      fits: el.scrollWidth <= el.clientWidth,
    }));
    expect(fits).toBe(true);
    return {
      height,
      badgeTop: (await badge.boundingBox())!.y,
      menuTop: (await menu.boundingBox())!.y,
    };
  };
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    const tiles = page.getByTestId('own-hand-tile');
    await expect
      .poll(() =>
        tiles.evaluateAll((nodes) => {
          const rects = nodes.map((n) => n.getBoundingClientRect());
          const first = rects[0]!;
          return {
            firstRow: rects.filter((r) => r.top < first.top + first.height / 2).length,
            width: Math.min(...rects.map((r) => r.width)),
            fits: rects.every(
              (r) => r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
            ),
          };
        }),
      )
      .toEqual({ firstRow: 7, width: width === 320 ? 38 : 44, fits: true });
    for (const scored of [false, true]) {
      const inactive = await turn(1, scored);
      expect(await turn(0, scored)).toEqual(inactive);
    }
  }
});
