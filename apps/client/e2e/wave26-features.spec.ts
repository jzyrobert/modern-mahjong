import { expect, pinPuzzleDate, test } from './_helpers';

/**
 * End-to-end coverage for Wave 26 user-facing features (PR #555):
 *   1. `/calculator` 1-Tile Hand Upgrade Swaps (`calculator-hand-upgrades`):
 *      loads a 13-tile 1-shanten hand (`123m456p789s23pEW`), verifies upgrade
 *      suggestions render, clicks `"Try swap"` (`calculator-apply-upgrade-0`),
 *      and verifies the notation updates and reaches Tenpai (0 shanten).
 *   2. `/calculator` Situational Win Context (`lastTile`, `robbingKong`,
 *      `gangReplacementCount`): toggles situational switches on a winning hand,
 *      verifies faan strictly increases and situational yaku (`海底撈月`,
 *      `槓上開花`, `槓上槓`, `搶槓`) appear, then navigates to & reloads URLs
 *      carrying `&last=1&kong=2` and `&selfDraw=0&rob=1` to confirm state
 *      hydrates cleanly across reloads.
 *   3. `/puzzle` → `/calculator` Situational Deep-Link Parity: opens `/puzzle`
 *      `"Score the Hand!"` practice mode (`puzzle-mode-daily-score` →
 *      `puzzle-section-practice` → `puzzle-mode-practice-score`), grades
 *      the quiz, clicks `"Explore in Calculator"` (`puzzle-open-calculator`),
 *      and verifies `/calculator` opens with the exact matching faan total.
 *   4. `/tiles` → `/calculator` rule examples: "Try in Calculator" on a scoring
 *      rule opens its example hand with the win conditions that earn it.
 */

async function readFaanTotal(
  winLocator: ReturnType<import('@playwright/test').Page['getByTestId']>,
) {
  const pillText = await winLocator
    .getByText(/^\d+ faan$/)
    .first()
    .innerText();
  const match = pillText.match(/^(\d+) faan$/);
  if (!match) throw new Error(`Could not parse faan total from "${pillText}"`);
  return Number(match[1]);
}

