import { expect, pinPuzzleDate, test } from './_helpers';

/**
 * End-to-end coverage for Wave 30 user-facing features (PRs #568 & #570):
 *   1. Daily Puzzle Jade Table & 4-Challenge Progress (PR #568):
 *      opens `/puzzle` at desktop (1280×800) and mobile (390×844), verifies
 *      all 4 daily challenge cards render with zero horizontal overflow
 *      (`scrollWidth <= clientWidth`), solves the daily "Score the Hand!"
 *      challenge (deterministically reading the graded correct faan if the
 *      first guess differed so the test is date-independent), verifies the
 *      progress indicator advances from `0 / 4` to `1 / 4` and persists across
 *      `page.reload()`, with zero console or page errors.
 *   2. 4-Pillar Match Report Card (`replay-report-card`) & Uploader `"Unshare"`
 *      Delete Flow (PR #570):
 *      (a) opens a seeded 1-hand replay's Analysis panel and verifies
 *          `replay-report-card`, overall grade (`S/A/B/C/D`), all 4 pillar
 *          cards (`efficiency`, `claims`, `defense`, `tenpai`), and
 *          `replay-practice-drill-btn` render cleanly;
 *      (b) opens `/replays` Community tab with a seeded local `deleteToken`
 *          and intercepted `GET`/`DELETE /replays`, exercises the two-step
 *          `Unshare` -> `Confirm unshare?` flow (`community-replay-delete-<id>`),
 *          verifies the `X-Delete-Token` header is sent, the row is removed,
 *          and `community-replays-count` decrements cleanly (`2 of 2` -> `1 of 1`)
 *          with zero console or page errors.
 */

