import type { Page } from '@playwright/test';
import { buildReplayFixture } from '../src/replay/fixture';
import { expect, hermeticTest as test } from './_helpers';

/**
 * Three.js replay player (`src/three/replay/` + `src/ui/replay/Glass*`).
 * Pins the 3D renderer, seeds the library with the deterministic fixture
 * (`__MAHJONG_TEST_REPLAY_FIXTURE__`, `src/replay/fixture.ts`) and asserts
 * ARCHITECTURE.md §8's invariants on the player: a WebGL table inside the
 * in-game budget (§4), zero console / page errors, glass chrome with no
 * paper surface, and the scrubber / point-of-view controls driving the
 * frame. The filled library, its glass delete confirmation and saving a
 * shared replay are covered too. Runs on SwiftShader in CI, so it gates on
 * draw calls / triangles / programs, never on fps.
 */
const BUDGET = { drawCalls: 40, triangles: 150_000, programs: 12 };
const FIXTURE = 'replay-fixture-5';
/** Visible frames in the seed-5 two-hand fixture (`fixture.test.ts` pins the record). */
const TOTAL_FRAMES = 173;
/** 1-based mid-hand frame query (`FIXTURE_MID_FRAME + 1`). */
const MID_FRAME = 83;
const MID_CURSOR = MID_FRAME - 1;

interface PerfSnapshot {
  drawCalls: number;
  triangles: number;
  programs: number;
  sample: number;
}

interface DebugSnapshot {
  flights: number;
  tiles: { id: number; zone: string | null; back: boolean }[];
  /** What the latest `sync` did (see `ReplayTable3D`). */
  lastSync: { snapped: boolean; flights: number } | null;
}

/** Paper / classic surface colours that must not appear under the 3D flow. */
const PAPER_BACKGROUNDS = [
  'rgb(241, 234, 220)',
  'rgb(255, 255, 255)',
  'rgb(251, 248, 240)',
  'rgba(255, 255, 255, 0.94)',
  'rgba(255, 255, 255, 0.92)',
  'rgba(251, 248, 240, 0.94)',
];

test.setTimeout(90_000);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (globalThis as { __MAHJONG_TEST_RENDERER__?: '3d' | 'classic' }).__MAHJONG_TEST_RENDERER__ =
      '3d';
    // Wipe leftover replays once per context — init scripts re-run on
    // every navigation, and the seeded fixture must survive the `goto`
    // that follows it.
    try {
      if (!sessionStorage.getItem('mj.e2e.replays-cleared')) {
        const keys: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k?.startsWith('mj.replay.v1.')) keys.push(k);
        }
        for (const k of keys) localStorage.removeItem(k);
        sessionStorage.setItem('mj.e2e.replays-cleared', '1');
      }
    } catch {
      /* private mode */
    }
  });
});

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

/** Save the two fixture matches from the library page (where the hatch lives). */
async function seedLibrary(page: Page, options: { online?: boolean } = {}) {
  await page.goto('/replays');
  await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible({ timeout: 20_000 });
  await page.evaluate((opts) => {
    const build = (
      globalThis as {
        __MAHJONG_TEST_REPLAY_FIXTURE__?: (o: Record<string, unknown>) => string;
      }
    ).__MAHJONG_TEST_REPLAY_FIXTURE__;
    if (!build) throw new Error('replay fixture hatch missing');
    build({ seed: 5, hands: 2, ...opts });
    build({ seed: 11, hands: 1, startedAt: Date.now() - 3 * 86_400_000 });
  }, options);
}

async function debug(page: Page): Promise<DebugSnapshot | null> {
  return page.evaluate(
    () =>
      (
        globalThis as { __MAHJONG_REPLAY_3D_DEBUG__?: () => DebugSnapshot | null }
      ).__MAHJONG_REPLAY_3D_DEBUG__?.() ?? null,
  );
}

/** Every tile of the frame has landed. */
async function waitSettled(page: Page) {
  await expect.poll(async () => (await debug(page))?.flights ?? -1, { timeout: 30_000 }).toBe(0);
}

