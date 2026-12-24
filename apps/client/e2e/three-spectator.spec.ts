import type { ClientMessage } from '@mahjong/protocol';
import { expect, test } from '@playwright/test';
import { WebSocket } from 'ws';
import { startTestServer } from './test-server/server.js';

const MATCH_CODE = 'WATCH';

test.setTimeout(90_000);

/** Deals a hand to one human, who as dealer holds the turn, and three bots. */
function dealHand(serverUrl: string): WebSocket {
  const host = new WebSocket(`${serverUrl}/parties/match-room/${MATCH_CODE}`);
  const send = (msg: ClientMessage) => host.send(JSON.stringify(msg));
  host.on('open', () => {
    send({ t: 'hello', playerId: 'p-host', displayName: 'Host', matchCode: MATCH_CODE });
    for (const seat of [1, 2, 3] as const) send({ t: 'seatBot', seat, kind: 'passive' });
    send({ t: 'action', action: { t: 'startHand', seed: 5, dealer: 0 } });
  });
  return host;
}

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
    await page.addInitScript(() => {
      (globalThis as { __MAHJONG_TEST_RENDERER__?: '3d' | 'classic' }).__MAHJONG_TEST_RENDERER__ =
        '3d';
    });
    await page.goto(`/?spectate=${MATCH_CODE}&serverUrl=${encodeURIComponent(serverUrl)}`);
    await expect(page.getByTestId('spectator-3d-shell')).toBeVisible({ timeout: 20_000 });
    const dealerBacks = () =>
      page.evaluate(() => {
        const debug = (
          globalThis as {
            __MAHJONG_REPLAY_3D_DEBUG__?: () => {
              tiles: { zone: string | null; back: boolean }[];
            } | null;
          }
        ).__MAHJONG_REPLAY_3D_DEBUG__?.();
        return debug?.tiles.filter((t) => t.zone === 'hand').map((t) => t.back);
      });
    await expect.poll(dealerBacks, { timeout: 30_000 }).toEqual(new Array(14).fill(true));
  } finally {
    host.close();
    await server.close();
  }
});
