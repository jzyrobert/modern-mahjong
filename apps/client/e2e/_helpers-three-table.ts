import type { Page } from '@playwright/test';
import { expect, hermeticTest as test } from './_helpers';

/**
 * Shared setup and helpers for the Three.js in-game table E2E suite
 * (`three-table-{gameplay,layout,zoom}.spec.ts`). Pins the 3D renderer,
 * drives solo matches to the user's first turn, and provides perf /
 * settlement / hit-target helpers. Runs on SwiftShader in CI, so tests
 * gate on device-independent numbers (draw calls / triangles / programs),
 * never on fps.
 */
export const BUDGET = { drawCalls: 40, triangles: 150_000, programs: 12 };

export interface PerfSnapshot {
  drawCalls: number;
  triangles: number;
  peakDrawCalls: number;
  peakTriangles: number;
  programs: number;
  sample: number;
  quality: string;
}

/**
 * The opening-rolls ceremony auto-dismisses after a beat; clicking its
 * hint text races that (the element detaches mid-click and Playwright
 * retries until the test times out), so tap the viewport instead and
 * wait for the overlay to go.
 */
export async function dismissDice(page: Page) {
  const hint = page.getByText('Tap anywhere to dismiss', { exact: true });
  // `isVisible` does not wait; give the modal a moment to mount first.
  await hint.waitFor({ timeout: 6000 }).catch(() => {});
  if (await hint.isVisible().catch(() => false)) {
    const vp = page.viewportSize() ?? { width: 1280, height: 720 };
    await page.mouse.click(vp.width / 2, vp.height / 2);
    await expect(hint).toBeHidden({ timeout: 10_000 });
  }
}

export async function startSolo(page: Page, errors: string[]) {
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Start match' }).click({ timeout: 20_000 });
  await dismissDice(page);
  await expect(page.getByTestId('table-3d')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('own-hand-tile').first()).toBeVisible({ timeout: 20_000 });
}

/**
 * The deal has landed: no tile is in flight (`TableDebugSnapshot.flights`)
 * and the hit-target rects have had a beat to settle. Replaces the fixed
 * 1.5–1.8 s sleeps that a loaded shard outran (round-6: the landscape
 * specs read rects with the dispense still in the air).
 */
export async function waitForDealSettled(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const dbg = (
            globalThis as { __MAHJONG_TABLE_3D_DEBUG__?: () => { flights: number } | null }
          ).__MAHJONG_TABLE_3D_DEBUG__?.();
          return dbg ? dbg.flights : -1;
        }),
      { timeout: 20_000 },
    )
    .toBe(0);
  await page.waitForTimeout(300);
}

/** Wait for the user's draw cue, passing on whatever the bots throw in the meantime. */
export async function waitForDrawCue(page: Page) {
  const pass = page.getByRole('button', { name: 'Pass' });
  await expect(async () => {
    // Dispatched, because at a few fps a real click can outlast its actionability checks.
    if (await pass.isVisible()) await pass.dispatchEvent('click', undefined, { timeout: 1_000 });
    await expect(page.getByTestId('wall-draw-next')).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 60_000 });
}

/**
 * The camera rig has eased to rest since `t0` (page `performance.now()`,
 * taken before the action that moves it): at least one live step after
 * `t0`, then `live === false` (`three/core/sceneRects`). The river zoom is
 * a ~30-unit move; a fixed sleep on a loaded shard reads the hit-target
 * rects with the camera still 5 % short.
 */
export async function waitForCameraSettled(page: Page, t0: number) {
  await expect
    .poll(
      () =>
        page.evaluate((since) => {
          const m = (
            globalThis as {
              __MAHJONG_TEST_CAMERA_MOTION__?: () => { live: boolean; lastLiveAt: number };
            }
          ).__MAHJONG_TEST_CAMERA_MOTION__?.();
          return !!m && !m.live && m.lastLiveAt >= since - 50;
        }, t0),
      { timeout: 20_000 },
    )
    .toBe(true);
}

export async function readPerf(page: Page): Promise<PerfSnapshot> {
  await page.waitForFunction(
    () =>
      ((globalThis as { __MAHJONG_PERF__?: { sample: number } }).__MAHJONG_PERF__?.sample ?? 0) >=
      2,
    null,
    { timeout: 15_000 },
  );
  return page.evaluate(
    () => (globalThis as { __MAHJONG_PERF__?: PerfSnapshot }).__MAHJONG_PERF__ as PerfSnapshot,
  );
}

export type Box = { x: number; y: number; width: number; height: number };
export const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

/** Bounding boxes of the user's projected hand tiles (CSS px). */
export async function handTileBoxes(page: Page): Promise<Box[]> {
  return page.getByTestId('own-hand-tile').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    }),
  );
}

/**
 * Keep a screenshot of the page only when a test fails. Playwright's own
 * `only-on-failure` setting also takes one as each passing test closes, which
 * is slow over the 3D table. Call it at the top of a file whose tests use only
 * the `page` fixture, because it misses any other page.
 */
export function captureTableFailure() {
  test.use({ screenshot: 'off' });

  test.afterEach(async ({ page }, info) => {
    const failed = info.status === 'failed' || info.status === 'timedOut';
    if (!failed || info.status === info.expectedStatus || page.isClosed()) return;
    try {
      const path = info.outputPath('test-failed-1.png');
      await page.screenshot({ path, timeout: 5_000, caret: 'initial' });
      await info.attach('screenshot', { path, contentType: 'image/png' });
    } catch {
      // The test's own error matters more than a missing picture.
    }
  });
}

/**
 * Shared timeout and 3D init-script hooks for every `three-table-*.spec.ts`
 * file. SwiftShader renders the table at a few fps, so actionability waits
 * and bot turns take real wall-clock time on CI shards.
 */
export function setupThreeTableHooks() {
  test.setTimeout(60_000);
  captureTableFailure();

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const g = globalThis as {
        __MAHJONG_TEST_RENDERER__?: '3d' | 'classic';
        __MAHJONG_TEST_SEED__?: number;
        __MAHJONG_TEST_BOT_PACE_MS__?: number;
        __MAHJONG_TEST_BOT_CLAIM_DELAY_MS__?: number;
      };
      g.__MAHJONG_TEST_RENDERER__ = '3d';
      g.__MAHJONG_TEST_SEED__ = 5;
      g.__MAHJONG_TEST_BOT_PACE_MS__ = 0;
      g.__MAHJONG_TEST_BOT_CLAIM_DELAY_MS__ = 0;
    });
  });
}
