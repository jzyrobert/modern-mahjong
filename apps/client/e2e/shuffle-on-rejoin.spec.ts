import type { Page } from '@playwright/test';
import { expect, test } from './_helpers';

/**
 * Regression: leaving a solo match and starting another played the
 * between-hand shuffle ceremony on the new match's first hand.
 *
 * Root cause: `ShuffleOverlay` is mounted in `app/_layout.tsx` —
 * the root layout — so its `lastSeed` ref persists across route
 * changes (the overlay never unmounts). When the user left match 1,
 * `state` was cleared to null but the ref still held the old seed.
 * The next match's first `startHand` pushed a different seed, the
 * effect saw `lastSeed.current !== seed`, and the shuffle fired.
 *
 * Fix: when `state.seed` becomes undefined (state cleared on
 * leave / reset), drop `lastSeed.current` so the next seed is read
 * as a session start, not a between-hand transition.
 */

// Equal seeds never trigger the ceremony, so the matches are dealt from two
// different ones. Both make the user the dealer, whose hand is live at once.
const FIRST_SEED = 5;
const SECOND_SEED = 9;

interface TestHooks {
  __MAHJONG_TEST_SEED__?: number;
  __MAHJONG_TEST_SHUFFLE_MS__?: number;
  __MAHJONG_TEST_GET_STATE__?: () => { state: { seed: number } | null; shuffling?: boolean };
}

/** Deal a solo match from `seed`; returns the seed the overlay reads. */
async function startMatch(page: Page, seed: number): Promise<number | undefined> {
  await page.evaluate((s) => {
    (globalThis as TestHooks).__MAHJONG_TEST_SEED__ = s;
  }, seed);
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.getByTestId('own-hand-tile').first()).toBeVisible({ timeout: 10_000 });
  return page.evaluate(() => (globalThis as TestHooks).__MAHJONG_TEST_GET_STATE__?.().state?.seed);
}

test('solo: leaving and starting a fresh match does not play the shuffle ceremony', async ({
  page,
}) => {
  // A ceremony that starts outlasts the test, so it can't come and go unseen.
  await page.addInitScript(() => {
    (globalThis as TestHooks).__MAHJONG_TEST_SHUFFLE_MS__ = 120_000;
  });

  // Match 1.
  await page.goto('/');
  const firstSeed = await startMatch(page, FIRST_SEED);

  // Leave the match — handler is the lobby's `Leave` button on the
  // dealer's pre-discard screen, but we're already past
  // `Start match` so use the in-match menu's `Leave match` row.
  await page.setViewportSize({ width: 412, height: 906 });
  await page.getByLabel('Open menu').click();
  await page.getByRole('button', { name: 'Leave match' }).click();
  await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible({
    timeout: 5_000,
  });

  // Match 2.
  const secondSeed = await startMatch(page, SECOND_SEED);
  expect(secondSeed).not.toBe(firstSeed);
  await expect(page.getByTestId('shuffle-pill')).toHaveCount(0);
  await expect(page.getByText('Shuffling', { exact: true })).toHaveCount(0);
  expect(
    await page.evaluate(() => (globalThis as TestHooks).__MAHJONG_TEST_GET_STATE__?.().shuffling),
  ).toBe(false);
});
