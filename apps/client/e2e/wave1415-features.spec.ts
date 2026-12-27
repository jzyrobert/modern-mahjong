import { expect, test } from './_helpers';
import {
  buildSampleReplayAndOpenPlayer,
  setupReplayPage,
  stepReplayForward,
} from './_helpers-replay';

/**
 * End-to-end coverage for Wave 14–15 user-facing features:
 *   1. Replay Discard Danger Heatmap (`ReplayDangerCard`): toggles
 *      `toggle-replay-danger`, verifies `replay-danger-overlay` renders
 *      with danger assessment sections, and toggles off cleanly.
 *   2. Yaku Path Targets in Solo Practice Coaching (`CoachingHintBar`):
 *      enables `toggle-practice-hints`, starts a seed-pinned solo match,
 *      and verifies `coaching-yaku-targets` renders on the dealer's turn.
 *   3. `/learn` & `/tiles` `zh-HK` Traditional Chinese localization:
 *      switches locale to `zh-HK` in Lobby Settings, visits `/learn` and
 *      `/tiles`, and asserts Traditional Chinese chrome renders cleanly
 *      with zero console or page errors.
 */

// Seed 10 deals seat 0 as dealer (`turn: 0`, `hasDrawn: true`) with a strong
// suit concentration so `suggestYakuTargets(state, 0)` recommends half/full flush.
const TEST_SEED = 10;

test.describe('Wave 14–15 features: danger heatmap, yaku targets & /learn + /tiles i18n', () => {
  test('replay danger heatmap: toggle shows and hides per-frame danger overlay', async ({
    page,
  }) => {
    await setupReplayPage(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await buildSampleReplayAndOpenPlayer(page);
    await stepReplayForward(page, 4);

    const toggle = page.getByTestId('toggle-replay-danger');
    const overlay = page.getByTestId('replay-danger-overlay');

    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(overlay).not.toBeVisible();

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(overlay).toBeVisible();
    await expect(overlay.getByText('Danger map', { exact: true })).toBeVisible();
    await expect(
      overlay
        .getByText(/(Current discard|Highest risk|Safest discards|No active opponent threats)/)
        .first(),
    ).toBeVisible();

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(overlay).not.toBeVisible();
  });

  test('solo practice coaching: renders yaku path targets on human turn', async ({ page }) => {
    await page.addInitScript((seed) => {
      (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = seed;
    }, TEST_SEED);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    await page.getByTestId('lobby-settings-button').click();
    const panel = page.getByTestId('settings-panel');
    await expect(panel).toBeVisible();
    await page.getByTestId('toggle-practice-hints').locator('input[type="checkbox"]').click();
    await page.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();

    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await page.getByRole('button', { name: 'Start match' }).click();

    const hintBar = page.getByTestId('coaching-hint-bar');
    await expect(hintBar).toBeVisible({ timeout: 10_000 });
    const yakuTargets = page.getByTestId('coaching-yaku-targets');
    await expect(yakuTargets).toBeVisible();
    await expect(yakuTargets).toContainText('Aim:');
  });

  test('solo practice coaching: a flush-heavy deal gets an opening plan until the first discard', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 10;
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByTestId('lobby-settings-button').click();
    await page.getByTestId('toggle-practice-hints').locator('input[type="checkbox"]').click();
    await page.getByTestId('locale-zh-HK').click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('settings-panel')).not.toBeVisible();
    await page.getByRole('button', { name: /開始練習|Play vs bots/ }).click();
    await page.getByRole('button', { name: /開始對局|Start match/ }).click();

    const plan = page.getByTestId('coaching-opening-plan');
    await expect(plan).toContainText('想做大牌', { timeout: 10_000 });
    await expect(page.getByTestId('coaching-hint-bar')).toContainText(/打.+，保持 \d 向聽/);
  });

  test('/learn & /tiles render Traditional Chinese (zh-HK) headings with zero errors', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Switch locale to zh-HK from Lobby Settings so localStorage persists it across routes.
    await page.getByTestId('lobby-settings-button').click();
    const panel = page.getByTestId('settings-panel');
    await expect(panel).toBeVisible();
    await page.getByTestId('locale-zh-HK').click();
    await expect(page.getByTestId('locale-zh-HK')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();

    // /learn Traditional Chinese chrome
    await page.goto('/learn');
    await expect(page.getByText('新手入門課程', { exact: true }).first()).toBeVisible();
    const tiles = page.getByTestId('course-tiles');
    await expect(tiles).toHaveText('牌面圖鑑');
    await expect(tiles).toHaveAccessibleName('牌面圖鑑');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(tiles).toHaveText('牌面');
    await expect(tiles).toHaveAccessibleName('牌面');

    // /tiles Traditional Chinese chrome & family headings
    await tiles.click();
    await expect(page).toHaveURL(/\/tiles$/);
    await expect(page.getByText('圖鑑查詢', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('隨身速查卡', { exact: true }).first()).toBeVisible();
    const reference = page.getByRole('main');
    for (const name of ['萬子', '筒子', '索子']) {
      await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
      await expect(reference.getByText(name, { exact: true })).toBeVisible();
    }

    expect(errors).toEqual([]);
  });
});
