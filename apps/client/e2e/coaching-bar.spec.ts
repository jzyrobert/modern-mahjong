import { expect, test } from './_helpers';
import { expectCoachBarClear, expectCoachExplanation, turnOnHints } from './_helpers-coach';

test.beforeEach(async ({ page }) => {
  await turnOnHints(page);
  await page.addInitScript(() => {
    Object.assign(globalThis, { __MAHJONG_TEST_SEED__: 5 });
  });
});

test('a phone can inspect the coach without changing the hand', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(14);
  await expectCoachExplanation(page);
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
    [320, 568],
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

test('a scored hand with a claim leaves room for discards, hints and sorting on a short phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  const tiles = page.getByTestId('own-hand-tile');
  await expect(tiles).toHaveCount(14);
  await page.evaluate(() => {
    const game = globalThis.__MAHJONG_TEST_GET_STATE__!();
    const state = game.state!;
    game.setState({
      ...state,
      scoreboard: { 0: 128, 1: -64, 2: -32, 3: -32 },
      hands: { ...state.hands, 0: state.hands[0].slice(3) },
      melds: {
        ...state.melds,
        0: [
          {
            kind: 'peng',
            from: 1,
            tiles: ([0, 1, 2] as const).map((copy) => ({ kind: 'honor', honor: 'E', copy })),
          },
        ],
      },
    });
  });
  await expect(tiles).toHaveCount(11);
  await expect(page.getByTestId('coaching-hint-bar')).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('MANUAL', { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(tiles.last()).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() => tiles.first().evaluate((tile) => tile.getBoundingClientRect().width))
    .toBe(38);
  await expect
    .poll(() => page.getByTestId('portrait-pool').evaluate((el) => el.clientHeight))
    .toBeGreaterThanOrEqual(90);
});
