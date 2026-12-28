import { expect, test } from './_helpers';

/**
 * A palette tap rewrites the notation field from the parsed hand, so it must
 * not be possible while the typed text is not a hand yet.
 */
test('the tile palette adds to the typed hand and waits while the text is unfinished', async ({
  page,
}) => {
  await page.goto('/calculator');
  const notation = page.getByTestId('calculator-notation-input');
  const nineOfCharacters = page.getByRole('button', { name: 'Add 9 man' });

  await notation.fill('');
  await nineOfCharacters.click();
  await expect(notation).toHaveValue('9m');

  await notation.fill('123m 456p 78');
  await expect(nineOfCharacters).toBeDisabled();
  await nineOfCharacters.click({ force: true });
  await expect(notation).toHaveValue('123m 456p 78');

  await notation.fill('123m 456p 78s');
  await nineOfCharacters.click();
  await expect(notation).toHaveValue('1239m456p78s');
});

test('shows accurate discard ukeire, alternate wait interpretations, invalid-state guards, and copy fallback', async ({
  page,
}) => {
  // 1. Discard ranking matches live ukeire (no bogus uncomputed 0 tiles).
  await page.goto('/calculator?h=12789m377p55667sE');
  const discardMode = page.getByTestId('calculator-mode-discard');
  await expect(discardMode).toBeVisible({ timeout: 15_000 });
  const discardButtons = discardMode.locator('[data-testid^="calculator-discard-option-"]');
  await expect(discardButtons).toHaveCount(5);
  const discardText = await discardMode.textContent();
  expect(discardText).not.toContain('0 tiles');
  await expect(discardButtons.nth(2)).toContainText('47 tiles');
  await expect(discardButtons.nth(3)).toContainText('45 tiles');

  // An edit starts with the top recommendation, even if the old selection
  // is an alternative in the new hand. The exposed kong exhausts 9m.
  const input = page.getByTestId('calculator-notation-input');
  await input.fill('[9999m]78m123p456sEE1s');
  await expect(page.getByTestId('calculator-exhausted')).toContainText('0 unseen');
  await discardButtons.nth(1).click();
  await expect(discardButtons.nth(1)).toHaveAttribute('aria-checked', 'true');
  await input.fill('[9999m]78m123p456sEEW');
  await expect(discardButtons.first()).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('calculator-exhausted')).toContainText('0 unseen');

  // 2. Ambiguous single-wait hand shows both primary and alternate readings.
  await page.goto('/calculator?h=123m456m789m222m5m');
  const waitingMode = page.getByTestId('calculator-mode-waiting');
  await expect(waitingMode).toBeVisible({ timeout: 15_000 });
  await expect(waitingMode.getByText('嵌張 Middle')).toBeVisible();
  await expect(page.getByTestId('calculator-wait-shape-alt')).toContainText('單釣 Single');

  // 3. Invalid notation disables copy actions and explains why the palette is disabled.
  await page.getByTestId('calculator-notation-input').fill('99z invalid');
  await expect(page.getByTestId('calculator-error')).toBeVisible();
  await expect(page.getByTestId('calculator-copy-link')).toBeDisabled();
  await expect(page.getByTestId('calculator-copy-notation')).toBeDisabled();
  await expect(page.getByTestId('calculator-palette-hint')).toContainText(
    'Fix or clear the notation error',
  );
  await expect(page.getByTestId('calculator-hand')).not.toContainText('Tap tiles below');

  // 4. Full 14-tile hand explains why the palette is disabled.
  await page.getByTestId('calculator-preset-full-flush').click();
  await expect(page.getByTestId('calculator-palette-hint')).toContainText('Hand is full (14/14)');

  // 5. Clipboard failure surfaces an honest error and manual selectable text.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error('denied')) },
    });
  });
  const copyLink = page.getByTestId('calculator-copy-link');
  await copyLink.click();
  await expect(copyLink).toContainText('Copy failed');
  await expect(copyLink).not.toContainText(/copied/i);
  await expect(page.getByTestId('calculator-copy-manual')).toContainText('/calculator?h=');
  await page.getByTestId('calculator-clear').click();
  await expect(page.getByTestId('calculator-copy-manual')).toHaveCount(0);
});

test('phone shortcuts follow the live hand and keep the result alongside the palette on a wide screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/calculator');
  const byId = (id: string) => page.getByTestId(`calculator-${id}`);
  await expect(page.getByRole('navigation', { name: 'Hand Calculator' })).toBeVisible();
  await byId('preset-discard').click();
  await expect(byId('mode-discard')).toBeVisible();
  for (const [id, section] of [
    ['result', 'result'],
    ['tiles', 'palette'],
    ['rules', 'rules'],
    ['hand', 'notation-input'],
  ] as const) {
    const jump = byId(`jump-${id}`);
    await expect(jump).toBeInViewport({ ratio: 1 });
    await jump.click();
    await expect(byId(section)).toBeInViewport();
    await expect
      .poll(() => byId(section).evaluate((e) => e.getBoundingClientRect().top))
      .toBeGreaterThanOrEqual(0);
    await expect(
      page.getByRole('region', { name: await jump.innerText(), exact: true }),
    ).toBeFocused();
    await expect
      .poll(() => byId(section).evaluate((e) => document.activeElement?.contains(e)))
      .toBe(true);
    if (id === 'rules') {
      for (const group of ['seat-wind', 'round-wind']) {
        const north = byId(`${group}-N`);
        await expect(north).toBeInViewport({ ratio: 0.99 });
        await north.click();
        await expect(north).toHaveAttribute('aria-checked', 'true');
      }
    }
  }
  await byId('preset-waiting').click();
  await byId('jump-result').focus();
  await page.keyboard.press('Enter');
  await expect(byId('mode-waiting')).toBeInViewport();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(byId('jump-result')).toHaveCount(0);
  await expect(byId('mode-waiting')).toBeVisible();
  const hand = await byId('hand').boundingBox();
  const palette = await byId('palette').boundingBox();
  expect(palette!.x).toBeGreaterThan(hand!.x + hand!.width);
  expect(palette!.x + palette!.width).toBeLessThanOrEqual(1024);
  await byId('tile-reference').click();
  await expect(page.getByTestId('face-m1')).toBeVisible();
});
