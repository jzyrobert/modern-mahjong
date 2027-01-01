import type { Locator, Page } from '@playwright/test';
import { expect, hermeticTest as test } from './_helpers';
import {
  BUDGET,
  dismissDice,
  overlaps,
  readPerf,
  setupThreeTableHooks,
  startSolo,
  waitForDealSettled,
  waitForDrawCue,
} from './_helpers-three-table';

setupThreeTableHooks();

test('the opening rolls wear the glass language and the lobby keeps a scene', async ({ page }) => {
  // Hold the modal open: it auto-dismisses after 3.5 s (`DISMISS_MS`), and
  // on a loaded shard the glass could vanish between its visibility wait
  // and the text assertions (round-7: 'Opening rolls' not found while the
  // hand was already dealt). The tap below still dismisses it.
  await page.addInitScript(() => {
    (globalThis as { __MAHJONG_TEST_HOLD_DICE__?: boolean }).__MAHJONG_TEST_HOLD_DICE__ = true;
  });
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click({ timeout: 20_000 });
  // Pre-game lobby: glass waiting room over the waiting table (walls
  // built, same TableScene the match mounts).
  await expect(page.getByTestId('lobby-3d')).toBeVisible();
  await expect(page.getByTestId('lobby-3d-backdrop')).toBeAttached();
  // Generous: the lobby scene builds the face atlas on the CPU and a
  // loaded CI shard renders it at a frame or two per second.
  await expect(page.getByTestId('lobby-table-3d')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Start match' }).click({ timeout: 30_000 });
  // Every match opens with the dice modal; under the 3D renderer it is
  // the dark-glass panel (micro-label, ivory dice), never the paper card.
  const glass = page.getByTestId('dice-ceremony-glass');
  await expect(glass.getByText('Opening rolls')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('dice-ceremony-paper')).toHaveCount(0);
  await expect(glass.getByText('Tap anywhere to dismiss', { exact: true })).toBeVisible();
  await dismissDice(page);
  await expect(page.getByTestId('own-hand-tile').first()).toBeVisible({ timeout: 20_000 });
  expect(errors, 'console / page errors').toEqual([]);
});

test('3D table mounts within budget with the classic hit-targets', async ({ page }) => {
  const errors: string[] = [];
  await startSolo(page, errors);

  // Seed 5 deals the user as dealer with 14 tiles — one projected
  // button per concealed tile, each with an accessible tile name.
  const tiles = page.getByTestId('own-hand-tile');
  await expect(tiles).toHaveCount(14);
  const label = await tiles.first().getAttribute('aria-label');
  expect(label).toMatch(/(man|pin|sou|wind|dragon)/);
  const box = await tiles.first().boundingBox();
  expect(box, 'hit-target has a projected rect').not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);

  // HUD chrome the tutorial + menu specs anchor to.
  await expect(page.getByTestId('open-settings')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open menu' })).toBeVisible();
  await expect(page.getByText(/\d+ left/i)).toBeVisible();
  // Desktop footer: the sort control is pinned to the right so the
  // claim strip can take the centre slot under the hand; while it is
  // the user's move that slot carries the turn chip ("your turn ·
  // discard" — seed 5 deals the user as dealer), centred under the
  // hand, and the status pill accounts for the dead wall beside the
  // live count.
  const vp = page.viewportSize()!;
  if (vp.width >= 768 && vp.height >= 600) {
    const sort = (await page.getByRole('button', { name: 'Sort by Suit' }).boundingBox())!;
    expect(sort.x).toBeGreaterThan(vp.width * 0.6);
    expect(sort.y + sort.height).toBeGreaterThan(box!.y + box!.height);
    // …but stops at the felt's near-right corner instead of running to
    // the footer's edge over the rail's bottom-right mitre (round-5): the
    // whole control (Manual is its last segment) ends ≥ 60 px short.
    const manual = (await page.getByRole('button', { name: 'Sort by Manual' }).boundingBox())!;
    expect(manual.x + manual.width).toBeLessThan(vp.width - 24 - 60);
    const chip = page.getByTestId('turn-chip');
    await expect(chip).toBeVisible();
    await expect(chip).toContainText(/discard/i);
    const cb = (await chip.boundingBox())!;
    expect(Math.abs(cb.x + cb.width / 2 - vp.width / 2)).toBeLessThan(40);
    expect(cb.y).toBeGreaterThan(box!.y + box!.height);
    await expect(page.getByLabel('Open players panel').getByText(/your turn|discard/i)).toHaveCount(
      0,
    );
    await expect(page.getByText(/14 dead/i)).toBeVisible();
  }

  const perf = await readPerf(page);
  expect(perf.peakDrawCalls).toBeLessThanOrEqual(BUDGET.drawCalls);
  expect(perf.peakTriangles).toBeLessThanOrEqual(BUDGET.triangles);
  expect(perf.programs).toBeLessThanOrEqual(BUDGET.programs);
  expect(errors, 'console / page errors').toEqual([]);
});

test('tapping a hand tile discards it and the wall cue draws', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  await startSolo(page, errors);
  const before = await page.evaluate(() => {
    const s = (
      globalThis as {
        __MAHJONG_TEST_GET_STATE__?: () => { state: { discards: Record<number, unknown[]> } };
      }
    ).__MAHJONG_TEST_GET_STATE__?.();
    return s?.state.discards[0]?.length ?? -1;
  });
  expect(before).toBe(0);
  // The canvas says nothing to a screen reader; this list does.
  const piles = page.getByTestId('seat-piles');
  await expect(piles.getByRole('heading')).toHaveCount(4);
  await expect(piles.locator('h2:text("You, East") + p')).toHaveText('no discards');

  await waitForDealSettled(page);
  // In perspective, the beveled edges overlap by up to 9px. A click just
  // inside either tile must belong to that tile regardless of DOM order.
  const hand = page.getByTestId('own-hand-tile');
  const misses = await hand.evaluateAll((tiles) => {
    const row = tiles
      .map((tile) => {
        const r = tile.getBoundingClientRect();
        return { tile, r, x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })
      .sort((a, b) => a.x - b.x);
    const misses: string[] = [];
    for (const [i, current] of row.entries()) {
      const hits = (x: number, target: typeof current) =>
        document.elementFromPoint(x, target.y)?.closest('[data-testid="own-hand-tile"]') ===
        target.tile;
      if (!hits(current.x, current)) misses.push(`center ${i}`);
      const next = row[i + 1];
      if (!next || current.r.right < next.r.left) continue;
      const edge = (current.x + next.x) / 2;
      if (!hits(edge - 2, current)) misses.push(`right edge ${i}`);
      if (!hits(edge + 2, next)) misses.push(`left edge ${i + 1}`);
    }
    return misses;
  });
  expect(misses).toEqual([]);
  // The pointer inset must leave the full keyboard outline uncut.
  await hand.nth(4).focus();
  await page.keyboard.press('Tab');
  await expect(hand.nth(5)).toBeFocused();
  await expect(hand.nth(5)).toHaveCSS('clip-path', 'none');
  await expect(hand.nth(5)).toHaveCSS('outline-style', 'solid');
  await hand.first().click();
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const s = (
            globalThis as {
              __MAHJONG_TEST_GET_STATE__?: () => {
                state: { discards: Record<number, unknown[]> };
              };
            }
          ).__MAHJONG_TEST_GET_STATE__?.();
          return s?.state.discards[0]?.length ?? -1;
        }),
      { timeout: 10_000 },
    )
    .toBe(1);
  await expect(piles.locator('h2:text("You, East") + p')).toHaveText(/^Discards: \S+ \S+$/);

  // Bots play out (zero pacing), then the user's draw cue appears on
  // the next wall tile; clicking it dispatches `{ t: 'draw' }`.
  const start = Date.now();
  while (Date.now() - start < 30_000) {
    if (
      await page
        .getByTestId('wall-draw-next')
        .isVisible()
        .catch(() => false)
    )
      break;
    if (
      await page
        .getByText('CLAIM?', { exact: true })
        .isVisible()
        .catch(() => false)
    ) {
      await page
        .getByText('Pass', { exact: true })
        .first()
        .click({ timeout: 2000 })
        .catch(() => {});
    }
    await page.waitForTimeout(200);
  }
  const cue = page.getByTestId('wall-draw-next');
  await expect(cue).toBeVisible();
  await expect(cue).toHaveAccessibleName('Draw next tile');
  await cue.click();
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const s = (
            globalThis as {
              __MAHJONG_TEST_GET_STATE__?: () => { state: { hasDrawn: boolean; turn: number } };
            }
          ).__MAHJONG_TEST_GET_STATE__?.();
          return s ? `${s.state.turn}:${s.state.hasDrawn}` : '';
        }),
      { timeout: 10_000 },
    )
    .toBe('0:true');
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(14);
  expect(errors, 'console / page errors').toEqual([]);
});

