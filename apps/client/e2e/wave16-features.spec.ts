import { expect, hermeticTest as test } from './_helpers';

/**
 * End-to-end coverage for Wave 16 features (PR #514):
 *   1. Multi-Hand Replay Match Breakdown (`ReplayAnalysisPanel`):
 *      seeds the deterministic 2-hand replay fixture (`seed: 5, hands: 2`),
 *      opens `/replays/replay-fixture-5` → Review, verifies
 *      `replay-match-breakdown` renders both Hand 1 & Hand 2 accuracy chips,
 *      jumps to Hand 2, switches to seat 2 (`Kwok Fai`, `simple` bot), and
 *      verifies clicking `replay-biggest-turning-point` jumps cleanly with
 *      zero console/page errors.
 *   2. Desktop Tutorial Soft Keep-Outs (`1440×900`, 3D renderer):
 *      runs `basics-1` ("Welcome to mahjong") and `basics-4` ("Now watch
 *      the bots"), verifying wall-run / dealer-chip soft keep-outs publish
 *      after `riverBlock` (`keepOutSoft.length >= 2`), zero card clipping,
 *      card inside viewport, and zero console/page errors.
 */

interface TutorialLayoutHook {
  __MAHJONG_TEST_TUTORIAL_LAYOUT__?: {
    placement?: { kind?: string };
    keepOutSoft?: ReadonlyArray<ReadonlyArray<unknown>>;
    revealed?: boolean;
  };
}

