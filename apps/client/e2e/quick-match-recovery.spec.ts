import type { Page, Route } from '@playwright/test';
import { expect, test } from './_helpers';
import { startTestServer, type TestServerHandle } from './test-server/server.js';

/**
 * Getting to an online table when the way there is slow or the table is full:
 * the player can always cancel, and a full Quick Match table leads to another.
 * The page talks to a real test server, except for the rooms and searches that
 * a test answers itself.
 */

let server: TestServerHandle;
let serverParam: string;

test.beforeAll(async () => {
  server = await startTestServer(0);
  serverParam = `serverUrl=${encodeURIComponent(`ws://127.0.0.1:${server.port}`)}`;
});

test.afterAll(async () => {
  await server.close();
});

type RoomAnswer = 'silent' | 'full' | 'closed';

/** Script some rooms. Returns the code of every room dialled, in order. */
async function scriptRooms(page: Page, rooms: Record<string, RoomAnswer>): Promise<string[]> {
  const dialled: string[] = [];
  await page.routeWebSocket(/\/parties\//, (ws) => {
    const code = new URL(ws.url()).pathname.split('/').pop() ?? '';
    dialled.push(code);
    const answer = rooms[code];
    if (answer === undefined) ws.connectToServer();
    else if (answer === 'closed') void ws.close();
    else {
      ws.onMessage(() => {
        if (answer === 'full') {
          ws.send(JSON.stringify({ t: 'error', code: 'ROOM_FULL', message: 'room is full' }));
        }
      });
    }
  });
  return dialled;
}

const sendToTable = (route: Route, matchCode: string) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify({ matchCode, created: false }),
  });

/** Answer the first searches with `codes`; the server answers the rest. */
async function scriptSearches(page: Page, codes: string[]): Promise<{ count: number }> {
  const searches = { count: 0 };
  await page.route('**/quick-match', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const code = codes[searches.count];
    searches.count += 1;
    return code === undefined ? route.fallback() : sendToTable(route, code);
  });
  return searches;
}

const quickMatch = (page: Page) => page.getByTestId('quick-match-button');
const cancel = (page: Page) => page.getByTestId('join-cancel');
const codeField = (page: Page) => page.getByLabel('Match code');

async function expectSeated(page: Page): Promise<void> {
  await expect(page.getByTestId('quick-match-countdown')).toBeVisible({ timeout: 15_000 });
}

async function expectTouchSize(page: Page): Promise<void> {
  const box = await cancel(page).boundingBox();
  expect(box).not.toBeNull();
  // Playwright can report a 44 px box as 43.99998.
  const px = (n: number) => Math.round(n * 1000) / 1000;
  expect(px(box!.width)).toBeGreaterThanOrEqual(44);
  expect(px(box!.height)).toBeGreaterThanOrEqual(44);
}

test('a search can be cancelled from the keyboard, and its late answer is ignored', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const dialled = await scriptRooms(page, { BUSY2: 'silent' });
  const held: Route[] = [];
  await page.route('**/quick-match', async (route) => {
    if (route.request().method() !== 'POST' || held.length > 0) return route.fallback();
    held.push(route);
  });
  await page.goto(`/?${serverParam}`);

  await quickMatch(page).click();
  await expect(cancel(page)).toBeFocused();
  await expect(cancel(page)).toBeInViewport({ ratio: 1 });
  await expectTouchSize(page);
  await expect(quickMatch(page)).toBeDisabled();
  await expect.poll(() => held.length).toBe(1);

  await page.keyboard.press('Enter');
  await expect(cancel(page)).toHaveCount(0);
  await expect(quickMatch(page)).toBeEnabled();
  await expect(quickMatch(page)).toBeFocused();
  await expect(codeField(page)).toHaveValue('');

  // The page has hung up, so the browser may refuse the answer.
  await sendToTable(held[0]!, 'BUSY2').catch(() => {});
  await quickMatch(page).click();
  await expectSeated(page);
  expect(dialled).toHaveLength(1);
  expect(dialled).not.toContain('BUSY2');
});

