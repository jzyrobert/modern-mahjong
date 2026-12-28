import { expect, pinPuzzleDate, test } from './_helpers';
import { buildSampleReplayAndOpenPlayer, setupReplayPage } from './_helpers-replay';

/**
 * End-to-end coverage for Wave 7–8 user-facing features:
 *   1. Claim-or-Pass tactical puzzle mode (`/puzzle`) — Daily & Practice
 *      claim decision scenarios, grading verdict, and explanation.
 *   2. One-Tap HK Rule Presets (`RulePanel`) & opt-in Solo Practice
 *      Coaching Hints (`CoachingHintBar` gated via Settings toggle).
 *   3. Replay decision heatmap markers on the timeline scrubber,
 *      4-seat accuracy comparison in `ReplayAnalysisPanel`, and the
 *      `/replays` Local ↔ Community tab switcher.
 */

const TEST_SEED = 5;

test.describe('Wave 7–8 features: claim puzzles, presets, coaching & replay community', () => {
  test('daily puzzle (/puzzle): Claim-or-Pass daily & practice modes grade cleanly', async ({
    page,
  }) => {
    await pinPuzzleDate(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/puzzle');
    await expect(page.getByTestId('puzzle-screen')).toBeVisible();

    // Switch to Daily: Claim or Pass.
    await page.getByTestId('puzzle-mode-daily-claim').click();
    await expect(page.getByTestId('puzzle-mode-daily-claim')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByTestId('puzzle-discard-tile')).toBeVisible();

    const choices = page.getByTestId('puzzle-claim-choices').getByRole('button');
    expect(await choices.count()).toBeGreaterThanOrEqual(2);
    await choices.first().click();

    const result = page.getByTestId('puzzle-result');
    await expect(result).toBeVisible();
    await expect(result.getByText(/Optimal call:|Best call was/)).toBeVisible();

    // Switch to Practice — auto-selects Claim or Pass, resets verdict, and grades a fresh call.
    await page.getByTestId('puzzle-section-practice').click();
    await expect(page.getByTestId('puzzle-section-practice')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByTestId('puzzle-mode-random-claim')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(result).not.toBeVisible();
    await expect(page.getByTestId('puzzle-discard-tile')).toBeVisible();
    await page.getByTestId('puzzle-claim-choices').getByRole('button').first().click();
    await expect(result).toBeVisible();
  });

  test('rule presets & solo practice coaching hints: preset applies atomically and hint bar shows on turn', async ({
    page,
  }) => {
    await page.addInitScript((seed) => {
      (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = seed;
    }, TEST_SEED);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Enable "Solo practice hints" from Lobby Settings.
    await page.getByTestId('lobby-settings-button').click();
    const panel = page.getByTestId('settings-panel');
    await expect(panel).toBeVisible();

    const practiceCheckbox = page
      .getByTestId('toggle-practice-hints')
      .locator('input[type="checkbox"]');
    await expect(practiceCheckbox).not.toBeChecked();
    await practiceCheckbox.click();
    await expect(practiceCheckbox).toBeChecked();

    await page.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();

    // Enter Solo lobby and apply one-tap HK Rule Presets.
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible({ timeout: 10_000 });

    const togglePresets = page.getByTestId('toggle-rule-presets');
    if (await togglePresets.isVisible().catch(() => false)) {
      await togglePresets.click();
    }

    await page.getByTestId('rule-preset-competitive-east').click();
    await expect
      .poll(
        async () =>
          await page.evaluate(() => {
            const get = (
              globalThis as {
                __MAHJONG_TEST_GET_STATE__?: () => {
                  state?: {
                    rules?: {
                      faanMin?: number;
                      faanMax?: number;
                      payoutMode?: string;
                      matchLength?: string;
                      extendedYaku?: boolean;
                    };
                  };
                };
              }
            ).__MAHJONG_TEST_GET_STATE__;
            const r = get?.().state?.rules;
            return r
              ? `${r.faanMin}/${r.faanMax}/${r.payoutMode}/${r.matchLength}/${r.extendedYaku}`
              : null;
          }),
        { timeout: 5_000 },
      )
      .toBe('3/10/hk-exponential/east/true');

    // Switch back to Casual preset and verify reset.
    await page.getByTestId('rule-preset-casual').click();
    await expect
      .poll(
        async () =>
          await page.evaluate(() => {
            const get = (
              globalThis as {
                __MAHJONG_TEST_GET_STATE__?: () => {
                  state?: { rules?: { faanMin?: number; matchLength?: string } };
                };
              }
            ).__MAHJONG_TEST_GET_STATE__;
            const r = get?.().state?.rules;
            return r ? `${r.faanMin}/${r.matchLength}` : null;
          }),
        { timeout: 5_000 },
      )
      .toBe('0/endless');

    // Start solo match — seat 0 is dealer (TEST_SEED=5) so CoachingHintBar appears on turn.
    await page.getByRole('button', { name: 'Start match' }).click();
    const hintBar = page.getByTestId('coaching-hint-bar');
    await expect(hintBar).toBeVisible({ timeout: 10_000 });
    await expect(hintBar.getByText(/(to ready|Ready ·|Self-draw)/).first()).toBeVisible();

    // Dismissing hides the hint bar cleanly.
    await page.getByTestId('dismiss-coaching-hint').click();
    await expect(hintBar).not.toBeVisible();
  });

  test('replay heatmap, all-seats accuracy & /replays Community tab switcher', async ({ page }) => {
    await setupReplayPage(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    // The heatmap needs three decisions by the current player.
    await buildSampleReplayAndOpenPlayer(page, 3);

    // The ticks are a picture; the timeline itself is one slider.
    const timeline = page.getByRole('slider', { name: 'Replay timeline' });
    await expect(timeline.locator('button, [role="button"]')).toHaveCount(0);
    expect(await page.getByTestId('replay-heatmap-strip').locator('> div').count()).toBeGreaterThan(
      2,
    );

    // Open Replay Review and verify the 4-seat "All seats" comparison block renders.
    await page.getByTestId('replay-review').click();
    const reviewPanel = page.getByTestId('replay-analysis-panel');
    await expect(reviewPanel).toBeVisible();
    const allSeats = page.getByTestId('replay-all-seats-accuracy');
    await expect(allSeats).toBeVisible();
    await expect(allSeats.getByText('All seats', { exact: true })).toBeVisible();
    await expect(allSeats.getByText(/^\d+%$/).first()).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(reviewPanel).not.toBeVisible();

    // Return to /replays library and verify Local ↔ Community tab switcher.
    // Use role queries (which ignore hidden Expo Router <Stack> screens).
    await page.getByRole('button', { name: '← Library' }).click();
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible();

    await page.getByRole('tab', { name: 'Community' }).click();
    await expect(page.getByTestId('community-replay-controls')).toBeVisible();
    await expect(page.getByTestId('community-search-input')).toBeVisible();
    await page.getByTestId('community-sort-views').click();
    await expect(page.getByTestId('community-sort-views')).toHaveAttribute('aria-checked', 'true');

    // Switch back to Local tab — local SOLO replay row reappears on the active stack screen.
    await page.getByRole('tab', { name: 'Local' }).click();
    await expect(page.getByTestId('community-replay-controls')).not.toBeVisible();
    await expect(page.getByText('SOLO', { exact: true }).last()).toBeVisible();
  });
});
