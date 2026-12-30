import type { Page } from '@playwright/test';
import { expect, hermeticTest as test } from './_helpers';
import {
  type Box,
  BUDGET,
  handTileBoxes,
  readPerf,
  setupThreeTableHooks,
  startSolo,
  waitForCameraSettled,
  waitForDealSettled,
} from './_helpers-three-table';

setupThreeTableHooks();

/** Rightmost own-hand hit-target (the honour singleton the lessons ask for). */
async function clickLastOwnTile(page: Page) {
  const tiles = page.getByTestId('own-hand-tile');
  await tiles.first().waitFor({ timeout: 20_000 });
  await tiles.last().dispatchEvent('click');
}

type EngineProbe = {
  state: {
    hands: Record<number, unknown[]>;
    deadWall: unknown[];
    melds: Record<number, { kind: string }[]>;
  };
};

test('phone landscape promoted-gang lesson reaches the promotion and draws the replacement from the dead wall', async ({
  page,
}) => {
  // Round-FB2 blocker: at 812–915 × 375–412 the lesson crashed (React
  // #185) before the CTA. The 3D table must carry the lesson through the
  // promotion: the fourth tile joins the meld, one tile leaves the dead
  // wall and lands in the hand, and nothing errors along the way.
  await page.setViewportSize({ width: 915, height: 412 });
  await page.addInitScript(() => {
    (globalThis as { __MAHJONG_TEST_BOT_PACE_MS__?: number }).__MAHJONG_TEST_BOT_PACE_MS__ = 200;
  });
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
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
    ).__MAHJONG_TEST_START_TUTORIAL__?.('promoted-gang');
  });
  await expect(page.getByTestId('own-hand-tile').first()).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(900);
  await page.getByTestId('tutorial-next').first().dispatchEvent('click');
  await page.waitForTimeout(500);
  await clickLastOwnTile(page);
  await expect(page.getByTestId('claim-bar')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Peng' }).dispatchEvent('click');
  await expect(page.getByTestId('claim-bar')).toHaveCount(0, { timeout: 10_000 });
  await page.waitForTimeout(900);
  await clickLastOwnTile(page);
  await expect(page.getByTestId('wall-draw-next')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('wall-draw-next').dispatchEvent('click');
  const promote = page.getByRole('button', { name: 'Promote gang' });
  await expect(promote).toBeVisible({ timeout: 15_000 });
  const probe = () =>
    page.evaluate(() => {
      const s = (globalThis as { __MAHJONG_TEST_GET_STATE__?: () => EngineProbe })
        .__MAHJONG_TEST_GET_STATE__!();
      return {
        hand: s.state.hands[0]!.length,
        dead: s.state.deadWall.length,
        melds: s.state.melds[0]!.map((m) => m.kind),
      };
    });
  const before = await probe();
  expect(before.dead).toBe(14);
  expect(before.melds).toEqual(['peng']);
  await promote.dispatchEvent('click');
  // The engine shifts `deadWall[0]` into the hand: the promoted tile
  // leaves the hand, the replacement arrives — the count holds while the
  // dead wall is one shorter and the meld is an open gang.
  await expect
    .poll(async () => JSON.stringify(await probe()), { timeout: 10_000 })
    .toBe(JSON.stringify({ hand: before.hand, dead: 13, melds: ['gang-promoted'] }));
  await expect(page.getByTestId('table-3d')).toBeVisible();
  const perf = await readPerf(page);
  expect(perf.peakDrawCalls).toBeLessThanOrEqual(BUDGET.drawCalls);
  expect(errors, 'console / page errors').toEqual([]);
});

/**
 * Drive a solo match (seed 41, the user is dealer) to two claimed melds:
 * a peng fed by bot 1 and a single-shape chi fed by bot 3 (the seat
 * before the user — the only one a chi can come from), then discard so
 * the concealed hand is down to 7 tiles. Mirrors `scripts/shot-states.mjs`
 * `match-two-melds`. Bots are forced to pass so a coin-flip peng on the
 * user's discard cannot reorder the turns.
 */
async function driveTwoMelds(page: Page) {
  const claimBar = page.getByTestId('claim-bar');
  // Read the deal, script the two feeds and discard a tile that keeps
  // both the pair and the run in hand.
  await page.evaluate(() => {
    type T = { kind: string; suit?: string; rank?: number; honor?: string };
    const g = globalThis as {
      __MAHJONG_TEST_GET_STATE__?: () => { state: { hands: Record<number, T[]> }; you: number };
      __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, { discards?: T[] }>;
      __E2E_AVOID__?: string[];
    };
    const s = g.__MAHJONG_TEST_GET_STATE__!();
    const key = (t: T) => (t.kind === 'suit' ? `s:${t.suit}:${t.rank}` : `h:${t.honor}`);
    const mine = s.state.hands[s.you]!;
    const counts = new Map<string, number>();
    for (const t of mine) counts.set(key(t), (counts.get(key(t)) ?? 0) + 1);
    const bot1 = new Set(s.state.hands[1]!.map(key));
    const bot3 = new Set(s.state.hands[3]!.map(key));
    const peng = mine.find((t) => counts.get(key(t)) === 2 && bot1.has(key(t)))!;
    let chi: { suit: string; keep: number[]; tile: T } | null = null;
    for (const suit of ['man', 'pin', 'sou']) {
      const has = (r: number) => counts.get(`s:${suit}:${r}`) ?? 0;
      for (let r = 1; r <= 8 && !chi; r++) {
        if (has(r) !== 1 || has(r + 1) !== 1) continue;
        for (const x of [r - 1, r + 2]) {
          if (x < 1 || x > 9 || has(x) > 0 || !bot3.has(`s:${suit}:${x}`)) continue;
          const near = [x - 2, x - 1, x + 1, x + 2].filter((q) => q >= 1 && q <= 9 && has(q) > 0);
          if (near.length === 2) {
            chi = { suit, keep: [r, r + 1], tile: { kind: 'suit', suit, rank: x } };
            break;
          }
        }
      }
    }
    if (!chi) throw new Error('seed 41: no single-shape chi bot 3 can feed');
    g.__MAHJONG_TEST_BOT_SCRIPTS__![1] = { discards: [peng] };
    g.__MAHJONG_TEST_BOT_SCRIPTS__![3] = { discards: [chi.tile] };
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
    g.__E2E_AVOID__ = [name(peng), ...chi.keep.map((r) => `${r} ${chi!.suit}`)];
  });
  const discardKeeping = () =>
    page.evaluate(() => {
      const avoid = (globalThis as { __E2E_AVOID__?: string[] }).__E2E_AVOID__ ?? [];
      const btn = Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="own-hand-tile"]'),
      ).find((b) => !avoid.some((a) => (b.getAttribute('aria-label') || '').startsWith(a)))!;
      btn.click();
    });
  await discardKeeping();
  await expect(claimBar).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Peng', exact: true }).click();
  await expect(claimBar).toBeHidden({ timeout: 10_000 });
  await page.waitForTimeout(400);
  await discardKeeping();
  await expect(page.getByRole('button', { name: 'Chi', exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole('button', { name: 'Chi', exact: true }).click();
  await expect(claimBar).toBeHidden({ timeout: 10_000 });
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const g = globalThis as {
            __MAHJONG_TEST_GET_STATE__?: () => {
              state: {
                hands: Record<number, unknown[]>;
                melds: Record<number, { kind: string }[]>;
              };
            };
          };
          const s = g.__MAHJONG_TEST_GET_STATE__!().state;
          return `${s.melds[0]!.map((m) => m.kind).join('+')}:${s.hands[0]!.length}`;
        }),
      { timeout: 10_000 },
    )
    .toBe('peng+chi:8');
  await page.waitForTimeout(400);
  // Discard to 7 concealed tiles.
  await page.getByTestId('own-hand-tile').first().click();
}

/** Wait for the user's draw cue, passing any incidental claim window on the way. */
async function waitForDrawCuePassing(page: Page, timeoutMs = 30_000) {
  const cue = page.getByTestId('wall-draw-next').first();
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await cue.isVisible().catch(() => false)) return;
    const pass = page.getByRole('button', { name: 'Pass', exact: true }).first();
    if (await pass.isVisible().catch(() => false))
      await pass.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(250);
  }
  await expect(cue).toBeVisible({ timeout: 1 });
}

