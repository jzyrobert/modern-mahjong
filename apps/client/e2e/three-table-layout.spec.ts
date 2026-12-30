import type { GameState } from '@mahjong/game-logic';
import type { Page } from '@playwright/test';
import { expect, hermeticTest as test } from './_helpers';
import {
  type Box,
  BUDGET,
  dismissDice,
  handTileBoxes,
  overlaps,
  readPerf,
  setupThreeTableHooks,
  startSolo,
  waitForCameraSettled,
  waitForDealSettled,
} from './_helpers-three-table';

setupThreeTableHooks();

/** Every tile of the player's hand, which an empty or hidden row can't pass for. */
async function wholeHand(page: Page): Promise<Box[]> {
  const hand = await handTileBoxes(page);
  expect(hand.length).toBeGreaterThanOrEqual(13);
  expect(hand.every((tile) => tile.height > 0)).toBe(true);
  return hand;
}

test('phone portrait holds the hand near the camera at ≥ 44 px per tile', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  const errors: string[] = [];
  await startSolo(page, errors);
  await waitForDealSettled(page);
  await expect(page.getByTestId('table-3d')).toHaveAttribute(
    'data-viewport-class',
    'phone-portrait',
  );
  // Every own-hand hit-target is at least 44 CSS px wide and the 14
  // tiles occupy two rows (the held hand splits 7 + 7).
  const tiles = page.getByTestId('own-hand-tile');
  await expect(tiles).toHaveCount(14);
  const boxes = await tiles.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    }),
  );
  for (const b of boxes) {
    expect(b.width).toBeGreaterThanOrEqual(44);
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.left).toBeGreaterThanOrEqual(0);
    expect(b.left + b.width).toBeLessThanOrEqual(412);
  }
  const rows = new Set(boxes.map((b) => Math.round(b.top / 20)));
  expect(rows.size).toBe(2);
  // Seat strip under the chrome carries the three opponents.
  const strip = page.getByTestId('seat-strip');
  await expect(strip).toBeVisible();
  const stripBox = (await strip.boundingBox())!;
  expect(stripBox.y).toBeLessThan(120);
  // The chrome pill carries the dead-wall count on portrait too ("69 left
  // · 14 dead"): the plate's own tally is ~5 px there (round-5 critic).
  await expect(page.getByText(/14 dead/i)).toBeVisible();
  // The hand sits below the table band: the strip and the hand never overlap.
  expect(Math.min(...boxes.map((b) => b.top))).toBeGreaterThan(stripBox.y + stripBox.height);
  const rack = page.getByTestId('mobile-walnut-rack');
  await expect(rack).toBeVisible();
  await expect(rack).toHaveCSS('pointer-events', 'none');
  const rackBox = (await rack.boundingBox())!;
  expect(rackBox.y).toBeLessThanOrEqual(Math.min(...boxes.map((b) => b.top)));
  expect(rackBox.y + rackBox.height).toBeGreaterThanOrEqual(
    Math.max(...boxes.map((b) => b.top + b.height)),
  );
  // The action tray sits between the hand and the footer: the turn chip
  // (it is the user's turn — dealer) reads "Your turn · discard" below
  // every hand tile and above the sort control; the chrome pill carries
  // no turn chip on portrait.
  const chip = page.getByTestId('turn-chip');
  await expect(chip).toBeVisible();
  await expect(chip).toContainText(/your turn · discard/i);
  const chipBox = (await chip.boundingBox())!;
  const handBottom = Math.max(...boxes.map((b) => b.top + b.height));
  expect(chipBox.y).toBeGreaterThanOrEqual(handBottom);
  const sortBox = (await page.getByRole('button', { name: 'Sort by Suit' }).boundingBox())!;
  expect(chipBox.y + chipBox.height).toBeLessThanOrEqual(sortBox.y);
  expect(chipBox.height).toBeGreaterThanOrEqual(36);
  expect(sortBox.height).toBeGreaterThanOrEqual(44 - 0.001);
  await expect(page.getByLabel('Open players panel').getByText(/discard/i)).toHaveCount(0);
  // The tray's resting readout beside the turn chip: before the first
  // discard it names the dealer who opens (the user, seed 5) and the
  // prevailing wind; it never overlaps the chip or the footer.
  const tableChip = page.getByTestId('table-chip');
  await expect(tableChip).toBeVisible();
  await expect(tableChip).toHaveAttribute('aria-label', /You open · 東 round/);
  const tableChipBox = (await tableChip.boundingBox())!;
  expect(tableChipBox.x + tableChipBox.width).toBeLessThanOrEqual(chipBox.x);
  const middle = (b: Box) => b.y + b.height / 2;
  expect(Math.abs(middle(tableChipBox) - middle(chipBox))).toBeLessThanOrEqual(1);
  expect(tableChipBox.y).toBeGreaterThanOrEqual(handBottom);
  expect(tableChipBox.y + tableChipBox.height).toBeLessThanOrEqual(sortBox.y);

  // River zoom: tapping the discards region eases the camera into the
  // river block; the hand stays put (same hit-target rects, within a
  // few px) and the exit pill brings the full table back.
  const table = page.getByTestId('table-3d');
  await expect(table).toHaveAttribute('data-river-zoom', 'false');
  const region = page.getByTestId('shared-discards-region');
  await expect(region).toHaveAccessibleName('Zoom into the discards');
  const zoomT0 = await page.evaluate(() => performance.now());
  await region.click();
  await expect(table).toHaveAttribute('data-river-zoom', 'true');
  // The exit control lives in the chrome row (never over the table) and
  // the seat strip becomes the full-bleed header the far wall hides
  // behind while zoomed.
  const exit = page.getByTestId('river-zoom-exit');
  await expect(exit).toBeVisible();
  const exitBox = (await exit.boundingBox())!;
  expect(exitBox.y + exitBox.height).toBeLessThanOrEqual(60);
  expect(exitBox.width).toBeGreaterThanOrEqual(44);
  await expect(strip).toHaveAttribute('data-zoom-bar', 'true');
  const barBox = (await strip.boundingBox())!;
  expect(barBox.x).toBeLessThanOrEqual(1);
  expect(barBox.width).toBeGreaterThanOrEqual(410);
  await waitForCameraSettled(page, zoomT0);
  const zoomedBoxes = await tiles.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top };
    }),
  );
  for (let i = 0; i < boxes.length; i++) {
    expect(Math.abs(zoomedBoxes[i]!.left - boxes[i]!.left)).toBeLessThan(6);
    expect(Math.abs(zoomedBoxes[i]!.top - boxes[i]!.top)).toBeLessThan(6);
  }
  await page.getByTestId('river-zoom-exit').click();
  await expect(table).toHaveAttribute('data-river-zoom', 'false');
  await expect(strip).toHaveAttribute('data-zoom-bar', 'false');

  const perf = await readPerf(page);
  expect(perf.peakDrawCalls).toBeLessThanOrEqual(BUDGET.drawCalls);
  expect(errors, 'console / page errors').toEqual([]);
});

test('phone landscape keeps ≥ 44 px hand tiles above the footer with glass chrome', async ({
  page,
}) => {
  await page.setViewportSize({ width: 915, height: 412 });
  const errors: string[] = [];
  await startSolo(page, errors);
  await waitForDealSettled(page);
  await expect(page.getByTestId('table-3d')).toHaveAttribute(
    'data-viewport-class',
    'phone-landscape',
  );
  const tiles = page.getByTestId('own-hand-tile');
  await expect(tiles).toHaveCount(14);
  const boxes = await tiles.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    }),
  );
  for (const b of boxes) {
    expect(b.width).toBeGreaterThanOrEqual(44);
    expect(b.left).toBeGreaterThanOrEqual(0);
    expect(b.left + b.width).toBeLessThanOrEqual(915);
    // One row along the bottom, ending at (or a few px into) the footer.
    expect(b.top + b.height).toBeLessThanOrEqual(412 - 12 - 44 + 12);
    expect(b.top + b.height).toBeGreaterThan(300);
  }
  expect(new Set(boxes.map((b) => Math.round(b.top / 20))).size).toBe(1);
  // The dense footer pills sit in the rail gap *below* the hand, never
  // over the end tiles, and the 40 px chrome row clears the far wall.
  const sortBox = (await page.getByRole('button', { name: 'Sort by Suit' }).boundingBox())!;
  // The user's badge is the lowest seat badge on screen.
  const badgeTop = await page.evaluate(() =>
    Math.max(
      ...Array.from(document.querySelectorAll('[aria-label*=" seat, "]')).map(
        (el) => el.getBoundingClientRect().top,
      ),
    ),
  );
  const footerTop = Math.min(sortBox.y, badgeTop);
  for (const b of boxes) expect(b.top + b.height).toBeLessThanOrEqual(footerTop + 0.5);
  const menuBox = (await page.getByRole('button', { name: 'Open menu' }).boundingBox())!;
  expect(menuBox.height).toBeLessThanOrEqual(40);
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(52);
  // The root fullscreen offer is present (landscape phone) and the
  // chrome row keeps the direct Settings control.
  await expect(page.getByRole('button', { name: 'Enter fullscreen' })).toBeVisible();
  await expect(page.getByTestId('open-settings')).toBeVisible();
  // The low camera looks over the side walls' top edges: the side seats'
  // rows (racks at |x| = HAND_Z on the other presets) step 0.65 further
  // out so a flat meld beside them is never hidden by the wall, while
  // the far seat's rack stays put.
  const rows = await page.evaluate(() => {
    const dbg = (
      globalThis as {
        __MAHJONG_TABLE_3D_DEBUG__?: () => {
          tiles: { zone: string | null; x: number; z: number }[];
        } | null;
      }
    ).__MAHJONG_TABLE_3D_DEBUG__?.();
    const racks = dbg?.tiles.filter((t) => t.zone === 'oppHand') ?? [];
    return {
      side: racks.filter((t) => Math.abs(t.x) > Math.abs(t.z)).map((t) => Math.abs(t.x)),
      far: racks.filter((t) => Math.abs(t.z) > Math.abs(t.x)).map((t) => -t.z),
    };
  });
  expect(rows.side.length).toBe(26);
  expect(rows.far.length).toBe(13);
  for (const x of rows.side) expect(x).toBeCloseTo(10.55 + 0.65, 1);
  // The far row steps `FAR_SEAT_OUT` (0.3) outward on every preset so its
  // flat melds clear the yawed far wall's out-swinging half (round-4).
  for (const z of rows.far) expect(z).toBeCloseTo(10.55 + 0.3, 1);
  const perf = await readPerf(page);
  expect(perf.peakDrawCalls).toBeLessThanOrEqual(BUDGET.drawCalls);
  expect(perf.peakTriangles).toBeLessThanOrEqual(BUDGET.triangles);
  expect(errors, 'console / page errors').toEqual([]);
});

