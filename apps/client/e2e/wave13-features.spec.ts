import { expect, test } from '@playwright/test';

/**
 * Targeted Playwright regression coverage for Wave 13 UI / tutorial
 * residual fixes (PR #503):
 *   1. `phone-small` (360×640) `basics-4` ("Now watch the bots"): when
 *      the bottom tutorial strip is active, the `TurnChip` container is
 *      cleanly suppressed (`opacity: 0`) so its rounded cap never peeks
 *      above the strip.
 *   2. `phone-landscape` (667×375) `basics-4`: the tight side-docked
 *      card fits all lines without vertical clipping or a scroll cue and
 *      stays completely inside the viewport.
 */

interface TutorialLayoutHook {
  __MAHJONG_TEST_TUTORIAL_LAYOUT__?: {
    placement?: { kind?: string };
    revealed?: boolean;
  };
}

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

async function driveToBasics4(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();
  await page.evaluate(() => {
    const g = globalThis as { __MAHJONG_TEST_START_TUTORIAL__?: (id: string) => void };
    if (!g.__MAHJONG_TEST_START_TUTORIAL__) throw new Error('tutorial hook missing');
    g.__MAHJONG_TEST_START_TUTORIAL__('basics');
  });
  await expect(page.getByText('Opening dice')).toBeVisible({ timeout: 15_000 });
  for (const title of ['Welcome to mahjong', 'These are your 14 tiles', 'Pick a tile to discard']) {
    await page.getByTestId('tutorial-next').click();
    await expect(page.getByText(title)).toBeVisible({ timeout: 15_000 });
  }
  // Click the rightmost hand tile (`.last()`) so the left-docked "Pick a tile
  // to discard" card on compact landscape viewports (667×375) never intercepts it.
  await expect(page.getByTestId('own-hand-tile').last()).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('own-hand-tile').last().click();
  await expect(page.getByText('Now watch the bots')).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(
      () =>
        page.evaluate(
          () => (globalThis as TutorialLayoutHook).__MAHJONG_TEST_TUTORIAL_LAYOUT__?.revealed,
        ),
      {
        timeout: 15_000,
      },
    )
    .toBe(true);
}

test.describe('Wave 13 phone-small tutorial strip hides TurnChip', () => {
  test.use({ viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true });
  test.setTimeout(90_000);

  test('phone-small (360×640) basics-4 bottom strip suppresses TurnChip opacity to 0', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await driveToBasics4(page);

    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (globalThis as TutorialLayoutHook).__MAHJONG_TEST_TUTORIAL_LAYOUT__?.placement?.kind,
        ),
      )
      .toBe('strip');

    // `Table3DShell` hides the wrapper around `[data-testid="turn-chip"]` with `opacity: 0`
    // whenever `tutorialBottomStrip` is active so the pill cap never peeks above the strip.
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const chip = document.querySelector<HTMLElement>('[data-testid="turn-chip"]');
          if (!chip) return null;
          let cur: HTMLElement | null = chip;
          while (cur) {
            if (Number.parseFloat(getComputedStyle(cur).opacity) === 0) return 0;
            cur = cur.parentElement;
          }
          return 1;
        }),
      )
      .toBe(0);

    expect(errors).toEqual([]);
  });
});

test.describe('Wave 13 phone-landscape basics-4 tight card fits without clipping', () => {
  test.use({ viewport: { width: 667, height: 375 }, isMobile: true, hasTouch: true });
  test.setTimeout(90_000);

  test('phone-landscape (667×375) basics-4 tight card renders all lines cleanly in viewport', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));

    await driveToBasics4(page);

    const card = await page.getByTestId('tutorial-card').boundingBox();
    expect(card).not.toBeNull();
    expect(card!.x).toBeGreaterThanOrEqual(0);
    expect(card!.y).toBeGreaterThanOrEqual(0);
    expect(card!.x + card!.width).toBeLessThanOrEqual(667 + 1);
    expect(card!.y + card!.height).toBeLessThanOrEqual(375 + 1);

    const bodyState = await page.evaluate(() => {
      const body = document.querySelector('[data-testid="tutorial-body"]');
      const scroll = body?.firstElementChild as HTMLElement | null;
      const text = scroll?.querySelector<HTMLElement>('div[dir="auto"]') ?? null;
      if (!scroll || !text) return null;
      const lh = Number.parseFloat(getComputedStyle(text).lineHeight);
      return {
        visible: Math.floor((scroll.clientHeight + 0.5) / lh),
        total: Math.round(scroll.scrollHeight / lh),
        overflow: document.querySelector('[data-testid="tutorial-body-more"]') !== null,
      };
    });

    expect(bodyState).not.toBeNull();
    expect(bodyState!.overflow).toBe(false);
    expect(bodyState!.visible).toBeGreaterThanOrEqual(bodyState!.total);
    expect(errors).toEqual([]);
  });
});