/**
 * Round-4 feedback: with two melds out the hand is 7 tiles, 8 once the
 * next tile is drawn — and the held hand kept up to 8 on one row while
 * the frame is sized for 7 (six at pitch + the drawn tile with its gap),
 * so the row overflowed both edges and the outer tiles were only half
 * visible. The split is now decided from the hand with the drawn slot
 * reserved: 7 → 4 + 3, 8 → 4 + 4, every tile inside the viewport, and
 * the row count does not flip between the discard and the next draw.
 */
for (const [w, h] of [
  [412, 700],
  [360, 640],
] as const) {
  test(`phone in a browser (${w}×${h}): a 7-tile hand splits into two rows and the drawn tile stays on screen`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: w, height: h });
    await page.addInitScript(() => {
      const g = globalThis as {
        __MAHJONG_TEST_SEED__?: number;
        __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, object>;
        __MAHJONG_TUTORIAL_FORCE_PASS__?: boolean;
      };
      g.__MAHJONG_TEST_SEED__ = 41;
      g.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
      g.__MAHJONG_TUTORIAL_FORCE_PASS__ = true;
    });
    const errors: string[] = [];
    await startSolo(page, errors);
    await waitForDealSettled(page);
    await driveTwoMelds(page);
    const tiles = page.getByTestId('own-hand-tile');
    await expect(tiles).toHaveCount(7);
    await waitForDealSettled(page);
    // Row sizes, back row first: tiles whose tops are within half a tile
    // height (20 px) of each other share a row — a fixed 20 px bucket
    // split one row across a boundary at 360 px wide.
    const rowsOf = (boxes: Box[]) => {
      const rows: number[][] = [];
      for (const y of boxes.map((b) => b.y).sort((a, b) => a - b)) {
        const row = rows[rows.length - 1];
        if (row && y - row[0]! < 20) row.push(y);
        else rows.push([y]);
      }
      return rows.map((r) => r.length);
    };
    const inside = (boxes: Box[]) => {
      for (const b of boxes) {
        expect(b.width).toBeGreaterThanOrEqual(44);
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width).toBeLessThanOrEqual(w);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.y + b.height).toBeLessThanOrEqual(h);
      }
    };
    const seven = await handTileBoxes(page);
    inside(seven);
    expect(rowsOf(seven), '7 tiles: two rows (4 + 3)').toEqual([4, 3]);
    // Draw: 8 tiles, still two rows (4 + 4), the drawn tile on screen.
    await waitForDrawCuePassing(page);
    await page.getByTestId('wall-draw-next').first().click();
    await expect(tiles).toHaveCount(8);
    await waitForDealSettled(page);
    const eight = await handTileBoxes(page);
    inside(eight);
    expect(rowsOf(eight), '8 tiles: two rows (4 + 4)').toEqual([4, 4]);
    await expect(
      page.locator('[data-testid="own-hand-tile"][aria-label*="just drawn"]'),
    ).toHaveCount(1);
    expect(errors, 'console / page errors').toEqual([]);
  });
}
test('portrait river zoom is a plan view with no wall; the tray carries the draw pill', async ({
  page,
}) => {
  // Round-FB4: the zoom is an 84° plan view of the four rivers framed
  // between the zoom header and the held hand. No wall is laid out
  // while zoomed (a plan-view block and a wall cannot share a 412×700
  // band), so the draw control moves into the action tray under the
  // classic `wall-draw-next` id; the toast slot is the felt under the
  // block on the tall phone and the header's badge row on a short one.
  await page.setViewportSize({ width: 412, height: 915 });
  const errors: string[] = [];
  await startSolo(page, errors);
  await waitForDealSettled(page);
  const table = page.getByTestId('table-3d');
  const tiles = page.getByTestId('own-hand-tile');
  // Discard; the bots play out (zero pacing) and the user's draw cue
  // comes round on the projected wall stack. Park the pointer off the
  // hand so no hover lift skews the resting rects.
  await tiles.first().click();
  await page.mouse.move(2, 2);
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
  // The discard re-flowed the held rows (14 → 13 tiles): let the tile
  // springs land before sampling the resting rects.
  await waitForDealSettled(page);
  const restingTops = await tiles.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().top),
  );
  const zoomT0 = await page.evaluate(() => performance.now());
  await page.getByRole('button', { name: 'Zoom into the discards' }).click();
  await expect(table).toHaveAttribute('data-river-zoom', 'true');
  // The wall leaves the scene …
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const dbg = (
            globalThis as {
              __MAHJONG_TABLE_3D_DEBUG__?: () => { tiles: { zone: string | null }[] } | null;
            }
          ).__MAHJONG_TABLE_3D_DEBUG__?.();
          return dbg
            ? dbg.tiles.filter((t) => t.zone === 'wall' || t.zone === 'deadWall').length
            : -1;
        }),
      { timeout: 10_000 },
    )
    .toBe(0);
  // … and the tray's turn row carries the one draw control, under the
  // held hand, never on the table.
  const pill = page.getByTestId('action-tray').getByTestId('wall-draw-next');
  await expect(pill).toBeVisible();
  await expect(pill).toHaveAccessibleName('Draw next tile');
  await expect(page.locator('[data-testid="wall-draw-next"]')).toHaveCount(1);
  const handBottom = Math.max(
    ...(await tiles.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().bottom))),
  );
  const pillBox = (await pill.boundingBox())!;
  expect(pillBox.y).toBeGreaterThanOrEqual(handBottom - 1);
  // The held hand stays put through the camera move.
  await waitForCameraSettled(page, zoomT0);
  const zoomedTops = await tiles.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().top),
  );
  for (let i = 0; i < restingTops.length; i++)
    expect(Math.abs(zoomedTops[i]! - restingTops[i]!)).toBeLessThan(6);
  // The tall phone leaves felt under the block for the toast.
  await expect(table).toHaveAttribute('data-toast-slot', 'felt');
  // Early in the hand the frame fits the rows present (one tile per
  // river here: the first rows plus one, `riverZoomBlock`), not the
  // reserved three: a river tile reads ≥ 40 CSS px wide where the
  // reserved frame gave ~33 (round-5: "three empty river rows").
  const riverWidths = await page.evaluate(() => {
    const dbg = (
      globalThis as {
        __MAHJONG_TABLE_3D_DEBUG__?: () => {
          tiles: { zone: string | null; rect: { width: number } | null }[];
        } | null;
      }
    ).__MAHJONG_TABLE_3D_DEBUG__?.();
    return dbg?.tiles.filter((t) => t.zone === 'discard' && t.rect).map((t) => t.rect!.width) ?? [];
  });
  expect(riverWidths.length).toBeGreaterThanOrEqual(4);
  expect(Math.min(...riverWidths)).toBeGreaterThanOrEqual(40);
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
  await expect(tiles).toHaveCount(14);
  // Portrait keeps the zoom through the own turn; the pill has gone.
  await expect(table).toHaveAttribute('data-river-zoom', 'true');
  await expect(page.getByTestId('wall-draw-next')).toHaveCount(0);
  // A phone in a browser: the block is height-bound to the hand's band,
  // so the toast takes the header's badge row instead.
  await page.setViewportSize({ width: 412, height: 700 });
  await expect(table).toHaveAttribute('data-river-zoom', 'true');
  await expect(table).toHaveAttribute('data-toast-slot', 'strip', { timeout: 10_000 });
  await expect(tiles).toHaveCount(14);
  await page.getByTestId('river-zoom-exit').click();
  await expect(table).toHaveAttribute('data-river-zoom', 'false');
  const perf = await readPerf(page);
  expect(perf.peakDrawCalls).toBeLessThanOrEqual(BUDGET.drawCalls);
  expect(errors, 'console / page errors').toEqual([]);
});

