import type { Page } from '@playwright/test';
import { expect, test } from './_helpers';

/** Puts a two-hand replay in the library; resolves to its id. */
async function seedReplay(page: Page): Promise<string> {
  await page.goto('/replays');
  await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });
  return page.evaluate(() => {
    const build = (
      globalThis as {
        __MAHJONG_TEST_REPLAY_FIXTURE__?: (o: Record<string, unknown>) => string;
      }
    ).__MAHJONG_TEST_REPLAY_FIXTURE__;
    if (!build) throw new Error('replay fixture hatch missing');
    return build({ seed: 5, hands: 2 });
  });
}

test('the classic player fits a narrow phone and counts hands as they are played', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const id = await seedReplay(page);

  await page.goto(`/replays/${id}?frame=40`);
  await expect(page.getByText('EAST · HAND 1')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('replay-review')).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('Siu Yin').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);

  await page.goto(`/replays/${id}?frame=end`);
  await expect(page.getByText('EAST · HAND 2')).toBeVisible({ timeout: 15_000 });
});

test('sideways, the fullscreen offer leaves the classic player its buttons', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  const id = await seedReplay(page);
  await page.goto(`/replays/${id}`);
  const offer = page.getByRole('button', { name: 'Enter fullscreen' });
  await expect(offer).toHaveCount(1);
  await expect(offer).toBeVisible();
  for (const name of ['Share link', 'Export replay JSON', 'Delete replay'])
    await page.getByLabel(name, { exact: true }).click({ trial: true });
});

const setLocale = (page: Page, locale: string) =>
  page.evaluate((l) => {
    const hatch = globalThis as {
      __MAHJONG_TEST_GET_STATE__?: () => { setSettings: (p: Record<string, unknown>) => void };
    };
    hatch.__MAHJONG_TEST_GET_STATE__!().setSettings({ locale: l });
  }, locale);

/** Texts inside `root` that lost characters to an ellipsis or a line limit. */
const cutTexts = (page: Page, root: string) =>
  page.locator(root).evaluate((el) =>
    Array.from(el.querySelectorAll<HTMLElement>('div, span'))
      .filter((t) => t.childElementCount === 0 && t.textContent)
      .filter((t) => t.scrollWidth > t.clientWidth + 1 || t.scrollHeight > t.clientHeight + 2)
      .filter((t) => getComputedStyle(t).overflowX === 'hidden')
      // What only a screen reader gets is clipped on purpose.
      .filter((t) => !t.closest('[data-testid="replay-news"]'))
      .map((t) => t.textContent),
  );

for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const)
  test(`a narrow phone shows whole names and whole key moments (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    const id = await seedReplay(page);
    await setLocale(page, locale);
    await page.goto(`/replays/${id}?frame=60`);
    const player = page.getByTestId('replay-player');
    await expect(player).toBeVisible({ timeout: 15_000 });
    for (const name of ['Siu Yin', 'Kwok Fai', 'Mei Ling'])
      await expect(player.getByText(name, { exact: true })).toBeVisible();
    const names = await cutTexts(page, '[data-testid="replay-player"]');
    expect(names).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await page.getByTestId('replay-review').click();
    await expect(page.getByTestId('replay-highlights-strip')).toBeVisible();
    expect(await cutTexts(page, '[data-testid="replay-analysis-panel"]')).toEqual([]);
  });

for (const [width, height] of [
  [360, 640],
  [667, 375],
  [844, 390],
] as const)
  for (const renderer of ['classic', '3d'] as const)
    test(`every control of the ${renderer} player fits at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const id = await seedReplay(page);
      await page.addInitScript((r) => {
        (globalThis as { __MAHJONG_TEST_RENDERER__?: string }).__MAHJONG_TEST_RENDERER__ = r;
      }, renderer);
      await page.goto(`/replays/${id}?frame=60`);
      const player = page.getByTestId('replay-player');
      await expect(player).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('replay-route-glass')).toHaveCount(renderer === '3d' ? 1 : 0);
      const boxes = await player
        .locator('button, [role="radio"], [role="switch"]')
        .evaluateAll((els) =>
          els.map((el) => {
            const b = el.getBoundingClientRect();
            return {
              name: el.getAttribute('aria-label'),
              h: b.height,
              x: b.x,
              right: b.right,
              y: b.y,
              bottom: b.bottom,
            };
          }),
        );
      expect(boxes.length).toBeGreaterThan(12);
      for (const b of boxes) {
        expect(b.h, `${b.name} height`).toBeGreaterThanOrEqual(31.5);
        expect(b.x, `${b.name} left`).toBeGreaterThanOrEqual(0);
        expect(b.right, `${b.name} right`).toBeLessThanOrEqual(width);
        expect(b.bottom, `${b.name} bottom`).toBeLessThanOrEqual(height);
      }
      for (const [i, a] of boxes.entries())
        for (const b of boxes.slice(i + 1))
          expect(
            Math.min(a.right, b.right) - Math.max(a.x, b.x) > 1 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 1,
            `${a.name} over ${b.name}`,
          ).toBe(false);
      const timeline = (await page.getByRole('slider', { name: 'Replay timeline' }).boundingBox())!;
      expect(timeline.width).toBeGreaterThan(70);
    });

for (const [width, height] of [
  [768, 1024],
  [820, 1180],
  [1024, 600],
  [1024, 768],
  [1280, 800],
] as const)
  test(`the 3D player shows everything whole at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const id = await seedReplay(page);
    await page.addInitScript(() => {
      (globalThis as { __MAHJONG_TEST_RENDERER__?: string }).__MAHJONG_TEST_RENDERER__ = '3d';
    });
    await page.goto(`/replays/${id}?frame=60`);
    await expect(page.getByTestId('replay-footer')).toBeVisible({ timeout: 20_000 });
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      await setLocale(page, locale);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      expect(await cutTexts(page, '[data-testid="replay-status-pill"]'), locale).toEqual([]);
      expect(await cutTexts(page, '[data-testid="replay-footer"]'), locale).toEqual([]);
      for (const name of ['Robert', 'Siu Yin', 'Kwok Fai', 'Mei Ling'])
        await expect(page.getByText(name, { exact: true })).toBeInViewport({ ratio: 1 });
      const timeline = (await page.getByRole('slider').boundingBox())!;
      expect(timeline.width, locale).toBeGreaterThan(250);
      const footer = (await page.getByTestId('replay-footer').boundingBox())!;
      for (const control of await page.getByTestId('replay-footer').getByRole('button').all()) {
        const box = (await control.boundingBox())!;
        expect(box.x).toBeGreaterThan(footer.x);
        expect(box.x + box.width).toBeLessThan(footer.x + footer.width);
      }
    }
  });

test('sharing from far down the library says so where the player looks', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await seedReplay(page);
  await page.reload();
  await page.getByRole('button', { name: /^Delete replay from / }).scrollIntoViewIfNeeded();
  const notice = page.getByTestId('replay-notice');
  await expect(notice).toHaveAttribute('aria-live', 'polite');
  await page.route('**/api/**', (route) => route.abort());
  await page.getByRole('button', { name: /^Share link for replay/ }).click();
  await expect(notice).not.toBeEmpty();
  await expect(notice).toBeInViewport({ ratio: 1 });
});
