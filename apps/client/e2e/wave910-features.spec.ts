import { expect, pinPuzzleDate, test } from './_helpers';
import { buildSampleReplayAndOpenPlayer, setupReplayPage } from './_helpers-replay';

/**
 * End-to-end coverage for Wave 9–10 user-facing features:
 *   1. Skill-Targeted Tactical Drills (`/puzzle` -> Skill Drills):
 *      cycles across categories (`defense-folding`, `yakuhai-timing`),
 *      verifies opponent context & grading feedback, and asserts the
 *      per-category solved counter increments on an optimal solve.
 *   2. Replay Opening-Hand Efficiency (`ReplayAnalysisPanel`):
 *      opens a recorded solo replay in `/replays`, launches Review, and
 *      asserts `replay-hand-efficiency` renders cleanly.
 *   3. Desktop Keyboard Shortcuts Modal & `H` Hotkey:
 *      verifies `H` toggles solo `CoachingHintBar`, `?` opens the
 *      accessible `ShortcutsModal` (`role="dialog"`), `Escape` closes
 *      it, and the match menu's `"Keyboard shortcuts"` row opens it too.
 */

const TEST_SEED = 5;

test.describe('Wave 9–10 features: skill drills, opening-hand efficiency & shortcuts', () => {
  test('skill drills (/puzzle): cycles categories, grades defense & increments solved count', async ({
    page,
  }) => {
    await pinPuzzleDate(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/puzzle');
    await expect(page.getByTestId('puzzle-screen')).toBeVisible();

    // Switch to Skill Drills mode and verify all 5 category tabs render.
    await page.getByTestId('puzzle-mode-skill-drills').click();
    await expect(page.getByTestId('puzzle-mode-skill-drills')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByTestId('drill-category-picker')).toBeVisible();
    for (const id of [
      'wait-reading',
      'flush-building',
      'yakuhai-timing',
      'seven-pairs',
      'defense-folding',
    ]) {
      await expect(page.getByTestId(`drill-category-${id}`)).toBeVisible();
    }

    // Defense-folding drill: shows opponent exposed melds/discards context and grades discard pick.
    await page.getByTestId('drill-category-defense-folding').click();
    await expect(page.getByTestId('drill-card')).toBeVisible();
    await expect(page.getByTestId('drill-opponent-context')).toBeVisible();
    await page.getByTestId('puzzle-hand').getByRole('button').first().click();
    await expect(page.getByTestId('puzzle-result')).toBeVisible();

    // Yakuhai-timing drill: verify solved counter increments from (0) -> (1) on optimal solve.
    const yakuhaiTab = page.getByTestId('drill-category-yakuhai-timing');
    await yakuhaiTab.click();
    await expect(yakuhaiTab).toContainText('(0)');

    await page.getByTestId('puzzle-claim-choices').getByRole('button').first().click();
    const result = page.getByTestId('puzzle-result');
    await expect(result).toBeVisible();

    const resultText = await result.innerText();
    const bestMatch = resultText.match(/Best call was ([^\n!]+)/);
    if (bestMatch?.[1]) {
      // Reloading lands on the same deterministic date + index #1 drill; pick the known optimal call.
      const optimalLabel = bestMatch[1].trim();
      await page.reload();
      await page.getByTestId('puzzle-mode-skill-drills').click();
      await page.getByTestId('drill-category-yakuhai-timing').click();
      await page
        .getByTestId('puzzle-claim-choices')
        .getByRole('button', { name: optimalLabel, exact: true })
        .click();
      await expect(page.getByTestId('puzzle-result')).toBeVisible();
    }

    await expect(page.getByTestId('drill-category-yakuhai-timing')).toContainText('(1)');
  });

  test('replay review: opening-hand efficiency benchmark renders for solo replay', async ({
    page,
  }) => {
    await setupReplayPage(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await buildSampleReplayAndOpenPlayer(page);

    await page.getByTestId('replay-review').click();
    const panel = page.getByTestId('replay-analysis-panel');
    await expect(panel).toBeVisible();

    const efficiency = page.getByTestId('replay-hand-efficiency');
    await expect(efficiency).toBeVisible();
    await expect(efficiency.getByText('Opening hand efficiency', { exact: true })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();
  });

  test('desktop keyboard shortcuts: H toggles coaching hint, ? & menu open ShortcutsModal', async ({
    page,
  }) => {
    await page.addInitScript((seed) => {
      (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = seed;
    }, TEST_SEED);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Enable "Solo practice hints" so H hotkey can toggle CoachingHintBar.
    await page.getByTestId('lobby-settings-button').click();
    const settingsPanel = page.getByTestId('settings-panel');
    await expect(settingsPanel).toBeVisible();
    await page.getByTestId('toggle-practice-hints').locator('input[type="checkbox"]').click();
    await page.keyboard.press('Escape');
    await expect(settingsPanel).not.toBeVisible();

    // Start a seed-pinned solo match (seat 0 is dealer -> human turn immediately).
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await page.getByRole('button', { name: 'Start match' }).click();

    const hintBar = page.getByTestId('coaching-hint-bar');
    await expect(hintBar).toBeVisible({ timeout: 10_000 });

    // `H` toggles the coaching hint bar off and back on.
    await page.keyboard.press('h');
    await expect(hintBar).not.toBeVisible();
    await page.keyboard.press('h');
    await expect(hintBar).toBeVisible();

    // `?` opens the accessible Keyboard shortcuts dialog; `Escape` closes it.
    await page.keyboard.press('?');
    const shortcutsModal = page.getByTestId('shortcuts-modal');
    await expect(shortcutsModal).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(shortcutsModal).not.toBeVisible();

    // Match menu's "Keyboard shortcuts" row also opens ShortcutsModal.
    await page.getByLabel('Open menu').click();
    await page.getByTestId('open-shortcuts').click();
    await expect(shortcutsModal).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(shortcutsModal).not.toBeVisible();
  });
});