/** Hand tile ids in DOM order (the buttons re-key into display order). */
function domHandOrder(page: Page): Promise<number[]> {
  return page
    .getByTestId('own-hand-tile')
    .evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-tile-id'))));
}

/** Hand tile ids by projected position: rows top to bottom, left to right. */
function screenHandOrder(page: Page): Promise<number[]> {
  return page.getByTestId('own-hand-tile').evaluateAll((els) => {
    const items = els.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        id: Number(el.getAttribute('data-tile-id')),
        x: r.left + r.width / 2,
        y: r.top + r.height / 2,
        h: r.height,
      };
    });
    items.sort((a, b) => a.y - b.y);
    const rows: (typeof items)[] = [];
    for (const it of items) {
      const row = rows[rows.length - 1];
      if (row && Math.abs(it.y - row[0]!.y) <= row[0]!.h / 2) row.push(it);
      else rows.push([it]);
    }
    return rows.flatMap((row) => row.sort((a, b) => a.x - b.x).map((it) => it.id));
  });
}

/**
 * Order polls: a drag renders a full frame per pointer step and the
 * springs keep the loop busy for ~0.5 s after the release, so on a
 * loaded SwiftShader shard a single DOM read can queue for seconds.
 */
const POLL = { timeout: 15_000 };

