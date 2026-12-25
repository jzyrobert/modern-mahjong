import { type GameState, type Tile, emptyState, soloRulesFrom } from '@mahjong/game-logic';
import { emptyMatchStats } from '@mahjong/match-session';
import type { Page } from '@playwright/test';
import { expect, test } from './_helpers';

/**
 * A solo match outlives the app: a cold start opens the lobby, not the match, so
 * the lobby offers the way back, and the recording goes on where it stopped.
 */

test.beforeEach(async ({ page }) => {
  // Opening dice that make the player the dealer, so that their hand is live at once.
  await page.addInitScript(() => {
    (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 5;
  });
});

/** Close the app and open it again at its start page, as a home-screen icon does. */
const reopenApp = (page: Page) => page.goto('/');

/** Leave by the phone table's menu. */
async function leave(page: Page): Promise<void> {
  await page.getByLabel('Open menu').click();
  await page.getByRole('button', { name: 'Leave match' }).click();
  await expect(page.getByRole('button', { name: 'Play vs bots' })).toBeVisible();
}

const resumeButton = (page: Page) => page.getByRole('button', { name: 'Resume match' });

const table = (page: Page) =>
  page.evaluate(() => {
    const { state, lobby } = (
      globalThis as unknown as {
        __MAHJONG_TEST_GET_STATE__: () => {
          state: GameState;
          lobby: { players: { displayName: string }[] };
        };
      }
    ).__MAHJONG_TEST_GET_STATE__();
    return {
      seed: state.seed,
      wall: state.wall.length,
      hand: state.hands[0],
      names: lobby.players.map((p) => p.displayName),
    };
  });

for (const viewport of [
  { width: 412, height: 906 },
  { width: 915, height: 412 },
  { width: 1280, height: 800 },
]) {
  test(`the lobby leads back into a match cut short (${viewport.width}x${viewport.height})`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await expect(page.getByRole('button', { name: 'Start match' })).toBeVisible();
    // Nothing has been dealt yet.
    await reopenApp(page);
    await expect(page.getByRole('button', { name: 'Play vs bots' })).toBeVisible();
    await expect(resumeButton(page)).toHaveCount(0);

    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await page.getByRole('button', { name: 'Start match' }).click();
    await expect(page.getByTestId('own-hand-tile').first()).toBeVisible();
    const before = await table(page);

    await reopenApp(page);
    await resumeButton(page).click();
    await expect(page).toHaveURL(/\/match\?solo=1/);
    await expect(page.getByTestId('own-hand-tile').first()).toBeVisible();
    expect(await table(page)).toEqual(before);
  });
}

test('a match left on purpose is not offered again', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 906 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await reopenApp(page);
  await resumeButton(page).click();
  await leave(page);
  await expect(resumeButton(page)).toHaveCount(0);
});

test('a lesson that was cut short is not offered as a match', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('button', { name: /^(Start|Replay) / })
    .first()
    .click();
  await expect(page.getByTestId('own-hand-tile').first()).toBeVisible();
  await reopenApp(page);
  await expect(page.getByRole('button', { name: 'Play vs bots' })).toBeVisible();
  await expect(resumeButton(page)).toHaveCount(0);
});

test('auto-record keeps the hands played before the app was closed, in one replay', async ({
  page,
}) => {
  const tile = (suit: 'man' | 'pin' | 'sou', rank: number, copy = 0) =>
    ({ kind: 'suit', suit, rank, copy }) as Tile;
  const triplets = [tile('man', 1), tile('man', 5), tile('pin', 3), tile('sou', 7)];
  // The player has just drawn the winning tile.
  const state: GameState = {
    ...emptyState({ ...soloRulesFrom(), faanMin: 0 }),
    seed: 1,
    phase: 'turn',
    hasDrawn: true,
    drewThisTurn: true,
    hands: {
      0: [
        ...triplets.flatMap((t) => [0, 1, 2].map((copy) => ({ ...t, copy }) as Tile)),
        tile('sou', 9),
        tile('sou', 9, 1),
      ],
      1: [],
      2: [],
      3: [],
    },
    wall: [tile('pin', 9)],
  };
  const lobby = { players: [], host: null, rules: state.rules };
  const saved = JSON.stringify({ version: 1, state, lobby, you: 0, matchStats: emptyMatchStats() });
  const replays = () =>
    page.evaluate(() => {
      const index = localStorage.getItem('mj.replay.v1.index');
      const headers: { finalScoreboard: Record<number, number>; handsPlayed: number }[] = index
        ? JSON.parse(index).headers
        : [];
      return headers.map((h) => [Math.sign(h.finalScoreboard[0] ?? 0), h.handsPlayed]);
    });

  await page.setViewportSize({ width: 412, height: 906 });
  await page.goto('/');
  await page.evaluate((snapshot) => {
    localStorage.setItem('mj.settings.v1', JSON.stringify({ autoRecordReplays: true }));
    localStorage.setItem('mj.activeMatch.solo.v1', snapshot);
  }, saved);
  await reopenApp(page);
  await resumeButton(page).click();
  await page.getByRole('button', { name: /^Declare win/ }).click();
  await expect(page.getByRole('button', { name: 'Start next hand' })).toBeVisible();

  await reopenApp(page);
  // The first hand was under way when its recording began, so it is not counted.
  expect(await replays()).toEqual([[1, 0]]);
  await resumeButton(page).click();
  await page.getByRole('button', { name: 'Start next hand' }).click();
  await expect.poll(async () => (await table(page)).seed).not.toBe(1);

  await reopenApp(page);
  await resumeButton(page).click();
  await expect(page.getByTestId('own-hand-tile').first()).toBeVisible();
  await leave(page);
  expect(await replays()).toEqual([[1, 1]]);
});