test.describe('Wave 16 multi-hand replay match breakdown', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const g = globalThis as { __MAHJONG_TEST_RENDERER__?: 'classic' | '3d' };
      g.__MAHJONG_TEST_RENDERER__ = 'classic';
      try {
        if (!sessionStorage.getItem('mj.e2e.w16.cleared')) {
          for (let i = localStorage.length - 1; i >= 0; i--) {
            const k = localStorage.key(i);
            if (k?.startsWith('mj.replay.v1.')) localStorage.removeItem(k);
          }
          sessionStorage.setItem('mj.e2e.w16.cleared', '1');
        }
      } catch {
        /* private mode */
      }
    });
  });

  test('2-hand replay shows match breakdown, per-hand chips & biggest turning point jump', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    // Seed deterministic 2-hand replay fixture via the library's test hatch.
    await page.goto('/replays');
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => {
      const build = (
        globalThis as {
          __MAHJONG_TEST_REPLAY_FIXTURE__?: (o: Record<string, unknown>) => string;
        }
      ).__MAHJONG_TEST_REPLAY_FIXTURE__;
      if (!build) throw new Error('replay fixture hatch missing');
      build({ seed: 5, hands: 2 });
    });

    await page.goto('/replays/replay-fixture-5');
    await expect(page.getByLabel('Replay timeline')).toBeVisible({ timeout: 15_000 });

    // Open Review sheet and verify multi-hand Match Breakdown renders both hand chips.
    await page.getByTestId('replay-review').click();
    const panel = page.getByTestId('replay-analysis-panel');
    await expect(panel).toBeVisible();

    const breakdown = page.getByTestId('replay-match-breakdown');
    await expect(breakdown).toBeVisible();

    const hand1Btn = breakdown.getByRole('button', { name: /^Hand 1 · \d+%$/ });
    const hand2Btn = breakdown.getByRole('button', { name: /^Hand 2 · \d+%$/ });
    await expect(hand1Btn).toBeVisible();
    await expect(hand2Btn).toBeVisible();

    // Jump to Hand 2 cleanly via its accuracy chip.
    await hand2Btn.click();

    // Switch to seat 2 (`Kwok Fai`, `simple` bot) so a turning point is guaranteed,
    // then click `replay-biggest-turning-point` to verify seeking works cleanly.
    await panel.getByRole('radio', { name: 'Kwok Fai' }).click();
    await expect(breakdown).toBeVisible();
    const turningPoint = page.getByTestId('replay-biggest-turning-point');
    await expect(turningPoint).toBeVisible();
    await turningPoint.click();

    await page.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe('Wave 16 desktop tutorial soft keep-outs (1440×900)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.setTimeout(90_000);

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const g = globalThis as {
        __MAHJONG_TEST_RENDERER__?: 'classic' | '3d';
        __MAHJONG_TEST_SEED__?: number;
        __MAHJONG_TEST_BOT_PACE_MS__?: number;
        __MAHJONG_TEST_BOT_CLAIM_DELAY_MS__?: number;
      };
      g.__MAHJONG_TEST_RENDERER__ = '3d';
      g.__MAHJONG_TEST_SEED__ = 5;
      g.__MAHJONG_TEST_BOT_PACE_MS__ = 60_000;
      g.__MAHJONG_TEST_BOT_CLAIM_DELAY_MS__ = 0;
    });
  });

  test('desktop basics-1 and basics-4 render with soft keep-outs, zero clipping & zero errors', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();
    await page.evaluate(() => {
      const g = globalThis as { __MAHJONG_TEST_START_TUTORIAL__?: (id: string) => void };
      if (!g.__MAHJONG_TEST_START_TUTORIAL__) throw new Error('tutorial hook missing');
      g.__MAHJONG_TEST_START_TUTORIAL__('basics');
    });

    const assertCardClean = async () => {
      await expect
        .poll(
          () =>
            page.evaluate(
              () => (globalThis as TutorialLayoutHook).__MAHJONG_TEST_TUTORIAL_LAYOUT__?.revealed,
            ),
          { timeout: 15_000 },
        )
        .toBe(true);

      const card = await page.getByTestId('tutorial-card').boundingBox();
      expect(card).not.toBeNull();
      expect(card!.x).toBeGreaterThanOrEqual(0);
      expect(card!.y).toBeGreaterThanOrEqual(0);
      expect(card!.x + card!.width).toBeLessThanOrEqual(1440 + 1);
      expect(card!.y + card!.height).toBeLessThanOrEqual(900 + 1);

      const overflow = await page.evaluate(
        () => document.querySelector('[data-testid="tutorial-body-more"]') !== null,
      );
      expect(overflow).toBe(false);
    };

    // basics-0 -> basics-1 ("Welcome to mahjong", targetId === null):
    // riverBlock + badgeRects + sceneSoftBlocks all populate keepOutSoft.
    await expect(page.getByText('Opening dice')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('tutorial-next').click();
    await expect(page.getByText('Welcome to mahjong')).toBeVisible({ timeout: 15_000 });
    await assertCardClean();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (globalThis as TutorialLayoutHook).__MAHJONG_TEST_TUTORIAL_LAYOUT__?.keepOutSoft
              ?.length ?? 0,
        ),
      )
      .toBeGreaterThanOrEqual(2);

    // Advance through basics-2 & basics-3 -> basics-4 ("Now watch the bots")
    for (const title of ['These are your 14 tiles', 'Pick a tile to discard']) {
      await page.getByTestId('tutorial-next').click();
      await expect(page.getByText(title)).toBeVisible({ timeout: 15_000 });
    }
    await expect(page.getByTestId('own-hand-tile').first()).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('own-hand-tile').first().click();
    await expect(page.getByText('Now watch the bots')).toBeVisible({ timeout: 15_000 });
    await assertCardClean();

    // On basics-4 (`shared-discards`, `watchesOthers === true`), only the
    // trailing `sceneSoftBlocks` group is pushed — verify it publishes
    // multiple projected wall-run / dealer-chip rects (`flat().length >= 2`).
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (globalThis as TutorialLayoutHook).__MAHJONG_TEST_TUTORIAL_LAYOUT__?.keepOutSoft?.flat()
              .length ?? 0,
        ),
      )
      .toBeGreaterThanOrEqual(2);

    expect(errors).toEqual([]);
  });
});