function moved(ids: readonly number[], from: number, to: number): number[] {
  const next = ids.slice();
  const [m] = next.splice(from, 1);
  next.splice(to, 0, m!);
  return next;
}

/** Press on the `from`-th hand tile and carry it to the `to`-th tile's centre. */
async function dragHandTile(page: Page, from: number, to: number) {
  const tiles = page.getByTestId('own-hand-tile');
  const a = (await tiles.nth(from).boundingBox())!;
  const b = (await tiles.nth(to).boundingBox())!;
  const x0 = a.x + a.width / 2;
  const y0 = a.y + a.height / 2;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x0 + 8, y0, { steps: 2 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 - 10, { steps: 12 });
  await page.mouse.up();
}

function ownDiscardCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const s = (
      globalThis as {
        __MAHJONG_TEST_GET_STATE__?: () => { state: { discards: Record<number, unknown[]> } };
      }
    ).__MAHJONG_TEST_GET_STATE__?.();
    return s?.state.discards[0]?.length ?? -1;
  });
}

test('dragging a hand tile reorders it (switching to MANUAL) and a plain tap still discards', async ({
  page,
}) => {
  // Two drags, a keyboard move and a discard, each waiting on a spring
  // settle: a loaded CI shard needs the slow budget.
  test.slow();
  const errors: string[] = [];
  await startSolo(page, errors);
  await page.waitForTimeout(1500);
  const manual = page.getByRole('button', { name: 'Sort by Manual' });
  await expect(manual).toHaveAttribute('aria-pressed', 'false');
  const before = await domHandOrder(page);
  expect(before).toHaveLength(14);
  expect(await screenHandOrder(page)).toEqual(before);

  // Carry the first tile onto the fourth slot: the drag flips the sort
  // segment to MANUAL, the row re-flows behind it and nothing is discarded.
  await dragHandTile(page, 0, 3);
  await expect(manual).toHaveAttribute('aria-pressed', 'true');
  const expected = moved(before, 0, 3);
  await expect.poll(() => domHandOrder(page), POLL).toEqual(expected);
  await expect.poll(() => screenHandOrder(page), POLL).toEqual(expected);
  expect(await ownDiscardCount(page)).toBe(0);

  // Keyboard fallback: Shift+ArrowLeft walks the focused tile one slot back.
  await page.getByTestId('own-hand-tile').nth(3).focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => domHandOrder(page), POLL).toEqual(moved(expected, 3, 2));

  // A plain tap on the (now second) tile is still a discard (the hand
  // drops to 13; a bot may claim the tile, so the river is not asserted).
  await page.getByTestId('own-hand-tile').nth(1).click();
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(13, { timeout: 10_000 });
  expect(errors, 'console / page errors').toEqual([]);
});

