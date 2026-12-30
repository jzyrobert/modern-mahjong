import { defineConfig, devices } from '@playwright/test';

/**
 * Static-server port. Override with `PW_PORT=<n>` when several checkouts
 * (worktrees) run the suite at once — `reuseExistingServer` would
 * otherwise attach to whichever checkout's `serve` already holds 4173
 * and silently test a stale bundle.
 */
const PW_PORT = process.env.PW_PORT ?? '4173';
const parsedWorkers = Number(process.env.PW_WORKERS);
const PW_WORKERS =
  Number.isFinite(parsedWorkers) && parsedWorkers >= 1
    ? Math.floor(parsedWorkers)
    : process.env.CI
      ? 1
      : undefined;

const CHROMIUM_LAUNCH_ARGS = [
  '--disable-dev-shm-usage',
  '--disable-background-networking',
  '--no-first-run',
  // `PW_GPU=vulkan` draws WebGL on the graphics card, which is much faster than
  // the software renderer that CI and a plain run use.
  ...(process.env.PW_GPU === 'vulkan' ? ['--enable-gpu', '--use-angle=vulkan'] : []),
];

/**
 * Per-shard spec assignments. Playwright's default `--shard=N/M`
 * splits by file in alphabetical order, which put all 5 screenshot
 * specs into shard 3. The explicit projects below are balanced by hand
 * from CI timings.
 *
 * Shard membership is by spec filename (relative to `testDir`).
 * Shards 1–3 use `testMatch`; shard 4 uses `testIgnore` covering
 * everything assigned elsewhere, so a newly-added spec falls into
 * shard 4 by default rather than disappearing.
 *
 * The 3D table suite is split into three files
 * (`three-table-{gameplay,layout,zoom}.spec.ts`) in shards 2, 4 and 3.
 * Shard 1 has the 3D tutorial and settings instead. Shard 4 also takes
 * `three-browse-discards.spec.ts`, which made shard 2 the slowest.
 *
 * Re-balance when new heavy specs land. Compare the shards over several
 * CI runs, because one run or another machine can mislead.
 */
const SHARD_1_SPECS = [
  'claim-bar-options.spec.ts',
  'claim-announcement-toast.spec.ts',
  'claim-missed-toast.spec.ts',
  'coaching-bar.spec.ts',
  'discard-hint.spec.ts',
  'discard-sort-survives-remount.spec.ts',
  'hermetic-lobby-summary.spec.ts',
  'lan-browser-join.spec.ts',
  'lobby-accordion-persistence.spec.ts',
  'lobby-browser.spec.ts',
  'lobby-code-copy.spec.ts',
  'lobby-host-button-web.spec.ts',
  'lobby-layout.spec.ts',
  'lobby-match-code-focus.spec.ts',
  'lobby-name-edit.spec.ts',
  'lobby-rule-prefs.spec.ts',
  'players-sheet.spec.ts',
  'quick-matchmaking.spec.ts',
  'wave45-features.spec.ts',
  'wave13-features.spec.ts',
  'wave17-features.spec.ts',
  'wave19-features.spec.ts',
  'wave22-features.spec.ts',
  'wave26-features.spec.ts',
  'wave29-features.spec.ts',
  'wave32-features.spec.ts',
  'wave45-46-features.spec.ts',
  'chinese-match.spec.ts',
  // The upright 3D phone's tray.
  'three-portrait-tray.spec.ts',
  // 3D settings preview + tutorial coach-marks.
  'three-settings.spec.ts',
  'three-tutorial.spec.ts',
];

const SHARD_2_SPECS = [
  'calculator-palette.spec.ts',
  'match-chrome-portrait.spec.ts',
  'match-reload-stranded.spec.ts',
  'menu-sheet.spec.ts',
  'mobile-reorg.spec.ts',
  'overlay-portrait.spec.ts',
  'page-title.spec.ts',
  // A ready hand and Draw in both views, turned or not.
  'ready-turn.spec.ts',
  // A solo match resumed from the lobby.
  'resume-match.spec.ts',
  'replay-screenshot-landscape.spec.ts',
  'wave6-features.spec.ts',
  'wave910-features.spec.ts',
  'wave1415-features.spec.ts',
  'wave18-features.spec.ts',
  'wave20-features.spec.ts',
  'wave23-features.spec.ts',
  'wave24-features.spec.ts',
  'wave27-features.spec.ts',
  'wave30-features.spec.ts',
  'wave34-features.spec.ts',
  'wave35-features.spec.ts',
  'wave36-features.spec.ts',
  'wave37-38-features.spec.ts',
  'wave39-42-features.spec.ts',
  'wave43-44-features.spec.ts',
  // Concealed gangs in every classic shell + stacked dialogs.
  'concealed-gang.spec.ts',
  'dialog-escape.spec.ts',
  // Installing the web app, redeploying it and opening it offline.
  'offline.spec.ts',
  // 3D coaching bar + menu + replay + table gameplay/drag/hints.
  'three-coaching-bar.spec.ts',
  'three-menu.spec.ts',
  'three-replay.spec.ts',
  'three-table-gameplay.spec.ts',
];

