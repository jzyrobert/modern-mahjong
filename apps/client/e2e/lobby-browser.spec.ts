import { expect, test } from './_helpers';
import { startTestServer, type TestServerHandle } from './test-server/server.js';

/**
 * End-to-end coverage for the lobby browser feature:
 *   1. Two browser contexts each host a separate online match against
 *      the in-process MatchSession-backed test server.
 *   2. A third context opens the lobby browser modal and asserts both
 *      rooms appear with the correct host names + codes.
 *   3. The third context clicks Watch on one of them and asserts the
 *      SpectatorView renders (WATCHING badge + Stop watching button).
 *
 * The test server now serves both WS (existing match-room upgrades)
 * and HTTP `GET /lobbies` on the same port; `fetchLobbyList` rewrites
 * `ws://` → `http://` so the production client path works unmodified
 * against the test fixture.
 */

let server: TestServerHandle;
let serverUrl: string;

test.beforeAll(async () => {
  server = await startTestServer(0);
  serverUrl = `ws://127.0.0.1:${server.port}`;
});

test.afterAll(async () => {
  await server.close();
});

test('lobby browser: lists active rooms and supports Watch into a spectator view', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const hostA = await browser.newContext();
  const hostB = await browser.newContext();
  const viewer = await browser.newContext();
  const contexts = [hostA, hostB, viewer];
  const seed = [
    ['p-alice', 'Alice'],
    ['p-bob', 'Bob'],
    ['p-viewer', 'Viewer'],
  ] as const;
  await Promise.all(
    contexts.map((ctx, i) =>
      ctx.addInitScript(
        ([id, name]) => {
          localStorage.setItem('mahjong.playerId', id);
          localStorage.setItem('mahjong.displayName', name);
        },
        [seed[i]![0], seed[i]![1]] as const,
      ),
    ),
  );

  const pageA = await hostA.newPage();
  const pageB = await hostB.newPage();
  const pageV = await viewer.newPage();

  try {
    // Host A creates match AAAAA.
    await pageA.goto(`/?serverUrl=${encodeURIComponent(serverUrl)}`);
    await pageA.getByLabel('Match code').fill('AAAAA');
    await pageA.getByLabel('Match code').press('Enter');
    await expect(pageA.getByRole('heading', { name: 'Lobby' })).toBeVisible({ timeout: 15_000 });

    // Host B creates match BBBBB.
    await pageB.goto(`/?serverUrl=${encodeURIComponent(serverUrl)}`);
    await pageB.getByLabel('Match code').fill('BBBBB');
    await pageB.getByRole('button', { name: 'Join match' }).click();
    await expect(pageB.getByRole('heading', { name: 'Lobby' })).toBeVisible({ timeout: 15_000 });

    // Viewer opens the menu and the lobby browser modal.
    await pageV.goto(`/?serverUrl=${encodeURIComponent(serverUrl)}`);
    await expect(pageV.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible({
      timeout: 15_000,
    });
    await pageV.getByRole('button', { name: 'Browse open lobbies' }).click();
    const browserDialog = pageV.getByRole('dialog', { name: 'Browse open lobbies' });
    await expect(browserDialog).toBeVisible();

    // Both rooms appear in the picker. Match by code; the host name
    // sits in the same row so we can assert it independently.
    await expect(pageV.getByText('#AAAAA')).toBeVisible({ timeout: 10_000 });
    await expect(pageV.getByText('#BBBBB')).toBeVisible();
    await expect(pageV.getByText('Alice', { exact: true })).toBeVisible();
    await expect(pageV.getByText('Bob', { exact: true })).toBeVisible();

    // Click Watch on Alice's row. Both rows have a Watch button, so
    // we anchor on the row containing #AAAAA first.
    const aliceRow = pageV
      .locator('div')
      .filter({ has: pageV.getByText('#AAAAA') })
      .filter({ has: pageV.getByRole('button', { name: 'Watch' }) })
      .last();
    // The list must remain scrollable when filters and controls fill a short screen.
    const watch = aliceRow.getByRole('button', { name: 'Watch' });
    await pageV.setViewportSize({ width: 844, height: 390 });
    const openSeats = browserDialog.getByTestId('lobby-filter-open-seats');
    // Changing the filter clears the old rows. Wait for the filtered
    // response before interacting with the replacement buttons.
    await Promise.all([
      pageV.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          response.ok() &&
          url.pathname === '/lobbies' &&
          url.searchParams.get('hasOpenSeat') === 'true'
        );
      }),
      openSeats.click(),
    ]);
    await expect(openSeats).toHaveAttribute('aria-checked', 'true');
    const join = aliceRow.getByRole('button', { name: 'Join' });
    await join.click({ trial: true });
    await expect(join).toBeInViewport({ ratio: 0.99 });
    await watch.click({ trial: true });
    await expect(watch).toBeInViewport({ ratio: 0.99 });

    await pageV.setViewportSize({ width: 390, height: 844 });
    await expect(openSeats).toHaveAttribute('aria-checked', 'true');
    await watch.click();

    // SpectatorView mounted — "Stop watching" and WATCHING badge are
    // unique to that surface.
    await expect(pageV.getByRole('button', { name: 'Stop watching' })).toBeVisible({
      timeout: 10_000,
    });
    await expect(pageV.getByText('WATCHING', { exact: true })).toBeVisible();

    // Three seats are open, but a reload keeps watching rather than taking one.
    await pageV.goto(`${pageV.url()}&serverUrl=${encodeURIComponent(serverUrl)}`);
    await expect(pageV.getByText('WATCHING', { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(pageA.getByText('Viewer', { exact: true })).toBeHidden();
  } finally {
    await Promise.all(contexts.map((ctx) => ctx.close()));
  }
});

