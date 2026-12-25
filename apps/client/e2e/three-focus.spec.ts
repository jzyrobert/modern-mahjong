import { expect, test } from './_helpers';
import { endHandInDraw, focusRingShown, readTable, scriptPengOffer } from './_helpers-focus';
import { setupThreeTableHooks, startSolo, waitForDealSettled } from './_helpers-three-table';

/** Where a keyboard or screen-reader player's focus goes on the 3D table. */

setupThreeTableHooks();

test('a claim key works from anywhere on the table, but not behind a dialog', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await scriptPengOffer(page);
  await startSolo(page, []);
  await waitForDealSettled(page);
  const tile = page.getByTestId('own-hand-tile').first();
  await tile.focus();
  await page.keyboard.press('Enter');
  const claimBar = page.getByTestId('claim-bar');
  await expect(claimBar.getByRole('button', { name: 'Peng' })).toBeVisible({ timeout: 20_000 });

  await page.keyboard.press('?');
  const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(shortcuts.getByText('X', { exact: true })).toBeVisible();
  await page.keyboard.press('x');
  await page.keyboard.press('Escape');
  await expect(shortcuts).toBeHidden();
  expect(await readTable(page)).toEqual({ called: 0, discarder: 1 });

  // The next bot plays on, and may offer something of its own.
  await page.keyboard.press('x');
  await expect.poll(async () => (await readTable(page)).discarder).not.toBe(1);
  expect((await readTable(page)).called).toBe(0);
});

test('the result card takes focus, and the table behind it leaves the tab order', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await startSolo(page, []);
  await waitForDealSettled(page);
  const card = page.getByRole('region', { name: /^Drawn game/ });
  const handTile = page.getByTestId('own-hand-tile').first();

  await handTile.focus();
  await endHandInDraw(page);
  await expect(card).toBeFocused();
  expect(await focusRingShown(page)).toBe(false);
  // Backwards from the card is the page's edge or its other chrome, not the table.
  await page.keyboard.press('Shift+Tab');
  expect(
    await page.evaluate(() => document.activeElement?.closest('[data-testid="table-3d"]') ?? null),
  ).toBeNull();
});

test('a result that lands behind an open dialog takes focus when the dialog closes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await startSolo(page, []);
  await waitForDealSettled(page);
  await page.getByRole('button', { name: 'Open menu' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Close menu' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  const close = page.getByRole('dialog', { name: 'Settings' }).getByRole('button', {
    name: 'Close',
    exact: true,
  });
  await expect(close).toBeFocused();
  await endHandInDraw(page);
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: /^Drawn game/ })).toBeFocused();
});
