import type { GameState } from '@mahjong/game-logic';
import { expect, test } from './_helpers';

/**
 * End-to-end coverage for Wave 34 user-facing features:
 *   1. `zh-HK` default Cantonese claim terminology (PR #647): switching locale
 *      to `zh-HK` auto-selects Cantonese (`上 / 碰 / 槓 / 食糊`), explicitly
 *      choosing Mandarin sets `terminologyOverridden`, and that explicit choice
 *      survives switching `zh-HK` → `en` → `zh-HK` and a full page reload.
 *   2. Active-match leave confirmation (PR #647): starting a solo match from an
 *      idle lobby opens no modal; once an unfinished solo match exists,
 *      starting a new solo match or opening `/?join=ABCDE` opens
 *      `confirm-leave-match-modal` with focus on `"Stay"`, `Escape` and
 *      `"Stay"` preserve the active match, and `"Leave match"` switches cleanly.
 */

test.describe('Wave 34 features: zh-HK Cantonese default & active-match leave confirmation', () => {
  test('zh-HK defaults to Cantonese terminology and preserves explicit Mandarin override across locale switches and reload', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    await page.getByTestId('lobby-settings-button').click();
    const panel = page.getByTestId('settings-panel');
    await expect(panel).toBeVisible();

    // Fresh defaults: English + Mandarin.
    await expect(page.getByTestId('locale-en')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('terminology-mandarin')).toHaveAttribute('aria-checked', 'true');

    // Switching to zh-HK automatically switches un-overridden terminology to Cantonese.
    await page.getByTestId('locale-zh-HK').click();
    await expect(page.getByTestId('locale-zh-HK')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('terminology-cantonese')).toHaveAttribute('aria-checked', 'true');
    await expect(panel).toContainText('上 / 碰 / 槓 / 食糊');

    // Explicit override to Mandarin persists across locale switches and reload.
    await page.getByTestId('terminology-mandarin').click();
    await expect(page.getByTestId('terminology-mandarin')).toHaveAttribute('aria-checked', 'true');

    await page.getByTestId('locale-en').click();
    await expect(page.getByTestId('locale-en')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('terminology-mandarin')).toHaveAttribute('aria-checked', 'true');

    await page.getByTestId('locale-zh-HK').click();
    await expect(page.getByTestId('locale-zh-HK')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('terminology-mandarin')).toHaveAttribute('aria-checked', 'true');

    const storedBeforeReload = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('mj.settings.v1') ?? '{}'),
    );
    expect(storedBeforeReload.locale).toBe('zh-HK');
    expect(storedBeforeReload.terminology).toBe('mandarin');
    expect(storedBeforeReload.terminologyOverridden).toBe(true);

    await page.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();

    await page.reload();
    await page.getByTestId('lobby-settings-button').click();
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('locale-zh-HK')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('terminology-mandarin')).toHaveAttribute('aria-checked', 'true');
    expect(errors).toEqual([]);
  });

  test('active-match leave confirmation protects saved solo match on Play vs bots and ?join= invite links', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.addInitScript(() => {
      (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 5;
    });

    // Keep the invite-room preview fetch offline so `expect(errors)` stays strict.
    await page.route('**/lobbies/ABCDE', async (route) => {
      if (route.request().resourceType() !== 'fetch') {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({
          ok: true,
          lobby: {
            code: 'ABCDE',
            hostName: 'Host',
            humanCount: 1,
            botCount: 0,
            totalSeats: 4,
            isInProgress: false,
            rules: {
              faanMin: 0,
              faanMax: 10,
              allowSevenPairs: true,
              allowThirteenOrphans: true,
              extendedYaku: false,
              payoutMode: 'linear',
              discarderPaysAll: false,
              matchLength: 'endless',
              turnTimeoutMs: 30_000,
              claimWindowMs: 8_000,
            },
            viewers: 0,
            matchLength: 'endless',
            payoutMode: 'linear',
            extendedYaku: false,
          },
        }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    const modal = page.getByTestId('confirm-leave-match-modal');
    const stayBtn = page.getByTestId('confirm-leave-match-stay');
    const confirmBtn = page.getByTestId('confirm-leave-match-confirm');

    // Starting from an idle lobby skips the confirmation modal.
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await expect(modal).toHaveCount(0);
    await page.getByRole('button', { name: 'Start match' }).click();
    await expect(page.getByTestId('own-hand-tile')).toHaveCount(14, { timeout: 15_000 });

    const originalSeed = await page.evaluate(
      () =>
        (
          globalThis as unknown as {
            __MAHJONG_TEST_GET_STATE__: () => { state: GameState };
          }
        ).__MAHJONG_TEST_GET_STATE__().state.seed,
    );

    // Cold-reopen `/` with the unfinished solo match saved.
    await page.goto('/');
    await expect(page.getByTestId('resume-match-button')).toBeVisible({ timeout: 10_000 });

    // Triggering Play vs bots opens ConfirmLeaveMatchModal focused on "Stay".
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await expect(modal).toBeVisible();
    await expect(stayBtn).toBeFocused();
    await expect(stayBtn).toHaveText('Stay');
    await expect(confirmBtn).toHaveText('Leave match');

    // Pressing Escape dismisses and preserves the saved solo match.
    await page.keyboard.press('Escape');
    await expect(modal).not.toBeVisible();
    await expect(page.getByTestId('resume-match-button')).toBeVisible();

    // Clicking "Stay" also dismisses and preserves the saved solo match.
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await expect(modal).toBeVisible();
    await expect(stayBtn).toBeFocused();
    await stayBtn.click();
    await expect(modal).not.toBeVisible();
    await expect(page.getByTestId('resume-match-button')).toBeVisible();

    // Resuming confirms the original unfinished match stayed intact.
    await page.getByTestId('resume-match-button').click();
    await expect(page.getByTestId('own-hand-tile')).toHaveCount(14, { timeout: 15_000 });
    const resumedSeed = await page.evaluate(
      () =>
        (
          globalThis as unknown as {
            __MAHJONG_TEST_GET_STATE__: () => { state: GameState };
          }
        ).__MAHJONG_TEST_GET_STATE__().state.seed,
    );
    expect(resumedSeed).toBe(originalSeed);

    // Opening an invite link (/?join=ABCDE) with a saved match prompts before leaving.
    await page.goto('/?join=ABCDE');
    await expect(modal).toBeVisible({ timeout: 10_000 });
    await expect(stayBtn).toBeFocused();
    await stayBtn.click();
    await expect(modal).not.toBeVisible();
    await expect(page.getByTestId('resume-match-button')).toBeVisible();

    // Reopen `/` and confirm "Leave match" transitions cleanly to a new solo lobby.
    // (Note: clicking Resume match directly while `?join=ABCDE` remains in the URL
    // is currently blocked by `app/index.tsx:30-37` — reported separately.)
    await page.goto('/');
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await expect(modal).toBeVisible();
    await confirmBtn.click();
    await expect(modal).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Start match' })).toBeVisible({
      timeout: 10_000,
    });

    expect(errors).toEqual([]);
  });
});
