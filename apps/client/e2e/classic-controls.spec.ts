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
