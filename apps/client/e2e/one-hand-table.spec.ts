import { type GameState, type Tile, tileId } from '@mahjong/game-logic';
import { isMatchComplete } from '@mahjong/match-session';
import type { Locator, Page } from '@playwright/test';
import { tileName } from '../src/i18n/tiles';
import { buildReplayFixture } from '../src/replay/fixture';
import { orderHand } from '../src/ui/handSort';
import type { ThumbSide } from '../src/ui/match/thumbHelpers';
import { expect, hermeticTest as test } from './_helpers';
import { FULLEST, fullestOffer, saveSoloMatch } from './_helpers-claims';
import { handTileBoxes, overlaps, waitForDealSettled } from './_helpers-three-table';

/**
 * A turn played with one thumb on an upright phone, with real touches: answer a
 * claim, draw, go through the hand and discard from the lower corner.
 */
test.use({ hasTouch: true, isMobile: true });
test.setTimeout(90_000);

/** How far in from the corner, on each axis, a control's middle may lie. */
const REACH_PX = 230;
const POLL = { timeout: 15_000 };

type Renderer = 'classic' | '3d';
type Size = { width: number; height: number };
interface Seen {
  hand: number[];
  thrown: number[];
}

async function pinPage(page: Page, renderer: Renderer, settings: object): Promise<void> {
  await page.addInitScript(
    ([renderer, settings]) => {
      const g = globalThis as {
        __MAHJONG_TEST_RENDERER__?: string;
        __MAHJONG_TEST_BOT_PACE_MS__?: number;
        __MAHJONG_TEST_BOT_CLAIM_DELAY_MS__?: number;
      };
      g.__MAHJONG_TEST_RENDERER__ = renderer;
      g.__MAHJONG_TEST_BOT_PACE_MS__ = 0;
      g.__MAHJONG_TEST_BOT_CLAIM_DELAY_MS__ = 0;
      localStorage.setItem('mj.settings.v1', settings);
    },
    [renderer, JSON.stringify({ locale: 'en', ...settings })] as const,
  );
}

/** The six-option offer, with a circle tile next on the wall: it lands mid-hand. */
function offerThenCircle(): { state: GameState; next: Tile } {
  const state = fullestOffer();
  const at = state.wall.findIndex((t) => t.kind === 'suit' && t.suit === 'pin');
  const next = state.wall[at]!;
  // The wall is drawn from its end.
  return { state: { ...state, wall: [...state.wall.filter((t) => t !== next), next] }, next };
}

async function openOffer(page: Page, state: GameState, size: Size): Promise<void> {
  await saveSoloMatch(page, state);
  await page.setViewportSize(size);
  await page.goto('/match?solo=1');
  await expect(page.getByTestId('claim-bar')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('thumb-controls')).toBeVisible();
}

/** The player's own tiles, and everything they have thrown, by tile id. */
async function seen(page: Page): Promise<Seen> {
  const { hand, thrown } = await page.evaluate(() => {
    const { state } = (
      globalThis as unknown as { __MAHJONG_TEST_GET_STATE__: () => { state: GameState } }
    ).__MAHJONG_TEST_GET_STATE__();
    return {
      hand: state.hands[0],
      thrown: state.discardOrder.filter((d) => d.from === 0).map((d) => d.tile),
    };
  });
  return { hand: hand.map(tileId), thrown: thrown.map(tileId) };
}

/** Where to touch `control`, `along` its width. Unlike a Playwright tap, this never scrolls. */
async function spot(control: Locator, along = 0.5) {
  const box = (await control.boundingBox())!;
  return { x: box.x + box.width * along, y: box.y + box.height / 2 };
}

async function touch(page: Page, control: Locator): Promise<void> {
  await expect(control).toBeVisible(POLL);
  const { x, y } = await spot(control);
  await page.touchscreen.tap(x, y);
}

