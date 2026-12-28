import type { Page } from '@playwright/test';
import { expect, test } from './_helpers';

/**
 * End-to-end coverage for the `basics` lesson — the user-facing
 * rollout of the tutorial system. The framework-level invariants
 * (registry, overlay, controller) are guarded separately by
 * `tutorial-framework.spec.ts`; this file walks the canonical user
 * paths through the lesson flow.
 *
 * The lesson seed is `5` (matching `solo-match.spec.ts`), forced
 * onto seat 0 as dealer via `lesson.dealer: 0`. Every run produces
 * the same wall, so the "tap any tile to discard" step always
 * advances on the same engine state shape.
 */

/** What plays at each bot seat: the lesson's `passive` bots, or the user's own choice. */
const botKinds = (page: Page) =>
  page.evaluate(() => {
    interface Store {
      lobby: { players: { botKind?: string }[] } | null;
    }
    const get = (globalThis as { __MAHJONG_TEST_GET_STATE__?: () => Store })
      .__MAHJONG_TEST_GET_STATE__;
    return get?.().lobby?.players.flatMap((p) => p.botKind ?? []);
  });
const DEFAULT_BOTS = ['heuristic', 'simple', 'passive'];

test.describe('tutorial: basics', () => {
  test('happy path: lobby card → 6 steps → completion persists', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();

    // Lobby Tutorial card lists every lesson; "Basics: a guided
    // hand" is the first row. Pre-completion the row shows "Start"
    // (vs "Replay"); same accessibility label drives both.
    await expect(page.getByLabel('Start 01 Basics: a guided hand')).toBeVisible();
    await page.getByLabel('Start 01 Basics: a guided hand').click();

    // Step 1 — opening dice intro. Basics is the only lesson that
    // surfaces the dice ceremony; subsequent lessons suppress it.
    await expect(page.getByText('Opening dice')).toBeVisible();
    await page.getByRole('button', { name: 'Got it' }).click();

    // Step 2 — welcome.
    await expect(page.getByText('Welcome to mahjong')).toBeVisible();
    await page.getByRole('button', { name: 'Got it' }).click();

    // Step 3 — your hand.
    await expect(page.getByText('These are your 14 tiles')).toBeVisible();
    await page.getByRole('button', { name: 'Got it' }).click();

    // Step 4 — first discard.
    await expect(page.getByText('Pick a tile to discard')).toBeVisible();
    await page.getByTestId('own-hand-tile').first().click();

    // Steps 5 ("Now watch the bots") flashes by quickly with bot
    // pace = 0; assert directly on step 6 ("Lesson complete!").
    await expect(page.getByText('Lesson complete!')).toBeVisible({ timeout: 30_000 });

    // Keep the pointer down through the discard animation and the next
    // placement scan. The button must stay under the pointer on release.
    await page.getByRole('button', { name: 'Done' }).click({ delay: 600 });

    // Lesson's "Lesson complete!" caption tears down — the post-
    // completion prompt that takes its place uses "Nice work!" as
    // its title (see CompletionPrompt in TutorialOverlay.tsx).
    await expect(page.getByText('Lesson complete!')).toBeHidden();
    await expect(page.getByText('Nice work!')).toBeVisible();
    // With only basics complete, the prompt offers the *next*
    // curriculum entry ("Winning off a discard" — the ron lesson)
    // plus the always-on "Continue playing" / "Back to lobby"
    // affordances.
    await expect(page.getByLabel('Start next lesson: Winning off a discard')).toBeVisible();
    await expect(page.getByLabel('Continue playing')).toBeVisible();
    await expect(page.getByLabel('Back to lobby')).toBeVisible();

    // Dismiss the prompt — "Continue playing" leaves the user in
    // the just-finished tutorial's match without starting a new one.
    expect(await botKinds(page)).toEqual(['passive', 'passive', 'passive']);
    await page.getByLabel('Continue playing').click();
    await expect(page.getByText('Nice work!')).toBeHidden();
    expect(await botKinds(page)).toEqual(DEFAULT_BOTS);

    // Regression: once the lesson is over the dice modal must not
    // come back. The tutorial dismissal used to be keyed only by
    // lesson id; after the controller cleared, the open check fell
    // through to the seed gate (which had never been pinned) and the
    // modal re-popped on top of the empty board.
    await expect(page.getByText('Opening rolls')).toBeHidden();
    await expect(page.getByText('Dealer rolls')).toBeHidden();

    // Settings round-trip: tutorialsCompleted now lists 'basics'.
    const completed = await page.evaluate(() => {
      const raw = localStorage.getItem('mj.settings.v1');
      if (!raw) return null;
      try {
        const s = JSON.parse(raw) as { tutorialsCompleted?: string[] };
        return s.tutorialsCompleted ?? null;
      } catch {
        return null;
      }
    });
    expect(completed).toContain('basics');
  });

  test('post-completion prompt: "Next lesson" launches the following lesson', async ({ page }) => {
    // Pre-mark basics + ron complete so we can run safety end-to-end
    // and confirm the prompt's "Next lesson" CTA jumps to claims
    // (the entry after safety in LESSON_ORDER). Walking ron in this
    // test would couple it to the ron lesson's seed engineering;
    // tutorial-ron.spec.ts already covers that path.
    await page.addInitScript(() => {
      localStorage.setItem(
        'mj.settings.v1',
        JSON.stringify({
          felt: 'sage',
          tileBack: 'cream',
          animations: true,
          sound: false,
          discardHint: false,
          botSkills: ['heuristic', 'simple', 'passive'],
          autoRecordReplays: false,
          replayQuota: 50,
          tutorialsCompleted: ['basics', 'ron'],
        }),
      );
    });

    await page.goto('/');
    await page.getByLabel('Start 03 Reading the table').click();

    // Walk through safety to the final step. The flow matches
    // tutorial-safety.spec.ts — kept inline here so this test
    // exercises the lobby → lesson → prompt → next-lesson loop
    // without coupling to that file.
    await page.getByRole('button', { name: 'Got it' }).click();
    await expect(page.getByText('Take a turn')).toBeVisible();
    await page.getByTestId('own-hand-tile').first().click();
    await expect(page.getByText('Tip: enable the discard hint')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Got it' }).click();
    await expect(page.getByText('Lesson complete!')).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();

    // Prompt offers "claims" (Claiming a chi) as the next lesson.
    await expect(page.getByLabel('Start next lesson: Claiming a chi')).toBeVisible();
    await page.getByLabel('Start next lesson: Claiming a chi').click();

    // Claims lesson begins — its intro step renders.
    await expect(page.getByText('Claiming a tile')).toBeVisible();
  });

  test('replay after completion re-opens the dice modal', async ({ page }) => {
    // Bug regression: the in-lesson dice dismissal pinned an
    // in-memory `dismissedSeed` to suppress the modal re-popping
    // post-lesson. That pin survived `begin('basics')` on replay
    // because the reset ran in a `useEffect` that fires after commit
    // — too late for the first render's `open` predicate, so the
    // modal stayed hidden on the second run.
    await page.goto('/');
    await page.getByLabel('Start 01 Basics: a guided hand').click();

    // Walk through the full lesson once.
    await expect(page.getByText('Opening dice')).toBeVisible();
    await page.getByRole('button', { name: 'Got it' }).click();
    await expect(page.getByText('Welcome to mahjong')).toBeVisible();
    await page.getByRole('button', { name: 'Got it' }).click();
    await expect(page.getByText('These are your 14 tiles')).toBeVisible();
    await page.getByRole('button', { name: 'Got it' }).click();
    await expect(page.getByText('Pick a tile to discard')).toBeVisible();
    await page.getByTestId('own-hand-tile').first().click();
    await expect(page.getByText('Lesson complete!')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Done' }).click();

    // Return to the lobby via the post-completion prompt's "Back to
    // lobby" affordance (a soft `router.dismissTo('/')` — see
    // `CompletionPrompt.onLeaveToLobby` in TutorialOverlay.tsx).
    // Crucially NOT `page.goto('/')`: a hard reload would unmount
    // DiceCeremony (root layout) and wipe the stale local state the
    // regression depends on.
    await expect(page.getByLabel('Back to lobby')).toBeVisible();
    await page.getByLabel('Back to lobby').click();
    await expect(page.getByLabel('Replay 01 Basics: a guided hand')).toBeVisible();
    await page.getByLabel('Replay 01 Basics: a guided hand').click();

    // The dice modal must re-open on replay. Pre-fix, the stale
    // in-memory `dismissedSeed` (5, pinned during the first run)
    // matched the lesson seed and gated the modal closed.
    await expect(page.getByText('Opening rolls')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByText('Opening dice')).toBeVisible();
  });

  test('skip mid-lesson does not mark complete', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();
    await page.getByLabel('Start 01 Basics: a guided hand').click();

    // Step through dice → welcome → your-hand, then skip.
    await expect(page.getByText('Opening dice')).toBeVisible();
    await page.getByRole('button', { name: 'Got it' }).click();
    await expect(page.getByText('Welcome to mahjong')).toBeVisible();
    await page.getByRole('button', { name: 'Got it' }).click();
    await expect(page.getByText('These are your 14 tiles')).toBeVisible();
    await expect(page.getByText('Opening rolls')).toBeHidden();

    // Skip from step 2.
    await page.getByRole('button', { name: 'Skip lesson' }).click();
    await expect(page.getByText('These are your 14 tiles')).toBeHidden();
    expect(await botKinds(page)).toEqual(DEFAULT_BOTS);
    // The hand goes on where it was, without a second look at the dice, which
    // would close by themselves if this waited for them to go.
    expect(await page.getByText('Opening rolls').count()).toBe(0);

    // tutorialsCompleted stays empty.
    const completed = await page.evaluate(() => {
      const raw = localStorage.getItem('mj.settings.v1');
      if (!raw) return null;
      try {
        const s = JSON.parse(raw) as { tutorialsCompleted?: string[] };
        return s.tutorialsCompleted ?? null;
      } catch {
        return null;
      }
    });
    // The settings key may not exist yet (first run); either way,
    // 'basics' must NOT be in there.
    expect(completed ?? []).not.toContain('basics');
  });

  test('after basics completion, lobby card advances to the next lesson', async ({ page }) => {
    // Pre-mark only basics complete so the next lesson in
    // `LESSON_ORDER` (safety) becomes the card's CTA.
    await page.addInitScript(() => {
      localStorage.setItem(
        'mj.settings.v1',
        JSON.stringify({
          felt: 'sage',
          tileBack: 'cream',
          animations: true,
          sound: false,
          discardHint: false,
          botSkills: ['heuristic', 'simple', 'passive'],
          autoRecordReplays: false,
          replayQuota: 50,
          tutorialsCompleted: ['basics'],
        }),
      );
    });

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();

    // Both rows render; basics shows ✓ via its accessibilityLabel
    // ("Replay …"), and "Reading the table" stays "Start …".
    await expect(page.getByLabel('Replay 01 Basics: a guided hand')).toBeVisible();
    await expect(page.getByLabel('Start 03 Reading the table')).toBeVisible();
  });

  test('once every lesson is complete, every row shows the Replay label', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        'mj.settings.v1',
        JSON.stringify({
          felt: 'sage',
          tileBack: 'cream',
          animations: true,
          sound: false,
          discardHint: false,
          botSkills: ['heuristic', 'simple', 'passive'],
          autoRecordReplays: false,
          replayQuota: 50,
          tutorialsCompleted: [
            'basics',
            'ron',
            'safety',
            'claims',
            'peng',
            'robbing-kong',
            'open-gang-claim',
            'promoted-gang',
            'win',
            'hidden-gang',
            'drawn-game',
            'wait-shapes',
          ],
        }),
      );
    });

    await page.goto('/');
    await expect(page.getByLabel('Replay 01 Basics: a guided hand')).toBeVisible();
    await expect(page.getByLabel('Replay 02 Winning off a discard')).toBeVisible();
    await expect(page.getByLabel('Replay 03 Reading the table')).toBeVisible();
    await expect(page.getByLabel('Replay 04 Claiming a chi')).toBeVisible();
    await expect(page.getByLabel('Replay 06 Claiming a peng')).toBeVisible();
    await expect(page.getByLabel('Replay 07 Robbing the kong')).toBeVisible();
    await expect(page.getByLabel('Replay 08 Claiming an open gang')).toBeVisible();
    await expect(page.getByLabel('Replay 09 Promoting a gang')).toBeVisible();
    await expect(page.getByLabel('Replay 05 Winning a hand')).toBeVisible();
    await expect(page.getByLabel('Replay 10 Concealed gang')).toBeVisible();
    await expect(page.getByLabel('Replay 11 Drawn game')).toBeVisible();
    await expect(page.getByLabel('Replay 12 Wait shapes')).toBeVisible();
  });

  test('"Tutorial" row appears in the in-match menu once basics is complete', async ({ page }) => {
    await page.addInitScript(() => {
      const w = globalThis as { __MAHJONG_TEST_SEED__?: number };
      w.__MAHJONG_TEST_SEED__ = 5;
      // Pre-mark basics + ron so the next-lesson cursor advances to
      // safety. The "Tutorial" menu row tracks whichever lesson the
      // user hasn't done yet; the ron row would otherwise show here
      // and the safety-targeted assertions below would fail.
      localStorage.setItem(
        'mj.settings.v1',
        JSON.stringify({
          felt: 'sage',
          tileBack: 'cream',
          animations: true,
          sound: false,
          discardHint: false,
          botSkills: ['heuristic', 'simple', 'passive'],
          autoRecordReplays: false,
          replayQuota: 50,
          tutorialsCompleted: ['basics', 'ron'],
        }),
      );
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await page.getByRole('button', { name: 'Start match' }).click();
    await page.getByTestId('own-hand-tile').first().waitFor();

    // Menu now shows "Tutorial: <next lesson>" (Reading the table,
    // since basics + ron are already complete).
    await page.getByLabel('Open menu').first().click();
    await expect(page.getByLabel('Tutorial: Reading the table')).toBeVisible();

    await page.getByLabel('Tutorial: Reading the table').click();
    // Launching a tutorial during a live match asks for confirmation first,
    // and hides the menu so duplicate controls do not remain behind the modal.
    await expect(page.getByTestId('confirm-leave-match-modal')).toBeVisible();
    await expect(page.getByLabel('Tutorial: Reading the table')).toHaveCount(0);
    await page.getByRole('button', { name: 'Leave match' }).click();
    await expect(page.getByTestId('confirm-leave-match-modal')).toBeHidden();
    await expect(page.getByText('Reading the table')).toBeVisible();
  });
});