for (const { w, h, thumbSide } of [
  { w: 320, h: 568, thumbSide: 'off' },
  { w: 412, h: 915, thumbSide: 'right' },
]) {
  test(`the hand holds still through every frame of the river zoom (${w}×${h}, one-handed: ${thumbSide})`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.addInitScript(
      (side) =>
        localStorage.setItem('mj.settings.v1', JSON.stringify({ locale: 'en', thumbSide: side })),
      thumbSide,
    );
    await page.setViewportSize({ width: w, height: h });
    const errors: string[] = [];
    await startSolo(page, errors);
    // Off the hand, so that no tile is lifted by the pointer.
    await page.mouse.move(2, 2);
    await waitForDealSettled(page);
    // Sampled in the page: a round trip per frame would miss most of the move.
    const seen = await page.evaluate(async () => {
      type Rect = { left: number; top: number; width: number; height: number };
      const g = globalThis as unknown as {
        __MAHJONG_TABLE_3D_DEBUG__: () => {
          tiles: { id: number; zone: string | null; rect: Rect | null }[];
        };
        __MAHJONG_TEST_CAMERA_MOTION__: () => { live: boolean };
      };
      const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
      const live = () => g.__MAHJONG_TEST_CAMERA_MOTION__().live;
      const buttons = Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="own-hand-tile"]'),
      );
      const rack = document.querySelector<HTMLElement>('[data-testid="mobile-walnut-rack"]')!;
      const edges = (r: Rect) => [r.left, r.top, r.left + r.width, r.top + r.height];
      const boxes = () => [...buttons, rack].map((el) => edges(el.getBoundingClientRect()));
      const drawn = () =>
        g
          .__MAHJONG_TABLE_3D_DEBUG__()
          .tiles.filter((t) => t.zone === 'hand')
          .map((t) => edges(t.rect!));
      const apart = (a: number[][], b: number[][]) =>
        a.length === b.length
          ? Math.max(...a.flatMap((r, i) => r.map((v, j) => Math.abs(v - b[i]![j]!))))
          : Number.POSITIVE_INFINITY;
      // A tile the pointer has just left takes a moment to sink back.
      let last = boxes();
      const restBy = performance.now() + 10_000;
      for (let still = 0; still < 10 && performance.now() < restBy; ) {
        await frame();
        const next = boxes();
        still = apart(next, last) < 0.01 ? still + 1 : 0;
        last = next;
      }
      const restBoxes = boxes();
      const restDrawn = drawn();
      const out = { tiles: restDrawn.length, boxes: 0, drawn: 0, missed: 0, moves: [] as number[] };
      const look = () => {
        out.boxes = Math.max(out.boxes, apart(boxes(), restBoxes));
        out.drawn = Math.max(out.drawn, apart(drawn(), restDrawn));
        for (const el of buttons) {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (hit?.closest('[data-testid="own-hand-tile"]') !== el) out.missed++;
        }
      };
      /** Tap the discards, then watch `most` frames of the move, or all of it. */
      const toggle = async (most = Number.POSITIVE_INFINITY) => {
        document.querySelector<HTMLElement>('[data-testid="shared-discards-region"]')!.click();
        const until = performance.now() + 12_000;
        let moving = 0;
        while (performance.now() < until && moving < most) {
          await frame();
          look();
          if (live()) moving++;
          else if (moving > 0) break;
        }
        // The last of the easing, below the settle threshold.
        if (most === Number.POSITIVE_INFINITY)
          for (let i = 0; i < 5; i++) {
            await frame();
            look();
          }
        out.moves.push(moving);
      };
      await toggle(); // in
      await toggle(); // out
      await toggle(2); // in, turned back on the way
      await toggle(2);
      await toggle(); // in again
      await toggle(); // and home
      return out;
    });
    expect(seen.tiles).toBeGreaterThanOrEqual(13);
    for (const frames of seen.moves)
      expect(frames, 'frames with the camera moving').toBeGreaterThanOrEqual(2);
    expect(seen.drawn, 'rendered tiles, CSS px').toBeLessThanOrEqual(1);
    expect(seen.boxes, 'hit targets and rack, CSS px').toBeLessThanOrEqual(1);
    expect(seen.missed, 'tiles that did not take a tap at their middle').toBe(0);
    await expect(page.getByTestId('table-3d')).toHaveAttribute('data-river-zoom', 'false');
    expect(errors, 'console / page errors').toEqual([]);
  });
}

