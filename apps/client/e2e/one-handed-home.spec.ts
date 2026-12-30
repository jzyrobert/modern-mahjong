import type { Locator, Page, Route } from '@playwright/test';
import { expect, test } from './_helpers';
import { startTestServer, type TestServerHandle } from './test-server/server.js';

/**
 * One-handed play from the home screen to a waiting room, on the smallest phone
 * and a tall one. The page only talks to a test server on this machine.
 */

test.use({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });

type Side = 'left' | 'right';
type Box = { x: number; y: number; width: number; height: number };

const PHONES = [
  { width: 320, height: 568 },
  { width: 412, height: 915 },
] as const;
const CASES = PHONES.flatMap((phone) =>
  (['left', 'right'] as const).map((side) => ({ ...phone, side })),
);
/** How far a thumb gets from its lower corner, along each axis. */
const REACH = 230;
const FINGER = 44;

let server: TestServerHandle;
let home: string;

test.beforeAll(async () => {
  server = await startTestServer(0, { quickMatchCountdownMs: 5 * 60_000 });
  home = `/?serverUrl=${encodeURIComponent(`ws://127.0.0.1:${server.port}`)}`;
});

test.afterAll(async () => {
  await server.close();
});

const other = (side: Side): Side => (side === 'left' ? 'right' : 'left');
const dock = (page: Page) => page.getByTestId('one-handed-dock');
const option = (page: Page, value: Side | 'off') => page.getByTestId(`lobby-thumb-${value}`);
const play = (page: Page) => page.getByRole('button', { name: 'Play vs bots', exact: true });
const quickMatch = (page: Page) => page.getByTestId('quick-match-button');
const cancel = (page: Page) => page.getByTestId('join-cancel');
const settings = (page: Page) => page.getByTestId('lobby-settings-button');

/** Choose a side before the app starts. */
async function openHome(page: Page, side: Side): Promise<void> {
  await page.addInitScript((thumbSide) => {
    localStorage.setItem('mj.settings.v1', JSON.stringify({ locale: 'en', thumbSide }));
  }, side);
  await page.goto(home);
  await expect(dock(page)).toBeVisible({ timeout: 15_000 });
}

/**
 * A point where the thumb of `side` can press `target` with a whole fingertip on
 * it, and with nothing lying over it.
 */
async function thumbPoint(
  page: Page,
  target: Locator,
  side: Side,
): Promise<{ x: number; y: number }> {
  let point = { x: 0, y: 0 };
  await expect(async () => {
    const box = await target.boundingBox();
    const screen = page.viewportSize();
    if (!box || !screen) throw new Error('nothing to press');
    const left = Math.max(box.x, side === 'left' ? 0 : screen.width - REACH);
    const right = Math.min(box.x + box.width, side === 'left' ? REACH : screen.width);
    const top = Math.max(box.y, screen.height - REACH);
    const bottom = Math.min(box.y + box.height, screen.height);
    // Playwright can report a 44 px box as 43.99998.
    expect(right - left, 'width in reach').toBeGreaterThan(FINGER - 0.01);
    expect(bottom - top, 'height in reach').toBeGreaterThan(FINGER - 0.01);
    point = { x: (left + right) / 2, y: (top + bottom) / 2 };
    const onTop = await target.evaluate(
      (el, p) => el.contains(document.elementFromPoint(p.x, p.y)),
      point,
    );
    expect(onTop, 'uncovered').toBe(true);
  }).toPass({ timeout: 5_000 });
  return point;
}

async function thumbTap(page: Page, target: Locator, side: Side): Promise<void> {
  const { x, y } = await thumbPoint(page, target, side);
  await page.touchscreen.tap(x, y);
}

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(extra).toBeLessThanOrEqual(0);
}