/**
 * A phone in a browser: 1080×1830 device px of viewport once the address
 * bar and system bars take their share, ≈ 412×700 CSS px (the 412×915
 * tall case is the installed / fullscreen one). Round-5 feedback: the
 * table used to zoom out into a 280 px square with void columns either
 * side; now the camera pitches down and the HUD under the hand gives
 * ground so the whole table fills the width above a two-row hand.
 */
for (const [w, h] of [
  [412, 700],
  [360, 640],
] as const) {
  test(`phone in a browser (${w}×${h}) fits the table edge to edge above a two-row hand`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: w, height: h });
    const errors: string[] = [];
    await startSolo(page, errors);
    await waitForDealSettled(page);
    await expect(page.getByTestId('table-3d')).toHaveAttribute(
      'data-viewport-class',
      'phone-portrait',
    );
    const tiles = page.getByTestId('own-hand-tile');
    await expect(tiles).toHaveCount(14);
    const boxes = await tiles.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      }),
    );
    // ≥ 44 px wide (so ≥ 40 px tall), two rows, inside the viewport.
    for (const b of boxes) {
      expect(b.width).toBeGreaterThanOrEqual(44);
      expect(b.height).toBeGreaterThanOrEqual(40);
      expect(b.left).toBeGreaterThanOrEqual(0);
      expect(b.left + b.width).toBeLessThanOrEqual(w);
    }
    expect(new Set(boxes.map((b) => Math.round(b.top / 20))).size).toBe(2);
    const handTop = Math.min(...boxes.map((b) => b.top));
    const handBottom = Math.max(...boxes.map((b) => b.top + b.height));
    // The strip, the hand, the tray and the footer stack without overlap.
    const strip = (await page.getByTestId('seat-strip').boundingBox())!;
    expect(handTop).toBeGreaterThan(strip.y + strip.height);
    const tray = (await page.getByTestId('action-tray').boundingBox())!;
    expect(tray.y).toBeGreaterThanOrEqual(handBottom - 1);
    expect(tray.height).toBeGreaterThanOrEqual(80);
    const sort = (await page.getByRole('button', { name: 'Sort by Suit' }).boundingBox())!;
    expect(sort.y).toBeGreaterThanOrEqual(tray.y + tray.height);
    expect(sort.y + sort.height).toBeLessThanOrEqual(h);
    // The table band between the strip and the hand is at least 230 px
    // tall — the camera pitched down rather than shrinking the table
    // (the tall-phone fallback left a 280 px square in a 470 px band).
    expect(handTop - (strip.y + strip.height)).toBeGreaterThanOrEqual(230);
    // The pitched camera parks the far rail right under the strip, so
    // portrait toasts take the strip's row (badges step aside) instead
    // of landing on the far rack + wall; the tall phone keeps the rail.
    await expect(page.getByTestId('table-3d')).toHaveAttribute('data-toast-slot', 'strip');
    await expect(page.getByTestId('seat-strip')).toHaveAttribute('data-cleared', 'false');
    expect(errors, 'console / page errors').toEqual([]);
  });
}

test('the tall phone keeps the far-rail toast slot', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  const errors: string[] = [];
  await startSolo(page, errors);
  await waitForDealSettled(page);
  await expect(page.getByTestId('table-3d')).toHaveAttribute('data-toast-slot', 'rail');
  expect(errors, 'console / page errors').toEqual([]);
});

/**
 * Portrait pre-game lobby on a phone in a browser: one scrolling panel
 * (Seats · Bot skill · collapsed Rules) over a felt band that shows the
 * waiting table's near wall, Start / Leave always on screen, the page
 * itself never scrolling (round-6: stacked cards pushed Start below the
 * fold and hid every table pixel at 360×640).
 */
for (const [w, h] of [
  [412, 700],
  [360, 640],
] as const) {
  test(`portrait lobby (${w}×${h}): panel above a felt band, Start match on screen`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: w, height: h });
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/');
    await page.getByRole('button', { name: 'Play vs bots' }).click({ timeout: 20_000 });
    await expect(page.getByTestId('lobby-3d')).toBeVisible();
    const panel = page.getByTestId('lobby-portrait-panel');
    await expect(panel).toBeVisible();
    const start = page.getByRole('button', { name: 'Start match' });
    await expect(start).toBeVisible();
    const startBox = (await start.boundingBox())!;
    const panelBox = (await panel.boundingBox())!;
    // Panel, then the Start row, then ≥ 56 px of felt / near wall.
    expect(startBox.y).toBeGreaterThanOrEqual(panelBox.y + panelBox.height);
    expect(startBox.y + startBox.height).toBeLessThanOrEqual(h - 56);
    expect(startBox.height).toBeGreaterThanOrEqual(44);
    // The expanded Rules card would overflow the capped panel here, so
    // the rules collapse to their summary; Bot skill rows are whole
    // inside the panel or scroll under the fade cue — never clipped by
    // the page.
    await expect(page.getByText(/Min \d faan/)).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: 'Minimum faan' })).toHaveCount(0);
    const scroll = page.getByTestId('lobby-portrait-scroll');
    const overflow = await scroll.evaluate((el) => el.scrollHeight - el.clientHeight > 2);
    await expect(page.getByTestId('lobby-panel-fade')).toHaveCount(overflow ? 1 : 0);
    // The collapsed Rules summary pins as the panel's footer row: whole
    // inside the panel, under the scroll region's fade — never the line
    // that sinks below the fold (round-6: clipped under the fade at 360×640).
    const rulesRow = page.getByTestId('lobby-portrait-rules');
    await expect(rulesRow).toBeVisible();
    const summary = (await page.getByText(/Min \d faan/).boundingBox())!;
    expect(summary.y + summary.height).toBeLessThanOrEqual(panelBox.y + panelBox.height + 0.5);
    expect(summary.y).toBeGreaterThanOrEqual(panelBox.y);
    if (overflow) {
      const fade = (await page.getByTestId('lobby-panel-fade').boundingBox())!;
      expect(summary.y).toBeGreaterThanOrEqual(fade.y + fade.height - 1);
    }
    // The fold lands on a row boundary: at rest no seat card or bot-skill
    // row is cut by the scroll region's bottom edge (round-6: the SEAT 3
    // control sat half under the fade at 360×640) — each row is either
    // whole inside the region or wholly below it.
    const cut = await scroll.evaluate((el) => {
      const fold = el.getBoundingClientRect().top + el.clientHeight;
      return Array.from(el.querySelectorAll<HTMLElement>('[data-lobby-row]'))
        .map((row) => row.getBoundingClientRect())
        .filter((r) => r.top + 1 < fold && r.bottom - 1 > fold)
        .map((r) => `${Math.round(r.top)}-${Math.round(r.bottom)} vs fold ${Math.round(fold)}`);
    });
    expect(cut).toEqual([]);
    if (overflow) {
      // Something overflows, so at least the last row is below the fold whole.
      const below = await scroll.evaluate((el) => {
        const fold = el.getBoundingClientRect().top + el.clientHeight;
        return Array.from(el.querySelectorAll<HTMLElement>('[data-lobby-row]')).filter(
          (row) => row.getBoundingClientRect().top >= fold - 1,
        ).length;
      });
      expect(below).toBeGreaterThan(0);
    }
    const pageScrolls = await page.evaluate(
      () => (document.scrollingElement?.scrollHeight ?? 0) > window.innerHeight + 1,
    );
    expect(pageScrolls).toBe(false);
    await expect(page.getByTestId('lobby-table-3d')).toBeVisible({ timeout: 30_000 });
    expect(errors, 'console / page errors').toEqual([]);
  });
}

/**
 * The tall 412×915 phone has the room for the whole Rules card inside the
 * capped panel, so it renders expanded (min-faan chips, timer toggle)
 * above the Start row and the felt band — round-7: it collapsed to the
 * summary row over ~300 px of table.
 */
test('portrait lobby (412×915): the Rules card stays expanded above the felt band', async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 915 });
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click({ timeout: 20_000 });
  const panel = page.getByTestId('lobby-portrait-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Minimum faan' })).toBeVisible();
  await expect(page.getByText(/Min \d faan ·/)).toHaveCount(0);
  await expect(page.getByTestId('lobby-panel-fade')).toHaveCount(0);
  const start = page.getByRole('button', { name: 'Start match' });
  const startBox = (await start.boundingBox())!;
  const panelBox = (await panel.boundingBox())!;
  expect(startBox.y).toBeGreaterThanOrEqual(panelBox.y + panelBox.height);
  expect(startBox.y + startBox.height).toBeLessThanOrEqual(915 - 56);
  const scroll = page.getByTestId('lobby-portrait-scroll');
  expect(await scroll.evaluate((el) => el.scrollHeight - el.clientHeight > 2)).toBe(false);
  expect(errors, 'console / page errors').toEqual([]);
});

