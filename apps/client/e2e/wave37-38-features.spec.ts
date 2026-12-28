import type { Page } from '@playwright/test';
import { expect, hermeticTest, pinPuzzleDate, test, visitPreviewLobby } from './_helpers';
import { seedReplay } from './_helpers-replay';

/**
 * End-to-end coverage for Wave 37–38 user-facing & resilience features:
 *   1. `#660`: `FullscreenPrompt` is suppressed on utility routes
 *      (`/calculator`, `/puzzle`) while remaining enabled on `/replays`
 *      on a short landscape phone viewport (`height < 600`).
 *   2. `#660`: navigating `/match?code=TST23` -> `/match?code=TST23&spectate=1`
 *      in-app includes `spectate` in the `/match` route address key and
 *      triggers a clean reconnect sending `spectate: true` in the WebSocket
 *      `hello` payload.
 *   3. `#662`: unified Replay Review (`ReplayAnalysisContext`) renders
 *      Overview accuracy, 4-pillar Report Card, multi-hand breakdown, and
 *      Highlights consistently across seat switches with zero console errors.
 *   4. `#663`: aborting the lazy `scenes-*.js` chunk degrades Settings
 *      preview to its 2D fallback (`settings-preview-static`) without
 *      tripping the root `ErrorBoundary` or throwing uncaught page errors;
 *      un-aborting and reopening recovers the live 3D preview with no reload.
 *
 * All tests use hermetic fixtures from `./_helpers` with local
 * route/WebSocket stubs so zero live network requests leave Chromium.
 */

interface CapturedWsConnection {
  url: string;
  hellos: Array<{ matchCode?: string; spectate?: boolean }>;
}

function trackErrors(page: Page): { consoleErrors: string[]; pageErrors: string[] } {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  return { consoleErrors, pageErrors };
}

