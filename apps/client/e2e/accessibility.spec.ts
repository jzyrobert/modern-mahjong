import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';
import type { AxeResults, RunOptions } from 'axe-core';
import { expect, pinPuzzleDate, test } from './_helpers';
import { seedReplay } from './_helpers-replay';

/**
 * Opens every page and the main dialogs and fails on whatever axe-core calls
 * serious or critical: a control without a name, text too faint to read, a
 * dialog nobody can tell apart, a scrolling area a keyboard can't reach.
 */

const PAGES = [
  '/',
  '/learn',
  '/tiles',
  '/puzzle',
  '/calculator',
  '/replays',
  '/replays/no-such-replay',
  '/no-such-page',
];

const VIEWPORTS = {
  phone: { width: 360, height: 640 },
  'sideways phone': { width: 844, height: 390 },
  desktop: { width: 1280, height: 800 },
};

const AXE = createRequire(__filename).resolve('axe-core/axe.min.js');
const OPTIONS: RunOptions = {
  resultTypes: ['violations'],
  runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  rules: {
    // Promoted from experimental into wcag21a in axe-core 4.14. Disabled here
    // because Mahjong tile buttons intentionally pair visual Hanzi glyphs (e.g.
    // 一萬) with spoken English aria-labels ("1 Character", "6 man, tap to
    // discard"), and RNW <Pressable accessibilityLabel={title}> rows/cards keep
    // concise accessible names rather than concatenating subtitle/hint text.
    'label-content-name-mismatch': { enabled: false },
  },
};

/** Check what is on screen now. Problems are collected, so one run shows them all. */
async function check(page: Page, what: string): Promise<void> {
  if (!(await page.evaluate(() => 'axe' in globalThis))) await page.addScriptTag({ path: AXE });
  // Half-faded text has half its contrast. Dialogs fade in by script, everything else by CSS.
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('[data-testid="dialog-card"]')).every(
      (card) => getComputedStyle(card).opacity === '1',
    ),
  );
  const problems = await page.evaluate(async (options) => {
    const { axe } = globalThis as unknown as {
      axe: { run(root: Document, options: unknown): Promise<AxeResults> };
    };
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY)
        .map((a) => a.finished.catch(() => {})),
    );
    const { violations } = await axe.run(document, options);
    return violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`));
  }, OPTIONS);
  expect.soft(problems, what).toEqual([]);
}

test.beforeEach(async ({ page }) => {
  await pinPuzzleDate(page);
  await page.addInitScript(() => {
    // The player deals, so the hand can be played.
    Object.assign(globalThis, { __MAHJONG_TEST_SEED__: 5, __MAHJONG_TEST_SHUFFLE_MS__: 0 });
    localStorage.setItem('mj.settings.v1', JSON.stringify({ animations: false, sound: false }));
  });
});

for (const locale of ['en', 'zh-HK', 'zh-Hans']) {
  test(`rules guides in ${locale} keep their headings and table semantics on phones`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    for (const article of ['how-to-play', 'scoring']) {
      const route = locale === 'en' ? `/${article}/` : `/${locale}/${article}/`;
      await page.goto(route);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(page.getByRole('main')).toHaveCount(1);
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      if (article === 'scoring') {
        await expect(page.getByRole('table')).toHaveCount(5);
        await expect(page.getByRole('rowheader')).toHaveCount(33);
        await expect(page.getByRole('columnheader')).toHaveCount(15);
      }
      await check(page, route);
    }
  });
}

for (const [name, viewport] of Object.entries(VIEWPORTS)) {
  test(`${name}: every page is accessible and has one main part`, async ({ page }) => {
    await page.setViewportSize(viewport);
    for (const path of PAGES) {
      await page.goto(path);
      await expect(page.getByRole('main'), path).toHaveCount(1);
      await expect(page.getByRole('main').getByRole('button').first()).toBeVisible();
      await check(page, path);
    }
  });

  test(`${name}: so are the waiting room, the table and the dialogs`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    for (const id of ['lobby-settings-button', 'lobby-stats-button']) {
      await page.getByTestId(id).click();
      await expect(page.getByRole('dialog')).toHaveCount(1);
      await check(page, id);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }

    await page.getByRole('button', { name: 'Play vs bots' }).click();
    const start = page.getByRole('button', { name: 'Start match' });
    await expect(start).toBeVisible();
    await expect(page.getByRole('main')).toHaveCount(1);
    await check(page, 'waiting room');

    await start.click();
    await expect(page.getByTestId('own-hand-tile').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Opening rolls')).toHaveCount(0);
    await check(page, 'table');
    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.getByRole('dialog', { name: 'Menu' })).toHaveCount(1);
    await check(page, 'menu');
  });

  test(`${name}: so are a saved replay and its review`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const id = await seedReplay(page);
    await page.reload();
    await expect(page.getByTestId('download-local-replay').first()).toBeVisible();
    await expect(page.getByRole('main')).toHaveCount(1);
    await check(page, 'library');
    await page.goto(`/replays/${id}?frame=60`);
    await expect(page.getByTestId('replay-review')).toBeVisible();
    await expect(page.getByRole('main')).toHaveCount(1);
    await check(page, 'replay');
    await page.getByTestId('replay-review').click();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await check(page, 'review');
  });
}

test('an unknown address says so, in the language of the player, and leads back', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem('mj.settings.v1', JSON.stringify({ locale: 'zh-HK' }));
  });
  await page.goto('/no-such-page');
  await expect(page.getByRole('heading', { name: '找不到這個頁面' })).toBeVisible();
  await page.getByRole('button', { name: '返回大廳' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByTestId('lobby-settings-button')).toBeVisible();
  expect(errors).toEqual([]);
});

test('on a sideways phone the lesson text scrolls by keyboard and fades while there is more', async ({
  page,
}) => {
  await page.setViewportSize(VIEWPORTS['sideways phone']);
  await page.goto('/learn');
  const text = page.getByRole('region');
  await expect(page.getByTestId('course-more-below')).toBeVisible();
  await text.focus();
  await page.keyboard.press('End');
  await expect(page.getByTestId('course-more-below')).toHaveCount(0);
  expect(await text.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});