/**
 * The basics lesson's opening-dice step on a phone in a browser: the
 * dense dice card and the lesson card need the whole band under the
 * seat strip, so the held hand (with its tray + footer) parks below the
 * viewport and springs back when the step advances (round-6: the card
 * sat on the dimmed hand).
 */
test('phone in a browser: the dice lesson step parks the hand under the lesson card', async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 700 });
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();
  await page.evaluate(() => {
    (
      globalThis as { __MAHJONG_TEST_START_TUTORIAL__?: (id: string) => void }
    ).__MAHJONG_TEST_START_TUTORIAL__?.('basics');
  });
  const dice = page.getByTestId('dice-ceremony-glass');
  await expect(dice).toBeVisible({ timeout: 20_000 });
  const table = page.getByTestId('table-3d');
  await expect(table).toHaveAttribute('data-hand-parked', 'true');
  await expect(page.getByTestId('action-tray')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sort by Suit' })).toBeHidden();
  const cta = page.getByTestId('tutorial-next');
  await expect(cta).toBeVisible({ timeout: 15_000 });
  // The tiles are dealt across the screen, and the lesson card is transparent meanwhile.
  await waitForDealSettled(page);
  await expect
    .poll(() => page.evaluate(() => globalThis.__MAHJONG_TEST_TUTORIAL_LAYOUT__?.revealed), {
      timeout: 15_000,
    })
    .toBe(true);
  const diceBox = (await dice.boundingBox())!;
  const ctaBox = (await cta.boundingBox())!;
  const strip = (await page.getByTestId('seat-strip').boundingBox())!;
  // Dice card under the strip, lesson card (its CTA) below the dice card
  // and inside the viewport; no hand tile on screen. The pair is centred
  // in the band: the slack above the dice card matches the slack under
  // the caption (its CTA sits ~18 px above the card's bottom edge) to
  // within a notch, instead of the stack pinning to the strip over ~120
  // px of bare scrim (round-7).
  const stripBottom = strip.y + strip.height;
  expect(diceBox.y).toBeGreaterThanOrEqual(stripBottom + 40);
  expect(ctaBox.y).toBeGreaterThan(diceBox.y + diceBox.height);
  expect(ctaBox.y + ctaBox.height).toBeLessThanOrEqual(700 - 30);
  const above = diceBox.y - stripBottom;
  const below = 700 - (ctaBox.y + ctaBox.height + 18);
  expect(Math.abs(above - below)).toBeLessThanOrEqual(30);
  for (const tile of await wholeHand(page)) expect(tile.y).toBeGreaterThanOrEqual(700);
  // Advancing the step brings the hand (and its footer) back.
  await cta.click();
  await expect(table).toHaveAttribute('data-hand-parked', 'false');
  await expect(page.getByRole('button', { name: 'Sort by Suit' })).toBeVisible();
  await expect(async () => {
    const hand = await wholeHand(page);
    expect(Math.min(...hand.map((tile) => tile.y))).toBeLessThan(600);
  }).toPass({ timeout: 10_000 });
  expect(errors, 'console / page errors').toEqual([]);
});

/**
 * Scoring lesson on a 360×640 phone: the result card pins to the top
 * (`resultPanelPinsTop`) so the caption docks below the spotlit header +
 * winning hand instead of covering the panel from its overlap fallback.
 */
test('360×640 scoring step: result card pinned top, caption below the winning hand', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Modern Mahjong' })).toBeVisible();
  await page.evaluate(() => {
    (
      globalThis as { __MAHJONG_TEST_START_TUTORIAL__?: (id: string) => void }
    ).__MAHJONG_TEST_START_TUTORIAL__?.('scoring-intro');
  });
  await expect(page.getByText('Scoring 101')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('tutorial-next').click();
  await expect(page.getByRole('heading', { name: /平和/ })).toBeVisible({ timeout: 15_000 });
  const veilCard = page.getByTestId('result-veil-card');
  await expect(veilCard).toHaveAttribute('data-pin', 'top');
  const veilBox = (await veilCard.boundingBox())!;
  expect(veilBox.y).toBeLessThanOrEqual(24);
  const hand = (await page.getByTestId('winning-hand').boundingBox())!;
  const cta = page.getByTestId('tutorial-next');
  await expect(cta).toBeVisible();
  const ctaBox = (await cta.boundingBox())!;
  // The lesson card docks *below* the spotlit band (header + winning
  // hand + View breakdown), so it starts under the hand and stays
  // wholly on screen. With the winning hand on one row (round-6,
  // `resultHandTileWidth`) the card is 28 px shorter and the placement
  // finds room under the whole result card — its dimmed Rules row and
  // Start / Leave buttons stay uncovered between the band and the
  // lesson card — so the gap to the band is no longer the snug ≤ 14.5.
  await expect
    .poll(async () => {
      const l = await page.evaluate(() => globalThis.__MAHJONG_TEST_TUTORIAL_LAYOUT__);
      return l ? l.placement.kind : 'none';
    })
    .toBe('below');
  expect(ctaBox.y).toBeGreaterThan(hand.y + hand.height);
  expect(ctaBox.y + ctaBox.height).toBeLessThanOrEqual(640);
  // The 14 concealed tiles sit on one row (19 px tiles from
  // `resultHandTileWidth`): at the 22 px default they wrapped 12 + 2.
  const rows = await page.getByTestId('winning-hand').evaluate((el) => {
    const row = el.lastElementChild as HTMLElement;
    const tops = Array.from(row.children).map((c) => c.getBoundingClientRect().top);
    return { tiles: tops.length, spread: Math.max(...tops) - Math.min(...tops) };
  });
  expect(rows.tiles).toBe(14);
  // One row: only the winning tile's 3 px frame lifts its box; a second
  // row would sit a whole tile (≥ 26 px) lower.
  expect(rows.spread).toBeLessThan(10);
  expect(errors, 'page errors').toEqual([]);
});

test('phone in a browser: the opening rolls card sits in the band above the hand', async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 700 });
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
  await page.getByRole('button', { name: 'Start match' }).click({ timeout: 30_000 });
  const glass = page.getByTestId('dice-ceremony-glass');
  await expect(glass).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('table-3d')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('own-hand-tile').first()).toBeAttached();
  await waitForDealSettled(page);
  const box = (await glass.boundingBox())!;
  const strip = (await page.getByTestId('seat-strip').boundingBox())!;
  const handTop = Math.min(...(await wholeHand(page)).map((tile) => tile.y));
  // Dense card (2×2, 40 px dice, inline totals): under the seat strip
  // and above the hand's first row — round-5: the 434 px regular card
  // ran from the chrome to over the hand.
  expect(box.y).toBeGreaterThanOrEqual(strip.y + strip.height);
  expect(box.y + box.height).toBeLessThanOrEqual(handTop);
  expect(box.height).toBeLessThanOrEqual(260);
  await expect(page.getByTestId('dice-seat')).toHaveCount(4);
  expect(errors, 'console / page errors').toEqual([]);
});

test('phone landscape lobby: three columns above a felt band, bot skill controls whole', async ({
  page,
}) => {
  await page.setViewportSize({ width: 915, height: 412 });
  // Hold the opening-rolls modal open once the match starts: it
  // auto-dismisses after 3.5 s, and under shard load the final
  // `dice-ceremony-glass` wait below could otherwise poll after the glass
  // had already gone (1-in-2 red on a loaded host).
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
  await expect(page.getByTestId('lobby-3d')).toBeVisible();
  const panel = page.getByTestId('lobby-merged-panel');
  await expect(panel).toBeVisible();
  const panelBox = (await panel.boundingBox())!;
  // The panel stops ≥ 44 px above the bottom edge (felt / near wall band)
  // and starts under the root fullscreen prompt's DISMISS pill (y ≤ 62).
  expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(412 - 44);
  expect(panelBox.y).toBeGreaterThanOrEqual(64);
  const dismiss = (await page
    .getByRole('button', { name: 'Dismiss fullscreen prompt' })
    .boundingBox())!;
  expect(dismiss.y + dismiss.height).toBeLessThanOrEqual(panelBox.y);
  // Bot skill lives in its own column beside Rules, every segmented
  // control fully inside the panel — none clipped at the fold.
  const bots = page.getByTestId('lobby-merged-bots');
  await expect(bots).toBeVisible();
  const botsBox = (await bots.boundingBox())!;
  const rules = (await page.getByText('Rules', { exact: true }).first().boundingBox())!;
  expect(botsBox.x).toBeGreaterThan(rules.x + 40);
  const controls = page.getByRole('radiogroup', { name: /bot skill$/ });
  await expect(controls).toHaveCount(3);
  const boxes = await controls.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    }),
  );
  for (const b of boxes) {
    expect(b.top).toBeGreaterThanOrEqual(panelBox.y);
    expect(b.bottom).toBeLessThanOrEqual(panelBox.y + panelBox.height + 0.5);
    expect(b.right).toBeLessThanOrEqual(915);
  }
  // Nothing overflowed, so no scroll cue fade is shown.
  await expect(page.getByTestId('lobby-panel-fade')).toHaveCount(0);
  const start = page.getByRole('button', { name: 'Start match' });
  await expect(start).toBeVisible();
  // The button is a real click target (nothing of the panel intercepts it).
  await start.click({ timeout: 20_000 });
  await expect(page.getByTestId('dice-ceremony-glass')).toBeVisible({ timeout: 20_000 });
  expect(errors, 'console / page errors').toEqual([]);
});

