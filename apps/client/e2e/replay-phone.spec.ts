import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { buildReplayFixture } from '../src/replay/fixture';
import { expect, test } from './_helpers';
import { seedReplay } from './_helpers-replay';

test('the classic player fits a narrow phone and counts hands as they are played', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const id = await seedReplay(page);

  await page.goto(`/replays/${id}?frame=40`);
  await expect(page.getByTestId('replay-status-pill')).toHaveAttribute(
    'aria-label',
    /^Hand 1, East round, frame /i,
    { timeout: 15_000 },
  );
  await expect(page.getByTestId('replay-review')).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('Siu Yin').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);

  await page.goto(`/replays/${id}?frame=end`);
  await expect(page.getByTestId('replay-status-pill')).toHaveAttribute(
    'aria-label',
    /^Hand 2, East round, frame /i,
    { timeout: 15_000 },
  );
});

test('sideways, the fullscreen offer leaves the classic player its buttons', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  const id = await seedReplay(page);
  await page.goto(`/replays/${id}`);
  const offer = page.getByRole('button', { name: 'Enter fullscreen' });
  await expect(offer).toHaveCount(1);
  await expect(offer).toBeVisible();
  await page.getByTestId('replay-more').click();
  for (const name of ['Share link', 'Copy replay JSON', 'Download .json', 'Delete replay'])
    await page.getByRole('button', { name, exact: true }).click({ trial: true });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('replay-more')).toBeFocused();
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
  [320, 568],
  [360, 640],
  [667, 375],
  [844, 390],
] as const)
  for (const renderer of ['classic', '3d'] as const)
    test(`every control of the ${renderer} player fits at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const id = await seedReplay(page, width === 320 ? 12 : 2);
      await page.addInitScript((r) => {
        (globalThis as { __MAHJONG_TEST_RENDERER__?: string }).__MAHJONG_TEST_RENDERER__ = r;
      }, renderer);
      await page.goto(`/replays/${id}?frame=60`);
      const player = page.getByTestId('replay-player');
      await expect(player).toBeVisible({ timeout: 20_000 });
      await expect(player).toHaveAttribute('data-theme', 'glass');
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
      if (width === 320) {
        const status = '[data-testid="replay-status-pill"]';
        expect(await cutTexts(page, status)).toEqual([]);
        if (renderer === 'classic') {
          const well = page.getByTestId('replay-discard-well');
          await expect(well).toBeInViewport({ ratio: 0.99 });
          expect((await well.boundingBox())!.height).toBeGreaterThanOrEqual(56);
          await expect(well.getByRole('img').first()).toBeInViewport({ ratio: 0.95 });
        } else {
          expect(await cutTexts(page, '[data-testid="replay-seat-strip"]')).toEqual([]);
          expect(await cutTexts(page, '[data-testid="replay-you-badge"]')).toEqual([]);
          // The score must stay inside the badge, clear of the POV controls.
          const badge = page.getByTestId('replay-you-badge');
          expect(
            await badge.evaluate((el) => {
              const bounds = el.getBoundingClientRect();
              return Array.from(el.querySelectorAll('*')).every((part) => {
                const box = part.getBoundingClientRect();
                return box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
              });
            }),
          ).toBe(true);
        }
        await page.getByTestId('toggle-replay-danger').click();
        await expect(page.getByTestId('replay-danger-close')).toBeInViewport({ ratio: 1 });
        await page.getByRole('slider', { name: 'Replay timeline' }).click({ trial: true });
        await page.getByTestId('replay-danger-close').click();
        await expect(page.getByTestId('replay-danger-overlay')).toBeHidden();
        // A wider system font and a two-digit hand still need to fit beside all four controls.
        await page.keyboard.press('End');
        await expect(page.getByTestId('replay-status-pill')).toHaveAttribute(
          'aria-label',
          /^Hand 12,/,
        );
        for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
          await setLocale(page, locale);
          await expect(page.locator('html')).toHaveAttribute('lang', locale);
          expect(await cutTexts(page, status), locale).toEqual([]);
        }
      }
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

test('classic file actions fit a 320px phone and stay put during transfer errors', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const id = await seedReplay(page);
  await page.goto(`/replays/${id}`);
  const bar = page.getByRole('banner');
  const more = page.getByTestId('replay-more');
  const before = await bar.boundingBox();
  expect(before!.height).toBeLessThanOrEqual(64);
  for (const name of ['replay-back', 'replay-more']) {
    const button = bar.getByTestId(name);
    await expect(button).toBeInViewport({ ratio: 1 });
    const box = (await button.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  await more.click();
  const options = page.getByRole('dialog', { name: 'Replay options' });
  for (const name of ['replay-export', 'download-local-replay', 'replay-share', 'replay-delete']) {
    const button = options.getByTestId(name);
    await expect(button).toBeInViewport({ ratio: 1 });
    const rect = (await button.boundingBox())!;
    expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(44);
  }
  await expect(options.getByTestId('replay-export')).toHaveAccessibleName('Copy replay JSON');
  const downloaded = page.waitForEvent('download');
  await options.getByTestId('download-local-replay').click();
  expect((await downloaded).suggestedFilename()).toMatch(/\.json$/);
  await page.route('**/replays', async (route) => {
    if (route.request().method() === 'GET') return route.fallback();
    await route.fulfill({
      status: route.request().method() === 'OPTIONS' ? 204 : 503,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    });
  });
  await expect(options).toBeHidden();
  await more.click();
  await options.getByTestId('replay-share').click();
  await expect(options).toBeHidden();
  const notice = page.getByTestId('replay-notice');
  await expect(notice).toContainText('Cloud replay sharing is not enabled on this server.');
  await expect(notice).toBeInViewport({ ratio: 1 });
  expect(await cutTexts(page, '[data-testid="replay-notice"]')).toEqual([]);
  expect(await bar.boundingBox()).toEqual(before);
});

test('a failed clipboard write leaves the shared link available to copy manually', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await seedReplay(page);
  await page.reload();
  await page.route(
    (url) => url.pathname === '/replays',
    async (route) => {
      if (route.request().method() === 'GET') return route.fallback();
      await route.fulfill({
        status: 200,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        },
        json: { id: 'manualCOPY' },
      });
    },
  );
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error('denied')) },
    });
  });
  await page.getByRole('button', { name: /^Share link for replay/ }).click();
  const url = page.getByTestId('replay-link-manual');
  await expect(url).toHaveValue(/replays\?share=manualCOPY$/);
  await expect(url).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(url).toHaveCount(0);
});

test('community download stays in the library on failure and preserves the original file on retry', async ({
  page,
}) => {
  const id = 'shared-9';
  const raw = JSON.stringify({ version: 1, record: buildReplayFixture({ seed: 9, hands: 1 }) });
  const item = {
    id,
    title: 'Evening game',
    createdAt: Date.now(),
    views: 3,
    sizeBytes: raw.length,
  };
  await page.route('**/replays*', async (route) => {
    if (route.request().resourceType() !== 'fetch') return route.continue();
    await route.fulfill({ json: { replays: [item] } });
  });
  let attempts = 0;
  await page.route(`**/replays/${id}/raw`, async (route) => {
    if (++attempts === 1) return route.fulfill({ status: 503, json: { error: 'unavailable' } });
    await route.fulfill({ contentType: 'application/json', body: raw });
  });
  const files: string[] = [];
  page.on('download', (file) => files.push(file.suggestedFilename()));
  await page.goto('/replays');
  await page.getByRole('tab', { name: 'Community' }).click();
  const button = page.getByTestId('download-cloud-replay');
  await button.click();
  await expect(page.getByTestId('replay-notice')).toContainText('Could not download');
  await expect(page).toHaveURL(/\/replays\/?$/);
  expect(files).toEqual([]);
  const ready = page.waitForEvent('download');
  await button.click();
  const file = await ready;
  expect(readFileSync(await file.path(), 'utf8')).toBe(raw);
  expect(files).toEqual([`mahjong-replay-${id}.json`]);
});

test('shared replay retries a transient failure and keeps JSON selectable on a narrow phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }),
  );
  const record = buildReplayFixture({ seed: 5, hands: 1 });
  let attempts = 0;
  await page.route(/\/replays\/shared-5$/, async (route) => {
    attempts++;
    if (attempts === 1) return route.fulfill({ status: 503 });
    await route.fulfill({ json: { id: 'shared-5', payload: { version: 1, record } } });
  });
  await page.goto('/replays?share=shared-5');
  const retry = page.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeInViewport({ ratio: 1 });
  await retry.click();
  await expect(page.getByTestId('replay-player')).toBeVisible({ timeout: 15000 });
  expect(attempts).toBe(2);
  const more = page.getByTestId('replay-more');
  await more.click();
  const download = page.getByTestId('download-cloud-replay');
  await expect(download).toHaveCount(1);
  await expect(download).toBeInViewport({ ratio: 1 });
  await page.getByTestId('replay-export').click();
  const input = page.getByTestId('replay-json-manual');
  await expect(input).toBeFocused();
  expect(JSON.parse(await input.inputValue()).record.header.id).toBe(record.header.id);
  await page.keyboard.press('Escape');
  await expect(input).toHaveCount(0);
  await expect(more).toBeFocused();
});

test('expired shared replays give a way back without an ineffective retry', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 320 });
  await page.route(/\/replays\/shared-5$/, (route) => route.fulfill({ status: 404 }));
  await page.goto('/replays?share=shared-5');
  const status = page.getByTestId('shared-replay-status');
  await expect(status).toContainText('expired');
  await expect(status.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  await status.getByRole('button', { name: 'Back to library' }).click();
  await expect(page).toHaveURL(/\/replays$/);
});

test('import in short landscape offers manual paste after denial and keeps its actions visible', async ({
  page,
}) => {
  await page.setViewportSize({ width: 740, height: 360 });
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: () => Promise.reject(new Error('private error details')) },
    }),
  );
  await page.goto('/replays');
  await page.getByRole('button', { name: 'Import replays' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Import replay' });
  await sheet.getByRole('button', { name: 'Paste from clipboard' }).click();
  const field = sheet.getByLabel('Paste replay JSON');
  await expect(sheet.getByRole('alert')).toContainText('Paste your replay');
  await expect(sheet).not.toContainText('private error details');
  await expect(field).toBeFocused();
  await field.fill('not a replay');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await page.setViewportSize({ width: 740, height: 280 });
  const submit = sheet.getByRole('button', { name: 'Import', exact: true });
  const cancel = sheet.getByRole('button', { name: 'Cancel' });
  await expect(submit).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await submit.click();
  await expect(sheet.getByRole('alert')).toBeVisible();
  await cancel.click();
  await expect(sheet).toHaveCount(0);
});

test('2D desktop event history seeks by frame and the map stays beside the board', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const id = await seedReplay(page);
  await page.goto(`/replays/${id}?frame=42`);
  const player = page.getByTestId('replay-player');
  const rows = page.getByTestId('replay-event-jump');
  await expect(rows.first()).toBeVisible();
  const older = rows.nth(5);
  const frame = Number((await older.innerText()).match(/^\d+/)?.[0]);
  expect(frame).toBeGreaterThan(0);
  expect(frame).toBeLessThan(42);
  await older.click();
  await expect(player).toHaveAttribute('data-cursor', String(frame - 1));
  await expect(rows.first()).toContainText(String(frame));
  await expect(rows.first()).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('[data-testid="replay-event-jump"][aria-current]')).toHaveCount(1);
  const events = page.getByTestId('replay-event-scroll');
  const scrollBefore = await events.evaluate((el) => {
    el.scrollTop = 48;
    return el.scrollTop;
  });
  expect(scrollBefore).toBeGreaterThan(0);
  const well = page.getByTestId('replay-discard-well');
  const before = await well.boundingBox();
  await page.getByTestId('toggle-replay-danger').click();
  await expect(page.getByTestId('replay-danger-close')).toBeVisible();
  expect(await well.boundingBox()).toEqual(before);
  const map = await page.getByTestId('replay-danger-overlay').boundingBox();
  expect(map!.x).toBeGreaterThan(before!.x + before!.width);
  await expect(page.getByTestId('replay-events')).toBeHidden();
  await page.getByTestId('replay-danger-close').click();
  await expect(rows.first()).toBeVisible();
  await expect(rows.first()).toContainText(String(frame));
  await expect.poll(() => events.evaluate((el) => el.scrollTop)).toBe(scrollBefore);
});

test('2D keeps a ten-tile hand together and the newest discard visible on rotation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const id = await seedReplay(page);
  await page.goto(`/replays/${id}?frame=82`);
  const hand = page.getByTestId('replay-bottom-hand');
  await expect(hand).toBeInViewport({ ratio: 1 });
  // The fixture has one meld and ten tiles. Leave room for the next draw
  // without sending the last tile to a row of its own.
  const row = await hand.boundingBox();
  expect(row!.height).toBeGreaterThanOrEqual(30);
  expect(row!.height).toBeLessThanOrEqual(42);
  const discards = page.getByTestId('replay-discard-scroll');
  await expect(discards).toBeVisible();
  // The fixture is past the claim window for Kwok Fai's 4 sou.
  const latest = discards.getByTestId('replay-latest-discard');
  await expect(latest).toBeInViewport({ ratio: 1 });
  await expect(latest).not.toHaveCSS('box-shadow', 'none');
  const dealer = page.getByTestId('replay-opponent-dealer');
  await expect(dealer).toHaveCount(0);
  await page.getByLabel('POV W').click();
  await expect(dealer).toBeInViewport({ ratio: 1 });
  await expect(dealer).toHaveAttribute('aria-label', 'Dealer');
  await page.setViewportSize({ width: 568, height: 320 });
  await expect(page.getByTestId('replay-player')).toHaveAttribute(
    'data-viewport',
    'phone-landscape',
  );
  await expect
    .poll(() =>
      discards.evaluate(
        (el) =>
          el.scrollHeight > el.clientHeight &&
          el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
      ),
    )
    .toBe(true);
  await expect(page.getByTestId('replay-ticker')).toBeVisible();
  await expect(latest).toBeInViewport({ ratio: 0.98 });
  await expect(dealer).toBeInViewport({ ratio: 1 });
});