for (const { width, height, side } of CASES) {
  test.describe(`${width}x${height}, ${side} thumb`, () => {
    test.use({ viewport: { width, height } });

    test('turns it on, keeps it after a reload, changes hands and turns it off', async ({
      page,
    }) => {
      await page.goto(home);
      const picker = page.getByTestId('thumb-side-picker');
      await expect(picker).toBeVisible({ timeout: 15_000 });
      await expect(dock(page)).toHaveCount(0);
      await expect(option(page, 'off')).toBeChecked();
      await expectNoSidewaysScroll(page);

      // The page scrolls the picker into reach.
      await picker.evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await thumbTap(page, option(page, side), side);
      await expect(dock(page)).toBeVisible();
      await expect(option(page, side)).toBeChecked();
      await expectNoSidewaysScroll(page);

      await page.reload();
      await expect(option(page, side)).toBeChecked({ timeout: 15_000 });
      // The buttons have moved: there is one of each, all in reach.
      for (const button of [play(page), quickMatch(page), settings(page), option(page, 'off')]) {
        await expect(button).toHaveCount(1);
        await thumbPoint(page, button, side);
      }
      // The page still scrolls to its end above them.
      const lastRow = page.getByTestId('mode-replays');
      await lastRow.scrollIntoViewIfNeeded();
      await lastRow.click({ trial: true });

      // The hand that takes over the phone makes the change.
      await thumbTap(page, option(page, other(side)), other(side));
      await expect(option(page, other(side))).toBeChecked();
      await thumbPoint(page, settings(page), other(side));
      await expectNoSidewaysScroll(page);

      await thumbTap(page, option(page, 'off'), other(side));
      await expect(dock(page)).toHaveCount(0);
      await expect(option(page, 'off')).toBeChecked();
      await expect(play(page)).toHaveCount(1);
      await expect(quickMatch(page)).toHaveCount(1);
      await expect(settings(page)).toHaveCount(1);
    });

    test('opens a table against bots, with Start nearest and Leave in reach', async ({ page }) => {
      await openHome(page, side);
      await thumbTap(page, play(page), side);

      const start = page.getByRole('button', { name: 'Start match', exact: true });
      const leave = page.getByRole('button', { name: 'Leave', exact: true });
      await expect(start).toBeEnabled({ timeout: 15_000 });
      const startAt = await thumbPoint(page, start, side);
      const leaveAt = await thumbPoint(page, leave, side);
      const fromEdge = (x: number) => (side === 'left' ? x : width - x);
      expect(fromEdge(startAt.x)).toBeLessThan(fromEdge(leaveAt.x));
      await expectNoSidewaysScroll(page);

      await page.touchscreen.tap(leaveAt.x, leaveAt.y);
      await expect(dock(page)).toBeVisible();
    });

    test('cancels a search, a full table and a Quick Match', async ({ page }) => {
      // The first search gets no answer, the next two get full tables, and the
      // server answers the last.
      const full = ['BUSY2', 'BUSY3'];
      const held: Route[] = [];
      await page.route('**/quick-match', async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        if (held.length === 0) {
          held.push(route);
          return;
        }
        const matchCode = full.shift();
        if (!matchCode) return route.fallback();
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: JSON.stringify({ matchCode, created: false }),
        });
      });
      await page.routeWebSocket(/\/parties\//, (ws) => {
        const code = new URL(ws.url()).pathname.split('/').pop() ?? '';
        if (!code.startsWith('BUSY')) {
          ws.connectToServer();
          return;
        }
        ws.onMessage(() => {
          ws.send(JSON.stringify({ t: 'error', code: 'ROOM_FULL', message: 'room is full' }));
        });
      });
      await openHome(page, side);

      await thumbTap(page, quickMatch(page), side);
      await expect(cancel(page)).toBeFocused();
      await expect(quickMatch(page)).toHaveCount(0);
      await expect.poll(() => held.length).toBe(1);
      await expectNoSidewaysScroll(page);
      await thumbTap(page, cancel(page), side);
      await expect(cancel(page)).toHaveCount(0);
      await expect(quickMatch(page)).toBeEnabled();
      await expect(quickMatch(page)).toBeFocused();

      // A message appears above the main buttons, which stay where they were.
      const before = await play(page).boundingBox();
      await thumbTap(page, quickMatch(page), side);
      const refused = dock(page).getByTestId('join-refused');
      await expect(refused).toContainText('This room is full.', { timeout: 10_000 });
      expect((await play(page).boundingBox())?.y).toBeCloseTo(before?.y ?? Number.NaN, 0);
      await expectNoSidewaysScroll(page);
      await thumbTap(page, refused.getByRole('button', { name: 'Try again' }), side);

      await expect(page.getByTestId('quick-match-countdown')).toBeVisible({ timeout: 15_000 });
      await expectNoSidewaysScroll(page);
      await thumbTap(page, page.getByTestId('quick-match-cancel'), side);
      await expect(quickMatch(page)).toBeEnabled();
    });
  });
}