test('landscape river zoom stays through the own turn with the hand rail and draw pill', async ({
  page,
}) => {
  await page.setViewportSize({ width: 915, height: 412 });
  const errors: string[] = [];
  await startSolo(page, errors);
  await waitForDealSettled(page);
  const table = page.getByTestId('table-3d');
  const zoomBtn = page.getByRole('button', { name: 'Zoom into the discards' });
  // The user is dealer (seed 5): their turn to discard — the zoom is
  // offered all the same (the hatch matters most when picking a discard).
  await expect(zoomBtn).toBeVisible({ timeout: 15_000 });
  await expect(table).toHaveAttribute('data-river-zoom', 'false');
  const tiles = page.getByTestId('own-hand-tile');
  const restingTops = await tiles.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().top),
  );
  await zoomBtn.click();
  await expect(table).toHaveAttribute('data-river-zoom', 'true');
  // The ✕ lives in the chrome row over the full-bleed zoom header; the
  // 3D hand row has left the frame below the footer (its hit-targets
  // follow it off-screen) and the footer's rail shows the 14 tiles as
  // thumbnails instead — no draw pill, the tile is already drawn.
  const exit = page.getByTestId('river-zoom-exit');
  await expect(exit).toBeVisible();
  const exitBox = (await exit.boundingBox())!;
  expect(exitBox.y + exitBox.height).toBeLessThanOrEqual(52);
  const header = page.getByTestId('zoom-header');
  await expect(header).toBeAttached();
  const headerBox = (await header.boundingBox())!;
  expect(headerBox.x).toBeLessThanOrEqual(1);
  expect(headerBox.width).toBeGreaterThanOrEqual(913);
  expect(headerBox.y + headerBox.height).toBeGreaterThanOrEqual(exitBox.y + exitBox.height);
  // Generous: on a loaded shard the footer's re-render can trail the
  // zoom attribute by seconds.
  const rail = page.getByTestId('hand-rail');
  await expect(rail).toBeVisible({ timeout: 15_000 });
  // The projected hand still tracks the camera, but tab navigation
  // must reach the visible rail instead of fourteen offscreen tiles.
  await expect(tiles.first()).toBeHidden();
  await expect(tiles.first()).toBeDisabled();
  await expect(rail.getByRole('button', { name: 'Show the hand' })).toHaveAccessibleDescription(
    /\S/,
  );
  await expect(page.getByTestId('hand-rail-tile')).toHaveCount(14, { timeout: 15_000 });
  await expect(page.getByTestId('wall-draw-next')).toHaveCount(0);
  const railBox = (await rail.boundingBox())!;
  expect(railBox.y).toBeGreaterThan(360);
  expect(railBox.height).toBeLessThanOrEqual(42);
  await expect(page.getByRole('button', { name: 'Sort by Suit' })).toHaveCount(0);
  await page.waitForTimeout(1500);
  const zoomedTops = await tiles.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().top),
  );
  expect(Math.min(...zoomedTops)).toBeGreaterThan(412 - 1);
  expect(Math.max(...restingTops)).toBeLessThan(412);
  // The side seats' rows leave the layout while zoomed; the rivers stay.
  const zones = await page.evaluate(() => {
    const dbg = (
      globalThis as {
        __MAHJONG_TABLE_3D_DEBUG__?: () => {
          tiles: { zone: string | null; x: number; z: number }[];
        } | null;
      }
    ).__MAHJONG_TABLE_3D_DEBUG__?.();
    const racks = dbg?.tiles.filter((t) => t.zone === 'oppHand') ?? [];
    return {
      side: racks.filter((t) => Math.abs(t.x) > Math.abs(t.z)).length,
      far: racks.filter((t) => Math.abs(t.z) > Math.abs(t.x)).length,
    };
  });
  expect(zones.side).toBe(0);
  expect(zones.far).toBe(13);
  // Tapping the rail brings the table back (it never discards).
  await page.getByRole('button', { name: 'Show the hand' }).click();
  await expect(table).toHaveAttribute('data-river-zoom', 'false');
  await expect(tiles).toHaveCount(14);
  await expect(tiles.first()).toBeEnabled();

  // Discard; the bots play out (zero pacing) and the user's draw cue
  // comes round. Zooming now keeps the zoom (no auto-exit on the own
  // turn) and the rail carries the draw control under the classic id.
  await tiles.first().click();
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
  await expect(page.getByTestId('wall-draw-next')).toBeVisible();
  await zoomBtn.click();
  await expect(table).toHaveAttribute('data-river-zoom', 'true');
  await expect(page.getByTestId('hand-rail-tile')).toHaveCount(13);
  const pill = page.getByTestId('wall-draw-next');
  await expect(pill).toBeVisible();
  await expect(pill).toHaveAccessibleName('Draw next tile');
  await expect(page.locator('[data-testid="wall-draw-next"]')).toHaveCount(1);
  const pillBox = (await pill.boundingBox())!;
  expect(pillBox.y).toBeGreaterThan(360);
  await pill.click();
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
  await expect(table).toHaveAttribute('data-river-zoom', 'true');
  await expect(page.getByTestId('hand-rail-tile')).toHaveCount(14);
  await expect(page.getByTestId('wall-draw-next')).toHaveCount(0);
  await exit.click();
  await expect(table).toHaveAttribute('data-river-zoom', 'false');
  const perf = await readPerf(page);
  expect(perf.peakDrawCalls).toBeLessThanOrEqual(BUDGET.drawCalls);
  expect(errors, 'console / page errors').toEqual([]);
});

test('landscape opening rolls sit in one row clear of the chrome', async ({ page }) => {
  await page.setViewportSize({ width: 915, height: 412 });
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
  await page.getByRole('button', { name: 'Start match' }).click({ timeout: 30_000 });
  const glass = page.getByTestId('dice-ceremony-glass');
  await expect(glass).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('table-3d')).toBeVisible({ timeout: 20_000 });
  // The four seats' dice share one row (no 2×2 wrap) …
  const seats = page.getByTestId('dice-seat');
  await expect(seats).toHaveCount(4);
  const tops = await seats.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
  for (const t of tops) expect(Math.abs(t - tops[0]!)).toBeLessThan(1.5);
  // … so the compact card (≤ 160 px tall) clears the 46 px chrome row
  // (☰ / status pill / far badge) and stops ≥ 12 px above the hand row's
  // top edge instead of cutting across the tiles.
  const box = (await glass.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(52);
  expect(box.height).toBeLessThanOrEqual(160);
  expect(box.width).toBeGreaterThan(480);
  await expect(page.getByTestId('own-hand-tile').first()).toBeAttached();
  // Measure the hand row after the deal. A moving tile can cross the
  // overlay on its way to its slot, and an empty row cannot prove clearance.
  await waitForDealSettled(page);
  const hand = await handTileBoxes(page);
  expect(hand.length).toBeGreaterThanOrEqual(13);
  expect(hand.every((tile) => tile.height > 0)).toBe(true);
  const handTop = Math.min(...hand.map((tile) => tile.y));
  expect(box.y + box.height).toBeLessThanOrEqual(handTop - 12);
  // The dismiss hint is its own exact text node (recipes tap it).
  await expect(glass.getByText('Tap anywhere to dismiss', { exact: true })).toBeVisible();
  // Dense landscape badges mark the dealer with the 莊 chip, not a dot.
  const chips = page.locator('[aria-label="Dealer"]');
  await expect(chips.first()).toBeVisible();
  await expect(chips.first()).toHaveText('莊');
  expect(errors, 'console / page errors').toEqual([]);
});

test('the match re-attaches the lobby table renderer instead of compiling a new one', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click({ timeout: 20_000 });
  const lobbyCanvas = page.getByTestId('lobby-table-3d').locator('canvas');
  await expect(lobbyCanvas).toBeAttached({ timeout: 30_000 });
  // Mark the lobby's canvas; the match must inherit the very same
  // element (pooled WebGL context + compiled programs), so the opening
  // rolls never wait on a fresh scene build.
  await lobbyCanvas.evaluate((c) => c.setAttribute('data-probe', 'pooled'));
  await page.getByRole('button', { name: 'Start match' }).click({ timeout: 30_000 });
  const tableCanvas = page.getByTestId('table-3d-scene').locator('canvas');
  await expect(tableCanvas).toBeAttached({ timeout: 20_000 });
  await expect(tableCanvas).toHaveAttribute('data-probe', 'pooled');
  await expect(page.locator('canvas')).toHaveCount(1);
  await dismissDice(page);
  await expect(page.getByTestId('own-hand-tile').first()).toBeVisible({ timeout: 20_000 });
  expect(errors, 'console / page errors').toEqual([]);
});

