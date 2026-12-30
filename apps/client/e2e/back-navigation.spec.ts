import type { Page } from '@playwright/test';
import { STEPS } from '../src/ui/learn/course';
import { expect, pinPuzzleDate, test, waitForUserDrawCue } from './_helpers';
import { dismissDice } from './_helpers-three-table';
import { startTestServer } from './test-server/server.js';

/**
 * Back buttons return to the screen that opened them, say so on their label,
 * and never leave a second copy of a screen behind. A match is the costly case:
 * a stray lobby or match in the stack rebuilds or duplicates the live table.
 */

type Store = { state: Record<string, unknown>; setState: (s: unknown) => void };

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 5;
  });
});

async function startSoloMatch(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(14, { timeout: 20_000 });
}

/** Tag the match on screen; a rebuilt or second copy will not carry the mark. */
async function markMatch(page: Page): Promise<void> {
  await page.getByTestId('open-menu').evaluate((el) => el.setAttribute('data-mark', 'first'));
}

async function expectSameMatch(page: Page): Promise<void> {
  const menu = page.getByTestId('open-menu');
  await expect(menu).toHaveCount(1);
  await expect(menu).toHaveAttribute('data-mark', 'first');
}

/** Every mounted lobby, including ones hidden under another screen. */
const lobbies = (page: Page) => page.locator('h1', { hasText: 'Modern Mahjong' });

/** Win with a fourteenth tile, which moves the other thirteen along the row. */
async function showWin(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const store = (
      globalThis as unknown as { __MAHJONG_TEST_GET_STATE__: () => Store }
    ).__MAHJONG_TEST_GET_STATE__();
    const t = (suit: string, rank: number, copy = 0) => ({ kind: 'suit', suit, rank, copy });
    const hand = [
      ...[2, 3, 4, 5, 6, 7].map((rank) => t('man', rank)),
      ...[2, 3, 4].map((rank) => t('pin', rank)),
      ...[5, 6, 7, 8].map((rank) => t('sou', rank)),
      t('sou', 8, 1),
    ];
    const hands = { ...(store.state.hands as object), 0: hand.slice(0, 13) };
    store.setState({ ...store.state, hands });
    // Long enough for the row to be drawn and measured.
    await new Promise((resolve) => setTimeout(resolve, 200));
    store.setState({
      ...store.state,
      phase: 'resolved',
      hands: { ...(store.state.hands as object), 0: hand },
      melds: { ...(store.state.melds as object), 0: [] },
      lastResult: {
        kind: 'win',
        winner: 0,
        from: 0,
        tile: hand[13],
        selfDraw: true,
        faan: 3,
        breakdown: ['平和', '門前清', '自摸'].map((name) => ({
          name,
          english: name,
          faan: 1,
          tiles: [],
        })),
      },
    });
  });
}

test('a finished match is still the same screen after trips to the calculator', async ({
  page,
}) => {
  await page.goto('/');
  await startSoloMatch(page);
  await markMatch(page);
  await showWin(page);

  for (let trip = 0; trip < 2; trip++) {
    await page.getByTestId('open-in-calculator').click();
    await expect(page).toHaveURL(/\/calculator\?h=/);
    await page.getByTestId('calculator-back-button').click();
    await expect(page).toHaveURL(/\/match/);
    await expectSameMatch(page);
  }
});

type Motion = typeof globalThis & {
  /** Entrances of the match's HUD that have started. */
  __entrances?: string[];
  /** Where the tiles are: the DOM hand, or the 3D table's projection. */
  __tiles?: () => number[];
  /** Furthest any tile was from its place in a frame drawn since the watch began. */
  __drift?: { frames: number; px: number };
  __MAHJONG_TABLE_3D_DEBUG__?: () => {
    tiles: { rect: { left: number; top: number } | null }[];
  } | null;
};

const entrances = (page: Page) => page.evaluate(() => (globalThis as Motion).__entrances!);

