import { createRequire } from 'node:module';
import type { Locator, Page } from '@playwright/test';
import type { AxeResults, RunOptions } from 'axe-core';
import { expect, pinPuzzleDate, hermeticTest as test } from './_helpers';
import { seedReplay } from './_helpers-replay';

const AXE = createRequire(__filename).resolve('axe-core/axe.min.js');
const AXE_OPTIONS: RunOptions = {
  resultTypes: ['violations'],
  runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  rules: { 'label-content-name-mismatch': { enabled: false } },
};

function attachErrorCollector(page: Page) {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => {
    errors.push(`pageerror: ${String(err)}`);
  });
  page.on('requestfailed', (req) => {
    const url = req.url();
    if (url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost')) {
      errors.push(`requestfailed: ${url} (${req.failure()?.errorText ?? 'unknown'})`);
    }
  });
  return errors;
}

async function assertNoHorizontalOverflow(page: Page, contextLabel: string): Promise<void> {
  const dims = await page.evaluate(() => ({
    scrollWidth: Math.round(document.documentElement.scrollWidth),
    innerWidth: window.innerWidth,
  }));
  expect(
    dims.scrollWidth,
    `${contextLabel}: horizontal overflow (${dims.scrollWidth} > ${dims.innerWidth})`,
  ).toBeLessThanOrEqual(dims.innerWidth);
}

async function assertTouchTarget(locator: Locator, label: string): Promise<void> {
  const box = await locator.boundingBox();
  expect(box, `${label}: missing boundingBox`).not.toBeNull();
  expect(box!.width, `${label}: width ${box!.width} < 44`).toBeGreaterThanOrEqual(44);
  expect(box!.height, `${label}: height ${box!.height} < 44`).toBeGreaterThanOrEqual(44);
}

