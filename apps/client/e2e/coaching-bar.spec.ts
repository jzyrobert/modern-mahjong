import { expect, test } from './_helpers';
import { expectCoachBarClear, turnOnHints } from './_helpers-coach';

test.beforeEach(async ({ page }) => {
  await turnOnHints(page);
  await page.addInitScript(() => {
    Object.assign(globalThis, { __MAHJONG_TEST_SEED__: 5 });
  });
});

for (const [shell, width, height] of [
  ['phone', 412, 906],
  ['small phone', 360, 640],
  ['sideways phone', 915, 412],
  ['tablet', 1024, 768],
  ['desktop', 1280, 800],
  ['large desktop', 1440, 900],
] as const) {
  test(`the coach covers nothing on a ${shell}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await page.getByRole('button', { name: 'Start match' }).click();
    await expect(page.getByTestId('own-hand-tile')).toHaveCount(14);
    await expectCoachBarClear(page);
  });
}
