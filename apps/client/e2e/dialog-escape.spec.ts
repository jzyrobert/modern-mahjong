import type { Locator, Page } from '@playwright/test';
import { expect, test } from './_helpers';

/** Each Escape press closes one dialog, the one in front, wherever the focus is. */

async function expectEscapeClosesOneAtATime(
  page: Page,
  front: Locator,
  behind: Locator,
): Promise<void> {
  await expect(front).toBeVisible();
  // A real key press: the page sees keydown and keyup some time apart.
  await page.keyboard.press('Escape', { delay: 90 });
  await expect(front).toBeHidden();
  // Outlast a closing animation, which would still count as visible.
  await page.waitForTimeout(500);
  await expect.soft(behind).toBeVisible();

  await page.keyboard.press('Escape', { delay: 90 });
  await expect(behind).toBeHidden();
}

test('in a match, Escape closes the dialog in front, even from its search field', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();

  const menu = page.getByRole('dialog', { name: 'Menu' });
  const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const reference = page.getByRole('dialog', { name: 'Tile reference' });

  await page.getByTestId('open-menu').click();
  await expect(menu).toBeVisible();
  await page.keyboard.press('?');
  await expectEscapeClosesOneAtATime(page, shortcuts, menu);

  await page.getByTestId('open-menu').click();
  await menu.getByRole('button', { name: 'Settings' }).click();
  await expect(settings).toBeVisible();
  await page.keyboard.press('?');
  await expectEscapeClosesOneAtATime(page, shortcuts, settings);

  await page.getByTestId('open-menu').click();
  await menu.getByRole('button', { name: 'Tile reference' }).click();
  await reference.getByTestId('face-m1').click();
  await expectEscapeClosesOneAtATime(page, page.getByTestId('face-detail'), reference);

  await page.getByTestId('open-menu').click();
  await menu.getByRole('button', { name: 'Scoring rules' }).click();
  await page.getByTestId('scoring-rules-search').fill('pung');
  await page.keyboard.press('Escape', { delay: 90 });
  await expect(page.getByTestId('scoring-rules-body')).toBeHidden();
});

test('in the landscape phone lobby, Escape closes "Join LAN match" and keeps the LAN sheet', async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/');
  await page.getByTestId('mode-lan').click();
  const sheet = page.getByText('Works offline. No accounts.');
  await expect(sheet).toBeVisible();
  await page.getByRole('button', { name: 'Join LAN match' }).click();
  await expectEscapeClosesOneAtATime(
    page,
    page.getByRole('dialog', { name: 'Join LAN match' }),
    sheet,
  );
});
