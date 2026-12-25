import { expect, test } from './_helpers';

test('the classic player fits a narrow phone and counts hands as they are played', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/replays');
  await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });
  const id = await page.evaluate(() => {
    const build = (
      globalThis as {
        __MAHJONG_TEST_REPLAY_FIXTURE__?: (o: Record<string, unknown>) => string;
      }
    ).__MAHJONG_TEST_REPLAY_FIXTURE__;
    if (!build) throw new Error('replay fixture hatch missing');
    return build({ seed: 5, hands: 2 });
  });

  await page.goto(`/replays/${id}?frame=40`);
  await expect(page.getByText('EAST · HAND 1')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('replay-review')).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('Siu Yin').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);

  await page.goto(`/replays/${id}?frame=end`);
  await expect(page.getByText('EAST · HAND 2')).toBeVisible({ timeout: 15_000 });
});
