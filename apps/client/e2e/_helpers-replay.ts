import type { Page } from '@playwright/test';
import { clearReplayStorage, expect, startHandPastDice, waitForUserDrawCue } from './_helpers';

/** Deterministic seed shared between every replay-* screenshot spec
 *  so the frames they capture are byte-stable across reruns. */
export const REPLAY_SEED = 5;

/** Default label for the screenshot output directory. CI / local
 *  runs can override via `REPLAY_SHOT_LABEL` to stash before/after
 *  pairs side-by-side. */
export function replayShotLabel(): string {
  return process.env.REPLAY_SHOT_LABEL ?? 'current';
}

/** Per-test setup shared by every screenshot spec: wipes the replay
 *  library so previous runs don't leak in, then pins the engine RNG
 *  seed so deal + draw order is deterministic. */
export async function setupReplayPage(page: Page): Promise<void> {
  await clearReplayStorage(page);
  await page.addInitScript((seed) => {
    (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = seed;
  }, REPLAY_SEED);
}

/** Plays through a solo match and saves the resulting
 *  replay, then leaves back to the main menu. Caller is responsible
 *  for the viewport and any post-save navigation (e.g. opening the
 *  library or stepping through the replay). */
export async function buildOneReplay(page: Page, turns = 1): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  // A second replay from the same seed deals without showing the rolls again.
  const rollsSeen = await page.evaluate(
    (seed) => localStorage.getItem('mj.dismissedDiceSeed.v1') === String(seed),
    REPLAY_SEED,
  );
  if (rollsSeen) await page.getByRole('button', { name: 'Start match' }).click();
  else await startHandPastDice(page);

  // Seed 5 deals to the player. Wait for real moves, including the
  // bots' turns, so the saved replay has enough frames to step through.
  const hand = page.getByTestId('own-hand-tile');
  await expect(hand).toHaveCount(14);
  for (let turn = 0; turn < turns; turn++) {
    await hand.first().click();
    // While the bots act, the hand is visible but has no playable targets.
    await waitForUserDrawCue(page);
    await page.getByTestId('wall-draw-next').click();
    await expect(hand).toHaveCount(14);
  }

  await page.getByLabel('Open menu').click();
  await page.getByRole('button', { name: /^Save replay$/ }).click();
  await expect(page.getByRole('button', { name: /^Stop saving$/ })).toBeVisible();
  await page.getByRole('button', { name: 'Leave match' }).click();
  await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible({
    timeout: 10_000,
  });
}

/** On phones the button includes the library summary in its accessible name. */
export async function openReplayLibrary(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^(Open library|Replays · .+)$/ }).click();
  await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible();
}

/** Builds a single replay then opens it in the player so the
 *  scrubber is visible. Used by `replay-screenshot-*` specs that
 *  want to capture mid-replay frames; library-listing specs use
 *  `buildOneReplay` + `openReplayLibrary` directly. */
export async function buildSampleReplayAndOpenPlayer(page: Page, turns = 1): Promise<void> {
  await buildOneReplay(page, turns);
  await openReplayLibrary(page);
  await page.getByText('SOLO', { exact: true }).first().click();
  await expect(page.getByLabel('Replay timeline')).toBeVisible();
}

/** Steps the replay player forward by `frames` ticks. 50 ms between
 *  clicks gives the renderer time to apply each delta before the
 *  next click queues. */
export async function stepReplayForward(page: Page, frames: number): Promise<void> {
  for (let i = 0; i < frames; i++) {
    await page.getByLabel('Step forward').click();
    await page.waitForTimeout(50);
  }
}

/** Seed a library replay. Most screenshots use the same two hands. */
export async function seedReplay(page: Page, hands = 2): Promise<string> {
  await page.goto('/replays');
  await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });
  return page.evaluate((hands) => {
    const build = (
      globalThis as {
        __MAHJONG_TEST_REPLAY_FIXTURE__?: (o: Record<string, unknown>) => string;
      }
    ).__MAHJONG_TEST_REPLAY_FIXTURE__;
    if (!build) throw new Error('replay fixture hatch missing');
    return build({ seed: 5, hands });
  }, hands);
}
