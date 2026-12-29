import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Response } from '@playwright/test';
import { EMPTY_LOBBY_LIST, EMPTY_LOBBY_SUMMARY, expect, test } from './_helpers';

/**
 * Verifies the default external worker route stubs registered in `_helpers.ts`:
 *   1. Loading `/` intercepts external `workers.dev` `/lobbies/summary` with
 *      the schema-valid zero-count payload, CORS header, zero TCP escape
 *      (`serverAddr() === null`), and zero console/page errors.
 *   2. Per-spec `page.route` handlers for `/lobbies/summary` override the
 *      default stub via Playwright's LIFO precedence.
 *   3. Local `?serverUrl=` `/lobbies/summary` requests (`127.0.0.1`) bypass the
 *      default stub so local test servers still receive real traffic.
 *   4. External `/stats/event` beacons receive `204` with CORS headers without
 *      escaping to the network.
 *   5. Contexts created via `browser.newContext()` inherit the same stub.
 *   6. The open-room list (`/lobbies`, filtered or not) comes back empty and an
 *      unknown room's preview (`/lobbies/:code`) as `404`, unless a spec answers.
 */

function isWorkersDev(rawUrl: string): boolean {
  try {
    return new URL(rawUrl).hostname.endsWith('.workers.dev');
  } catch {
    return false;
  }
}