/** A touch on the middle lands on the control, and a thumb in the corner gets there. */
async function expectInReach(control: Locator, side: ThumbSide, size: Size): Promise<void> {
  await expect(control).toBeVisible(POLL);
  const { x, y } = await spot(control);
  expect(side === 'left' ? x : size.width - x).toBeLessThanOrEqual(REACH_PX);
  expect(size.height - y).toBeLessThanOrEqual(REACH_PX);
  await expect
    .poll(() =>
      control.evaluate((el, at) => el.contains(document.elementFromPoint(at.x, at.y)), { x, y }),
    )
    .toBe(true);
}

async function expectThumbSized(control: Locator): Promise<void> {
  const box = (await control.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(43.99);
  expect(box.height).toBeGreaterThanOrEqual(43.99);
}

/** The whole of `text` shows, on one line within `control`. */
async function expectWholeText(control: Locator, text: string): Promise<void> {
  const label = control.getByText(text, { exact: true });
  await expect(label).toBeVisible(POLL);
  const { words, box } = await label.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const edges = ({ left, right, top, bottom }: DOMRect) => ({ left, right, top, bottom });
    return {
      words: edges(range.getBoundingClientRect()),
      box: edges(el.getBoundingClientRect()),
    };
  });
  const button = (await control.boundingBox())!;
  const fits = `"${text}" is ${words.right - words.left} px wide`;
  // A label too long for its button is cut to its own box, with an ellipsis.
  expect(words.left, fits).toBeGreaterThanOrEqual(box.left - 0.1);
  expect(words.right, fits).toBeLessThanOrEqual(box.right + 0.1);
  expect(box.left, fits).toBeGreaterThanOrEqual(button.x);
  expect(box.right, fits).toBeLessThanOrEqual(button.x + button.width);
  expect(box.top, fits).toBeGreaterThanOrEqual(button.y);
  expect(box.bottom, fits).toBeLessThanOrEqual(button.y + button.height);
}

/** Slide a finger sideways from the middle of `control`, `by` px at a time. */
async function slide(page: Page, control: Locator, dx: number, by: number): Promise<void> {
  const { x, y } = await spot(control);
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: at === undefined ? [] : [{ x: at, y }],
    });
  await send('touchStart', x);
  for (let moved = by; moved <= Math.abs(dx); moved += by) {
    await send('touchMove', x + Math.sign(dx) * moved);
  }
  await send('touchEnd');
}

const PHONES: {
  renderer: Renderer;
  side: ThumbSide;
  size: Size;
  confirmDiscard: boolean;
}[] = [
  {
    renderer: 'classic',
    side: 'right',
    size: { width: 320, height: 568 },
    confirmDiscard: false,
  },
  { renderer: 'classic', side: 'left', size: { width: 412, height: 915 }, confirmDiscard: true },
  { renderer: '3d', side: 'left', size: { width: 320, height: 568 }, confirmDiscard: false },
  { renderer: '3d', side: 'right', size: { width: 412, height: 915 }, confirmDiscard: true },
];