test('arrow keys change the side, and focus follows the picker', async ({ page }) => {
  await page.goto(home);
  await option(page, 'off').focus();
  for (const [key, value] of [
    ['ArrowLeft', 'left'],
    ['ArrowRight', 'off'],
    ['ArrowRight', 'right'],
    ['ArrowLeft', 'off'],
    ['Home', 'left'],
    ['End', 'right'],
  ] as const) {
    await page.keyboard.press(key);
    await expect(option(page, value)).toBeChecked();
    await expect(option(page, value)).toBeFocused();
    await expect(dock(page)).toHaveCount(value === 'off' ? 0 : 1);
  }
});

test('a search cancelled from the keyboard gives focus back to Quick Match', async ({ page }) => {
  await page.route('**/quick-match', async (route) => {
    // The search never gets an answer.
    if (route.request().method() !== 'POST') await route.fallback();
  });
  await openHome(page, 'right');
  await quickMatch(page).focus();
  await page.keyboard.press('Enter');
  await expect(cancel(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(cancel(page)).toHaveCount(0);
  await expect(quickMatch(page)).toBeFocused();
});

test('a phone turned sideways has the usual layout until it is turned back', async ({ page }) => {
  await openHome(page, 'left');
  await page.setViewportSize({ width: 915, height: 412 });
  await expect(dock(page)).toHaveCount(0);
  await expect(page.getByTestId('thumb-side-picker')).toHaveCount(0);
  for (const button of [play(page), quickMatch(page), settings(page)]) {
    await expect(button).toHaveCount(1);
    await button.click({ trial: true });
  }
  await expectNoSidewaysScroll(page);

  await page.setViewportSize({ width: 412, height: 915 });
  await expect(option(page, 'left')).toBeChecked();
  await thumbPoint(page, play(page), 'left');
});

/** How far a section reaches past the part of the page between the app bar and
 *  the scroller's lower edge. One too tall to fit only has to show its top. */
async function hiddenPart(section: Locator): Promise<{ above: number; below: number }> {
  return section.evaluate((el) => {
    let scroller = el.parentElement;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement;
    }
    const bar = document.querySelector('[data-testid="lobby-app-bar"]');
    if (!scroller || !bar) throw new Error('missing scroller or app bar');
    const port = scroller.getBoundingClientRect();
    const top = Math.max(bar.getBoundingClientRect().bottom, port.top);
    const bottom = port.bottom;
    const box = el.getBoundingClientRect();
    const fits = box.height <= bottom - top;
    return {
      above: Math.max(0, top - box.top),
      below: Math.max(0, (fits ? box.bottom : box.top + 44) - bottom),
    };
  });
}

for (const { locale, width, height, thumbSide } of [
  { locale: 'en', width: 320, height: 568, thumbSide: 'left' },
  { locale: 'en', width: 320, height: 568 },
  { locale: 'zh-HK', width: 320, height: 568 },
  { locale: 'zh-Hans', width: 320, height: 568 },
  { locale: 'en', width: 412, height: 700 },
  { locale: 'zh-HK', width: 412, height: 700 },
]) {
  test(`${width}x${height}, ${locale}${thumbSide ? `, ${thumbSide} thumb` : ''}: the last three choices share a line and open below it`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const settingsBefore = { locale, thumbSide };
    await page.addInitScript((saved) => {
      localStorage.setItem('mj.settings.v1', JSON.stringify(saved));
      // Twelve wins in a row make the longest subtitle.
      const headers = Array.from({ length: 12 }, (_, i) => ({
        id: `saved-${i}`,
        localSeat: 0,
        finalScoreboard: { 0: 24, 1: -8, 2: -8, 3: -8 },
      }));
      localStorage.setItem('mj.replay.v1.index', JSON.stringify({ version: 1, headers }));
    }, settingsBefore);
    await page.goto(home);
    await expect(dock(page)).toHaveCount(thumbSide ? 1 : 0, { timeout: 15_000 });

    const tutorial = page.getByTestId('mode-tutorial');
    const lan = page.getByTestId('mode-lan');
    const replays = page.getByTestId('mode-replays');
    const cells = [tutorial, lan, replays];
    await expect(replays).toContainText(/12.*12.*12/, { timeout: 15_000 });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });

    /** The cells in line, with nothing cut off and nothing reaching outside. */
    const expectOneLine = async () => {
      // A cell under the pointer lifts by 2 px.
      await page.mouse.move(0, 0);
      await expect(async () => {
        const boxes = [];
        for (const cell of cells) {
          const box = await cell.boundingBox();
          if (!box) throw new Error('missing cell');
          boxes.push(box);
          const cut = await cell.evaluate((el) => {
            const outer = el.getBoundingClientRect();
            return Array.from(el.querySelectorAll('*'))
              .filter((node) => {
                const r = node.getBoundingClientRect();
                return (
                  r.left < outer.left - 1 ||
                  r.right > outer.right + 1 ||
                  r.top < outer.top - 1 ||
                  r.bottom > outer.bottom + 1 ||
                  (node instanceof HTMLElement &&
                    node.textContent !== '' &&
                    (node.scrollWidth > node.clientWidth + 1 ||
                      node.scrollHeight > node.clientHeight + 1))
                );
              })
              .map((node) => node.textContent);
          });
          expect(cut).toEqual([]);
        }
        const [first, second, third] = boxes as [Box, Box, Box];
        for (const box of [second, third]) {
          expect(Math.abs(box.y - first.y)).toBeLessThanOrEqual(1);
          expect(Math.abs(box.height - first.height)).toBeLessThanOrEqual(1);
          expect(Math.abs(box.width - first.width)).toBeLessThanOrEqual(1);
        }
        expect(second.x).toBeGreaterThanOrEqual(first.x + first.width);
        expect(third.x).toBeGreaterThanOrEqual(second.x + second.width);
      }).toPass({ timeout: 5_000 });
      await expectNoSidewaysScroll(page);
    };
    await expectOneLine();

    for (const [button, id] of [
      [tutorial, 'mode-tutorial'],
      [lan, 'mode-lan'],
    ] as const) {
      const section = page.getByTestId(`${id}-section`);
      await button.click();
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByTestId(/^mode-(tutorial|lan)-section$/)).toHaveCount(1);
      await expect(section).toBeVisible();
      await expect(button).toBeFocused();
      await expect.poll(() => hiddenPart(section)).toEqual({ above: 0, below: 0 });
      if (id === 'mode-tutorial') {
        expect(await hiddenPart(page.getByTestId('lesson-rail'))).toEqual({ above: 0, below: 0 });
      }
      await expectOneLine();
      const above = await replays.boundingBox();
      const open = await section.boundingBox();
      if (!above || !open) throw new Error('missing section');
      expect(open.y).toBeGreaterThanOrEqual(above.y + above.height);
      expect(open.width).toBeGreaterThanOrEqual(width - 25);

      // Tab goes from the button straight into its own section.
      await button.focus();
      await page.keyboard.press('Tab');
      expect(await section.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    await lan.click();
    await expect(page.getByTestId('mode-lan-section')).toHaveCount(0);
    await expectOneLine();

    // A section taller than the page opens at its top: clear of the app bar, with
    // its first button in full view. A card under the pointer lifts by 2 px.
    await page.addStyleTag({ content: '[data-testid="mode-lan-section"] { min-height: 900px; }' });
    await lan.click();
    const tallSection = page.getByTestId('mode-lan-section');
    await expect(async () => {
      const bar = await page.getByTestId('lobby-app-bar').boundingBox();
      const tall = await tallSection.boundingBox();
      if (!bar || !tall) throw new Error('missing app bar or section');
      expect(bar.y).toBe(0);
      expect(Math.round(tall.height * 1000) / 1000).toBeGreaterThanOrEqual(900);
      const gap = tall.y - (bar.y + bar.height);
      expect(gap).toBeGreaterThanOrEqual(4);
      expect(gap).toBeLessThanOrEqual(12);
      const firstButton = tallSection.getByRole('button').first();
      expect(await hiddenPart(firstButton)).toEqual({ above: 0, below: 0 });
    }).toPass({ timeout: 5_000 });
  });
}
