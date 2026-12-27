import type { Page } from '@playwright/test';
import { STEPS } from '../src/ui/learn/course';
import { FAMILIES, faceHint, faceName } from '../src/ui/learn/faces';
import { expect, test } from './_helpers';

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

async function expectTappable(page: Page, testId: string): Promise<void> {
  const locator = page.getByTestId(testId);
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, `Missing bounding box for ${testId}`).not.toBeNull();
  if (box) {
    expect(box.width, `${testId} width too small`).toBeGreaterThanOrEqual(36);
    expect(box.height, `${testId} height too small`).toBeGreaterThanOrEqual(36);
  }
}

test.describe('Learn Mahjong course & tile reference', () => {
  test('a quick Continue starts the next lesson at the top on a small phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/learn');
    const title = page.getByTestId('course-title');
    await expect(title).toHaveText(STEPS[0]!.title.en);
    const top = () => title.evaluate((el) => el.getBoundingClientRect().top);
    const start = await top();
    await page.getByTestId(`course-option-${STEPS[0]!.correct}`).click();
    await page.getByTestId('course-next').click();
    await expect(title).toHaveText(STEPS[1]!.title.en);
    await expect(title).toBeInViewport({ ratio: 1 });
    await expect.poll(top).toBe(start);
    await expect(page.getByTestId('course-progress')).toHaveAttribute('aria-valuenow', '1');
  });

  test('touch: lobby -> course feedback/retry, tile reference preserves position, reload persists progress', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();

    const learnCta = page.getByTestId('learn-mahjong');
    const tilesCta = page.getByTestId('tile-reference-link');
    await expect(learnCta).toBeVisible();
    await expect(tilesCta).toBeVisible();
    await expect(learnCta).toHaveAttribute('role', 'button');
    await expect(tilesCta).toHaveAttribute('role', 'button');

    await learnCta.click();
    await expect(page).toHaveURL(/\/learn/);
    await expectNoHorizontalOverflow(page);

    const step0 = STEPS[0]!;
    await expect(page.getByTestId('course-title')).toHaveText(step0.title.en);
    await expect(page.getByTestId('course-tiles')).toBeVisible();

    // Pick a wrong answer first, verify specific feedback and that Next stays disabled, then retry.
    const wrongIdx = step0.choices.findIndex((_, i) => i !== step0.correct);
    expect(wrongIdx).toBeGreaterThanOrEqual(0);
    await page.getByTestId(`course-option-${wrongIdx}`).click();
    await expect(page.getByTestId('course-feedback')).toContainText(
      step0.choices[wrongIdx]!.feedback.en,
    );
    await expect(page.getByTestId('course-next')).toBeDisabled();

    await page.getByTestId(`course-option-${step0.correct}`).click();
    await expect(page.getByTestId('course-next')).toBeEnabled();
    await expect(page.getByTestId('course-feedback')).toContainText(
      step0.choices[step0.correct]!.feedback.en,
    );

    await page.getByTestId('course-next').click();
    const step1 = STEPS[1]!;
    await expect(page.getByTestId('course-title')).toHaveText(step1.title.en);

    // Open tile reference mid-course and return — course step position must be preserved.
    await page.getByTestId('course-tiles').click();
    await expect(page).toHaveURL(/\/tiles/);
    await expect(page.getByTestId('tile-filter-all')).toBeVisible();

    await page.getByTestId('tiles-back').click();
    await expect(page).toHaveURL(/\/learn/);
    await expect(page.getByTestId('course-title')).toHaveText(step1.title.en);

    // Complete step 1 and advance to step 2, then reload to verify persisted progress.
    await page.getByTestId(`course-option-${step1.correct}`).click();
    await page.getByTestId('course-next').click();
    const step2 = STEPS[2]!;
    await expect(page.getByTestId('course-title')).toHaveText(step2.title.en);

    await page.reload();
    await expect(page.getByTestId('course-title')).toHaveText(step2.title.en);

    // Chapter menu lets the learner jump between steps.
    await page.getByTestId('course-chapters').click();
    await expect(page.getByTestId('course-step-0')).toBeVisible();
    await expect(page.getByTestId('course-step-2')).toBeVisible();
    await page.getByTestId('course-step-0').click();
    await expect(page.getByTestId('course-title')).toHaveText(step0.title.en);
  });

  test('desktop: fresh /learn completes all STEPS and launches guided basics with opening dice', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/learn');

    for (let i = 0; i < STEPS.length; i++) {
      const step = STEPS[i]!;
      await expect(page.getByTestId('course-title')).toHaveText(step.title.en);
      await expect(page.getByTestId('course-tiles')).toBeVisible();

      await page.getByTestId(`course-option-${step.correct}`).click();
      await expect(page.getByTestId('course-feedback')).toContainText(
        step.choices[step.correct]!.feedback.en,
      );

      await page.getByTestId('course-next').click();
    }

    const startHand = page.getByTestId('course-start-hand');
    await expect(startHand).toBeVisible();
    await startHand.click();

    await expect(page.getByText('Opening dice')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Got it' })).toBeVisible();
  });

  test('keyboard: the close-up of a tile opens on its Close button and hands focus back', async ({
    page,
  }) => {
    await page.goto('/tiles');
    const tile = page.getByTestId('face-m1');
    const close = page.getByTestId('face-close');
    await tile.press('Enter');
    await expect(close).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('face-detail')).toContainText(faceName('m2'));
    await page.keyboard.press('Enter');
    await expect(close).toHaveCount(0);
    await expect(tile).toBeFocused();

    // A tap beside the card closes it too; one on the card does not.
    await tile.click();
    await page.getByTestId('face-detail').getByText(faceName('m1')).click();
    await expect(close).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(close).toHaveCount(0);
  });

  test('touch: /tiles direct load verifies all 34 faces, detail nav/close, filters, lookups, layout, and back to lobby', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/tiles');

    await expect(page.getByTestId('tile-filter-all')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await expectTappable(page, 'tiles-back');
    await expectTappable(page, 'tile-filter-all');
    for (let i = 0; i < FAMILIES.length; i++) {
      await expectTappable(page, `tile-filter-${i}`);
    }

    // All 34 unique faces are rendered.
    const allFaces = FAMILIES.flatMap((f) => f.faces);
    expect(allFaces).toHaveLength(34);
    for (const face of allFaces) {
      await expect(page.getByTestId(`face-${face}`)).toBeVisible();
    }

    // The smallest supported screen still fits a suit in two centered rows.
    await page.setViewportSize({ width: 320, height: 568 });
    await expect
      .poll(async () =>
        page.locator('[data-testid^="face-m"]').evaluateAll((faces) => {
          const rows = new Map<number, DOMRect[]>();
          for (const face of faces) {
            const r = face.getBoundingClientRect();
            const row = rows.get(r.top) ?? [];
            row.push(r);
            rows.set(r.top, row);
          }
          return Array.from(rows.values(), (row) => [
            row.length,
            Math.round((row[0]!.left + row.at(-1)!.right) / 2),
          ]);
        }),
      )
      .toEqual([
        [5, 160],
        [4, 160],
      ]);
    await page.setViewportSize({ width: 360, height: 640 });

    // Select a tile, navigate next/prev, and close detail.
    await page.getByTestId('face-m1').click();
    const detail = page.getByTestId('face-detail');
    await expect(detail).toBeVisible();
    await expect(detail).toContainText(faceName('m1'));
    await expect(detail).toContainText(faceHint('m1'));

    await expectTappable(page, 'face-next');
    await expectTappable(page, 'face-prev');
    await expectTappable(page, 'face-close');

    await page.getByTestId('face-next').click();
    await expect(detail).toContainText(faceName('m2'));

    await page.getByTestId('face-prev').click();
    await expect(detail).toContainText(faceName('m1'));

    await page.getByTestId('face-close').click();
    await expect(detail).toBeHidden();

    // Filter to Winds (index 1) and look up East.
    const windsIndex = FAMILIES.findIndex((f) => f.id === 'winds');
    await page.getByTestId(`tile-filter-${windsIndex}`).click();
    for (const face of FAMILIES[windsIndex]!.faces) {
      await expect(page.getByTestId(`face-${face}`)).toBeVisible();
    }
    await expect(page.getByTestId('face-m1')).toBeHidden();
    await expect(page.getByTestId('face-s1')).toBeHidden();

    await page.getByTestId('face-E').click();
    await expect(detail).toContainText(faceName('E'));
    await expect(detail).toContainText(faceHint('E'));
    await page.getByTestId('face-close').click();

    // Filter to Dragons (index 2) and look up White.
    const dragonsIndex = FAMILIES.findIndex((f) => f.id === 'dragons');
    await page.getByTestId(`tile-filter-${dragonsIndex}`).click();
    await page.getByTestId('face-B').click();
    await expect(detail).toContainText(faceName('B'));
    await expect(detail).toContainText(faceHint('B'));
    await page.getByTestId('face-close').click();

    // Filter to Bamboo (index 3) and look up 1 Bamboo.
    const bambooIndex = FAMILIES.findIndex((f) => f.id === 'sou');
    await page.getByTestId(`tile-filter-${bambooIndex}`).click();
    await page.getByTestId('face-s1').click();
    await expect(detail).toContainText(faceName('s1'));
    await expect(detail).toContainText(faceHint('s1'));
    await page.getByTestId('face-close').click();

    // Reset filter to all and verify a face from another suit returns.
    await page.getByTestId('tile-filter-all').click();
    await expect(page.getByTestId('face-p1')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Return to lobby.
    await page.getByTestId('tiles-back').click();
    await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();
  });

  test('desktop: one-tap lobby reference access and supported direct URLs', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();

    const tilesLink = page.getByTestId('tile-reference-link');
    await expect(tilesLink).toBeVisible();
    await expect(tilesLink).toHaveAttribute('role', 'button');
    await tilesLink.click();

    await expect(page).toHaveURL(/\/tiles/);
    await expect(page.getByTestId('tile-filter-all')).toBeVisible();
    await expect(page.getByTestId('face-m1')).toBeVisible();

    await page.getByTestId('tiles-back').click();
    await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();

    // Direct /learn load and back to lobby.
    await page.goto('/learn');
    await expect(page.getByTestId('course-title')).toHaveText(STEPS[0]!.title.en);
    await expect(page.getByTestId('course-back')).toBeDisabled();
    await page.getByRole('button', { name: 'Back to Lobby' }).click();
    await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();
  });

  test('touch: /tiles pocket card fits all 34 faces in 360x640 when hidden, restores controls, and preserves lookup filter', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/tiles');

    await expect(page.getByTestId('lookup-mode')).toBeVisible();
    await expect(page.getByTestId('pocket-mode')).toBeVisible();

    // Set a filter in Lookup mode so we can verify it is preserved across mode toggles.
    const windsIndex = FAMILIES.findIndex((f) => f.id === 'winds');
    await page.getByTestId(`tile-filter-${windsIndex}`).click();
    await expect(page.getByTestId('face-E')).toBeVisible();
    await expect(page.getByTestId('face-m1')).toBeHidden();

    // Switch to Pocket card and hide controls.
    await page.getByTestId('pocket-mode').click();
    const pocketCard = page.getByTestId('pocket-card');
    await expect(pocketCard).toBeVisible();
    await expect(page.getByTestId('pocket-hide')).toBeVisible();

    await page.getByTestId('pocket-hide').click();
    await expect(page.getByTestId('lookup-mode')).toBeHidden();
    await expect(page.getByTestId('pocket-mode')).toBeHidden();
    await expect(page.getByTestId('pocket-hide')).toBeHidden();
    await expectNoHorizontalOverflow(page);

    // Every one of the 34 whole tile face boxes must fit within 360x640.
    const allFaces = FAMILIES.flatMap((f) => f.faces);
    expect(allFaces).toHaveLength(34);
    for (const face of allFaces) {
      const tile = page.getByTestId(`pocket-${face}`);
      await expect(tile).toBeVisible();
      const box = await tile.boundingBox();
      expect(box, `Missing bounding box for pocket-${face}`).not.toBeNull();
      if (box) {
        expect(box.x, `pocket-${face} clips left`).toBeGreaterThanOrEqual(0);
        expect(box.y, `pocket-${face} clips top`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `pocket-${face} clips right`).toBeLessThanOrEqual(360);
        expect(box.y + box.height, `pocket-${face} clips bottom`).toBeLessThanOrEqual(640);
      }
    }

    // Tapping the hidden card restores controls and access to Lookup with its filter intact.
    await pocketCard.click();
    await expect(page.getByTestId('lookup-mode')).toBeVisible();
    await expect(page.getByTestId('pocket-mode')).toBeVisible();

    await page.getByTestId('lookup-mode').click();
    await expect(page.getByTestId('face-E')).toBeVisible();
    await expect(page.getByTestId('face-m1')).toBeHidden();
  });

  test('landscape: 844x390 /learn -> course-tiles -> /tiles -> face-m7 -> back without fullscreen prompt overlap', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/learn');

    const fullscreenButton = page.getByRole('button', { name: 'Enter fullscreen' });

    await expect(page.getByTestId('course-title')).toHaveText(STEPS[0]!.title.en);
    await expect(fullscreenButton).toBeHidden();
    await expectNoHorizontalOverflow(page);

    const courseTiles = page.getByTestId('course-tiles');
    await expect(courseTiles).toBeVisible();
    await courseTiles.click();

    await expect(page).toHaveURL(/\/tiles/);
    await expect(page.getByTestId('tile-filter-all')).toBeVisible();
    await expect(fullscreenButton).toBeHidden();
    await expectNoHorizontalOverflow(page);

    // Open a tile detail modal in landscape and close it cleanly.
    await page.getByTestId('face-m7').click();
    const detail = page.getByTestId('face-detail');
    await expect(detail).toBeVisible();
    await expect(detail).toContainText(faceName('m7'));
    await page.getByTestId('face-close').click();
    await expect(detail).toBeHidden();

    const tilesBack = page.getByTestId('tiles-back');
    await expect(tilesBack).toBeVisible();
    await tilesBack.click();

    await expect(page).toHaveURL(/\/learn/);
    await expect(page.getByTestId('course-title')).toHaveText(STEPS[0]!.title.en);
    await expect(fullscreenButton).toBeHidden();
    await expectNoHorizontalOverflow(page);
  });
});
