import { expect, pinPuzzleDate, test } from './_helpers';

/**
 * End-to-end coverage for Wave 22 user-facing features (PR #536):
 *   1. `/calculator` Next-Draw Improvement Probability & What-If Discard Explorer:
 *      opens `/calculator?h=123m457p89sEWSNFC` (14-tile non-winning hand), verifies
 *      `calculator-draw-prob` renders next-draw improvement `%` + live improving
 *      draws, and clicks a second `calculator-discard-option-*` radio chip to verify
 *      `aria-checked="true"` updates live with zero console or page errors.
 *   2. `DiscardComparisonCard` Next-Draw Odds in `/puzzle`:
 *      opens `/puzzle`, triggers a non-optimal Best-Discard pick, and asserts both
 *      `discard-compare-next-draw-optimal` and `discard-compare-next-draw-chosen`
 *      render percentage odds inside `puzzle-discard-compare` cleanly.
 */

test.describe('Wave 22 features: /calculator what-if draw odds & /puzzle next-draw comparison', () => {
  test('/calculator renders next-draw improvement probability & switches what-if discard radios', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/calculator?h=123m457p89sEWSNFC');

    await expect(page.getByTestId('calculator-mode-discard')).toBeVisible({ timeout: 15_000 });

    const drawProb = page.getByTestId('calculator-draw-prob');
    await expect(drawProb).toBeVisible();
    await expect(drawProb.getByText(/\d+\.\d% · \d+\/\d+/).first()).toBeVisible();

    const discardOptions = page.locator('[data-testid^="calculator-discard-option-"]');
    expect(await discardOptions.count()).toBeGreaterThanOrEqual(2);

    const firstOption = discardOptions.nth(0);
    const secondOption = discardOptions.nth(1);
    await expect(firstOption).toHaveAttribute('aria-checked', 'true');
    await expect(secondOption).toHaveAttribute('aria-checked', 'false');

    await secondOption.click();
    await expect(secondOption).toHaveAttribute('aria-checked', 'true');
    await expect(firstOption).toHaveAttribute('aria-checked', 'false');
    await expect(drawProb.getByText(/\d+\.\d% · \d+\/\d+/).first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('/puzzle DiscardComparisonCard renders next-draw improvement odds for optimal vs chosen', async ({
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

    const handTiles = page.getByTestId('puzzle-hand').getByRole('button');
    await expect(handTiles).toHaveCount(14);

    const compareCard = page.getByTestId('puzzle-discard-compare');
    let foundSuboptimal = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      await handTiles.nth(attempt).click();
      await expect(page.getByTestId('puzzle-result')).toBeVisible();
      if (await compareCard.isVisible().catch(() => false)) {
        foundSuboptimal = true;
        break;
      }
      await page.getByRole('button', { name: 'Next random puzzle' }).click();
      await expect(page.getByTestId('puzzle-result')).not.toBeVisible();
    }

    expect(foundSuboptimal).toBe(true);
    await expect(compareCard).toBeVisible();

    const optimalOdds = compareCard.getByTestId('discard-compare-next-draw-optimal');
    const chosenOdds = compareCard.getByTestId('discard-compare-next-draw-chosen');
    await expect(optimalOdds).toBeVisible();
    await expect(chosenOdds).toBeVisible();
    await expect(optimalOdds).toContainText(/\d+\.\d%/);
    await expect(chosenOdds).toContainText(/\d+\.\d%/);

    expect(errors).toEqual([]);
  });
});
