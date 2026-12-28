import { botDisplayName } from '@mahjong/protocol';
import { expect, test } from './_helpers';
import { startTestServer, type TestServerHandle } from './test-server/server.js';

/**
 * Online lobby host controls: with the all-seats-filled gate on
 * `startHand` (added in #195), a host who can't gather four humans
 * needs to fill the empty seats with bots from the `LobbySeatControls`
 * picker. This spec drives that loop end-to-end against an in-process
 * test server wrapping the real `MatchSession`:
 *   1. One player joins, sees three open seats and a disabled
 *      "Start match" button (because seats 1-3 are empty).
 *   2. Picker fills each empty seat with a bot. Lobby preview updates
 *      with the new bot names; "Start match" enables.
 *   3. Removing one bot puts the seat back to "Open seat" and
 *      re-disables "Start match".
 *   4. Re-seat the bot, click "Start match" — the engine deals tiles
 *      and the wall-count HUD appears.
 */

const MATCH_CODE = 'BOTSL';

let server: TestServerHandle;
let serverUrl: string;

test.beforeAll(async () => {
  server = await startTestServer(0);
  serverUrl = `ws://127.0.0.1:${server.port}`;
});

test.afterAll(async () => {
  await server.close();
});

test('host can fill empty seats with bots and start the hand', async ({ browser }) => {
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => {
    localStorage.setItem('mahjong.playerId', 'p-host');
    localStorage.setItem('mahjong.displayName', 'Hostling');
  });
  const page = await ctx.newPage();
  try {
    await page.goto(`/?serverUrl=${encodeURIComponent(serverUrl)}`);
    await page.getByLabel('Match code').fill(MATCH_CODE);
    await page.getByRole('button', { name: 'Join match' }).click();
    await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible({ timeout: 10_000 });

    // Three open seats — start button disabled, hint visible.
    const startBtn = page.getByRole('button', { name: 'Start match' });
    await expect(startBtn).toBeDisabled();
    await expect(
      page.getByText('Fill every seat with a player or a bot before starting.', { exact: true }),
    ).toBeVisible();

    // Picker is visible; rows for seats 2, 3, 4.
    await expect(page.getByText('Bot skill', { exact: true })).toBeVisible();
    await page.getByLabel('Set seat 2 to Smart').click();
    await page.getByLabel('Set seat 3 to Standard').click();
    await page.getByLabel('Set seat 4 to Easy').click();

    // Lobby preview reflects the new bot names. Server projects the
    // bot kind back through the lobby broadcast.
    await expect(page.getByText(botDisplayName('heuristic'), { exact: true })).toBeVisible();
    await expect(page.getByText(botDisplayName('simple'), { exact: true })).toBeVisible();
    await expect(page.getByText(botDisplayName('passive'), { exact: true })).toBeVisible();

    // Now every seat is filled; start button enables.
    await expect(startBtn).toBeEnabled();

    // Remove the seat-3 bot — start button re-disables, hint reappears,
    // and LobbyPreview's seat-3 card flips back to the dashed "Open
    // seat…" affordance (the visual that was missing pre-fix and made
    // the click look like it had done nothing).
    await page.getByLabel('Remove bot from seat 3').click();
    await expect(startBtn).toBeDisabled();
    await expect(page.getByText(botDisplayName('simple'), { exact: true })).toBeHidden();
    await expect(page.getByText('Open seat', { exact: true })).toBeVisible();

    // Re-seat seat 3 with a different kind, then start the hand.
    await page.getByLabel('Set seat 3 to Easy').click();
    await expect(page.getByText(botDisplayName('passive'), { exact: true })).toHaveCount(2);
    await expect(startBtn).toBeEnabled();
    await startBtn.click();

    // Engine has dealt — wall-count HUD appears.
    await expect(page.getByText(/\d+ left/)).toBeVisible({ timeout: 10_000 });

    // Holding all seats, a spectator count and a running clock must leave
    // enough space to read the host's identity on a narrow landscape phone.
    await page.setViewportSize({ width: 568, height: 320 });
    await page.evaluate(() => {
      const game = globalThis.__MAHJONG_TEST_GET_STATE__!();
      game.setLobby({ ...game.lobby!, viewers: 12 });
      game.setState({ ...game.state!, turn: 0, turnDeadlineMs: Date.now() + 30_000 });
    });
    const player = page.getByTestId('landscape-player');
    const name = player.getByTestId('landscape-player-name');
    await expect(name).toBeVisible();
    await expect(player.getByText('12', { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(player.getByText(`#${MATCH_CODE}`)).toBeInViewport({ ratio: 1 });
    expect(await name.evaluate((el) => el.clientWidth)).toBeGreaterThan(60);
    expect(await player.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  } finally {
    await ctx.close();
  }
});