test('rotating into the landscape lobby keeps Join LAN above the chooser', async ({ page }) => {
  // The landscape chooser mounts later than the lobby's persistent dialogs.
  // Checking the bounding box or filling an obscured input misses a reversed stack.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('lobby-stats-button').click();
  await page.getByTestId('stats-yaku-mastery').waitFor();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('stats-yaku-mastery')).toBeHidden();
  await page.setViewportSize({ width: 740, height: 360 });
  await page.getByTestId('mode-lan').click();
  await expect(page.getByText(/To host in a browser, create an online match/)).toBeVisible();
  await page.getByRole('button', { name: 'Join LAN match' }).click();
  const form = page.getByRole('dialog', { name: 'Join LAN match' });
  const url = form.getByLabel('Host URL');
  await url.click({ timeout: 5_000 });
  await url.fill('http://192.168.1.42:7777');
  await page.setViewportSize({ width: 740, height: 280 });
  await form.getByLabel('Match code').click();
  await page.keyboard.type('abcde');
  // Check pointer access without connecting to a host.
  await form.getByRole('button', { name: 'Join match' }).click({ trial: true });
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole('button', { name: 'Join LAN match' })).toBeVisible();
});

test('LAN actions stay reachable above the keyboard and a resize keeps the entered address', async ({
  page,
}) => {
  await page.setViewportSize({ width: 740, height: 360 });
  await page.goto('/');
  await page.getByTestId('mode-lan').click();
  await page.getByRole('button', { name: 'Join LAN match' }).click();
  const dialog = page.getByRole('dialog', { name: 'Join LAN match' });
  const url = dialog.getByLabel('Host URL');
  const code = dialog.getByLabel('Match code');
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  const join = dialog.getByRole('button', { name: 'Join match' });
  await expect(cancel).toBeInViewport({ ratio: 0.99 });
  await expect(join).toBeInViewport({ ratio: 0.99 });
  await expect(join).toBeDisabled();
  await url.fill('http://192.168.1.42:7777');
  await page.setViewportSize({ width: 740, height: 280 });
  await code.fill('abcde');
  await expect(cancel).toBeInViewport({ ratio: 0.99 });
  await expect(join).toBeInViewport({ ratio: 0.99 });
  await expect(join).toBeEnabled();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(url).toHaveValue('http://192.168.1.42:7777');
  await expect(code).toHaveValue('ABCDE');
  await cancel.click();
  await expect(dialog).toBeHidden();
});

test('a narrow lobby browser shows exact minimums and a way to clear the search', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const requests: string[] = [];
  await page.route(
    (url) => url.pathname === '/lobbies',
    async (route) => {
      requests.push(new URL(route.request().url()).search);
      await route.fulfill({
        headers: { 'Access-Control-Allow-Origin': '*' },
        json: { lobbies: [] },
      });
    },
  );
  await page.goto(`/?serverUrl=${encodeURIComponent(serverUrl)}`);
  await page.getByRole('button', { name: 'Browse open lobbies' }).click();
  const modal = page.getByRole('dialog', { name: 'Browse open lobbies' });
  const filters = modal.getByTestId('lobby-browser-filters');
  const faan = filters.getByRole('radiogroup', { name: 'Minimum faan' });
  const group = filters.getByRole('radiogroup', { name: 'Match length' });
  for (const row of [faan, group]) {
    await expect(row).toBeVisible();
    const boxes = await row
      .getByRole('radio')
      .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
    expect(new Set(boxes.map((box) => box.y)).size).toBe(1);
    for (const box of boxes) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(320);
    }
  }
  await faan.getByRole('radio', { name: '3 faan' }).click();
  await expect(modal.getByText('No lobbies match these filters.')).toBeVisible();
  expect(requests.at(-1)).toBe('?faanMin=3');
  await filters.getByRole('button', { name: 'Clear filters' }).click();
  await expect(faan.getByRole('radio', { name: 'Any faan' })).toBeChecked();
  await expect.poll(() => requests.at(-1)).toBe('');
});