test('landscape claim window moves the strip into the footer, off the near wall', async ({
  page,
}) => {
  await page.setViewportSize({ width: 915, height: 412 });
  await page.addInitScript(() => {
    const g = globalThis as {
      __MAHJONG_TEST_SEED__?: number;
      __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, { discards?: unknown[] }>;
    };
    g.__MAHJONG_TEST_SEED__ = 30;
    g.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
  });
  const errors: string[] = [];
  await startSolo(page, errors);
  await waitForDealSettled(page);
  // Seed 30: the user (dealer) holds a pair bot 1 also holds one of.
  // Script bot 1 to discard it and discard something else ourselves.
  await page.evaluate(() => {
    type T = { kind: string; suit?: string; rank?: number; honor?: string };
    const g = globalThis as {
      __MAHJONG_TEST_GET_STATE__?: () => { state: { hands: Record<number, T[]> }; you: number };
      __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, { discards?: T[] }>;
    };
    const s = g.__MAHJONG_TEST_GET_STATE__!();
    const key = (t: T) => (t.kind === 'suit' ? `s:${t.suit}:${t.rank}` : `h:${t.honor}`);
    const mine = s.state.hands[s.you]!;
    const counts = new Map<string, number>();
    for (const t of mine) counts.set(key(t), (counts.get(key(t)) ?? 0) + 1);
    const botFaces = new Set(s.state.hands[1]!.map(key));
    const target = mine.find((t) => (counts.get(key(t)) ?? 0) >= 2 && botFaces.has(key(t)))!;
    g.__MAHJONG_TEST_BOT_SCRIPTS__![1] = { discards: [target] };
    const names: Record<string, string> = {
      E: 'East wind',
      S: 'South wind',
      W: 'West wind',
      N: 'North wind',
      Z: 'Red dragon',
      F: 'Green dragon',
      B: 'White dragon',
    };
    const name = (t: T) => (t.kind === 'suit' ? `${t.rank} ${t.suit}` : names[t.honor!]!);
    const avoid = name(target);
    const btn = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="own-hand-tile"]'),
    ).find((b) => !(b.getAttribute('aria-label') || '').startsWith(avoid))!;
    btn.click();
  });
  const bar = page.getByTestId('claim-bar');
  await expect(bar).toBeVisible({ timeout: 20_000 });
  // It slides up 8 px as it appears.
  await bar.evaluate((el) =>
    Promise.all(
      el
        .closest('.mj-hud-fade')!
        .getAnimations()
        .map((a) => a.finished),
    ).then(() => {}),
  );
  const barBox = (await bar.boundingBox())!;
  const handBottom = Math.max(...(await wholeHand(page)).map((tile) => tile.y + tile.height));
  // The strip sits in the 37 px footer row under the hand — never on the
  // near wall's backs above it, and ≥ 6 px below the tiles' bottom edge
  // so they do not read as standing on the panel — and replaces the sort
  // control there.
  expect(barBox.y).toBeGreaterThanOrEqual(handBottom + 6);
  expect(barBox.y + barBox.height).toBeLessThanOrEqual(412 - 3);
  expect(barBox.height).toBeLessThanOrEqual(40);
  await expect(page.getByRole('button', { name: 'Sort by Suit' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Peng' })).toBeVisible();
  expect(errors, 'console / page errors').toEqual([]);
});

/**
 * Seat 3 throws the last 5 man at a hand with three more and these ranks
 * beside them. A ready hand could win with it, but for less than 3 faan.
 */
const offerClaim = (
  page: Page,
  hand: { ranks: number[]; ready: boolean; faanMin?: GameState['rules']['faanMin'] },
) =>
  page.evaluate(({ ranks, ready, faanMin = 3 }) => {
    const { state, setState } = (
      globalThis as unknown as {
        __MAHJONG_TEST_GET_STATE__: () => { state: GameState; setState: (s: GameState) => void };
      }
    ).__MAHJONG_TEST_GET_STATE__();
    type Tile = GameState['wall'][number];
    const suited = (suit: string, rank: number, copy = 0) =>
      ({ kind: 'suit', suit, rank, copy }) as Tile;
    const man = (rank: number, copy = 0) => suited('man', rank, copy);
    const honor = (h: string, copy = 0) => ({ kind: 'honor', honor: h, copy }) as Tile;
    const same = (a: Tile, b: Tile) => JSON.stringify(key(a)) === JSON.stringify(key(b));
    const key = (t: Tile) =>
      t.kind === 'suit' ? [t.suit, t.rank, t.copy] : [t.honor, null, t.copy];
    const claimed = man(5, 3);
    const mine = [
      ...[0, 1, 2].map((copy) => man(5, copy)),
      ...ranks.map((rank) => man(rank)),
      ...(ready ? [1, 2, 3].map((rank) => suited('pin', rank)) : []),
      ...(ready ? [7, 8, 9].map((rank) => suited('sou', rank)) : []),
      ...['E', 'S', 'W', 'N', 'Z', 'F', 'B'].map((h) => honor(h)),
      ...['E', 'S', 'W'].map((h) => honor(h, 1)),
    ].slice(0, 13);
    // Every tile exists once: deal the others out again behind these.
    const rest = [
      ...Object.values(state.hands).flat(),
      ...Object.values(state.discards).flat(),
      ...state.wall,
    ].filter((t) => ![claimed, ...mine].some((m) => same(m, t)));
    setState({
      ...state,
      rules: { ...state.rules, faanMin },
      phase: 'awaitingClaims',
      turn: 3,
      hasDrawn: false,
      drewThisTurn: false,
      pendingClaims: undefined,
      hands: { 0: mine, 1: rest.slice(0, 13), 2: rest.slice(13, 26), 3: rest.slice(26, 39) },
      discards: { 0: [], 1: [], 2: [], 3: [claimed] },
      discardOrder: [{ tile: claimed, from: 3 }],
      lastDiscard: { tile: claimed, from: 3 },
      wall: rest.slice(39),
    });
  }, hand);

test('a landscape claim with every option stays in one row under the hand', async ({ page }) => {
  test.setTimeout(180_000);
  // Only settled layouts are measured.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 700, height: 412 });
  const errors: string[] = [];
  await startSolo(page, errors);
  await waitForDealSettled(page);
  const check = async (
    at: string,
    names: string[],
    { ready, countdown = false }: { ready: boolean; countdown?: boolean },
  ) => {
    const { width, height } = page.viewportSize()!;
    const look = () =>
      page.evaluate(() => {
        const box = (el: Element) => {
          const r = el.getBoundingClientRect();
          return { x: r.left, y: r.top, width: r.width, height: r.height };
        };
        const all = (sel: string) => Array.from(document.querySelectorAll(sel));
        const strip = document.querySelector('[data-testid="claim-bar"]');
        if (!strip) return null;
        /** Rows of px down an element's middle where a tap reaches it. */
        const tapHeight = (el: Element) => {
          const r = el.getBoundingClientRect();
          let tall = 0;
          for (let y = 0.5; y < innerHeight; y++)
            if (el.contains(document.elementFromPoint(r.left + r.width / 2, y))) tall++;
          return tall;
        };
        const found = Array.from(strip.querySelectorAll('[role="button"], button'));
        return {
          strip: box(strip),
          badges: all('[data-seat-badge="you"], [data-testid="ready-hand-badge"]').map(box),
          ready: all('[data-testid="ready-hand-badge"]').length,
          hand: all('[data-testid="own-hand-tile"]').map(box),
          handTaps: all('[data-testid="own-hand-tile"]').map(tapHeight),
          // The foot of every tile belongs to the tile.
          handFeet: all('[data-testid="own-hand-tile"]').map((el) => {
            const r = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 1));
          }),
          countdown: all('[data-testid="claim-countdown"]').map(box),
          // `TouchTarget` spreads an empty first child over its tap area.
          tapAreas: found.map((el) => box(el.firstElementChild!)),
          names: found.map((el) => el.getAttribute('aria-label')),
          buttons: found.map(box),
          taps: found.map((el) => {
            const r = el.getBoundingClientRect();
            const corners = [r.left + 6, r.right - 6].flatMap((cx) =>
              [r.top + 6, r.bottom - 6].map((cy) => document.elementFromPoint(cx, cy)),
            );
            return { tall: tapHeight(el), free: corners.every((hit) => el.contains(hit)) };
          }),
        };
      });
    // The camera and the strip both follow a turned screen.
    let last = '';
    await expect
      .poll(
        async () => {
          const now = JSON.stringify(await look());
          const still = now !== 'null' && now === last;
          last = now;
          return still;
        },
        { message: at, timeout: 20_000, intervals: [300] },
      )
      .toBe(true);
    const seen = (await look())!;
    expect([...seen.names].sort(), at).toEqual([...names].sort());
    expect(seen.strip.x, at).toBeGreaterThanOrEqual(0);
    expect(seen.strip.x + seen.strip.width, at).toBeLessThanOrEqual(width);
    expect(seen.strip.y + seen.strip.height, at).toBeLessThanOrEqual(height);
    expect(seen.strip.height, `${at}: one row`).toBeLessThanOrEqual(44);
    expect(seen.ready, at).toBe(ready ? 1 : 0);
    expect(seen.badges.length, at).toBeGreaterThan(0);
    for (const badge of seen.badges) {
      expect(overlaps(seen.strip, badge), `${at}: strip over a badge`).toBe(false);
      for (const tile of seen.hand)
        expect(overlaps(badge, tile), `${at}: badge over the hand`).toBe(false);
    }
    expect(seen.handFeet, `${at}: feet of the hand`).toEqual(seen.hand.map(() => true));
    // The smallest windows draw tiles under 44 px; those are free from top to bottom.
    for (const [i, tall] of seen.handTaps.entries())
      expect(tall, `${at}: hand tile`).toBeGreaterThanOrEqual(
        height > 320 ? 43 : Math.min(43, Math.floor(seen.hand[i]!.height) - 1),
      );
    expect(seen.hand.length, at).toBe(13);
    for (const tile of seen.hand)
      expect(overlaps(seen.strip, tile), `${at}: strip over the hand`).toBe(false);
    for (const [i, b] of seen.buttons.entries()) {
      const what = `${at}: ${seen.names[i]}`;
      expect(b.x, what).toBeGreaterThanOrEqual(seen.strip.x);
      expect(b.x + b.width, what).toBeLessThanOrEqual(seen.strip.x + seen.strip.width);
      expect(b.height, what).toBeGreaterThanOrEqual(28);
      expect(seen.taps[i]!.free, what).toBe(true);
      // The shortest phones have less than 44 px under the hand: 40 of 320, 36 of 290.
      const room = Math.floor(height * 0.127) - 1;
      expect(seen.taps[i]!.tall, what).toBeGreaterThanOrEqual(Math.min(43, room));
      expect(b.width, what).toBeGreaterThanOrEqual(43.9);
      expect(seen.tapAreas[i]!.height, what).toBeGreaterThan(b.height);
      for (const tile of seen.hand)
        expect(overlaps(seen.tapAreas[i]!, tile), `${what} takes taps on the hand`).toBe(false);
      for (const other of seen.buttons.slice(i + 1)) expect(overlaps(b, other), what).toBe(false);
    }
    expect(seen.countdown.length, at).toBe(countdown ? 1 : 0);
    for (const bar of seen.countdown) {
      // On the strip's edge: over neither the hand nor the tile and buttons.
      expect(bar.y + bar.height, `${at}: countdown`).toBeLessThanOrEqual(seen.strip.y + 2.5);
      for (const tile of seen.hand)
        expect(overlaps(bar, tile), `${at}: countdown over the hand`).toBe(false);
    }
  };

  const six = ['Peng', 'Chi 3·4·5', 'Chi 4·5·6', 'Chi 5·6·7', 'Gang', 'Pass'];
  for (const { names, ...hand } of [
    { ranks: [4, 6], ready: false, names: ['Peng', 'Chi', 'Gang', 'Pass'] },
    { ranks: [3, 4, 6, 7], ready: false, names: six },
    { ranks: [3, 4, 6, 7], ready: true, names: six },
  ]) {
    await offerClaim(page, hand);
    for (const [width, height] of [
      [915, 412],
      [700, 412],
      [667, 375],
      [568, 320],
    ] as const) {
      await page.setViewportSize({ width, height });
      const what = `${names.length} options${hand.ready ? ', ready,' : ''}`;
      await check(`${what} at ${width}x${height}`, names, hand);
    }
  }

  // The fullest strip on the smallest screen, in the other words for the calls.
  for (const { locale, terminology, words } of [
    { locale: 'zh-HK', terminology: 'cantonese', words: ['碰', '上', '槓', '過'] },
    { locale: 'zh-Hans', terminology: 'mandarin', words: ['碰', '吃', '杠', '过'] },
    { locale: 'en', terminology: 'cantonese', words: ['Pung', 'Sheung', 'Kong', 'Pass'] },
  ]) {
    await page.evaluate(
      (patch) =>
        (
          globalThis as unknown as {
            __MAHJONG_TEST_GET_STATE__: () => { setSettings: (s: object) => void };
          }
        )
          .__MAHJONG_TEST_GET_STATE__()
          .setSettings(patch),
      { locale, terminology, terminologyOverridden: true },
    );
    const [peng, chi, gang, pass] = words as [string, string, string, string];
    const runs = ['3·4·5', '4·5·6', '5·6·7'].map((run) => `${chi} ${run}`);
    await check(`${locale}, ${terminology}`, [peng, ...runs, gang, pass], { ready: true });
  }

  // Online the offer runs out, and a bar shows how soon.
  await page.evaluate(() => {
    const { state, setState } = (
      globalThis as unknown as {
        __MAHJONG_TEST_GET_STATE__: () => { state: GameState; setState: (s: GameState) => void };
      }
    ).__MAHJONG_TEST_GET_STATE__();
    const now = Date.now();
    setState({
      ...state,
      rules: { ...state.rules, claimHardWindowMs: 600_000 },
      pendingClaims: {
        discard: state.lastDiscard!,
        deadlineMs: now,
        hardDeadlineMs: now + 600_000,
        submitted: {},
      },
    });
  });
  const calls = ['Pung', 'Sheung 3·4·5', 'Sheung 4·5·6', 'Sheung 5·6·7', 'Kong', 'Pass'];
  const button = (name: string) =>
    page.getByTestId('claim-bar').getByRole('button', { name, exact: true });
  for (const [width, height] of [
    [568, 320],
    [540, 320],
    [516, 290],
    [480, 320],
  ] as const) {
    await page.setViewportSize({ width, height });
    const at = `countdown at ${width}x${height}`;
    await check(at, calls, { ready: true, countdown: true });
    // The words stay beside the characters.
    for (const call of ['Pung', 'Kong', 'Pass']) await expect(button(call), at).toContainText(call);
  }
  // Every option still answers to its key: here the first run takes focus.
  await page.keyboard.press('c');
  await expect(button('Sheung 3·4·5')).toBeFocused();
  expect(errors, 'console / page errors').toEqual([]);
});