test('the river zoom sinks the walls through the felt and raises them back, never blinking', async ({
  page,
}) => {
  // Round-5 feedback: "all other tiles suddenly being unrendered and
  // then re-rendered is jarring". Tiles that leave the layout — the four
  // walls and the side seats' rows when the portrait zoom lays none out —
  // sink under the felt at full size (`vanish`) and rise back up through
  // it (`rise`) instead of blinking off and popping in from scale 0.
  // Slow motion ×12 stretches the 360 ms sink to ~4.3 s; the samplers run
  // alongside the taps because on a loaded SwiftShader shard a click
  // returns seconds later, after the motion has finished, and the debug
  // snapshot (every tile's rect) takes the better part of a second to
  // read there, so the sink is sampled for as long as it lasts and the
  // first sample is compared with the last.
  const SLOWMO = 12;
  await page.addInitScript((slow) => {
    (globalThis as { __MAHJONG_TEST_MOTION_SLOWMO__?: number }).__MAHJONG_TEST_MOTION_SLOWMO__ =
      slow;
  }, SLOWMO);
  await page.setViewportSize({ width: 412, height: 915 });
  const errors: string[] = [];
  await startSolo(page, errors);
  await waitForDealSettled(page);
  const table = page.getByTestId('table-3d');
  type Sample = { id: number; y: number; scale: number; ms: number; top: number; casts: boolean };
  type Summary = {
    wallIds: number[];
    vanishing: Sample[];
    rising: Sample[];
    visible: number[];
    ys: [number, number][];
  };
  const summary = () =>
    page.evaluate((): Summary | null => {
      const dbg = (
        globalThis as {
          __MAHJONG_TABLE_3D_DEBUG__?: () => {
            tiles: {
              id: number;
              zone: string | null;
              y: number;
              scale: number;
              top: number;
              castsShadow: boolean;
              flight: { kind: string; ms: number } | null;
            }[];
          } | null;
        }
      ).__MAHJONG_TABLE_3D_DEBUG__?.();
      if (!dbg) return null;
      const pick = (kind: string) =>
        dbg.tiles
          .filter((t) => t.flight?.kind === kind)
          .map((t) => ({
            id: t.id,
            y: t.y,
            scale: t.scale,
            ms: t.flight?.ms ?? 0,
            top: t.top,
            casts: t.castsShadow,
          }));
      return {
        wallIds: dbg.tiles
          .filter((t) => t.zone === 'wall' || t.zone === 'deadWall')
          .map((t) => t.id),
        vanishing: pick('vanish'),
        rising: pick('rise'),
        visible: dbg.tiles.map((t) => t.id),
        ys: dbg.tiles.map((t) => [t.id, t.y] as [number, number]),
      };
    });
  /** Poll until `n` samples with any tile in `kind` have been collected. */
  const collect = async (kind: 'vanishing' | 'rising', n: number) => {
    const out: Summary[] = [];
    await expect
      .poll(
        async () => {
          const s = await summary();
          if (s && s[kind].length > 0) out.push(s);
          return out.length;
        },
        { timeout: 20_000, intervals: [40, 40, 60, 60, 100, 100, 200] },
      )
      .toBeGreaterThanOrEqual(n);
    return out;
  };
  const before = (await summary())!;
  expect(before.wallIds.length).toBeGreaterThan(60);
  const restY = new Map(before.ys);
  const zoomIn = page.getByRole('button', { name: 'Zoom into the discards' }).click();
  // Sample the sink from its first frame until no tile is sinking any more.
  const sinking: Summary[] = [];
  await expect
    .poll(
      async () => {
        const s = await summary();
        if (s && s.vanishing.length > 0) sinking.push(s);
        return sinking.length > 0 && (s?.vanishing.length ?? 0) === 0 ? 'sunk' : 'sinking';
      },
      { timeout: 40_000, intervals: [40, 40, 60, 100, 100, 200] },
    )
    .toBe('sunk');
  await zoomIn;
  await expect(table).toHaveAttribute('data-river-zoom', 'true');
  expect(sinking.length, 'samples taken while the walls sank').toBeGreaterThanOrEqual(2);
  // Mid-sink: every wall tile is still rendered, full size, on its way
  // down under slow motion. The sink eases in, so compare the first
  // sample with the last (the snapshot rounds y to 0.01).
  const s0 = sinking[0]!;
  const s1 = sinking[sinking.length - 1]!;
  const sinkingIds = new Set(s0.vanishing.map((t) => t.id));
  for (const id of before.wallIds) expect(sinkingIds.has(id), `wall tile ${id} sinks`).toBe(true);
  for (const t of s0.vanishing) {
    expect(t.scale).toBe(1);
    expect(t.ms).toBe(360 * SLOWMO);
    expect(t.y).toBeLessThanOrEqual(restY.get(t.id)! + 1e-6);
  }
  // Shadow pass (round-5: light speckles where a stack crossed the felt):
  // a sinking tile casts exactly while its top is above the floor — in
  // every sample, whatever the shard's timing — and the first sample,
  // barely under way, still has every stack casting.
  const FLOOR = 0.15;
  for (const s of sinking)
    for (const t of s.vanishing) expect(t.casts, `tile ${t.id} top ${t.top}`).toBe(t.top > FLOOR);
  expect(s0.vanishing.every((t) => t.casts)).toBe(true);
  let dropped = 0;
  for (const t of s1.vanishing) {
    const prev = s0.vanishing.find((p) => p.id === t.id);
    if (!prev) continue;
    expect(t.y).toBeLessThanOrEqual(prev.y + 1e-6);
    if (t.y < prev.y - 1e-3) dropped++;
  }
  expect(dropped, 'tiles lower in the last sample than the first').toBeGreaterThan(0);
  // Sunk: hidden — and no wall tile was ever drawn at scale 0 in view.
  const gone = (await summary())!;
  for (const id of before.wallIds) expect(gone.visible).not.toContain(id);
  // The dealer chip went down with them (round-6: its portrait spot in
  // front of the near wall's heel lands in the held hand's band under
  // the plan view): hidden, under the felt, no longer a shadow caster.
  await expect
    .poll(async () => (await readChip(page))?.visible ?? null, { timeout: 20_000 })
    .toBe(false);
  const sunkChip = (await readChip(page))!;
  expect(sunkChip.top).toBeLessThan(0);
  expect(sunkChip.castsShadow).toBe(false);
  expect(sunkChip.rect).toBeNull();
  // Zoom out: the walls rise from under the felt, full size, back to rest.
  const zoomOut = page.getByTestId('river-zoom-exit').click();
  const risingSamples = await collect('rising', 1);
  await zoomOut;
  await expect(table).toHaveAttribute('data-river-zoom', 'false');
  const r0 = risingSamples[0]!;
  const risingIds = new Set(r0.rising.map((t) => t.id));
  for (const id of before.wallIds) expect(risingIds.has(id), `wall tile ${id} rises`).toBe(true);
  for (const t of r0.rising) {
    expect(t.scale).toBe(1);
    expect(t.ms).toBe(320 * SLOWMO);
    expect(t.y).toBeLessThan(restY.get(t.id)!);
    expect(t.casts).toBe(t.top > FLOOR);
  }
  await expect
    .poll(async () => (await summary())?.rising.length ?? -1, { timeout: 20_000 })
    .toBe(0);
  const after = (await summary())!;
  expect([...after.wallIds].sort((a, b) => a - b)).toEqual(
    [...before.wallIds].sort((a, b) => a - b),
  );
  for (const [id, y] of after.ys)
    if (before.wallIds.includes(id)) expect(Math.abs(y - restY.get(id)!)).toBeLessThan(0.02);
  // …and the chip is back on the felt, casting again.
  await expect
    .poll(async () => (await readChip(page))?.visible ?? null, { timeout: 20_000 })
    .toBe(true);
  const chipBack = (await readChip(page))!;
  expect(chipBack.top).toBeCloseTo(0.22, 1);
  expect(chipBack.castsShadow).toBe(true);
  expect(chipBack.rect).not.toBeNull();
  expect(errors, 'console / page errors').toEqual([]);
});
/**
 * Round-FB5: "when zooming in, the hand tiles hide the peng / chi tiles".
 * The plan-view zoom pins the near river's last row above the held hand,
 * so the rack line the held hand's flat melds lay on (z ≈ 10–11.7) fell
 * under the hand on screen. Zoomed, the user's melds move to a shelf
 * just past their river (`layout.zoomMeldShelf`) and the frame pins the
 * shelf's near edge above the hand (`riverZoomFrameFor`'s `shelfDepth`),
 * so every meld tile lies between the river block and the hand, inside
 * the viewport and under no hand tile — on both short phones, where the
 * zoom is height-bound and has to back off for the shelf.
 */
for (const [w, h] of [
  [412, 700],
  [360, 640],
] as const) {
  test(`portrait river zoom (${w}×${h}) keeps two melds on the shelf between the river block and the held hand`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: w, height: h });
    await page.addInitScript(() => {
      const g = globalThis as {
        __MAHJONG_TEST_SEED__?: number;
        __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, object>;
        __MAHJONG_TUTORIAL_FORCE_PASS__?: boolean;
      };
      g.__MAHJONG_TEST_SEED__ = 41;
      g.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
      g.__MAHJONG_TUTORIAL_FORCE_PASS__ = true;
    });
    const errors: string[] = [];
    await startSolo(page, errors);
    await waitForDealSettled(page);
    await driveTwoMelds(page);
    const tiles = page.getByTestId('own-hand-tile');
    await expect(tiles).toHaveCount(7);
    // The bots play round to the user's draw cue (forced to pass, so the
    // user's are the only melds on the table) and the state holds there.
    await waitForDrawCuePassing(page);
    await waitForDealSettled(page);
    await page.mouse.move(2, 2);
    const table = page.getByTestId('table-3d');
    const zoomT0 = await page.evaluate(() => performance.now());
    await page.getByRole('button', { name: 'Zoom into the discards' }).click();
    await expect(table).toHaveAttribute('data-river-zoom', 'true');
    await waitForCameraSettled(page, zoomT0);
    await waitForDealSettled(page);
    type DbgRect = { left: number; top: number; width: number; height: number };
    type DbgTile = { id: number; zone: string | null; rect: DbgRect | null };
    const snap = await page.evaluate(() => {
      const dbg = (
        globalThis as { __MAHJONG_TABLE_3D_DEBUG__?: () => { tiles: DbgTile[] } | null }
      ).__MAHJONG_TABLE_3D_DEBUG__?.();
      return dbg?.tiles ?? [];
    });
    const rectsOf = (zone: string) =>
      snap.filter((t) => t.zone === zone).map((t) => t.rect!) as DbgRect[];
    const melds = rectsOf('meld');
    const hand = rectsOf('hand');
    const discards = rectsOf('discard');
    expect(melds, 'peng + chi: six meld tiles, all projected').toHaveLength(6);
    expect(melds.every((r) => r !== null)).toBe(true);
    expect(hand).toHaveLength(7);
    expect(discards.length).toBeGreaterThan(0);
    const bottom = (r: DbgRect) => r.top + r.height;
    const riverBottom = Math.max(...discards.map(bottom));
    const handTop = Math.min(...hand.map((r) => r.top));
    const handBoxes = await handTileBoxes(page);
    const hit = (a: DbgRect, b: DbgRect) =>
      a.left < b.left + b.width &&
      a.left + a.width > b.left &&
      a.top < b.top + b.height &&
      a.top + a.height > b.top;
    for (const m of melds) {
      // Inside the viewport, with a little felt at the sides.
      expect(m.left).toBeGreaterThanOrEqual(2);
      expect(m.left + m.width).toBeLessThanOrEqual(w - 2);
      expect(m.top).toBeGreaterThanOrEqual(0);
      // Below the last river row and wholly above the held hand — under
      // no hand tile (projected box) and no hand hit-target (44 px floor).
      expect(m.top).toBeGreaterThanOrEqual(riverBottom - 1);
      expect(bottom(m)).toBeLessThanOrEqual(handTop);
      // Round-6: the shelf lies in the row the block reserves past the
      // own river's last row — ≤ 12 px under it (it read as attached to
      // the hand at 39–75 px) — and every meld tile keeps ≥ 8 px above
      // the hand's band.
      expect(m.top).toBeLessThanOrEqual(riverBottom + 12);
      expect(bottom(m)).toBeLessThanOrEqual(handTop - 8);
      for (const hr of hand) expect(hit(m, hr)).toBe(false);
      for (const b of handBoxes)
        expect(hit(m, { left: b.x, top: b.y, width: b.width, height: b.height })).toBe(false);
    }
    // The dealer chip is not in the plan view at all (its portrait spot
    // in front of the near wall's heel projects into the hand's band).
    const zoomedChip = await readChip(page);
    expect(zoomedChip).not.toBeNull();
    expect(zoomedChip!.visible).toBe(false);
    // The shelf's near edge is what the frame pins above the hand's band,
    // so no toast can fit under it here: the toast slot is the header's.
    await expect(table).toHaveAttribute('data-toast-slot', 'strip');
    // Leaving the zoom puts the melds back on the rack line, off the shelf.
    await page.getByTestId('river-zoom-exit').click();
    await expect(table).toHaveAttribute('data-river-zoom', 'false');
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const dbg = (
              globalThis as {
                __MAHJONG_TABLE_3D_DEBUG__?: () => {
                  tiles: { zone: string | null; z: number }[];
                } | null;
              }
            ).__MAHJONG_TABLE_3D_DEBUG__?.();
            const z = dbg?.tiles.filter((t) => t.zone === 'meld').map((t) => t.z) ?? [];
            return z.length === 6 && z.every((v) => v > 9.9) ? 'rack' : `shelf:${z.join(',')}`;
          }),
        { timeout: 10_000 },
      )
      .toBe('rack');
    // …and the chip rises back onto the felt, clear of every hand tile.
    await expect
      .poll(async () => (await readChip(page))?.visible ?? null, { timeout: 20_000 })
      .toBe(true);
    await waitForDealSettled(page);
    const chip = (await readChip(page))!;
    expect(chip.rect).not.toBeNull();
    for (const b of await handTileBoxes(page))
      expect(hit(chip.rect!, { left: b.x, top: b.y, width: b.width, height: b.height })).toBe(
        false,
      );
    const perf = await readPerf(page);
    expect(perf.peakDrawCalls).toBeLessThanOrEqual(BUDGET.drawCalls);
    expect(errors, 'console / page errors').toEqual([]);
  });
}

