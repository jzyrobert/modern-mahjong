import { readFileSync } from 'node:fs';
import { expect, test } from './_helpers';

/**
 * End-to-end coverage for Wave 23 user-facing features (PR #541):
 *   1. Full Untrimmed Multi-Hand `.json` Replay Export → Import Round-Trip (`> 512 KiB`):
 *      seeds the deterministic 2-hand replay fixture (`seed: 5, hands: 2`) in `/replays`,
 *      exports via `download-local-replay`, verifies the untrimmed JSON exceeds `512 KiB`,
 *      wipes `localStorage`, imports the exact untrimmed buffer via `import-local-replay-file`
 *      (exercising the raised `8 MiB` cap), and verifies the replay restores cleanly with
 *      zero console or page errors.
 *   2. Interactive Scoring Pattern Explanations (`score-entry-explanation`):
 *      opens `/calculator?h=123m456p789sEEZZ%2BZ&selfDraw=1`, taps a breakdown row
 *      (`calc-score-entry-*`), verifies `aria-expanded="true"` and `score-entry-explanation`
 *      render cleanly, then taps again to collapse with zero console or page errors.
 */

test.describe('Wave 23 features: 8 MiB untrimmed replay round-trip & scoring pattern explanations', () => {
  test('full untrimmed 2-hand replay (>512 KiB) exports and re-imports cleanly via file chooser', async ({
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

    // Seed full 2-hand replay fixture so uncompressed JSON exceeds the old 512 KiB cap.
    await page.evaluate(() => {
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
      build({ seed: 5, hands: 2 });
    });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('download-local-replay').first().click();
    const download = await downloadPromise;
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();

    const replayBuffer = readFileSync(downloadPath!);
    expect(replayBuffer.byteLength).toBeGreaterThan(512 * 1024);

    // Wipe localStorage and reload so the library is empty before re-importing.
    await page.evaluate(() => {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k?.startsWith('mj.replay.v1.')) localStorage.removeItem(k);
      }
    });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('download-local-replay')).toHaveCount(0);

    // Re-import the exact untrimmed >512 KiB buffer via the file picker.
    await page.getByRole('button', { name: 'Import replays' }).first().click();
    const fileImportBtn = page.getByTestId('import-local-replay-file');
    await expect(fileImportBtn).toBeVisible();

    const chooserPromise = page.waitForEvent('filechooser');
    await fileImportBtn.click();
    const chooser = await chooserPromise;
    await chooser.setFiles({
      name: 'mahjong-replay-2hand-full.json',
      mimeType: 'application/json',
      buffer: replayBuffer,
    });

    await expect(fileImportBtn).not.toBeVisible();
    await expect(page.getByTestId('download-local-replay')).toHaveCount(1);
    await expect(page.getByText('SOLO', { exact: true }).first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('/calculator winning breakdown rows toggle interactive scoring pattern explanations', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/calculator?h=123m456p789sEEZZ%2BZ&selfDraw=1');
    await expect(page.getByTestId('calculator-mode-win')).toBeVisible({ timeout: 15_000 });

    // Explanations start collapsed by default.
    const explanation = page.getByTestId('score-entry-explanation');
    await expect(explanation).toHaveCount(0);

    const entryRows = page.locator('[data-testid^="calc-score-entry-"]');
    expect(await entryRows.count()).toBeGreaterThanOrEqual(2);

    const firstRow = entryRows.nth(0);
    await expect(firstRow).toHaveAttribute('aria-expanded', 'false');

    // Expand first breakdown entry and verify explanation drawer renders.
    await firstRow.click();
    await expect(firstRow).toHaveAttribute('aria-expanded', 'true');
    await expect(explanation).toBeVisible();

    // Tapping the same entry collapses it cleanly.
    await firstRow.click();
    await expect(firstRow).toHaveAttribute('aria-expanded', 'false');
    await expect(explanation).toHaveCount(0);

    // Also verify dynamic honor-suffixed rule (`三元牌 Z`) expands cleanly.
    const dragonRow = page.locator('[data-testid^="calc-score-entry-三元牌"]').first();
    await expect(dragonRow).toBeVisible();
    await dragonRow.click();
    await expect(dragonRow).toHaveAttribute('aria-expanded', 'true');
    await expect(explanation).toBeVisible();

    expect(errors).toEqual([]);
  });
});
