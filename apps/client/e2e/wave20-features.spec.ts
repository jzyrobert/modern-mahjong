import { readFileSync } from 'node:fs';
import { expect, test } from './_helpers';

/**
 * End-to-end coverage for Wave 20 user-facing features (PR #530):
 *   1. One-Tap Local Replay `.json` Blob Download (`exportFile.ts` / `ReplayLibrary.tsx`):
 *      seeds a deterministic replay in `/replays`, clicks `download-local-replay`,
 *      captures `page.waitForEvent('download')`, and verifies the filename matches
 *      `mahjong-replay-*.json` and parses as a valid version-1 replay envelope with `frames`.
 *   2. Replay Danger Card + Opponent Tenpai Pressure Meters (`ReplayDangerCard.tsx`):
 *      opens a seeded 2-hand replay in `/replays`, toggles `toggle-replay-danger`,
 *      scrubs through mid/late hand positions on the timeline, verifies
 *      `replay-danger-overlay` renders cleanly (and validates `replay-opponent-threats`
 *      pressure meters whenever an opponent reaches elevated/critical pressure)
 *      with zero console or page errors.
 */

test.describe('Wave 20 features: local replay .json download & opponent pressure danger card', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        if (!sessionStorage.getItem('mj.e2e.w20.cleared')) {
          for (let i = localStorage.length - 1; i >= 0; i--) {
            const k = localStorage.key(i);
            if (k?.startsWith('mj.replay.v1.')) localStorage.removeItem(k);
          }
          sessionStorage.setItem('mj.e2e.w20.cleared', '1');
        }
      } catch {
        /* private mode */
      }
    });
  });

  test('local replay .json Blob download produces valid mahjong-replay-*.json envelope', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/replays');
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });

    // Seed deterministic replay fixture and reload so ReplayLibrary renders the row.
    await page.evaluate(() => {
      const build = (
        globalThis as {
          __MAHJONG_TEST_REPLAY_FIXTURE__?: (o: Record<string, unknown>) => string;
        }
      ).__MAHJONG_TEST_REPLAY_FIXTURE__;
      if (!build) throw new Error('replay fixture hatch missing');
      build({ seed: 5, hands: 1 });
    });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });

    const downloadBtn = page.getByTestId('download-local-replay').first();
    await expect(downloadBtn).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await downloadBtn.click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toMatch(/^mahjong-replay-[A-Za-z0-9_-]+\.json$/);
    const filePath = await download.path();
    expect(filePath).toBeTruthy();

    const raw = readFileSync(filePath!, 'utf-8');
    const parsed = JSON.parse(raw) as {
      version?: number;
      record?: { header?: { id?: string }; frames?: unknown[] };
    };
    expect(parsed.version).toBe(1);
    expect(parsed.record?.header?.id).toBe('replay-fixture-5');
    expect(Array.isArray(parsed.record?.frames)).toBe(true);
    expect(parsed.record?.frames?.length ?? 0).toBeGreaterThan(0);

    expect(errors).toEqual([]);
  });

  test('replay danger card & opponent tenpai pressure meters render cleanly across mid-hand scrub', async ({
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

    await page.evaluate(() => {
      const build = (
        globalThis as {
          __MAHJONG_TEST_REPLAY_FIXTURE__?: (o: Record<string, unknown>) => string;
        }
      ).__MAHJONG_TEST_REPLAY_FIXTURE__;
      if (!build) throw new Error('replay fixture hatch missing');
      build({ seed: 5, hands: 2 });
    });

    await page.goto('/replays/replay-fixture-5');
    const timeline = page.getByLabel('Replay timeline');
    await expect(timeline).toBeVisible({ timeout: 15_000 });

    const dangerToggle = page.getByTestId('toggle-replay-danger');
    const overlay = page.getByTestId('replay-danger-overlay');
    await expect(dangerToggle).toHaveAttribute('aria-checked', 'false');

    await dangerToggle.click();
    await expect(dangerToggle).toHaveAttribute('aria-checked', 'true');
    await expect(overlay).toBeVisible();
    await expect(overlay.getByText('Danger map', { exact: true })).toBeVisible();

    // Scrub across mid/late positions on the timeline where exposed melds & low-wall pressure develop.
    const box = await timeline.boundingBox();
    if (!box) throw new Error('Replay timeline has no bounding box');
    for (const frac of [0.35, 0.55, 0.78]) {
      await page.mouse.click(box.x + box.width * frac, box.y + box.height / 2);
      await page.waitForTimeout(120);
      await expect(overlay).toBeVisible();
      const threats = page.getByTestId('replay-opponent-threats');
      if (await threats.isVisible().catch(() => false)) {
        await expect(threats.getByText('Opponent pressure', { exact: true })).toBeVisible();
        await expect(threats.getByText(/\d+% tenpai/).first()).toBeVisible();
      }
    }

    await dangerToggle.click();
    await expect(dangerToggle).toHaveAttribute('aria-checked', 'false');
    await expect(overlay).not.toBeVisible();

    expect(errors).toEqual([]);
  });
});
