import { expect, test } from './_helpers';

/**
 * End-to-end coverage for Wave 19 user-facing features (PR #526):
 *   1. `/calculator` Visual Winning-Hand Decomposition & Shanten Hand Structure:
 *      opens `/calculator?h=123m456p789sEEZZ%2BZ&selfDraw=1`, verifies
 *      `calculator-decomposition` renders grouped runs/triplet + pair cleanly;
 *      clears and enters a 13-tile non-winning hand (`123m457p89sEWSNF`),
 *      verifying `calculator-hand-structure` renders completed sets,
 *      proto-melds, and isolated tiles with zero console or page errors.
 *   2. `/tiles` Instant Scoring Rules Search (`ReferenceScreen.tsx`):
 *      visits `/tiles`, verifies `tiles-scoring-section`, searches `"三元"`
 *      and `"一條龍"`, and toggles `tiles-scoring-extended-toggle` (`aria-checked`)
 *      to verify extended HK yaku filtering with zero console or page errors.
 */

test.describe('Wave 19 features: /calculator decomposition & structure + /tiles scoring search', () => {
  test('/calculator renders winning-hand decomposition and non-winning hand structure', async ({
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

    // Visual winning-hand decomposition renders 3 runs, 1 triplet, and 1 pair.
    const decomposition = page.getByTestId('calculator-decomposition');
    await expect(decomposition).toBeVisible();
    await expect(decomposition.getByText('Grouped winning hand', { exact: true })).toBeVisible();
    await expect(decomposition.getByText('Run', { exact: true })).toHaveCount(3);
    await expect(decomposition.getByText('Triplet', { exact: true })).toHaveCount(1);
    await expect(decomposition.getByText('Pair', { exact: true })).toHaveCount(1);

    // Clear and enter a 13-tile non-winning hand to inspect shanten hand structure.
    await page.getByTestId('calculator-clear').click();
    const notationInput = page.getByTestId('calculator-notation-input');
    await expect(notationInput).toHaveValue('');
    await expect(decomposition).toHaveCount(0);

    await notationInput.fill('123m457p89sEWSNF');
    await expect(page.getByTestId('calculator-mode-waiting')).toBeVisible();

    const structure = page.getByTestId('calculator-hand-structure');
    await expect(structure).toBeVisible();
    await expect(structure.getByText('Hand structure', { exact: true })).toBeVisible();
    await expect(structure.getByText(/^Completed sets \(\d+\)$/)).toBeVisible();
    await expect(structure.getByText(/^Proto-melds \(\d+\)$/)).toBeVisible();
    await expect(structure.getByText(/^Isolated tiles \(\d+\)$/)).toBeVisible();
    await expect(structure.getByText(/(Two-sided|Middle|Edge)/).first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('/tiles scoring patterns search filters 三元 / 一條龍 & Extended HK patterns toggle', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/tiles');

    const section = page.getByTestId('tiles-scoring-section');
    await expect(section).toBeVisible({ timeout: 15_000 });

    const searchInput = page.getByTestId('tiles-scoring-search');
    const extendedToggle = page.getByTestId('tiles-scoring-extended-toggle');
    await expect(searchInput).toBeVisible();
    await expect(extendedToggle).toHaveAttribute('aria-checked', 'false');

    await searchInput.fill('no matches for this');
    await page.getByTestId('tiles-scoring-clear').click();
    await expect(searchInput).toHaveValue('');
    await expect(searchInput).toBeFocused();

    // Filter standard dragon patterns ("三元").
    await searchInput.fill('三元');
    await expect(section.getByText(/小三元/).first()).toBeVisible();
    await expect(section.getByText(/大三元/).first()).toBeVisible();
    await expect(section.getByText(/清一色/)).toHaveCount(0);

    // Filter an extended HK yaku ("一條龍"): hidden while toggle is OFF, shown when ON.
    await searchInput.fill('一條龍');
    await expect(section.getByText(/一條龍/)).toHaveCount(0);
    await expect(
      section.getByText('No scoring patterns match your search.', { exact: true }),
    ).toBeVisible();

    await extendedToggle.click();
    await expect(extendedToggle).toHaveAttribute('aria-checked', 'true');
    await expect(section.getByText(/一條龍/).first()).toBeVisible();
    await expect(
      section.getByText('No scoring patterns match your search.', { exact: true }),
    ).toHaveCount(0);

    await extendedToggle.click();
    await expect(extendedToggle).toHaveAttribute('aria-checked', 'false');
    await expect(section.getByText(/一條龍/)).toHaveCount(0);
    await expect(
      section.getByText('No scoring patterns match your search.', { exact: true }),
    ).toBeVisible();

    expect(errors).toEqual([]);
  });
});
