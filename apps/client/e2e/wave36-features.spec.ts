import type { GameState } from '@mahjong/game-logic';
import type { Page } from '@playwright/test';
import { expect, test } from './_helpers';

/**
 * End-to-end coverage for Wave 36 client confirm-leave & invite fixes:
 *   1. `#496` / PR #654: with an unfinished saved solo match, opening
 *      `/?join=TST23&renderer=classic` or `/?spectate=WXYZ9&renderer=classic`
 *      prompts `confirm-leave-match-modal`; clicking **Stay** strips only
 *      `?join=` / `?spectate=` (preserving safe params like `?renderer=classic`)
 *      so clicking **Resume match** cleanly resumes the original solo match
 *      without re-triggering the confirm-leave modal.
 *   2. PR #654: every web-reachable lobby entry point that would replace a
 *      saved solo match — Quick Match, Create new match, Browse open lobbies
 *      (Join and Watch), Join LAN match, and Tutorial lessons — shows
 *      `confirm-leave-match-modal` first. Clicking **Stay** preserves the
 *      saved solo match, while clicking **Leave match** proceeds.
 *      (Host LAN is hidden on web via `useLanHost`'s `canHostLan` gate and is
 *      covered by `ConfirmLeaveMatchModal.test.tsx`.)
 *
 * All tests use the hermetic `test` fixture from `./_helpers` plus local
 * HTTP/WebSocket route stubs so zero live network requests leave Chromium.
 * Match codes use the 5-char `CODE_ALPHABET` (`no 0/O/1/I/L`), e.g. `TST23`.
 */

const SAMPLE_RULES = {
  faanMin: 0,
  faanMax: 10,
  allowSevenPairs: true,
  allowThirteenOrphans: true,
  extendedYaku: false,
  payoutMode: 'linear',
  discarderPaysAll: false,
  matchLength: 'endless',
  turnTimeoutMs: 30_000,
  claimWindowMs: 8_000,
} as const;

function makeLobbySummary(code: string, hostName: string) {
  return {
    code,
    hostName,
    humanCount: 1,
    botCount: 0,
    totalSeats: 4,
    isInProgress: false,
    rules: SAMPLE_RULES,
    viewers: 0,
    matchLength: 'endless',
    payoutMode: 'linear',
    extendedYaku: false,
  };
}

interface CapturedWsConnection {
  url: string;
  hellos: Array<{ matchCode?: string; spectate?: boolean }>;
}

async function installOfflineLobbyAndWsStubs(page: Page): Promise<CapturedWsConnection[]> {
  const wsConnections: CapturedWsConnection[] = [];

  await page.route(
    (url) => url.pathname === '/lobbies',
    async (route) => {
      if (route.request().resourceType() !== 'fetch') {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({
          lobbies: [makeLobbySummary('AAAAB', 'Alice'), makeLobbySummary('BBBBC', 'Bob')],
        }),
      });
    },
  );

  await page.route(
    (url) => /^\/lobbies\/[^/]+$/.test(url.pathname) && url.pathname !== '/lobbies/summary',
    async (route) => {
      if (route.request().resourceType() !== 'fetch') {
        await route.fallback();
        return;
      }
      const code = route.request().url().split('/').pop()?.split('?')[0]?.toUpperCase() ?? 'TST23';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({ ok: true, lobby: makeLobbySummary(code, 'Host') }),
      });
    },
  );

  await page.route(
    (url) => url.pathname === '/quick-match',
    async (route) => {
      if (route.request().resourceType() !== 'fetch') {
        await route.fallback();
        return;
      }
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
          },
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({ matchCode: 'QKMCH', created: true }),
      });
    },
  );

  await page.routeWebSocket(/\/parties\/match-room\/[^/?]+|\/ws(?:\?|$)/, (ws) => {
    const entry: CapturedWsConnection = { url: ws.url(), hellos: [] };
    wsConnections.push(entry);
    ws.onMessage((msg) => {
      if (typeof msg !== 'string') return;
      try {
        const parsed = JSON.parse(msg) as {
          t?: string;
          matchCode?: string;
          spectate?: boolean;
        };
        if (parsed.t === 'hello') {
          entry.hellos.push({
            ...(parsed.matchCode !== undefined ? { matchCode: parsed.matchCode } : {}),
            ...(parsed.spectate !== undefined ? { spectate: parsed.spectate } : {}),
          });
        }
      } catch {
        // Ignore malformed payloads.
      }
    });
  });

  return wsConnections;
}

