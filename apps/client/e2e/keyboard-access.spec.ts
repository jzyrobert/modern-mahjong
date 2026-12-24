import type { Page } from '@playwright/test';
import { expect, test } from './_helpers';

/**
 * Keyboard and screen-reader behaviour React Native Web leaves out: Space on
 * switches, radios and tabs, and control state that only `aria-*` props carry.
 */

async function pressSpaceOn(page: Page, testId: string): Promise<void> {
  await page.getByTestId(testId).focus();
  await page.keyboard.press('Space');
}

test('Space presses switches, radios and tabs, and their state reaches the page', async ({
  page,
}) => {
  await page.goto('/calculator');
  const extended = page.getByTestId('calculator-toggle-extended');
  await expect(extended).toHaveAttribute('aria-checked', 'false');
  await pressSpaceOn(page, 'calculator-toggle-extended');
  await expect(extended).toHaveAttribute('aria-checked', 'true');
  await pressSpaceOn(page, 'calculator-toggle-extended');
  await expect(extended).toHaveAttribute('aria-checked', 'false');

  const ron = page.getByTestId('calculator-win-ron');
  await expect(ron).toHaveAttribute('aria-checked', 'false');
  await pressSpaceOn(page, 'calculator-win-ron');
  await expect(ron).toHaveAttribute('aria-checked', 'true');

  await page.goto('/replays');
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Local');
  await pressSpaceOn(page, 'replays-tab-community');
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Community');
});
