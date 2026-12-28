import { expect, pinPuzzleDate, test } from './_helpers';

/**
 * End-to-end coverage for Wave 31 user-facing features (PRs #574 & #577):
 *   1. Astra Round 2 `/puzzle` Polish (PR #577):
 *      - Verifies `puzzle-difficulty-badge` and `puzzle-tactical-tag` render
 *        visibly on `/puzzle`.
 *      - Verifies URL deep links `/puzzle?drill=defense-folding` (opens Skill
 *        Drills on Defense & Folding) and `/puzzle?mode=daily-score` (opens
 *        Daily: Score the Hand!).
 *      - Seeds all 4 daily completions for today in `mj.puzzle-streak.v1`,
 *        reloads `/puzzle`, verifies the 4/4 Daily Sweep celebration banner
 *        (`puzzle-daily-sweep`) & `puzzle-share-daily` button render, stubs
 *        `navigator.clipboard.writeText`, clicks `puzzle-share-daily`, and
 *        asserts copied text contains `4/4` and UI transitions to `"Copied!"`
 *        with zero console or page errors.
 *   2. Upgraded Personal Stats & Yaku Mastery (PR #574) + Replay `?drill=` Deep-Link:
 *      - Opens Personal Stats modal from the lobby (`lobby-stats-button`) with
 *        seeded local stats, verifies `stats-outcome-bar`, `stats-yaku-mastery`,
 *        status/tier filter radios (`aria-checked`), tap-to-expand yaku pattern
 *        explanation (`stats-yaku-explanation`), and 2-step reset
 *        (`stats-reset-button` -> `stats-reset-confirm-button`).
 *      - Opens a seeded replay's Review sheet, clicks `replay-practice-drill-btn`,
 *        and verifies navigation lands on `/puzzle?drill=...` with Skill Drills
 *        active and zero console or page errors.
 */

