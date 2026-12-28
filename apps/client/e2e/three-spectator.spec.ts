import { type GameState, sortHand, tileId } from '@mahjong/game-logic';
import type { ClientMessage, ServerMessage } from '@mahjong/protocol';
import type { Page } from '@playwright/test';
import { WebSocket } from 'ws';
import { expect, hermeticTest as test } from './_helpers';
import { startTestServer } from './test-server/server.js';

const MATCH_CODE = 'WATCH';

test.setTimeout(90_000);

/** Deals a hand to one human, who as dealer holds the turn, and three bots. */
function dealHand(serverUrl: string, displayName = 'Host') {
  const host = new WebSocket(`${serverUrl}/parties/match-room/${MATCH_CODE}`);
  const send = (msg: ClientMessage) => host.send(JSON.stringify(msg));
  host.on('open', () => {
    send({ t: 'hello', playerId: 'p-host', displayName, matchCode: MATCH_CODE });
    for (const seat of [1, 2, 3] as const) send({ t: 'seatBot', seat, kind: 'passive' });
    send({ t: 'action', action: { t: 'startHand', seed: 5, dealer: 0 } });
  });
  let state: GameState | null = null;
  host.on('message', (data) => {
    const msg = JSON.parse(String(data)) as ServerMessage;
    if (msg.t === 'state' || msg.t === 'delta') state = msg.state;
  });
  return {
    close: () => host.close(),
    canDiscard: () => state?.phase === 'turn' && state.turn === 0,
    /** Discards the dealer's lowest tile and returns its id. */
    discardLowest: () => {
      const tile = sortHand(state!.hands[0])[0]!;
      send({ t: 'action', action: { t: 'discard', seat: 0, tile } });
      return tileId(tile);
    },
  };
}

interface DebugTile {
  id: number;
  zone: string | null;
  back: boolean;
  x: number;
  y: number;
  z: number;
  flight: { kind: string } | null;
}

async function watchTable(page: Page, serverUrl: string) {
  await page.addInitScript(() => {
    const g = globalThis as {
      __MAHJONG_TEST_RENDERER__?: '3d' | 'classic';
      __MAHJONG_TEST_MOTION_SLOWMO__?: number;
    };
    g.__MAHJONG_TEST_RENDERER__ = '3d';
    // A discard takes long enough for a poll to catch it in the air.
    g.__MAHJONG_TEST_MOTION_SLOWMO__ = 60;
  });
  await page.goto(`/?spectate=${MATCH_CODE}&serverUrl=${encodeURIComponent(serverUrl)}`);
  await expect(page.getByTestId('spectator-3d-shell')).toBeVisible({ timeout: 20_000 });
}

const tilesOnTable = (page: Page) =>
  page.evaluate(
    () =>
      (
        globalThis as { __MAHJONG_REPLAY_3D_DEBUG__?: () => { tiles: DebugTile[] } | null }
      ).__MAHJONG_REPLAY_3D_DEBUG__?.()?.tiles ?? [],
  );

/**
 * The server sends a spectator placeholder tiles for every hand in play, so the
 * hand at the bottom of the live table must not show its faces.
 */
test("a spectator's 3D table shows the backs of the hand it is anchored behind", async ({
  page,
}) => {
  const server = await startTestServer(0);
  const serverUrl = `ws://127.0.0.1:${server.port}`;
  const host = dealHand(serverUrl);
  try {
    await watchTable(page, serverUrl);
    const dealerBacks = async () =>
      (await tilesOnTable(page)).filter((t) => t.zone === 'hand').map((t) => t.back);
    await expect.poll(dealerBacks, { timeout: 30_000 }).toEqual(new Array(14).fill(true));
  } finally {
    host.close();
    await server.close();
  }
});

