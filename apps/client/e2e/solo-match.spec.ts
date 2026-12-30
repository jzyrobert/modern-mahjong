import {
  emptyState,
  type GameState,
  type SuitRank,
  soloRulesFrom,
  type Tile,
} from '@mahjong/game-logic';
import type { Page } from '@playwright/test';
import { expect, test, waitForUserDrawCue } from './_helpers';

// Pin the lobby's `randomSeed()` to a value where the engine's opening
// dice roll lands seat 0 (the user) as dealer outright (sums: 10/5/6/8).
// Without this, dealer selection is non-deterministic and the test's
// "user has 14 tiles + must discard" precondition no longer holds.
const TEST_SEED = 5;

test.beforeEach(async ({ page }) => {
  await page.addInitScript((seed) => {
    (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = seed;
  }, TEST_SEED);
});

test('solo match: lobby → match, user discards, bots take over', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();

  await page.getByRole('button', { name: 'Play vs bots' }).click();

  await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible();
  await page.getByRole('button', { name: 'Start match' }).click();

  // Engine has dealt — HUD shows the live wall.
  await expect(page.getByText(/\d+ left/)).toBeVisible();
  const initial = await readWallCount(page);
  expect(initial).toBeGreaterThan(0);

  // The dealer (user, seat 0) is dealt 14 tiles, holding the turn until they
  // discard. Click any tile to hand the turn off to the bots, then verify
  // they actually play (wall count drops further).
  // Screen readers are told whose move it is, then what was thrown.
  const news = page.getByTestId('table-news');
  await expect(news).toHaveAttribute('aria-live', 'polite');
  await expect(news).toContainText('Your turn · discard.');
  await page.getByTestId('own-hand-tile').first().click();
  await expect(news).toContainText('You discarded');

  await expect
    .poll(() => readWallCount(page), {
      timeout: 30_000,
      message: 'Wall count never decreased after user discard — bots may be stuck',
    })
    .toBeLessThan(initial);
});

test('a tap still discards when the page scrolls a little under it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();

  const tile = page.getByTestId('own-hand-tile').first();
  await tile.hover();
  await page.mouse.down();
  await tile.evaluate(async (el) => {
    const scrolled = new Promise((done) =>
      window.addEventListener('scroll', done, { once: true, capture: true }),
    );
    for (let box: Element | null = el; box; box = box.parentElement) {
      const before = box.scrollTop;
      box.scrollTop = before > 0 ? before - 4 : 4;
      if (box.scrollTop !== before) return scrolled.then(() => undefined);
    }
    throw new Error('nothing around the hand scrolls');
  });
  await page.mouse.up();
  await expect(page.getByTestId('table-news')).toContainText('You discarded');
});

test('after the first round-trip, the highlighted draw-tile pulls a new tile', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();

  // Hand turn off to bots.
  await page.getByTestId('own-hand-tile').first().click();

  // Once the turn comes back, the engine flips `hasDrawn` to false and the
  // wall's next tile surfaces as the highlighted draw target inside the
  // center HUD. (The old "Draw" button is gone — this is the only way to
  // advance the user's turn.) Solo's claim window is now infinite, so
  // we auto-pass any incidental claim opportunities on the way back.
  const drawTile = page.getByTestId('wall-draw-next');
  await waitForUserDrawCue(page, 30_000);
  await drawTile.click();
  await expect(drawTile).toBeHidden();

  // The freshly-drawn tile flows through DrawTileOverlay: HandTile renders
  // its slot at opacity 0 while the popup animates, then the overlay's
  // finish callback fires `clearDrawAnimation()` and the slot fades back
  // to opacity 1. The overlay must be mounted by whichever shell is
  // active for this to land — if it isn't (e.g. DesktopShell missed the
  // mount), `drawAnimation` stays set and the drawn slot is stuck
  // invisible forever. Total overlay duration is ~1160ms; allow a wide
  // margin so flake from animation scheduling doesn't false-fail.
  await expect
    .poll(allOwnTilesVisible.bind(null, page), {
      timeout: 4_000,
      message: 'A drawn hand tile stayed invisible — DrawTileOverlay never cleared drawAnimation',
    })
    .toBe(true);

  // Round-trip a SECOND time. Pre-fix, `flashDrawAnimation`'s seq
  // counter reset to 1 on every `clearDrawAnimation`, so the second
  // draw alias-matched the overlay's `lastSeq` ref and the popup never
  // ran — leaving the matching HandTile stuck at opacity 0 because
  // `drawAnimation` itself was never cleared. This step exercises that
  // path: discard the just-drawn tile, wait for the cue again, click
  // draw, and re-check that every hand tile recovers.
  await page.getByTestId('own-hand-tile').first().click();
  await waitForUserDrawCue(page, 30_000);
  await drawTile.click();
  await expect(drawTile).toBeHidden();
  await expect
    .poll(allOwnTilesVisible.bind(null, page), {
      timeout: 4_000,
      message:
        'A second-draw hand tile stayed invisible — flashDrawAnimation seq counter regressed',
    })
    .toBe(true);
});

