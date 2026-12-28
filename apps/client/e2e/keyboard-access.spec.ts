import type { Page } from '@playwright/test';
import { expect, test } from './_helpers';
import { endHandInDraw, focusRingShown, readTable, scriptPengOffer } from './_helpers-focus';
import { buildSampleReplayAndOpenPlayer, setupReplayPage } from './_helpers-replay';

/**
 * Keyboard and screen-reader behaviour React Native Web leaves out: Space on
 * switches, radios and tabs, control state that only `aria-*` props carry, and
 * where focus goes when a dialog, a claim or a result covers the table.
 */

test('portrait disclosures keep focus and lead directly to the first action', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  for (const [row, first] of [
    ['mode-tutorial', page.getByTestId('lesson-basics')],
    ['mode-lan', page.getByRole('button', { name: 'Join LAN match' })],
  ] as const) {
    const button = page.getByTestId(row);
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Tab');
    await expect(first).toBeFocused();
    await expect(first).toBeInViewport();
    await page.keyboard.press('Shift+Tab');
    await expect(button).toBeFocused();
    await page.keyboard.press('Space');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button).toBeFocused();
  }
});

async function pressSpaceOn(page: Page, testId: string): Promise<void> {
  await page.getByTestId(testId).focus();
  await page.keyboard.press('Space');
}

async function startSolo(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.getByLabel('Open menu')).toBeVisible();
}

test('Space presses switches, radios and tabs, and their state reaches the page', async ({
  page,
}) => {
  await page.goto('/calculator');
  const extended = page.getByTestId('calculator-toggle-extended');
  await expect(extended).toHaveAttribute('aria-checked', 'false');
  await pressSpaceOn(page, 'calculator-toggle-extended');
  await expect(extended).toHaveAttribute('aria-checked', 'true');
  await pressSpaceOn(page, 'calculator-toggle-extended');
  await expect(extended).toHaveAttribute('aria-checked', 'false');

  const ron = page.getByTestId('calculator-win-ron');
  await expect(ron).toHaveAttribute('aria-checked', 'false');
  await pressSpaceOn(page, 'calculator-win-ron');
  await expect(ron).toHaveAttribute('aria-checked', 'true');

  await page.goto('/replays');
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Local');
  await pressSpaceOn(page, 'replays-tab-community');
  const community = page.getByTestId('replays-tab-community');
  await expect(community).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  const local = page.getByRole('tab', { name: 'Local' });
  await expect(local).toBeFocused();
  await expect(local).toHaveAttribute('aria-selected', 'true');
  await expect(community).toHaveAttribute('tabindex', '-1');
  await page.keyboard.press('ArrowLeft');
  await expect(community).toBeFocused();
  await expect(community).toHaveAttribute('aria-selected', 'true');
});