/** Live tile poses from the scene (`TableDebugSnapshot.tiles`, world units). */
async function readTablePoses(page: Page) {
  return page.evaluate(() => {
    const dbg = (
      globalThis as {
        __MAHJONG_TABLE_3D_DEBUG__?: () => {
          tiles: {
            id: number;
            zone: string | null;
            x: number;
            y: number;
            z: number;
            scale: number;
          }[];
        } | null;
      }
    ).__MAHJONG_TABLE_3D_DEBUG__?.();
    return dbg ? dbg.tiles : [];
  });
}

/** One tile's box corners from the debug snapshot (world + screen, CSS px). */
interface TileCorner {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
}
interface TileWithCorners {
  id: number;
  zone: string | null;
  x: number;
  y: number;
  z: number;
  rect: { left: number; top: number; width: number; height: number } | null;
  corners: TileCorner[] | null;
}
async function readTableTiles(page: Page): Promise<TileWithCorners[]> {
  return page.evaluate(() => {
    const dbg = (
      globalThis as {
        __MAHJONG_TABLE_3D_DEBUG__?: (opts?: {
          corners?: boolean;
        }) => { tiles: TileWithCorners[] } | null;
      }
    ).__MAHJONG_TABLE_3D_DEBUG__?.({ corners: true });
    return dbg ? dbg.tiles : [];
  });
}

/**
 * Script bot `seat` to peng the user's first discard and make it: the
 * user (dealer for the seed) discards a face that seat holds two of
 * (the `match-claim-toast` setup). Seeds with such a pair *and* that
 * seat's own wall standing after the deal: 9 → seat 1, 25 → seat 2,
 * 49 → seat 3.
 */
async function botPengsFirstDiscard(page: Page, seat: 1 | 2 | 3) {
  await page.evaluate((bot) => {
    type T = { kind: string; suit?: string; rank?: number; honor?: string };
    const g = globalThis as {
      __MAHJONG_TEST_GET_STATE__?: () => { state: { hands: Record<number, T[]> }; you: number };
      __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, { claims?: { kind: string }[] }>;
    };
    const s = g.__MAHJONG_TEST_GET_STATE__!();
    const key = (t: T) => (t.kind === 'suit' ? `s:${t.suit}:${t.rank}` : `h:${t.honor}`);
    const botCounts = new Map<string, number>();
    for (const t of s.state.hands[bot]!) botCounts.set(key(t), (botCounts.get(key(t)) ?? 0) + 1);
    const target = s.state.hands[s.you]!.find((t) => (botCounts.get(key(t)) ?? 0) >= 2)!;
    g.__MAHJONG_TEST_BOT_SCRIPTS__![bot] = { claims: [{ kind: 'peng' }] };
    const names: Record<string, string> = {
      E: 'East wind',
      S: 'South wind',
      W: 'West wind',
      N: 'North wind',
      Z: 'Red dragon',
      F: 'Green dragon',
      B: 'White dragon',
    };
    const want = target.kind === 'suit' ? `${target.rank} ${target.suit}` : names[target.honor!]!;
    const btn = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="own-hand-tile"]'),
    ).find((b) => (b.getAttribute('aria-label') || '').startsWith(want))!;
    btn.click();
  }, seat);
}

/**
 * Screen-space clearance (CSS px) between a side seat's flat melds and
 * its own wall's silhouette — the two-high stacks' top outer edge, read
 * at each meld corner's own screen row (a whole-box rect cannot say
 * this: a nearer stack's rect reaches ~12 px further out than the
 * silhouette beside the meld). `bottom` is for the meld's inner corners
 * on the felt, `top` for its top face's inner edge; negative = hidden.
 */
function sideMeldClearance(tiles: TileWithCorners[], side: 1 | -1) {
  const melds = tiles.filter((t) => t.zone === 'meld' && t.x * side > 10.2 && t.corners);
  const wall = tiles.filter(
    (t) =>
      (t.zone === 'wall' || t.zone === 'deadWall') &&
      t.x * side > 6 &&
      Math.abs(t.z) < 8.1 &&
      t.y > 0.62 && // level 1: its top edge is the silhouette
      t.corners,
  );
  const sil = wall
    .flatMap((w) =>
      [...w.corners!]
        .filter((c) => c.y > w.y)
        .sort((a, b) => Math.abs(b.x) - Math.abs(a.x))
        .slice(0, 2),
    )
    .sort((a, b) => a.sy - b.sy);
  const silX = (sy: number): number | null => {
    for (let i = 0; i + 1 < sil.length; i++) {
      const a = sil[i]!;
      const b = sil[i + 1]!;
      if (sy >= a.sy && sy <= b.sy)
        return b.sy === a.sy ? a.sx : a.sx + ((sy - a.sy) / (b.sy - a.sy)) * (b.sx - a.sx);
    }
    return null;
  };
  let bottom = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let samples = 0;
  for (const m of melds) {
    const inner = [...m.corners!].sort((a, b) => Math.abs(a.x) - Math.abs(b.x)).slice(0, 4);
    for (const c of inner) {
      const wx = silX(c.sy);
      if (wx === null) continue;
      samples++;
      const gap = side === 1 ? c.sx - wx : wx - c.sx;
      if (c.y > 0.55) top = Math.min(top, gap);
      else bottom = Math.min(bottom, gap);
    }
  }
  return { melds: melds.length, stacks: wall.length, samples, bottom, top };
}