test('phone portrait drag reorders within and across the two held rows', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 412, height: 700 });
  const errors: string[] = [];
  await startSolo(page, errors);
  await page.waitForTimeout(1800);
  await page.getByRole('button', { name: 'Sort by Manual' }).click();
  const before = await domHandOrder(page);
  expect(before).toHaveLength(14);
  expect(await screenHandOrder(page)).toEqual(before);

  // Same row: slot 0 → slot 3 (both on the back row of 7).
  await dragHandTile(page, 0, 3);
  const afterRow = moved(before, 0, 3);
  await expect.poll(() => domHandOrder(page), POLL).toEqual(afterRow);
  await expect.poll(() => screenHandOrder(page), POLL).toEqual(afterRow);

  // Across rows: slot 0 (back row) → slot 10 (front row) resolves by the
  // nearest slot centre in 2D, not by x alone.
  await dragHandTile(page, 0, 10);
  const afterCross = moved(afterRow, 0, 10);
  await expect.poll(() => domHandOrder(page), POLL).toEqual(afterCross);
  await expect.poll(() => screenHandOrder(page), POLL).toEqual(afterCross);
  expect(await ownDiscardCount(page)).toBe(0);

  await page.getByTestId('own-hand-tile').first().click();
  await expect(page.getByTestId('own-hand-tile')).toHaveCount(13, { timeout: 10_000 });
  expect(errors, 'console / page errors').toEqual([]);
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true, viewport: { width: 412, height: 700 } });

  /**
   * Press a hand tile, keep the finger still for `holdMs`, optionally carry
   * it to another tile, and let go.
   */
  async function press(page: Page, index: number, holdMs: number, carryTo?: number) {
    const tiles = page.getByTestId('own-hand-tile');
    const centre = async (i: number) => {
      const b = (await tiles.nth(i).boundingBox())!;
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const from = await centre(index);
    const to = carryTo === undefined ? undefined : await centre(carryTo);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: typeof from) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });
    await touch('touchStart', from);
    await page.waitForTimeout(holdMs);
    for (let step = 1; to && step <= 12; step++) {
      const k = step / 12;
      await touch('touchMove', {
        x: from.x + (to.x - from.x) * k,
        y: from.y + (to.y - from.y) * k,
      });
    }
    await touch('touchEnd');
    await cdp.detach();
  }

  const manualSort = (page: Page) => page.getByRole('button', { name: 'Sort by Manual' });

  test('a slow tap discards the tile and leaves the sorting alone', async ({ page }) => {
    test.slow();
    // A phone sends no click after a long press; desktop Chromium does.
    await page.addInitScript(() => {
      let touchedAt = Number.POSITIVE_INFINITY;
      window.addEventListener(
        'pointerdown',
        (e) => {
          touchedAt = e.pointerType === 'touch' ? e.timeStamp : Number.POSITIVE_INFINITY;
        },
        true,
      );
      window.addEventListener(
        'click',
        (e) => {
          if (e.isTrusted && e.timeStamp - touchedAt > 500) e.stopImmediatePropagation();
        },
        true,
      );
    });
    await startSolo(page, []);
    await waitForDealSettled(page);
    const tiles = page.getByTestId('own-hand-tile');
    const slowTapDiscards = async (tile: Locator, holdMs: number) => {
      const id = Number(await tile.getAttribute('data-tile-id'));
      await press(page, (await domHandOrder(page)).indexOf(id), holdMs);
      await expect.poll(() => domHandOrder(page), POLL).not.toContain(id);
      await expect(tiles).toHaveCount(13);
      await expect(manualSort(page)).toHaveAttribute('aria-pressed', 'false');
    };
    await slowTapDiscards(tiles.first(), 300);

    await waitForDrawCue(page);
    await page.getByTestId('wall-draw-next').dispatchEvent('click');
    await expect(tiles).toHaveCount(14, POLL);
    await waitForDealSettled(page);
    await slowTapDiscards(page.getByRole('button', { name: 'just drawn' }), 1000);
  });

  test('a slow tap selects a tile once when discards are confirmed', async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem('mj.settings.v1', JSON.stringify({ confirmDiscard: true })),
    );
    await startSolo(page, []);
    await waitForDealSettled(page);
    const tiles = page.getByTestId('own-hand-tile');
    await press(page, 1, 300);
    await expect(tiles.nth(1)).toHaveAttribute('aria-pressed', 'true');
    // The click that follows is not a second tap, which would confirm.
    await page.waitForTimeout(300);
    await expect(tiles).toHaveCount(14);
    await press(page, 1, 60);
    await expect(tiles).toHaveCount(13);
  });

  test('a held tile can be carried to a new place without being discarded', async ({ page }) => {
    await startSolo(page, []);
    await waitForDealSettled(page);
    const before = await domHandOrder(page);
    await press(page, 0, 300, 3);
    await expect.poll(() => domHandOrder(page), POLL).toEqual(moved(before, 0, 3));
    await expect(manualSort(page)).toHaveAttribute('aria-pressed', 'true');
    expect(await ownDiscardCount(page)).toBe(0);
  });
});

