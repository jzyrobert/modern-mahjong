import {
  buildWall,
  emptyState,
  type GameState,
  reduce,
  sameTile,
  soloRulesFrom,
  type Tile,
} from '@mahjong/game-logic';
import type { Page } from '@playwright/test';
import { expect, test } from './_helpers';

/**
 * Layout regression coverage for ClaimBar's orientation variants.
 *
 *   - Portrait runs at the project's existing 360 × 800 phone-portrait
 *     test viewport (`claim-bar-options.spec.ts`) so isn't repeated
 *     here — that spec asserts the horizontal-row layout and the
 *     visible button set.
 *   - Landscape (906 × 412) mounts the bar inside `LandscapeShell`'s
 *     200-px right rail. The bar's bounding rect must stay inside
 *     the rail's bounding rect — a regression that lets the bar
 *     overflow (clipping the Pass button) lands the user in a state
 *     where they can't dismiss the claim. The bar fills the rail, so
 *     its own rect stays inside whatever it holds: the tests of the
 *     fullest offer check that every option takes a tap without
 *     scrolling, down to a 320 px tall phone. Below that the options
 *     may scroll, but never Pass.
 *   - Desktop (1280 × 900) overlays the bar to the right of the felt
 *     at width 260. The overlay must stay inside the wrapper's
 *     bounding rect, with the same Pass-visibility guarantee.
 */

const TEST_SEED = 30;