/**
 * Round-6 landscape items. The far seat's melds stand on the far rail;
 * from the round-3 31° camera their tops (y ≈ 35) sat inside the 46 px
 * chrome row of pills — the 27° preset keeps them ≥ 8 px under it.
 */
test('phone landscape: the far seat’s rail melds stand ≥ 8 px under the chrome row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 915, height: 412 });
  await page.addInitScript(() => {
    const g = globalThis as {
      __MAHJONG_TEST_SEED__?: number;
      __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, object>;
    };
    g.__MAHJONG_TEST_SEED__ = 25;
    g.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
  });
  const errors: string[] = [];
  await startSolo(page, errors);
  await waitForDealSettled(page);
  await botPengsFirstDiscard(page, 2);
  // The far rail: z ≈ −12.25 (`RAIL_MELD_Z`), standing 0.53 up.
  const railMelds = (tiles: TileWithCorners[]) =>
    tiles.filter((t) => t.zone === 'meld' && t.z < -11.5 && t.rect);
  await expect
    .poll(async () => railMelds(await readTableTiles(page)).length, { timeout: 30_000 })
    .toBeGreaterThanOrEqual(3);
  await waitForDealSettled(page);
  const melds = railMelds(await readTableTiles(page));
  const menu = (await page.getByRole('button', { name: 'Open menu' }).boundingBox())!;
  const chromeBottom = menu.y + menu.height;
  expect(chromeBottom).toBeLessThanOrEqual(46);
  for (const m of melds) {
    expect(m.y).toBeGreaterThan(1.1); // on the rail top, not the felt
    expect(m.rect!.top).toBeGreaterThanOrEqual(chromeBottom + 8);
    expect(m.rect!.top).toBeGreaterThanOrEqual(54);
    // … and legible: ≥ 20 px tall, wholly above the far rack's tops.
    expect(m.rect!.height).toBeGreaterThanOrEqual(20);
  }
  // The hand row still meets the footer: bottoms 6–12 px above the 45 px strip.
  const handBottom = await page
    .getByTestId('own-hand-tile')
    .evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().bottom)));
  expect(handBottom).toBeLessThanOrEqual(412 - 45 - 6 + 0.5);
  expect(handBottom).toBeGreaterThan(412 - 45 - 12);
  expect(errors, 'console / page errors').toEqual([]);
});

/**
 * Round-6 landscape item: at 31° the side walls' heel halves hid a flat
 * side meld's inner edge (0.1–0.3 world) and no row step could clear it
 * on the felt. The side walls step in `SIDE_WALL_IN_LOW` on landscape
 * so their silhouettes end ≥ 4 px inside both seats' melds' inner edges.
 */
