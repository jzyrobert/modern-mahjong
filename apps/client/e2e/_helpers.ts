import type { ListLobbiesResponse, LobbyAggregateSummary } from '@mahjong/protocol';
import { type BrowserContext, test as base, expect, type Page } from '@playwright/test';

/**
 * Schema-valid empty `/lobbies/summary` payload returned by the default E2E
 * stub so offline browser tests never contact the live production Worker.
 */
export const EMPTY_LOBBY_SUMMARY: LobbyAggregateSummary = {
  openLobbies: 0,
  activeMatches: 0,
  totalPlayers: 0,
  totalViewers: 0,
};

/** `/lobbies` payload of the default stub: a server where nobody has opened a room. */
export const EMPTY_LOBBY_LIST: ListLobbiesResponse = { lobbies: [] };

function isLocalHostname(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname.endsWith('.localhost')
  );
}

/** `GET /lobbies/:code`. The aggregate `/lobbies/summary` has the same shape, so test it first. */
const ROOM_PREVIEW_PATH = /^\/lobbies\/[^/]+$/;

/**
 * Matches non-localhost `/lobbies`, `/lobbies/*` and `/stats/event` requests so local
 * `?serverUrl=` test servers (`127.0.0.1` / `localhost` / `*.localhost`) are
 * never intercepted.
 */
export function isStubbedExternalWorkerUrl(url: URL): boolean {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (isLocalHostname(url.hostname)) return false;
  return (
    url.pathname === '/lobbies' ||
    ROOM_PREVIEW_PATH.test(url.pathname) ||
    url.pathname === '/stats/event'
  );
}

const stubbedTargets = new WeakSet<Page | BrowserContext>();

/**
 * Register default Playwright route stubs for external non-localhost worker
 * endpoints (`/lobbies/summary` → 200 empty summary JSON, `/lobbies` → 200 with no
 * rooms, `/lobbies/:code` → 404 like any unknown room, `/stats/event` → 204)
 * with permissive CORS headers. Registered on the context fixture before test
 * code runs so per-spec `page.route` and `context.route` handlers for
 * these paths win via LIFO.
 */
export async function installExternalWorkerStubs(target: Page | BrowserContext): Promise<void> {
  if (stubbedTargets.has(target)) return;
  stubbedTargets.add(target);
  await target.route(isStubbedExternalWorkerUrl, async (route) => {
    const req = route.request();
    if (req.resourceType() === 'document') {
      await route.fallback();
      return;
    }
    if (req.method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        },
      });
      return;
    }
    const url = new URL(req.url());
    if (url.pathname === '/lobbies/summary') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify(EMPTY_LOBBY_SUMMARY),
      });
      return;
    }
    if (url.pathname === '/lobbies' || ROOM_PREVIEW_PATH.test(url.pathname)) {
      // The app only reads these. Anything else is a mistake the test should see.
      if (req.method() !== 'GET') {
        await route.fallback();
        return;
      }
      const list = url.pathname === '/lobbies';
      await route.fulfill({
        status: list ? 200 : 404,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify(list ? EMPTY_LOBBY_LIST : { error: 'lobby not found' }),
      });
      return;
    }
    await route.fulfill({
      status: 204,
      headers: { 'Access-Control-Allow-Origin': '*' },
    });
  });
}

/**
 * Init script shared by every page the suite opens. Pins the classic
 * renderer + zero bot pacing. Exported so specs that hand-roll a
 * `chromium.launch()` (lan-browser-join) can apply it to their own
 * contexts too.
 */
export function legacyInitScript(): void {
  const g = globalThis as {
    __MAHJONG_TEST_BOT_PACE_MS__?: number;
    __MAHJONG_TEST_BOT_CLAIM_DELAY_MS__?: number;
    __MAHJONG_TEST_RENDERER__?: 'classic' | '3d';
  };
  // The legacy suite asserts on the classic RN shells' DOM. Pin the
  // renderer so the Three.js layer (`src/three/`) — the web default —
  // doesn't swap the table out from under these specs. 3D-specific
  // coverage lives in `three-*.spec.ts` and pins `'3d'` itself.
  g.__MAHJONG_TEST_RENDERER__ = 'classic';
  g.__MAHJONG_TEST_BOT_PACE_MS__ = 0;
  // Zero the per-bot claim submission delay so e2e specs don't
  // accumulate real wall-time waiting for bot claim staggers.
  // Specs that need to assert pacing can override this inside
  // the test body.
  g.__MAHJONG_TEST_BOT_CLAIM_DELAY_MS__ = 0;
}

/**
 * Base Playwright test fixture that stubs external non-localhost worker calls
 * without pinning a renderer. Used directly by specs that want the default 3D
 * renderer (or pin it themselves).
 */
export const hermeticTest = base.extend({
  browser: async ({ browser }, use) => {
    const original = browser.newContext.bind(browser);
    browser.newContext = async (options) => {
      const ctx = await original(options);
      await installExternalWorkerStubs(ctx);
      return ctx;
    };
    await use(browser);
    browser.newContext = original;
  },
  context: async ({ context }, use) => {
    await installExternalWorkerStubs(context);
    await use(context);
  },
});

/** Exercise the automatic table view on a low-power device. The lobby
 * background stays flat, leaving the live settings preview as the only
 * WebGL canvas and the only source of performance samples. */
