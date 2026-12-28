import { expect, test } from './_helpers';

/**
 * End-to-end coverage for Wave 17 user-facing features (PR #519):
 *   1. Interactive HK Mahjong Hand Calculator (`/calculator`):
 *      navigates from the Lobby via `hand-calculator-button`, taps example
 *      presets (`小三元`, `大三元`), verifies winning faan & yaku breakdown
 *      render cleanly, clears & enters a 13-tile tenpai hand in compact
 *      notation (`123m456p789s234p E`), verifies shanten/wait-shape/faan
 *      waits render, and toggles `Extended HK patterns` & `Self-draw` / `Ron`
 *      with zero console or page errors.
 *   2. Community Replay Mode & Min-Faan Filters (`/replays`):
 *      switches to the `Community` tab, verifies Mode (`Online`/`Solo`/`LAN`)
 *      & Min-Faan (`3+ faan`/`6+ faan`) radio chips render, toggle `aria-checked`,
 *      and dispatch the expected `?mode=` / `?minFaan=` query parameters.
 */

test.describe('Wave 17 features: /calculator & Community Replay filters', () => {
  test('interactive hand calculator (/calculator): presets, tenpai notation & rule toggles', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    // Stub Lobby live-activity summary so offline E2E produces zero network console errors.
    await page.route('**/lobbies/summary', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          openLobbies: 0,
          activeMatches: 0,
          totalPlayers: 0,
          totalViewers: 0,
        }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Navigate from Lobby Practice card into `/calculator`.
    await page.getByTestId('hand-calculator-button').click();
    await expect(page).toHaveURL(/\/calculator/);
    await expect(page.getByTestId('calculator-notation-input')).toBeVisible({ timeout: 15_000 });

    // Tap Small Three Dragons (小三元) preset and verify winning faan & breakdown render.
    await page.getByTestId('calculator-preset-small-three-dragons').click();
    const winResult = page.getByTestId('calculator-mode-win');
    await expect(winResult).toBeVisible();
    await expect(winResult.getByText('Winning hand', { exact: true })).toBeVisible();
    await expect(winResult.getByText(/^\d+ faan$/).first()).toBeVisible();
    await expect(winResult.getByText(/小三元/).first()).toBeVisible();

    // Tap Big Three Dragons (大三元) preset and verify breakdown updates.
    await page.getByTestId('calculator-preset-big-three-dragons').click();
    await expect(winResult.getByText(/大三元/).first()).toBeVisible();

    // Clear and enter a 13-tile tenpai hand in compact notation (single wait on East).
    await page.getByTestId('calculator-clear').click();
    const notationInput = page.getByTestId('calculator-notation-input');
    await expect(notationInput).toHaveValue('');
    await expect(winResult).not.toBeVisible();

    await notationInput.fill('123m456p789s234p E');
    const waitingResult = page.getByTestId('calculator-mode-waiting');
    await expect(waitingResult).toBeVisible();
    await expect(waitingResult.getByText('Tenpai (0 shanten)', { exact: true })).toBeVisible();
    await expect(waitingResult.getByText('單釣 Single', { exact: true })).toBeVisible();
    await expect(waitingResult.getByText('Winning waits', { exact: true })).toBeVisible();
    await expect(waitingResult.getByText(/Discard win \d+ · Self-draw \d+/).first()).toBeVisible();

    // Toggle Extended HK patterns & Self-draw / Ron switches cleanly.
    const extendedToggle = page.getByTestId('calculator-toggle-extended');
    await expect(extendedToggle).toHaveAttribute('aria-checked', 'false');
    await extendedToggle.click();
    await expect(extendedToggle).toHaveAttribute('aria-checked', 'true');

    const selfDrawRadio = page.getByTestId('calculator-win-selfdraw');
    const ronRadio = page.getByTestId('calculator-win-ron');
    await expect(selfDrawRadio).toHaveAttribute('aria-checked', 'true');
    await expect(ronRadio).toHaveAttribute('aria-checked', 'false');

    await ronRadio.click();
    await expect(ronRadio).toHaveAttribute('aria-checked', 'true');
    await expect(selfDrawRadio).toHaveAttribute('aria-checked', 'false');

    await selfDrawRadio.click();
    await expect(selfDrawRadio).toHaveAttribute('aria-checked', 'true');
    await expect(ronRadio).toHaveAttribute('aria-checked', 'false');

    expect(errors).toEqual([]);
  });

  test('hand calculator (/calculator) refuses a 15-tile hand until a tile is tapped away', async ({
    page,
  }) => {
    await page.goto('/calculator?h=123456789m22233m%2B9p');
    const win = page.getByTestId('calculator-mode-win');
    await expect(page.getByTestId('calculator-error')).toContainText('at most 14 tiles');
    await expect(win).toHaveCount(0);

    await page.getByTestId('calculator-winning-tile').click();
    await expect(win.getByText(/清一色/).first()).toBeVisible();
    await expect(page.getByTestId('calculator-error')).toHaveCount(0);
  });

  test('community replays (/replays): Mode & Min-Faan radio chips toggle cleanly', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    const requestedUrls: string[] = [];
    await page.route('**/replays*', async (route) => {
      if (route.request().resourceType() !== 'fetch') {
        await route.continue();
        return;
      }
      requestedUrls.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ replays: [] }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/replays');
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });

    await page.getByRole('tab', { name: 'Community' }).click();
    const controls = page.getByTestId('community-replay-controls');
    await expect(controls).toBeVisible();
    await expect(page.getByText('No replays saved yet.')).toHaveCount(0);
    await expect(page.getByText('Shared matches from the community')).toBeVisible();
    await expect(controls.getByText('Mode', { exact: true })).toBeVisible();
    await expect(controls.getByText('Min faan', { exact: true })).toBeVisible();

    const modeAll = page.getByTestId('community-mode-all');
    const modeOnline = page.getByTestId('community-mode-online');
    const modeSolo = page.getByTestId('community-mode-solo');
    const modeLan = page.getByTestId('community-mode-lan');

    const faanAny = page.getByTestId('community-minfaan-0');
    const faan3 = page.getByTestId('community-minfaan-3');
    const faan6 = page.getByTestId('community-minfaan-6');

    for (const chip of [modeAll, modeOnline, modeSolo, modeLan, faanAny, faan3, faan6]) {
      const box = await chip.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(40);
    }

    await expect(modeAll).toHaveAttribute('aria-checked', 'true');
    await expect(modeOnline).toHaveAttribute('aria-checked', 'false');
    await expect(modeSolo).toHaveAttribute('aria-checked', 'false');
    await expect(modeLan).toHaveAttribute('aria-checked', 'false');
    await expect(faanAny).toHaveAttribute('aria-checked', 'true');
    await expect(faan3).toHaveAttribute('aria-checked', 'false');
    await expect(faan6).toHaveAttribute('aria-checked', 'false');

    // Toggle Online -> Solo -> LAN mode filters.
    await modeOnline.click();
    await expect(modeOnline).toHaveAttribute('aria-checked', 'true');
    await expect(modeAll).toHaveAttribute('aria-checked', 'false');
    await expect
      .poll(() => requestedUrls.some((u) => new URL(u).searchParams.get('mode') === 'online'))
      .toBe(true);

    await modeSolo.click();
    await expect(modeSolo).toHaveAttribute('aria-checked', 'true');
    await expect(modeOnline).toHaveAttribute('aria-checked', 'false');
    await expect
      .poll(() => requestedUrls.some((u) => new URL(u).searchParams.get('mode') === 'solo'))
      .toBe(true);

    await modeLan.click();
    await expect(modeLan).toHaveAttribute('aria-checked', 'true');
    await expect(modeSolo).toHaveAttribute('aria-checked', 'false');
    await expect
      .poll(() => requestedUrls.some((u) => new URL(u).searchParams.get('mode') === 'lan'))
      .toBe(true);

    // Toggle 3+ faan -> 6+ faan min-faan filters while LAN mode stays active.
    await faan3.click();
    await expect(faan3).toHaveAttribute('aria-checked', 'true');
    await expect(faanAny).toHaveAttribute('aria-checked', 'false');
    await expect
      .poll(() =>
        requestedUrls.some((u) => {
          const params = new URL(u).searchParams;
          return params.get('mode') === 'lan' && params.get('minFaan') === '3';
        }),
      )
      .toBe(true);

    await faan6.click();
    await expect(faan6).toHaveAttribute('aria-checked', 'true');
    await expect(faan3).toHaveAttribute('aria-checked', 'false');
    await expect
      .poll(() =>
        requestedUrls.some((u) => {
          const params = new URL(u).searchParams;
          return params.get('mode') === 'lan' && params.get('minFaan') === '6';
        }),
      )
      .toBe(true);

    await expect(page.getByText('No matching replays', { exact: true })).toBeVisible();
    await page.getByTestId('community-clear-filters').click();
    await expect(modeAll).toHaveAttribute('aria-checked', 'true');
    await expect(faanAny).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('community-clear-filters')).toHaveCount(0);

    // Every sort/mode/faan control and label stays inside the search gutters at 320px.
    await page.setViewportSize({ width: 320, height: 568 });
    await expect(controls).toBeVisible();
    await expect(page.getByTestId('tile-back')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    const searchBox = (await page.getByTestId('community-search-input').boundingBox())!;
    expect(searchBox.x).toBeGreaterThanOrEqual(0);
    expect(searchBox.x + searchBox.width).toBeLessThanOrEqual(320);

    for (const control of [
      page.getByTestId('community-sort-recent'),
      page.getByTestId('community-sort-views'),
      page.getByTestId('community-sort-faan'),
      modeAll,
      modeOnline,
      modeSolo,
      modeLan,
      faanAny,
      faan3,
      faan6,
    ]) {
      const box = (await control.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(40);
      expect(box.x).toBeGreaterThanOrEqual(searchBox.x - 1);
      expect(box.x + box.width).toBeLessThanOrEqual(searchBox.x + searchBox.width + 1);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
    }
    for (const label of [
      controls.getByText('Mode', { exact: true }),
      controls.getByText('Min faan', { exact: true }),
    ]) {
      const box = (await label.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(searchBox.x - 1);
      expect(box.x + box.width).toBeLessThanOrEqual(searchBox.x + searchBox.width + 1);
    }
    expect(errors).toEqual([]);
  });
});
