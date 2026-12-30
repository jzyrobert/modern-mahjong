import type { Page } from '@playwright/test';
import { expect, hermeticTest as test, waitForUserDrawCue } from './_helpers';

const TIMER_PROBE_INIT = `(() => {
  const origSI = window.setInterval.bind(window);
  const origCI = window.clearInterval.bind(window);
  const origRAF = window.requestAnimationFrame.bind(window);
  const origCAF = window.cancelAnimationFrame.bind(window);
  const intervals = new Map();
  const rafs = new Set();
  let intervalTicks = 0;
  let rafTicks = 0;

  window.setInterval = (fn, d, ...a) => {
    const id = origSI((...x) => {
      intervalTicks++;
      return fn(...x);
    }, d, ...a);
    intervals.set(id, d ?? 0);
    return id;
  };
  window.clearInterval = (id) => {
    intervals.delete(id);
    return origCI(id);
  };
  window.requestAnimationFrame = (fn) => {
    const id = origRAF((t) => {
      rafs.delete(id);
      rafTicks++;
      return fn(t);
    });
    rafs.add(id);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    rafs.delete(id);
    return origCAF(id);
  };

  globalThis.__BATTERY_PROBE__ = {
    snapshot() {
      return {
        intervalTicks,
        rafTicks,
        activeIntervals: [...intervals.values()],
        activeRafs: rafs.size,
        perf: globalThis.__MAHJONG_PERF__ ? { ...globalThis.__MAHJONG_PERF__ } : null,
      };
    },
    hideTab() {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    },
  };
})();`;

type ProbeSnapshot = {
  intervalTicks: number;
  rafTicks: number;
  activeIntervals: number[];
  activeRafs: number;
  perf: {
    idle?: boolean;
    renders?: number;
    sample?: number;
  } | null;
};

async function dismissDiceIfVisible(page: Page): Promise<void> {
  const hint = page.getByText('Tap anywhere to dismiss', { exact: true });
  await hint.waitFor({ timeout: 4000 }).catch(() => {});
  if (await hint.isVisible().catch(() => false)) {
    const vp = page.viewportSize() ?? { width: 412, height: 700 };
    await page.mouse.click(vp.width / 2, vp.height / 2).catch(() => {});
    await hint.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => {});
  }
}

async function readProbe(page: Page): Promise<ProbeSnapshot> {
  return page.evaluate(() =>
    (
      globalThis as unknown as { __BATTERY_PROBE__: { snapshot(): ProbeSnapshot } }
    ).__BATTERY_PROBE__.snapshot(),
  );
}

