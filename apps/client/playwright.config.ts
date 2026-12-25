import { defineConfig, devices } from '@playwright/test';

/**
 * Static-server port. Override with `PW_PORT=<n>` when several checkouts
 * (worktrees) run the suite at once — `reuseExistingServer` would
 * otherwise attach to whichever checkout's `serve` already holds 4173
 * and silently test a stale bundle.
 */
const PW_PORT = process.env.PW_PORT ?? '4173';

/**
 * Per-shard spec assignments. Playwright's default `--shard=N/M`
 * splits by file in alphabetical order — that put all 5 screenshot
 * specs into shard 3. The explicit projects below hand-balance the
 * spec load using measured CI durations (SwiftShader on 2-core
 * `ubuntu-24.04` runners, total ~1,866 s test time across 4 shards).
 *
 * Shard membership is by spec filename (relative to `testDir`).
 * Shards 1–3 use `testMatch`; shard 4 uses `testIgnore` covering
 * everything assigned elsewhere, so a newly-added spec falls into
 * shard 4 by default rather than disappearing.
 *
 * The 3D table suite is split into three balanced files
 * (`three-table-{gameplay,layout,zoom}.spec.ts`) so each shard lands
 * near ~466 s of test time (~3.9 m wall clock on CI):
 *   - `shard-1` (~555 s): `three-tutorial` (~271 s) + `three-settings` (~133 s) + `chinese-match` (~46 s) + fast lobby/claim + `wave45-features` + `wave13-features` + `wave17-features` + `wave19-features` + `wave22-features` specs
 *   - `shard-2` (~589 s): `three-table-gameplay` (~397 s) + `three-menu` (~64 s) + `three-replay` (~54 s) + `offline` (~25 s) + landscape replay shot + `wave6-features` + `wave1415-features` + `wave20-features` + `wave24-features`
 *   - `shard-3` (~570 s): `three-table-zoom` (~332 s) + `three-context` (~75 s) + screenshot/online/solo-match + `wave78-features` + `wave16-features` + `wave21-features` + `wave25-features` specs
 *   - `shard-4` (~640 s, catch-all): `three-table-layout` (~234 s) + `three-coaching-bar` (~145 s) + remaining fast tutorial/solo/online + `wave910-features` + `wave18-features` + `wave23-features` specs
 *
 * Re-balance when new heavy specs land. Measure locally with
 *   `pnpm --filter @mahjong/client exec playwright test --project=shard-N`
 * and adjust the lists.
 */
const SHARD_1_SPECS = [
  'claim-bar-options.spec.ts',
  'claim-announcement-toast.spec.ts',
  'claim-missed-toast.spec.ts',
  'coaching-bar.spec.ts',
  'discard-hint.spec.ts',
  'discard-sort-survives-remount.spec.ts',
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
  'wave45-features.spec.ts',
  'wave13-features.spec.ts',
  'wave17-features.spec.ts',
  'wave19-features.spec.ts',
  'wave22-features.spec.ts',
  'chinese-match.spec.ts',
  // 3D tutorial coach-marks (~271 s) + 3D settings preview (~133 s).
  'three-settings.spec.ts',
  'three-tutorial.spec.ts',
];

const SHARD_2_SPECS = [
  'match-reload-stranded.spec.ts',
  'overlay-portrait.spec.ts',
  // A solo match resumed from the lobby (~40 s).
  'resume-match.spec.ts',
  'replay-screenshot-landscape.spec.ts',
  'wave6-features.spec.ts',
  'wave1415-features.spec.ts',
  'wave20-features.spec.ts',
  'wave24-features.spec.ts',
  // Stacked dialogs (~24 s) + concealed gangs in every classic shell (~20 s).
  'concealed-gang.spec.ts',
  'dialog-escape.spec.ts',
  // Installing the web app, redeploying it and opening it offline.
  'offline.spec.ts',
  // 3D coaching bar (~80 s) + menu (~65 s) + replay (~70 s) + table gameplay/drag/hints (~243 s).
  'three-coaching-bar.spec.ts',
  'three-menu.spec.ts',
  'three-replay.spec.ts',
  'three-table-gameplay.spec.ts',
];

const SHARD_3_SPECS = [
  // axe-core over every page and the main dialogs (~47 s).
  'accessibility.spec.ts',
  'keyboard-access.spec.ts',
  'manual-sort-drag.spec.ts',
  'mobile-portrait.spec.ts',
  'online-bots-lobby.spec.ts',
  'online-foreground-rejoin.spec.ts',
  'post-game-save-replay.spec.ts',
  'replay.spec.ts',
  'replay-library-screenshot-portrait.spec.ts',
  'replay-screenshot-desktop.spec.ts',
  'replay-screenshot-portrait.spec.ts',
  'solo-match.spec.ts',
  'wave78-features.spec.ts',
  'wave16-features.spec.ts',
  'wave21-features.spec.ts',
  'wave25-features.spec.ts',
  // Back buttons and the match kept underneath (~55 s).
  'back-navigation.spec.ts',
  // Lost / released WebGL contexts (~75 s) + 3D table river-zoom & wall/meld clearance (~332 s).
  'three-context.spec.ts',
  'three-table-zoom.spec.ts',
];

const ASSIGNED_SPECS = [...SHARD_1_SPECS, ...SHARD_2_SPECS, ...SHARD_3_SPECS];

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['github'], ['list'], ['html']] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PW_PORT}`,
    trace: 'retain-on-failure',
    // Sandboxed dev containers ship a pre-installed Chromium whose
    // build number may not match the one this @playwright/test
    // version wants (`playwright install` is blocked there). Point
    // `PW_CHROMIUM_PATH` at that binary to reuse it; CI leaves the
    // variable unset and uses the browsers it installed itself.
    launchOptions: process.env.PW_CHROMIUM_PATH
      ? { executablePath: process.env.PW_CHROMIUM_PATH }
      : {},
  },
  // Serve the Expo Web export (`expo export --platform web` writes to
  // `dist/`). `serve` is a pinned devDependency so `npx serve`
  // resolves to node_modules/.bin without touching the npm registry —
  // the old `npx --yes serve` fetched it at test time and a registry
  // stall once timed out every e2e shard and the Lighthouse job in the
  // same minute. CI runs `pnpm --filter @mahjong/client export-web`
  // before Playwright, so `dist/` already exists when this fires.
  webServer: {
    command: `npx serve dist -l ${PW_PORT} -s`,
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
      // solo-* (minus solo-match), tile-reference-sheet, and the
      // tutorial-* family. Newly-added specs auto-land here so a
      // missed assignment doesn't silently drop them from CI.
      name: 'shard-4',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: ASSIGNED_SPECS,
    },
  ],
});