async function openFinishedEastMatch(page: Page): Promise<void> {
  const suited = (suit: 'man' | 'pin' | 'sou', rank: SuitRank, count: 2 | 3): Tile[] =>
    ([0, 1, 2] as const).slice(0, count).map((copy) => ({ kind: 'suit', suit, rank, copy }));
  // All triplets, two of them called: two rows of tiles in the result.
  const called = [suited('pin', 9, 3), suited('sou', 9, 3)];
  const concealed = [...suited('man', 1, 3), ...suited('pin', 5, 3), ...suited('sou', 5, 2)];
  const base = emptyState({ ...soloRulesFrom(), matchLength: 'east' });
  // The fourth and last dealer has just lost the deal.
  const state: GameState = {
    ...base,
    hands: { ...base.hands, 1: concealed },
    melds: { ...base.melds, 1: called.map((tiles) => ({ kind: 'peng', tiles, from: 3 })) },
    phase: 'resolved',
    dealer: 3,
    roundStartDealer: 0,
    scoreboard: { 0: 4, 1: 9, 2: 0, 3: 2 },
    lastResult: {
      kind: 'win',
      winner: 1,
      from: 3,
      tile: concealed[0]!,
      selfDraw: false,
      faan: 3,
      breakdown: [
        {
          name: '對對和',
          english: 'All Triplets',
          faan: 3,
          tiles: [...called.flat(), ...concealed],
        },
      ],
    },
  };
  const lobby = { players: [], host: null, rules: state.rules };
  await page.addInitScript(
    (snapshot) => localStorage.setItem('mj.activeMatch.solo.v1', snapshot),
    JSON.stringify({ version: 1, state, lobby, you: 0 }),
  );
  await page.goto('/match?solo=1');
}

test('the standings of a finished match never cover the calculator', async ({ page }) => {
  // Low enough for the result to scroll.
  await page.setViewportSize({ width: 844, height: 240 });
  await openFinishedEastMatch(page);
  const standings = page.getByTestId('match-summary-modal');
  const calculator = page.getByTestId('open-in-calculator');
  const back = page.getByTestId('calculator-back-button');
  /** Longer than the standings take to open by themselves. */
  const pause = () => page.waitForTimeout(4_000);

  await calculator.click();
  await expect(back).toBeVisible();
  await pause();
  await expect(standings).toHaveCount(0);
  await back.click();
  await expect(standings).toBeVisible({ timeout: 10_000 });

  // The browser can go forward with the dialog open.
  await page.goForward();
  await expect(back).toBeVisible();
  await expect(standings).toHaveCount(0);
  await back.click();
  await page.getByRole('button', { name: 'Back to table' }).click();
  await expect(standings).toHaveCount(0);

  // Once closed they stay closed, and the result stays where it was scrolled to.
  /** Of the scroller around the result itself, whether or not it has room to scroll. */
  const scrolled = (to?: number) =>
    page.getByTestId('winner-heading').evaluate((el, top) => {
      let box = el.parentElement!;
      while (getComputedStyle(box).overflowY !== 'auto') box = box.parentElement!;
      if (top !== undefined) box.scrollTop = top;
      return box.scrollTop;
    }, to);
  expect(await scrolled(60)).toBe(60);
  // Not a mouse click, which would scroll the button into view first.
  await calculator.evaluate((el) => (el as HTMLElement).click());
  await expect(back).toBeVisible();
  await page.goBack();
  await expect(calculator).toBeAttached();
  await pause();
  await expect(standings).toHaveCount(0);
  expect(await scrolled()).toBe(60);
});

test('an East match ends with its standings, and a rematch starts from zero', async ({ page }) => {
  await openFinishedEastMatch(page);
  const standings = page.getByTestId('match-summary-modal');
  await expect(standings).toContainText('+9', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Back to table' }).click();
  await expect(standings).toBeHidden();

  await expect(page.getByRole('button', { name: 'Start next hand' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Rematch' }).click();
  await expect(page.getByTestId('own-hand-tile').first()).toBeVisible();
  const rematch = await page.evaluate(
    () =>
      (
        globalThis as unknown as { __MAHJONG_TEST_GET_STATE__: () => { state: GameState } }
      ).__MAHJONG_TEST_GET_STATE__().state,
  );
  expect(rematch).toMatchObject({
    prevailingWind: 'E',
    scoreboard: { 0: 0, 1: 0, 2: 0, 3: 0 },
  });
});

async function allOwnTilesVisible(page: Page): Promise<boolean> {
  return page.getByTestId('own-hand-tile').evaluateAll((nodes) =>
    nodes.every((n) => {
      const op = Number.parseFloat(window.getComputedStyle(n).opacity);
      return Number.isFinite(op) && op > 0.5;
    }),
  );
}

async function readWallCount(page: Page): Promise<number> {
  const text = await page.getByText(/\d+ left/).innerText();
  const m = text.match(/(\d+)\s*left/);
  return m ? Number.parseInt(m[1]!, 10) : Number.NaN;
}