test('the discard flight stretches under the slow-motion seam and carries the gold pulse', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const g = globalThis as {
      __MAHJONG_TEST_MOTION_SLOWMO__?: number;
      __MAHJONG_TEST_BOT_PACE_MS__?: number;
    };
    g.__MAHJONG_TEST_MOTION_SLOWMO__ = 13;
    g.__MAHJONG_TEST_BOT_PACE_MS__ = 8000;
  });
  const errors: string[] = [];
  await startSolo(page, errors);
  const tileId = Number(
    await page.getByTestId('own-hand-tile').nth(3).getAttribute('data-tile-id'),
  );
  // Wait for the deal to land and the loop to go idle with the tapped
  // tile settled in the hand (no flight) — a fixed pause let a loaded
  // shard click while the dispense was still in the air and the poll then
  // saw the tile still in zone `hand` after 8 s.
  await page.waitForFunction(
    (id) => {
      const g = globalThis as {
        __MAHJONG_PERF__?: { idle?: boolean };
        __MAHJONG_TABLE_3D_DEBUG__?: () => {
          tiles: { id: number; zone: string | null; flight: unknown | null }[];
        } | null;
      };
      const t = g.__MAHJONG_TABLE_3D_DEBUG__?.()?.tiles.find((x) => x.id === id);
      return g.__MAHJONG_PERF__?.idle === true && t?.zone === 'hand' && t.flight === null;
    },
    tileId,
    { timeout: 20_000 },
  );
  // The tapped tile leaves the hand on a stretched discard arc (320 ms ×
  // 13) — the `match-discard-flight` recipe relies on catching it mid-air.
  // The poll runs alongside the click: on a loaded SwiftShader shard the
  // click's actionability wait alone can eat most of the 4.2 s flight,
  // and the poll must be watching before the tile takes off.
  await Promise.all([
    expect
      .poll(
        () =>
          page.evaluate((id) => {
            const dbg = (
              globalThis as {
                __MAHJONG_TABLE_3D_DEBUG__?: () => {
                  tiles: {
                    id: number;
                    zone: string | null;
                    flight: { kind: string; ms: number } | null;
                  }[];
                } | null;
              }
            ).__MAHJONG_TABLE_3D_DEBUG__?.();
            const t = dbg?.tiles.find((x) => x.id === id);
            return t ? `${t.zone}:${t.flight?.kind ?? 'none'}:${t.flight?.ms ?? 0}` : 'missing';
          }, tileId),
        { timeout: 8_000, intervals: [50, 100, 100, 200] },
      )
      .toBe('discard:discard:4160'),
    page.getByTestId('own-hand-tile').nth(3).dispatchEvent('click'),
  ]);
  expect(errors, 'console / page errors').toEqual([]);
});

