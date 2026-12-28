import { faceKey, generatePatternQuiz, generateTacticalPuzzle } from '@mahjong/game-logic';
import { tileName } from '../src/i18n/tiles';
import { expect, pinPuzzleDate, test } from './_helpers';

const day = '2026-12-27';

test('daily progress stays separate from practice, including after retry, a sweep and reload', async ({
  page,
}) => {
  await pinPuzzleDate(page, day);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/puzzle');
  const daily = page.getByTestId('puzzle-section-daily');
  const proceed = page.getByTestId('puzzle-daily-next');
  const result = page.getByTestId('puzzle-result');
  await expect(daily).toHaveAttribute('aria-checked', 'true');
  await expect(daily).toContainText('0 / 4');

  const hand = generateTacticalPuzzle(`${day}:discard`, { kind: 'best-discard' });
  const optimal = hand.optimalTiles.map(faceKey);
  const incorrect = hand.hand.find((tile) => !optimal.includes(faceKey(tile)))!;
  const discard = (name: string) =>
    page
      .getByTestId('puzzle-hand')
      .getByRole('button', { name: `Discard ${name}`, exact: true })
      .first();
  await discard(tileName(incorrect, 'en')).click();
  await expect(proceed).toHaveText('Try again');
  await proceed.click();
  await expect(result).toHaveCount(0);
  await expect(daily).toContainText('0 / 4');
  await expect(page.getByRole('group', { name: /Best Discard/ })).toBeFocused();
  await discard(tileName(hand.optimalTiles[0]!, 'en')).click();
  await expect(daily).toContainText('1 / 4');
  await expect(proceed).toHaveText('Next daily challenge');
  await proceed.click();
  await expect(page.getByTestId('puzzle-mode-daily-waits')).toHaveAttribute('aria-checked', 'true');

  const waits = generateTacticalPuzzle(`${day}:waits`, { kind: 'find-waits' });
  for (const tile of waits.waits) {
    await page.getByRole('checkbox', { name: `Wait ${tileName(tile, 'en')}`, exact: true }).click();
  }
  await page.getByTestId('puzzle-check-waits').click();
  await expect(daily).toContainText('2 / 4');
  await proceed.click();
  const claim = generateTacticalPuzzle(`${day}:claim`, { kind: 'claim-or-pass' });
  await page.getByTestId(`puzzle-claim-${claim.optimalClaim.kind}`).click();
  await expect(daily).toContainText('3 / 4');
  await proceed.click();
  const quiz = generatePatternQuiz(`${day}:score`);
  await page.getByTestId(`score-quiz-choice-${quiz.correctFaan}`).click();
  await expect(daily).toContainText('4 / 4');
  await expect(proceed).toHaveCount(0);
  await expect(page.getByTestId('puzzle-daily-sweep')).toBeVisible();
  await page.getByRole('button', { name: 'Next random puzzle' }).click();
  await expect(page.getByTestId('puzzle-title')).toHaveText('Random Practice');
  await expect(page.getByTestId('puzzle-mode-practice-score')).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(result).toHaveCount(0);
  await expect(page.getByTestId('puzzle-share-daily')).toHaveCount(0);
  await page.getByTestId('score-quiz-choices').getByRole('button').first().click();
  await expect(result).toBeVisible();
  await expect(daily).toContainText('4 / 4');
  // Re-selecting the current practice must not silently discard an answer.
  await page.getByTestId('puzzle-mode-practice-score').click();
  await expect(result).toBeVisible();
  await result.getByRole('button', { name: 'Next random puzzle' }).click();
  await expect(result).toHaveCount(0);
  await page.reload();
  await expect(daily).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('puzzle-daily-sweep')).toBeVisible();
});

test('one set of choices follows the active section and the keyboard', async ({ page }) => {
  await pinPuzzleDate(page, day);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/puzzle?mode=random-waits');
  const header = page.getByRole('banner');
  const choices = page.getByRole('region', { name: 'Choose a challenge' });
  const practice = choices.getByTestId('puzzle-section-practice');
  const daily = choices.getByTestId('puzzle-section-daily');
  const drills = choices.getByTestId('puzzle-mode-skill-drills');
  await expect(header.getByTestId('puzzle-title')).toHaveText('Random Practice');
  await expect(header.getByTestId('puzzle-streak')).toBeVisible();
  await expect(header.getByTestId('puzzle-best')).toBeVisible();
  await expect(header.getByRole('radiogroup')).toHaveCount(0);
  await expect(practice).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('puzzle-mode-random-waits')).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(page.getByTestId('puzzle-mode-daily-waits')).toHaveCount(0);
  await expect(
    choices.getByRole('radiogroup', { name: 'Practice challenges' }).getByRole('radio'),
  ).toHaveCount(4);
  await practice.focus();
  await page.keyboard.press('ArrowRight');
  await expect(drills).toBeFocused();
  await expect(choices.getByRole('radiogroup')).toHaveCount(1);
  await expect(page.getByRole('main').getByTestId('drill-category-picker')).toBeVisible();
  await expect(page.getByTestId('puzzle-mode-random-waits')).toHaveCount(0);
  await page.keyboard.press('Home');
  await expect(daily).toBeFocused();
  const waits = page.getByTestId('puzzle-mode-daily-waits');
  await expect(waits).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Tab');
  await expect(waits).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  const first = page.getByTestId('puzzle-mode-daily-discard');
  await expect(first).toBeFocused();
  await expect(first).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('main').getByTestId('puzzle-hand').getByRole('button')).toHaveCount(
    14,
  );
  await page.setViewportSize({ width: 740, height: 360 });
  await expect(page.getByTestId('puzzle-hand')).toBeInViewport({ ratio: 0.98 });
  for (const control of [practice, daily, drills, first, waits]) {
    await expect(control).toBeInViewport({ ratio: 0.98 });
    await expect(control).toHaveCSS('min-height', /^(44|48)px$/);
  }
  // Long score breakdowns should not scroll the section controls away.
  await page.getByTestId('puzzle-mode-daily-score').click();
  await page.getByTestId('score-quiz-choices').getByRole('button').first().click();
  const verdict = page.getByTestId('puzzle-verdict');
  await expect(verdict).toBeFocused();
  await expect(verdict).toBeInViewport({ ratio: 0.99 });
  await page.getByTestId('puzzle-open-calculator').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('puzzle-open-calculator')).toBeInViewport({ ratio: 0.99 });
  for (const control of [practice, daily, drills, first, waits]) {
    await expect(control).toBeInViewport({ ratio: 0.98 });
  }
  await page.getByTestId('puzzle-open-calculator').click();
  await page.getByTestId('calculator-back-button').click();
  await expect(verdict).toBeFocused();
  await expect(verdict).toBeInViewport({ ratio: 0.99 });
  await first.click();
  await expect(page.locator('#puzzle-question')).toBeInViewport({ ratio: 0.98 });
  await expect(page.getByTestId('puzzle-result')).toHaveCount(0);

  await page.goto('/tiles');
  const lookup = page.getByTestId('lookup-mode');
  const pocket = page.getByTestId('pocket-mode');
  await lookup.focus();
  await page.keyboard.press('ArrowRight');
  await expect(pocket).toBeFocused();
  await expect(pocket).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(lookup).toBeFocused();
  await expect(lookup).toHaveAttribute('aria-checked', 'true');
});
