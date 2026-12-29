import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';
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

const MINUTE_MS = 60_000;

/**
 * A player on their own device, whose clock runs `offsetMs` away from the
 * server's. The shared fixture pins the 2D table and the page is in English.
 */
async function newPlayer(
  browser: Browser,
  player: { id: string; name: string; offsetMs: number; turnTimeoutMs?: number },
): Promise<BrowserContext> {
  const ctx = await browser.newContext();
  await ctx.addInitScript(({ id, name, offsetMs, turnTimeoutMs }) => {
    localStorage.setItem('mahjong.playerId', id);
    localStorage.setItem('mahjong.displayName', name);
    if (turnTimeoutMs !== undefined) {
      localStorage.setItem(
        'mj.settings.v1',
        JSON.stringify({ locale: 'en', lobbyRulePrefs: { faanMin: 0, turnTimeoutMs } }),
      );
    }
    (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 5;
    const RealDate = Date;
    const now = () => RealDate.now() + offsetMs;
    globalThis.Date = new Proxy(RealDate, {
      construct: (target, args) => Reflect.construct(target, args.length > 0 ? args : [now()]),
      get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
    });
  }, player);
  return ctx;
}

/**
 * Every countdown shows a time the server could have given, they agree with
 * each other, and they run down. A device clock minutes out shows 0 or minutes.
 */
async function expectCountdownsRun(
  countdowns: readonly Locator[],
  range: { min: number; max: number },
): Promise<void> {
  const read = () =>
    Promise.all(
      countdowns.map(async (c) => Number(/\d+/.exec((await c.textContent()) ?? '')?.[0] ?? NaN)),
    );
  const first = await read();
  for (const seconds of first) {
    expect(seconds).toBeGreaterThanOrEqual(range.min);
    expect(seconds).toBeLessThanOrEqual(range.max);
  }
  await expect(async () => {
    const later = await read();
    for (const [i, seconds] of later.entries()) {
      expect(seconds).toBeGreaterThan(0);
      expect(seconds).toBeLessThanOrEqual(first[i]! - 2);
    }
    // The two reads can fall either side of a tick.
    expect(Math.max(...later) - Math.min(...later)).toBeLessThanOrEqual(1);
  }).toPass({ timeout: 8_000, intervals: [200] });
}

const seconds = async (page: Page): Promise<number> =>
  Number(/\d+/.exec((await page.getByTestId('quick-match-countdown').textContent()) ?? '')?.[0]);

/** Search from the main menu and wait for the room. Returns its code. */
async function searchFromMenu(page: Page, server: TestServerHandle): Promise<string> {
  await page.goto(`/?serverUrl=${encodeURIComponent(`ws://127.0.0.1:${server.port}`)}`);
  await page.getByTestId('quick-match-button').click();
  await expect(page.getByTestId('quick-match-countdown')).toBeVisible({ timeout: 15_000 });
  return readRoomCode(page);
}

test.describe('Waiting for a Quick Match', () => {
  test('cancelling takes only that player out: guest, then host, then the last one', async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const server = await startTestServer(0, { quickMatchCountdownMs: 5 * MINUTE_MS });
    const contexts = await Promise.all(
      ['Alice', 'Bob', 'Cara'].map((name) =>
        newPlayer(browser, { id: `p-cancel-${name}`, name, offsetMs: 0 }),
      ),
    );
    try {
      const [alice, bob, cara] = await Promise.all(contexts.map((ctx) => ctx.newPage()));
      if (!alice || !bob || !cara) throw new Error('missing page');
      const humans = (page: Page) => page.getByTestId('quick-match-humans');
      const code = await searchFromMenu(alice, server);
      expect(await searchFromMenu(bob, server)).toBe(code);
      expect(await searchFromMenu(cara, server)).toBe(code);
      await expect(humans(alice)).toHaveText('3/4 players');
      const before = await seconds(cara);

      // A guest: back at the menu for good, and the others wait on.
      await bob.getByTestId('quick-match-cancel').click();
      await expect(bob.getByTestId('quick-match-button')).toBeVisible();
      await expect(humans(alice)).toHaveText('2/4 players');

      // The host: the next player takes over the same room and countdown.
      await alice.getByTestId('quick-match-cancel').click();
      await expect(alice.getByTestId('quick-match-button')).toBeVisible();
      await expect(humans(cara)).toHaveText('1/4 players');
      expect(await readRoomCode(cara)).toBe(code);
      expect(await seconds(cara)).toBeLessThanOrEqual(before);
      // Only a host can choose the bots.
      await expect(cara.getByTestId('lobby-bot-row').first()).toBeVisible();

      // The last one: the room closes, and searching again finds a new one.
      await cara.getByTestId('quick-match-cancel').click();
      await expect(cara.getByTestId('quick-match-button')).toBeVisible();
      await cara.getByTestId('quick-match-button').click();
      await expect(humans(cara)).toHaveText('1/4 players', { timeout: 15_000 });
      expect(await readRoomCode(cara)).not.toBe(code);

      // By now neither of the others has been pulled back in.
      for (const page of [alice, bob]) {
        expect(new URL(page.url()).pathname).toBe('/');
        await expect(page.getByTestId('quick-match-button')).toBeEnabled();
        await expect(page.getByTestId('quick-match-banner')).toHaveCount(0);
      }
    } finally {
      await Promise.all(contexts.map((c) => c.close()));
      await server.close();
    }
  });

  test('a host who drops out finds the guest and their own seat again', async ({ browser }) => {
    test.setTimeout(60_000);
    const server = await startTestServer(0, { quickMatchCountdownMs: 5 * MINUTE_MS });
    const contexts = await Promise.all(
      ['Alice', 'Bob'].map((name) =>
        newPlayer(browser, { id: `p-drop-${name}`, name, offsetMs: 0 }),
      ),
    );
    try {
      const [host, guest] = await Promise.all(contexts.map((ctx) => ctx.newPage()));
      if (!host || !guest) throw new Error('missing page');
      const code = await searchFromMenu(host, server);
      expect(await searchFromMenu(guest, server)).toBe(code);
      const humans = guest.getByTestId('quick-match-humans');
      await expect(humans).toHaveText('2/4 players');
      const before = await seconds(guest);

      // Closing the tab tells the server nothing but that the socket is gone.
      await host.close();
      await expect(humans).toHaveText('1/4 players');
      await expect(guest.getByTestId('quick-match-cancel')).toBeVisible();

      const back = await contexts[0]!.newPage();
      expect(await searchFromMenu(back, server)).toBe(code);
      await expect(humans).toHaveText('2/4 players');
      await expect(back.getByTestId('lobby-seat-0')).toContainText('You');
      expect(await seconds(guest)).toBeLessThanOrEqual(before);
    } finally {
      await Promise.all(contexts.map((c) => c.close()));
      await server.close();
    }
  });

  test('the countdown and Cancel stay in view while the room scrolls', async ({ page }) => {
    const server = await startTestServer(0, { quickMatchCountdownMs: 5 * MINUTE_MS });
    try {
      await page.setViewportSize({ width: 320, height: 568 });
      await searchFromMenu(page, server);
      await expect(page.getByRole('heading', { name: 'Quick Match' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Leave' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Start match' })).toHaveCount(0);
      await page.getByRole('button', { name: 'Expand Rules' }).click();

      const cancel = page.getByTestId('quick-match-cancel');
      const scroller = page.locator(
        '[data-testid="lobby-portrait-scroll"], [data-testid="lobby-merged-scroll"]',
      );
      for (const [width, height] of [
        [320, 568],
        [375, 667],
        [568, 320],
        [740, 360],
      ] as const) {
        await test.step(`${width}x${height}`, async () => {
          await page.setViewportSize({ width, height });
          await expect(async () => {
            const scrolled = await scroller.evaluate((el) => {
              el.scrollTop = el.scrollHeight;
              return { top: el.scrollTop, height: el.clientHeight };
            });
            expect(scrolled.top).toBeGreaterThan(0);
            // The pinned bar leaves the room itself usable.
            expect(scrolled.height).toBeGreaterThan(100);
          }).toPass({ timeout: 5_000 });
          for (const id of ['quick-match-banner', 'quick-match-countdown', 'quick-match-cancel']) {
            await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
          }
          await cancel.click({ trial: true });
          const box = await cancel.boundingBox();
          expect(box?.height).toBeGreaterThanOrEqual(44);
          const overflow = await page
            .getByTestId('quick-match-banner')
            .evaluate((el) => el.scrollWidth - el.clientWidth);
          expect(overflow).toBeLessThanOrEqual(0);
        });
      }

      const before = await seconds(page);
      await expect.poll(() => seconds(page)).toBeLessThan(before);

      await cancel.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('quick-match-button')).toBeVisible();
    } finally {
      await server.close();
    }
  });
});

