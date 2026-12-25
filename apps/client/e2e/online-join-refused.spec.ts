import { expect, legacyInitScript, test } from './_helpers';
import { type TestServerHandle, startTestServer } from './test-server/server.js';

/**
 * One player, two windows. The windows of one browser share the player id, but
 * only the one that took the seat holds its token. Opening the same room in a
 * second window is refused with `SEAT_TAKEN`; duplicating the tab copies the
 * token too, so the copy takes the seat over and the first gets `SUPERSEDED`.
 */

const MATCH_CODE = 'TWICE';
const REASON = 'Your seat is still open in another window.';

let server: TestServerHandle;
let serverParam: string;

test.beforeAll(async () => {
  server = await startTestServer(0);
  serverParam = `serverUrl=${encodeURIComponent(`ws://127.0.0.1:${server.port}`)}`;
});

test.afterAll(async () => {
  await server.close();
});

test('online: a second window says why it cannot join, and gets in once the first is closed', async ({
  page,
  context,
}) => {
  await page.goto(`/match?code=${MATCH_CODE}&${serverParam}`);
  await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible({ timeout: 10_000 });

  const second = await context.newPage();
  await second.addInitScript(legacyInitScript);

  // Opened from the match link.
  await second.goto(`/match?code=${MATCH_CODE}&${serverParam}`);
  await expect(second.getByRole('heading', { name: "Couldn't join the match" })).toBeVisible({
    timeout: 10_000,
  });
  await expect(second.getByText(REASON)).toBeVisible();
  await second.getByRole('button', { name: 'Back to main menu' }).click();
  await expect(second.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();

  // Joined from the menu.
  await second.goto(`/?${serverParam}`);
  await second.getByLabel('Match code').fill(MATCH_CODE);
  await second.getByRole('button', { name: 'Join match' }).click();
  await expect(second.getByTestId('join-refused')).toContainText(REASON, { timeout: 10_000 });

  await page.close();
  await second.getByRole('button', { name: 'Try again' }).click();
  await expect(second.getByRole('heading', { name: 'Lobby' })).toBeVisible({ timeout: 10_000 });
});

test('online: a duplicated tab takes the seat over, and the first one can take it back', async ({
  page,
  context,
}) => {
  const url = `/match?code=TABBY&${serverParam}`;
  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible({ timeout: 10_000 });
  const copied = await page.evaluate(() => ({ ...sessionStorage }));

  const second = await context.newPage();
  await second.addInitScript(legacyInitScript);
  await second.addInitScript((items) => Object.assign(sessionStorage, items), copied);
  await second.goto(url);
  await expect(second.getByRole('heading', { name: 'Lobby' })).toBeVisible({ timeout: 10_000 });

  const banner = page.getByTestId('connection-banner');
  await expect(banner).toContainText('This game is open in another window.');
  // Longer than the first automatic retry would take to win the seat back.
  await page.waitForTimeout(3_000);
  await expect(second.getByTestId('connection-banner')).toBeHidden();

  await page.getByRole('button', { name: 'Play here' }).click();
  await expect(banner).toBeHidden();
  await expect(second.getByTestId('connection-banner')).toBeVisible();
});