test.describe('Wave 26 features: /calculator hand upgrades, situational win toggles & /puzzle deep-link parity', () => {
  test('/calculator 1-tile hand upgrades apply swap cleanly and reach tenpai', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/calculator?h=123m456p789s23pEW');

    const notationInput = page.getByTestId('calculator-notation-input');
    await expect(notationInput).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('calculator-mode-waiting')).toBeVisible();

    const upgradesCard = page.getByTestId('calculator-hand-upgrades');
    await expect(upgradesCard).toBeVisible();

    const beforeNotation = await notationInput.inputValue();
    const applyBtn = page.getByTestId('calculator-apply-upgrade-0');
    await expect(applyBtn).toBeVisible();
    await applyBtn.click();

    await expect(notationInput).not.toHaveValue(beforeNotation);
    await expect(
      page.getByTestId('calculator-mode-waiting').getByText('Tenpai (0 shanten)', { exact: true }),
    ).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('/calculator situational win switches boost faan and hydrate cleanly across reload', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/calculator?h=123m456p789sEEZZ%2BZ&selfDraw=1');

    const winResult = page.getByTestId('calculator-mode-win');
    await expect(winResult).toBeVisible({ timeout: 15_000 });
    const baseFaan = await readFaanTotal(winResult);

    // Toggle Last tile (海底撈月) ON -> faan strictly increases.
    const lastTileSwitch = page.getByTestId('calculator-toggle-last-tile');
    await expect(lastTileSwitch).toHaveAttribute('aria-checked', 'false');
    await lastTileSwitch.click();
    await expect(lastTileSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(winResult.getByText(/海底撈月/).first()).toBeVisible();
    const lastTileFaan = await readFaanTotal(winResult);
    expect(lastTileFaan).toBeGreaterThan(baseFaan);

    // Toggle Kong replacement (槓上開花) ON -> faan increases further, double-kong switch appears.
    const kongSwitch = page.getByTestId('calculator-toggle-kong-replacement');
    await kongSwitch.click();
    await expect(kongSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(winResult.getByText(/槓上開花/).first()).toBeVisible();
    const kongFaan = await readFaanTotal(winResult);
    expect(kongFaan).toBeGreaterThan(lastTileFaan);

    // Toggle Double kong (槓上槓) ON -> faan increases further.
    const doubleKongSwitch = page.getByTestId('calculator-toggle-double-kong');
    await expect(doubleKongSwitch).toBeVisible();
    await doubleKongSwitch.click();
    await expect(doubleKongSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(winResult.getByText(/槓上槓/).first()).toBeVisible();
    const doubleKongFaan = await readFaanTotal(winResult);
    expect(doubleKongFaan).toBeGreaterThan(kongFaan);

    // Toggle Robbing kong (搶槓) ON -> mutually excludes kong replacement & scores 搶槓.
    const robSwitch = page.getByTestId('calculator-toggle-robbing-kong');
    await robSwitch.click();
    await expect(robSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(kongSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(winResult.getByText(/搶槓/).first()).toBeVisible();

    // Hydrate situational query params (&last=1&kong=2) and verify state persists across reload.
    // Note: in HK rules, kong replacement draws from the dead wall so `槓上槓` supersedes `海底撈月`.
    await page.goto('/calculator?h=123m456p789sEEZZ%2BZ&selfDraw=1&last=1&kong=2');
    await expect(winResult).toBeVisible({ timeout: 15_000 });
    await expect(lastTileSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(kongSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(doubleKongSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(winResult.getByText(/槓上槓/).first()).toBeVisible();
    const hydratedFaan = await readFaanTotal(winResult);
    expect(hydratedFaan).toBe(doubleKongFaan);

    await page.reload();
    await expect(winResult).toBeVisible({ timeout: 15_000 });
    await expect(lastTileSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(kongSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(doubleKongSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(winResult.getByText(/槓上槓/).first()).toBeVisible();
    expect(await readFaanTotal(winResult)).toBe(doubleKongFaan);

    // Hydrate last-tile-only query param (&selfDraw=1&last=1) and verify 海底撈月 renders.
    await page.goto('/calculator?h=123m456p789sEEZZ%2BZ&selfDraw=1&last=1');
    await expect(winResult).toBeVisible({ timeout: 15_000 });
    await expect(lastTileSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(winResult.getByText(/海底撈月/).first()).toBeVisible();
    expect(await readFaanTotal(winResult)).toBe(lastTileFaan);

    // Hydrate robbing-kong query param (&selfDraw=0&rob=1) cleanly.
    await page.goto('/calculator?h=123m456p789sEEZZ%2BZ&selfDraw=0&rob=1');
    await expect(winResult).toBeVisible({ timeout: 15_000 });
    await expect(robSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(winResult.getByText(/搶槓/).first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('/puzzle "Score the Hand!" practice mode deep-links to /calculator with exact faan parity', async ({
    page,
  }) => {
    // That day's practice hand scores 27 faan before the quiz's 13-faan limit,
    // so parity only holds when the deep link carries the cap.
    await pinPuzzleDate(page, '2026-12-24');
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/puzzle');
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });

    // Enter scoring directly. Dealing a practice discard first would advance
    // the shared practice sequence past the 27-faan example.
    await page.getByTestId('puzzle-mode-daily-score').click();
    await page.getByTestId('puzzle-section-practice').click();
    await expect(page.getByTestId('puzzle-section-practice')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    const practiceScoreTab = page.getByTestId('puzzle-mode-practice-score');
    await expect(practiceScoreTab).toHaveAttribute('aria-checked', 'true');

    // Grade the practice quiz to reveal ground-truth faan & Explore in Calculator CTA.
    const choices = page.locator('[data-testid^="score-quiz-choice-"]');
    await expect(choices).toHaveCount(4);
    await choices.first().click();

    const result = page.getByTestId('puzzle-result');
    await expect(result).toBeVisible();
    const headlineText = await result
      .getByText(/\d+ faan/)
      .first()
      .innerText();
    const match = headlineText.match(/(\d+) faan/);
    if (!match) throw new Error(`Could not extract expected faan from "${headlineText}"`);
    const expectedFaan = Number(match[1]);

    await page.getByTestId('puzzle-open-calculator').click();
    await expect(page).toHaveURL(/\/calculator\?h=/);

    const winResult = page.getByTestId('calculator-mode-win');
    await expect(winResult).toBeVisible({ timeout: 15_000 });
    expect(await readFaanTotal(winResult)).toBe(expectedFaan);
    await expect(page.getByTestId('calculator-faan-cap-13')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByTestId('calculator-faan-limit')).toHaveText('Limit · 27 before cap');

    // Lifting the cap shows the raw total and drops the explanation.
    await page.getByTestId('calculator-faan-cap-none').click();
    expect(await readFaanTotal(winResult)).toBe(27);
    await expect(page.getByTestId('calculator-faan-limit')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('/tiles "Try in Calculator" opens a rule\'s example hand set up to earn it', async ({
    page,
  }) => {
    await page.goto('/tiles');
    await page.getByTestId('tiles-scoring-search').fill('blessing of earth');
    await page.getByRole('link', { name: 'Try in Calculator: 地糊' }).click();
    await expect(page).toHaveURL(/\/calculator\?h=.*open=earth/);
    const win = page.getByTestId('calculator-mode-win');
    await expect(win.getByTestId('calc-score-entry-地糊')).toBeVisible();
    await expect(page.getByTestId('calculator-opening-win-earth')).toBeChecked();

    // Nobody can win on the last tile and on the opening turns at once.
    await page.getByTestId('calculator-toggle-last-tile').click();
    await expect(page.getByTestId('calculator-opening-win-none')).toBeChecked();
    await expect(win.getByTestId('calc-score-entry-地糊')).toHaveCount(0);
  });
});