for (const [shell, viewport] of [
  ['desktop', { width: 1280, height: 800 }],
  ['phone', { width: 412, height: 906 }],
] as const) {
  test(`${shell}: the menu and the dialogs opened from it hold focus and hand it back`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await startSolo(page);
    const openMenu = page.getByLabel('Open menu');
    const menu = page.getByRole('dialog', { name: 'Menu' });
    const settings = page.getByRole('dialog', { name: 'Settings' });
    const focusIn = (dialog: typeof menu) => dialog.locator(':focus');

    await openMenu.focus();
    await page.keyboard.press('Space');
    await expect(menu.getByRole('button', { name: /^Close/ })).toBeFocused();
    await expect(page.locator('#root')).toHaveJSProperty('inert', true);
    // Once round in both directions without leaving the dialog.
    await page.keyboard.press('Shift+Tab');
    await expect(menu.getByRole('button', { name: 'Leave match' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(menu.getByRole('button', { name: /^Close/ })).toBeFocused();

    // Tab, then Enter, on the first row: Settings.
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(settings.getByRole('button', { name: 'Close' })).toBeFocused();
    await expect(menu).toBeHidden();
    await expect(page.locator('#root')).toHaveJSProperty('inert', true);
    await expect(settings.getByRole('button', { name: 'Close' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(focusIn(settings)).toHaveCount(1);

    await page.keyboard.press('Escape');
    // Settings mounts SettingsPreview3D (WebGL2); on software-rendered CI
    // runners a SwiftShader ReadPixels stall can delay the 180 ms leave tween
    // past Playwright's default 5 s assertion timeout.
    await expect(settings).toBeHidden({ timeout: 15_000 });
    await expect(openMenu).toBeFocused();
    await expect(page.locator('#root')).toHaveJSProperty('inert', false);
    expect(await focusRingShown(page)).toBe(true);
  });
}

test('opening the menu by mouse or touch draws no focus ring', async ({ browser }) => {
  for (const hasTouch of [false, true]) {
    const context = await browser.newContext({
      hasTouch,
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    await startSolo(page);
    const openMenu = page.getByLabel('Open menu');
    await (hasTouch ? openMenu.tap() : openMenu.click());
    await expect(page.getByRole('button', { name: 'Close menu' })).toBeFocused();
    expect(await focusRingShown(page)).toBe(false);
    await context.close();
  }
});

test('a lobby sheet has a name and opens on its Close button', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/');
  await pressSpaceOn(page, 'mode-lan');
  const sheet = page.getByRole('dialog', { name: 'LAN / Offline' });
  await expect(sheet.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('mode-lan')).toBeFocused();

  // The backdrop still closes the sheet; a tap on the sheet itself does not.
  await page.getByTestId('mode-lan').click();
  await sheet.getByText('Works offline. No accounts.').click();
  await expect(sheet).toBeVisible();
  await page.mouse.click(10, 10);
  await expect(sheet).toBeHidden();
});

/** Show the bot's 7 sou as the left player's, to a hand holding 5, 6, 8 and 9 sou. */
async function offerThreeRuns(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = globalThis as {
      __MAHJONG_TEST_GET_STATE__?: () => {
        state: { hands: Record<number, object[]>; lastDiscard: object };
        you: number;
        setState: (s: object) => void;
      };
      realState?: object;
    };
    const { state, you, setState } = g.__MAHJONG_TEST_GET_STATE__!();
    g.realState = state;
    const run = [5, 6, 8, 9].map((rank) => ({ kind: 'suit', suit: 'sou', rank, copy: 3 }));
    setState({
      ...state,
      hands: { ...state.hands, [you]: [...run, ...state.hands[you]!.slice(4)] },
      lastDiscard: { ...state.lastDiscard, from: (you + 3) % 4 },
    });
  });
}

/** Put back the state `offerThreeRuns` replaced. */
async function endOffer(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = globalThis as {
      __MAHJONG_TEST_GET_STATE__?: () => { setState: (s: object) => void };
      realState?: object;
    };
    g.__MAHJONG_TEST_GET_STATE__!().setState(g.realState!);
  });
}

for (const key of ['Enter', 'Space']) {
  test(`holding ${key} selects one tile and a separate press confirms the discard`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('mj.settings.v1', JSON.stringify({ confirmDiscard: true }));
    });
    await scriptPengOffer(page);
    await startSolo(page);
    const tiles = page.getByTestId('own-hand-tile');
    const first = tiles.first();
    await expect(tiles).toHaveCount(14);
    await first.focus();
    await page.keyboard.down(key);
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    // Playwright sends repeat keydown events until the key is released.
    await page.keyboard.down(key);
    await page.keyboard.up(key);
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await expect(tiles).toHaveCount(14);
    await page.keyboard.press(key);
    await expect(page.getByTestId('claim-bar')).toBeVisible();
  });
}

test('claims have keys, and focus moves to the result when the hand ends', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await scriptPengOffer(page);
  await startSolo(page);
  await page.getByTestId('own-hand-tile').first().click();
  const claimBar = page.getByTestId('claim-bar');
  await expect(claimBar.getByRole('button', { name: 'Peng' })).toBeVisible();
  // Nothing to chi with, and a held modifier belongs to the browser.
  await page.keyboard.press('c');
  await page.keyboard.press('Control+p');
  await expect(claimBar).toBeVisible();

  // With three runs on offer, C goes to the first of them instead of picking.
  await offerThreeRuns(page);
  await page.keyboard.press('c');
  await expect(page.getByTestId('chi-option')).toHaveCount(3);
  await expect(page.getByTestId('chi-option').first()).toBeFocused();
  expect(await focusRingShown(page)).toBe(true);
  await endOffer(page);

  await page.keyboard.press('p');
  await expect(claimBar).toBeHidden();
  expect((await readTable(page)).called).toBe(1);

  await endHandInDraw(page);
  await expect(page.getByRole('region', { name: /^Drawn game/ })).toBeFocused();
  expect(await focusRingShown(page)).toBe(false);
});

