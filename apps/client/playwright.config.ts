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
 * Spec files of shards 1 to 7, by name. Each shard is one CI job. Shard 8
 * runs every file that no list names, so a new spec can't be left out.
 *
 * Playwright's own `--shard=N/M` counts tests, not seconds. The 3D specs take
 * half the time and sit together in the alphabet, so one shard would get most
 * of them. These lists come from the average time of each file over four CI
 * runs: about 340 s per shard, and 300 s in shard 8 to leave room for new specs.
 *
 * More shards wouldn't finish sooner. The slowest spec file has a shard to
 * itself, and the unit tests followed by Lighthouse take as long.
 *
 * Compare the shards over several CI runs before moving a file, because one run
 * or another machine can mislead.
 */
const SHARD_SPECS = [
  ['three-tutorial.spec.ts'],
  [
    'chinese-match.spec.ts',
    'claim-announcement-toast.spec.ts',
    'lan-browser-join.spec.ts',
    'lobby-layout.spec.ts',
    'mobile-portrait.spec.ts',
    'online-bots-lobby.spec.ts',
    'replay-library-screenshot-portrait.spec.ts',
    'replay-screenshot-portrait.spec.ts',
    'scoring-rules-sheet.spec.ts',
    'three-table-zoom.spec.ts',
    'tutorial-hidden-gang.spec.ts',
    'tutorial-wait-shapes.spec.ts',
    'wave17-features.spec.ts',
    'wave29-features.spec.ts',
    'wave30-features.spec.ts',
    'wave35-features.spec.ts',
    'wave36-features.spec.ts',
    'wave78-features.spec.ts',
  ],
  [
    'claim-missed-toast.spec.ts',
    'lobby-match-code-focus.spec.ts',
    'mobile-reorg.spec.ts',
    'online-foreground-rejoin.spec.ts',
    'puzzle-navigation.spec.ts',
    'replay-screenshot-desktop.spec.ts',
    'solo-bot-skills.spec.ts',
    'three-focus.spec.ts',
    'three-table-layout.spec.ts',
    'tutorial-robbing-kong.spec.ts',
    'tutorial-safety.spec.ts',
    'tutorial-win.spec.ts',
    'wave13-features.spec.ts',
    'wave1415-features.spec.ts',
    'wave27-features.spec.ts',
    'wave32-features.spec.ts',
    'wave39-42-features.spec.ts',
    'wave910-features.spec.ts',
  ],
  [
    'classic-controls.spec.ts',
    'coaching-bar.spec.ts',
    'learn-mahjong.spec.ts',
    'lobby-accordion-persistence.spec.ts',
    'offline.spec.ts',
    'online-reload-survival.spec.ts',
    'players-sheet.spec.ts',
    'quick-matchmaking.spec.ts',
    'tenpai-with-meld.spec.ts',
    'three-portrait-chrome.spec.ts',
    'three-table-gameplay.spec.ts',
    'tutorial-open-gang-claim.spec.ts',
    'waiting-room.spec.ts',
    'wave19-features.spec.ts',
    'wave22-features.spec.ts',
    'wave23-features.spec.ts',
    'wave31-features.spec.ts',
    'wave34-features.spec.ts',
    'wave43-44-features.spec.ts',
  ],
  [
    'calculator-palette.spec.ts',
    'claim-bar-options.spec.ts',
    'claim-bar-orientation-layout.spec.ts',
    'discard-sort-survives-remount.spec.ts',
    'lobby-host-button-web.spec.ts',
    'menu-sheet.spec.ts',
    'one-handed-home.spec.ts',
    'online-dice-once.spec.ts',
    'playtest-audit.spec.ts',
    'quick-match-recovery.spec.ts',
    'ready-turn.spec.ts',
    'replay-screenshot-landscape.spec.ts',
    'self-draw-faan.spec.ts',
    'three-coaching-bar.spec.ts',
    'three-desktop-ready.spec.ts',
    'three-portrait-tray.spec.ts',
    'tile-reference-sheet.spec.ts',
    'tutorial-ron.spec.ts',
    'wave37-38-features.spec.ts',
    'wave6-features.spec.ts',
  ],
  [
    'back-navigation.spec.ts',
    'discard-hint.spec.ts',
    'hermetic-lobby-summary.spec.ts',
    'keyboard-access.spec.ts',
    'lobby-browser.spec.ts',
    'lobby-name-edit.spec.ts',
    'lobby-rule-prefs.spec.ts',
    'manual-sort-drag.spec.ts',
    'one-hand-table.spec.ts',
    'solo-match.spec.ts',
    'solo-turn-timeout.spec.ts',
    'storage.spec.ts',
    'three-settings.spec.ts',
    'tile-ink-without-font.spec.ts',
    'tutorial-basics.spec.ts',
    'tutorial-claims.spec.ts',
    'tutorial-drawn-game.spec.ts',
    'tutorial-peng.spec.ts',
    'tutorial-promoted-gang.spec.ts',
    'wave18-features.spec.ts',
  ],
  [
    'dialog-escape.spec.ts',
    'lobby-code-copy.spec.ts',
    'match-reload-stranded.spec.ts',
    'mobile-perf-battery.spec.ts',
    'online-host-leave.spec.ts',
    'online-multi-player.spec.ts',
    'overlay-portrait.spec.ts',
    'page-title.spec.ts',
    'replay-library-screenshot-desktop.spec.ts',
    'replay.spec.ts',
    'shuffle-on-rejoin.spec.ts',
    'solo-reload-survival.spec.ts',
    'three-context.spec.ts',
    'three-menu.spec.ts',
    'three-replay.spec.ts',
    'three-spectator.spec.ts',
    'wave16-features.spec.ts',
    'wave21-features.spec.ts',
    'wave28-features.spec.ts',
    'wave45-features.spec.ts',
  ],
];

const ASSIGNED_SPECS = SHARD_SPECS.flat();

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
    ...SHARD_SPECS.map((testMatch, i) => ({
      name: `shard-${i + 1}`,
      use: { ...devices['Desktop Chrome'] },
      testMatch,
    })),
    {
      name: `shard-${SHARD_SPECS.length + 1}`,
      use: { ...devices['Desktop Chrome'] },
      testIgnore: ASSIGNED_SPECS,
    },
  ],
});