export async function visitPreviewLobby(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'hardwareConcurrency', { value: 4, configurable: true });
  });
  await page.goto('/');
  await expect(page.getByTestId('lobby-settings-button')).toBeVisible({ timeout: 15_000 });
}

export const test = hermeticTest.extend({
  // Wrap `browser.newContext` so the multi-context online specs
  // (`online-*`, `lobby-browser`) inherit the same init script as the
  // default `page` fixture — a second player's tab must also land on
  // the classic shells.
  browser: async ({ browser }, use) => {
    const original = browser.newContext.bind(browser);
    browser.newContext = async (options) => {
      const ctx = await original(options);
      await ctx.addInitScript(legacyInitScript);
      return ctx;
    };
    await use(browser);
    browser.newContext = original;
  },
  page: async ({ page }, use) => {
    await page.addInitScript(legacyInitScript);
    await use(page);
  },
});

export { expect };

/**
 * Pin the local calendar day a `/puzzle` spec runs on. Every daily and practice
 * deal is seeded from today's date, so an unpinned spec meets a new hand each
 * midnight and can go red on a day nobody touched the code. Pass `dateKey` only
 * when the test needs that day's deal; run with `E2E_PUZZLE_DATE=YYYY-MM-DD` to
 * replay all the others as of another day.
 */
export async function pinPuzzleDate(page: Page, dateKey?: string): Promise<void> {
  const day = dateKey ?? process.env.E2E_PUZZLE_DATE ?? '2026-12-23';
  // Moves the clock without stopping it, unlike `page.clock.setFixedTime`: React
  // Native animations read `Date`, so on a frozen clock a dialog never closes.
  await page.addInitScript(
    (offset) => {
      const RealDate = Date;
      const now = () => RealDate.now() + offset;
      globalThis.Date = new Proxy(RealDate, {
        construct: (target, args) => Reflect.construct(target, args.length > 0 ? args : [now()]),
        get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
      });
    },
    new Date(`${day}T12:00:00`).getTime() - Date.now(),
  );
}

/**
 * Wipe any leftover replay records from `localStorage` on next
 * navigation. `localStorage` is shared across specs within the same
 * browser context, so specs that assert on the post-save record count
 * have to reset first. Calls `addInitScript`, so it must run before
 * the spec's first `page.goto(...)`.
 */
export async function clearReplayStorage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith('mj.replay.v1.')) keys.push(k);
      }
      for (const k of keys) localStorage.removeItem(k);
    } catch {
      /* private mode — no-op */
    }
  });
}

/**
 * Spoof the document's `visibilityState` + `hidden` and dispatch
 * `visibilitychange` so RN-Web's AppState shim flips. Specs use this
 * to simulate Android Chrome / iOS Safari backgrounding the tab.
 */
export async function setVisibility(page: Page, state: 'hidden' | 'visible'): Promise<void> {
  await page.evaluate((s) => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => s,
    });
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => s === 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

/**
 * Press Start in a solo waiting room and tap the opening rolls away, for tests
 * about something else. The rolls stay up until the tap, so it can't race their
 * own timer and land on a tile. A seed whose rolls this browser has already
 * dismissed shows none, so start that hand without this.
 */
export async function startHandPastDice(page: Page): Promise<void> {
  const holdDice = (hold: boolean | undefined) =>
    page.evaluate((next) => {
      const g = globalThis as { __MAHJONG_TEST_HOLD_DICE__?: boolean | undefined };
      const before = g.__MAHJONG_TEST_HOLD_DICE__;
      g.__MAHJONG_TEST_HOLD_DICE__ = next;
      return before;
    }, hold);
  const before = await holdDice(true);
  await page.getByRole('button', { name: 'Start match' }).click();
  await page.getByTestId('dice-ceremony-glass').click();
  await expect(page.getByTestId('dice-ceremony')).toHaveCount(0);
  await holdDice(before);
}

/**
 * Wait for the user's draw-cue (`wall-draw-next`) to appear, dismissing
 * any incidental ClaimBar windows along the way by clicking `Pass`.
 *
 * Solo mode no longer auto-passes the user when claims are open (the
 * old wall-clock alarm was removed in favour of an "infinite" claim
 * timeout — see `apps/client/src/net/solo-transport.ts`). Tests that
 * just want to advance back to the user's draw therefore have to act
 * on the user's behalf when bots happen to discard a face the user
 * could legally peng / chi / win.
 *
 * Polls every 500ms until either:
 *   - `wall-draw-next` is visible (user's turn to draw → return), or
 *   - the overall `timeoutMs` elapses (throws via the final `expect`).
 *
 * If `CLAIM?` is on screen at any iteration, clicks `Pass` first.
 */
export async function waitForUserDrawCue(page: Page, timeoutMs = 30_000): Promise<void> {
  const drawCue = page.getByTestId('wall-draw-next');
  const pass = page.getByText('Pass', { exact: true }).first();
  const claimHeader = page.getByText('CLAIM?', { exact: true });
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await drawCue.isVisible().catch(() => false)) return;
    if (await claimHeader.isVisible().catch(() => false)) {
      await pass.click({ timeout: 2_000 }).catch(() => {});
      continue;
    }
    await page.waitForTimeout(500);
  }
  await expect(drawCue).toBeVisible({ timeout: 1 });
}
