import { expect, test } from './_helpers';

test('2D desktop keeps lobby controls pinned and draws menu icons without emoji fonts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 720 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();

  const header = page.getByRole('heading', { name: 'Lobby' });
  const bar = page.getByTestId('lobby-merged-actions');
  const start = bar.getByRole('button', { name: 'Start match' });
  const leave = bar.getByRole('button', { name: 'Leave' });
  await expect(start).toBeEnabled();
  await expect(start).toBeInViewport({ ratio: 1 });
  await expect(leave).toBeInViewport({ ratio: 1 });
  expect((await start.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect((await leave.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const timer = page.getByLabel('No turn timer (∞)');
  await expect(timer).toBeChecked();
  const thumb = timer.locator('..').locator('div').nth(1);
  await expect(thumb).toHaveCSS('background-color', 'rgb(251, 246, 234)');
  const before = await bar.boundingBox();
  const scroll = page.getByTestId('lobby-merged-scroll');
  await expect(page.getByTestId('lobby-3d')).toHaveCount(0);
  await expect(page.getByTestId('lobby-glass')).toBeVisible();
  await expect(start).toHaveCSS('color', 'rgb(36, 30, 20)');
  await expect(header).toBeInViewport({ ratio: 1 });
  // The last bot and all its choices fit above the fixed footer without scrolling.
  const lastBot = page.getByTestId('lobby-bot-row').last();
  await expect(lastBot).toBeInViewport({ ratio: 1 });
  const botBox = (await lastBot.boundingBox())!;
  expect(botBox.y + botBox.height).toBeLessThanOrEqual(before!.y);
  await expect(page.getByTestId('lobby-panel-fade')).toHaveCount(0);
  await scroll.evaluate((pane) => {
    pane.scrollTop = pane.scrollHeight;
  });
  await expect.poll(() => bar.boundingBox()).toEqual(before);
  await expect(header).toBeInViewport({ ratio: 1 });
  await expect(leave).toBeInViewport({ ratio: 1 });
  await start.click({ trial: true });

  await start.click();
  const menu = page.getByRole('button', { name: 'Open menu' });
  await expect(menu).toBeVisible({ timeout: 20_000 });
  await menu.click();
  for (const name of [
    'Settings',
    'Game log',
    'Tile reference',
    'Scoring rules',
    'Keyboard shortcuts',
    'Save this match',
    'Leave match',
  ]) {
    const row = page.getByRole('button', { name, exact: true });
    await expect(row.locator('svg')).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Scoring rules' })).toContainText('faan');
});

test('short landscape keeps every table view choice above the Settings fade', async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 360 });
  // The test renderer overrides the board. Set the preference too so the
  // preview shows the player's chosen lightweight table.
  await page.addInitScript(() => {
    localStorage.setItem('mj.settings.v1', JSON.stringify({ renderer: 'classic' }));
  });
  await page.goto('/');
  await page.getByTestId('lobby-settings-button').click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  const cue = sheet.getByTestId('sheet-scroll-cue');
  await expect(cue).toBeVisible();
  await expect(sheet.getByTestId('renderer-classic')).toHaveAttribute('aria-checked', 'true');
  for (const size of [
    { width: 740, height: 360 },
    { width: 568, height: 320 },
  ]) {
    await page.setViewportSize(size);
    await expect
      .poll(async () => {
        const [stage, first, last, fade] = await Promise.all([
          sheet.getByTestId('settings-preview-static').boundingBox(),
          sheet.getByTestId('renderer-auto').boundingBox(),
          sheet.getByTestId('renderer-classic').boundingBox(),
          cue.boundingBox(),
        ]);
        return !!(
          stage &&
          first &&
          last &&
          fade &&
          stage.x + stage.width <= first.x &&
          last.y + last.height <= fade.y &&
          last.x + last.width <= size.width &&
          first.y >= 0
        );
      })
      .toBe(true);
  }
});

test('Tab keeps the entire focused menu row clear of the scroll cue', async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 360 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await page.getByRole('button', { name: 'Open menu' }).click();
  const dialog = page.getByRole('dialog', { name: 'Menu' });
  const cue = dialog.getByTestId('sheet-scroll-cue');
  await expect(cue).toBeVisible();
  const scoring = dialog.getByRole('button', { name: 'Scoring rules' });
  await dialog.getByTestId('open-settings').focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  await expect(scoring).toBeFocused();
  await expect
    .poll(async () => {
      const box = (await scoring.boundingBox())!;
      const fade = (await cue.boundingBox())!;
      return fade.y - box.y - box.height;
    })
    .toBeGreaterThanOrEqual(4);
});
