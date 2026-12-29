import type { Page } from '@playwright/test';
import { expect, hermeticTest as test } from './_helpers';

/**
 * Verifies R2 mobile UI reorganisation against measured pre-edit baseline
 * numbers recorded in `BASELINE.md`:
 *   - Lobby portrait ScrollView height: 1160px (412×700), 1184px (390×844), 1152px (375×667)
 *   - Waiting room portrait scroll: 526/511 (375×667 classic), rules overflow 33/27 (3D)
 *   - PortraitShell 2D opponent strips: 75px stacked span
 */
const BASELINE_LOBBY_SCROLL = {
  '412x700': 1160,
  '390x844': 1184,
  '375x667': 1152,
} as const;

async function dismissDiceIfVisible(page: Page): Promise<void> {
  const hint = page.getByText('Tap anywhere to dismiss', { exact: true });
  await hint.waitFor({ timeout: 4000 }).catch(() => {});
  if (await hint.isVisible().catch(() => false)) {
    const vp = page.viewportSize() ?? { width: 412, height: 700 };
    await page.mouse.click(vp.width / 2, vp.height / 2).catch(() => {});
    await hint.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => {});
  }
}

async function measureLargestScrollable(page: Page) {
  return page.evaluate(() => {
    let best: { scrollHeight: number; clientHeight: number } | null = null;
    for (const el of Array.from(document.querySelectorAll('*'))) {
      const style = getComputedStyle(el);
      if (el.scrollHeight > el.clientHeight + 2 && /auto|scroll/.test(style.overflowY)) {
        if (!best || el.scrollHeight > best.scrollHeight) {
          best = {
            scrollHeight: Math.round(el.scrollHeight),
            clientHeight: Math.round(el.clientHeight),
          };
        }
      }
    }
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      docScrollWidth: Math.round(document.documentElement.scrollWidth),
      docScrollHeight: Math.round(document.documentElement.scrollHeight),
      largestScrollable: best,
    };
  });
}