async function openPlayer(page: Page, query = '') {
  await page.goto(`/replays/${FIXTURE}${query}`);
  const player = page.getByTestId('replay-player');
  await expect(player).toBeVisible({ timeout: 20_000 });
  await expect(player).toHaveAttribute('data-theme', 'glass');
  // Generous: the scene builds the face atlas on the CPU and a loaded CI
  // shard renders it at a frame or two per second.
  await expect(page.locator('[data-testid="replay-table-3d"] canvas')).toBeAttached({
    timeout: 30_000,
  });
  await expect(page.getByTestId('scene-veil')).toHaveCount(0, { timeout: 30_000 });
  await waitSettled(page);
}

async function readPerf(page: Page): Promise<PerfSnapshot> {
  await page.waitForFunction(
    () =>
      ((globalThis as { __MAHJONG_PERF__?: { sample: number } }).__MAHJONG_PERF__?.sample ?? 0) >=
      2,
    null,
    { timeout: 20_000 },
  );
  return page.evaluate(
    () => (globalThis as { __MAHJONG_PERF__?: PerfSnapshot }).__MAHJONG_PERF__ as PerfSnapshot,
  );
}

function expectBudget(perf: PerfSnapshot) {
  expect(perf.drawCalls, 'draw calls').toBeLessThanOrEqual(BUDGET.drawCalls);
  expect(perf.triangles, 'triangles').toBeLessThanOrEqual(BUDGET.triangles);
  expect(perf.programs, 'programs').toBeLessThanOrEqual(BUDGET.programs);
}

/** Elements under `rootTestId` painted in a paper / classic background. */
async function paperSurfaces(page: Page, rootTestId: string): Promise<string[]> {
  return page.evaluate(
    ([id, paper]) => {
      const root = document.querySelector(`[data-testid="${id}"]`);
      if (!root) return ['<no root>'];
      const bad: string[] = [];
      const set = new Set(paper);
      for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
        const bg = getComputedStyle(el).backgroundColor;
        if (set.has(bg))
          bad.push(`${el.tagName} ${(el as HTMLElement).dataset.testid ?? ''} ${bg}`);
      }
      return bad;
    },
    [rootTestId, PAPER_BACKGROUNDS] as const,
  );
}

test('phone: the 3D table mounts within budget under glass chrome', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 700 });
  const errors = collectErrors(page);
  await seedLibrary(page);
  await openPlayer(page, `?frame=${MID_FRAME}`);

  await expect(page.getByTestId('replay-player')).toHaveAttribute(
    'data-viewport',
    'phone-portrait',
  );
  await expect(page.getByTestId('replay-status-pill')).toBeVisible();
  await expect(page.locator('[data-testid^="replay-seat-badge-"]')).toHaveCount(3);
  await expect(page.getByTestId('replay-dock')).toBeVisible();
  await expect(page.getByLabel('Replay timeline')).toBeVisible();
  await expect(page.getByTestId('replay-frame-counter')).toHaveText(`${MID_FRAME}/${TOTAL_FRAMES}`);
  // The frame's tiles are on the table: a full river late in hand 1.
  const snap = (await debug(page))!;
  expect(snap.tiles.filter((t) => t.zone === 'discard').length).toBeGreaterThanOrEqual(30);
  expect(snap.tiles.filter((t) => t.zone === 'meld').length).toBeGreaterThan(0);

  // The dock sits under the held hand with air between them: the hand's
  // baseline is `heldBottom` (152 px at these heights) above the bottom,
  // and no dock text may come within 8 px of it.
  const dock = (await page.getByTestId('replay-dock').boundingBox())!;
  const ticker = (await page.getByTestId('replay-ticker').boundingBox())!;
  const handBaseline = 700 - 152;
  expect(dock.y).toBeGreaterThanOrEqual(handBaseline + 8);
  expect(ticker.y).toBeGreaterThanOrEqual(dock.y);
  expect(ticker.y + ticker.height).toBeLessThanOrEqual(dock.y + dock.height);

  expect(await paperSurfaces(page, 'replay-route-glass')).toEqual([]);
  expectBudget(await readPerf(page));
  expect(errors, 'console / page errors').toEqual([]);
});

