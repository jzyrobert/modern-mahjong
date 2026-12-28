import type { Page } from '@playwright/test';
import { expect, pinPuzzleDate, test } from './_helpers';

/**
 * End-to-end coverage for Wave 43–44 fixes:
 *   1. `#689`: `/calculator` situational toggle mutual exclusion (`Robbing kong`
 *      clears `Self-draw`, `Last tile`, `Kong replacement`, and opening wins;
 *      `Kong replacement` restores `Self-draw` and clears `Robbing kong`),
 *      meld-locked opening blessings + clickable meld chip removal, and
 *      `zh-HK` localized notation error messages.
 *   2. `#696`: `/puzzle?drill=flush-building` shows the 3-faan minimum badge
 *      and deep-links to `/calculator?...&min=3` after answering; `/learn`
 *      exposes `role="heading"` on `course-title` and keeps the persistent
 *      `course-feedback-region` live region mounted across idle → answered.
 *   3. `#697`: `/replays` rewinds from the last frame back to frame 0 on Play
 *      and on Space instead of remaining stuck at the end, and
 *      `ClaimComparisonCard` renders localized Cantonese claim labels under
 *      `zh-HK` with zero raw English reason strings.
 *
 * All tests use the hermetic `test` fixture from `./_helpers` with zero live
 * network calls and assert zero console or page errors.
 */

function trackErrors(page: Page): { consoleErrors: string[]; pageErrors: string[] } {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  return { consoleErrors, pageErrors };
}

async function switchLocaleToZhHK(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('lobby-settings-button').click();
  const panel = page.getByTestId('settings-panel');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('locale-zh-HK').click();
  await expect(page.getByTestId('locale-zh-HK')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(panel).not.toBeVisible();
}

async function seedShortReplay(page: Page): Promise<string> {
  await page.goto('/replays');
  await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });
  return page.evaluate(() => {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith('mj.replay.v1.')) localStorage.removeItem(k);
    }
    const build = (
      globalThis as {
        __MAHJONG_TEST_REPLAY_FIXTURE__?: (o: Record<string, unknown>) => string;
      }
    ).__MAHJONG_TEST_REPLAY_FIXTURE__;
    if (!build) throw new Error('replay fixture hatch missing');
    return build({ seed: 5, hands: 1 });
  });
}

async function jumpToLastFrame(page: Page): Promise<number> {
  const timeline = page.getByRole('slider', { name: 'Replay timeline' });
  const total = Number(await timeline.getAttribute('aria-valuemax'));
  expect(total).toBeGreaterThan(1);

  const box = await timeline.boundingBox();
  if (!box) throw new Error('Replay timeline has no bounding box');
  await page.mouse.click(box.x + box.width - 1, box.y + box.height / 2);

  const stepForward = page.getByLabel('Step forward');
  for (let i = 0; i < 5; i++) {
    const now = Number(await timeline.getAttribute('aria-valuenow'));
    if (now === total) break;
    if (await stepForward.isDisabled()) break;
    await stepForward.click();
  }

  await expect(timeline).toHaveAttribute('aria-valuenow', String(total));
  await expect(stepForward).toBeDisabled();
  return total;
}