async function runAxe(page: Page, label: string): Promise<void> {
  if (!(await page.evaluate(() => 'axe' in globalThis))) {
    await page.addScriptTag({ path: AXE });
  }
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('[data-testid="dialog-card"]')).every(
      (card) => getComputedStyle(card).opacity === '1',
    ),
  );
  const violations = await page.evaluate(async (opts) => {
    const { axe } = globalThis as unknown as {
      axe: { run(root: Document, options: unknown): Promise<AxeResults> };
    };
    const res = await axe.run(document, opts);
    return res.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 140)}`));
  }, AXE_OPTIONS);
  expect(violations, `${label} axe violations`).toEqual([]);
}

async function dismissDiceIfVisible(page: Page): Promise<void> {
  const hint = page.getByText('Tap anywhere to dismiss', { exact: true });
  await hint.waitFor({ timeout: 4000 }).catch(() => {});
  if (await hint.isVisible().catch(() => false)) {
    const vp = page.viewportSize() ?? { width: 412, height: 700 };
    await page.mouse.click(vp.width / 2, vp.height / 2).catch(() => {});
    await hint.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => {});
  }
}

/** The player's own tiles, each a string that no other tile shares. */
function readOwnHand(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const { state, you } = (
      globalThis as unknown as {
        __MAHJONG_TEST_GET_STATE__(): { state: { hands: Record<number, object[]> }; you: number };
      }
    ).__MAHJONG_TEST_GET_STATE__();
    return state.hands[you]!.map((tile) => JSON.stringify(tile));
  });
}

test.describe('Playtest audit across all core flows', () => {
  for (const vp of [
    { name: 'desktop', width: 1280, height: 800, mobile: false },
    { name: 'mobile-412', width: 412, height: 700, mobile: true },
    { name: 'mobile-375', width: 375, height: 667, mobile: true },
    { name: 'mobile-landscape-667', width: 667, height: 375, mobile: true },
  ]) {
    test(`utility routes, modals, hit targets, and accessibility pass on ${vp.name}`, async ({
      page,
    }) => {
      test.setTimeout(90_000);
      await pinPuzzleDate(page);
      await page.addInitScript(() => {
        Object.assign(globalThis, {
          __MAHJONG_TEST_RENDERER__: 'classic',
          __MAHJONG_TEST_SEED__: 5,
          __MAHJONG_TEST_SHUFFLE_MS__: 0,
        });
        localStorage.setItem('mj.settings.v1', JSON.stringify({ animations: false, sound: false }));
      });
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const errors = attachErrorCollector(page);

      // 1. Lobby (/), Settings, PersonalStats, BrowseLobby & JoinLan modals
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} /`);
      await runAxe(page, `${vp.name} /`);

      if (vp.mobile) {
        await assertTouchTarget(
          page.getByTestId('lobby-settings-button'),
          `${vp.name} settings btn`,
        );
        await assertTouchTarget(page.getByTestId('lobby-stats-button'), `${vp.name} stats btn`);
        await assertTouchTarget(
          page.getByRole('button', { name: 'Play vs bots' }),
          `${vp.name} Play vs bots`,
        );
        await assertTouchTarget(page.getByTestId('quick-match-button'), `${vp.name} Quick Match`);
        await assertTouchTarget(
          page.getByRole('button', { name: 'Create new match' }),
          `${vp.name} Create`,
        );
        await assertTouchTarget(
          page.getByRole('button', { name: 'Browse open lobbies' }),
          `${vp.name} Browse`,
        );
      }

      for (const modalId of ['lobby-settings-button', 'lobby-stats-button']) {
        await page.getByTestId(modalId).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await runAxe(page, `${vp.name} ${modalId}`);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
      }

      await page.getByRole('button', { name: 'Browse open lobbies' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await runAxe(page, `${vp.name} browse modal`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);

      // Join LAN modal via LAN row / sheet (landscape opens a sheet first, so Escape closes stacked JoinLanModal then the sheet).
      if (vp.mobile) {
        await page.getByTestId('mode-lan').click();
      }
      await page.getByRole('button', { name: 'Join LAN match' }).click();
      await expect(page.getByRole('dialog').last()).toBeVisible();
      await runAxe(page, `${vp.name} join lan modal`);
      await page.keyboard.press('Escape');
      if ((await page.getByRole('dialog').count()) > 0) {
        await page.keyboard.press('Escape');
      }
      await expect(page.getByRole('dialog')).toHaveCount(0);

      // 2. Daily Puzzle (/puzzle)
      await page.goto('/puzzle');
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} /puzzle`);
      if (vp.mobile) {
        await assertTouchTarget(
          page.getByRole('button', { name: /Back|Lobby|Home/i }).first(),
          `${vp.name} /puzzle back`,
        );
      }
      await runAxe(page, `${vp.name} /puzzle`);

      // 3. Hand Calculator (/calculator)
      await page.goto('/calculator');
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} /calculator`);
      if (vp.mobile) {
        await assertTouchTarget(
          page.getByRole('main').getByRole('button').first(),
          `${vp.name} /calculator primary`,
        );
      }
      await runAxe(page, `${vp.name} /calculator`);

      // 4. Beginner Course (/learn) & Tile Reference (/tiles)
      await page.goto('/learn');
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} /learn`);
      if (vp.mobile) {
        await assertTouchTarget(
          page.getByRole('main').getByRole('button').first(),
          `${vp.name} /learn primary`,
        );
      }
      await runAxe(page, `${vp.name} /learn`);

      await page.goto('/tiles');
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} /tiles`);
      if (vp.mobile) {
        await assertTouchTarget(
          page.getByRole('main').getByRole('button').first(),
          `${vp.name} /tiles primary`,
        );
      }
      await runAxe(page, `${vp.name} /tiles`);

      // 5. Replays Library (/replays)
      await page.goto('/replays');
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} /replays`);
      await runAxe(page, `${vp.name} /replays`);

      expect(errors, `${vp.name} runtime errors`).toEqual([]);
    });
  }

  test('ScoringBreakdownModal and /replays/[id] player route render cleanly without errors', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => {
      Object.assign(globalThis, {
        __MAHJONG_TEST_RENDERER__: 'classic',
        __MAHJONG_TEST_SEED__: 5,
      });
    });
    const errors = attachErrorCollector(page);
    await page.setViewportSize({ width: 412, height: 700 });

    // ScoringBreakdownModal via scoring-intro result state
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
    await expect(page.getByTestId('view-breakdown')).toBeVisible({ timeout: 20_000 });
    await assertTouchTarget(page.getByTestId('view-breakdown'), 'mobile view-breakdown');
    await page.getByTestId('view-breakdown').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await runAxe(page, 'mobile ScoringBreakdownModal');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // /replays/[id] replay player route
    const id = await seedReplay(page);
    await page.goto(`/replays/${id}?frame=60`);
    await expect(page.getByTestId('replay-player')).toBeVisible({ timeout: 15_000 });
    await assertNoHorizontalOverflow(page, 'mobile /replays/[id]');
    await runAxe(page, 'mobile /replays/[id]');

    expect(errors).toEqual([]);
  });

  for (const renderer of ['classic', '3d'] as const) {
    for (const vp of [
      { name: 'desktop', width: 1280, height: 800 },
      { name: 'mobile-412', width: 412, height: 700 },
    ]) {
      test(`waiting room and match table (${renderer}) play cleanly on ${vp.name} without errors`, async ({
        page,
      }) => {
        test.setTimeout(90_000);
        await page.addInitScript((r) => {
          Object.assign(globalThis, {
            __MAHJONG_TEST_RENDERER__: r,
            __MAHJONG_TEST_SEED__: 5,
            __MAHJONG_TEST_BOT_PACE_MS__: 0,
            __MAHJONG_TEST_BOT_CLAIM_DELAY_MS__: 0,
          });
        }, renderer);

        const errors = attachErrorCollector(page);
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto(`/?renderer=${renderer}`);
        await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();

        await page.getByRole('button', { name: 'Play vs bots' }).click();
        await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible({
          timeout: 15_000,
        });
        await assertNoHorizontalOverflow(page, `${renderer} ${vp.name} waiting room`);

        await page.getByRole('button', { name: 'Start match' }).click();
        await dismissDiceIfVisible(page);

        const tile = page.getByTestId('own-hand-tile').first();
        await expect(tile).toBeVisible({ timeout: 25_000 });
        await assertNoHorizontalOverflow(page, `${renderer} ${vp.name} match`);

        const box = await tile.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.width).toBeGreaterThanOrEqual(24);
        expect(box!.height).toBeGreaterThanOrEqual(30);
        const dealt = await readOwnHand(page);
        await tile.click();
        // The tile leaves the hand for good, even when a bot claims it at once.
        await expect
          .poll(async () => {
            const held = await readOwnHand(page);
            return dealt.filter((t) => !held.includes(t)).length;
          }, 'tiles discarded')
          .toBe(1);
        expect(errors, `${renderer} ${vp.name} match errors`).toEqual([]);
      });
    }
  }

  for (const locale of ['zh-HK', 'zh-Hans'] as const) {
    test(`${locale} locale renders lobby, course, and puzzle without horizontal overflow`, async ({
      page,
    }) => {
      await pinPuzzleDate(page);
      await page.addInitScript((loc) => {
        localStorage.setItem('mj.settings.v1', JSON.stringify({ locale: loc, animations: false }));
      }, locale);
      const errors = attachErrorCollector(page);
      await page.setViewportSize({ width: 375, height: 667 });
      await page.goto('/');
      await expect(page.getByRole('heading')).toBeVisible();
      await assertNoHorizontalOverflow(page, `${locale} 375x667 /`);

      await page.goto('/learn');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await assertNoHorizontalOverflow(page, `${locale} 375x667 /learn`);

      await page.goto('/puzzle');
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await assertNoHorizontalOverflow(page, `${locale} 375x667 /puzzle`);
      expect(errors).toEqual([]);
    });
  }
});
