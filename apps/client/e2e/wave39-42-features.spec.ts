import type { GameState } from '@mahjong/game-logic';
import type { Page } from '@playwright/test';
import { expect, pinPuzzleDate, test } from './_helpers';
import { endHandInDraw } from './_helpers-focus';

/**
 * End-to-end coverage for Wave 39–42 fixes:
 *   1. `#683`: `#hash`-relocated invite URLs (`/?join=HASH2&renderer=classic#lobby`,
 *      rewritten by Expo Router web to `/#lobby?join=HASH2&renderer=classic`)
 *      still trigger `confirm-leave-match-modal`; clicking Stay strips `join`
 *      while preserving `renderer=classic` and `#lobby`, and Resume match
 *      restores the original solo match. (`HASH2` is used instead of `HASH1`
 *      because `1` is excluded from protocol `CODE_ALPHABET`.)
 *   2. `#685`: `/calculator` includes the `+ <winningTile>` suffix in Hand
 *      Structure for both discard and waiting hands; `/tiles` injects
 *      `#mahjong-pocket-card-print-styles` while the pocket card is mounted
 *      and removes it from `document.head` on in-app navigation back to `/`.
 *   3. `#685`: `/puzzle?drill=defense-folding` comparison card keeps
 *      defense-first preference and never prints inverted offensive reasons
 *      for a risky wrong discard under "Why was the optimal discard better?".
 *   4. `#669`: Classic `ResultPanel` sets `inert` and `aria-hidden="true"` on
 *      the background table on both desktop and mobile so keyboard `Tab` /
 *      `Shift+Tab` never enters the background table.
 *
 * All tests use the hermetic `test` fixture from `./_helpers` with local stubs
 * so zero live network requests leave Chromium.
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

function trackErrors(page: Page): { consoleErrors: string[]; pageErrors: string[] } {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  return { consoleErrors, pageErrors };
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

async function startSoloMatch(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(14, { timeout: 15_000 });
}

test.describe('Wave 39–42 features: #hash invites, calculator +tile, print CSS cleanup, defense folding & ResultPanel inert', () => {
  test('#hash-relocated invite URL triggers confirm-leave, Stay preserves safe params & #lobby, and Resume restores (#683)', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);

    await page.route(
      (url) => /^\/lobbies\/[^/]+$/.test(url.pathname) && url.pathname !== '/lobbies/summary',
      async (route) => {
        if (route.request().resourceType() !== 'fetch') {
          await route.fallback();
          return;
        }
        const code =
          route.request().url().split('/').pop()?.split('?')[0]?.toUpperCase() ?? 'HASH2';
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: JSON.stringify({
            ok: true,
            lobby: {
              code,
              hostName: 'Host',
              humanCount: 1,
              botCount: 0,
              totalSeats: 4,
              isInProgress: false,
              rules: SAMPLE_RULES,
              viewers: 0,
              matchLength: 'endless',
              payoutMode: 'linear',
              extendedYaku: false,
            },
          }),
        });
      },
    );

    await page.addInitScript(() => {
      (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 5;
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await startSoloMatch(page);
    const originalSeed = await readEngineSeed(page);

    await page.goto('/?join=HASH2&renderer=classic#lobby');

    const modal = page.getByTestId('confirm-leave-match-modal');
    const stayBtn = page.getByTestId('confirm-leave-match-stay');
    const resumeBtn = page.getByTestId('resume-match-button');

    await expect(modal).toBeVisible({ timeout: 10_000 });
    await expect(stayBtn).toBeFocused();

    // Verify Expo Router relocated the query string behind `#lobby`.
    const beforeStay = new URL(page.url());
    expect(beforeStay.hash.startsWith('#lobby')).toBe(true);

    await stayBtn.click();
    await expect(modal).not.toBeVisible();

    const afterStay = new URL(page.url());
    expect(afterStay.searchParams.has('join')).toBe(false);
    expect(afterStay.searchParams.has('spectate')).toBe(false);
    const [fragment, hashQuery = ''] = afterStay.hash.slice(1).split('?');
    const hashParams = new URLSearchParams(hashQuery);
    expect(fragment).toBe('lobby');
    expect(hashParams.has('join')).toBe(false);
    expect(hashParams.has('spectate')).toBe(false);
    expect(afterStay.searchParams.get('renderer') ?? hashParams.get('renderer')).toBe('classic');

    await expect(resumeBtn).toBeVisible();
    await resumeBtn.click();
    await expect(page.getByTestId('own-hand-tile')).toHaveCount(14, { timeout: 15_000 });
    await expect(modal).toHaveCount(0);
    expect(await readEngineSeed(page)).toBe(originalSeed);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('/calculator includes + winningTile in Hand Structure and /tiles removes pocket print CSS on leave (#685)', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    // Part 1: /calculator keeps the `+ <tile>` suffix in Hand Structure.
    await page.goto('/calculator');
    const input = page.getByTestId('calculator-notation-input');
    const structure = page.getByTestId('calculator-hand-structure');
    await expect(input).toBeVisible({ timeout: 15_000 });

    // 14-tile discard hand with `+ 9s`: both 789s and the isolated `+ 9s` render (2 total).
    await input.fill('123m456p789s23m55p + 9s');
    await expect(structure).toBeVisible({ timeout: 10_000 });
    await expect(structure).toContainText(/Completed sets\D*3/);
    await expect(structure).toContainText(/Pairs\D*1/);
    await expect(structure).toContainText(/Proto-melds\D*1/);
    await expect(structure).toContainText(/Isolated tiles\D*1/);
    await expect(structure.getByLabel('9 sou')).toHaveCount(2);

    // 13-tile waiting hand with `+ 2m`: 22m + 2m forms a 4th completed set (triplet).
    await input.fill('123m456p789s22m + 2m');
    await expect(structure).toContainText(/Completed sets\D*4/);
    await expect(structure).not.toContainText('Pairs');
    await expect(structure).not.toContainText('Isolated tiles');
    await expect(structure.getByLabel('2 man')).toHaveCount(4);

    // Part 2: /tiles injects #mahjong-pocket-card-print-styles only while mounted
    // and removes it cleanly on in-app navigation back to `/`.
    await page.goto('/');
    await expect(page.getByTestId('tile-reference-link')).toBeVisible({ timeout: 15_000 });
    await page.evaluate(() => {
      (globalThis as { __W43_SPA_ALIVE__?: boolean }).__W43_SPA_ALIVE__ = true;
    });
    expect(await page.locator('#mahjong-pocket-card-print-styles').count()).toBe(0);

    await page.getByTestId('tile-reference-link').click();
    await expect(page.getByTestId('pocket-mode')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('pocket-mode').click();
    await expect(page.getByTestId('pocket-card')).toBeVisible({ timeout: 10_000 });
    expect(await page.locator('#mahjong-pocket-card-print-styles').count()).toBe(1);

    await page.getByTestId('tiles-back').click();
    await expect(page.getByTestId('tile-reference-link')).toBeVisible({ timeout: 15_000 });
    expect(
      await page.evaluate(() => (globalThis as { __W43_SPA_ALIVE__?: boolean }).__W43_SPA_ALIVE__),
    ).toBe(true);
    expect(await page.locator('#mahjong-pocket-card-print-styles').count()).toBe(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('/puzzle?drill=defense-folding keeps defense-first comparison reasons (#685)', async ({
    page,
  }) => {
    await pinPuzzleDate(page);
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto('/puzzle?drill=defense-folding');
    const drillCard = page.getByTestId('drill-card');
    const opponentCtx = page.getByTestId('drill-opponent-context');
    const hand = page.getByTestId('puzzle-hand');

    await expect(drillCard).toBeVisible({ timeout: 15_000 });
    await expect(opponentCtx).toBeVisible();
    await expect(hand).toBeVisible();

    // Pick a risky tile matching the opponent's exposed flush suit that is not
    // among their genbutsu discards.
    const riskyChoice = await page.evaluate(() => {
      const opp = document.querySelector('[data-testid="drill-opponent-context"]');
      const rack = document.querySelector('[data-testid="puzzle-hand"]');
      if (!opp || !rack) return null;
      const oppLabels = Array.from(opp.querySelectorAll('[aria-label]')).map(
        (el) => el.getAttribute('aria-label') ?? '',
      );
      const suitCounts = new Map<string, number>();
      for (const lbl of oppLabels) {
        const m = lbl.match(/^\d (man|pin|sou)$/);
        if (m) suitCounts.set(m[1]!, (suitCounts.get(m[1]!) ?? 0) + 1);
      }
      const flushSuit = [...suitCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      if (!flushSuit) return null;
      const oppDiscardSet = new Set(oppLabels);
      const buttons = Array.from(rack.querySelectorAll('button[aria-label^="Discard "]'));
      // Prefer a middle tile (3–7) of the dangerous flush suit not in opponent's labels.
      const middle = buttons.find((btn) => {
        const tile = (btn.getAttribute('aria-label') ?? '').replace(/^Discard /, '');
        const m = tile.match(/^(\d) (man|pin|sou)$/);
        return (
          m &&
          m[2] === flushSuit &&
          Number(m[1]) >= 3 &&
          Number(m[1]) <= 7 &&
          !oppDiscardSet.has(tile)
        );
      });
      const fallback = buttons.find((btn) => {
        const tile = (btn.getAttribute('aria-label') ?? '').replace(/^Discard /, '');
        return tile.endsWith(` ${flushSuit}`) && !oppDiscardSet.has(tile);
      });
      return (middle ?? fallback)?.getAttribute('aria-label') ?? null;
    });

    expect(riskyChoice).not.toBeNull();
    await hand.getByRole('button', { name: riskyChoice! }).click();

    const compareCard = page.getByTestId('puzzle-discard-compare');
    await expect(compareCard).toBeVisible({ timeout: 10_000 });
    await expect(compareCard).toContainText('Why was the optimal discard better?');
    await expect(compareCard).toContainText('Safer discard against table threats');

    const metrics = await compareCard.evaluate((el) => {
      const text = el.textContent ?? '';
      const dangerMatches = [...text.matchAll(/Danger\D*(\d+)/gi)].map((m) => Number(m[1]));
      const shantenMatches = [...text.matchAll(/Shanten\D*(\d+)/gi)].map((m) => Number(m[1]));
      const ukeireMatches = [...text.matchAll(/Ukeire\D*(\d+)/gi)].map((m) => Number(m[1]));
      return { dangerMatches, shantenMatches, ukeireMatches, text };
    });

    // Optimal discard must be strictly safer than the risky pick.
    expect(metrics.dangerMatches.length).toBeGreaterThanOrEqual(2);
    expect(metrics.dangerMatches[0]!).toBeLessThan(metrics.dangerMatches[1]!);

    // Never show inverted offensive reasons when the optimal safe fold does not win them.
    if (
      metrics.shantenMatches.length >= 2 &&
      metrics.shantenMatches[0]! >= metrics.shantenMatches[1]!
    ) {
      expect(metrics.text).not.toContain('Closer to tenpai (lower shanten)');
    }
    if (
      metrics.shantenMatches.length >= 2 &&
      metrics.ukeireMatches.length >= 2 &&
      (metrics.shantenMatches[0]! > metrics.shantenMatches[1]! ||
        metrics.ukeireMatches[0]! <= metrics.ukeireMatches[1]!)
    ) {
      expect(metrics.text).not.toContain('More unseen improving copies');
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  for (const [shell, viewport, backdropTestId] of [
    ['desktop', { width: 1280, height: 800 }, 'desktop-table-backdrop'],
    ['mobile', { width: 412, height: 906 }, 'mobile-table-backdrop'],
  ] as const) {
    test(`Classic ${shell} ResultPanel sets inert/aria-hidden on background and keeps Tab out of table (#669)`, async ({
      page,
    }) => {
      const { consoleErrors, pageErrors } = trackErrors(page);
      await page.addInitScript(() => {
        (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 5;
      });
      await page.setViewportSize(viewport);
      await startSoloMatch(page);

      const backdrop = page.getByTestId(backdropTestId);
      await expect(backdrop).toBeVisible();
      await expect(backdrop).not.toHaveAttribute('inert');
      await expect(backdrop).not.toHaveAttribute('aria-hidden', 'true');

      // Dismiss the opening dice ceremony before resolving the hand so its
      // root-level overlay isn't still mounted alongside ResultPanel.
      const openingRolls = page.getByText('Opening rolls');
      if (await openingRolls.isVisible().catch(() => false)) {
        await openingRolls.click({ timeout: 2_000 }).catch(() => {});
      }
      await expect(openingRolls).toHaveCount(0, { timeout: 5_000 });

      await endHandInDraw(page);

      const resultPanel = page.getByRole('region', { name: /^Drawn game/ });
      await expect(backdrop).toHaveAttribute('inert');
      await expect(backdrop).toHaveAttribute('aria-hidden', 'true');
      await expect(resultPanel).toBeFocused();

      const backdropContainsResult = await page.evaluate((id) => {
        const bg = document.querySelector(`[data-testid="${id}"]`);
        const panel = document.querySelector('[role="region"][aria-label^="Drawn game"]');
        return Boolean(bg && panel && bg.contains(panel));
      }, backdropTestId);
      expect(backdropContainsResult).toBe(false);

      // Step forward with Tab past the end of ResultPanel: focus must never
      // enter the inert background table, and ResultPanel controls must be reachable.
      let sawStartNextHand = false;
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press('Tab');
        const check = await page.evaluate((id) => {
          const active = document.activeElement;
          const bg = document.querySelector(`[data-testid="${id}"]`);
          const panel = document.querySelector('[role="region"][aria-label^="Drawn game"]');
          return {
            tag: active?.tagName ?? '',
            isBody: active === document.body,
            inBackdrop: Boolean(bg && active && bg.contains(active)),
            inPanel: Boolean(panel && active && panel.contains(active)),
            text: active?.textContent?.trim() ?? '',
            ariaLabel: active?.getAttribute('aria-label') ?? '',
          };
        }, backdropTestId);
        expect(check.inBackdrop).toBe(false);
        if (!check.isBody) {
          expect(check.inPanel).toBe(true);
        }
        if (check.text.includes('Start next hand') || check.ariaLabel.includes('Start next hand')) {
          sawStartNextHand = true;
        }
        if (check.isBody && sawStartNextHand) break;
      }
      expect(sawStartNextHand).toBe(true);

      await page.keyboard.press('Shift+Tab');
      const shiftInBackdrop = await page.evaluate((id) => {
        const active = document.activeElement;
        const bg = document.querySelector(`[data-testid="${id}"]`);
        return Boolean(bg && active && bg.contains(active));
      }, backdropTestId);
      expect(shiftInBackdrop).toBe(false);

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    });
  }
});
