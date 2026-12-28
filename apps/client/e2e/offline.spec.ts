import { execFileSync } from 'node:child_process';
import {
  cpSync,
  createReadStream,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './_helpers';

/**
 * The installed web app: playing offline after one visit, and what a new deploy
 * does to the files already on the device. Every test serves the export itself,
 * so it can take the site down or redeploy it.
 */

const CLIENT = path.resolve(__dirname, '..');
const DIST = path.join(CLIENT, 'dist');
const JS_DIR = '_expo/static/js/web';

const CONTENT_TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.mp3': 'audio/mpeg',
  '.png': 'image/png',
  '.wav': 'audio/wav',
};

/** Serve an export the way Cloudflare Pages does: a path it doesn't know gets the app's HTML, not a 404. */
async function serve(dir: string) {
  const site = { dir, url: '', stop: async () => {} };
  const server = createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://site').pathname);
    const file =
      [pathname, `${pathname}.html`, `${pathname}/index.html`]
        .map((p) => path.join(site.dir, p))
        .find((p) => existsSync(p) && statSync(p).isFile()) ?? path.join(site.dir, 'index.html');
    res.writeHead(200, {
      'content-type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': 'public, max-age=0, must-revalidate',
    });
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((done) => server.listen(0, done));
  // The app skips its service worker on plain `localhost`. Browsers resolve this
  // name to the same machine and trust it just the same.
  site.url = `http://mj.localhost:${(server.address() as AddressInfo).port}/`;
  site.stop = async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  };
  return site;
}

/** The URL path of a build's `entry` or `scenes` (three.js) script. */
function script(dir: string, name: 'entry' | 'scenes'): string {
  const file = readdirSync(path.join(dir, JS_DIR)).find((f) => f.startsWith(`${name}-`));
  if (!file) throw new Error(`${dir} has no ${name} script — run export-web first`);
  return `/${JS_DIR}/${file}`;
}

/** A second deploy of the same app: every script gets a new content hash, as after any code change. */
function nextBuild(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mj-build-'));
  cpSync(DIST, dir, { recursive: true });
  const renames = readdirSync(path.join(dir, JS_DIR)).map((from) => {
    const to = from.replace(/[0-9a-f]{32}/, (hash) => [...hash].reverse().join(''));
    renameSync(path.join(dir, JS_DIR, from), path.join(dir, JS_DIR, to));
    return { from, to };
  });
  for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    if (!/\.(html|js)$/.test(file)) continue;
    let text = readFileSync(path.join(dir, file), 'utf8');
    for (const { from, to } of renames) text = text.replaceAll(from, to);
    writeFileSync(path.join(dir, file), text);
  }
  execFileSync(process.execPath, [path.join(CLIENT, 'scripts/build-sw.mjs'), dir]);
  return dir;
}

/** Resolves once the app's files are on the device and the worker serves this page. */
async function installed(page: Page): Promise<void> {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
    timeout: 30_000,
  });
}

/** Every file held for offline use, by path. */
function heldFiles(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const caches = await Promise.all(
      (await window.caches.keys()).map(async (key) => (await window.caches.open(key)).keys()),
    );
    return caches.flat().map((req) => new URL(req.url).pathname);
  });
}

test('opens and deals a solo match offline after one visit', async ({ page }) => {
  test.slow(); // renders the 3D table, which a loaded CI shard draws at a frame or two a second
  await page.addInitScript(() => {
    (globalThis as { __MAHJONG_TEST_RENDERER__?: string }).__MAHJONG_TEST_RENDERER__ = '3d';
  });
  const site = await serve(DIST);
  await page.goto(site.url);
  await installed(page);
  await site.stop();

  await page.reload();
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await expect(page.getByTestId('lobby-table-3d')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.getByTestId('own-hand-tile').first()).toBeVisible({ timeout: 30_000 });

  // Any other address opens too, not just the one that was visited.
  await page.goto(new URL('/tiles', site.url).href);
  await expect(page.getByText('Characters').first()).toBeVisible({ timeout: 20_000 });
});