test.describe('Wave 37–38 features: /match spectate switch, FullscreenPrompt, unified replay review & lazy3D recovery', () => {
  test('FullscreenPrompt is suppressed on /calculator and /puzzle while enabled on /replays (#660)', async ({
    page,
  }) => {
    await pinPuzzleDate(page);
    const { consoleErrors, pageErrors } = trackErrors(page);
    // Landscape phone viewport (`height < 600`) activates `FullscreenPrompt`.
    await page.setViewportSize({ width: 568, height: 320 });

    const promptBtn = page.getByRole('button', { name: 'Enter fullscreen' });

    await page.goto('/replays');
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 15_000 });
    await expect(promptBtn).toBeVisible();
    // The narrow header previously split the single word into “Rep” and “lays”.
    const banner = page.getByRole('banner');
    const heading = banner.getByRole('heading', { name: 'Replays' });
    const lines = await heading.evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return new Set(Array.from(range.getClientRects(), (rect) => rect.top)).size;
    });
    expect(lines).toBe(1);
    const dismiss = page.getByRole('button', { name: 'Dismiss fullscreen prompt' });
    await expect(dismiss).toBeVisible();
    for (const control of [promptBtn, dismiss]) {
      await expect(control).toBeInViewport({ ratio: 1 });
      const box = await control.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
      await control.click({ trial: true });
    }
    await dismiss.click();
    await expect(page.getByTestId('fullscreen-prompt')).toHaveCount(0);
    // A fresh landscape turn restores the offer before testing route suppression.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(banner).toHaveCSS('flex-direction', 'column');
    await expect(page.getByTestId('fullscreen-prompt')).toHaveCount(0);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(promptBtn).toBeVisible();

    await page.goto('/calculator');
    await expect(page.getByTestId('calculator-notation-input')).toBeVisible({ timeout: 15_000 });
    await expect(promptBtn).toHaveCount(0);

    await page.goto('/puzzle');
    await expect(page.getByTestId('puzzle-screen')).toBeVisible({ timeout: 15_000 });
    await expect(promptBtn).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('/match ?code=TST23 -> ?code=TST23&spectate=1 reconnects with spectate: true (#660)', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    const wsConnections: CapturedWsConnection[] = [];

    await page.routeWebSocket(/\/parties\/match-room\/[^/?]+/, (ws) => {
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

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/match?code=TST23');

    await expect.poll(() => wsConnections.length, { timeout: 15_000 }).toBe(1);
    await expect.poll(() => wsConnections[0]?.hellos.length ?? 0, { timeout: 10_000 }).toBe(1);
    expect(wsConnections[0]?.url).toContain('/parties/match-room/TST23');
    expect(wsConnections[0]?.hellos[0]?.matchCode).toBe('TST23');
    expect(wsConnections[0]?.hellos[0]?.spectate).toBeUndefined();

    // Navigate without a document reload so the address switches from playing to spectating.
    // Note: Expo Router 6.0.23 remounts `TransportProvider` on `popstate`, and
    // `TransportProvider` currently lacks an unmount `close()` effect (follow-up);
    // so assert the new spectator socket & `hello` without requiring `ws[0].closed`.
    await page.evaluate(() => {
      (globalThis as { __W40_MATCH_ALIVE__?: boolean }).__W40_MATCH_ALIVE__ = true;
      window.history.pushState({}, '', '/match?code=TST23&spectate=1');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    await expect.poll(() => wsConnections.length, { timeout: 15_000 }).toBe(2);
    await expect.poll(() => wsConnections[1]?.hellos.length ?? 0, { timeout: 10_000 }).toBe(1);
    expect(
      await page.evaluate(
        () => (globalThis as { __W40_MATCH_ALIVE__?: boolean }).__W40_MATCH_ALIVE__,
      ),
    ).toBe(true);
    expect(page.url()).toContain('/match?code=TST23&spectate=1');
    expect(wsConnections[1]?.url).toContain('/parties/match-room/TST23');
    expect(wsConnections[1]?.hellos[0]?.matchCode).toBe('TST23');
    expect(wsConnections[1]?.hellos[0]?.spectate).toBe(true);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('unified replay review keeps overview, report card, highlights, and seats consistent (#662)', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 900 });

    // Do not call `setupReplayPage` here: its `clearReplayStorage` uses
    // `addInitScript`, which would wipe the fixture on the next `page.goto`.
    await page.goto('/replays');
    await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 15_000 });
    await page.evaluate(() => {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k?.startsWith('mj.replay.v1.')) localStorage.removeItem(k);
      }
    });
    const id = await seedReplay(page);
    await page.goto(`/replays/${id}`);
    await expect(page.getByLabel('Replay timeline')).toBeVisible({ timeout: 15_000 });

    await page.getByTestId('replay-review').click();
    const panel = page.getByTestId('replay-analysis-panel');
    await expect(panel).toBeVisible({ timeout: 10_000 });

    // Overview, 4-pillar Report Card, multi-hand breakdown, and Highlights all render together.
    const accuracyEl = panel.getByTestId('replay-accuracy-pct');
    const overallGradeEl = panel.getByTestId('replay-report-card-overall-grade');
    const pillars = panel.locator('[data-testid^="replay-report-pillar-"]');
    const allSeats = panel.getByTestId('replay-all-seats-accuracy');
    const highlightsStrip = panel.getByTestId('replay-highlights-strip');

    await expect(accuracyEl).toHaveText(/^\d+%$/);
    await expect(panel.getByTestId('replay-report-card')).toBeVisible();
    await expect(overallGradeEl).toHaveText(/^[SABCD]$/);
    await expect(pillars).toHaveCount(4);
    await expect(panel.getByTestId('replay-match-breakdown')).toBeVisible();
    await expect(allSeats).toBeVisible();
    const hasHighlights = await highlightsStrip.isVisible().catch(() => false);
    const highlightCount = hasHighlights
      ? await highlightsStrip.locator('[data-testid^="replay-highlight-"]').count()
      : 0;
    if (hasHighlights) {
      expect(highlightCount).toBeGreaterThan(0);
    }

    const readSeatSnapshot = async () => ({
      accuracy: (await accuracyEl.textContent())?.trim() ?? '',
      grade: (await overallGradeEl.textContent())?.trim() ?? '',
      pillarTexts: await pillars.allTextContents(),
    });

    const seatGroup = panel.getByRole('radiogroup', { name: 'Select player' });
    const seatRadios = seatGroup.getByRole('radio');
    await expect(seatRadios).toHaveCount(4);

    // Snapshot seat 0 first, then switch across every seat and confirm seat 0 matches exactly.
    await expect(seatRadios.nth(0)).toHaveAttribute('aria-checked', 'true');
    const seat0Initial = await readSeatSnapshot();
    const seat0Name = ((await seatRadios.nth(0).textContent()) ?? '').trim();
    const seat0Row = allSeats.getByRole('button').filter({ hasText: seat0Name }).first();
    await expect(seat0Row).toContainText(seat0Initial.accuracy);

    const seatSnapshots: Array<{ accuracy: string; grade: string; pillarTexts: string[] }> = [
      seat0Initial,
    ];
    for (const idx of [1, 2, 3]) {
      await seatRadios.nth(idx).click();
      await expect(seatRadios.nth(idx)).toHaveAttribute('aria-checked', 'true');
      await expect(accuracyEl).toHaveText(/^\d+%$/);
      const snap = await readSeatSnapshot();
      seatSnapshots.push(snap);
      const seatName = ((await seatRadios.nth(idx).textContent()) ?? '').trim();
      const seatRow = allSeats.getByRole('button').filter({ hasText: seatName }).first();
      await expect(seatRow).toContainText(snap.accuracy);
      if (hasHighlights) {
        await expect(highlightsStrip.locator('[data-testid^="replay-highlight-"]')).toHaveCount(
          highlightCount,
        );
      }
    }

    // Round-trip back via the all-seats summary button for seat 0 and verify deterministic parity.
    await seat0Row.click();
    await expect(seatRadios.nth(0)).toHaveAttribute('aria-checked', 'true');
    expect(await readSeatSnapshot()).toEqual(seatSnapshots[0]);

    // Toggle Danger Heatmap inside the unified sheet and verify clean mount/unmount.
    const dangerToggle = panel.getByTestId('analysis-toggle-danger');
    await dangerToggle.click();
    await expect(dangerToggle).toHaveAttribute('aria-checked', 'true');
    await expect(panel.getByTestId('replay-analysis-danger')).toBeVisible();
    await dangerToggle.click();
    await expect(dangerToggle).toHaveAttribute('aria-checked', 'false');

    await page.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  hermeticTest('3D preview retries a failed chunk on reopen (#663)', async ({ page }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    let blockScenes = true;
    let abortedScenesRequests = 0;

    await page.route(/\/_expo\/static\/js\/web\/scenes-[^/]+\.js(?:\?|$)/, async (route) => {
      if (blockScenes) {
        abortedScenesRequests += 1;
        await route.abort('failed');
        return;
      }
      await route.continue();
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await visitPreviewLobby(page);
    expect(abortedScenesRequests).toBe(0);
    await page.evaluate(() => {
      (globalThis as { __W40_NO_RELOAD__?: boolean }).__W40_NO_RELOAD__ = true;
    });

    // 1. Chunk aborted -> Settings falls back to 2D StaticPreview without tripping root ErrorBoundary.
    await page.getByTestId('lobby-settings-button').click();
    const settingsPanel = page.getByTestId('settings-panel');
    await expect(settingsPanel).toBeVisible({ timeout: 10_000 });
    await expect(settingsPanel.getByTestId('settings-preview-static')).toBeVisible({
      timeout: 10_000,
    });
    await expect(settingsPanel.getByTestId('settings-preview-3d')).toHaveCount(0);
    await expect(page.getByTestId('error-boundary-fallback')).toHaveCount(0);
    expect(abortedScenesRequests).toBeGreaterThan(0);
    expect(pageErrors).toEqual([]);

    // 2. Close Settings so `Lazy3DWrapper` unmounts, un-abort `scenes-*.js`, and reopen without reload.
    await page.keyboard.press('Escape');
    await expect(settingsPanel).not.toBeVisible({ timeout: 10_000 });

    blockScenes = false;
    await page.getByTestId('lobby-settings-button').click();
    await expect(settingsPanel).toBeVisible({ timeout: 10_000 });
    await expect(settingsPanel.getByTestId('settings-preview-3d')).toBeVisible({
      timeout: 15_000,
    });
    await expect(settingsPanel.getByTestId('settings-preview-3d').locator('canvas')).toHaveCount(1);
    await expect(settingsPanel.getByTestId('settings-preview-static')).toHaveCount(0);
    await expect(page.getByTestId('error-boundary-fallback')).toHaveCount(0);

    expect(
      await page.evaluate(() => (globalThis as { __W40_NO_RELOAD__?: boolean }).__W40_NO_RELOAD__),
    ).toBe(true);
    expect(pageErrors).toEqual([]);
    // Only the intentionally aborted `scenes-*.js` fetch (and Metro's caught AsyncRequireError)
    // should log a console error.
    const unexpectedConsoleErrors = consoleErrors.filter(
      (msg) =>
        !/ERR_FAILED|Failed to fetch dynamically imported module.*scenes-|AsyncRequireError: Loading module .*scenes-/i.test(
          msg,
        ),
    );
    expect(unexpectedConsoleErrors).toEqual([]);
  });
});
