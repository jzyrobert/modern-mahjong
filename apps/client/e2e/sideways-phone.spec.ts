import { expect, test } from './_helpers';

test.use({ viewport: { width: 780, height: 360 }, isMobile: true, hasTouch: true });

test.beforeEach(async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 32, right: 24 } });
});

test('your hand keeps its place, on one row, when your turn comes', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(globalThis, { __MAHJONG_TEST_SEED__: 42 });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).first().click();
  await page.getByRole('button', { name: 'Start match' }).click();
  const tiles = page.getByTestId('own-hand-tile');
  await page.getByTestId('wall-draw-next').first().click();
  await expect(tiles).toHaveCount(14);
  await expect(page.getByText(/^YOUR TURN\W+DISCARD$/)).toBeVisible();
  await expect
    .poll(async () => {
      const boxes = await Promise.all((await tiles.all()).map((t) => t.boundingBox()));
      const middles = boxes.map((b) => (b ? b.y + b.height / 2 : Number.NaN));
      return Math.max(...middles) - Math.min(...middles);
    })
    .toBeLessThan(20);
});

test('the course keeps clear of a cut-out on either side', async ({ page }) => {
  await page.goto('/learn');
  const back = await page.getByTestId('course-back').boundingBox();
  const next = await page.getByTestId('course-next').boundingBox();
  expect(back?.x).toBeGreaterThanOrEqual(32);
  expect((next?.x ?? 0) + (next?.width ?? 0)).toBeLessThanOrEqual(780 - 24);
});
