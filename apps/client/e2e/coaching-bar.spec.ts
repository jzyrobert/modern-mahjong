import { expect, test } from './_helpers';
import { expectCoachBarClear, turnOnHints } from './_helpers-coach';

test.beforeEach(async ({ page }) => {
  await turnOnHints(page);
  await page.addInitScript(() => {
    Object.assign(globalThis, { __MAHJONG_TEST_SEED__: 5 });
  });
});

test('the coach covers nothing on the classic table', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(14);
  for (const [width, height] of [
    [412, 906],
    [360, 640],
    [915, 412],
    [667, 375],
    [768, 1024],
    [1024, 768],
    [1280, 800],
    [1440, 900],
  ] as const) {
    await expectCoachBarClear(page, { width, height });
  }
});