test('a portrait claim keeps every option in the slot under the hand', async ({ page }) => {
  test.setTimeout(150_000);
  // Only settled layouts are measured.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 412, height: 700 });
  const errors: string[] = [];
  await startSolo(page, errors);
  await waitForDealSettled(page);
  /** What is wrong with the strip. `null` while there is none. */
  const problems = (names: string[]) =>
    page.evaluate((names) => {
      const strip = document.querySelector('[data-testid="claim-bar"]');
      if (!strip) return null;
      const found: string[] = [];
      const over = (a: DOMRect, b: DOMRect) =>
        a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      const hits = (el: Element, x: number, y: number) =>
        el.contains(document.elementFromPoint(x, y));
      const s = strip.getBoundingClientRect();
      const hand = Array.from(document.querySelectorAll('[data-testid="own-hand-tile"]'));
      const badges = Array.from(
        document.querySelectorAll('[data-seat-badge="you"], [data-testid="ready-hand-badge"]'),
      );
      if (hand.length !== 13) found.push(`${hand.length} hand tiles`);
      if (badges.length === 0) found.push('no badge');
      if (s.left < 0 || s.right > innerWidth) found.push('strip off the screen');
      for (const el of badges)
        if (over(s, el.getBoundingClientRect())) found.push('strip over a badge');
      const buttons = Array.from(strip.querySelectorAll('[role="button"], button'));
      const labels = buttons.map((el) => el.getAttribute('aria-label')!);
      if ([...labels].sort().join() !== [...names].sort().join()) found.push(labels.join());
      for (const [i, tile] of hand.entries()) {
        const r = tile.getBoundingClientRect();
        if (over(s, r)) found.push(`strip over hand tile ${i}`);
        if (!hits(tile, r.left + r.width / 2, r.bottom - 1)) found.push(`foot of hand tile ${i}`);
      }
      const rows = new Set(buttons.map((el) => Math.round(el.getBoundingClientRect().top / 20)));
      for (const [i, el] of buttons.entries()) {
        const r = el.getBoundingClientRect();
        const inside =
          r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom;
        if (!inside || r.width < 43.9) found.push(`${labels[i]} does not fit`);
        for (const x of [r.left + 6, r.right - 6])
          for (const y of [r.top + 6, r.bottom - 6])
            if (!hits(el, x, y)) found.push(`${labels[i]} is covered`);
        let tall = 0;
        for (let y = 0.5; y < innerHeight; y++) if (hits(el, r.left + r.width / 2, y)) tall++;
        // Two rows are low, and take taps past their edges.
        if (tall < (rows.size > 1 ? 42 : 34)) found.push(`${labels[i]} takes ${tall} px`);
      }
      return found;
    }, names);

  const six = ['Peng', 'Chi 3·4·5', 'Chi 4·5·6', 'Chi 5·6·7', 'Gang', 'Pass'];
  for (const { names, ...hand } of [
    { ranks: [1], ready: false, names: ['Peng', 'Gang', 'Pass'] },
    { ranks: [4, 6], ready: false, names: ['Peng', 'Chi', 'Gang', 'Pass'] },
    { ranks: [3, 4, 6, 7], ready: true, faanMin: 0 as const, names: ['Win', 'Pass'] },
    { ranks: [3, 4, 6, 7], ready: true, names: six },
  ]) {
    await offerClaim(page, hand);
    for (const [width, height] of [
      [320, 568],
      [360, 640],
      [390, 844],
      [412, 700],
      [412, 915],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expect
        .poll(() => problems(names), {
          message: `${names.join()} at ${width}x${height}`,
          timeout: 20_000,
        })
        .toEqual([]);
    }
  }

  // The longest words on the smallest phone, against the clock.
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => {
    const { state, setState, setSettings } = (
      globalThis as unknown as {
        __MAHJONG_TEST_GET_STATE__: () => {
          state: GameState;
          setState: (s: GameState) => void;
          setSettings: (s: object) => void;
        };
      }
    ).__MAHJONG_TEST_GET_STATE__();
    setSettings({ terminology: 'cantonese', terminologyOverridden: true });
    const now = Date.now();
    setState({
      ...state,
      rules: { ...state.rules, claimHardWindowMs: 600_000 },
      pendingClaims: {
        discard: state.lastDiscard!,
        deadlineMs: now,
        hardDeadlineMs: now + 600_000,
        submitted: {},
      },
    });
  });
  const calls = ['Pung', 'Sheung 3·4·5', 'Sheung 4·5·6', 'Sheung 5·6·7', 'Kong', 'Pass'];
  await expect.poll(() => problems(calls), { timeout: 20_000 }).toEqual([]);
  const bar = (await page.getByTestId('claim-countdown').boundingBox())!;
  for (const tile of await handTileBoxes(page)) expect(overlaps(bar, tile)).toBe(false);
  expect(errors, 'console / page errors').toEqual([]);
});

test('the glass result card keeps the save-replay chip in the action row, not the seal corner', async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 700 });
  const errors: string[] = [];
  await startSolo(page, errors);
  await waitForDealSettled(page);
  // One discard so the recorder's draft has a frame, then wait for the
  // bots' round-trip (the user's draw cue) before injecting the result —
  // mid-loop the next bot delta would clear `lastResult` again.
  await page.getByTestId('own-hand-tile').first().dispatchEvent('click');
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
  await page.evaluate(() => {
    const store = (
      globalThis as {
        __MAHJONG_TEST_GET_STATE__?: () => { state: unknown; setState: (s: unknown) => void };
      }
    ).__MAHJONG_TEST_GET_STATE__?.();
    if (!store?.state) throw new Error('engine state not ready');
    const cur = store.state as Record<string, unknown>;
    store.setState({
      ...cur,
      phase: 'resolved',
      lastResult: { kind: 'draw', reason: 'wall-empty' },
    });
  });
  const card = page.getByTestId('result-veil-card');
  await expect(card).toBeVisible({ timeout: 15_000 });
  const save = page.getByRole('button', { name: 'Save replay' });
  await expect(save).toBeVisible({ timeout: 10_000 });
  const cardBox = (await card.boundingBox())!;
  const saveBox = (await save.boundingBox())!;
  const heading = (await page.getByText('Drawn game', { exact: true }).boundingBox())!;
  // In the flow under the heading, on the card's left — never the
  // absolute top-right corner the 和 seal takes on a win.
  expect(saveBox.y).toBeGreaterThanOrEqual(heading.y + heading.height);
  expect(saveBox.x).toBeLessThan(cardBox.x + cardBox.width / 2);
  expect(saveBox.height).toBeGreaterThanOrEqual(44);
  await save.dispatchEvent('click');
  await expect(page.getByRole('button', { name: 'Stop saving' })).toBeVisible();
  expect(errors, 'console / page errors').toEqual([]);
});