for (const [seat, seed, side, label] of [
  [1, 9, 1, 'right'],
  [3, 49, -1, 'left'],
] as const) {
  test(`phone landscape: the ${label} seat’s melds clear its wall’s silhouette by ≥ 4 px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 915, height: 412 });
    await page.addInitScript((s) => {
      const g = globalThis as {
        __MAHJONG_TEST_SEED__?: number;
        __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, object>;
      };
      g.__MAHJONG_TEST_SEED__ = s;
      g.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
    }, seed);
    const errors: string[] = [];
    await startSolo(page, errors);
    await waitForDealSettled(page);
    await botPengsFirstDiscard(page, seat);
    await expect
      .poll(async () => sideMeldClearance(await readTableTiles(page), side).melds, {
        timeout: 30_000,
      })
      .toBeGreaterThanOrEqual(3);
    await waitForDealSettled(page);
    const tiles = await readTableTiles(page);
    // The side wall stands inset: level-0 stacks' centres at |x| ≈ 8.2–8.9
    // (9.16–9.52 at WALL_D), the row's rack and melds where they were.
    const stacks = tiles.filter(
      (t) => (t.zone === 'wall' || t.zone === 'deadWall') && t.x * side > 6 && Math.abs(t.z) < 8.1,
    );
    expect(stacks.length).toBeGreaterThan(8);
    for (const w of stacks) expect(Math.abs(w.x)).toBeLessThan(8.95);
    const racks = tiles.filter((t) => t.zone === 'oppHand' && t.x * side > 10);
    for (const r of racks) expect(Math.abs(r.x)).toBeCloseTo(10.55 + 0.65, 1);
    const c = sideMeldClearance(tiles, side);
    expect(c.samples).toBeGreaterThanOrEqual(6);
    expect(c.bottom).toBeGreaterThanOrEqual(4);
    expect(c.top).toBeGreaterThanOrEqual(4);
    // The left seat's melds lie at its far end, behind its rack from the
    // camera: `SIDE_MELD_GAP_BEHIND` (1.8) of felt keeps the rack's end
    // tile's outline off the meld's end face (round-6 critic: "the meld's
    // first tile touches the stack's top face, 0 px felt"); the right
    // seat's melds lie in front of its rack at MELD_GAP.
    const melds = tiles.filter((t) => t.zone === 'meld' && t.x * side > 10.2 && t.corners);
    const rack = racks.filter((t) => t.corners);
    // Along-row (world z) extents from the box corners: a claimed tile lies turned.
    const zs = (t: TileWithCorners) => t.corners!.map((p) => p.z);
    const meldEnd = side === -1 ? Math.max(...melds.flatMap(zs)) : Math.min(...melds.flatMap(zs));
    const rackEnd = side === -1 ? Math.min(...rack.flatMap(zs)) : Math.max(...rack.flatMap(zs));
    expect(Math.abs(rackEnd - meldEnd)).toBeCloseTo(side === -1 ? 1.8 : 0.55, 1);
    if (side === -1) {
      const m = melds.reduce((a, b) => (Math.max(...zs(b)) > Math.max(...zs(a)) ? b : a));
      const r = rack.reduce((a, b) => (Math.min(...zs(b)) < Math.min(...zs(a)) ? b : a));
      // The rack tile's projected outline (convex hull of its eight corners).
      const pts = r
        .corners!.map((p) => ({ x: p.sx, y: p.sy }))
        .sort((a, b) => a.x - b.x || a.y - b.y);
      const cross = (
        o: { x: number; y: number },
        a: { x: number; y: number },
        b: { x: number; y: number },
      ) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
      const half = (src: typeof pts) => {
        const out: typeof pts = [];
        for (const q of src) {
          while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, q) <= 0)
            out.pop();
          out.push(q);
        }
        return out.slice(0, -1);
      };
      const hull = [...half(pts), ...half([...pts].reverse())];
      const inside = (q: { x: number; y: number }) => {
        let sgn = 0;
        for (let i = 0; i < hull.length; i++) {
          const c = cross(hull[i]!, hull[(i + 1) % hull.length]!, q);
          if (c === 0) continue;
          if (sgn === 0) sgn = Math.sign(c);
          else if (Math.sign(c) !== sgn) return false;
        }
        return true;
      };
      const endFace = [...m.corners!].sort((a, b) => b.z - a.z).slice(0, 4);
      expect(endFace.filter((p) => inside({ x: p.sx, y: p.sy })).length).toBe(0);
    }
    expect(errors, 'console / page errors').toEqual([]);
  });
}

/** The dealer chip's pose from the scene (`TableDebugSnapshot.chip`). */
async function readChip(page: Page) {
  return page.evaluate(() => {
    const dbg = (
      globalThis as {
        __MAHJONG_TABLE_3D_DEBUG__?: () => {
          chip: {
            visible: boolean;
            top: number;
            castsShadow: boolean;
            rect: { left: number; top: number; width: number; height: number } | null;
          } | null;
        } | null;
      }
    ).__MAHJONG_TABLE_3D_DEBUG__?.();
    return dbg ? dbg.chip : null;
  });
}

/**
 * Round-6 wall-overhang contacts, as the shell wires `rowTuningFor`
 * (`layout.RowTuning`) into the scene: the right seat's near-end melds
 * start past the near wall tip's *projected* top edge, not 1.0 behind
 * its face (0–2 px of felt on the phone cameras), and on landscape the
 * dealer's 14-tile hand slides off the left wall's tip, whose inner
 * face its raised corner used to overlap.
 */
for (const [w, h, nearEnd] of [
  [412, 700, 7.32],
  [360, 640, 7.09],
] as const) {
  test(`phone ${w}×${h}: the right seat’s melds start past the near wall tip’s projected top edge`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.addInitScript(() => {
      const g = globalThis as {
        __MAHJONG_TEST_SEED__?: number;
        __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, object>;
      };
      // Seed 9: the break is on the near wall (n 9), so its two tip
      // stacks are the live tail — up until the wall runs out — and the
      // user (dealer) holds a face bot 1 holds two of.
      g.__MAHJONG_TEST_SEED__ = 9;
      g.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
    });
    const errors: string[] = [];
    await startSolo(page, errors);
    await waitForDealSettled(page);
    // Bot 1 pengs the user's first discard (the `match-claim-toast` setup).
    await page.evaluate(() => {
      type T = { kind: string; suit?: string; rank?: number; honor?: string };
      const g = globalThis as {
        __MAHJONG_TEST_GET_STATE__?: () => { state: { hands: Record<number, T[]> }; you: number };
        __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, { claims?: { kind: string }[] }>;
      };
      const s = g.__MAHJONG_TEST_GET_STATE__!();
      const key = (t: T) => (t.kind === 'suit' ? `s:${t.suit}:${t.rank}` : `h:${t.honor}`);
      const botCounts = new Map<string, number>();
      for (const t of s.state.hands[1]!) botCounts.set(key(t), (botCounts.get(key(t)) ?? 0) + 1);
      const target = s.state.hands[s.you]!.find((t) => (botCounts.get(key(t)) ?? 0) >= 2)!;
      g.__MAHJONG_TEST_BOT_SCRIPTS__![1] = { claims: [{ kind: 'peng' }] };
      const names: Record<string, string> = {
        E: 'East wind',
        S: 'South wind',
        W: 'West wind',
        N: 'North wind',
        Z: 'Red dragon',
        F: 'Green dragon',
        B: 'White dragon',
      };
      const want = target.kind === 'suit' ? `${target.rank} ${target.suit}` : names[target.honor!]!;
      const btn = Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="own-hand-tile"]'),
      ).find((b) => (b.getAttribute('aria-label') || '').startsWith(want))!;
      btn.click();
    });
    // Right seat (world x ≈ 10.75): its meld lies flat at its near (+z) end.
    const rightMelds = (poses: Awaited<ReturnType<typeof readTablePoses>>) =>
      poses.filter((t) => t.zone === 'meld' && t.x > 10.2 && Math.abs(t.z) < 9);
    await expect
      .poll(async () => rightMelds(await readTablePoses(page)).length, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(3);
    await waitForDealSettled(page);
    const poses = await readTablePoses(page);
    const melds = rightMelds(poses);
    // The near wall's tip (x > 9.6, z 8.4–10) still stands.
    const tip = poses.filter(
      (t) => (t.zone === 'wall' || t.zone === 'deadWall') && t.x > 9.6 && t.z > 8.3 && t.z < 10,
    );
    expect(tip.length).toBeGreaterThanOrEqual(2);
    // The row's near end (the claimed tile, turned, reaches TILE_H / 2 ×
    // 1.15 past its centre) sits at −rowLeftLimit(false, overhangGap):
    // 8.48 − 1.16 = 7.32 at 412×700, 8.48 − 1.39 = 7.09 at 360×640 (the
    // felt sized in px, `rowOverhangFeltFor`) — 0.16 / 0.39 behind the
    // 1.0 floor.
    const nearest = Math.max(...melds.map((t) => t.z));
    const edge = nearest + (1.36 / 2) * 1.15;
    expect(edge).toBeGreaterThan(nearEnd - 0.08);
    expect(edge).toBeLessThan(nearEnd + 0.08);
    // On screen, felt shows between the melds and the tip's top edge.
    const rects = new Map((await readTableTiles(page)).map((t) => [t.id, t.rect]));
    const rectOf = (t: { id: number }) => {
      const r = rects.get(t.id);
      if (!r) throw new Error(`tile ${t.id} is not on screen`);
      return r;
    };
    const tipTop = Math.min(...tip.map((t) => rectOf(t).top));
    const meldBottom = Math.max(...melds.map((t) => rectOf(t).top + rectOf(t).height));
    expect(tipTop - meldBottom).toBeGreaterThanOrEqual(4.5);
    // Round-6: the meld → rack seam is camera-sized (`sideMeldGapFor`) —
    // the meld's top face casts onto the world gap from the pitched
    // camera, so the 0.55 read as 0–3 px of felt. The rack's near end
    // now sits 0.95–1.15 past the meld's edge (its last tile is 0.575 or,
    // turned, 0.78 half-wide): 1.5–1.95 centre to edge, not 1.13–1.33.
    // (Right seat: its +x runs toward world −z, so the rack lies at smaller
    // z than its near-end melds.)
    const rack = poses.filter((t) => t.zone === 'oppHand' && t.x > 10.2 && Math.abs(t.z) < 12);
    expect(rack.length).toBeGreaterThan(5);
    const rackNearEdge = Math.max(...rack.map((t) => t.z)) + 0.5;
    const meldFar = Math.min(...melds.map((t) => t.z));
    expect(meldFar - rackNearEdge).toBeGreaterThan(1.45);
    expect(meldFar - rackNearEdge).toBeLessThan(2.0);
    expect(errors, 'console / page errors').toEqual([]);
  });
}

/**
 * The left seat's melds lie at its *far* end, beyond its rack from the
 * camera: the rack's standing tiles cast onto the felt behind them, so
 * the 0.55 world gap left the meld's near end under the rack's silhouette
 * (round-6 critic: "0–0.8 px of felt at the seam", read as a wall stack
 * wedged against the meld). The seam opens to the camera-sized gap
 * (`sideMeldGapFor`: ≈ 1.15–1.4 on the phones in a browser).
 */
for (const [w, h] of [
  [412, 700],
  [360, 640],
] as const) {
  test(`phone ${w}×${h}: the left seat’s melds sit a camera-sized seam beyond its rack`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.addInitScript(() => {
      const g = globalThis as {
        __MAHJONG_TEST_SEED__?: number;
        __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, object>;
      };
      // Seed 33: the user deals (dealer 0) and holds a 4-man that seat 3 holds two of.
      g.__MAHJONG_TEST_SEED__ = 33;
      g.__MAHJONG_TEST_BOT_SCRIPTS__ = { 1: {}, 2: {}, 3: {} };
    });
    const errors: string[] = [];
    await startSolo(page, errors);
    await waitForDealSettled(page);
    // Bot 3 pengs the user's first discard.
    await page.evaluate(() => {
      type T = { kind: string; suit?: string; rank?: number; honor?: string };
      const g = globalThis as {
        __MAHJONG_TEST_GET_STATE__?: () => { state: { hands: Record<number, T[]> }; you: number };
        __MAHJONG_TEST_BOT_SCRIPTS__?: Record<number, { claims?: { kind: string }[] }>;
      };
      const s = g.__MAHJONG_TEST_GET_STATE__!();
      const key = (t: T) => (t.kind === 'suit' ? `s:${t.suit}:${t.rank}` : `h:${t.honor}`);
      const botCounts = new Map<string, number>();
      for (const t of s.state.hands[3]!) botCounts.set(key(t), (botCounts.get(key(t)) ?? 0) + 1);
      const target = s.state.hands[s.you]!.find((t) => (botCounts.get(key(t)) ?? 0) >= 2)!;
      g.__MAHJONG_TEST_BOT_SCRIPTS__![3] = { claims: [{ kind: 'peng' }] };
      const names: Record<string, string> = {
        E: 'East wind',
        S: 'South wind',
        W: 'West wind',
        N: 'North wind',
        Z: 'Red dragon',
        F: 'Green dragon',
        B: 'White dragon',
      };
      const want = target.kind === 'suit' ? `${target.rank} ${target.suit}` : names[target.honor!]!;
      const btn = Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="own-hand-tile"]'),
      ).find((b) => (b.getAttribute('aria-label') || '').startsWith(want))!;
      btn.click();
    });
    // Left seat (world x ≈ −10.75): its meld lies flat at its far (−z) end.
    const leftMelds = (poses: Awaited<ReturnType<typeof readTablePoses>>) =>
      poses.filter((t) => t.zone === 'meld' && t.x < -10.2 && Math.abs(t.z) < 12);
    await expect
      .poll(async () => leftMelds(await readTablePoses(page)).length, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(3);
    await waitForDealSettled(page);
    const poses = await readTablePoses(page);
    const melds = leftMelds(poses);
    const rack = poses.filter((t) => t.zone === 'oppHand' && t.x < -10.2 && Math.abs(t.z) < 12);
    expect(rack.length).toBeGreaterThan(5);
    const meldNear = Math.max(...melds.map((t) => t.z));
    const rackFarEdge = Math.min(...rack.map((t) => t.z)) - 0.5;
    // Melds beyond the rack (toward −z), one row (same x line).
    expect(meldNear).toBeLessThan(rackFarEdge);
    for (const m of melds) expect(Math.abs(m.x - rack[0]!.x)).toBeLessThan(0.6);
    // Seam: 1.7–2.1 of row (the rack's far top corner casts ~1.4–1.7
    // units up the row from these cameras, plus 4 px of felt) plus the
    // meld's last half-tile (0.575 / 0.78) — 1.13–1.33 with the world gap.
    expect(rackFarEdge - meldNear).toBeGreaterThan(2.2);
    expect(rackFarEdge - meldNear).toBeLessThan(2.95);
    // On screen the rack's silhouette ends ≥ 3 px below the meld's box.
    const rects = await page.evaluate(() => {
      const dbg = (
        globalThis as {
          __MAHJONG_TABLE_3D_DEBUG__?: () => {
            tiles: {
              zone: string | null;
              x: number;
              rect: { left: number; top: number; width: number; height: number } | null;
            }[];
          } | null;
        }
      ).__MAHJONG_TABLE_3D_DEBUG__?.();
      return dbg ? dbg.tiles.filter((t) => t.x < -10.2 && t.rect) : [];
    });
    const meldBottom = Math.max(
      ...rects.filter((t) => t.zone === 'meld').map((t) => t.rect!.top + t.rect!.height),
    );
    const rackTop = Math.min(...rects.filter((t) => t.zone === 'oppHand').map((t) => t.rect!.top));
    expect(rackTop - meldBottom).toBeGreaterThanOrEqual(3);
    expect(errors, 'console / page errors').toEqual([]);
  });
}

test('phone landscape: the dealer’s 14-tile hand slides off the left wall’s tip', async ({
  page,
}) => {
  await page.setViewportSize({ width: 915, height: 412 });
  // Seed 33: dealer 0, break 8 on the left wall, whose tip stack (right
  // of the dead wall) is live tail and stands through the deal.
  await page.addInitScript(() => {
    (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 33;
  });
  const errors: string[] = [];
  await startSolo(page, errors);
  await waitForDealSettled(page);
  const poses = await readTablePoses(page);
  const hand = poses.filter((t) => t.zone === 'hand');
  expect(hand).toHaveLength(14);
  const tip = poses.filter(
    (t) => (t.zone === 'wall' || t.zone === 'deadWall') && t.x < -8.3 && t.z > 9.5,
  );
  expect(tip.length).toBeGreaterThanOrEqual(2);
  // Centred, 14 tiles reach x −7.39; the landscape own gap (≈ 1.47 from
  // the tip's inner face, itself inset to −7.88 by `SIDE_WALL_IN_LOW`)
  // starts the row at ≈ −6.41 instead (−6.98 before the round-6 inset).
  const left = Math.min(...hand.map((t) => t.x)) - 0.5;
  expect(left).toBeGreaterThan(-6.55);
  expect(left).toBeLessThan(-6.3);
  // The tip stands inset: its stacks' centres at x ≈ −8.56 (−9.16 at WALL_D).
  for (const t of tip) expect(t.x).toBeGreaterThan(-8.8);
  // On screen the leftmost tile's hit-target starts right of the tip
  // stack's inner face (base corner at x ≈ 140): the row used to meet it.
  const tiles = await page
    .getByTestId('own-hand-tile')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left));
  expect(Math.min(...tiles)).toBeGreaterThanOrEqual(155);
  expect(errors, 'console / page errors').toEqual([]);
});

test('phone in a browser: a strip toast shrinks the seat badges to wind discs instead of hiding them', async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 700 });
  const errors: string[] = [];
  await startSolo(page, errors);
  await waitForDealSettled(page);
  const strip = page.getByTestId('seat-strip');
  const badges = strip.locator('[aria-label*=" seat, "]');
  await expect(badges).toHaveCount(3);
  const fullWidths = await badges.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().width),
  );
  await page.evaluate(() => {
    (
      globalThis as {
        __MAHJONG_TEST_GET_STATE__?: () => {
          flashClaimAnnouncement: (a: { seat: number; kind: string }) => void;
        };
      }
    ).__MAHJONG_TEST_GET_STATE__!().flashClaimAnnouncement({ seat: 1, kind: 'chi' });
  });
  const glyph = page.getByTestId('claim-toast-glyph');
  await expect(glyph).toBeVisible();
  await expect(page.getByTestId('table-3d')).toHaveAttribute('data-toast-slot', 'strip');
  await expect(strip).toHaveAttribute('data-cleared', 'true');
  // All three badges stay visible as ≤ 40 px discs, none under the toast.
  await expect(badges).toHaveCount(3);
  // The glyph's parent is the toast card.
  const toast = await glyph.evaluate((el) => {
    const r = el.parentElement!.getBoundingClientRect();
    return { x: r.left, right: r.right, top: r.top, bottom: r.bottom };
  });
  // It keeps to the strip: at most the lower edge of the 44 px buttons above
  // (their marks end at y = 36) and nothing of the table below.
  expect(toast.top).toBeGreaterThanOrEqual(40);
  expect(toast.bottom).toBeLessThanOrEqual(88);
  const boxes = await badges.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left, right: r.right, width: r.width, opacity: getComputedStyle(el).opacity };
    }),
  );
  for (const [i, b] of boxes.entries()) {
    expect(b.opacity).toBe('1');
    expect(b.width).toBeLessThanOrEqual(40);
    expect(b.width).toBeLessThan(fullWidths[i]!);
    expect(b.right <= toast.x - 2 || b.x >= toast.right + 2, `badge ${i} clear of the toast`).toBe(
      true,
    );
  }
  expect(errors, 'console / page errors').toEqual([]);
});

test('desktop: the user’s badge hangs below the hand line, clear of the left wall’s tip', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    (globalThis as { __MAHJONG_TEST_SEED__?: number }).__MAHJONG_TEST_SEED__ = 33;
  });
  const errors: string[] = [];
  await startSolo(page, errors);
  await waitForDealSettled(page);
  // Seed 33 makes the user the dealer: theirs is the badge marked dealer.
  const badge = page.locator('[aria-label*=", dealer"]');
  await expect(badge).toHaveCount(1);
  const b = (await badge.boundingBox())!;
  const handBoxes = await page
    .getByTestId('own-hand-tile')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
  const handTop = Math.min(...handBoxes.map((r) => r.top));
  const handBottom = Math.max(...handBoxes.map((r) => r.bottom));
  const handLeft = Math.min(...handBoxes.map((r) => r.left));
  // Beside the hand's left end, on the near rail (`BOTTOM_BADGE_Z`): its
  // top starts below the hand row's centre line — where the tip stack's
  // base corner projects on this camera — and it stays above the footer.
  // Anchored on the hand line it spanned the stack's band (top ≈ 728,
  // the stack 686–758).
  expect(b.x + b.width).toBeLessThan(handLeft);
  expect(b.y).toBeGreaterThanOrEqual((handTop + handBottom) / 2);
  expect(b.y + b.height).toBeLessThanOrEqual(900 - 12 - 40);
  expect(errors, 'console / page errors').toEqual([]);
});
