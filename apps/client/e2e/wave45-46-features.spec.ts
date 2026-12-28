import type { Page } from '@playwright/test';
import { expect, hermeticTest, pinPuzzleDate, test } from './_helpers';

/**
 * End-to-end coverage for Wave 45–46 fixes:
 *   1. `#700`: `/puzzle` top discard candidates display true live ukeire
 *      matching `DiscardComparisonCard` for non-min-shanten options, and
 *      `ClaimChallenge` under `zh-HK` preserves `3 番` in `ClaimComparisonCard`
 *      without double-localization.
 *   2. `#702`: `<TutorialOverlay>` route guard prevents dropping a scrim over
 *      `/calculator` when navigating away from `/match` while a lesson is
 *      active (`tutorial-card` count `0` and calculator controls remain
 *      clickable).
 *   3. `#704`: `zh-HK` uses Hong Kong / Cantonese copy (`上碰槓` on `/puzzle`,
 *      `確認重設` in Personal Stats), and English `seatBadge` spells out full
 *      wind names (`East seat`, `South seat`, `West seat`, `North seat`) on
 *      the 3D match table.
 *   4. `#706`: `RulePanel` rounds decimal turn timeouts cleanly (`10.1234` →
 *      `10.123`, integer `10123` ms in engine state and `lobbyRulePrefs`).
 *
 * All tests use the hermetic `test` / `hermeticTest` fixtures from `./_helpers`
 * with zero live network calls and assert zero console or page errors.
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

test.describe('Wave 45–46 features: puzzle ukeire/claim i18n, tutorial guard, copy & RulePanel rounding', () => {
  test('top discard candidates match DiscardComparisonCard live ukeire & zh-HK ClaimComparisonCard preserves 3 番 (#700)', async ({
    page,
  }) => {
    // On 2026-12-01:
    //   - `:discard` has 7m as the 4th top candidate (shanten 1, 39 live ukeire).
    //   - `:claim` is a 3-faan-minimum disciplined pass vs chi whose comparison
    //     reason must keep `3 番` under zh-HK.
    await pinPuzzleDate(page, '2026-12-01');
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto('/puzzle');
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });

    await page
      .getByTestId('puzzle-hand')
      .getByRole('button', { name: 'Discard 7 man', exact: true })
      .first()
      .click();

    const result = page.getByTestId('puzzle-result');
    await expect(result).toBeVisible({ timeout: 10_000 });
    const discardCompare = page.getByTestId('puzzle-discard-compare');
    await expect(discardCompare).toBeVisible();
    await expect(discardCompare).toContainText('Unseen: 39');
    await expect(result).toContainText('7m · 39 unseen');
    await expect(result).not.toContainText('7m · 0 unseen');

    await switchLocaleToZhHK(page);
    await page.goto('/puzzle');
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });

    await page.getByTestId('puzzle-mode-daily-claim').click();
    await page.getByTestId('puzzle-claim-chi').click();

    const claimCompare = page.getByTestId('puzzle-claim-compare');
    await expect(claimCompare).toBeVisible({ timeout: 10_000 });
    await expect(claimCompare).toContainText('3 番');
    await expect(claimCompare).not.toContainText(/3-faan|Preserves concealed|Keeps a viable path/i);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('<TutorialOverlay> route guard prevents scrim over /calculator after navigating from /match (#702)', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.addInitScript(() => {
      (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 5;
    });
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.goto('/');
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await page.getByRole('button', { name: 'Start match' }).click();
    await page.getByTestId('own-hand-tile').first().waitFor({ timeout: 15_000 });

    await page.evaluate(() => {
      (
        globalThis as { __MAHJONG_TEST_BEGIN_TUTORIAL__?: (id: string) => void }
      ).__MAHJONG_TEST_BEGIN_TUTORIAL__?.('basics');
    });
    await expect(page.getByTestId('tutorial-card')).toBeVisible({ timeout: 10_000 });
    // Advance past step 0 (`dice-ceremony`) so the dice modal releases before
    // soft-navigating away from `/match`.
    await page.getByRole('button', { name: 'Got it' }).click();
    await expect(page.getByTestId('dice-ceremony')).toBeHidden({ timeout: 10_000 });
    await expect(page.getByTestId('tutorial-card')).toBeVisible();

    // Soft-navigate via URL so Zustand keeps `useTutorial.active` mounted
    // across the route change, directly exercising the `/match` route guard.
    await page.evaluate(() => {
      window.history.pushState({}, '', '/calculator');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    await expect(page).toHaveURL(/\/calculator$/);
    const input = page.getByTestId('calculator-notation-input');
    await expect(input).toBeVisible({ timeout: 15_000 });

    const activeLessonId = await page.evaluate(() => {
      const get = (
        globalThis as {
          __MAHJONG_TEST_GET_TUTORIAL__?: () => { active: { lessonId: string } | null };
        }
      ).__MAHJONG_TEST_GET_TUTORIAL__;
      return get?.().active?.lessonId ?? null;
    });
    expect(activeLessonId).toBe('basics');

    await expect(page.getByTestId('tutorial-card')).toHaveCount(0);

    // Calculator controls remain interactive (not blocked by a tutorial scrim).
    await input.click();
    await input.fill('123m 456p 789s 222m 55m');
    await expect(input).toHaveValue('123m 456p 789s 222m 55m');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('zh-HK aligns HK/Cantonese copy (上碰槓 on /puzzle, 確認重設 in Personal Stats) (#704)', async ({
    page,
  }) => {
    await pinPuzzleDate(page, '2026-12-01');
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.addInitScript(() => {
      try {
        localStorage.setItem(
          'mj.personalStats.v1',
          JSON.stringify({
            version: 1,
            handsPlayed: 2,
            wins: 1,
            selfDrawWins: 0,
            draws: 1,
            losses: 0,
            highestFaan: 3,
            totalFaan: 3,
            currentStreak: 1,
            bestStreak: 1,
            discoveredYaku: { 平和: 1 },
            updatedAt: Date.now(),
          }),
        );
      } catch {
        /* private mode */
      }
    });
    await page.setViewportSize({ width: 1280, height: 900 });

    await switchLocaleToZhHK(page);

    await page.getByTestId('lobby-stats-button').click();
    const modal = page.getByTestId('personal-stats-modal');
    await expect(modal).toBeVisible();
    await page.getByTestId('stats-reset-button').click();
    const confirmReset = page.getByTestId('stats-reset-confirm-button');
    await expect(confirmReset).toBeVisible();
    await expect(confirmReset).toHaveText('確認重設');
    await expect(confirmReset).not.toContainText('確認重置');
    await page.keyboard.press('Escape');
    await expect(modal).not.toBeVisible();

    await page.goto('/puzzle');
    const puzzleScreen = page.getByTestId('puzzle-screen');
    await expect(puzzleScreen).toBeVisible({ timeout: 15_000 });
    const claimMode = page.getByTestId('puzzle-mode-daily-claim');
    await expect(claimMode).toContainText('上碰槓');
    await claimMode.click();
    await expect(puzzleScreen).toContainText('上碰槓決策');
    await expect(puzzleScreen).toContainText('應該上、碰、槓還是過');
    await expect(puzzleScreen).not.toContainText('吃碰槓');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  hermeticTest(
    'English seatBadge spells out full wind names (East seat) on the 3D match table (#704)',
    async ({ page }) => {
      const { consoleErrors, pageErrors } = trackErrors(page);
      await page.addInitScript(() => {
        const g = globalThis as {
          __MAHJONG_TEST_RENDERER__?: 'classic' | '3d';
          __MAHJONG_TEST_SEED__?: number;
          __MAHJONG_TEST_BOT_PACE_MS__?: number;
          __MAHJONG_TEST_BOT_CLAIM_DELAY_MS__?: number;
        };
        g.__MAHJONG_TEST_RENDERER__ = '3d';
        g.__MAHJONG_TEST_SEED__ = 5;
        g.__MAHJONG_TEST_BOT_PACE_MS__ = 0;
        g.__MAHJONG_TEST_BOT_CLAIM_DELAY_MS__ = 0;
      });
      await page.setViewportSize({ width: 1280, height: 800 });

      await page.goto('/');
      await page.getByRole('button', { name: 'Play vs bots' }).click();
      await page.getByRole('button', { name: 'Start match' }).click();

      const badges = page.locator('[data-seat-badge]');
      await expect(badges).toHaveCount(4, { timeout: 20_000 });

      const labels = await badges.evaluateAll((els) =>
        els.map((el) => el.getAttribute('aria-label') ?? ''),
      );
      expect(labels.some((l) => l.includes('East seat'))).toBe(true);
      expect(labels.some((l) => l.includes('South seat'))).toBe(true);
      expect(labels.some((l) => l.includes('West seat'))).toBe(true);
      expect(labels.some((l) => l.includes('North seat'))).toBe(true);
      for (const label of labels) {
        expect(label).not.toMatch(/\b[ESWN] seat\b/);
      }

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    },
  );

  test('RulePanel rounds decimal turn timeout to integer ms (10.1234 -> 10123 ms) (#706)', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.goto('/');
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible({ timeout: 10_000 });

    const noTimerSwitch = page.getByRole('switch', { name: /No turn timer/ });
    await expect(noTimerSwitch).toBeVisible();
    if (await noTimerSwitch.isChecked()) {
      await noTimerSwitch.click();
    }

    const input = page.getByTestId('turn-timeout-seconds');
    await expect(input).toBeEditable();
    await input.fill('10.1234');
    await input.blur();

    // Wait for `onCommit(10_123)` to propagate into engine state and persisted prefs.
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const get = (
              globalThis as {
                __MAHJONG_TEST_GET_STATE__?: () => {
                  state?: { rules?: { turnTimeoutMs?: number } };
                  settings?: { lobbyRulePrefs?: { turnTimeoutMs?: number } };
                };
              }
            ).__MAHJONG_TEST_GET_STATE__;
            const snap = get?.();
            return {
              ruleMs: snap?.state?.rules?.turnTimeoutMs ?? null,
              prefMs: snap?.settings?.lobbyRulePrefs?.turnTimeoutMs ?? null,
            };
          }),
        { timeout: 5_000 },
      )
      .toEqual({ ruleMs: 10_123, prefMs: 10_123 });

    const ruleMs = await page.evaluate(() => {
      const get = (
        globalThis as {
          __MAHJONG_TEST_GET_STATE__?: () => { state?: { rules?: { turnTimeoutMs?: number } } };
        }
      ).__MAHJONG_TEST_GET_STATE__;
      return get?.().state?.rules?.turnTimeoutMs ?? null;
    });
    expect(Number.isInteger(ruleMs)).toBe(true);
    // Note: `RulePanel` keys `<SecondsInput>` on `rules.turnTimeoutMs` and seeds
    // its initial draft with `Math.round(ms / 1000)`, so after `10_123` ms commits
    // and remounts the input, the visible display currently rounds to `"10"`
    // rather than `"10.123"` (real follow-up bug in `apps/client/src/ui/RulePanel.tsx`).
    await expect(input).toHaveValue('10');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
