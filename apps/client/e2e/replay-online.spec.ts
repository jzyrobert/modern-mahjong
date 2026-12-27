import { expect, test } from './_helpers';

/**
 * An online match is recorded as one client saw it: until a hand is over, the
 * other three hands hold placeholder tiles. The player must not pass them off as
 * real hands, and Replay Review must not grade them.
 */
test('an online replay shows and grades only the hand it recorded', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 906 });
  await page.goto('/replays');
  await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });
  const id = await page.evaluate(() => {
    const build = (
      globalThis as {
        __MAHJONG_TEST_REPLAY_FIXTURE__?: (o: Record<string, unknown>) => string;
      }
    ).__MAHJONG_TEST_REPLAY_FIXTURE__;
    if (!build) throw new Error('replay fixture hatch missing');
    return build({ seed: 5, hands: 2, online: true });
  });

  await page.goto(`/replays/${id}?frame=83`);
  await expect(page.getByLabel('Replay timeline')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/^\d+ hidden$/)).toHaveCount(3);

  await page.getByTestId('replay-review').click();
  const panel = page.getByTestId('replay-analysis-panel');
  const accuracy = panel.getByTestId('replay-accuracy-pct');
  const notGraded = panel.getByText('Hand hidden in this replay, so not graded.');
  await expect(accuracy).toHaveText(/^\d+%$/);
  await expect(panel.getByTestId('replay-report-card')).toBeVisible();
  await expect(notGraded).toHaveCount(3);

  await panel.getByRole('radio', { name: 'Mei Ling' }).click();
  await expect(accuracy).toHaveText('—');
  await expect(notGraded).toHaveCount(4);
  for (const testId of [
    'replay-report-card',
    'replay-hand-efficiency',
    'replay-match-breakdown',
    'toggle-guess-mode',
    'open-in-calculator',
  ]) {
    await expect(panel.getByTestId(testId)).toHaveCount(0);
  }

  // Every hand is laid open once it is over.
  await page.goto(`/replays/${id}?frame=end`);
  await expect(page.getByLabel('Replay timeline')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/^\d+ hidden$/)).toHaveCount(0);
});