test('a connection that hangs can be cancelled, and leaves only the typed code', async ({
  page,
}) => {
  const dialled = await scriptRooms(page, { SWXYZ: 'silent', BUSY2: 'silent' });
  await scriptSearches(page, ['BUSY2']);
  await page.goto(`/?${serverParam}`);

  // The room of a Quick Match shows while it is joined, and not after.
  await quickMatch(page).click();
  await expect(codeField(page)).toHaveValue('BUSY2');
  await cancel(page).click();
  await expect(codeField(page)).toHaveValue('');
  await expect(quickMatch(page)).toBeEnabled();

  // On a short phone the row starts below the fold. English comes last: the rest needs it.
  for (const [width, height, locale, status] of [
    [568, 320, 'zh-Hans', '正在连接…'],
    [320, 568, 'zh-HK', '連線中…'],
    [568, 320, 'en', 'Connecting…'],
    [320, 568, 'en', 'Connecting…'],
  ] as const) {
    await test.step(`${width}x${height} ${locale}`, async () => {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        (l) => localStorage.setItem('mj.settings.v1', JSON.stringify({ locale: l })),
        locale,
      );
      await page.goto(`/?${serverParam}`);
      const card = page.getByTestId('mode-online');
      const field = card.getByRole('textbox');
      await field.fill('SWXYZ');
      await field.press('Enter');
      await expect(cancel(page)).toBeFocused();
      const pending = page.getByTestId('join-pending');
      await expect(pending).toBeInViewport({ ratio: 1 });
      // Only the status: never the server's address.
      await expect(pending.locator('> :first-child')).toHaveText(status);
      // Nothing, such as the app bar, lies over it.
      await cancel(page).click({ trial: true });
      await expectTouchSize(page);
      await expect(quickMatch(page)).toBeDisabled();
      await expect(card.getByRole('button').first()).toBeDisabled();
      await cancel(page).click();
      await expect(cancel(page)).toHaveCount(0);
      await expect(field).toHaveValue('SWXYZ');
    });
  }

  await codeField(page).fill('FRESH');
  await codeField(page).press('Enter');
  await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/match\?code=FRESH/);
  expect(dialled).toEqual(['BUSY2', 'SWXYZ', 'SWXYZ', 'SWXYZ', 'SWXYZ', 'FRESH']);
});

test('a Quick Match whose table is full sits down at a fresh one by itself', async ({ page }) => {
  const dialled = await scriptRooms(page, { BUSY2: 'full' });
  const searches = await scriptSearches(page, ['BUSY2']);
  await page.goto(`/?${serverParam}`);

  await quickMatch(page).click();
  await expectSeated(page);
  expect(searches.count).toBe(2);
  expect(dialled).toHaveLength(2);
  expect(dialled[0]).toBe('BUSY2');
  await expect(page).toHaveURL(new RegExp(`/match\\?code=${dialled[1]}`));
});

test('a second search can be cancelled too', async ({ page }) => {
  const dialled = await scriptRooms(page, { BUSY2: 'full' });
  let searches = 0;
  await page.route('**/quick-match', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    searches += 1;
    // The second search never gets an answer.
    if (searches === 1) await sendToTable(route, 'BUSY2');
  });
  await page.goto(`/?${serverParam}`);

  await quickMatch(page).click();
  await expect.poll(() => searches).toBe(2);
  await expect(cancel(page)).toBeFocused();
  await expect(codeField(page)).toHaveValue('');
  await cancel(page).click();
  await expect(quickMatch(page)).toBeEnabled();
  await expect(page.getByTestId('join-refused')).toHaveCount(0);
  expect(dialled).toEqual(['BUSY2']);
});

test('two full tables are reported, and trying again finds another', async ({ page }) => {
  const dialled = await scriptRooms(page, { BUSY2: 'full', BUSY3: 'full' });
  const searches = await scriptSearches(page, ['BUSY2', 'BUSY3']);
  await page.goto(`/?${serverParam}`);

  await quickMatch(page).click();
  const refused = page.getByTestId('join-refused');
  await expect(refused).toContainText('This room is full.', { timeout: 10_000 });
  expect(searches.count).toBe(2);
  expect(dialled).toEqual(['BUSY2', 'BUSY3']);
  await expect(codeField(page)).toHaveValue('');
  await expect(cancel(page)).toHaveCount(0);
  await expect(quickMatch(page)).toBeEnabled();

  await refused.getByRole('button', { name: 'Try again' }).click();
  await expectSeated(page);
  expect(searches.count).toBe(3);
  expect(dialled).toHaveLength(3);
});

test('a match link that hangs or fails leads back to the menu', async ({ page }) => {
  const dialled = await scriptRooms(page, { SWXYZ: 'silent', GHJKM: 'closed' });

  await page.goto(`/match?code=SWXYZ&${serverParam}`);
  await page.getByTestId('match-join-cancel').click();
  await expect(page).toHaveURL('/');
  await expect(quickMatch(page)).toBeEnabled();
  expect(dialled).toEqual(['SWXYZ']);

  await page.goto(`/match?code=GHJKM&${serverParam}`);
  await expect(
    page.getByRole('heading', { name: "Couldn't reach the match server." }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Back to main menu' }).click();
  await expect(page).toHaveURL('/');
  await expect(quickMatch(page)).toBeEnabled();
});