test.describe('Wave 31 features: /puzzle badges, deep-links & sweep share + Personal Stats & Replay drill link', () => {
  test('/puzzle renders difficulty/tactical badges, hydrates ?drill= & ?mode= URLs, and shares 4/4 Daily Sweep', async ({
    page,
  }) => {
    await pinPuzzleDate(page);
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            (globalThis as { __W31_COPIED_TEXT__?: string }).__W31_COPIED_TEXT__ = text;
          },
        },
      });
    });

    await page.setViewportSize({ width: 1280, height: 900 });

    // 1. Default /puzzle renders difficulty tier badge & tactical tag visibly.
    await page.goto('/puzzle');
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('puzzle-difficulty-badge')).toBeVisible();
    await expect(page.getByTestId('puzzle-tactical-tag')).toBeVisible();

    // 2. Deep-link /puzzle?drill=defense-folding opens Skill Drills on Defense & Folding.
    await page.goto('/puzzle?drill=defense-folding');
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('drill-category-picker')).toBeVisible();
    await expect(page.getByTestId('drill-category-defense-folding')).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // 3. Deep-link /puzzle?mode=daily-score opens Daily: Score the Hand!.
    await page.goto('/puzzle?mode=daily-score');
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('puzzle-mode-daily-score')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByTestId('score-quiz-choices')).toBeVisible();

    // 4. Seed all 4 daily solves for today -> Daily Sweep banner & share button copy 4/4 summary.
    await page.evaluate(() => {
      const now = new Date();
      const y = now.getFullYear();
      const m = String(now.getMonth() + 1).padStart(2, '0');
      const d = String(now.getDate()).padStart(2, '0');
      const dateKey = `${y}-${m}-${d}`;
      localStorage.setItem(
        'mj.puzzle-streak.v1',
        JSON.stringify({
          currentStreak: 121,
          bestStreak: 256,
          totalSolved: 488,
          lastSolvedDate: dateKey,
          solvedDates: [dateKey],
          solvedModes: ['daily-discard', 'daily-waits', 'daily-claim', 'daily-score'],
          drillCounts: {},
        }),
      );
    });

    await page.goto('/puzzle');
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('puzzle-daily-sweep')).toBeVisible();
    await expect(page.getByTestId('puzzle-daily-sweep')).toContainText('4/4');

    const shareBtn = page.getByTestId('puzzle-share-daily');
    await expect(shareBtn).toBeVisible();
    await shareBtn.click();
    await expect(shareBtn).toContainText('Copied!');

    const copied = await page.evaluate(
      () => (globalThis as { __W31_COPIED_TEXT__?: string }).__W31_COPIED_TEXT__ ?? '',
    );
    expect(copied).toContain('4/4');

    // Leave enough room for completed cards and both three-digit counters.
    await page.setViewportSize({ width: 568, height: 320 });
    const streak = page.getByTestId('puzzle-streak');
    const best = page.getByTestId('puzzle-best');
    await expect(streak).toHaveText('Streak 121');
    await expect(best).toHaveText('Best 256');
    const solved = page.locator('[data-testid^="puzzle-mode-daily-"]');
    await expect(solved).toHaveCount(4);
    for (const control of [streak, best, ...(await solved.all())]) {
      await expect(control).toBeInViewport({ ratio: 0.98 });
      expect(await control.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
        1,
      );
    }

    expect(errors).toEqual([]);
  });

  test('Personal Stats modal filters/explains yaku & resets, and Replay Report Card deep-links to /puzzle?drill=', async ({
    page,
  }) => {
    await pinPuzzleDate(page);
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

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

    await page.addInitScript(() => {
      try {
        if (!sessionStorage.getItem('mj.e2e.w31.stats.seeded')) {
          localStorage.setItem(
            'mj.personalStats.v1',
            JSON.stringify({
              version: 1,
              handsPlayed: 6,
              wins: 3,
              selfDrawWins: 1,
              draws: 1,
              losses: 2,
              highestFaan: 8,
              totalFaan: 18,
              currentStreak: 2,
              bestStreak: 2,
              discoveredYaku: { 混一色: 2, 平和: 1 },
              updatedAt: Date.now(),
            }),
          );
          sessionStorage.setItem('mj.e2e.w31.stats.seeded', '1');
        }
      } catch {
        /* private mode */
      }
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible({
      timeout: 15_000,
    });

    // 1. Open Personal Stats modal from lobby & verify outcome bar + Yaku Mastery filters.
    await page.getByTestId('lobby-stats-button').click();
    const modal = page.getByTestId('personal-stats-modal');
    await expect(modal).toBeVisible();
    await expect(page.getByTestId('stats-outcome-bar')).toBeVisible();
    await expect(page.getByTestId('stats-yaku-mastery')).toBeVisible();

    const filterAll = page.getByTestId('stats-yaku-filter-all');
    const filterUnlocked = page.getByTestId('stats-yaku-filter-unlocked');
    const tierAll = page.getByTestId('stats-yaku-tier-all');
    const tierRare = page.getByTestId('stats-yaku-tier-rare');

    await expect(filterAll).toHaveAttribute('aria-checked', 'true');
    await expect(filterUnlocked).toContainText('(2)');
    await filterUnlocked.click();
    await expect(filterUnlocked).toHaveAttribute('aria-checked', 'true');
    await expect(filterAll).toHaveAttribute('aria-checked', 'false');

    await tierRare.click();
    await expect(tierRare).toHaveAttribute('aria-checked', 'true');
    await expect(tierAll).toHaveAttribute('aria-checked', 'false');

    await filterAll.click();
    await tierAll.click();

    // Tap a yaku pattern to expand its scoring explanation card.
    await page.getByTestId('stats-yaku-混一色').click();
    const explanation = page.getByTestId('stats-yaku-explanation');
    await expect(explanation).toBeVisible();
    await expect(explanation).toContainText('混一色');

    // Two-step reset confirmation clears local stats cleanly.
    const resetBtn = page.getByTestId('stats-reset-button');
    await expect(resetBtn).toBeVisible();
    await resetBtn.click();
    const confirmResetBtn = page.getByTestId('stats-reset-confirm-button');
    await expect(confirmResetBtn).toBeVisible();
    await confirmResetBtn.click();

    await expect(page.getByTestId('stats-outcome-bar')).toHaveCount(0);
    await expect(filterUnlocked).toContainText('(0)');

    await page.keyboard.press('Escape');
    await expect(modal).not.toBeVisible();

    // 2. Open a seeded replay's Review sheet and follow replay-practice-drill-btn -> /puzzle?drill=...
    await page.goto('/replays');
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => {
      const build = (
        globalThis as {
          __MAHJONG_TEST_REPLAY_FIXTURE__?: (o: Record<string, unknown>) => string;
        }
      ).__MAHJONG_TEST_REPLAY_FIXTURE__;
      if (!build) throw new Error('replay fixture hatch missing');
      build({ seed: 5, hands: 1 });
    });

    await page.goto('/replays/replay-fixture-5');
    await expect(page.getByLabel('Replay timeline')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('replay-review').click();
    await expect(page.getByTestId('replay-report-card')).toBeVisible({ timeout: 10_000 });

    const practiceBtn = page.getByTestId('replay-practice-drill-btn');
    await expect(practiceBtn).toBeVisible();
    await practiceBtn.click();

    await expect(page).toHaveURL(/\/puzzle\?drill=/, { timeout: 15_000 });
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('drill-category-picker')).toBeVisible();

    expect(errors).toEqual([]);
  });
});