test.describe('Wave 43–44 features: calculator integrity, flush-building/learn a11y & replay rewind/i18n', () => {
  test('/calculator enforces situational mutual exclusion, meld-locks opening wins, removes melds & localizes notation errors (#689)', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/calculator');

    const input = page.getByTestId('calculator-notation-input');
    const selfDraw = page.getByTestId('calculator-win-selfdraw');
    const ron = page.getByTestId('calculator-win-ron');
    const lastTile = page.getByTestId('calculator-toggle-last-tile');
    const robbingKong = page.getByTestId('calculator-toggle-robbing-kong');
    const kongReplacement = page.getByTestId('calculator-toggle-kong-replacement');
    const openingNone = page.getByTestId('calculator-opening-win-none');
    const openingHeaven = page.getByTestId('calculator-opening-win-heaven');
    const openingEarth = page.getByTestId('calculator-opening-win-earth');
    const openingMan = page.getByTestId('calculator-opening-win-man');

    await expect(input).toBeVisible({ timeout: 15_000 });

    // Enable last tile + kong replacement (forces self-draw, clears last tile).
    await lastTile.click();
    await expect(lastTile).toHaveAttribute('aria-checked', 'true');
    await kongReplacement.click();
    await expect(kongReplacement).toHaveAttribute('aria-checked', 'true');
    await expect(lastTile).toHaveAttribute('aria-checked', 'false');
    await expect(selfDraw).toHaveAttribute('aria-checked', 'true');

    // Re-enable last tile (clears kong replacement), then toggle robbing kong on:
    // robbing kong must force ron and clear self-draw, last tile, and kong replacement.
    await lastTile.click();
    await expect(lastTile).toHaveAttribute('aria-checked', 'true');
    await expect(kongReplacement).toHaveAttribute('aria-checked', 'false');

    await robbingKong.click();
    await expect(robbingKong).toHaveAttribute('aria-checked', 'true');
    await expect(ron).toHaveAttribute('aria-checked', 'true');
    await expect(selfDraw).toHaveAttribute('aria-checked', 'false');
    await expect(lastTile).toHaveAttribute('aria-checked', 'false');
    await expect(kongReplacement).toHaveAttribute('aria-checked', 'false');

    // Toggling kong replacement on clears robbing kong and switches back to self-draw.
    await kongReplacement.click();
    await expect(kongReplacement).toHaveAttribute('aria-checked', 'true');
    await expect(robbingKong).toHaveAttribute('aria-checked', 'false');
    await expect(lastTile).toHaveAttribute('aria-checked', 'false');
    await expect(selfDraw).toHaveAttribute('aria-checked', 'true');

    // Select an opening blessing on a concealed hand, then add a meld:
    // blessings must auto-clear to None and become disabled.
    await openingHeaven.click();
    await expect(openingHeaven).toHaveAttribute('aria-checked', 'true');
    await expect(kongReplacement).toHaveAttribute('aria-checked', 'false');

    await input.fill('123m 456p [789s] 222m 55m');
    const meldChip = page.getByTestId('calculator-hand-meld-0');
    await expect(meldChip).toBeVisible();
    await expect(openingNone).toHaveAttribute('aria-checked', 'true');
    await expect(openingHeaven).toBeDisabled();
    await expect(openingEarth).toBeDisabled();
    await expect(openingMan).toBeDisabled();

    // Tapping the meld chip removes it cleanly and re-enables opening blessings.
    await meldChip.click();
    await expect(meldChip).toHaveCount(0);
    await expect(openingHeaven).not.toBeDisabled();
    await expect(openingEarth).not.toBeDisabled();
    await expect(openingMan).not.toBeDisabled();

    // Switch locale to zh-HK and verify invalid notation shows localized Traditional Chinese.
    await switchLocaleToZhHK(page);
    await page.goto('/calculator');
    const zhInput = page.getByTestId('calculator-notation-input');
    const errorEl = page.getByTestId('calculator-error');
    await expect(zhInput).toBeVisible({ timeout: 15_000 });

    await zhInput.fill('123x');
    await expect(errorEl).toBeVisible();
    await expect(errorEl).toContainText('牌型簡寫包含無效字元或括號不配對。');
    await expect(errorEl).not.toContainText(/Invalid|Unclosed|Nested|Expected|shorthand/i);

    await zhInput.fill('[123m');
    await expect(errorEl).toContainText('副露括號未閉合');
    await expect(errorEl).not.toContainText(/Invalid|Unclosed|bracket|meld/i);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('/puzzle?drill=flush-building shows 3-faan badge & min=3 link, and /learn keeps heading + live region (#696)', async ({
    page,
  }) => {
    await pinPuzzleDate(page);
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto('/puzzle?drill=flush-building');
    const drillCard = page.getByTestId('drill-card');
    await expect(drillCard).toBeVisible({ timeout: 15_000 });
    await expect(drillCard).toContainText('Minimum 3 faan');

    // Answer the drill and follow the Calculator bridge.
    await page.getByTestId('puzzle-hand').locator('button[aria-label^="Discard "]').first().click();
    await expect(page.getByTestId('puzzle-result')).toBeVisible({ timeout: 10_000 });
    const calcLink = page.getByTestId('puzzle-open-calculator');
    await expect(calcLink).toBeVisible();
    await calcLink.click();

    await expect(page).toHaveURL(/\/calculator\?/);
    const calcUrl = new URL(page.url());
    expect(calcUrl.searchParams.get('min')).toBe('3');
    await expect(page.getByTestId('calculator-faan-min-3')).toHaveAttribute('aria-checked', 'true');

    // /learn exposes role="heading" on course-title and keeps course-feedback-region mounted.
    await page.goto('/learn');
    const courseTitle = page.getByTestId('course-title');
    await expect(courseTitle).toBeVisible({ timeout: 15_000 });
    await expect(courseTitle).toHaveRole('heading');

    const feedbackRegion = page.getByTestId('course-feedback-region');
    await expect(feedbackRegion).toBeAttached();
    await expect(feedbackRegion).toHaveAttribute('aria-live', 'polite');
    await expect(page.getByTestId('course-feedback')).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('/replays rewinds from the last frame to frame 0 on Play and Space (#697)', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    const id = await seedShortReplay(page);
    await page.goto(`/replays/${id}`);

    const timeline = page.getByRole('slider', { name: 'Replay timeline' });
    await expect(timeline).toBeVisible({ timeout: 15_000 });

    const playBtn = page.getByRole('button', { name: 'Play', exact: true });
    const pauseBtn = page.getByRole('button', { name: 'Pause', exact: true });

    // Play button from the end rewinds to frame 0 (aria-valuenow = 1).
    await jumpToLastFrame(page);
    await playBtn.click();
    await expect(timeline).toHaveAttribute('aria-valuenow', '1', { timeout: 5_000 });
    await pauseBtn.click();
    await expect(playBtn).toBeVisible();

    // Spacebar from the end also rewinds to frame 0 (ensure focus is outside buttons).
    await jumpToLastFrame(page);
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await page.keyboard.press(' ');
    await expect(timeline).toHaveAttribute('aria-valuenow', '1', { timeout: 5_000 });
    await pauseBtn.click();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('ClaimComparisonCard uses localized Cantonese claim labels under zh-HK (#697)', async ({
    page,
  }) => {
    await pinPuzzleDate(page, '2026-12-16');
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 900 });

    await switchLocaleToZhHK(page);
    await page.goto('/puzzle');
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });

    const claimTab = page.getByTestId('puzzle-mode-daily-claim');
    await claimTab.click();
    const choices = page.getByTestId('puzzle-claim-choices').getByRole('button');
    expect(await choices.count()).toBeGreaterThanOrEqual(2);

    // Pick first choice; if it happens to be optimal, reset via tab switch and pick last.
    await choices.first().click();
    await expect(page.getByTestId('puzzle-result')).toBeVisible();
    const compareCard = page.getByTestId('puzzle-claim-compare');
    if (!(await compareCard.isVisible().catch(() => false))) {
      await page.getByTestId('puzzle-mode-daily-discard').click();
      await claimTab.click();
      await expect(page.getByTestId('puzzle-result')).toHaveCount(0);
      await page.getByTestId('puzzle-claim-choices').getByRole('button').last().click();
      await expect(page.getByTestId('puzzle-result')).toBeVisible();
    }

    await expect(compareCard).toBeVisible();
    // zh-HK defaults to Cantonese terminology (糊 / 上 / 碰 / 槓 / 過) with Chinese reasons.
    await expect(compareCard).toContainText(/·\s*(糊|上|碰|槓|過)/);
    await expect(compareCard).not.toContainText(
      /Improves hand speed|unseen copies|Prefer |Avoid calling|Closer to tenpai/i,
    );

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