test('the scoring breakdown header names the players, not their seat indices', async ({ page }) => {
  // Round-5 critic: 'Seat 0 wins — 2 faan' / 'DISCARDED BY SEAT 1' on every
  // viewport. The glass result card's breakdown takes the display names
  // (`ResultPanel` → `ScoringBreakdownModal` `nameOf`).
  await page.setViewportSize({ width: 412, height: 700 });
  const errors: string[] = [];
  await startSolo(page, errors);
  await waitForDealSettled(page);
  await page.evaluate(() => {
    const store = (
      globalThis as {
        __MAHJONG_TEST_GET_STATE__?: () => {
          state: { hands: Record<number, unknown[]> };
          setState: (s: unknown) => void;
        };
      }
    ).__MAHJONG_TEST_GET_STATE__?.();
    if (!store?.state) throw new Error('engine state not ready');
    const cur = store.state as Record<string, unknown> & { hands: Record<number, unknown[]> };
    // A bot (seat 1) wins off the user's discard.
    store.setState({
      ...cur,
      phase: 'resolved',
      lastResult: {
        kind: 'win',
        winner: 1,
        from: 0,
        selfDraw: false,
        tile: cur.hands[1]![0],
        faan: 3,
        breakdown: [],
      },
    });
  });
  const card = page.getByTestId('result-veil-card');
  await expect(card).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'View breakdown' }).dispatchEvent('click');
  const dialog = page.getByRole('dialog', { name: /wins — 3 faan/ });
  const title = dialog.getByRole('heading', { name: /wins — 3 faan/ });
  await expect(title).toBeVisible({ timeout: 10_000 });
  await expect(title).not.toContainText(/Seat \d/);
  await expect(dialog.getByText(/Discarded by you/i)).toBeVisible();
  await expect(page.getByText(/by seat \d/i)).toHaveCount(0);
  expect(errors, 'console / page errors').toEqual([]);
});

test.describe('phone hand ink', () => {
  // The scene caps its pixel ratio at 2, so at 2 the screenshot holds the
  // canvas pixels unscaled. At 1 the thin strokes blur into the face.
  test.use({ deviceScaleFactor: 2 });

  test('phone hand row: tile faces and glyph ink stay even across the row (no specular wash)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 412, height: 700 });
    const errors: string[] = [];
    await startSolo(page, errors);
    await waitForDealSettled(page);
    await page.waitForTimeout(600);
    // Both rows of the held hand: the steep phone camera looks at them
    // almost face-on, where the key light's specular lobe can wash the
    // faces and grey their ink, worst towards the right.
    const tiles = await page.getByTestId('own-hand-tile').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        const label = (el.getAttribute('aria-label') ?? '?').split(',')[0] ?? '?';
        return { label, x: r.left, y: r.top, width: r.width, height: r.height };
      }),
    );
    const rowY = Math.max(...tiles.map((t) => t.y));
    const near = tiles.filter((t) => rowY - t.y < t.height / 2);
    expect(near.length, 'front row').toBeGreaterThanOrEqual(5);
    expect(tiles.length - near.length, 'back row').toBeGreaterThanOrEqual(5);
    const shot = await page.screenshot({ fullPage: false });
    const stats = await page.evaluate(
      async ({ png, rects }) => {
        const img = new Image();
        img.src = `data:image/png;base64,${png}`;
        await img.decode();
        const scale = img.width / window.innerWidth;
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        if (!ctx) throw new Error('no 2d context');
        ctx.drawImage(img, 0, 0);
        const linear = (v: number) => {
          const u = v / 255;
          return u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4;
        };
        const at = (sorted: number[], q: number) => sorted[Math.floor(sorted.length * q)] ?? 0;
        return rects.map((r) => {
          // Inner face: skip the bevel and the ring/lift margins.
          const x = Math.round((r.x + r.width * 0.2) * scale);
          const w = Math.round(r.width * 0.6 * scale);
          const y = Math.round((r.y + r.height * 0.25) * scale);
          const h = Math.round(r.height * 0.55 * scale);
          const d = ctx.getImageData(x, y, w, h).data;
          const luma: number[] = [];
          const luminance: number[] = [];
          for (let i = 0; i < d.length; i += 4) {
            const [red, green, blue] = [d[i] ?? 0, d[i + 1] ?? 0, d[i + 2] ?? 0];
            luma.push(0.2126 * red + 0.7152 * green + 0.0722 * blue);
            luminance.push(0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue));
          }
          luma.sort((a, b) => a - b);
          luminance.sort((a, b) => a - b);
          return {
            label: r.label,
            face: at(luma, 0.85),
            // WCAG contrast of the glyph's solid ink on its own face.
            contrast: (at(luminance, 0.85) + 0.05) / (at(luminance, 0.02) + 0.05),
          };
        });
      },
      { png: shot.toString('base64'), rects: tiles },
    );
    const report = stats
      .map((s) => `${s.label}: face ${s.face.toFixed(0)}, contrast ${s.contrast.toFixed(2)}`)
      .join('\n');
    const faces = stats.map((s) => s.face);
    expect(Math.min(...faces), `faces are lit\n${report}`).toBeGreaterThan(180);
    expect(
      Math.max(...faces) - Math.min(...faces),
      `face luminance spread\n${report}`,
    ).toBeLessThanOrEqual(12);
    // An absolute floor for every tile: comparing tiles with each other
    // misses a wash that greys them all. Washed hands fell to about 1.8 on
    // the right; clean green ink, the palest on these tiles, is above 6.
    expect(
      Math.min(...stats.map((s) => s.contrast)),
      `weakest ink contrast\n${report}`,
    ).toBeGreaterThanOrEqual(4.5);
    expect(errors, 'console / page errors').toEqual([]);
  });
});

/**
 * Start the `win` lesson (a complete 14-tile hand) and skip it, leaving
 * a solo match where the user has the declare-win CTA up and is one
 * discard away from tenpai.
 */
async function startWinHandSkipped(page: Page) {
  await page.goto('/');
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
  const skip = page.getByRole('button', { name: 'Skip lesson' });
  await skip.waitFor({ timeout: 15_000 });
  await skip.dispatchEvent('click');
  await expect(page.getByTestId('tutorial-next')).toHaveCount(0);
}

test('desktop footer controls never sit on the hand row: CTA, tenpai badge, one turn target', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    (
      globalThis as { __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, object> }
    ).__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
  });
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await startWinHandSkipped(page);
  await page.waitForTimeout(900);
  // The declare CTA rides the footer row beside the turn chip — one row
  // under the hand, clear of every tile (round-FB1 critic #2: the CTA
  // row stacked above the chip climbed onto the tiles' bottom edge).
  const declare = page.getByRole('button', { name: /Declare win/ });
  await expect(declare).toBeVisible({ timeout: 15_000 });
  let tiles = await handTileBoxes(page);
  const declareBox = (await declare.boundingBox())!;
  expect(
    tiles.some((t) => overlaps(t, declareBox)),
    'declare CTA over a hand tile',
  ).toBe(false);
  expect(declareBox.y).toBeGreaterThanOrEqual(Math.max(...tiles.map((t) => t.y + t.height)) + 4);
  // The turn chip under the hand carries the `turn-countdown` target on
  // its own — the status pill's segment stands down, so the lesson
  // registry never sees two rects for one id.
  await expect(page.locator('[data-tutorial-target="turn-countdown"]')).toHaveCount(1);
  // The chip only exists while it is the user's turn (the bots below are
  // scripted to do nothing, so the discard hands the turn away for good):
  // take its row now and compare the badge against it after the discard.
  const chipBox = (await page.locator('[data-tutorial-target="turn-countdown"]').boundingBox())!;
  // Discard one tile: tenpai. The 聽 badge heads the footer's centre row
  // — under the hand, beside the turn chip — never the hand band and no
  // longer the far-left corner (round-FB2 critic #9).
  await page.getByTestId('own-hand-tile').first().dispatchEvent('click');
  const badge = page.getByTestId('ready-hand-badge');
  await expect(badge).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(600);
  tiles = await handTileBoxes(page);
  const badgeBox = (await badge.boundingBox())!;
  expect(
    tiles.some((t) => overlaps(t, badgeBox)),
    'tenpai badge over a hand tile',
  ).toBe(false);
  expect(badgeBox.y).toBeGreaterThanOrEqual(Math.max(...tiles.map((t) => t.y + t.height)) + 4);
  expect(badgeBox.y + badgeBox.height).toBeLessThanOrEqual(900 - 4);
  const handLeft = Math.min(...tiles.map((t) => t.x));
  const handRight = Math.max(...tiles.map((t) => t.x + t.width));
  expect(badgeBox.x + badgeBox.width / 2, 'badge centre under the hand').toBeGreaterThan(handLeft);
  expect(badgeBox.x + badgeBox.width / 2, 'badge centre under the hand').toBeLessThan(handRight);
  const badgeMid = badgeBox.y + badgeBox.height / 2;
  expect(badgeMid, 'badge shares the turn chip row').toBeGreaterThan(chipBox.y);
  expect(badgeMid, 'badge shares the turn chip row').toBeLessThan(chipBox.y + chipBox.height);
  // The discard hands the turn away and the lesson's scripted bot feeds
  // a chi, so the claim strip takes the slot from the chip. The badge
  // still heads that row: left of every claim button, same band.
  const strip = page.getByTestId('claim-float');
  await expect(strip.getByRole('button', { name: 'Pass' })).toBeVisible();
  const claimButtons = await strip
    .getByTestId('claim-bar')
    .getByRole('button')
    .evaluateAll((els) =>
      els
        .map((el) => el.getBoundingClientRect())
        .map((r) => ({ x: r.left, y: r.top, h: r.height })),
    );
  expect(claimButtons.length).toBeGreaterThan(0);
  const stripLeft = Math.min(...claimButtons.map((b) => b.x));
  expect(badgeBox.x + badgeBox.width, 'badge heads the claim row').toBeLessThanOrEqual(
    stripLeft + 1,
  );
  for (const b of claimButtons) {
    expect(badgeMid, 'badge shares the claim row').toBeGreaterThan(b.y);
    expect(badgeMid, 'badge shares the claim row').toBeLessThan(b.y + b.h);
  }
  expect(badgeBox.height).toBeGreaterThanOrEqual(56);
  expect(errors, 'console / page errors').toEqual([]);
});