/** Compare every frame with the tiles as they are now, from the next time the match shows. */
async function watchTiles(page: Page): Promise<void> {
  // At rest: the same place twice, 300 ms apart.
  await expect(async () => {
    const [before, after] = await page.evaluate(async () => {
      const read = (globalThis as Motion).__tiles!;
      const first = read();
      await new Promise((resolve) => setTimeout(resolve, 300));
      return [first, read()];
    });
    expect(before!.length).toBeGreaterThan(20);
    expect(after).toEqual(before);
  }).toPass({ timeout: 20_000 });
  await page.evaluate(() => {
    const g = globalThis as Motion;
    const rest = g.__tiles!();
    const drift = { frames: 0, px: 0 };
    g.__drift = drift;
    const panel = document.querySelector('[data-testid="win-stamp"]')!;
    let left = false;
    const frame = () => {
      if (g.__drift !== drift) return;
      const shown = panel.getClientRects().length > 0;
      if (!shown) left = true;
      else if (left) {
        const now = g.__tiles!();
        drift.frames++;
        drift.px = Math.max(
          drift.px,
          now.length === rest.length
            ? Math.max(...now.map((v, i) => Math.abs(v - rest[i]!)))
            : Number.MAX_VALUE,
        );
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

async function expectTilesStill(page: Page): Promise<void> {
  await page.waitForTimeout(500);
  await expect
    .poll(() => page.evaluate(() => (globalThis as Motion).__drift!.frames))
    .toBeGreaterThan(1);
  expect(await page.evaluate(() => (globalThis as Motion).__drift!.px)).toBeLessThanOrEqual(1);
}

for (const renderer of ['classic', '3d'] as const) {
  for (const animations of [true, false]) {
    test(`coming back to a ${renderer} result ${animations ? 'replays nothing' : 'stays still with animations off'}`, async ({
      page,
    }) => {
      if (renderer === '3d') test.slow();
      await page.addInitScript(
        ({ renderer, animations }) => {
          const g = globalThis as Motion & { __MAHJONG_TEST_RENDERER__?: string };
          g.__MAHJONG_TEST_RENDERER__ = renderer;
          // Low quality has no pointer parallax to move the camera.
          localStorage.setItem('mj.settings.v1', JSON.stringify({ animations, quality: 'low' }));
          g.__entrances = [];
          document.addEventListener('animationstart', (e) => {
            if (/^mj(Fade|Stamp)$/.test(e.animationName)) g.__entrances!.push(e.animationName);
          });
          g.__tiles = () => {
            const rects =
              renderer === '3d'
                ? (g.__MAHJONG_TABLE_3D_DEBUG__?.()?.tiles ?? []).map((t) => t.rect)
                : Array.from(
                    document.querySelectorAll('[data-tutorial-target="own-hand"] svg'),
                    (el) => el.getBoundingClientRect(),
                  );
            return rects.flatMap((r) => (r ? [r.left, r.top] : []));
          };
        },
        { renderer, animations },
      );
      await page.goto('/');
      await startSoloMatch(page);
      await dismissDice(page);
      await showWin(page);
      const stamp = page.getByTestId('win-stamp');
      const finished = () =>
        stamp.evaluate((el) => el.getAnimations().every((a) => a.playState === 'finished'));
      const stamps = async () => (await entrances(page)).filter((n) => n === 'mjStamp').length;
      const toCalculator = async () => {
        await page.getByTestId('open-in-calculator').click();
        await expect(page.getByTestId('calculator-back-button')).toBeVisible();
      };
      await expect.poll(stamps).toBe(animations ? 1 : 0);
      await expect.poll(finished).toBe(true);
      await stamp.evaluate((el) => el.setAttribute('data-mark', 'first'));
      const scene = page.locator('[data-testid="table-3d-scene"] canvas');
      if (renderer === '3d') await scene.evaluate((el) => el.setAttribute('data-mark', 'first'));

      for (const back of [
        () => page.getByTestId('calculator-back-button').click(),
        () => page.goBack(),
      ]) {
        await watchTiles(page);
        const before = await entrances(page);
        await toCalculator();
        await back();
        await expect(stamp).toBeVisible();
        await expectTilesStill(page);
        expect(await entrances(page)).toEqual(before);
        await expect(stamp).toHaveAttribute('data-mark', 'first');
        if (renderer === '3d') await expect(scene).toHaveAttribute('data-mark', 'first');
      }

      if (animations) {
        // The next result arrives with its own stamp, slow enough to leave part-way.
        await page.addStyleTag({ content: '.mj-win-stamp{animation-duration:20s!important}' });
        await page.evaluate(() => {
          const store = (
            globalThis as unknown as { __MAHJONG_TEST_GET_STATE__: () => Store }
          ).__MAHJONG_TEST_GET_STATE__();
          store.setState({ ...store.state, phase: 'turn', lastResult: undefined });
        });
        await expect(stamp).toHaveCount(0);
        await showWin(page);
        await expect.poll(stamps).toBe(2);
        await toCalculator();
        await page.goBack();
        await expect(stamp).toBeVisible();
        await page.waitForTimeout(300);
        expect(await stamps()).toBe(2);
      }

      // Turned on its side meanwhile: the table takes the new shape.
      await toCalculator();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goBack();
      await expect(page.getByRole('button', { name: 'Start next hand' })).toBeInViewport();
      if (renderer === '3d') {
        await expect(scene).toHaveAttribute('data-mark', 'first');
        await expect
          .poll(() =>
            scene.evaluate((el) => {
              const c = el as HTMLCanvasElement;
              return [c.clientWidth, c.clientHeight, Math.round((c.width / c.height) * 100)];
            }),
          )
          .toEqual([390, 844, 46]);
      }
    });
  }
}

test('a match started after visiting other screens is not rebuilt on every move', async ({
  page,
}) => {
  await pinPuzzleDate(page);
  await page.goto('/');
  for (const [open, leave] of [
    ['daily-puzzle-button', 'puzzle-back-button'],
    ['hand-calculator-button', 'calculator-back-button'],
    ['tile-reference-link', 'tiles-back'],
  ] as const) {
    await page.getByTestId(open).click();
    await expect(page.getByTestId(leave)).toHaveText('Lobby');
    await page.getByTestId(leave).click();
    await expect(page).toHaveURL('/');
    await expect(lobbies(page)).toHaveCount(1);
  }

  await startSoloMatch(page);
  await markMatch(page);
  await page.getByTestId('own-hand-tile').first().click();
  await waitForUserDrawCue(page);
  await expectSameMatch(page);
});

test('the guided hand opened from the course is not rebuilt on every move', async ({ page }) => {
  await page.addInitScript((last) => {
    localStorage.setItem(
      'mj.learn.progress.v1',
      JSON.stringify({ version: 1, completed: [], current: last }),
    );
  }, STEPS.length - 1);
  await page.goto('/');
  await page.getByTestId('learn-mahjong').click();
  await page.getByTestId(`course-option-${STEPS.at(-1)!.correct}`).click();
  await page.getByTestId('course-next').click();
  await page.getByTestId('course-start-hand').click();
  await expect(page).toHaveURL(/\/match/);
  await expect(page.getByText('Opening dice')).toBeVisible({ timeout: 15_000 });

  await markMatch(page);
  for (const step of ['Opening dice', 'Welcome to mahjong', 'These are your 14 tiles']) {
    await expect(page.getByText(step)).toBeVisible();
    await page.getByRole('button', { name: 'Got it' }).click();
  }
  await expect(page.getByText('Pick a tile to discard')).toBeVisible();
  await page.getByTestId('own-hand-tile').first().click();
  await page.getByRole('button', { name: 'Done' }).click({ timeout: 30_000 });
  await expectSameMatch(page);

  await page.getByRole('button', { name: 'Back to lobby' }).click();
  await expect(page).toHaveURL('/');
  await expect(lobbies(page)).toHaveCount(1);
  await expect(lobbies(page)).toBeVisible();
});

test('an online match that connects late comes to the front of the screen opened meanwhile', async ({
  page,
}) => {
  const server = await startTestServer();
  try {
    let answer = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.routeWebSocket(/\/parties\//, async (ws) => {
      await answered;
      ws.connectToServer();
    });
    await page.goto(`/?serverUrl=${encodeURIComponent(`ws://127.0.0.1:${server.port}`)}`);
    await page.getByLabel('Match code').fill('SLOWX');
    await page.getByRole('button', { name: 'Join match' }).click();
    await page.getByTestId('hand-calculator-button').click();
    await expect(page.getByTestId('calculator-back-button')).toBeVisible();

    answer();
    await expect(page).toHaveURL(/\/match\?code=SLOWX&serverUrl=/);
    await page.getByRole('button', { name: 'Leave' }).click();
    await expect(page).toHaveURL('/');
    await expect(lobbies(page)).toHaveCount(1);
    await expect(lobbies(page)).toBeVisible();
  } finally {
    await server.close();
  }
});

test('trying a scoring rule in the calculator puts away the sheet it was opened from', async ({
  page,
}) => {
  await page.goto('/');
  await startSoloMatch(page);
  await markMatch(page);
  await page.getByTestId('open-menu').click();
  await page.getByRole('button', { name: 'Scoring rules' }).click();
  const suits = page.getByTestId('scoring-cat-composition');
  await expect(suits).toHaveAttribute('aria-expanded', 'false');
  await suits.click();
  await expect(suits).toHaveAttribute('aria-expanded', 'true');
  await page.getByTestId('try-rule-清一色').click();
  await expect(page).toHaveURL(/\/calculator\?h=/);
  await expect(page.getByTestId('scoring-rules-body')).toHaveCount(0);

  await page.getByTestId('calculator-back-button').click();
  await expect(page).toHaveURL(/\/match/);
  await expectSameMatch(page);
});

test('screens opened from another screen offer "Back" and return to it as it was', async ({
  page,
}) => {
  await pinPuzzleDate(page);
  await page.goto('/learn');
  await page.getByTestId('course-tiles').click();
  await expect(page.getByTestId('tiles-back')).toHaveText('Back');
  await page.getByTestId('tiles-back').click();
  await expect(page).toHaveURL(/\/learn$/);

  await page.goto('/puzzle');
  await expect(page.getByTestId('puzzle-back-button')).toHaveText('Lobby');
  await page.getByTestId('puzzle-hand').getByRole('button').first().click();
  await page.getByTestId('puzzle-open-calculator').click();
  await expect(page.getByTestId('calculator-back-button')).toHaveText('Back');
  await page.getByTestId('calculator-back-button').click();
  await expect(page).toHaveURL(/\/puzzle$/);
  await expect(page.getByTestId('puzzle-result')).toBeVisible();

  // Nothing underneath on a direct visit.
  await page.getByTestId('puzzle-back-button').click();
  await expect(page).toHaveURL('/');
  await expect(lobbies(page)).toBeVisible();
});

test('the replay library keeps its search and drops a replay deleted in the player', async ({
  page,
}) => {
  await page.goto('/replays');
  await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible();
  await page.evaluate(() => {
    (
      globalThis as unknown as { __MAHJONG_TEST_REPLAY_FIXTURE__: (o: object) => string }
    ).__MAHJONG_TEST_REPLAY_FIXTURE__({ seed: 5, hands: 1 });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open library' }).click();
  await page.getByLabel('Search replays').fill('solo');

  const row = page.getByRole('button', { name: /^Open replay from/ });
  await row.click();
  await page.getByRole('button', { name: '← Library' }).click();
  await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible();
  await expect(page.getByLabel('Search replays')).toHaveValue('solo');

  await row.click();
  await page.getByTestId('replay-delete').click();
  const confirm = page.getByRole('dialog', { name: 'Delete replay?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  await page.getByTestId('replay-delete').click();
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible();
  await expect(row).toHaveCount(0);

  await page.getByRole('button', { name: '← Lobby' }).click();
  await expect(lobbies(page)).toHaveCount(1);
  await expect(page.getByText(/^No replays yet/)).toBeVisible();
});

test('an unknown address has a reachable route home on a short phone', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 300 });
  await page.goto('/expired-page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  const lobby = page.getByTestId('not-found-lobby');
  await lobby.scrollIntoViewIfNeeded();
  await expect(lobby).toBeInViewport({ ratio: 1 });
  await lobby.click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('button', { name: 'Play vs bots' })).toBeVisible();
});

test('the lobby guides fit a narrow phone and lead back to the game', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  const fits = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    const brand = page.getByRole('banner').getByRole('link', { name: 'Modern Mahjong' });
    const play = page.getByRole('banner').getByRole('link', { name: 'Play now' });
    const a = (await brand.boundingBox())!;
    const b = (await play.boundingBox())!;
    expect(a.y + a.height / 2).toBeCloseTo(b.y + b.height / 2, 0);
    expect(a.x + a.width).toBeLessThan(b.x);
    await page.setViewportSize({ width: 740, height: 360 });
    for (const link of await page.locator('.hero a').all()) {
      await expect(link).toBeInViewport({ ratio: 1 });
    }
    await page.setViewportSize({ width: 320, height: 568 });
  };
  await page.getByRole('link', { name: 'Scoring guide', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Scoring in faan/ })).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(33);
  await fits();
  await page.getByRole('link', { name: 'All 33 patterns' }).click();
  await expect(page.locator('#winning-title')).toBeInViewport();
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'How to play' })
    .click();
  await expect(page.getByRole('heading', { name: /How to play/ })).toBeVisible();
  await fits();
  await page.getByRole('banner').getByRole('link', { name: 'Play now' }).click();
  await expect(page.getByRole('button', { name: 'Play vs bots' })).toBeVisible();
});

for (const [locale, title] of [
  ['zh-HK', '計番指南'],
  ['zh-Hans', '计番指南'],
] as const) {
  test(`the ${locale} lobby opens the matching scoring table and how-to guide`, async ({
    page,
  }) => {
    await page.addInitScript((locale) => {
      localStorage.setItem('mj.settings.v1', JSON.stringify({ locale, renderer: 'classic' }));
    }, locale);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await page.getByRole('link', { name: title, exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page.locator('tbody tr')).toHaveCount(33);
    await expect(page.locator('tbody .optional')).toHaveCount(4);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    await page.locator(`header nav a[href="/${locale}/how-to-play/"]`).click();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page.locator('h1')).toContainText('玩法');
    await page.locator('figure a').click();
    await expect(page.getByTestId('calculator-mode-win')).toContainText(/3\s*番/);
  });
}