test.describe('Quick matchmaking with countdown & bot fallback (R3)', () => {
  test('2 concurrent players pair into the same room, see live countdown banner, and bot-fill into active play when deadline expires', async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const server: TestServerHandle = await startTestServer(0, { quickMatchCountdownMs: 12_000 });
    const serverUrl = `ws://127.0.0.1:${server.port}`;

    // Alice's device is three minutes fast and Bob's three minutes slow.
    const ctxA = await newPlayer(browser, {
      id: 'p-qm-alice',
      name: 'Alice',
      offsetMs: 3 * MINUTE_MS,
    });
    const ctxB = await newPlayer(browser, {
      id: 'p-qm-bob',
      name: 'Bob',
      offsetMs: -3 * MINUTE_MS,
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

      await expectCountdownsRun(
        [pageA, pageB].map((p) => p.getByTestId('quick-match-countdown')),
        { min: 3, max: 13 },
      );

      const [codeA, codeB] = await Promise.all([readRoomCode(pageA), readRoomCode(pageB)]);
      expect(codeA).toBe(codeB);

      // Both players see each other in the waiting room before bot fill.
      await expect(pageA.getByText('Bob', { exact: true })).toBeVisible({ timeout: 10_000 });
      await expect(pageB.getByText('Alice', { exact: true })).toBeVisible({ timeout: 10_000 });

      // Countdown expires after ~12s -> bots fill open seats and the match goes into play.
      await Promise.all(
        [pageA, pageB].map((p) =>
          expect(p.getByTestId('quick-match-banner')).toHaveCount(0, { timeout: 20_000 }),
        ),
      );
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

  test('a turn timer counts down correctly on devices with wrong clocks', async ({ browser }) => {
    test.setTimeout(90_000);
    const server: TestServerHandle = await startTestServer(0, { quickMatchCountdownMs: 8_000 });
    const serverUrl = `ws://127.0.0.1:${server.port}`;
    // The host's saved rules turn the timer on for the room.
    const ctxA = await newPlayer(browser, {
      id: 'p-clock-alice',
      name: 'Alice',
      offsetMs: 3 * MINUTE_MS,
      turnTimeoutMs: MINUTE_MS,
    });
    const ctxB = await newPlayer(browser, {
      id: 'p-clock-bob',
      name: 'Bob',
      offsetMs: -3 * MINUTE_MS,
    });
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const pages = [pageA, pageB];

    try {
      await Promise.all(pages.map((p) => p.goto(`/?serverUrl=${encodeURIComponent(serverUrl)}`)));
      await Promise.all(
        pages.map((p) => expect(p.getByTestId('quick-match-button')).toBeVisible()),
      );

      // Saved rules only apply while the host is alone, so Alice opens the room first.
      await pageA.getByTestId('quick-match-button').click();
      await expect
        .poll(() =>
          pageA.evaluate(
            () =>
              (
                globalThis as {
                  __MAHJONG_TEST_GET_STATE__?: () => {
                    state?: { rules?: { turnTimeoutMs?: number } } | null;
                  };
                }
              ).__MAHJONG_TEST_GET_STATE__?.().state?.rules?.turnTimeoutMs,
          ),
        )
        .toBe(60_000);
      await pageB.getByTestId('quick-match-button').click();
      await expect(pageA.getByText('Bob', { exact: true })).toBeVisible({ timeout: 10_000 });

      await Promise.all(
        pages.map((p) =>
          expect(p.getByTestId('quick-match-banner')).toHaveCount(0, { timeout: 20_000 }),
        ),
      );
      await Promise.all(pages.map((p) => dismissDiceIfVisible(p)));

      // Pass every claim until a human is on turn; nobody moves after that.
      await expect(async () => {
        for (const p of pages) {
          const pass = p.getByRole('button', { name: 'Pass' }).first();
          if (await pass.isVisible()) await pass.click({ timeout: 1_000 }).catch(() => {});
        }
        const onTurn = await Promise.all(
          pages.map((p) => p.getByLabel(/^\d+ seconds left in your turn$/).count()),
        );
        expect(Math.max(...onTurn)).toBeGreaterThan(0);
      }).toPass({ timeout: 40_000, intervals: [250] });

      // The player on turn and the player watching both see the same time.
      await expectCountdownsRun(
        pages.map((p) => p.getByText(/^\d+s left$/).first()),
        { min: 20, max: 61 },
      );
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
