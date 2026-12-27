import { expect, test } from './_helpers';

/**
 * End-to-end coverage for Wave 4–5 user-facing features:
 *   1. Lobby Settings sheet — live i18n toggle (`zh-HK` ↔ `en`),
 *      Cantonese claim terminology toggle, Tile Assist switch, and
 *      persistence across a full page reload.
 *   2. Personal Stats modal — KPI tiles, yaku collection checklist,
 *      and clean Escape dismissal.
 *   3. `/replays` library search input + filter chips (`All` / `Wins`
 *      / `Draws` / `Saved`) over seeded replay headers.
 */

test.describe('Wave 4–5 lobby settings, stats & replay filters', () => {
  test('lobby settings: i18n toggle, Cantonese terminology & tile assist persist across reload', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    await page.getByTestId('lobby-settings-button').click();
    const panel = page.getByTestId('settings-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByText('Language', { exact: true })).toBeVisible();

    // Switch locale to Traditional Chinese (zh-HK) and verify live re-render.
    await page.getByTestId('locale-zh-HK').click();
    await expect(page.getByTestId('locale-zh-HK')).toHaveAttribute('aria-checked', 'true');
    await expect(panel.getByText('語言與術語', { exact: true })).toBeVisible();

    // Switch back to English and verify copy restores cleanly.
    await page.getByTestId('locale-en').click();
    await expect(page.getByTestId('locale-en')).toHaveAttribute('aria-checked', 'true');
    await expect(panel.getByText('Language', { exact: true })).toBeVisible();

    // Toggle Cantonese claim terminology and Tile Assist.
    await page.getByTestId('terminology-cantonese').click();
    await expect(page.getByTestId('terminology-cantonese')).toHaveAttribute('aria-checked', 'true');

    const tileAssistCheckbox = page
      .getByTestId('toggle-tile-assist')
      .locator('input[type="checkbox"]');
    await expect(tileAssistCheckbox).not.toBeChecked();
    await tileAssistCheckbox.click();
    await expect(tileAssistCheckbox).toBeChecked();

    // Close via Escape, reload the page, reopen Settings, and verify persistence.
    await page.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();

    await page.reload();
    await page.getByTestId('lobby-settings-button').click();
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('terminology-cantonese')).toHaveAttribute('aria-checked', 'true');
    await expect(
      page.getByTestId('toggle-tile-assist').locator('input[type="checkbox"]'),
    ).toBeChecked();
  });

  test('personal stats modal: opens from lobby with KPIs & yaku checklist and closes on Escape', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    await page.getByTestId('lobby-stats-button').click();
    const modal = page.getByTestId('personal-stats-modal');
    await expect(modal).toBeVisible();

    // Core KPI tiles
    for (const label of ['Hands', 'Win rate', 'Wins', 'Draws', 'Streak', 'Highest faan']) {
      await expect(modal.getByText(label, { exact: true })).toBeVisible();
    }

    // Pattern collection checklist
    await expect(modal.getByText('Pattern collection', { exact: true })).toBeVisible();
    await expect(modal.getByText('自摸', { exact: true })).toBeVisible();
    await expect(modal.getByText('門前清', { exact: true })).toBeVisible();

    // Cleanly closes via Escape
    await page.keyboard.press('Escape');
    await expect(modal).not.toBeVisible();
  });

  test('/replays library: filter chips & search input filter seeded matches', async ({ page }) => {
    const now = Date.now();
    const seededIndex = {
      version: 1,
      headers: [
        {
          id: 'seed-win-1',
          matchCode: 'WIN01',
          joinKind: 'solo',
          startedAt: now - 120_000,
          endedAt: now - 60_000,
          durationMs: 60_000,
          localPlayerId: 'local-1',
          localSeat: 0,
          localDisplayName: 'Alice',
          players: {
            0: { playerId: 'local-1', displayName: 'Alice', isBot: false },
            1: { playerId: 'bot-1', displayName: 'Bot Mei', isBot: true },
            2: { playerId: 'bot-2', displayName: 'Bot Jun', isBot: true },
            3: { playerId: 'bot-3', displayName: 'Bot Kai', isBot: true },
          },
          finalScoreboard: { 0: 24, 1: -8, 2: -8, 3: -8 },
          handsPlayed: 2,
          engineVersion: '0.1.0',
          rules: { faanMin: 3, faanMax: 10, payoutMode: 'hk-exponential', matchLength: 'endless' },
        },
        {
          id: 'seed-draw-2',
          matchCode: 'DRW02',
          joinKind: 'online',
          startedAt: now - 300_000,
          endedAt: now - 240_000,
          durationMs: 60_000,
          localPlayerId: 'local-1',
          localSeat: 0,
          localDisplayName: 'Bob',
          players: {
            0: { playerId: 'local-1', displayName: 'Bob', isBot: false },
            1: { playerId: 'p-1', displayName: 'Chloe', isBot: false },
            2: { playerId: 'p-2', displayName: 'Devon', isBot: false },
            3: { playerId: 'p-3', displayName: 'Erin', isBot: false },
          },
          finalScoreboard: { 0: 0, 1: 0, 2: 0, 3: 0 },
          handsPlayed: 1,
          engineVersion: '0.1.0',
          rules: { faanMin: 3, faanMax: 10, payoutMode: 'hk-exponential', matchLength: 'endless' },
        },
      ],
    };

    await page.addInitScript((payload) => {
      try {
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const k = localStorage.key(i);
          if (k?.startsWith('mj.replay.v1.')) localStorage.removeItem(k);
        }
        localStorage.setItem('mj.replay.v1.index', JSON.stringify(payload));
      } catch {
        /* private mode — no-op */
      }
    }, seededIndex);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/replays');

    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible();
    await expect(page.getByTestId('replay-filter-bar')).toBeVisible();

    const searchInput = page.getByTestId('replay-search-input');
    await expect(searchInput).toBeVisible();
    await expect(page.getByText('Alice (you)')).toBeVisible();
    await expect(page.getByText('Bob (you)')).toBeVisible();

    // Filter chip: Wins -> only Alice's winning solo match remains.
    await page.getByRole('radio', { name: 'Filter replays: Wins' }).click();
    await expect(page.getByText('Alice (you)')).toBeVisible();
    await expect(page.getByText('Bob (you)')).not.toBeVisible();

    // Filter chip: Draws -> only Bob's drawn online match remains.
    await page.getByRole('radio', { name: 'Filter replays: Draws' }).click();
    await expect(page.getByText('Bob (you)')).toBeVisible();
    await expect(page.getByText('Alice (you)')).not.toBeVisible();

    // Filter chip: Saved -> both completed matches visible.
    await page.getByRole('radio', { name: 'Filter replays: Saved' }).click();
    await expect(page.getByText('Alice (you)')).toBeVisible();
    await expect(page.getByText('Bob (you)')).toBeVisible();

    // Filter chip: All + search by opponent display name ('Chloe').
    await page.getByRole('radio', { name: 'Filter replays: All' }).click();
    await searchInput.fill('Chloe');
    await expect(page.getByText('Bob (you)')).toBeVisible();
    await expect(page.getByText('Alice (you)')).not.toBeVisible();

    // Non-matching search shows the empty-filter notice.
    await searchInput.fill('no-such-room-xyz');
    await expect(page.getByText('No matching replays', { exact: true })).toBeVisible();
    await expect(
      page.getByText('Try clearing the search query or switching filter chips.', { exact: true }),
    ).toBeVisible();

    // Clearing the query restores both replays.
    await searchInput.fill('');
    await expect(page.getByText('Alice (you)')).toBeVisible();
    await expect(page.getByText('Bob (you)')).toBeVisible();
  });
});
