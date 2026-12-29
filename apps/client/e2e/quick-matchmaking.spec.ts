import type { Page } from '@playwright/test';
import { expect, test } from './_helpers';
import { startTestServer, type TestServerHandle } from './test-server/server.js';

async function dismissDiceIfVisible(page: Page): Promise<void> {
  const hint = page.getByText('Tap anywhere to dismiss', { exact: true });
  await hint.waitFor({ timeout: 2500 }).catch(() => {});
  if (await hint.isVisible().catch(() => false)) {
    const vp = page.viewportSize() ?? { width: 1280, height: 720 };
    await page.mouse.click(vp.width / 2, vp.height / 2).catch(() => {});
    await hint.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
  }
}

async function readRoomCode(page: Page): Promise<string> {
  const btn = page.getByRole('button', { name: /Copy match code/i });
  await expect(btn).toBeVisible({ timeout: 15_000 });
  const label = (await btn.getAttribute('aria-label')) ?? '';
  const match = /([A-Z0-9]{5})/.exec(label);
  if (!match?.[1]) throw new Error(`Could not extract match code from "${label}"`);
  return match[1];
}

test.describe('Quick matchmaking with countdown & bot fallback (R3)', () => {
  test('2 concurrent players pair into the same room, see live countdown banner, and bot-fill into active play when deadline expires', async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const server: TestServerHandle = await startTestServer(0, { quickMatchCountdownMs: 2_500 });
    const serverUrl = `ws://127.0.0.1:${server.port}`;

    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    await ctxA.addInitScript(() => {
      localStorage.setItem('mahjong.playerId', 'p-qm-alice');
      localStorage.setItem('mahjong.displayName', 'Alice');
      (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 5;
    });
    await ctxB.addInitScript(() => {
      localStorage.setItem('mahjong.playerId', 'p-qm-bob');
      localStorage.setItem('mahjong.displayName', 'Bob');
      (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 5;
    });

    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      await Promise.all([
        pageA.goto(`/?serverUrl=${encodeURIComponent(serverUrl)}`),
        pageB.goto(`/?serverUrl=${encodeURIComponent(serverUrl)}`),
      ]);
      await Promise.all([
        expect(pageA.getByTestId('quick-match-button')).toBeVisible(),
        expect(pageB.getByTestId('quick-match-button')).toBeVisible(),
      ]);

      await Promise.all([
        pageA.getByTestId('quick-match-button').click(),
        pageB.getByTestId('quick-match-button').click(),
      ]);

      await Promise.all([
        expect(pageA.getByTestId('quick-match-banner')).toBeVisible({ timeout: 15_000 }),
        expect(pageB.getByTestId('quick-match-banner')).toBeVisible({ timeout: 15_000 }),
      ]);

      const [codeA, codeB] = await Promise.all([readRoomCode(pageA), readRoomCode(pageB)]);
      expect(codeA).toBe(codeB);

      // Both players see each other in the waiting room before bot fill.
      await expect(pageA.getByText('Bob', { exact: true })).toBeVisible({ timeout: 10_000 });
      await expect(pageB.getByText('Alice', { exact: true })).toBeVisible({ timeout: 10_000 });

      // Countdown expires after ~2.5s -> bots fill open seats and match transitions into play.
      await Promise.all([dismissDiceIfVisible(pageA), dismissDiceIfVisible(pageB)]);
      await Promise.all([
        expect(pageA.getByText(/\d+ left/)).toBeVisible({ timeout: 20_000 }),
        expect(pageB.getByText(/\d+ left/)).toBeVisible({ timeout: 20_000 }),
      ]);
      await expect(pageA.getByTestId('quick-match-banner')).toHaveCount(0);
      await expect(pageA.getByRole('button', { name: 'Sort by Suit' })).toBeVisible();
      await expect(pageB.getByRole('button', { name: 'Sort by Suit' })).toBeVisible();

      // Advance through any opening bot turns/claim windows so a human reaches a live playable hand.
      const deadline = Date.now() + 20_000;
      let playable = false;
      while (Date.now() < deadline && !playable) {
        for (const p of [pageA, pageB]) {
          if (
            await p
              .getByTestId('own-hand-tile')
              .first()
              .isVisible()
              .catch(() => false)
          ) {
            playable = true;
            break;
          }
          const draw = p.getByTestId('wall-draw-next').first();
          if (await draw.isVisible().catch(() => false)) {
            await draw.click().catch(() => {});
            await expect(p.getByTestId('own-hand-tile').first()).toBeVisible({ timeout: 10_000 });
            playable = true;
            break;
          }
          const pass = p.getByRole('button', { name: 'Pass' }).first();
          if (await pass.isVisible().catch(() => false)) {
            await pass.click().catch(() => {});
          }
        }
        if (!playable) await pageA.waitForTimeout(250);
      }
      expect(playable).toBe(true);
    } finally {
      await Promise.all([ctxA.close(), ctxB.close()]);
      await server.close();
    }
  });

  test('4 concurrent players pair into the same room and start immediately without bots', async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    // Long countdown ensures the match only starts via 4-human instant start.
    const server: TestServerHandle = await startTestServer(0, { quickMatchCountdownMs: 30_000 });
    const serverUrl = `ws://127.0.0.1:${server.port}`;

    const players = ['Alice', 'Bob', 'Charlie', 'Diana'] as const;
    const contexts = await Promise.all(players.map(() => browser.newContext()));
    await Promise.all(
      contexts.map((ctx, i) =>
        ctx.addInitScript(
          ([id, name]) => {
            localStorage.setItem('mahjong.playerId', id);
            localStorage.setItem('mahjong.displayName', name);
            (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 5;
          },
          [`p-qm4-${i}`, players[i]!] as const,
        ),
      ),
    );
    const pages = await Promise.all(contexts.map((ctx) => ctx.newPage()));

    try {
      await Promise.all(pages.map((p) => p.goto(`/?serverUrl=${encodeURIComponent(serverUrl)}`)));
      await Promise.all(
        pages.map((p) => expect(p.getByTestId('quick-match-button')).toBeVisible()),
      );

      await Promise.all(pages.map((p) => p.getByTestId('quick-match-button').click()));

      // All 4 contexts transition straight into active play within ~5s (well before the 30s countdown).
      await Promise.all(pages.map((p) => dismissDiceIfVisible(p)));
      await Promise.all(
        pages.map((p) => expect(p.getByText(/\d+ left/)).toBeVisible({ timeout: 15_000 })),
      );
      // The opening dealer receives 14 interactive own-hand-tile targets.
      await Promise.any(
        pages.map((p) => p.getByTestId('own-hand-tile').first().waitFor({ timeout: 10_000 })),
      );

      // Verify all 4 human names are seated and zero bots were added.
      for (const name of players) {
        await expect(pages[0]!.getByText(name, { exact: true }).first()).toBeVisible();
      }
      await expect(pages[0]!.getByText(/\bBot\b/i)).toHaveCount(0);
    } finally {
      await Promise.all(contexts.map((c) => c.close()));
      await server.close();
    }
  });
});