test('bot skills have one Tab stop per seat and arrow keys change the choice', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  const skills = page.getByRole('radiogroup', { name: 'Seat 2 bot skill' });
  const easy = skills.getByRole('radio', { name: 'Set seat 2 to Easy' });
  await expect(skills.getByRole('radio', { checked: true })).toHaveCount(1);
  await expect(easy).not.toBeChecked();
  await easy.focus();
  await page.keyboard.press('Space');
  await expect(easy).toBeChecked();
  await page.keyboard.press('ArrowRight');
  const next = skills.getByRole('radio', { name: 'Set seat 2 to Standard' });
  await expect(next).toBeChecked();
  await expect(next).toBeFocused();
  await expect(skills.getByRole('radio', { checked: true })).toHaveCount(1);
  await page.keyboard.press('Tab');
  const third = page.getByRole('radiogroup', { name: 'Seat 3 bot skill' });
  await expect(third.getByRole('radio', { checked: true })).toBeFocused();
});

test('the classic replay player answers the keys the shortcuts dialog lists', async ({ page }) => {
  await setupReplayPage(page);
  await buildSampleReplayAndOpenPlayer(page);
  const frame = page.getByTestId('replay-status-pill').getByText(/^\d+\s*\/\s*\d+$/);
  await expect(frame).toHaveText(/^1\s*\//);
  const timeline = page.getByRole('slider', { name: 'Replay timeline' });
  await timeline.focus();
  await page.keyboard.press('End');
  await expect(timeline).toHaveAttribute(
    'aria-valuenow',
    (await timeline.getAttribute('aria-valuemax'))!,
  );
  await page.keyboard.press('Home');
  await expect(frame).toHaveText(/^1\s*\//);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(frame).toHaveText(/^3\s*\//);
  await page.keyboard.press('ArrowLeft');
  await expect(frame).toHaveText(/^2\s*\//);

  const play = page.getByRole('button', { name: 'Play', exact: true });
  const pause = page.getByRole('button', { name: 'Pause', exact: true });
  await page.keyboard.press('Space');
  await expect(pause).toBeVisible();
  await page.keyboard.press('Space');
  await expect(play).toBeVisible();
  // On the button itself, one press is still one toggle.
  await play.focus();
  await page.keyboard.press('Space');
  await expect(pause).toBeVisible();
  await page.keyboard.press('Space');
  await expect(play).toBeVisible();

  const speeds = page.getByRole('radiogroup', { name: 'Playback speed' });
  await expect(speeds.getByRole('radio', { checked: true })).toHaveAccessibleName('Speed 1x');
  await speeds.getByRole('radio', { name: 'Speed 2x' }).focus();
  await page.keyboard.press('Space');
  await expect(speeds.getByRole('radio', { checked: true })).toHaveAccessibleName('Speed 2x');
  await expect(play).toBeVisible();
  const position = await timeline.getAttribute('aria-valuenow');
  await expect(speeds.locator('[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  const normal = speeds.getByRole('radio', { name: 'Speed 1x' });
  await expect(normal).toBeFocused();
  await expect(normal).toBeChecked();
  await expect(timeline).toHaveAttribute('aria-valuenow', position!);
  const views = page.getByRole('radiogroup', { name: 'Point of view' });
  const all = views.getByRole('radio', { name: 'POV All' });
  await all.focus();
  await page.keyboard.press('End');
  await expect(views.getByRole('radio').last()).toBeChecked();
  await expect(timeline).toHaveAttribute('aria-valuenow', position!);
  await page.keyboard.press('Home');
  await expect(all).toBeFocused();
  await expect(all).toBeChecked();
  await expect(timeline).toHaveAttribute('aria-valuenow', position!);
});
