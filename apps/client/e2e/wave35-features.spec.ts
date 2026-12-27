import { expect, hermeticTest as test } from './_helpers';

/**
 * End-to-end coverage for Wave 35 fixes:
 *   1. Classic 14-tile hand stays on one single horizontal row on narrow
 *      `<700px` landscape phones (`667×375` and `568×320`) with zero horizontal
 *      overflow or clipping (PR #651).
 *   2. 3D tutorial coach-mark card stays settled (`<= 2px` drift across rAF
 *      frames) after clicking `Restart lesson` on `scoring-intro` (PR #652).
 */

interface TutorialLayoutHook {
  __MAHJONG_TEST_TUTORIAL_LAYOUT__?: {
    revealed?: boolean;
  };
}

test.describe('Wave 35 features: narrow landscape hand fit & tutorial restart stability', () => {
  for (const viewport of [
    { width: 667, height: 375 },
    { width: 568, height: 320 },
  ]) {
    test(`classic 14-tile hand stays on one row at ${viewport.width}×${viewport.height}`, async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      page.on('pageerror', (e) => errors.push(String(e)));

      await page.addInitScript(() => {
        const g = globalThis as {
          __MAHJONG_TEST_RENDERER__?: 'classic' | '3d';
          __MAHJONG_TEST_SEED__?: number;
        };
        g.__MAHJONG_TEST_RENDERER__ = 'classic';
        // Seat 0 is dealer so 14 tiles are dealt immediately on turn 1.
        g.__MAHJONG_TEST_SEED__ = 5;
      });

      await page.setViewportSize(viewport);
      await page.goto('/');
      await page.getByRole('button', { name: 'Play vs bots' }).click();
      await page.getByRole('button', { name: 'Start match' }).click();

      const tiles = page.getByTestId('own-hand-tile');
      await expect(tiles).toHaveCount(14, { timeout: 15_000 });

      const metrics = await page.evaluate(() => {
        const els = Array.from(
          document.querySelectorAll<HTMLElement>('[data-testid="own-hand-tile"]'),
        );
        const rects = els.map((el) => {
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        });
        const tops = rects.map((r) => r.top);
        const lefts = rects.map((r) => r.left);
        const rights = rects.map((r) => r.right);
        return {
          count: rects.length,
          topVariance: Math.max(...tops) - Math.min(...tops),
          minLeft: Math.min(...lefts),
          maxRight: Math.max(...rights),
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        };
      });

      expect(metrics.count).toBe(14);
      expect(metrics.topVariance).toBeLessThanOrEqual(2);
      expect(metrics.minLeft).toBeGreaterThanOrEqual(-0.5);
      expect(metrics.maxRight).toBeLessThanOrEqual(viewport.width + 1);
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth + 1);
      expect(errors).toEqual([]);
    });
  }

  test('3D tutorial card stays settled (<= 2px drift) after restarting scoring-intro', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.addInitScript(() => {
      const g = globalThis as {
        __MAHJONG_TEST_RENDERER__?: 'classic' | '3d';
        __MAHJONG_TEST_SEED__?: number;
        __MAHJONG_TEST_BOT_PACE_MS__?: number;
        __MAHJONG_TEST_BOT_CLAIM_DELAY_MS__?: number;
      };
      g.__MAHJONG_TEST_RENDERER__ = '3d';
      g.__MAHJONG_TEST_SEED__ = 5;
      g.__MAHJONG_TEST_BOT_PACE_MS__ = 60_000;
      g.__MAHJONG_TEST_BOT_CLAIM_DELAY_MS__ = 0;
    });

    await page.setViewportSize({ width: 412, height: 700 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible({
      timeout: 15_000,
    });

    await page.evaluate(() => {
      const g = globalThis as { __MAHJONG_TEST_START_TUTORIAL__?: (id: string) => void };
      if (!g.__MAHJONG_TEST_START_TUTORIAL__) throw new Error('tutorial hook missing');
      g.__MAHJONG_TEST_START_TUTORIAL__('scoring-intro');
    });

    await expect
      .poll(
        () =>
          page.evaluate(
            () => (globalThis as TutorialLayoutHook).__MAHJONG_TEST_TUTORIAL_LAYOUT__?.revealed,
          ),
        { timeout: 20_000 },
      )
      .toBe(true);
    await expect(page.getByTestId('tutorial-card')).toBeVisible();

    // Advance from Step 1 (intro, no Restart button) to Step 2 (`resolved` win hand)
    // so Restart exercises the exact `resolved -> turn` transition guarded by PR #652.
    await page.getByTestId('tutorial-next').click();
    const restartBtn = page.getByRole('button', { name: 'Restart lesson' });
    await expect(restartBtn).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(
        () =>
          page.evaluate(
            () => (globalThis as TutorialLayoutHook).__MAHJONG_TEST_TUTORIAL_LAYOUT__?.revealed,
          ),
        { timeout: 20_000 },
      )
      .toBe(true);

    // Tag the pre-restart card element and install a rAF sampler before clicking Restart
    // so we capture the very first revealed frame of the freshly mounted post-restart card.
    const probePromise = page.evaluate(() => {
      const oldCard = document.querySelector('[data-testid="tutorial-card"]');
      if (oldCard) oldCard.setAttribute('data-pre-restart', '1');

      return new Promise<{
        samples: number;
        maxDriftX: number;
        maxDriftY: number;
        maxDriftW: number;
        maxDriftH: number;
      }>((resolve, reject) => {
        let first: { x: number; y: number; w: number; h: number } | null = null;
        let firstAt = 0;
        let samples = 0;
        let maxDriftX = 0;
        let maxDriftY = 0;
        let maxDriftW = 0;
        let maxDriftH = 0;
        const startedAt = performance.now();

        const tick = () => {
          const now = performance.now();
          if (now - startedAt > 20_000) {
            reject(new Error('timed out waiting for post-restart tutorial card reveal'));
            return;
          }
          const card = document.querySelector<HTMLElement>('[data-testid="tutorial-card"]');
          const layout = (globalThis as TutorialLayoutHook).__MAHJONG_TEST_TUTORIAL_LAYOUT__;
          const isNew = card !== null && card.getAttribute('data-pre-restart') !== '1';
          if (isNew && layout?.revealed === true) {
            const r = card.getBoundingClientRect();
            const cur = { x: r.left, y: r.top, w: r.width, h: r.height };
            if (!first) {
              first = cur;
              firstAt = now;
            } else {
              maxDriftX = Math.max(maxDriftX, Math.abs(cur.x - first.x));
              maxDriftY = Math.max(maxDriftY, Math.abs(cur.y - first.y));
              maxDriftW = Math.max(maxDriftW, Math.abs(cur.w - first.w));
              maxDriftH = Math.max(maxDriftH, Math.abs(cur.h - first.h));
            }
            samples += 1;
            if (now - firstAt >= 600 && samples >= 5) {
              resolve({ samples, maxDriftX, maxDriftY, maxDriftW, maxDriftH });
              return;
            }
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    });

    await restartBtn.click();
    const drift = await probePromise;

    expect(drift.samples).toBeGreaterThanOrEqual(5);
    expect(drift.maxDriftX).toBeLessThanOrEqual(2);
    expect(drift.maxDriftY).toBeLessThanOrEqual(2);
    expect(drift.maxDriftW).toBeLessThanOrEqual(2);
    expect(drift.maxDriftH).toBeLessThanOrEqual(2);
    expect(errors).toEqual([]);
  });
});
