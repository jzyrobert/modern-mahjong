import { expect, pinPuzzleDate, test } from './_helpers';

/**
 * End-to-end coverage for Wave 29 user-facing features (PR #565):
 *   1. Live Room Preview pill (`invite-room-preview`) on `/?join=<code>`:
 *      intercepts `GET /lobbies/*` via `page.route` to return a valid
 *      `LobbyRoomPreviewResponse` for 5-char code `HKMJT`, navigates to
 *      `/?join=HKMJT`, asserts `invite-room-preview` renders host name & seat
 *      count (`Alice`, `2/4`, `Open`), then enters a `404` code (`ZZZZZ`) and
 *      verifies the preview hides cleanly while the Join match CTA remains
 *      enabled.
 *   2. `/puzzle` `'claim-or-pass'` `ClaimComparisonCard` (`puzzle-claim-compare`):
 *      opens `/puzzle`, switches to `puzzle-mode-daily-claim`, picks a
 *      non-optimal call (re-selecting the daily claim puzzle if the first
 *      button happened to be optimal so the test stays date-independent), and
 *      asserts `puzzle-claim-compare` renders the Chosen vs Optimal breakdown
 *      with zero console or page errors.
 */

test.describe('Wave 29 features: live room preview pill & ClaimComparisonCard', () => {
  test('Lobby ?join=<code> renders live room preview pill and hides cleanly on 404 without blocking Join', async ({
    page,
  }) => {
    const unexpectedErrors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error' && !m.text().includes('404')) {
        unexpectedErrors.push(m.text());
      }
    });
    page.on('pageerror', (e) => unexpectedErrors.push(String(e)));

    const previewRequests: string[] = [];
    await page.route('**/lobbies/*', async (route) => {
      if (route.request().resourceType() !== 'fetch') {
        await route.continue();
        return;
      }
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/lobbies/summary')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            openLobbies: 1,
            activeMatches: 0,
            totalPlayers: 2,
            totalViewers: 1,
          }),
        });
        return;
      }
      previewRequests.push(url.pathname);
      if (url.pathname.endsWith('/lobbies/HKMJT')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            lobby: {
              code: 'HKMJT',
              hostName: 'Alice',
              humanCount: 2,
              botCount: 0,
              totalSeats: 4,
              isInProgress: false,
              rules: {
                faanMin: 3,
                faanMax: 10,
                allowSevenPairs: true,
                allowThirteenOrphans: true,
                extendedYaku: true,
                payoutMode: 'hk-exponential',
                discarderPaysAll: false,
                matchLength: 'east',
                turnTimeoutMs: 30_000,
                claimWindowMs: 8_000,
              },
              viewers: 1,
              matchLength: 'east',
              payoutMode: 'hk-exponential',
              extendedYaku: true,
            },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'lobby not found' }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/?join=HKMJT');

    const previewPill = page.getByTestId('invite-room-preview');
    await expect(previewPill).toBeVisible({ timeout: 15_000 });
    await expect(previewPill).toContainText('Alice');
    await expect(previewPill).toContainText('2/4');
    await expect(previewPill).toContainText('Open');

    const joinBtn = page.getByRole('button', { name: 'Join match' });
    await expect(joinBtn).toBeVisible();
    await expect(joinBtn).toBeEnabled();

    // Entering an unknown/private 5-char code hides the preview without disabling Join.
    const codeInput = page.getByPlaceholder('ABCDE');
    await codeInput.fill('ZZZZZ');
    await expect
      .poll(() => previewRequests.some((p) => p.endsWith('/lobbies/ZZZZZ')), { timeout: 5_000 })
      .toBe(true);
    await expect(previewPill).toHaveCount(0);
    await expect(joinBtn).toBeEnabled();

    expect(unexpectedErrors).toEqual([]);
  });

  test('/puzzle Claim-or-Pass renders ClaimComparisonCard when a non-optimal call is chosen', async ({
    page,
  }) => {
    await pinPuzzleDate(page);
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/puzzle');
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });

    const claimTab = page.getByTestId('puzzle-mode-daily-claim');
    await claimTab.click();
    const choices = page.getByTestId('puzzle-claim-choices').getByRole('button');
    expect(await choices.count()).toBeGreaterThanOrEqual(2);

    // Pick the first choice; if today's daily puzzle happens to have the first
    // button as optimal, reset via mode switch and pick the last choice instead
    // (guaranteed distinct from optimal on the same deterministic daily puzzle).
    await choices.first().click();
    await expect(page.getByTestId('puzzle-result')).toBeVisible();

    const compareCard = page.getByTestId('puzzle-claim-compare');
    if (!(await compareCard.isVisible().catch(() => false))) {
      await page.getByTestId('puzzle-mode-daily-discard').click();
      await claimTab.click();
      await expect(page.getByTestId('puzzle-result')).toHaveCount(0);
      await page.getByTestId('puzzle-claim-choices').getByRole('button').last().click();
      await expect(page.getByTestId('puzzle-result')).toBeVisible();
    }

    await expect(compareCard).toBeVisible();
    await expect(compareCard).toContainText('Optimal');
    await expect(compareCard).toContainText('Your pick');
    await expect(compareCard.getByText(/^(Concealed|Open)$/).first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('a claim puzzle for an open hand shows the set already called, and hands it to the calculator', async ({
    page,
  }) => {
    // The fourth dragon turns up, with a set called already.
    await pinPuzzleDate(page, '2026-12-16');
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/puzzle');
    await page.getByTestId('puzzle-mode-daily-claim').click();
    const called = page.getByTestId('puzzle-called-sets');
    await expect(called.locator('[role="img"][aria-label]')).toHaveCount(3);
    const hand = page.getByTestId('puzzle-hand').locator('[role="img"][aria-label]');
    await expect(hand).toHaveCount(10);
    await page.getByTestId('puzzle-claim-gang').click();
    await expect(page.getByTestId('puzzle-result')).toContainText('your hand is open already');
    await page.getByTestId('puzzle-open-calculator').click();
    await expect(page).toHaveURL((url) => /\[\d{3}[mps]\]/.test(url.searchParams.get('h') ?? ''));
  });
});