test('small phone: the dock clears the held hand and names survive the strip', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const errors = collectErrors(page);
  await seedLibrary(page);
  await openPlayer(page, '?frame=end');
  const dock = (await page.getByTestId('replay-dock').boundingBox())!;
  const ticker = (await page.getByTestId('replay-ticker').boundingBox())!;
  expect(dock.y).toBeGreaterThanOrEqual(640 - 152 + 8);
  expect(ticker.y).toBeGreaterThanOrEqual(dock.y);
  expect(ticker.y + ticker.height).toBeLessThanOrEqual(dock.y + dock.height);
  // Every strip badge shows its full name (the result frame adds 莊 + a
  // score delta, which used to squeeze the names to "Siu…").
  const names = await page.locator('[data-testid^="replay-seat-badge-"]').evaluateAll((els) =>
    els.map((el) => ({
      label: el.getAttribute('aria-label') ?? '',
      text: el.textContent ?? '',
    })),
  );
  expect(names).toHaveLength(3);
  for (const n of names) {
    const full = n.label.split(',')[0]!.replace(' (you)', '');
    expect(n.text).toContain(full);
  }
  // The current chapter card keeps its faan on the 360 px strip: the
  // name is the run that ellipsises ("Mei Ling wi… 0 faan"), never the
  // faan (round-5 replay critic: "Mei Ling wins · 0 …").
  const card = page.getByLabel(/^Chapter HAND 2/);
  const faan = card.getByText(/^\s*\d+ faan/);
  await expect(faan).toBeVisible();
  const cardBox = (await card.boundingBox())!;
  const faanBox = (await faan.boundingBox())!;
  expect(faanBox.x + faanBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
  expect(await faan.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  // Micro type on the chrome meets the 11 px floor: speed / POV-All
  // segments and the dealer 莊 chip (10 / 10 / 9 px before).
  const px = (loc: import('@playwright/test').Locator) =>
    loc.evaluate((el) => {
      const text = el.querySelector('div,span') ?? el;
      return Number.parseFloat(getComputedStyle(text).fontSize);
    });
  expect(await px(page.getByRole('radio', { name: 'Speed 1x' }))).toBeGreaterThanOrEqual(11);
  expect(await px(page.getByRole('radio', { name: 'POV All' }))).toBeGreaterThanOrEqual(11);
  expect(await px(page.getByLabel('Dealer').first())).toBeGreaterThanOrEqual(11);
  const speeds = page.getByRole('radiogroup', { name: 'Playback speed' });
  await speeds.getByRole('radio', { name: 'Speed 2x' }).focus();
  await page.keyboard.press('Space');
  await expect(speeds.getByRole('radio', { checked: true })).toHaveAccessibleName('Speed 2x');
  const slider = page.getByRole('slider', { name: 'Replay timeline' });
  await slider.focus();
  await page.keyboard.press('End');
  await expect(slider).toHaveAttribute('aria-valuenow', String(TOTAL_FRAMES));
  await page.keyboard.press('Home');
  await expect(slider).toHaveAttribute('aria-valuenow', '1');
  expect(errors, 'console / page errors').toEqual([]);
});

test('desktop: scrubbing springs the tiles and the point of view re-seats the camera', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = collectErrors(page);
  await seedLibrary(page);
  await openPlayer(page, `?frame=${MID_FRAME}`);

  const player = page.getByTestId('replay-player');
  await expect(player).toHaveAttribute('data-viewport', 'desktop');
  await expect(page.getByTestId('replay-events')).toBeVisible();
  await expect(page.getByTestId('replay-footer')).toBeVisible();
  await expect(page.getByTestId('replay-back')).toContainText('Library');
  // Wide layouts show the frame counter once, in the status pill.
  await expect(page.getByTestId('replay-frame-counter')).toHaveCount(0);
  await expect(page.getByTestId('replay-status-pill')).toContainText(
    `${MID_FRAME} / ${TOTAL_FRAMES}`,
  );
  await expect(player).toHaveAttribute('data-cursor', String(MID_CURSOR));

  // Step forward: the cursor advances and the sync put the moved tile in
  // flight (a spring, never a snap) — read from the sync record, not
  // the live poses, so a slow shard can't outrun the tween.
  await page.getByLabel('Step forward').click();
  await expect(player).toHaveAttribute('data-cursor', String(MID_CURSOR + 1));
  await expect(page.getByTestId('replay-status-pill')).toContainText(
    `${MID_FRAME + 1} / ${TOTAL_FRAMES}`,
  );
  const stepped = (await debug(page))!.lastSync!;
  expect(stepped.snapped).toBe(false);
  expect(stepped.flights).toBeGreaterThan(0);
  await waitSettled(page);

  // Tap-to-seek on the chapter timeline: a quarter and three quarters
  // along land on finite cursors in the right order and the table keeps
  // its tiles (RN-web's pointer event has no `locationX` — a NaN cursor
  // once blanked the felt).
  const track = (await page.getByLabel('Replay timeline').boundingBox())!;
  const seek = async (frac: number) => {
    await page.mouse.click(track.x + track.width * frac, track.y + track.height / 2);
    const cursor = await player.getAttribute('data-cursor');
    expect(cursor).toMatch(/^\d+$/);
    await waitSettled(page);
    const snap = (await debug(page))!;
    expect(snap.tiles.filter((t) => t.zone !== null).length).toBeGreaterThan(50);
    return Number(cursor);
  };
  const quarter = await seek(0.25);
  const threeQuarters = await seek(0.75);
  expect(quarter).toBeGreaterThan(0);
  expect(threeQuarters).toBeGreaterThan(quarter);
  expect(threeQuarters).toBeLessThan(TOTAL_FRAMES - 1);
  await page.getByLabel('Step forward').click();
  await expect(player).toHaveAttribute('data-cursor', String(threeQuarters + 1));
  await page.goto(`/replays/${FIXTURE}?frame=${MID_FRAME}`);
  await expect(page.getByTestId('replay-player')).toHaveAttribute(
    'data-cursor',
    String(MID_CURSOR),
    {
      timeout: 20_000,
    },
  );
  await waitSettled(page);

  // Point of view: the camera sits behind seat 2 (西) and the far seat's
  // badge is now the local player's.
  await page.getByLabel('POV W').click();
  await expect(player).toHaveAttribute('data-pov', '2');
  await waitSettled(page);
  await expect(page.getByTestId('replay-you-badge')).toContainText('Kwok Fai');
  const hand = (await debug(page))!.tiles.filter((t) => t.zone === 'hand').length;
  expect(hand).toBeGreaterThanOrEqual(1);
  expect(hand).toBeLessThanOrEqual(14);

  // Chapter tap seeks; the end frame reveals every hand.
  await page.goto(`/replays/${FIXTURE}?frame=end`);
  await expect(page.getByTestId('replay-player')).toHaveAttribute(
    'data-cursor',
    String(TOTAL_FRAMES - 1),
    { timeout: 20_000 },
  );
  await waitSettled(page);
  await expect(page.getByLabel('Step forward')).toBeDisabled();

  expect(await paperSurfaces(page, 'replay-route-glass')).toEqual([]);
  expectBudget(await readPerf(page));
  expect(errors, 'console / page errors').toEqual([]);
});