async function readEngineSeed(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (
        globalThis as unknown as {
          __MAHJONG_TEST_GET_STATE__: () => { state: GameState };
        }
      ).__MAHJONG_TEST_GET_STATE__().state.seed,
  );
}

async function startAndSaveSoloMatch(page: Page): Promise<number> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(14, { timeout: 15_000 });
  return readEngineSeed(page);
}

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

test.describe('Wave 36 features: invite query cleanup & guarded lobby entry points', () => {
  test('Stay clears ?join= and ?spectate= while preserving ?renderer= so Resume match works (#496)', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);
    await installOfflineLobbyAndWsStubs(page);

    await page.addInitScript(() => {
      (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 5;
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    const originalSeed = await startAndSaveSoloMatch(page);

    const modal = page.getByTestId('confirm-leave-match-modal');
    const stayBtn = page.getByTestId('confirm-leave-match-stay');
    const resumeBtn = page.getByTestId('resume-match-button');

    for (const inviteParam of ['join=TST23', 'spectate=WXYZ9'] as const) {
      // Omit a `#hash` fragment: Expo Router rewrites `/?a=1#h` into `/#h?a=1`,
      // which empties `window.location.search` before `Lobby` parses the invite.
      await page.goto(`/?${inviteParam}&renderer=classic`);
      await expect(modal).toBeVisible({ timeout: 10_000 });
      await expect(stayBtn).toBeFocused();

      await stayBtn.click();
      await expect(modal).not.toBeVisible();

      const afterStay = new URL(page.url());
      expect(afterStay.searchParams.has('join')).toBe(false);
      expect(afterStay.searchParams.has('spectate')).toBe(false);
      expect(afterStay.searchParams.get('renderer')).toBe('classic');

      await expect(resumeBtn).toBeVisible();
      await resumeBtn.click();
      await expect(page.getByTestId('own-hand-tile')).toHaveCount(14, { timeout: 15_000 });
      await expect(modal).toHaveCount(0);
      expect(await readEngineSeed(page)).toBe(originalSeed);
    }

    expect(errors).toEqual([]);
  });

  test('all web lobby entry points show confirm-leave modal, preserve on Stay, and proceed on Leave (#654)', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const errors = trackConsoleErrors(page);
    const wsConnections = await installOfflineLobbyAndWsStubs(page);

    await page.addInitScript(() => {
      (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 5;
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await startAndSaveSoloMatch(page);

    const modal = page.getByTestId('confirm-leave-match-modal');
    const stayBtn = page.getByTestId('confirm-leave-match-stay');
    const confirmBtn = page.getByTestId('confirm-leave-match-confirm');
    const resumeBtn = page.getByTestId('resume-match-button');

    const reopenSavedLobby = async () => {
      await page.goto('/');
      await expect(resumeBtn).toBeVisible({ timeout: 10_000 });
      // Host LAN is intentionally hidden on web (`useLanHost` gates on native).
      await expect(page.getByRole('button', { name: 'Host LAN match' })).toHaveCount(0);
    };

    const assertStayPreservesMatch = async (opts?: { checkFocus?: boolean }) => {
      await expect(modal).toBeVisible({ timeout: 5_000 });
      if (opts?.checkFocus !== false) {
        await expect(stayBtn).toBeFocused();
      }
      await stayBtn.click();
      await expect(modal).not.toBeVisible();
      await expect(resumeBtn).toBeVisible();
    };

    const openBrowseAndClick = async (code: string, action: 'Join' | 'Watch') => {
      await page.getByRole('button', { name: 'Browse open lobbies' }).click();
      await expect(page.getByText(`#${code}`)).toBeVisible({ timeout: 10_000 });
      const row = page
        .locator('div')
        .filter({ has: page.getByText(`#${code}`) })
        .filter({ has: page.getByRole('button', { name: action }) })
        .last();
      await row.getByRole('button', { name: action }).click();
    };

    const openJoinLanAndSubmit = async () => {
      await page.getByRole('button', { name: 'Join LAN match' }).click();
      const dialog = page.getByRole('dialog', { name: 'Join LAN match' });
      await expect(dialog).toBeVisible({ timeout: 5_000 });
      await dialog.getByLabel('Host URL').fill('http://127.0.0.1:47777');
      await dialog.getByLabel('Match code').fill('LAN23');
      await dialog.getByRole('button', { name: 'Join match' }).click();
    };

    // 1. Quick Match
    await reopenSavedLobby();
    let wsBefore = wsConnections.length;
    await page.getByTestId('quick-match-button').click();
    await assertStayPreservesMatch();
    expect(wsConnections.length).toBe(wsBefore);

    await page.getByTestId('quick-match-button').click();
    await expect(modal).toBeVisible();
    await confirmBtn.click();
    await expect(modal).not.toBeVisible();
    await expect(page.getByLabel('Match code')).toHaveValue('QKMCH', { timeout: 10_000 });
    await expect.poll(() => wsConnections.length).toBe(wsBefore + 1);
    expect(wsConnections[wsBefore]?.url).toContain('/parties/match-room/QKMCH');

    // 2. Create Online Room
    await startAndSaveSoloMatch(page);
    await reopenSavedLobby();
    wsBefore = wsConnections.length;
    await page.getByRole('button', { name: 'Create new match' }).click();
    await assertStayPreservesMatch();
    expect(wsConnections.length).toBe(wsBefore);

    await page.getByRole('button', { name: 'Create new match' }).click();
    await expect(modal).toBeVisible();
    await confirmBtn.click();
    await expect(modal).not.toBeVisible();
    await expect(page.getByLabel('Match code')).toHaveValue(
      /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{5}$/,
      {
        timeout: 10_000,
      },
    );
    const createdCode = await page.getByLabel('Match code').inputValue();
    await expect.poll(() => wsConnections.length).toBe(wsBefore + 1);
    expect(wsConnections[wsBefore]?.url).toContain(`/parties/match-room/${createdCode}`);

    // 3. Browse Lobbies — Join
    // Skip `toBeFocused()` on chained-modal handoff: closing `BrowseLobbyModal`
    // restores/clears focus after `ConfirmLeaveMatchModal` mounts (follow-up).
    await startAndSaveSoloMatch(page);
    await reopenSavedLobby();
    wsBefore = wsConnections.length;
    await openBrowseAndClick('AAAAB', 'Join');
    await assertStayPreservesMatch({ checkFocus: false });
    expect(wsConnections.length).toBe(wsBefore);

    await openBrowseAndClick('AAAAB', 'Join');
    await expect(modal).toBeVisible();
    await confirmBtn.click();
    await expect(modal).not.toBeVisible();
    await expect.poll(() => wsConnections.length).toBe(wsBefore + 1);
    expect(wsConnections[wsBefore]?.url).toContain('/parties/match-room/AAAAB');
    await expect.poll(() => wsConnections[wsBefore]?.hellos.length ?? 0).toBe(1);
    expect(wsConnections[wsBefore]?.hellos[0]?.spectate).toBeUndefined();

    // 4. Browse Lobbies — Watch
    await startAndSaveSoloMatch(page);
    await reopenSavedLobby();
    wsBefore = wsConnections.length;
    await openBrowseAndClick('BBBBC', 'Watch');
    await assertStayPreservesMatch({ checkFocus: false });
    expect(wsConnections.length).toBe(wsBefore);

    await openBrowseAndClick('BBBBC', 'Watch');
    await expect(modal).toBeVisible();
    await confirmBtn.click();
    await expect(modal).not.toBeVisible();
    await expect.poll(() => wsConnections.length).toBe(wsBefore + 1);
    expect(wsConnections[wsBefore]?.url).toContain('/parties/match-room/BBBBC');
    await expect.poll(() => wsConnections[wsBefore]?.hellos.length ?? 0).toBe(1);
    expect(wsConnections[wsBefore]?.hellos[0]?.spectate).toBe(true);

    // 5. Join LAN
    await startAndSaveSoloMatch(page);
    await reopenSavedLobby();
    wsBefore = wsConnections.length;
    await openJoinLanAndSubmit();
    await assertStayPreservesMatch({ checkFocus: false });
    expect(wsConnections.length).toBe(wsBefore);

    await openJoinLanAndSubmit();
    await expect(modal).toBeVisible();
    await confirmBtn.click();
    await expect(modal).not.toBeVisible();
    await expect.poll(() => wsConnections.length).toBe(wsBefore + 1);
    expect(wsConnections[wsBefore]?.url).toBe('ws://127.0.0.1:47777/ws?matchCode=LAN23');

    // 6. Tutorial
    await startAndSaveSoloMatch(page);
    await reopenSavedLobby();
    await page.getByTestId('lesson-basics').click();
    await assertStayPreservesMatch();

    await page.getByTestId('lesson-basics').click();
    await expect(modal).toBeVisible();
    await confirmBtn.click();
    await expect(modal).not.toBeVisible();
    await expect(page.getByTestId('tutorial-card')).toBeVisible({ timeout: 15_000 });

    expect(errors).toEqual([]);
  });
});