test.describe('Mobile performance & battery drain optimisation (R4)', () => {
  test('3D menu settles to 0 renders, 0 rAF ticks, and 0 Loop idleTimer wakeups over 2 s', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.addInitScript(TIMER_PROBE_INIT);
    await page.setViewportSize({ width: 412, height: 700 });
    await page.goto('/?renderer=3d');
    await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible({
      timeout: 20_000,
    });

    await page.waitForFunction(
      () => {
        const p = (globalThis as { __MAHJONG_PERF__?: { idle?: boolean; sample?: number } })
          .__MAHJONG_PERF__;
        return p?.idle === true && (p.sample ?? 0) >= 4;
      },
      null,
      { timeout: 25_000 },
    );
    await page.waitForTimeout(1_200);

    const s0 = await readProbe(page);
    await page.waitForTimeout(2_000);
    const s1 = await readProbe(page);

    expect((s1.perf?.renders ?? 0) - (s0.perf?.renders ?? 0)).toBe(0);
    expect(s1.rafTicks - s0.rafTicks).toBe(0);
    expect(s1.intervalTicks - s0.intervalTicks).toBe(0);
    expect(s1.activeIntervals).not.toContain(1020);
    expect(s1.activeRafs).toBe(0);
  });

  test('2D classic match pauses usePulse rAF loop completely when tab is hidden', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.addInitScript(TIMER_PROBE_INIT);
    await page.addInitScript(() => {
      Object.assign(globalThis, {
        __MAHJONG_TEST_RENDERER__: 'classic',
        __MAHJONG_TEST_SEED__: 5,
      });
    });
    await page.setViewportSize({ width: 412, height: 700 });
    await page.goto('/?renderer=classic');
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await page.getByRole('button', { name: 'Start match' }).click();
    await dismissDiceIfVisible(page);
    await expect(page.getByTestId('own-hand-tile').first()).toBeVisible({ timeout: 25_000 });

    // While visible, active-turn pulse runs.
    await page.waitForTimeout(400);
    const v0 = await readProbe(page);
    await page.waitForTimeout(1_000);
    const v1 = await readProbe(page);
    expect(v1.rafTicks - v0.rafTicks).toBeGreaterThan(0);

    // Once tab is hidden, usePulse stops completely (vs 242 rAF ticks / 2s in BASELINE.md).
    await page.evaluate(() =>
      (
        globalThis as unknown as { __BATTERY_PROBE__: { hideTab(): void } }
      ).__BATTERY_PROBE__.hideTab(),
    );
    await page.waitForTimeout(300);
    const h0 = await readProbe(page);
    await page.waitForTimeout(2_000);
    const h1 = await readProbe(page);

    expect(h1.rafTicks - h0.rafTicks).toBe(0);
    expect(h1.activeRafs).toBe(0);
  });

  test('2D classic match draws no frames while the player thinks about a discard', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.addInitScript(TIMER_PROBE_INIT);
    await page.addInitScript(() => {
      Object.assign(globalThis, {
        __MAHJONG_TEST_RENDERER__: 'classic',
        __MAHJONG_TEST_SEED__: 5,
        __MAHJONG_TEST_BOT_PACE_MS__: 0,
        __MAHJONG_TEST_BOT_CLAIM_DELAY_MS__: 0,
      });
    });
    await page.setViewportSize({ width: 412, height: 700 });
    await page.goto('/?renderer=classic');
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await page.getByRole('button', { name: 'Start match' }).click();
    await dismissDiceIfVisible(page);

    const badge = page.getByText(/^YOUR TURN\W+DISCARD$/).locator('..');
    const opacity = () => badge.evaluate((el) => Number(getComputedStyle(el).opacity));
    const expectAtRest = async (settleMs: number) => {
      await expect(badge).toBeVisible({ timeout: 25_000 });
      await page.waitForTimeout(settleMs);
      const s0 = await readProbe(page);
      await page.waitForTimeout(1_500);
      const s1 = await readProbe(page);
      expect(s1.rafTicks - s0.rafTicks).toBe(0);
      expect(s1.activeRafs).toBe(0);
      // Still there, halfway between its faintest and its strongest.
      await expect(badge).toBeVisible();
      expect(await opacity()).toBeCloseTo(0.89, 2);
    };
    // The dealer's first turn also pulses for as long as the opening dice may show.
    await expectAtRest(10_000);

    // The next turn pulses again before it rests.
    await page.getByTestId('own-hand-tile').first().click();
    await waitForUserDrawCue(page);
    await page.getByTestId('wall-draw-next').first().click();
    await expect(badge).toBeVisible();
    await expect.poll(opacity, { intervals: [50], timeout: 2_500 }).toBeGreaterThan(0.95);
    // Two pulses of 1.4 s, and time to spare.
    await expectAtRest(4_000);
  });

  test('3D match pauses renders, rAF, and timers when tab is hidden', async ({ page }) => {
    test.setTimeout(60_000);
    await page.addInitScript(TIMER_PROBE_INIT);
    await page.addInitScript(() => {
      Object.assign(globalThis, {
        __MAHJONG_TEST_RENDERER__: '3d',
        __MAHJONG_TEST_SEED__: 5,
      });
    });
    await page.setViewportSize({ width: 412, height: 700 });
    await page.goto('/?renderer=3d');
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await page.getByRole('button', { name: 'Start match' }).click();
    await dismissDiceIfVisible(page);
    await expect(page.getByTestId('own-hand-tile').first()).toBeVisible({ timeout: 25_000 });
    await page.waitForFunction(
      () =>
        ((globalThis as { __MAHJONG_PERF__?: { sample?: number } }).__MAHJONG_PERF__?.sample ??
          0) >= 2,
      null,
      { timeout: 20_000 },
    );

    await page.evaluate(() =>
      (
        globalThis as unknown as { __BATTERY_PROBE__: { hideTab(): void } }
      ).__BATTERY_PROBE__.hideTab(),
    );
    await page.waitForTimeout(300);
    const h0 = await readProbe(page);
    await page.waitForTimeout(2_000);
    const h1 = await readProbe(page);

    expect((h1.perf?.renders ?? 0) - (h0.perf?.renders ?? 0)).toBe(0);
    expect(h1.rafTicks - h0.rafTicks).toBe(0);
    expect(h1.intervalTicks - h0.intervalTicks).toBe(0);
  });
});
