import type { BrowserContext } from '@playwright/test';
import { expect, test } from './_helpers';
import { startTestServer, type TestServerHandle } from './test-server/server.js';

/**
 * Tap the match-code badge in the waiting-room `LobbyPreview` →
 * code lands on the clipboard, badge briefly flips to a green
 * `COPIED` state. Uses an in-process MatchSession server so the
 * page actually reaches the waiting room (a real online match
 * code is required for the badge to render).
 */

const MATCH_CODE = 'COPIE';

let server: TestServerHandle;
let serverUrl: string;

test.beforeAll(async () => {
  server = await startTestServer(0);
  serverUrl = `ws://127.0.0.1:${server.port}`;
});

test.afterAll(async () => {
  await server.close();
});

test('tapping the match-code badge copies it + flashes COPIED', async ({ browser }) => {
  // Grant clipboard read/write so the test can assert the value.
  const ctx: BrowserContext = await browser.newContext({
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  await ctx.addInitScript(() => {
    localStorage.setItem('mahjong.playerId', 'p-host');
    localStorage.setItem('mahjong.displayName', 'Hostling');
  });
  const page = await ctx.newPage();
  try {
    await page.goto(`/?serverUrl=${encodeURIComponent(serverUrl)}`);
    await page.getByLabel('Match code').fill(MATCH_CODE);
    await page.getByRole('button', { name: 'Join match' }).click();
    await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible({ timeout: 10_000 });

    const copyBtn = page.getByRole('button', { name: `Copy match code ${MATCH_CODE}` });
    await expect(copyBtn).toBeVisible();
    await copyBtn.click();

    // Pill flips to COPIED + clipboard holds the value.
    await expect(page.getByText('COPIED', { exact: true })).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toBe(MATCH_CODE);

    // The confirmation clears and the code becomes actionable again.
    await expect(copyBtn).toBeVisible({ timeout: 3_000 });
    await expect(copyBtn).toContainText(MATCH_CODE);

    // Denied permission must never produce a success pulse. A manual
    // fallback also keeps the complete link available on a narrow phone.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error('denied')) },
      });
    });
    await copyBtn.click();
    const field = page.getByTestId('lobby-copy-manual');
    await expect(field).toHaveValue(MATCH_CODE);
    await expect(field).toBeFocused();
    await expect
      .poll(() =>
        field.evaluate((el: HTMLInputElement) =>
          el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0),
        ),
      )
      .toBe(MATCH_CODE);
    await expect(page.getByText('COPIED', { exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(field).toHaveCount(0);
    await expect(copyBtn).toBeFocused();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Copy invite link' }).click();
    await expect(field).toHaveValue(new RegExp(MATCH_CODE));
    await expect(field).toBeInViewport({ ratio: 1 });
    await expect(field).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(field).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
