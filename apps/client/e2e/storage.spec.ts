import { expect, test } from './_helpers';

/** The app in a browser that stores nothing for it, or that has no room left. */

test.beforeEach(async ({ page }) => {
  // Opening dice that make the player the dealer, so that their hand is live at once.
  await page.addInitScript(() => {
    (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 5;
  });
});

test('starts and deals a solo match when the browser blocks site data', async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(window, name, {
        get: () => {
          throw new DOMException('Access is denied for this document.', 'SecurityError');
        },
      });
    }
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.getByTestId('own-hand-tile').first()).toBeVisible();
});

test('plays with storage full, and says in the lobby that the replay was not saved', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('mj.settings.v1', JSON.stringify({ autoRecordReplays: true }));
  });
  await page.setViewportSize({ width: 412, height: 906 });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Play vs bots' })).toBeVisible();

  // Fill storage up in ever smaller pieces, to the last character.
  await page.evaluate(() => {
    for (let size = 2 ** 22, n = 0; size >= 1; n++) {
      try {
        localStorage.setItem(`filler-${n}`, ' '.repeat(size));
      } catch {
        size /= 2;
      }
    }
  });
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.getByTestId('own-hand-tile').first()).toBeVisible();
  await page.getByLabel('Open menu').click();
  await page.getByRole('button', { name: 'Leave match' }).click();
  await expect(page.getByTestId('room-notice-banner')).toContainText(
    'was not saved because storage is full',
  );
});