test.describe('Hermetic external worker route stubs', () => {
  test('default stub intercepts *.workers.dev /lobbies/summary with zero errors', async ({
    page,
  }) => {
    const errors: string[] = [];
    const failedExternal: string[] = [];
    const externalResponses: Response[] = [];

    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('requestfailed', (req) => {
      if (isWorkersDev(req.url())) failedExternal.push(req.url());
    });
    page.on('response', (res) => {
      if (isWorkersDev(res.url())) externalResponses.push(res);
    });

    const summaryResponsePromise = page.waitForResponse(
      (res) => isWorkersDev(res.url()) && new URL(res.url()).pathname === '/lobbies/summary',
    );

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();

    const summaryRes = await summaryResponsePromise;
    expect(summaryRes.status()).toBe(200);
    expect(summaryRes.headers()['access-control-allow-origin']).toBe('*');
    expect(await summaryRes.json()).toEqual(EMPTY_LOBBY_SUMMARY);
    expect(await summaryRes.serverAddr()).toBeNull();

    // Wait briefly so any trailing mount effects surface before assertions.
    await page.waitForTimeout(300);

    expect(externalResponses.length).toBeGreaterThanOrEqual(1);
    for (const res of externalResponses) {
      expect(await res.serverAddr()).toBeNull();
    }
    expect(failedExternal).toEqual([]);
    await expect(page.getByTestId('lobby-live-activity')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('per-spec page.route overrides the default /lobbies/summary stub (LIFO)', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.route('**/lobbies/summary', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({
          openLobbies: 3,
          activeMatches: 1,
          totalPlayers: 5,
          totalViewers: 2,
        }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    const badge = page.getByTestId('lobby-live-activity');
    await expect(badge).toBeVisible({ timeout: 10_000 });
    await expect(badge).toContainText('3 open · 5 playing · 2 watching');
    expect(errors).toEqual([]);
  });

  test('local ?serverUrl= /lobbies/summary bypasses the default stub', async ({ page }) => {
    const errors: string[] = [];
    const externalRequests: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('request', (req) => {
      if (isWorkersDev(req.url())) externalRequests.push(req.url());
    });

    let localSummaryHits = 0;
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/lobbies/summary') {
        localSummaryHits += 1;
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(
          JSON.stringify({
            openLobbies: 4,
            activeMatches: 1,
            totalPlayers: 7,
            totalViewers: 0,
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;

    try {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`/?serverUrl=${encodeURIComponent(`http://127.0.0.1:${port}`)}`);

      await expect.poll(() => localSummaryHits, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
      const badge = page.getByTestId('lobby-live-activity');
      await expect(badge).toBeVisible({ timeout: 10_000 });
      await expect(badge).toContainText('4 open · 7 playing');
      expect(externalRequests).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('external /stats/event beacon returns 204 without escaping', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    const statsUrl = 'https://modern-mahjong-server.jzyrobert.workers.dev/stats/event';
    const responsePromise = page.waitForResponse((res) => res.url() === statsUrl);
    const clientStatus = await page.evaluate(async (url) => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ k: 'visit' }),
      });
      return res.status;
    }, statsUrl);
    const pwRes = await responsePromise;

    expect(clientStatus).toBe(204);
    expect(pwRes.status()).toBe(204);
    expect(pwRes.headers()['access-control-allow-origin']).toBe('*');
    expect(await pwRes.serverAddr()).toBeNull();
    expect(errors).toEqual([]);
  });

  test('Browse finds no rooms and an unknown room has no preview, without escaping', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    const external = (path: string) =>
      page.waitForResponse(
        (res) => isWorkersDev(res.url()) && new URL(res.url()).pathname === path,
      );

    const preview = external('/lobbies/ABCDE');
    await page.goto('/?join=ABCDE');
    const previewRes = await preview;
    expect(previewRes.status()).toBe(404);
    expect(previewRes.headers()['access-control-allow-origin']).toBe('*');
    expect(await previewRes.serverAddr()).toBeNull();
    await expect(page.getByTestId('invite-room-preview')).toHaveCount(0);

    const list = external('/lobbies');
    await page.getByRole('button', { name: 'Browse open lobbies' }).click();
    const listRes = await list;
    expect(listRes.status()).toBe(200);
    expect(listRes.headers()['access-control-allow-origin']).toBe('*');
    expect(await listRes.json()).toEqual(EMPTY_LOBBY_LIST);
    expect(await listRes.serverAddr()).toBeNull();

    // Filters travel in the query, and the page must be allowed to read the answer.
    const filtered = await page.evaluate(
      async (url) => {
        const res = await fetch(url);
        return res.json();
      },
      `${new URL(listRes.url()).origin}/lobbies?faanMin=3`,
    );
    expect(filtered).toEqual(EMPTY_LOBBY_LIST);
    expect(pageErrors).toEqual([]);
  });

  test('per-spec page.route overrides the default /lobbies stub (LIFO)', async ({ page }) => {
    await page.route(
      (url) => url.pathname === '/lobbies',
      (route) =>
        route.fulfill({
          status: 503,
          headers: { 'Access-Control-Allow-Origin': '*' },
          json: { error: 'lobbies unavailable' },
        }),
    );
    await page.goto('/');
    const list = page.waitForResponse((res) => new URL(res.url()).pathname === '/lobbies');
    await page.getByRole('button', { name: 'Browse open lobbies' }).click();
    expect((await list).status()).toBe(503);
  });

  test('browser.newContext() inherits external /lobbies/summary stub', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      page.on('pageerror', (e) => errors.push(String(e)));

      const summaryResponsePromise = page.waitForResponse(
        (res) => isWorkersDev(res.url()) && new URL(res.url()).pathname === '/lobbies/summary',
      );
      await page.goto('/');
      const summaryRes = await summaryResponsePromise;
      expect(summaryRes.status()).toBe(200);
      expect(await summaryRes.json()).toEqual(EMPTY_LOBBY_SUMMARY);
      expect(await summaryRes.serverAddr()).toBeNull();
      expect(errors).toEqual([]);
    } finally {
      await ctx.close();
    }
  });

  test('context.newPage() inherits the default stub and context.route overrides it (LIFO)', async ({
    context,
  }) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 800 });

    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    const defaultSummaryPromise = page.waitForResponse(
      (res) => isWorkersDev(res.url()) && new URL(res.url()).pathname === '/lobbies/summary',
    );
    await page.goto('/');
    const defaultRes = await defaultSummaryPromise;
    expect(defaultRes.status()).toBe(200);
    expect(await defaultRes.json()).toEqual(EMPTY_LOBBY_SUMMARY);
    expect(await defaultRes.serverAddr()).toBeNull();

    await context.route('**/lobbies/summary', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({
          openLobbies: 2,
          activeMatches: 1,
          totalPlayers: 4,
          totalViewers: 0,
        }),
      });
    });

    await page.goto('/');
    const badge = page.getByTestId('lobby-live-activity');
    await expect(badge).toBeVisible({ timeout: 10_000 });
    await expect(badge).toContainText('2 open · 4 playing');
    expect(errors).toEqual([]);
  });
});