const SHARD_3_SPECS = [
  // axe-core over every page and the main dialogs.
  'accessibility.spec.ts',
  'keyboard-access.spec.ts',
  'manual-sort-drag.spec.ts',
  'mobile-perf-battery.spec.ts',
  'mobile-portrait.spec.ts',
  'online-bots-lobby.spec.ts',
  'online-dice-once.spec.ts',
  'online-foreground-rejoin.spec.ts',
  'online-host-leave.spec.ts',
  'online-join-refused.spec.ts',
  'online-multi-player.spec.ts',
  'online-reload-survival.spec.ts',
  'post-game-save-replay.spec.ts',
  'replay.spec.ts',
  'replay-online.spec.ts',
  'replay-phone.spec.ts',
  'replay-library-screenshot-portrait.spec.ts',
  'replay-screenshot-desktop.spec.ts',
  'replay-screenshot-portrait.spec.ts',
  'scoring-rules-sheet.spec.ts',
  'solo-match.spec.ts',
  'storage.spec.ts',
  'wave78-features.spec.ts',
  'wave16-features.spec.ts',
  'wave21-features.spec.ts',
  'wave25-features.spec.ts',
  'wave28-features.spec.ts',
  'wave31-features.spec.ts',
  // Back buttons and the match kept underneath.
  'back-navigation.spec.ts',
  // The upright 3D phone's header and buttons.
  'three-portrait-chrome.spec.ts',
  // Lost / released WebGL contexts + 3D table river-zoom & wall/meld clearance.
  'three-context.spec.ts',
  'three-table-zoom.spec.ts',
];

const ASSIGNED_SPECS = [...SHARD_1_SPECS, ...SHARD_2_SPECS, ...SHARD_3_SPECS];

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  ...(PW_WORKERS !== undefined ? { workers: PW_WORKERS } : {}),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['github'], ['list'], ['html']] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PW_PORT}`,
    // Recording a trace slows every test, so only a retry gets one. The first
    // failure still leaves a screenshot.
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    // Sandboxed dev containers ship a pre-installed Chromium whose
    // build number may not match the one this @playwright/test
    // version wants (`playwright install` is blocked there). Point
    // `PW_CHROMIUM_PATH` at that binary to reuse it; CI leaves the
    // variable unset and uses the browsers it installed itself.
    launchOptions: {
      args: CHROMIUM_LAUNCH_ARGS,
      ...(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {}),
    },
  },
  // Serve the Expo Web export (`expo export --platform web` writes to
  // `dist/`). `serve` is a pinned devDependency so `npx serve`
  // resolves to node_modules/.bin without touching the npm registry —
  // the old `npx --yes serve` fetched it at test time and a registry
  // stall once timed out every e2e shard and the Lighthouse job in the
  // same minute. CI runs `pnpm --filter @mahjong/client export-web`
  // before Playwright, so `dist/` already exists when this fires.
  webServer: {
    // The --single shortcut also rewrites the two standalone guides to the game.
    // Serve their directory indexes first, then fall back to the app for routes.
    // Compressing files for a browser on the same machine only costs CPU.
    command: `npx serve dist -l ${PW_PORT} --no-compression --config ../e2e/serve.json`,
    url: `http://127.0.0.1:${PW_PORT}`,
    timeout: 60_000,
    reuseExistingServer: !process.env.CI,
    stdout: 'ignore',
    stderr: 'pipe',
  },
  projects: [
    {
      name: 'shard-1',
      use: { ...devices['Desktop Chrome'] },
      testMatch: SHARD_1_SPECS,
    },
    {
      name: 'shard-2',
      use: { ...devices['Desktop Chrome'] },
      testMatch: SHARD_2_SPECS,
    },
    {
      name: 'shard-3',
      use: { ...devices['Desktop Chrome'] },
      testMatch: SHARD_3_SPECS,
    },
    {
      // Catch-all: everything not explicitly assigned above. Includes
      // solo-* (minus solo-match), tile-reference-sheet, the
      // tutorial-* family and three-table-layout. Newly-added specs
      // auto-land here so a missed assignment doesn't silently drop
      // them from CI.
      name: 'shard-4',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: ASSIGNED_SPECS,
    },
  ],
});