/** Placeholder ids shift with every discard, but the tiles on the table must not. */
test('a discard leaves the hand it was in, and the walls stay put', async ({ page }) => {
  const server = await startTestServer(0);
  const serverUrl = `ws://127.0.0.1:${server.port}`;
  const host = dealHand(serverUrl);
  try {
    await watchTable(page, serverUrl);
    const walls = (tiles: DebugTile[]) =>
      tiles
        .filter((t) => t.zone === 'wall' || t.zone === 'deadWall')
        .map((t) => `${t.x} ${t.y} ${t.z}`)
        .sort();
    await expect
      .poll(async () => walls(await tilesOnTable(page)).length, { timeout: 30_000 })
      .toBe(136 - 53);
    const before = walls(await tilesOnTable(page));

    await expect.poll(host.canDiscard).toBe(true);
    const id = host.discardLowest();
    let inTheAir: DebugTile[] = [];
    await expect
      .poll(
        async () => {
          inTheAir = await tilesOnTable(page);
          return inTheAir.find((t) => t.id === id && t.zone === 'discard')?.flight?.kind;
        },
        { timeout: 30_000, intervals: [50] },
      )
      // Only a tile that comes out of a hand flies as a discard.
      .toBe('discard');
    expect(walls(inTheAir).filter((spot) => !before.includes(spot))).toEqual([]);
  } finally {
    host.close();
    await server.close();
  }
});

// A phone can rotate while a spectator is following a match. Exercise
// the full-screen offer while it is still present, then switch table
// views on the same historical frame.
test.describe('spectator controls on phones', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 568 } });

  test('watch, rewind, rotate and switch views without covering controls', async ({ page }) => {
    const server = await startTestServer(0);
    const url = `ws://127.0.0.1:${server.port}`;
    const name = 'Alexandria Bartholomew-Chen III';
    const host = dealHand(url, name);
    try {
      await watchTable(page, url);
      const leave = page.getByRole('button', { name: 'Stop watching' });
      const switcher = page.getByTestId('spectator-toggle-view');
      const players = page.getByRole('button', { name: /^Open players panel/ });
      const header = page.getByTestId('spectator-header');
      const watching = header.getByText('WATCHING', { exact: true });
      await expect(watching).toBeInViewport({ ratio: 1 });
      await expect(header.getByText('#WATCH')).toBeInViewport({ ratio: 1 });
      await expect(header.getByText(name)).toBeInViewport({ ratio: 1 });
      await expect(switcher).toHaveText('2D view');
      await players.tap();
      await expect(page.getByTestId('players-body').getByText(name)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('players-body')).toHaveCount(0);

      await expect.poll(host.canDiscard).toBe(true);
      host.discardLowest();
      const back = page.getByTestId('spectator-dvr-back');
      const live = page.getByTestId('spectator-dvr-live');
      await expect(back).toBeEnabled();
      await back.tap();
      await expect(live).toBeEnabled();
      await expect(live).toBeInViewport({ ratio: 1 });
      await expect(live).toHaveAccessibleName(/turns? · Jump to live/);
      await expect
        .poll(async () => {
          const hand = (await tilesOnTable(page)).filter((t) => t.zone === 'hand');
          return hand.length > 0 && hand.every((t) => t.back);
        })
        .toBe(true);
      // Switching to the small landscape layout must leave every
      // button both visible and tappable below the browser toolbar.
      await page.setViewportSize({ width: 568, height: 320 });
      const fullscreen = page.getByRole('button', { name: 'Enter fullscreen' });
      const dismiss = page.getByRole('button', { name: 'Dismiss fullscreen prompt' });
      for (const control of [fullscreen, dismiss, leave, switcher, players, live]) {
        await expect(control).toBeInViewport({ ratio: 1 });
        await control.tap({ trial: true });
      }
      await expect(watching).toBeInViewport({ ratio: 1 });
      await switcher.tap();
      await expect(switcher).toHaveText('3D view');
      await expect(live).toBeEnabled();
      await expect(page.getByTestId('spectator-discards')).toBeInViewport({ ratio: 1 });
      await expect(page.getByText('DISCARDS', { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId('spectator-seats').getByText(name)).toBeInViewport({
        ratio: 1,
      });
      await live.tap();
      await expect(live).toBeDisabled();
      await dismiss.tap();
      await expect(fullscreen).toHaveCount(0);
      await leave.tap();
      await expect(leave).toHaveCount(0);
    } finally {
      host.close();
      await server.close();
    }
  });
});
