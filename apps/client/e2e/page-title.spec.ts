import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { expect, test } from './_helpers';

/**
 * Every page names itself in the browser tab, in history and to screen readers,
 * and declares the language it is written in.
 */

const EXPORTED_TITLES = {
  'index.html': ['Modern Mahjong'],
  'match.html': ['Match · Modern Mahjong'],
  'calculator.html': ['Hand Calculator · Modern Mahjong'],
  'puzzle.html': ['Daily Puzzle · Modern Mahjong'],
  'learn.html': ['Beginner Course · Modern Mahjong'],
  'tiles.html': ['Tile reference · Modern Mahjong'],
  '+not-found.html': ['Page not found · Modern Mahjong'],
  [join('replays', 'index.html')]: ['Replays · Modern Mahjong'],
  [join('replays', '[id].html')]: ['Replays · Modern Mahjong'],
  // The guide export writes a separate document for each language.
  [join('how-to-play', 'index.html')]: ['How to Play Hong Kong Mahjong | Modern Mahjong'],
  [join('scoring', 'index.html')]: ['Hong Kong Mahjong Scoring and Faan Table | Modern Mahjong'],
  [join('zh-HK', 'how-to-play', 'index.html')]: ['港式麻雀玩法入門 | Modern Mahjong'],
  [join('zh-HK', 'scoring', 'index.html')]: ['港式麻雀計番表 | Modern Mahjong'],
  [join('zh-Hans', 'how-to-play', 'index.html')]: ['港式麻将玩法指南 | Modern Mahjong'],
  [join('zh-Hans', 'scoring', 'index.html')]: ['港式麻将计番与番数表 | Modern Mahjong'],
};

// The production host serves each route's own file. The test server answers
// app routes with `index.html`, so this reads the export instead.
test('each exported page has one title before any script runs', () => {
  const dist = join(test.info().config.rootDir, '../dist');
  const titles: Record<string, string[]> = {};
  for (const file of readdirSync(dist, { recursive: true, encoding: 'utf8' })) {
    // expo-router renders this one outside the app's layout.
    if (!file.endsWith('.html') || file.startsWith('_sitemap')) continue;
    const html = readFileSync(join(dist, file), 'utf8');
    const language = file.startsWith('zh-') ? file.split(sep)[0] : 'en';
    expect(html.match(/<html\b[^>]*\slang="([^"]+)"/)?.[1], file).toBe(language);
    titles[file] = [...html.matchAll(/<title[^>]*>([^<]*)<\/title>/g)].map((m) => m[1]!);
  }
  expect(titles).toEqual(EXPORTED_TITLES);
});

test('title and page language follow navigation and the language setting', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const html = page.locator('html');
  await page.goto('/tiles');
  await expect(page).toHaveTitle('Tile reference · Modern Mahjong');
  await expect(html).toHaveAttribute('lang', 'en');
  await page.getByTestId('tiles-back').click();
  await expect(page).toHaveTitle('Modern Mahjong');

  await page.getByTestId('lobby-settings-button').click();
  await page.getByTestId('locale-zh-HK').click();
  await expect(html).toHaveAttribute('lang', 'zh-HK');
  await page.keyboard.press('Escape');
  await page.getByTestId('hand-calculator-button').click();
  await expect(page).toHaveTitle('牌型計番機 · Modern Mahjong');

  // The served page is in English until the stored setting is read.
  await page.reload();
  await expect(page).toHaveTitle('牌型計番機 · Modern Mahjong');
  await expect(html).toHaveAttribute('lang', 'zh-HK');
});