test('desktop claim strip stays in the void band under the hand', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const g = globalThis as {
      __MAHJONG_TEST_SEED__?: number;
      __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, { discards?: unknown[] }>;
    };
    g.__MAHJONG_TEST_SEED__ = 30;
    g.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
  });
  const errors: string[] = [];
  await startSolo(page, errors);
  await page.waitForTimeout(1600);
  await page.evaluate(() => {
    type T = { kind: string; suit?: string; rank?: number; honor?: string };
    const g = globalThis as {
      __MAHJONG_TEST_GET_STATE__?: () => { state: { hands: Record<number, T[]> }; you: number };
      __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, { discards?: T[] }>;
    };
    const s = g.__MAHJONG_TEST_GET_STATE__!();
    const key = (t: T) => (t.kind === 'suit' ? `s:${t.suit}:${t.rank}` : `h:${t.honor}`);
    const mine = s.state.hands[s.you]!;
    const counts = new Map<string, number>();
    for (const t of mine) counts.set(key(t), (counts.get(key(t)) ?? 0) + 1);
    const botFaces = new Set(s.state.hands[1]!.map(key));
    const target = mine.find((t) => (counts.get(key(t)) ?? 0) >= 2 && botFaces.has(key(t)))!;
    g.__MAHJONG_TEST_BOT_SCRIPTS__![1] = { discards: [target] };
    const names: Record<string, string> = {
      E: 'East wind',
      S: 'South wind',
      W: 'West wind',
      N: 'North wind',
      Z: 'Red dragon',
      F: 'Green dragon',
      B: 'White dragon',
    };
    const name = (t: T) => (t.kind === 'suit' ? `${t.rank} ${t.suit}` : names[t.honor!]!);
    const avoid = name(target);
    const btn = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="own-hand-tile"]'),
    ).find((b) => !(b.getAttribute('aria-label') || '').startsWith(avoid))!;
    btn.click();
  });
  const bar = page.getByTestId('claim-bar');
  await expect(bar).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(400);
  const tiles = await handTileBoxes(page);
  const barBox = (await bar.boundingBox())!;
  // The large strip (≤ 84 px) grows up from the 14 px footer pad and
  // stops ≥ 6 px short of the tiles' bottom edge.
  expect(
    tiles.some((t) => overlaps(t, barBox)),
    'claim strip over a hand tile',
  ).toBe(false);
  expect(barBox.y).toBeGreaterThanOrEqual(Math.max(...tiles.map((t) => t.y + t.height)) + 6);
  expect(barBox.height).toBeLessThanOrEqual(84);
  expect(barBox.y + barBox.height).toBeLessThanOrEqual(900 - 10);
  await expect(page.getByRole('button', { name: 'Peng' })).toBeVisible();
  expect(errors, 'console / page errors').toEqual([]);
});

test('phone portrait keeps the tenpai badge on screen through a claim window', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.addInitScript(() => {
    (
      globalThis as { __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, object> }
    ).__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
  });
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await startWinHandSkipped(page);
  await page.waitForTimeout(900);
  await page.getByTestId('own-hand-tile').first().dispatchEvent('click');
  const badge = page.getByTestId('ready-hand-badge');
  await expect(badge).toBeVisible({ timeout: 15_000 });
  // Script seat 1 to throw a face the user holds two of: the claim strip
  // takes the action tray, and the compact 聽 badge moves into the footer
  // row in the sort control's place (round-FB1 critic #5).
  await page.evaluate(() => {
    type T = { kind: string; suit?: string; rank?: number; honor?: string };
    const g = globalThis as {
      __MAHJONG_TEST_GET_STATE__?: () => { state: { hands: Record<number, T[]> }; you: number };
      __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, { discards?: T[] }>;
    };
    const s = g.__MAHJONG_TEST_GET_STATE__!();
    const key = (t: T) => (t.kind === 'suit' ? `s:${t.suit}:${t.rank}` : `h:${t.honor}`);
    const counts = new Map<string, number>();
    for (const t of s.state.hands[s.you]!) counts.set(key(t), (counts.get(key(t)) ?? 0) + 1);
    for (const seat of [1, 2, 3]) {
      const target = s.state.hands[seat]!.find((t) => (counts.get(key(t)) ?? 0) >= 2);
      if (!target) continue;
      g.__MAHJONG_TEST_BOT_SCRIPTS__ = {
        ...(g.__MAHJONG_TEST_BOT_SCRIPTS__ ?? {}),
        [seat]: { discards: [target] },
      };
      return;
    }
    throw new Error('no bot holds a face the user can peng');
  });
  const bar = page.getByTestId('claim-bar');
  await expect(bar).toBeVisible({ timeout: 20_000 });
  await expect(badge).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sort by Suit' })).toHaveCount(0);
  const badgeBox = (await badge.boundingBox())!;
  const barBox = (await bar.boundingBox())!;
  const tiles = await handTileBoxes(page);
  expect(overlaps(badgeBox, barBox), 'badge over the claim strip').toBe(false);
  expect(
    tiles.some((t) => overlaps(t, badgeBox)),
    'badge over a hand tile',
  ).toBe(false);
  expect(badgeBox.y + badgeBox.height).toBeLessThanOrEqual(915 - 4);
  expect(badgeBox.height).toBeLessThanOrEqual(46);
  expect(errors, 'console / page errors').toEqual([]);
});

test('every tile of your row stays on screen, with a gang laid down and the screen turned', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 667, height: 375 });
  const errors: string[] = [];
  await startSolo(page, errors);
  const offScreen = () =>
    page.evaluate(() => {
      type Rect = { left: number; width: number };
      const { tiles } = (
        globalThis as unknown as {
          __MAHJONG_TABLE_3D_DEBUG__: () => {
            tiles: { id: number; zone: string | null; z: number; rect: Rect | null }[];
          };
        }
      ).__MAHJONG_TABLE_3D_DEBUG__();
      // Only the user's own row stands this near the camera.
      const row = tiles.filter((t) => (t.zone === 'hand' || t.zone === 'meld') && t.z > 10.5);
      const out = row.filter(({ rect: r }) => !r || r.left < 0 || r.left + r.width > innerWidth);
      return { count: row.length, out: out.map((t) => t.rect) };
    });
  const sizes = [
    [667, 375],
    [844, 390],
    [820, 1180],
    [640, 360],
  ] as const;
  await waitForDealSettled(page);
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(offScreen, { message: `${width}x${height}`, timeout: 20_000 })
      .toEqual({ count: 14, out: [] });
  }
  // Four of the user's tiles become a gang, and a fifteenth tile replaces the fourth.
  await page.evaluate(() => {
    const { state, setState } = (
      globalThis as unknown as {
        __MAHJONG_TEST_GET_STATE__: () => { state: GameState; setState: (s: GameState) => void };
      }
    ).__MAHJONG_TEST_GET_STATE__();
    const [first, ...wall] = state.wall;
    const hand = state.hands[0];
    setState({
      ...state,
      wall,
      hands: { ...state.hands, 0: [...hand.slice(4), first!] },
      melds: { ...state.melds, 0: [{ kind: 'gang-exposed', tiles: hand.slice(0, 4), from: 1 }] },
    });
  });
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(offScreen, { message: `a gang at ${width}x${height}`, timeout: 20_000 })
      .toEqual({ count: 15, out: [] });
  }
  expect(errors, 'console / page errors').toEqual([]);
});

test('debug tile sheet renders every face with no errors', async ({ page }) => {
  await page.addInitScript(() => {
    (globalThis as { __MAHJONG_DEBUG_TILE_SHEET__?: boolean }).__MAHJONG_DEBUG_TILE_SHEET__ = true;
  });
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.getByRole('button', { name: 'Play vs bots' }).click({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Start match' }).click({ timeout: 20_000 });
  await dismissDice(page);
  await expect(page.getByTestId('table-3d-scene')).toBeVisible({ timeout: 20_000 });
  const snapshot = await page.evaluate(() => {
    const dbg = (
      globalThis as {
        __MAHJONG_TABLE_3D_DEBUG__?: () => { tiles: { zone: string | null; id: number }[] } | null;
      }
    ).__MAHJONG_TABLE_3D_DEBUG__?.();
    return dbg?.tiles.filter((t) => t.zone === 'sheet').map((t) => t.id >> 2) ?? [];
  });
  expect(new Set(snapshot).size).toBe(34);
  const perf = await readPerf(page);
  expect(perf.peakDrawCalls).toBeLessThanOrEqual(BUDGET.drawCalls);
  expect(errors).toEqual([]);
});