test('online recording: hands it never saw show their backs until the hand is over', async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 700 });
  await seedLibrary(page, { online: true });
  /** Tiles of a zone with their face up, and in all. */
  const faceUp = async (zone: string) => {
    const tiles = (await debug(page))!.tiles.filter((t) => t.zone === zone);
    return [tiles.filter((t) => !t.back).length, tiles.length];
  };
  await openPlayer(page, `?frame=${MID_FRAME}`);
  const [ownFaces, ownTiles] = await faceUp('hand');
  expect(ownFaces).toBe(ownTiles);
  expect((await faceUp('oppHand'))[0]).toBe(0);

  await page.getByLabel('POV W').click();
  await expect(page.getByTestId('replay-player')).toHaveAttribute('data-pov', '2');
  await waitSettled(page);
  expect((await faceUp('hand'))[0]).toBe(0);

  await openPlayer(page, '?frame=end');
  const [shownFaces, shownTiles] = await faceUp('oppHand');
  expect(shownTiles).toBeGreaterThan(0);
  expect(shownFaces).toBe(shownTiles);
});

test('portrait: a narrow phone has room for every control, and the file actions share one', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await seedLibrary(page);
  await openPlayer(page, `?frame=${MID_FRAME}`);
  let right = 0;
  for (const id of [
    'replay-back',
    'replay-status-pill',
    'toggle-replay-danger',
    'replay-review',
    'replay-more',
  ]) {
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.x, id).toBeGreaterThan(right);
    expect(box.width, id).toBeGreaterThanOrEqual(44);
    right = box.x + box.width;
  }
  expect(right).toBeLessThanOrEqual(360);

  await page.getByTestId('replay-more').click();
  await expect(page.getByTestId('replay-share')).toBeVisible();
  await page.getByTestId('replay-delete').click();
  await expect(page.getByText('Delete replay?')).toBeVisible();
});