for (const { renderer, side, size, confirmDiscard } of PHONES) {
  const view = renderer === '3d' ? '3D' : '2D';
  const confirm = confirmDiscard ? ', confirming discards' : '';
  const phone = `${size.width}×${size.height}`;
  test(`${view}, ${side} thumb, ${phone}${confirm}: a whole turn in reach`, async ({ page }) => {
    const control = (id: string) => page.getByTestId(`thumb-${id}`);
    const chosen = control('chosen');
    const expectChosen = (tile: Tile) =>
      expect(chosen).toHaveText(`${tileName(tile, 'en')} chosen`, POLL);
    const { state, next } = offerThenCircle();
    await pinPage(page, renderer, { thumbSide: side, confirmDiscard });
    await openOffer(page, state, size);
    if (renderer === '3d') await waitForDealSettled(page);

    // The claim: every option in reach, on the thumb's side, clear of what is around it.
    const bar = page.getByTestId('claim-bar');
    const options = bar.getByRole('button');
    expect(
      await options.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label'))),
    ).toEqual(FULLEST);
    for (const option of await options.all()) await expectInReach(option, side, size);
    const strip = (await bar.boundingBox())!;
    const edgeGap = side === 'left' ? strip.x : size.width - strip.x - strip.width;
    expect(edgeGap).toBeLessThanOrEqual(20);
    expect(overlaps(strip, (await page.getByTestId('thumb-controls').boundingBox())!)).toBe(false);
    if (renderer === '3d') {
      const under = { ...strip, y: strip.y + 2, height: strip.height - 2 };
      expect((await handTileBoxes(page)).filter((tile) => overlaps(under, tile))).toEqual([]);
    }
    await touch(page, bar.getByRole('button', { name: 'Pass', exact: true }));

    // Draw, touched twice: one tile comes and none goes.
    await expectInReach(control('draw'), side, size);
    await expectThumbSized(control('draw'));
    const draw = await spot(control('draw'), 0.25);
    await page.touchscreen.tap(draw.x, draw.y);
    await page.touchscreen.tap(draw.x, draw.y);
    await expect(control('discard')).toBeVisible(POLL);
    const own = [...state.hands[0], next];
    const drawnHand = own.map(tileId).sort((a, b) => a - b);
    const expectNothingThrown = async () => {
      const now = await seen(page);
      expect(now.hand.sort((a, b) => a - b)).toEqual(drawnHand);
      expect(now.thrown).toEqual([]);
    };
    await expectNothingThrown();
    // In 2D the drawn tile is shown on its way first, and joins the hand after that.
    if (renderer === '3d') await waitForDealSettled(page);
    else await expect(page.getByTestId('own-hand-tile')).toHaveCount(own.length, POLL);
    for (const id of ['previous', 'next', 'discard', 'menu', 'sort']) {
      await expectInReach(control(id), side, size);
      await expectThumbSized(control(id));
    }

    // The second touch chose nothing, or the drawn tile if that was already in the hand.
    // Otherwise the first arrow does.
    const early = await chosen.textContent();
    expect(['', `${tileName(next, 'en')} chosen`]).toContain(early);
    if (early === '') await touch(page, control('next'));
    await expectChosen(next);
    await expect(control('discard')).toBeEnabled();
    await expectWholeText(control('discard'), 'Discard');
    await expectWholeText(control('sort'), 'Suit');

    // The hand as shown: 3D keeps the drawn tile apart, at its end.
    const shown = (mode: 'suit' | 'num') =>
      renderer === '3d' ? [...orderHand(state.hands[0], mode), next] : orderHand(own, mode);
    const bySuit = shown('suit');
    const drawnAt = bySuit.indexOf(next);
    const inward = side === 'left' ? 1 : -1;
    // In 3D that leaves no room for a slide, so go back into the hand for it first.
    const startAt = renderer === '3d' ? (side === 'left' ? 7 : 10) : drawnAt;
    for (let at = drawnAt; at !== startAt; ) {
      at -= 1;
      await touch(page, control('previous'));
      await expectChosen(bySuit[at]!);
    }
    const start = bySuit[startAt]!;
    const reached = bySuit[startAt + inward * 3]!;

    // A slide goes over several tiles and discards none, as far in few moves as in
    // many; the next touch, straight after it, moves by one.
    const [outer, inner] = side === 'left' ? ['previous', 'next'] : ['next', 'previous'];
    await slide(page, control(outer!), inward * 72, 6);
    await expectChosen(reached);
    await slide(page, control(inner!), inward * -72, 36);
    await expectChosen(start);
    await slide(page, control(outer!), inward * 72, 72);
    await expectChosen(reached);
    await touch(page, control('next'));
    const kept = bySuit[startAt + inward * 3 + 1]!;
    await expectChosen(kept);
    await expectNothingThrown();

    // Neither the menu nor a new order loses the choice.
    await touch(page, control('menu'));
    const menu = page.getByRole('dialog', { name: 'Menu', exact: true });
    await expect(menu).toBeVisible(POLL);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden(POLL);
    await touch(page, control('sort'));
    await expect(control('sort')).toHaveAttribute('aria-label', /Sort mode: Number/, POLL);
    await expectWholeText(control('sort'), 'Number');
    await expectInReach(control('sort'), side, size);
    await expectThumbSized(control('sort'));
    await expectChosen(kept);

    // On to the end of the hand, where a thumb doesn't reach, in the order now shown.
    const byNumber = shown('num');
    const end = side === 'left' ? byNumber.length - 1 : 0;
    for (let at = byNumber.indexOf(kept); at !== end; ) {
      at += inward;
      await touch(page, control(side === 'left' ? 'next' : 'previous'));
      await expectChosen(byNumber[at]!);
    }
    const target = byNumber[end]!;
    await expect(control('discard')).toHaveAttribute(
      'aria-label',
      `Discard ${tileName(target, 'en')}`,
    );
    await expectNothingThrown();

    // Discard, touched twice: only that very tile goes. Another player may claim it at
    // once, which takes it off the discards, so look at the hand.
    const kept13 = drawnHand.filter((id) => id !== tileId(target));
    const handNow = async () => (await seen(page)).hand.sort((a, b) => a - b);
    const discard = await spot(control('discard'));
    await page.touchscreen.tap(discard.x, discard.y);
    await page.touchscreen.tap(discard.x, discard.y);
    await expect.poll(handNow, POLL).toEqual(kept13);
    await expect(chosen).toHaveText('');
    expect(await handNow()).toEqual(kept13);

    // The bots play on. The old choice must not come back with the next tile.
    if (renderer === '3d') return;
    const pass = bar.getByRole('button', { name: 'Pass', exact: true });
    await expect(async () => {
      if (await pass.isVisible()) await touch(page, pass);
      await expect(control('draw')).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await touch(page, control('draw'));
    await expect(control('discard')).toHaveAttribute(
      'aria-label',
      'Discard: choose a tile first',
      POLL,
    );
    await touch(page, control('discard'));
    expect((await seen(page)).thrown).toEqual([tileId(target)]);
  });
}

test('after a run the arrows start at the end of the hand, with nothing to draw', async ({
  page,
}) => {
  const size = { width: 320, height: 568 };
  await pinPage(page, 'classic', { thumbSide: 'left' });
  await openOffer(page, fullestOffer(), size);
  await touch(page, page.getByRole('button', { name: 'Chi 4·5·6', exact: true }));

  const discard = page.getByTestId('thumb-discard');
  await expect(discard).toHaveAttribute('aria-label', 'Discard: choose a tile first', POLL);
  await expect(page.getByTestId('thumb-draw')).toHaveCount(0);
  await expectInReach(discard, 'left', size);
  await touch(page, page.getByTestId('thumb-next'));
  await expect(discard).toHaveAttribute('aria-label', 'Discard 3 man');
  await touch(page, page.getByTestId('thumb-previous'));
  await expect(discard).toHaveAttribute('aria-label', 'Discard Green dragon');
  const now = await seen(page);
  expect(now.hand).toHaveLength(11);
  expect(now.thrown).toEqual([]);
});

test('turned off, held sideways or in a lesson, the usual controls are back', async ({ page }) => {
  await pinPage(page, 'classic', { thumbSide: 'right' });
  await openOffer(page, fullestOffer(), { width: 412, height: 915 });
  const controls = page.getByTestId('thumb-controls');
  // The dock has a menu button of its own, so count the ones outside it.
  const usualMenu = page.locator('[aria-label="Open menu"]:not([data-testid="thumb-menu"])');
  await expect(controls).toBeVisible();
  await expect(usualMenu).toHaveCount(0);

  await page.setViewportSize({ width: 915, height: 412 });
  await expect(controls).toHaveCount(0);
  await expect(page.getByTestId('claim-bar')).toBeVisible();
  await expect(usualMenu).toBeVisible();
  await page.setViewportSize({ width: 412, height: 915 });
  await expect(controls).toBeVisible();

  await page.evaluate(() => {
    (
      globalThis as unknown as {
        __MAHJONG_TEST_GET_STATE__: () => { setSettings: (patch: object) => void };
      }
    )
      .__MAHJONG_TEST_GET_STATE__()
      .setSettings({ thumbSide: 'off' });
  });
  await expect(controls).toHaveCount(0);
  await expect(usualMenu).toBeVisible();

  // Loading the page again turns the setting back on.
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible(POLL);
  await page.evaluate(() => {
    (
      globalThis as { __MAHJONG_TEST_START_TUTORIAL__?: (id: string) => void }
    ).__MAHJONG_TEST_START_TUTORIAL__?.('basics');
  });
  await expect(page.getByTestId('tutorial-next')).toBeVisible(POLL);
  await expect(usualMenu).toBeVisible();
  await expect(controls).toHaveCount(0);
});

/** Hands played out by the fixture's bots, each as it ended, in an East match or an endless one. */
function finishedHands(matchLength: 'east' | 'endless'): GameState[] {
  return buildReplayFixture({ seed: 5, hands: 8 })
    .frames.map(({ state }) => ({ ...state, rules: { ...state.rules, matchLength } }))
    .filter((state) => state.phase === 'resolved');
}

/** The middle of a clear 44 px square of `control`, as near to the thumb's edge as it goes. */
async function cornerSpot(control: Locator, side: ThumbSide, size: Size) {
  await expect(control).toBeVisible({ timeout: 30_000 });
  await expect(control).toBeEnabled();
  // A sheet slides up first. Unlike a trial click, this wait never scrolls.
  await (await control.elementHandle())!.waitForElementState('stable');
  const box = (await control.boundingBox())!;
  const left = Math.max(box.x, side === 'left' ? 0 : size.width - REACH_PX);
  const right = Math.min(box.x + box.width, side === 'left' ? REACH_PX : size.width);
  const top = Math.max(box.y, size.height - REACH_PX);
  const bottom = Math.min(box.y + box.height, size.height);
  expect(right - left).toBeGreaterThanOrEqual(43.99);
  expect(bottom - top).toBeGreaterThanOrEqual(43.99);
  const at = { x: side === 'left' ? left + 22 : right - 22, y: (top + bottom) / 2 };
  const clear = await control.evaluate(
    (el, { x, y }) =>
      [
        [0, 0],
        [-21, 0],
        [21, 0],
        [0, -21],
        [0, 21],
      ].every(([dx, dy]) => el.contains(document.elementFromPoint(x + dx!, y + dy!))),
    at,
  );
  expect(clear, 'nothing lies over it').toBe(true);
  return at;
}

for (const { name, renderer, side, size, ended, startsOver } of [
  {
    name: '3D, right thumb, 412×915: the next hand after a win',
    renderer: '3d',
    side: 'right',
    size: { width: 412, height: 915 },
    ended: () => finishedHands('endless').find((s) => s.lastResult?.kind === 'win')!,
    startsOver: false,
  },
  {
    name: '2D, left thumb, 320×568: a rematch from the final standings',
    renderer: 'classic',
    side: 'left',
    size: { width: 320, height: 568 },
    ended: () => finishedHands('east').find(isMatchComplete)!,
    startsOver: true,
  },
] as const) {
  test(`${name} is in reach`, async ({ page }) => {
    const state = ended();
    await pinPage(page, renderer, { thumbSide: side });
    // The dice of the finished hand have been seen.
    await page.addInitScript(
      (seed) => localStorage.setItem('mj.dismissedDiceSeed.v1', seed),
      String(state.seed),
    );
    await saveSoloMatch(page, state);
    await page.setViewportSize(size);
    await page.goto('/match?solo=1');

    const next = startsOver
      ? page
          .getByRole('dialog', { name: 'Final standings', exact: true })
          .getByRole('button', { name: 'Rematch', exact: true })
      : page.getByRole('button', { name: 'Start next hand', exact: true });
    const { x, y } = await cornerSpot(next, side, size);
    await page.touchscreen.tap(x, y);

    const table = () =>
      page.evaluate(() => {
        const { state } = (
          globalThis as unknown as { __MAHJONG_TEST_GET_STATE__: () => { state: GameState } }
        ).__MAHJONG_TEST_GET_STATE__();
        return { over: Boolean(state.lastResult), seed: state.seed, scores: state.scoreboard };
      });
    await expect.poll(async () => (await table()).over, POLL).toBe(false);
    const now = await table();
    expect(now.seed).not.toBe(state.seed);
    expect(now.scores).toEqual(startsOver ? { 0: 0, 1: 0, 2: 0, 3: 0 } : state.scoreboard);
  });
}
