import { expect, pinPuzzleDate, test } from './_helpers';
import { buildSampleReplayAndOpenPlayer, setupReplayPage } from './_helpers-replay';

/**
 * End-to-end coverage for Wave 6 user-facing features:
 *   1. Daily Tactical Puzzle (`/puzzle`) — lobby navigation, 14-tile
 *      Best Discard grading + live ukeire feedback, Find All Waits mode,
 *      and Random Practice reset.
 *   2. Interactive Replay Review — opens a recorded solo match in
 *      `/replays`, launches the Review sheet, checks accuracy % & grade
 *      summary, and exercises interactive "Guess my move" grading.
 *   3. Extended HK Yaku rule toggle — toggles `extendedYaku` in the
 *      solo lobby `RulePanel` and confirms live engine state updates.
 */

test.describe('Wave 6 features: daily puzzle, replay review & extended yaku', () => {
  test('daily puzzle (/puzzle): best-discard grading, find-all-waits & random practice', async ({
    page,
  }) => {
    await pinPuzzleDate(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Navigate via Lobby "Daily Puzzle" button.
    await page.getByTestId('daily-puzzle-button').click();
    await expect(page.getByTestId('puzzle-screen')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Daily Puzzle' })).toBeVisible();
    await expect(page.getByText('Best Discard (14 tiles)', { exact: true })).toBeVisible();

    // 14 interactive discard tiles render in the puzzle hand.
    const handTiles = page.getByTestId('puzzle-hand').getByRole('button');
    await expect(handTiles).toHaveCount(14);

    // Tap the first tile to grade and verify explanation + top candidates + live ukeire.
    await handTiles.first().click();
    const result = page.getByTestId('puzzle-result');
    await expect(result).toBeVisible();
    await expect(result.getByText('Top candidates', { exact: true })).toBeVisible();
    await expect(result.getByText(/\d+ unseen/).first()).toBeVisible();

    // Switch to Daily Find All Waits (13-tile tenpai hand).
    await page.getByTestId('puzzle-mode-daily-waits').click();
    await expect(
      page.getByText('Find All Waits (13 tiles · Tenpai)', { exact: true }),
    ).toBeVisible();
    await expect(result).not.toBeVisible();

    // Pick a candidate wait tile and submit for grading.
    await page.getByRole('checkbox').first().click();
    await page.getByTestId('puzzle-check-waits').click();
    await expect(result).toBeVisible();

    // Switch to Practice — auto-selects the matching kind (Find All Waits) and resets the verdict.
    await page.getByTestId('puzzle-section-practice').click();
    await expect(page.getByTestId('puzzle-section-practice')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByTestId('puzzle-mode-random-waits')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(result).not.toBeVisible();

    // Switch to Practice Best Discard — deals 14 fresh tiles.
    await page.getByTestId('puzzle-mode-random-discard').click();
    await expect(page.getByText('Best Discard (14 tiles)', { exact: true })).toBeVisible();
    await expect(result).not.toBeVisible();
    await expect(page.getByTestId('puzzle-hand').getByRole('button')).toHaveCount(14);
  });

  test('replay review: opens analysis sheet, shows accuracy & grades "Guess my move"', async ({
    page,
  }) => {
    await setupReplayPage(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await buildSampleReplayAndOpenPlayer(page);

    // Open the Review sheet from the classic replay player status pill.
    await page.getByTestId('replay-review').click();
    const panel = page.getByTestId('replay-analysis-panel');
    await expect(panel).toBeVisible();

    // Accuracy percentage & all four grade badges render cleanly.
    await expect(panel.getByText('Decision accuracy', { exact: true })).toBeVisible();
    await expect(page.getByTestId('replay-accuracy-pct')).toHaveText(/^\d+%$/);
    for (const label of ['Optimal', 'Good', 'Inaccuracy', 'Mistake']) {
      await expect(panel.getByText(new RegExp(`^${label}: \\d+$`))).toBeVisible();
    }

    // Enable interactive "Guess my move" mode.
    const guessToggle = page.getByTestId('toggle-guess-mode');
    await guessToggle.click();
    await expect(guessToggle).toHaveText('Hide');

    // If current cursor isn't on a discard decision, jump to the next decision frame.
    const jumpBtn = panel.getByRole('button', { name: 'Jump to next decision →' });
    if (await jumpBtn.isVisible().catch(() => false)) {
      await jumpBtn.click();
    }

    // Pick a tile from the 14-tile pre-decision hand and verify grading feedback appears.
    const guessTile = panel.getByRole('button', { name: /^Guess discard / }).first();
    await expect(guessTile).toBeVisible();
    await guessTile.click();
    await expect(panel.getByText('Decision graded:', { exact: true })).toBeVisible();
    await expect(panel.getByText(/^Actual play:/)).toBeVisible();

    // Close Review sheet cleanly via Escape.
    await page.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();
  });

  test('extended HK yaku toggle: updates live engine rules in solo lobby', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible({ timeout: 10_000 });

    const toggle = page.getByLabel('Extended HK patterns');
    await expect(toggle).toBeVisible();
    await expect(toggle).not.toBeChecked();

    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect
      .poll(
        async () =>
          await page.evaluate(() => {
            const get = (
              globalThis as {
                __MAHJONG_TEST_GET_STATE__?: () => {
                  state?: { rules?: { extendedYaku?: boolean } };
                };
              }
            ).__MAHJONG_TEST_GET_STATE__;
            return get?.().state?.rules?.extendedYaku ?? null;
          }),
        { timeout: 5_000 },
      )
      .toBe(true);

    // Toggle back off and verify engine state resets cleanly.
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect
      .poll(
        async () =>
          await page.evaluate(() => {
            const get = (
              globalThis as {
                __MAHJONG_TEST_GET_STATE__?: () => {
                  state?: { rules?: { extendedYaku?: boolean } };
                };
              }
            ).__MAHJONG_TEST_GET_STATE__;
            return get?.().state?.rules?.extendedYaku ?? null;
          }),
        { timeout: 5_000 },
      )
      .toBe(false);
  });
});
