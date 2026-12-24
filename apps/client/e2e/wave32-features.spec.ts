import { expect, pinPuzzleDate, test } from './_helpers';

/**
 * End-to-end coverage for Wave 32 user-facing features (PR #580):
 *   1. Beginner Course Finish -> Daily Puzzle & Hand Calculator Bridge:
 *      seeds all 24 course steps in `mj.learn.progress.v1`, opens `/learn`
 *      finish screen via the desktop sidebar summary button, verifies
 *      `course-finish-next-steps`, `course-finish-puzzle`, and
 *      `course-finish-calculator` render cleanly, clicks `course-finish-puzzle`
 *      to verify `/puzzle` loads (`puzzle-difficulty-badge` visible), then
 *      returns to `/learn` finish screen and clicks `course-finish-calculator`
 *      to verify `/calculator` loads cleanly with zero console or page errors.
 *   2. 3-Locale `CourseFinish` & `LearnCtas` Parity (`zh-HK`):
 *      seeds `zh-HK` locale in `mj.settings.v1` and completed course progress,
 *      verifies Traditional Chinese labels on `/` (`learn-mahjong` -> `繼續學習`,
 *      `tile-reference-link` -> `牌面圖鑑`) and on `/learn` finish screen
 *      (`課程完成`, `下一步練習`, plus localized next-step cards) with zero
 *      console or page errors.
 */

const ALL_COURSE_STEP_IDS = [
  'table-goal',
  'three-suits',
  'characters-suit',
  'spot-seven-characters',
  'honors-copies',
  'spot-west-wind',
  'building-pair',
  'sequences',
  'triplets',
  'complete-hand-missing',
  'dealer-turn',
  'direction-river',
  'win-ways-exhaustion',
  'chi-vs-peng',
  'exposed-meld-no-draw',
  'gang-and-pass',
  'table-calls-faan',
  'middle-tiles-pair',
  'honor-vs-pair',
  'wait-shapes',
  'pass-breaking-shape',
  'defensive-read',
  'practice-discard',
  'practice-win',
] as const;

test.describe('Wave 32 features: Beginner Course Finish bridge & 3-locale Learn CTAs', () => {
  test('/learn CourseFinish bridges cleanly into /puzzle and /calculator', async ({ page }) => {
    await pinPuzzleDate(page);
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.addInitScript((completedIds) => {
      try {
        localStorage.setItem(
          'mj.learn.progress.v1',
          JSON.stringify({
            version: 1,
            completed: completedIds,
            current: completedIds.length - 1,
          }),
        );
      } catch {
        /* private mode */
      }
    }, ALL_COURSE_STEP_IDS);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/learn');
    await expect(page.getByTestId('course-title')).toBeVisible({ timeout: 15_000 });

    // Open CourseFinish via desktop sidebar summary button.
    await page.getByRole('button', { name: 'Course summary and guided hand' }).click();
    await expect(page.getByTestId('course-title')).toHaveText('Course Complete');

    const nextSteps = page.getByTestId('course-finish-next-steps');
    const puzzleCard = page.getByTestId('course-finish-puzzle');
    const calcCard = page.getByTestId('course-finish-calculator');
    await expect(nextSteps).toBeVisible();
    await expect(puzzleCard).toBeVisible();
    await expect(calcCard).toBeVisible();

    // Bridge 1: Daily Puzzle -> /puzzle loads with puzzle-difficulty-badge visible.
    await puzzleCard.click();
    await expect(page).toHaveURL(/\/puzzle/, { timeout: 15_000 });
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('puzzle-difficulty-badge')).toBeVisible();

    // Bridge 2: Return to /learn finish screen -> Hand Calculator -> /calculator loads cleanly.
    await page.goto('/learn');
    await expect(page.getByTestId('course-title')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Course summary and guided hand' }).click();
    await expect(page.getByTestId('course-finish-calculator')).toBeVisible();

    await page.getByTestId('course-finish-calculator').click();
    await expect(page).toHaveURL(/\/calculator/, { timeout: 15_000 });
    await expect(page.getByTestId('calculator-notation-input')).toBeVisible({ timeout: 15_000 });

    expect(errors).toEqual([]);
  });

  test('zh-HK locale renders Traditional Chinese labels on lobby LearnCtas and /learn CourseFinish', async ({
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

    await page.addInitScript((completedIds) => {
      try {
        localStorage.setItem('mj.settings.v1', JSON.stringify({ locale: 'zh-HK' }));
        localStorage.setItem(
          'mj.learn.progress.v1',
          JSON.stringify({
            version: 1,
            completed: completedIds,
            current: completedIds.length - 1,
          }),
        );
      } catch {
        /* private mode */
      }
    }, ALL_COURSE_STEP_IDS);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');

    // Lobby LearnCtas reflect zh-HK locale.
    const learnCta = page.getByTestId('learn-mahjong');
    const tilesCta = page.getByTestId('tile-reference-link');
    await expect(learnCta).toBeVisible({ timeout: 15_000 });
    await expect(learnCta).toContainText('繼續學習');
    await expect(tilesCta).toBeVisible();
    await expect(tilesCta).toContainText('牌面圖鑑');

    // Open /learn -> CourseFinish renders Traditional Chinese completion & next-step cards.
    await learnCta.click();
    await expect(page).toHaveURL(/\/learn/, { timeout: 15_000 });
    await expect(page.getByTestId('course-title')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Course summary and guided hand' }).click();

    await expect(page.getByTestId('course-title')).toHaveText('課程完成');
    const nextSteps = page.getByTestId('course-finish-next-steps');
    await expect(nextSteps).toBeVisible();
    await expect(nextSteps).toContainText('下一步練習');
    await expect(page.getByTestId('course-finish-puzzle')).toBeVisible();
    await expect(page.getByTestId('course-finish-calculator')).toBeVisible();

    expect(errors).toEqual([]);
  });
});
