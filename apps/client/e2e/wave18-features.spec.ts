import { expect, test } from './_helpers';
import {
  buildSampleReplayAndOpenPlayer,
  setupReplayPage,
  stepReplayForward,
} from './_helpers-replay';

/**
 * End-to-end coverage for Wave 18 user-facing features (PR #521):
 *   1. Shareable `/calculator?h=...` deep links with `+ <tile>` winning tile:
 *      opens `/calculator?h=123m456p789sEEZZ%2BZ&selfDraw=1`, verifies the
 *      hydrated winning hand renders the `+ <tile>` badge, faan total, yaku
 *      breakdown (`自摸`, `三元牌`), and clickable `calculator-copy-link` button
 *      with zero console or page errors.
 *   2. `"Open in Calculator"` bridge from Replay Review:
 *      opens a seeded replay in `/replays`, opens `ReplayAnalysisPanel`, clicks
 *      `open-in-calculator`, and verifies navigation to `/calculator?h=...`
 *      with live evaluation rendered cleanly.
 *   3. Instant Scoring Rules Search (`ScoringRulesSheet`):
 *      opens `Scoring rules` inside a solo match, filters by `"三元"`, `"flush"`,
 *      and `"一條龍"`, and toggles `scoring-rules-extended-toggle` (`aria-checked`)
 *      to verify extended HK yaku filtering with zero console or page errors.
 */

const TEST_SEED = 5;

test.describe('Wave 18 features: /calculator deep links, Open in Calculator & Scoring Rules search', () => {
  test('shareable /calculator?h=... deep link hydrates + <tile> win & copy-link action', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/calculator?h=123m456p789sEEZZ%2BZ&selfDraw=1');

    const notationInput = page.getByTestId('calculator-notation-input');
    await expect(notationInput).toBeVisible({ timeout: 15_000 });
    await expect(notationInput).toHaveValue(/\+/);

    // Highlighted winning tile parsed from `+Z` renders cleanly.
    await expect(page.getByTestId('calculator-winning-tile')).toBeVisible();

    // Hydrated winning evaluation renders faan total & yaku breakdown.
    const winResult = page.getByTestId('calculator-mode-win');
    await expect(winResult).toBeVisible();
    await expect(winResult.getByText('Winning hand', { exact: true })).toBeVisible();
    await expect(winResult.getByText(/^\d+ faan$/).first()).toBeVisible();
    await expect(winResult.getByText(/自摸/).first()).toBeVisible();
    await expect(winResult.getByText(/三元牌/).first()).toBeVisible();

    // This is the allowed branch. The palette spec covers a rejected write.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const copyLink = page.getByTestId('calculator-copy-link');
    await expect(copyLink).toBeVisible();
    await expect(copyLink).toBeEnabled();
    await copyLink.click();
    await expect(copyLink).toContainText(/copied/i);
    const shared = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    expect(shared.pathname).toBe('/calculator');
    expect(shared.searchParams.get('h')?.replace(/\s/g, '')).toBe('123m456p789sEEZZ+Z');

    expect(errors).toEqual([]);
  });

  test('"Open in Calculator" bridge from Replay Review navigates to /calculator?h=...', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await setupReplayPage(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await buildSampleReplayAndOpenPlayer(page);
    await stepReplayForward(page, 2);

    await page.getByTestId('replay-review').click();
    const reviewPanel = page.getByTestId('replay-analysis-panel');
    await expect(reviewPanel).toBeVisible();

    const openInCalc = page.getByTestId('open-in-calculator');
    await expect(openInCalc).toBeVisible();
    await openInCalc.click();

    await expect(page).toHaveURL(/\/calculator\?h=/);
    const notationInput = page.getByTestId('calculator-notation-input');
    await expect(notationInput).toBeVisible({ timeout: 15_000 });
    await expect(notationInput).not.toHaveValue('');

    // Live evaluation panel renders waiting, discard, or winning state cleanly.
    await expect(
      page
        .getByTestId('calculator-result')
        .locator(
          '[data-testid="calculator-mode-waiting"], [data-testid="calculator-mode-discard"], [data-testid="calculator-mode-win"]',
        )
        .first(),
    ).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('ScoringRulesSheet: search ("三元" / "flush" / "一條龍") & Extended HK patterns toggle', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.addInitScript((seed) => {
      (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = seed;
    }, TEST_SEED);

    await page.route('**/lobbies/summary', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          openLobbies: 0,
          activeMatches: 0,
          totalPlayers: 0,
          totalViewers: 0,
        }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await page.getByRole('button', { name: 'Start match' }).click();

    // Wait for the opening dice ceremony to auto-dismiss before opening the match menu.
    await page.waitForTimeout(4500);
    await page.getByLabel('Open menu').click();
    await page.getByRole('button', { name: 'Scoring rules' }).click();

    const sheet = page.getByTestId('scoring-rules-body');
    await expect(sheet).toBeVisible();

    const searchInput = page.getByTestId('scoring-rules-search');
    const extendedToggle = page.getByTestId('scoring-rules-extended-toggle');
    await expect(searchInput).toBeVisible();
    await expect(extendedToggle).toHaveAttribute('aria-checked', 'true');

    // Search Chinese dragon patterns ("三元").
    await searchInput.fill('三元');
    await expect(sheet.getByText('小三元', { exact: true }).first()).toBeVisible();
    await expect(sheet.getByText('大三元', { exact: true }).first()).toBeVisible();
    await expect(sheet.getByText('清一色', { exact: true })).toHaveCount(0);

    const honors = page.getByTestId('scoring-cat-honors');
    await expect(honors).toHaveAttribute('aria-expanded', 'true');
    await honors.click();
    await expect(honors).toHaveAttribute('aria-expanded', 'false');
    await expect(sheet.getByText('大三元', { exact: true })).toHaveCount(0);
    await searchInput.fill('大三元');
    await expect(honors).toHaveAttribute('aria-expanded', 'true');
    await expect(sheet.getByText('大三元', { exact: true }).first()).toBeVisible();

    // Search English flush patterns ("flush").
    await searchInput.fill('flush');
    await expect(sheet.getByText('清一色', { exact: true }).first()).toBeVisible();
    await expect(sheet.getByText('混一色', { exact: true }).first()).toBeVisible();
    await expect(sheet.getByText('大三元', { exact: true })).toHaveCount(0);

    // Search an extended HK yaku ("一條龍") and verify Extended toggle hides/shows it.
    await searchInput.fill('一條龍');
    await expect(sheet.getByText('一條龍', { exact: true }).first()).toBeVisible();
    await expect(page.getByTestId('scoring-rules-empty')).toHaveCount(0);

    await extendedToggle.click();
    await expect(extendedToggle).toHaveAttribute('aria-checked', 'false');
    await expect(sheet.getByText('一條龍', { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('scoring-rules-empty')).toBeVisible();

    await extendedToggle.click();
    await expect(extendedToggle).toHaveAttribute('aria-checked', 'true');
    await expect(sheet.getByText('一條龍', { exact: true }).first()).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(sheet).not.toBeVisible();
    expect(errors).toEqual([]);
  });
});