test.beforeEach(async ({ page }) => {
  await page.addInitScript((seed) => {
    (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = seed;
    (
      globalThis as { __MAHJONG_TEST_BOT_SCRIPTS__?: Record<string, unknown> }
    ).__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
  }, TEST_SEED);
});

interface FaceTile {
  kind: 'suit' | 'honor';
  suit?: 'man' | 'pin' | 'sou';
  rank?: number;
  honor?: string;
}

async function pickPengTarget(page: Page): Promise<FaceTile | null> {
  return await page.evaluate(() => {
    const get = (
      globalThis as { __MAHJONG_TEST_GET_STATE__?: () => { state: unknown; you: unknown } }
    ).__MAHJONG_TEST_GET_STATE__;
    if (!get) return null;
    const s = get() as {
      state: { hands: Record<number, FaceTile[]> } | null;
      you: number | null;
    };
    if (!s.state || s.you === null) return null;
    const userHand = s.state.hands[s.you] ?? [];
    const botHand = s.state.hands[1] ?? [];
    const key = (t: FaceTile) => (t.kind === 'suit' ? `s:${t.suit}:${t.rank}` : `h:${t.honor}`);
    const counts = new Map<string, { tile: FaceTile; n: number }>();
    for (const t of userHand) {
      const k = key(t);
      const cur = counts.get(k);
      if (cur) cur.n += 1;
      else counts.set(k, { tile: t, n: 1 });
    }
    const botFaces = new Set(botHand.map(key));
    for (const v of counts.values()) {
      if (v.n >= 2 && botFaces.has(key(v.tile))) return v.tile;
    }
    return null;
  });
}

async function dismissOpeningRolls(page: Page) {
  const dialog = page.getByText('Opening rolls');
  if (await dialog.isVisible({ timeout: 2_000 }).catch(() => false)) {
    await page.mouse.click(180, 200);
    await expect(dialog).toBeHidden({ timeout: 10_000 });
  }
}

async function driveToPengClaim(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await dismissOpeningRolls(page);
  await expect(page.getByText(/\d+ tiles/)).toBeVisible({ timeout: 10_000 });
  const target = await pickPengTarget(page);
  expect(target, 'seed 30 should expose a peng-able face').not.toBeNull();
  await page.evaluate((tile) => {
    const scripts = (globalThis as { __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, unknown> })
      .__MAHJONG_TEST_BOT_SCRIPTS__;
    if (scripts) scripts[1] = { discards: [tile] };
  }, target);
  await page.getByTestId('own-hand-tile').first().click();
  await expect(page.getByText('CLAIM?').first()).toBeVisible({ timeout: 15_000 });
  // Settle one frame so the bar's `boxShadow` + animations finish layout.
  await page.waitForTimeout(150);
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function rectOf(page: Page, selector: string): Promise<Rect | null> {
  return await page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement | null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, selector);
}

test('mobile landscape: claim bar renders inside the 200-px rail', async ({ page }) => {
  await page.setViewportSize({ width: 906, height: 412 });
  await driveToPengClaim(page);

  const bar = await rectOf(page, '[data-testid="claim-bar"]');
  expect(bar, 'claim bar must be in the DOM').not.toBeNull();
  expect(bar!.width).toBeLessThanOrEqual(200);
  // Pass button text must be visible — a regression where the bar
  // overflows the rail's bottom would clip it.
  await expect(page.getByText('Pass', { exact: true })).toBeVisible();
  await expect(page.getByText('Peng', { exact: true })).toBeVisible();
  // The bar should sit entirely above the felt's bottom edge.
  expect(bar!.y + bar!.height).toBeLessThanOrEqual(412);
});

test('mobile landscape: bar + own melds + bottom band coexist without overflow', async ({
  page,
}) => {
  await page.setViewportSize({ width: 906, height: 412 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await dismissOpeningRolls(page);
  await expect(page.getByText(/\d+ tiles/)).toBeVisible({ timeout: 10_000 });

  // Inject two fake melds into the user's state so YOUR MELDS renders
  // above the ClaimBar in the rail. Tests the overflow-safety contract
  // (residual #12 covers the desktop variant; this exercises landscape).
  await page.evaluate(() => {
    const store = (
      globalThis as { __MAHJONG_TEST_GET_STATE__?: () => { state: unknown } }
    ).__MAHJONG_TEST_GET_STATE__?.() as
      | { state: { melds: Record<number, unknown[]>; hands: Record<number, unknown[]> } | null }
      | undefined;
    if (!store?.state) return;
    const hand = store.state.hands[0] as { kind: string; suit?: string; rank?: number }[];
    const sample = hand[0];
    if (!sample) return;
    store.state.melds[0] = [
      { kind: 'peng', tiles: [sample, sample, sample] },
      { kind: 'chi', tiles: [sample, sample, sample] },
    ];
  });

  const target = await pickPengTarget(page);
  expect(target).not.toBeNull();
  await page.evaluate((tile) => {
    const scripts = (globalThis as { __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, unknown> })
      .__MAHJONG_TEST_BOT_SCRIPTS__;
    if (scripts) scripts[1] = { discards: [tile] };
  }, target);
  await page.getByTestId('own-hand-tile').first().click();
  await expect(page.getByText('CLAIM?').first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(150);

  // Pass button still tappable when melds card sits above the bar.
  await expect(page.getByText('Pass', { exact: true })).toBeVisible();
  const bar = await rectOf(page, '[data-testid="claim-bar"]');
  expect(bar!.y + bar!.height).toBeLessThanOrEqual(412);
});

test('desktop: claim bar overlay renders inside its 260-px wrapper', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await driveToPengClaim(page);
  const bar = await rectOf(page, '[data-testid="claim-bar"]');
  expect(bar, 'claim bar must be in the DOM').not.toBeNull();
  expect(bar!.width).toBeLessThanOrEqual(260);
  await expect(page.getByText('Pass', { exact: true })).toBeVisible();
  await expect(page.getByText('Peng', { exact: true })).toBeVisible();
});

/**
 * A saved solo match in which the left player has just thrown the last 5 man:
 * the player may peng, gang or take any of three runs. The engine opens the
 * claim window itself, so an answer is played for real.
 */
function fullestOffer(): GameState {
  const deck = buildWall();
  const take = (want: Tile) =>
    deck.splice(
      deck.findIndex((t) => sameTile(t, want)),
      1,
    )[0]!;
  const man = (rank: number, copy = 0) => take({ kind: 'suit', suit: 'man', rank, copy } as Tile);
  const claimed = man(5, 3);
  const own = [
    ...[0, 1, 2].map((copy) => man(5, copy)),
    ...[3, 4, 6, 7].map((rank) => man(rank)),
    ...(['E', 'S', 'W', 'N', 'Z', 'F'] as const).map((honor) =>
      take({ kind: 'honor', honor, copy: 0 }),
    ),
  ];
  // Every seventh tile: hands too scattered to want the discard.
  const scattered = [0, 1, 2].map((n) => deck.filter((_, i) => i % 7 === n).slice(0, 13));
  const rest = deck.filter((t) => !scattered.some((hand) => hand.includes(t)));
  const state: GameState = {
    ...emptyState(soloRulesFrom()),
    seed: 1,
    phase: 'turn',
    turn: 3,
    hasDrawn: true,
    drewThisTurn: true,
    hands: { 0: own, 1: scattered[0]!, 2: scattered[1]!, 3: [...scattered[2]!, claimed] },
    deadWall: rest.slice(0, 14),
    wall: rest.slice(14),
  };
  return reduce(state, { t: 'discard', seat: 3, tile: claimed }).state;
}

const FULLEST = ['Peng', 'Chi 3·4·5', 'Chi 4·5·6', 'Chi 5·6·7', 'Gang', 'Pass'];

async function openFullestOffer(page: Page, width: number, height: number): Promise<void> {
  const state = fullestOffer();
  const lobby = { players: [], host: null, rules: state.rules };
  await page.addInitScript(
    (snapshot) => localStorage.setItem('mj.activeMatch.solo.v1', snapshot),
    JSON.stringify({ version: 1, state, lobby, you: 0 }),
  );
  await page.setViewportSize({ width, height });
  await page.goto('/match?solo=1');
  await expect(page.getByTestId('claim-bar')).toBeVisible({ timeout: 15_000 });
  const names = await page
    .getByTestId('claim-bar')
    .getByRole('button')
    .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  expect(names).toEqual(FULLEST);
  // The layout under test: the rail at the right of a phone held sideways.
  const bar = (await rectOf(page, '[data-testid="claim-bar"]'))!;
  expect(bar.width).toBeLessThanOrEqual(200);
  expect(bar.x).toBeGreaterThan(width / 2);
}

/** Put the open offer on a clock, as online. */
async function startCountdown(page: Page, windowMs: number): Promise<void> {
  await page.evaluate((windowMs) => {
    const { state, setState } = (
      globalThis as unknown as {
        __MAHJONG_TEST_GET_STATE__: () => { state: GameState; setState: (s: GameState) => void };
      }
    ).__MAHJONG_TEST_GET_STATE__();
    setState({
      ...state,
      rules: { ...state.rules, claimHardWindowMs: windowMs },
      pendingClaims: { ...state.pendingClaims!, hardDeadlineMs: Date.now() + windowMs },
    });
  }, windowMs);
  await expect(page.getByTestId('claim-countdown')).toBeVisible();
}

/**
 * The options a tap can't fully reach, with how much of each one it can. With
 * `mayScroll`, a real scroll area may be scrolled to one, but never for Pass.
 * Playwright's own click would also scroll a box that hides its overflow, which
 * no player can.
 */
function outOfReach(page: Page, mayScroll = false): Promise<string[]> {
  return page.evaluate((mayScroll) => {
    const bar = document.querySelector('[data-testid="claim-bar"]')!;
    const options = bar.querySelectorAll('button, [role="button"]');
    return Array.from(options).flatMap((el) => {
      const name = el.getAttribute('aria-label')!;
      let scroller = mayScroll && name !== 'Pass' ? el.parentElement : null;
      while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
        scroller = scroller.parentElement;
      }
      const before = scroller?.scrollTop ?? 0;
      if (scroller) {
        const [own, view] = [el.getBoundingClientRect(), scroller.getBoundingClientRect()];
        if (own.top < view.top) scroller.scrollTop -= view.top - own.top;
        else if (own.bottom > view.bottom) scroller.scrollTop += own.bottom - view.bottom;
      }
      const r = el.getBoundingClientRect();
      const takes = (x: number, y: number) => el.contains(document.elementFromPoint(x, y));
      const rows = Array.from({ length: Math.floor(r.height) }, (_, i) => r.top + i + 0.5);
      const tall = rows.filter((y) => takes(r.left + r.width / 2, y)).length;
      const corners = [r.left + 6, r.right - 6].every((x) =>
        [r.top + 6, r.bottom - 6].every((y) => takes(x, y)),
      );
      if (scroller) scroller.scrollTop = before;
      // A pixel at either edge may be rounding.
      return corners && tall >= rows.length - 2 ? [] : [`${name}: ${tall} of ${rows.length} px`];
    });
  }, mayScroll);
}

/** By position, so that nothing scrolls Pass into view first. */
async function tapPass(page: Page): Promise<void> {
  const pass = (await rectOf(page, '[data-testid="claim-bar"] [aria-label="Pass"]'))!;
  await page.mouse.click(pass.x + pass.width / 2, pass.y + pass.height / 2);
}

/** The offer is gone, the tile was left alone and the player is next to draw. */
async function expectPassed(page: Page): Promise<void> {
  await expect(page.getByTestId('claim-bar')).toBeHidden();
  const state = await page.evaluate(
    () =>
      (
        globalThis as unknown as { __MAHJONG_TEST_GET_STATE__: () => { state: GameState } }
      ).__MAHJONG_TEST_GET_STATE__().state,
  );
  expect(state).toMatchObject({ phase: 'turn', turn: 0, hasDrawn: false });
  expect(state.melds[0]).toEqual([]);
  expect(state.discards[3]).toHaveLength(1);
}

for (const [width, height] of [
  [568, 320],
  [667, 375],
  [915, 412],
] as const) {
  test(`mobile landscape: every option of the fullest offer takes a tap at ${width}x${height}`, async ({
    page,
  }) => {
    await openFullestOffer(page, width, height);
    await expect.poll(() => outOfReach(page)).toEqual([]);
    // Online a countdown takes a little of the card's height.
    await startCountdown(page, 600_000);
    await expect.poll(() => outOfReach(page)).toEqual([]);
    for (const [locale, terminology] of [
      ['zh-HK', 'cantonese'],
      ['zh-Hans', 'mandarin'],
      ['en', 'cantonese'],
      ['en', 'mandarin'],
    ]) {
      await page.evaluate(
        (patch) =>
          (
            globalThis as unknown as {
              __MAHJONG_TEST_GET_STATE__: () => { setSettings: (s: object) => void };
            }
          )
            .__MAHJONG_TEST_GET_STATE__()
            .setSettings(patch),
        { locale, terminology, terminologyOverridden: true },
      );
      await expect(page.locator('html')).toHaveAttribute('lang', locale!);
      await expect
        .poll(() => outOfReach(page), { message: `${locale}, ${terminology}` })
        .toEqual([]);
    }
    await tapPass(page);
    await expectPassed(page);
  });
}

test('the countdown bar shows the share of time that is left', async ({ page }) => {
  await page.clock.install();
  await openFullestOffer(page, 667, 375);
  const windowMs = 60_000;
  await startCountdown(page, windowMs);
  /** How far the bar is from the time left, both read in one go, as shares of the window. */
  const error = () =>
    page.evaluate((windowMs) => {
      const bar = document.querySelector('[data-testid="claim-countdown"]')!;
      const shown =
        bar.firstElementChild!.getBoundingClientRect().width / bar.getBoundingClientRect().width;
      const { state } = (
        globalThis as unknown as { __MAHJONG_TEST_GET_STATE__: () => { state: GameState } }
      ).__MAHJONG_TEST_GET_STATE__();
      const left = state.pendingClaims!.hardDeadlineMs! - Date.now();
      return Math.abs(shown - left / windowMs);
    }, windowMs);
  // An eased bar is right at the start, halfway and at the end, and 9 % off here.
  for (const [elapsed, jump] of [
    ['a quarter', windowMs / 4],
    ['three quarters', windowMs / 2],
  ] as const) {
    await page.clock.fastForward(jump);
    await expect
      .poll(error, { message: `${elapsed} of the time gone`, timeout: 4_000 })
      .toBeLessThan(0.03);
  }
});

test('mobile landscape: a very low window keeps Pass in view and scrolls to the rest', async ({
  page,
}) => {
  await openFullestOffer(page, 568, 240);
  await expect.poll(() => outOfReach(page, true)).toEqual([]);
  expect((await outOfReach(page)).join()).not.toContain('Pass');
  await tapPass(page);
  await expectPassed(page);
});

test('mobile landscape: the keyboard reaches Pass past three runs on a short phone', async ({
  page,
}) => {
  await openFullestOffer(page, 568, 320);
  // With several runs, C goes to the first instead of picking one.
  await page.keyboard.press('c');
  for (const name of FULLEST.slice(1)) {
    const option = page.getByTestId('claim-bar').getByRole('button', { name, exact: true });
    await expect(option).toBeFocused();
    await expect(option).toBeInViewport({ ratio: 0.9 });
    if (name !== 'Pass') await page.keyboard.press('Tab');
  }
  await page.keyboard.press('Enter');
  await expectPassed(page);
});