test.describe('Mobile UI reorganisation (R2)', () => {
  for (const vp of [
    { key: '412x700' as const, width: 412, height: 700 },
    { key: '390x844' as const, width: 390, height: 844 },
    { key: '375x667' as const, width: 375, height: 667 },
  ]) {
    test(`mobile lobby @ ${vp.key} reduces scrollHeight vs baseline with zero overflow and keeps menu-scrolled headroom`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/?renderer=3d');
      await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible({
        timeout: 20_000,
      });
      await page.waitForTimeout(400);

      const m = await measureLargestScrollable(page);
      expect(m.docScrollWidth).toBeLessThanOrEqual(m.innerWidth);
      expect(m.largestScrollable).not.toBeNull();

      const baseline = BASELINE_LOBBY_SCROLL[vp.key];
      const current = m.largestScrollable!.scrollHeight;
      // Measurable >= 15% reduction vs baseline while preserving >= 860px scrollHeight at 412×700 for menu-scrolled.
      expect(current).toBeLessThanOrEqual(Math.round(baseline * 0.85));
      if (vp.key === '412x700') {
        expect(current).toBeGreaterThanOrEqual(860);
      }

      // Primary actions should sit higher than baseline (Practice & Quick Match easily reachable).
      const practiceBox = await page.getByRole('button', { name: 'Play vs bots' }).boundingBox();
      const quickMatchBox = await page.getByTestId('quick-match-button').boundingBox();
      expect(practiceBox).not.toBeNull();
      expect(quickMatchBox).not.toBeNull();
      expect(practiceBox!.y + practiceBox!.height).toBeLessThanOrEqual(vp.height);
      expect(quickMatchBox!.y).toBeLessThan(650);
    });
  }

  for (const vp of [
    { width: 375, height: 667 },
    { width: 412, height: 700 },
  ]) {
    for (const renderer of ['classic', '3d'] as const) {
      test(`waiting room @ ${vp.width}x${vp.height} (${renderer}) fits without portrait scroll overflow`, async ({
        page,
      }) => {
        await page.addInitScript((r) => {
          (globalThis as { __MAHJONG_TEST_RENDERER__?: string }).__MAHJONG_TEST_RENDERER__ = r;
        }, renderer);
        await page.setViewportSize(vp);
        await page.goto(`/?renderer=${renderer}`);
        await page.getByRole('button', { name: 'Play vs bots' }).click();
        await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible({ timeout: 15_000 });
        await page.waitForTimeout(300);

        const dims = await page.evaluate(() => {
          const sc = document.querySelector('[data-testid="lobby-portrait-scroll"]');
          return {
            scrollWidth: Math.round(document.documentElement.scrollWidth),
            innerWidth: window.innerWidth,
            portraitScroll: sc
              ? {
                  scrollHeight: Math.round(sc.scrollHeight),
                  clientHeight: Math.round(sc.clientHeight),
                }
              : null,
          };
        });
        expect(dims.scrollWidth).toBeLessThanOrEqual(dims.innerWidth);
        expect(dims.portraitScroll).not.toBeNull();
        expect(dims.portraitScroll!.scrollHeight).toBeLessThanOrEqual(
          dims.portraitScroll!.clientHeight + 2,
        );

        const startBox = await page.getByRole('button', { name: 'Start match' }).boundingBox();
        expect(startBox).not.toBeNull();
        expect(startBox!.y + startBox!.height).toBeLessThanOrEqual(vp.height);
      });
    }
  }

  for (const vp of [
    { width: 412, height: 700, landscape: false },
    { width: 375, height: 667, landscape: false },
    { width: 667, height: 375, landscape: true },
  ]) {
    for (const renderer of ['classic', '3d'] as const) {
      test(`in-game ${renderer} @ ${vp.width}x${vp.height} fits viewport and PortraitShell uses horizontal opponent bar`, async ({
        page,
      }) => {
        test.setTimeout(60_000);
        await page.addInitScript((r) => {
          Object.assign(globalThis, {
            __MAHJONG_TEST_RENDERER__: r,
            __MAHJONG_TEST_SEED__: 5,
            __MAHJONG_TEST_BOT_PACE_MS__: 0,
          });
        }, renderer);
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto(`/?renderer=${renderer}`);
        await page.getByRole('button', { name: 'Play vs bots' }).click();
        await page.getByRole('button', { name: 'Start match' }).click();
        await dismissDiceIfVisible(page);
        await expect(page.getByTestId('own-hand-tile').first()).toBeVisible({ timeout: 25_000 });

        const metrics = await page.evaluate(() => {
          const opps = Array.from(document.querySelectorAll('[data-testid="opponent-strip"]')).map(
            (el) => {
              const r = el.getBoundingClientRect();
              return { top: r.top, bottom: r.bottom, left: r.left, height: r.height };
            },
          );
          const oppSpan =
            opps.length > 0
              ? Math.round(
                  Math.max(...opps.map((r) => r.bottom)) - Math.min(...opps.map((r) => r.top)),
                )
              : null;
          const pool = document.querySelector('[data-testid="portrait-pool"]');
          return {
            scrollWidth: Math.round(document.documentElement.scrollWidth),
            innerWidth: window.innerWidth,
            scrollHeight: Math.round(document.documentElement.scrollHeight),
            innerHeight: window.innerHeight,
            oppCount: opps.length,
            oppSpan,
            poolHeight: pool ? Math.round(pool.getBoundingClientRect().height) : null,
          };
        });

        expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
        expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.innerHeight);

        if (renderer === 'classic' && !vp.landscape) {
          // Compact horizontal 3-seat opponent bar replaces the 75 px 3-row vertical stack.
          expect(metrics.oppCount).toBe(3);
          expect(metrics.oppSpan!).toBeLessThanOrEqual(52);
          expect(metrics.poolHeight!).toBeGreaterThanOrEqual(vp.height >= 700 ? 380 : 345);
        }
      });
    }
  }

  for (const vp of [
    { width: 412, height: 700 },
    { width: 375, height: 667 },
  ]) {
    test(`ResultPanel Start next hand fits above fold @ ${vp.width}x${vp.height}`, async ({
      page,
    }) => {
      await page.addInitScript(() => {
        Object.assign(globalThis, {
          __MAHJONG_TEST_RENDERER__: 'classic',
          __MAHJONG_TEST_SEED__: 5,
        });
      });
      await page.setViewportSize(vp);
      await page.goto('/?renderer=classic');
      await page.waitForFunction(
        () =>
          typeof (globalThis as { __MAHJONG_TEST_START_TUTORIAL__?: unknown })
            .__MAHJONG_TEST_START_TUTORIAL__ === 'function',
      );
      await page.evaluate(() =>
        (
          globalThis as unknown as { __MAHJONG_TEST_START_TUTORIAL__(id: string): void }
        ).__MAHJONG_TEST_START_TUTORIAL__('scoring-intro'),
      );
      await expect(page.getByTestId('own-hand-tile').first()).toBeVisible({ timeout: 20_000 });
      await page.getByTestId('tutorial-next').first().click();
      await expect(page.getByTestId('winning-hand').first()).toBeVisible({ timeout: 20_000 });

      const nextBtn = page.getByRole('button', { name: 'Start next hand' }).first();
      await expect(nextBtn).toBeVisible();
      const box = await nextBtn.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height);
    });
  }
});
