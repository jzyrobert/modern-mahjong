import { expect, pinPuzzleDate, test } from './_helpers';

/**
 * End-to-end coverage for Wave 25 user-facing features (PR #551):
 *   1. `"Score the Hand!"` Faan Quiz Mode on `/puzzle`:
 *      opens `/puzzle`, switches to `puzzle-mode-daily-score` (verifying
 *      `aria-checked="true"` & `score-quiz-winning-tile`), picks a
 *      `score-quiz-choice-*` button, asserts graded breakdown + tap-to-expand
 *      `score-entry-explanation` + `puzzle-open-calculator` render cleanly,
 *      then switches to `puzzle-section-practice` (auto-selecting
 *      `puzzle-mode-practice-score`) with zero console/page errors.
 *   2. Corrupt `delta-v1` Replay File Graceful Rejection:
 *      opens `/replays` Import modal, supplies a corrupt `delta-v1` JSON via
 *      `import-local-replay-file` (`filechooser`), and verifies the modal stays
 *      open with the clean localized error message and zero uncaught page errors.
 */

test.describe('Wave 25 features: /puzzle Score the Hand quiz & corrupt delta-v1 rejection', () => {
  test('/puzzle "Score the Hand!" grades faan choices, expands explanations & switches to Practice', async ({
    page,
  }) => {
    await pinPuzzleDate(page);
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/puzzle');
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });

    // Switch to Daily: Score the Hand.
    const dailyScoreTab = page.getByTestId('puzzle-mode-daily-score');
    await dailyScoreTab.click();
    await expect(dailyScoreTab).toHaveAttribute('aria-checked', 'true');

    await expect(page.getByTestId('score-quiz-card')).toBeVisible();
    await expect(page.getByTestId('score-quiz-winning-tile').first()).toBeVisible();

    const choices = page.locator('[data-testid^="score-quiz-choice-"]');
    await expect(choices).toHaveCount(4);
    await choices.first().click();

    // Graded result card renders breakdown, tap-to-expand explanations & Explore in Calculator.
    const result = page.getByTestId('puzzle-result');
    await expect(result).toBeVisible();
    await expect(page.getByTestId('puzzle-open-calculator')).toBeVisible();

    const entryRows = page.locator('[data-testid^="score-quiz-entry-"]');
    expect(await entryRows.count()).toBeGreaterThanOrEqual(1);

    const firstEntry = entryRows.first();
    await expect(firstEntry).toHaveAttribute('aria-expanded', 'false');
    await firstEntry.click();
    await expect(firstEntry).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('score-entry-explanation')).toBeVisible();

    await firstEntry.click();
    await expect(firstEntry).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('score-entry-explanation')).toHaveCount(0);

    // Switch to Practice — auto-selects Score the Hand, resets verdict, and renders 4 fresh choices.
    await page.getByTestId('puzzle-section-practice').click();
    await expect(page.getByTestId('puzzle-section-practice')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByTestId('puzzle-section-daily')).toHaveAttribute('aria-checked', 'false');
    const practiceScoreTab = page.getByTestId('puzzle-mode-practice-score');
    await expect(practiceScoreTab).toHaveAttribute('aria-checked', 'true');
    await expect(dailyScoreTab).toHaveCount(0);
    await expect(result).not.toBeVisible();
    await expect(page.locator('[data-testid^="score-quiz-choice-"]')).toHaveCount(4);

    expect(errors).toEqual([]);
  });

  test('corrupt delta-v1 replay JSON is rejected cleanly in Import modal with zero page errors', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/replays');
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });

    await page.getByRole('button', { name: 'Import replays' }).first().click();
    const fileImportBtn = page.getByTestId('import-local-replay-file');
    await expect(fileImportBtn).toBeVisible();

    const corruptDeltaPayload = JSON.stringify({
      version: 1,
      encoding: 'delta-v1',
      record: { header: {}, frames: [], bookmarks: [] },
      compactFrames: {
        stream: { v: 99, b: { wall: [999] }, d: [] },
        meta: [],
      },
    });

    const chooserPromise = page.waitForEvent('filechooser');
    await fileImportBtn.click();
    const chooser = await chooserPromise;
    await chooser.setFiles({
      name: 'corrupt-delta-v1.json',
      mimeType: 'application/json',
      buffer: Buffer.from(corruptDeltaPayload, 'utf-8'),
    });

    // Modal stays open and displays localized corrupt-compact error without crashing.
    await expect(fileImportBtn).toBeVisible();
    await expect(
      page.getByText('Compact replay file is corrupted or malformed.', { exact: true }),
    ).toBeVisible();

    expect(errors).toEqual([]);
  });
});