test('a win stamps the glass result card and the next hand shuffles without the classic overlays', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    // Headless Chromium has no audio sink: the shuffle sound's play()
    // promise is rejected when the ceremony's stop fades it out. That is
    // the media element, not the table.
    if (m.type() === 'error' && !/play\(\) request was interrupted/.test(m.text()))
      errors.push(m.text());
  });
  page.on('pageerror', (e) => {
    if (!/play\(\) request was interrupted/.test(String(e))) errors.push(String(e));
  });
  // Hold the shuffle ceremony for 6 s (the app runs 1.7 s) so the flag
  // and the pill can be read on a SwiftShader shard that paints a frame
  // or two per second.
  await page.addInitScript(() => {
    (globalThis as { __MAHJONG_TEST_SHUFFLE_MS__?: number }).__MAHJONG_TEST_SHUFFLE_MS__ = 6000;
  });
  await page.goto('/');
  // The `win` lesson deals a complete hand: declaring tsumo resolves it.
  // The launcher hook is installed by the transport provider after
  // hydration, so wait for it rather than firing on `load`.
  await page.waitForFunction(
    () =>
      typeof (globalThis as { __MAHJONG_TEST_START_TUTORIAL__?: unknown })
        .__MAHJONG_TEST_START_TUTORIAL__ === 'function',
    null,
    { timeout: 20_000 },
  );
  await page.evaluate(() => {
    (
      globalThis as { __MAHJONG_TEST_START_TUTORIAL__?: (id: string) => void }
    ).__MAHJONG_TEST_START_TUTORIAL__?.('win');
  });
  await expect(page.getByTestId('own-hand-tile').first()).toBeVisible({ timeout: 20_000 });
  // Dispatched clicks: the coach-mark CTA and the declare button sit over
  // a canvas that paints at a frame or two per second on a loaded
  // SwiftShader shard, so Playwright's stability wait can outlast the test.
  const next = page.getByTestId('tutorial-next').first();
  await next.waitFor({ timeout: 15_000 });
  await next.dispatchEvent('click');
  const declare = page.getByRole('button', { name: /Declare win/ });
  await declare.waitFor({ timeout: 20_000 });
  await declare.dispatchEvent('click');
  // The result opens with one gold seal and no second dismissal.
  await expect(page.getByTestId('win-stamp')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('result-veil-card')).toBeVisible();
  await expect(page.getByText('WINNER', { exact: true })).toHaveCount(0);
  // No control should sit under the seal.
  await page.waitForTimeout(700);
  const seal = (await page.getByTestId('win-stamp').boundingBox())!;
  const controls = await page
    .getByTestId('result-veil-card')
    .getByRole('button')
    .evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height, name: el.textContent };
      }),
    );
  expect(controls.length).toBeGreaterThan(0);
  for (const c of controls) expect(overlaps(c, seal), `${c.name} under the 和 seal`).toBe(false);
  await expect(page.getByText('Tap anywhere to dismiss', { exact: true })).toHaveCount(0);
  // Finish the lesson and start the next hand: the between-hand shuffle
  // is the glass 洗牌 pill over the table, never the cream token ring.
  const done = page.getByRole('button', { name: 'Done' });
  await done.waitFor({ timeout: 15_000 });
  await done.dispatchEvent('click');
  await page.evaluate(() => {
    (globalThis as { __MAHJONG_TEST_GET_TUTORIAL__?: () => { dismissCompletion: () => void } })
      .__MAHJONG_TEST_GET_TUTORIAL__?.()
      .dismissCompletion();
  });
  const startNext = page.getByRole('button', { name: 'Start next hand' });
  await startNext.waitFor({ timeout: 15_000 });
  await startNext.dispatchEvent('click');
  await expect(page.getByTestId('shuffle-pill')).toBeVisible({ timeout: 10_000 });
  // The store flag drives the table's slow dispense while the pill is up.
  const shuffling = await page.evaluate(
    () =>
      (
        globalThis as { __MAHJONG_TEST_GET_STATE__?: () => { shuffling?: boolean } }
      ).__MAHJONG_TEST_GET_STATE__?.().shuffling,
  );
  expect(shuffling).toBe(true);
  await expect(page.getByText('Shuffling…')).toHaveCount(0);
  await expect(page.getByTestId('shuffle-pill')).toBeHidden({ timeout: 15_000 });
  expect(errors, 'console / page errors').toEqual([]);
});

