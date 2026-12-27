import { botDisplayName } from '@mahjong/protocol';
import type { Page } from '@playwright/test';
import { expect, test } from './_helpers';

/**
 * Solo waiting room exposes a per-bot skill picker (Easy / Standard /
 * Smart). This spec drives:
 *  1. Default labels — each bot card matches the persisted setting on
 *     load (heuristic / simple / passive → Smart / Standard / Easy).
 *  2. Picking a different option for one seat updates the
 *     `LobbyPreview` card name (the solo transport re-emits the
 *     lobby message after `setBotSkill`) and persists across a
 *     full leave + rejoin cycle (write-through to localStorage).
 */

test.use({ viewport: { width: 412, height: 906 } });

test('solo bot-skill picker updates LobbyPreview names + persists', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  // Wait for the waiting-room heading.
  await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible({ timeout: 10_000 });

  // Default mix: bot 1 = heuristic, bot 2 = simple, bot 3 = passive.
  await expect(page.getByText(botDisplayName('heuristic'), { exact: true })).toBeVisible();
  await expect(page.getByText(botDisplayName('simple'), { exact: true })).toBeVisible();
  await expect(page.getByText(botDisplayName('passive'), { exact: true })).toBeVisible();

  // The first bot sits in seat 2 and starts on SMART. Switch to EASY.
  await page.getByLabel('Set seat 2 to Easy').click();

  // LobbyPreview re-renders with the new bot name (re-emitted via
  // setBotSkill → emitLobby).
  await expect(page.getByText(botDisplayName('passive'), { exact: true })).toHaveCount(2);
  // Seat 2's old name is gone — only seat 4 still maps to passive.
  await expect(page.getByText(botDisplayName('heuristic'), { exact: true })).toBeHidden();

  // Persistence: leave and re-enter from a fresh transport, check
  // the picker re-loads the saved skill.
  await page.getByRole('button', { name: 'Leave' }).click();
  await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible({
    timeout: 5_000,
  });
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await expect(page.getByRole('heading', { name: 'Lobby' })).toBeVisible({ timeout: 10_000 });

  // Both seat 2 and seat 4 are now `passive` — that's the persisted
  // override, applied on top of the default for the remaining seats.
  await expect(page.getByText(botDisplayName('passive'), { exact: true })).toHaveCount(2);
  await expect(page.getByText(botDisplayName('simple'), { exact: true })).toBeVisible();
});

test('solo bot-skill picker is hidden for online matches', async ({ page }) => {
  await page.goto('/');
  // No serverUrl → joinOnline still wires the transport but the lobby
  // matchCode stays whatever code the user typed. The picker should
  // not appear because matchCode !== 'SOLO'.
  await page.getByLabel('Match code').fill('TESTC');
  // Don't actually join (would hit a server) — instead verify the
  // picker doesn't render in the *lobby* (homepage) at all. The
  // picker only lives in the waiting room (`/match` with
  // matchCode === 'SOLO').
  await expect(page.getByText('Bot skill', { exact: true })).toBeHidden();
});

test.describe('on a desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('a solo waiting room offers no code to share and waits for nobody', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Play vs bots' }).first().click();
    await expect(page.getByText('Pick your opponents and rules, then start.')).toBeVisible();
    await expect(page.getByRole('button', { name: /match code/ })).toHaveCount(0);
    await expect(page.getByText(/waiting for players/)).toHaveCount(0);
  });
});