test('the offline rules guides open the illustrated hand in the calculator', async ({ page }) => {
  const site = await serve(DIST);
  try {
    await page.goto(site.url);
    await installed(page);
  } finally {
    await site.stop();
  }
  const learn = page.getByRole('link', { name: 'How to play', exact: true });
  await expect(learn).toHaveAttribute('href', '/how-to-play/');
  await expect(page.getByRole('link', { name: 'Scoring guide', exact: true })).toHaveAttribute(
    'href',
    '/scoring/',
  );
  await learn.click();
  await expect(page.getByRole('heading', { name: /How to play/ })).toBeVisible();
  await expect(page.locator('.bar')).toHaveCSS('display', 'flex');
  await expect
    .poll(() => page.locator('figure img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await page.getByRole('link', { name: 'Scoring', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Scoring in faan/ })).toBeVisible();
  for (const locale of ['zh-HK', 'zh-Hans']) {
    await page.locator(`footer [hreflang="${locale}"]`).click();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page.locator('tbody tr')).toHaveCount(33);
    await page.locator(`header nav a[href="/${locale}/how-to-play/"]`).click();
    await expect(page.locator('h1')).toContainText('玩法');
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await page.locator(`header nav a[href="/${locale}/scoring/"]`).click();
  }
  await page.locator('footer [hreflang="en"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.locator('figure a').click();
  await expect(page.getByTestId('calculator-mode-win')).toContainText('3 faan');
});

test('plays its sounds offline, whole or by byte range', async ({ page }) => {
  const sounds = path.join(DIST, 'assets/assets/sounds');
  const name = readdirSync(sounds)[0]!;
  const bytes = readFileSync(path.join(sounds, name));
  const site = await serve(DIST);
  await page.goto(site.url);
  await installed(page);
  await site.stop();

  const get = (range?: string) =>
    page.evaluate(
      async ({ url, range }) => {
        const res = await fetch(url, range ? { headers: { Range: range } } : {});
        return {
          status: res.status,
          contentRange: res.headers.get('Content-Range'),
          bytes: [...new Uint8Array(await res.arrayBuffer())],
        };
      },
      { url: `/assets/assets/sounds/${name}`, range },
    );
  expect(await get()).toEqual({ status: 200, contentRange: null, bytes: [...bytes] });
  expect(await get('bytes=0-1')).toEqual({
    status: 206,
    contentRange: `bytes 0-1/${bytes.length}`,
    bytes: [...bytes.subarray(0, 2)],
  });
  expect(await get('bytes=1000-')).toEqual({
    status: 206,
    contentRange: `bytes 1000-${bytes.length - 1}/${bytes.length}`,
    bytes: [...bytes.subarray(1000)],
  });
  const duration = await page.evaluate(
    (url) =>
      new Promise((resolve) => {
        const audio = new Audio(url);
        audio.onloadedmetadata = () => resolve(audio.duration);
        audio.onerror = () => resolve(audio.error?.message);
      }),
    `/assets/assets/sounds/${name}`,
  );
  expect(duration).toBeGreaterThan(0);
});

test('a new deploy leaves an open tab on its own build, then replaces the old files', async ({
  page: tab,
  context,
}) => {
  test.slow(); // installs the whole app twice
  const site = await serve(DIST);
  const next = nextBuild();
  await tab.goto(site.url);
  await installed(tab);

  site.dir = next;
  await tab.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    await reg.update();
  });
  // Not `waitForFunction`, which takes the promise of an async check for a yes.
  await expect
    .poll(() => tab.evaluate(async () => (await navigator.serviceWorker.ready).waiting !== null), {
      timeout: 30_000,
    })
    .toBe(true);

  // The server has already dropped this script, and the tab hasn't asked for it yet.
  const oldScenes = script(DIST, 'scenes');
  const fetched = await tab.evaluate(async (url) => {
    const res = await fetch(url);
    return { type: res.headers.get('Content-Type'), size: (await res.blob()).size };
  }, oldScenes);
  expect(fetched).toEqual({
    type: 'application/javascript',
    size: statSync(path.join(DIST, oldScenes)).size,
  });

  await tab.close();
  const newScripts = [script(next, 'entry'), script(next, 'scenes')].sort();
  // Chrome hands over a moment after the last tab has gone, so an app reopened at
  // once can still find the old worker in charge.
  await expect(async () => {
    const page = await context.newPage();
    await page.goto(site.url);
    const scripts = (await heldFiles(page)).filter((file) => file.endsWith('.js'));
    await page.close();
    expect(scripts.sort()).toEqual(newScripts);
  }).toPass({ timeout: 20_000 });

  // What is left is the new build, whole.
  await site.stop();
  const page = await context.newPage();
  await page.goto(site.url);
  await expect(page.getByRole('button', { name: 'Play vs bots' })).toBeVisible();
  rmSync(next, { recursive: true, force: true });
});