interface HintRect {
  left: number;
  top: number;
  width: number;
  height: number;
}
interface HintDebug {
  tileId: number;
  faceRect: HintRect | null;
  markerRect: HintRect | null;
}

/** The discard hint as the scene renders it (`TableDebugSnapshot.hint`). */
function readHint(page: Page): Promise<HintDebug | null> {
  return page.evaluate(
    () =>
      (
        globalThis as { __MAHJONG_TABLE_3D_DEBUG__?: () => { hint: HintDebug | null } | null }
      ).__MAHJONG_TABLE_3D_DEBUG__?.()?.hint ?? null,
  );
}

/** Every edge of the frame's stroke within `tol` px of the tile's printed face. */
function hugs(h: HintDebug | null, tol = 4): h is HintDebug & { markerRect: HintRect } {
  if (!h?.faceRect || !h.markerRect) return false;
  const f = h.faceRect;
  const m = h.markerRect;
  return (
    Math.abs(m.left - f.left) <= tol &&
    Math.abs(m.top - f.top) <= tol &&
    Math.abs(m.left + m.width - (f.left + f.width)) <= tol &&
    Math.abs(m.top + m.height - (f.top + f.height)) <= tol
  );
}

for (const vp of [
  { name: 'phone', width: 412, height: 700 },
  { name: 'desktop', width: 1440, height: 900 },
]) {
  test(`the discard-hint frame hugs the hinted tile face on ${vp.name} and follows it through a drag`, async ({
    page,
  }) => {
    test.slow();
    await page.setViewportSize({ width: vp.width, height: vp.height });
    // Settings live in localStorage before boot (the shot verifier seeds
    // them the same way).
    await page.addInitScript(() => {
      try {
        const key = 'mj.settings.v1';
        const cur = JSON.parse(localStorage.getItem(key) || '{}');
        localStorage.setItem(key, JSON.stringify({ ...cur, discardHint: true }));
      } catch {}
    });
    const errors: string[] = [];
    await startSolo(page, errors);
    await waitForDealSettled(page);
    // The hint is scene geometry (`TableScene.hintFrame`); the HUD keeps
    // only a zero-visual marker under the shared testid.
    const marker = page.getByTestId('hand-tile-recommended');
    await expect(marker).toHaveCount(1, { timeout: 15_000 });
    await expect(marker).toHaveCSS('border-style', 'none');
    // The frame fades in once the hinted tile has landed, then hugs the
    // printed face — not the taller box the tap target projects.
    await expect.poll(() => readHint(page).then((h) => hugs(h)), POLL).toBe(true);
    const before = await readHint(page);
    if (!hugs(before)) throw new Error('hint frame missing');
    const canvas = (await page.getByTestId('table-3d').locator('canvas').first().boundingBox())!;
    const button = (await page
      .locator(`[data-testid="own-hand-tile"][data-tile-id="${before.tileId}"]`)
      .boundingBox())!;
    // …and sits inside that tile's tap target (canvas px → page px).
    const m = before.markerRect;
    expect(canvas.x + m.left).toBeGreaterThanOrEqual(button.x - 4);
    expect(canvas.x + m.left + m.width).toBeLessThanOrEqual(button.x + button.width + 4);
    expect(canvas.y + m.top).toBeGreaterThanOrEqual(button.y - 4);
    expect(canvas.y + m.top + m.height).toBeLessThanOrEqual(button.y + button.height + 4);

    // Carry the hinted tile five slots along (across the held rows on
    // the phone): the frame rides the tile's pose, so it hugs the face
    // at the new slot without a re-projection lag.
    const order = await domHandOrder(page);
    const from = order.indexOf(before.tileId);
    expect(from).toBeGreaterThanOrEqual(0);
    const to = from < 7 ? from + 5 : from - 5;
    await dragHandTile(page, from, to);
    await expect.poll(() => domHandOrder(page), POLL).toEqual(moved(order, from, to));
    await expect
      .poll(
        () =>
          readHint(page).then(
            (h) =>
              h?.tileId === before.tileId &&
              hugs(h) &&
              Math.abs(h.markerRect.left - before.markerRect.left) > 10,
          ),
        POLL,
      )
      .toBe(true);

    // Perf: the frame and the cue halo are one mesh, one material and
    // one texture (round-5: the separate hint quad added a draw call),
    // so a hint state stays at the table's 13, which includes the
    // tiles' contact shading; once the discard
    // round-trips to the draw cue (the halo's first frame on this table)
    // nothing new compiles — and the hint is gone while the user has yet
    // to draw.
    const withHint = await readPerf(page);
    expect(withHint.peakDrawCalls).toBeLessThanOrEqual(13);
    await page
      .locator(`[data-testid="own-hand-tile"][data-tile-id="${before.tileId}"]`)
      .dispatchEvent('click');
    await waitForDrawCue(page);
    await expect.poll(() => readHint(page), POLL).toBeNull();
    await page.waitForTimeout(600);
    expect((await readPerf(page)).programs).toBe(withHint.programs);

    // Both inputs should draw from the same wall. The cue returns to a
    // status label as soon as a tile is in hand, with no second draw.
    const wall = await page.getByTestId('wall-draw-next').evaluate((el) => {
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      return {
        layout: Math.min(Number.parseFloat(style.width), Number.parseFloat(style.height)),
        projected: Math.min(box.width, box.height),
      };
    });
    expect(wall.layout).toBeGreaterThanOrEqual(44);
    // A fractional translation can report a 44px box as 43.999992px.
    // Keep the exact CSS minimum and allow only float noise on screen.
    expect(wall.projected).toBeGreaterThanOrEqual(44 - 0.001);
    const chip = page.getByTestId('turn-chip');
    await expect(chip).toHaveRole('button');
    await expect(chip).toHaveAccessibleName(/your turn · draw/i);
    if (vp.name === 'desktop') await chip.press('Enter');
    else await chip.click();
    await expect(chip).toContainText(/discard/i);
    await expect(chip).not.toHaveRole('button');
    await expect(page.getByTestId('wall-draw-next')).toHaveCount(0);
    const tiles = page.getByTestId('own-hand-tile');
    await expect(tiles).toHaveCount(14);
    if (vp.name === 'desktop') {
      await expect(tiles.last()).toBeFocused();
      // This tile occupies a fixed slot. Trying to move it must not discard it.
      await waitForDealSettled(page);
      const r = (await tiles.last().boundingBox())!;
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 12, y, { steps: 4 });
      await page.mouse.up();
      await expect(tiles).toHaveCount(14);
      await expect(chip).toContainText(/discard/i);
    }
    expect(errors, 'console / page errors').toEqual([]);
  });
}