test('landscape: the chrome cluster keeps clear of the fullscreen prompt', async ({ page }) => {
  await page.setViewportSize({ width: 915, height: 412 });
  const errors = collectErrors(page);
  await seedLibrary(page);
  await openPlayer(page, `?frame=${MID_FRAME}`);
  await expect(page.getByTestId('replay-player')).toHaveAttribute(
    'data-viewport',
    'phone-landscape',
  );
  await expect(page.getByTestId('replay-footer')).toBeVisible();
  const more = (await page.getByTestId('replay-more').boundingBox())!;
  // The root FullscreenPrompt owns the top-right 124 px pill + margins.
  expect(more.x + more.width).toBeLessThanOrEqual(915 - 124 - 8);
  const danger = (await page.getByTestId('toggle-replay-danger').boundingBox())!;
  const farSeat = (await page.getByLabel(/^Kwok Fai/).boundingBox())!;
  expect(danger.x).toBeGreaterThan(farSeat.x + farSeat.width);
  expectBudget(await readPerf(page));

  // Narrower phones have no room for the far seat at the centre.
  for (const [width, height] of [
    [740, 360],
    [667, 375],
    [568, 320],
  ] as const) {
    await page.setViewportSize({ width, height });
    // Read a single painted layout. Three locator round trips can span
    // different sizes while WebGL is resizing on a slower device.
    await expect
      .poll(
        () =>
          page.evaluate((w) => {
            const box = (selector: string) =>
              document.querySelector(selector)?.getBoundingClientRect();
            const status = box('[data-testid="replay-status-pill"]');
            const far = box('[aria-label^="Kwok Fai,"]');
            const danger = box('[data-testid="toggle-replay-danger"]');
            const more = box('[data-testid="replay-more"]');
            if (!status?.width || !far?.width || !danger?.width || !more?.width) return -1;
            // Keep the full 124px fullscreen offer and its 8px margin clear.
            if (more.right > w - 124 - 8) return -1;
            return Math.min(far.left - status.right, danger.left - far.right);
          }, width),
        { timeout: 15_000, message: `the far seat and fullscreen offer fit at ${width}` },
      )
      .toBeGreaterThanOrEqual(4);
  }
  expect(errors, 'console / page errors').toEqual([]);
});

test('reduced motion: a step snaps the frame instead of tweening', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 700 });
  const errors = collectErrors(page);
  await seedLibrary(page);
  await page.evaluate(() => {
    (
      globalThis as {
        __MAHJONG_TEST_GET_STATE__?: () => {
          setSettings: (p: Record<string, unknown>) => void;
        };
      }
    )
      .__MAHJONG_TEST_GET_STATE__?.()
      .setSettings({ animations: false });
  });
  await openPlayer(page, `?frame=${MID_FRAME}`);
  await page.getByLabel('Step forward').click();
  await expect(page.getByTestId('replay-frame-counter')).toHaveText(
    `${MID_FRAME + 1}/${TOTAL_FRAMES}`,
  );
  const stepped = (await debug(page))!.lastSync!;
  expect(stepped.snapped).toBe(true);
  expect(stepped.flights).toBe(0);
  expect(errors, 'console / page errors').toEqual([]);
});