test.describe('Wave 30 features: Daily Puzzle 4-challenge progress, Match Report Card & Replay Unshare', () => {
  test('/puzzle jade table has zero overflow on desktop & mobile and persists 1 / 4 daily solve', async ({
    page,
  }) => {
    await pinPuzzleDate(page);
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.addInitScript(() => {
      try {
        if (!sessionStorage.getItem('mj.e2e.w30.puzzle.cleared')) {
          localStorage.removeItem('mj.puzzle.streak.v1');
          sessionStorage.setItem('mj.e2e.w30.puzzle.cleared', '1');
        }
      } catch {
        /* private mode */
      }
    });

    const dailyModes = [
      'puzzle-mode-daily-discard',
      'puzzle-mode-daily-waits',
      'puzzle-mode-daily-claim',
      'puzzle-mode-daily-score',
    ] as const;

    // Desktop viewport (1280×800): all 4 daily mode cards visible, zero horizontal overflow.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/puzzle');
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });
    for (const id of dailyModes) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(desktopOverflow).toBeLessThanOrEqual(0);

    // Mobile viewport (390×844): all 4 daily mode cards visible, zero horizontal overflow.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(100);
    for (const id of dailyModes) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(mobileOverflow).toBeLessThanOrEqual(0);

    // Return to desktop and verify initial 0 / 4 daily progress.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByText('0 / 4', { exact: true })).toBeVisible();

    // Solve Daily: Score the Hand! (date-independent: if the first choice isn't exact,
    // read the graded correct faan from puzzle-result, reset cleanly, and pick it).
    await page.getByTestId('puzzle-mode-daily-score').click();
    const scoreChoices = page.getByTestId('score-quiz-choices').getByRole('button');
    await expect(scoreChoices.first()).toBeVisible();
    await scoreChoices.first().click();

    const result = page.getByTestId('puzzle-result');
    await expect(result).toBeVisible();

    if (
      !(await page
        .getByText('1 / 4', { exact: true })
        .isVisible()
        .catch(() => false))
    ) {
      const resultText = (await result.textContent()) ?? '';
      const match = resultText.match(/(\d+)\s+faan/i);
      if (!match) {
        throw new Error(`Could not parse correct faan from puzzle-result: ${resultText}`);
      }
      const correctFaan = match[1];
      await page.getByTestId('puzzle-mode-daily-discard').click();
      await page.getByTestId('puzzle-mode-daily-score').click();
      await expect(result).toHaveCount(0);
      await page.getByTestId(`score-quiz-choice-${correctFaan}`).click();
      await expect(result).toBeVisible();
    }

    await expect(page.getByText('1 / 4', { exact: true })).toBeVisible();

    // Reload and confirm 1 / 4 progress persists in localStorage.
    await page.reload();
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('1 / 4', { exact: true })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('Replay Analysis renders 4-pillar Match Report Card and Community Replays unshares owned replay', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    const OWNED_ID = 'w30unshare01';
    const OTHER_ID = 'w30public02';
    const DELETE_TOKEN = 'tok_wave30_secret_1234567890';

    await page.addInitScript(
      ({ id, token }) => {
        try {
          if (!sessionStorage.getItem('mj.e2e.w30.replays.seeded')) {
            for (let i = localStorage.length - 1; i >= 0; i--) {
              const k = localStorage.key(i);
              if (k?.startsWith('mj.replay.v1.')) localStorage.removeItem(k);
            }
            localStorage.setItem('mj.replay.deleteTokens.v1', JSON.stringify([[id, token]]));
            sessionStorage.setItem('mj.e2e.w30.replays.seeded', '1');
          }
        } catch {
          /* private mode */
        }
      },
      { id: OWNED_ID, token: DELETE_TOKEN },
    );

    const deleteHeaders: Array<string | undefined> = [];
    await page.route(/\/replays(?:\/|\?|$)/, async (route) => {
      if (route.request().resourceType() !== 'fetch') {
        await route.continue();
        return;
      }
      const req = route.request();
      const url = new URL(req.url());

      if (req.method() === 'DELETE' && url.pathname.endsWith(`/replays/${OWNED_ID}`)) {
        deleteHeaders.push(req.headers()['x-delete-token']);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, id: OWNED_ID, deleted: true }),
        });
        return;
      }

      if (req.method() === 'GET' && url.pathname.endsWith('/replays')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            replays: [
              {
                id: OWNED_ID,
                title: 'My Shared East Match',
                createdAt: 1_740_000_000_000,
                views: 12,
                sizeBytes: 22_000,
                handsCount: 4,
                maxFaan: 6,
                mode: 'online',
              },
              {
                id: OTHER_ID,
                title: 'Community Table Highlight',
                createdAt: 1_739_990_000_000,
                views: 48,
                sizeBytes: 19_500,
                handsCount: 2,
                maxFaan: 8,
                mode: 'solo',
              },
            ],
            totalCount: 2,
            hasMore: false,
          }),
        });
        return;
      }

      await route.continue();
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/replays');
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });

    // (a) Seed a deterministic local replay and verify the 4-pillar Match Report Card in Review.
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
    const reportCard = page.getByTestId('replay-report-card');
    await expect(reportCard).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('replay-report-card-overall-grade')).toHaveText(/^[SABCD]$/);
    for (const pillar of ['efficiency', 'claims', 'defense', 'tenpai'] as const) {
      await expect(page.getByTestId(`replay-report-pillar-${pillar}`)).toBeVisible();
    }
    await expect(page.getByTestId('replay-practice-drill-btn')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('replay-analysis-panel')).not.toBeVisible();

    // (b) Return to /replays -> Community tab and exercise 2-step Unshare on owned replay.
    await page.goto('/replays');
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });
    await page.getByRole('tab', { name: 'Community' }).click();

    const countLabel = page.getByTestId('community-replays-count');
    await expect(countLabel).toHaveText('Showing 2 of 2', { timeout: 10_000 });
    await expect(page.getByTestId(`community-replay-${OWNED_ID}`)).toBeVisible();
    await expect(page.getByTestId(`community-replay-${OTHER_ID}`)).toBeVisible();

    const deleteBtn = page.getByTestId(`community-replay-delete-${OWNED_ID}`);
    await expect(deleteBtn).toBeVisible();
    await expect(deleteBtn).toHaveText('Unshare');
    await expect(page.getByTestId(`community-replay-delete-${OTHER_ID}`)).toHaveCount(0);

    // Step 1: tap Unshare -> enters confirmation state with Cancel option.
    await deleteBtn.click();
    await expect(deleteBtn).toHaveText('Confirm unshare?');
    await expect(page.getByTestId(`community-replay-delete-cancel-${OWNED_ID}`)).toBeVisible();

    // Step 2: confirm -> sends DELETE with X-Delete-Token, removes row & decrements count.
    await deleteBtn.click();
    await expect(page.getByTestId(`community-replay-${OWNED_ID}`)).toHaveCount(0);
    await expect(page.getByTestId(`community-replay-${OTHER_ID}`)).toBeVisible();
    await expect(countLabel).toHaveText('Showing 1 of 1');
    expect(deleteHeaders).toEqual([DELETE_TOKEN]);

    const remainingTokens = await page.evaluate(() =>
      localStorage.getItem('mj.replay.deleteTokens.v1'),
    );
    expect(remainingTokens ?? '').not.toContain(OWNED_ID);

    expect(errors).toEqual([]);
  });
});
