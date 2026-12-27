import { expect, test } from './_helpers';

// The match `TopBar` collapses Settings / Game log / Tile
// reference / Scoring rules / Leave into a single ☰ menu button so
// the row fits on a 320 px iPhone SE without flex-wrap clipping.
// Tapping ☰ opens the menu bottom sheet; the entries are reachable
// as tappable rows. This test locks in the menu's existence + each
// entry's role / accessibility-label.
test.describe('Match menu sheet', () => {
  test('☰ menu surfaces Settings, Game log, Tile reference, Scoring rules, Leave', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 412, height: 906 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Play vs bots' }).click();
    await page.getByRole('button', { name: 'Start match' }).click();
    // Sleep through the dice ceremony auto-dismiss.
    await page.waitForTimeout(4500);

    const open = page.getByLabel('Open menu');
    await expect(open).toBeVisible();
    await open.click();

    const heading = page.getByText('Menu', { exact: true });
    await expect(heading).toBeVisible();
    // Sheet anchors to the bottom of the viewport.
    const sheet = page.getByRole('dialog', { name: 'Menu' }).getByTestId('dialog-card');
    await expect
      .poll(async () => {
        const box = await sheet.boundingBox();
        return box && Math.round(box.y + box.height);
      })
      .toBe(906);
    expect((await sheet.boundingBox())!.y).toBeGreaterThan(200);

    // The five expected entries are present + tappable.
    for (const label of [
      'Settings',
      'Game log',
      'Tile reference',
      'Scoring rules',
      'Leave match',
    ]) {
      await expect(page.getByRole('button', { name: label })).toBeVisible();
    }

    // Tapping a row closes the menu and opens the downstream
    // surface. Verify with Settings.
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(heading).toBeHidden({ timeout: 5_000 });
    await expect(page.getByText('Settings', { exact: true }).first()).toBeVisible();
  });
});