test('library: filled rows are glass and delete confirms in a glass sheet', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 700 });
  const errors = collectErrors(page);
  await seedLibrary(page);
  await page.goto('/replays');
  const rows = page.getByRole('button', { name: /^Open replay from / });
  await expect(rows).toHaveCount(2, { timeout: 20_000 });
  const bg = await rows.first().evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bg).toBe('rgba(12, 25, 21, 0.88)');
  await expect(page.getByText('SOLO', { exact: true }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Delete replay' }).first().click();
  await expect(page.getByText('Delete replay?')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Delete replay?')).toHaveCount(0);
  await expect(rows).toHaveCount(2);
  await page.getByRole('button', { name: 'Delete replay' }).first().click();
  await page.getByRole('button', { name: /^Delete$/ }).click();
  await expect(rows).toHaveCount(1);

  // Not-found fallback: glass card on the void, never cream.
  await page.goto('/replays/does-not-exist');
  await expect(page.getByRole('heading', { name: 'Replay not found' })).toBeVisible({
    timeout: 20_000,
  });
  expect(await paperSurfaces(page, 'replay-not-found')).toEqual([]);
  await page.getByRole('button', { name: 'Back to library' }).click();
  await expect(page.getByRole('heading', { name: 'Replays' })).toBeVisible();
  expect(errors, 'console / page errors').toEqual([]);
});

test('a shared replay offers to save a copy, and puts it in the library', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { header, ...rest } = buildReplayFixture({ seed: 5, hands: 1 });
  // The header is whatever the uploader sent: here with the name of the library's own list
  // for an id, and without the scores that the home screen adds up.
  const record = { ...rest, header: { ...header, id: 'index', finalScoreboard: undefined } };
  await page.route(/\/replays\/shared-5$/, (route) =>
    route.fulfill({ json: { id: 'shared-5', payload: { version: 1, record } } }),
  );
  await page.goto('/replays?share=shared-5');
  await expect(page.getByTestId('replay-player')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Save copy' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Share link' })).toHaveCount(0);

  await page.setViewportSize({ width: 412, height: 915 });
  await page.getByRole('button', { name: 'Replay options' }).click();
  await expect(page.getByRole('button', { name: 'Share link' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Save copy' }).click();
  await expect(page.getByText('Saved to your replay library')).toBeVisible();

  await page.getByRole('button', { name: '← Library' }).click();
  await expect(page.getByRole('button', { name: /^Open replay from / })).toHaveCount(1);

  await page.goto('/');
  await expect(page.getByText(/^1 saved/)).toBeVisible();
});

test('repeated WebGL context loss falls back to the full 2D replay board without losing playback or settings', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = collectErrors(page);
  await seedLibrary(page, { online: true });
  await openPlayer(page, `?frame=${MID_FRAME}`);

  const rendererSetting = () =>
    page.evaluate(
      () =>
        (
          globalThis as {
            __MAHJONG_TEST_GET_STATE__?: () => { settings: { renderer: string } };
          }
        ).__MAHJONG_TEST_GET_STATE__?.().settings.renderer ?? null,
    );
  const savedBefore = await rendererSetting();

  const player = page.getByTestId('replay-player');
  await page.getByLabel('Step forward').click();
  await expect(player).toHaveAttribute('data-cursor', String(MID_CURSOR + 1));
  await page.getByLabel('POV W').click();
  await expect(player).toHaveAttribute('data-pov', '2');
  await waitSettled(page);

  await page.locator('[data-testid="replay-table-3d"] canvas').evaluate((canvas) => {
    for (let i = 0; i < 3; i++) {
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    }
  });

  await expect(page.getByTestId('replay-table-3d')).toHaveCount(0);
  await expect(page.getByTestId('replay-route-glass')).toHaveCount(0);
  await expect(page.getByTestId('replay-discard-well')).toBeVisible();
  await expect(player).toHaveAttribute('data-theme', 'glass');
  await expect(player).toHaveAttribute('data-cursor', String(MID_CURSOR + 1));
  await expect(player).toHaveAttribute('data-pov', '2');
  // Hidden online hand stays concealed after switching to the 2D board.
  await expect(page.getByTestId('replay-bottom-hand')).toHaveCount(0);

  await page.getByLabel('POV E').click();
  await expect(player).toHaveAttribute('data-pov', '0');
  await expect(page.getByTestId('replay-bottom-hand')).toBeVisible();

  await page.getByLabel('Step forward').click();
  await expect(player).toHaveAttribute('data-cursor', String(MID_CURSOR + 2));
  expect(await rendererSetting()).toBe(savedBefore);

  // Fresh open still tries 3D because fallback stayed local to the failed mount.
  await openPlayer(page, `?frame=${MID_FRAME}`);
  expect(errors, 'console / page errors').toEqual([]);
});
