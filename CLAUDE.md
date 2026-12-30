# Project notes for Claude

Operational + architectural decisions worth carrying across sessions. Update
this file (don't dump notes into PR descriptions) so the next session can pick
up the rules without re-deriving them.

## Repo at a glance

Hong Kong mahjong client + server, monorepo via pnpm workspaces.

- `packages/game-logic` — pure TS engine, XState v5 reducer with property
  fuzzing. State, modular scoring (`scoring-{patterns,core,tenpai}.ts`,
  incl. opt-in `extendedYaku`), fast `Uint8Array` shanten, claims,
  openings, named `RULE_PRESETS`, `classifyWaitShape`,
  `getTurnCoachingHint` + `gradeTenpaiHand` (`coaching.ts`) +
  `suggestYakuTargets`, `tenpaiWaitBreakdown`,
  `computeDiscardDangerMap` / `assessTileDanger` / `summarizeFrameDanger` /
  fog-of-war safe `estimateOpponentThreat` (`danger.ts`), replay analysis +
  shared `ReplayAnalysisContext` (`createReplayAnalysisContext`) unifying
  review/report-card/highlights, `analyzeMatchFrames` / `compareDiscardCandidates` /
  `compareClaimDecision` / `buildPlayerReportCard` (`report-card.ts`) /
  `extractMatchHighlights` (`highlights.ts`) /
  `simulateDiscardOutcome` / `buildDecisionHeatmap` / `compareSeatAccuracy` /
  `evaluateHandEfficiency`, compact hand notation (`notation.ts` with
  `+ <tile>` winning-tile suffix & `normalizeHandNotation`) + custom hand
  scoring sandbox (`sandbox.ts`, incl. one-tile swap suggester
  `suggestHandUpgrades`) + winning-hand decomposition & shanten
  structure explainer (`decomposeWinningHand` — cross-validated across all
  33 `SCORING_RULES` examples — & `describeHandStructure`
  in `decomposition.ts`), searchable 33-rule scoring catalog
  (`searchScoringRules` & O(1) runtime `findScoringRule` in
  `scoring-catalog.ts`), 40-hand multi-rule XState/scoring/decomposition
  fuzz guardrail (`test/wave22-multi-rule-fuzz.test.ts`), lossless
  frame-delta replay codec (`encodeFrameDeltas` / `decodeFrameDeltas` /
  `validateCompactFrameStream` in `replay-codec.ts`),
  `generateTacticalPuzzle` (incl. `'claim-or-pass'` with exposed-`gang`
  scenario, 365-day diversity audit, `PuzzleDifficulty` tiers &
  `tacticalTag` metadata),
  `generatePatternQuiz` (`'score-faan'` scoring quizzes in `puzzle.ts`),
  and `DRILL_CATEGORIES`.
- `packages/protocol` — wire contract (`ServerMessage` / `ClientMessage`
  unions + zod schemas with bidirectional compile-time type-parity audit
  in `test/protocol.test.ts`, `extendedYaku` rules, `matchSummary`,
  `resetMatch`, `transferHost`/`kickSeat`, enriched `lobbySummarySchema`,
  `lobbyRoomPreviewResponseSchema` & `normalizeMatchCode`,
  `REPLAY_MAX_BYTES = 512 KiB`, `cloudReplayListResponseSchema`
  (`totalCount`/`hasMore`), `CLOUD_REPLAY_SORTS` (`recent`/`views`/`faan`),
  `cloudReplayMetaResponseSchema`, `cloudReplayDeleteResponseSchema`
  (optional `deleteToken`), & compact `delta-v1` cloud replay schema).
- `packages/bots` — opponent strategies. `plans.ts` lists the shapes that reach
  `faanMin` and how many tiles each still needs; `heuristicBot` heads for
  the nearest one (`nearest.ts`), `strongBot` weighs them all by chance to
  win, payout & danger (`outlook.ts`, `opponents.ts` — with `detectFlushTell`
  / `flushSuit` / `dangerCtxFromView` unified with `danger.ts`) and keeps its own kong
  (only after drawing, never immediately post-`chi`/`peng`) & `搶槓` checks. `easyBot` is the Easy level; `standInBot`
  plays for absent players and must stay harmless. `test/calibration.test.ts`
  plays the levels against each other from the same deals (`duel` in
  `test/table.ts`): a few dozen hands prove little, so re-measure over
  thousands before retuning a constant.
- `packages/match-session` — engine wrapper used by both the server and
  the solo client transport; owns versioned snapshot / restore
  (`snapshotVersion: 1` via `migrateMatchSessionSnapshot`), `resetMatch`,
  clean spectator↔seat transitions, mid-claim `leave`/`detachConnection`
  stand-in resolution, claim soft-floor enforcement under stand-in/early
  alarms (`pending.deadlineMs`), alarm clock-skew & post-hibernation idempotency,
  single-projection multi-spectator
  broadcast fanout (guarded by 20-spectator perf benchmark in
  `test/stress.test.ts`), cross-package replay analysis fidelity
  (`test/replay-fidelity.test.ts`), and host `transferHost`/`kickSeat`
  (with `revokedTokens` persistence).
- `apps/server` — partyserver Durable Object on Cloudflare; thin shell
  around `MatchSession` with single-slot hibernation alarm reconciliation
  (`reconcileAlarm`), serialized async I/O (`ioQueue`, `inFlightHandKey`/
  `inFlightMatchKey`), `MAX_ROOM_CONNECTIONS = 64` WS cap, persisted
  `sessionAlarmDeadline`/recorded D1 dedup keys, `PARTY_CONNECT_RATE_LIMIT`
  (`120/min` per IP on `/parties/match-room/:code`), `HEAD` + conditional
  `ETag`/`304` parity on `GET /lobbies`, deleted-replay stale-`304` checks,
  120/min per-IP replay read rate limiting, materialized `0006` metadata
  queries, and optional/informational `0007_hands_match_id_index.sql`
  (`handsMatchIdIndex` in `/health?check=db`, not required for `allApplied`).
- `apps/client` — Expo Router + Metro web app. In a browser with
  WebGL2, `Match.tsx` defaults to the Three.js 3D shell
  (`src/three/table/Table3DShell.tsx`) and `SpectatorView` renders on
  `ReplayTable3D`. The lightweight 2D view uses `DesktopShell.tsx` (wide)
  or `MobileShell.tsx` with the portrait and landscape shells. Both views
  share `ui/menu/palette.ts`, `ui/match/tableGlass.tsx` and the same
  `LobbyGlassView` waiting room. Supports typed i18n
  (`src/i18n/`: `en` / `zh-HK` / `zh-Hans` + Cantonese/Mandarin claim
  terminology — `zh-HK` defaults to Cantonese with sticky
  `terminologyOverridden` persistence), active-match leave confirmation
  (`useConfirmLeaveMatch` / `ConfirmLeaveMatchModal` / `activeMatch.ts` across
  every lobby entry point in `Lobby` & `MobileLobby`, clearing stale
  `?join=`/`?spectate=` on Stay; plus `app/index.tsx` & `app/match.tsx`),
  single-row `<700px` landscape 2D
  14-tile hand fit (`src/ui/handFit.ts`, `Hand.tsx`, `LandscapeShell.tsx`),
  post-restart tutorial coach-mark settle guard (`src/ui/tutorial/session.ts`,
  `chromeRects.ts`, `useChromeRects.ts`, `useTargetTracking.ts`), normalized
  `spectate` in the `/match` route address key + `FullscreenPrompt` suppression
  on `/learn`, `/tiles`, `/calculator`, `/puzzle` (`src/net/match-route.ts`,
  `app/match.tsx`, `app/_layout.tsx`; `/replays` stays enabled), native WAV SFX
  fallbacks (`sfx_win_fanfare.wav`, `sfx_claim_chime.wav`, `sfx_timer_tick.wav`
  in `src/sound.ts`), retryable `lazy3D` chunk loading with
  `Lazy3DErrorBoundary` fallbacks (`src/three/entry.web.tsx`), and opt-in
  high-contrast `tileAssist`. Additional routes:
  `/puzzle` (jade-felt table staging + 4-challenge per-mode daily progress
  hero, 4/4 Daily Sweep sharing, difficulty/tactical badges,
  `?drill=`/`?mode=` URL hydration + daily & random tactical puzzles + `"Score the Hand!"` faan
  quiz + streaks + side-by-side `DiscardComparisonCard` with next-draw
  odds + `ClaimComparisonCard` + `"Explore in Calculator"` bridge), `/calculator`
  (zero-3D interactive HK Mahjong Hand Calculator & scoring sandbox with
  visual winning-hand decomposition, shanten hand structure breakdown,
  Tenpai Quality Grade badge (`tenpaiPreviewHelpers.ts`), 1-tile hand
  upgrade swaps, situational win context toggles (`lastTile`,
  `robbingKong`, `gangReplacementCount`), interactive next-draw
  probability & what-if discard explorer, shareable `/calculator?h=...`
  deep links (`+ <tile>` & situational params) & `"Open in Calculator"`
  bridges from `ResultPanel` / `ReplayAnalysisPanel` / `/puzzle`),
  `/learn` (3-locale interactive beginner course with `CourseFinish`
  `"What's Next"` bridge to `/puzzle` & `/calculator`), `/tiles` (pocket tile guide +
  searchable HK scoring patterns reference), `/replays` (local + community
  replay library with Mode/Min-Faan filter chips, total count indicator,
  `"Load more"` pagination (`libraryHelpers.ts`), & uploader `"Unshare"`
  delete-token flow (`deleteTokens.ts`) + lossless `delta-v1`
  compact cloud replay uploads/downloads (`cloud.ts`) + one-tap local/cloud
  `.json` export & file import (`full` & `delta-v1`) + interactive
  Replay Review with 4-pillar `PlayerReportCardView` & `/puzzle?drill=` recommendation +
  side-by-side `DiscardComparisonCard` & `ClaimComparisonCard` + multi-hand match breakdown +
  opponent tenpai pressure meters in `ReplayDangerCard` + player), and
  Personal Stats modal (`PersonalStatsModal` + `personalStatsHelpers.ts`:
  outcome breakdown bar, Yaku Mastery progress/status/tier filters,
  tap-to-expand rule explanations & 2-step reset). Also includes
  decomposed winning-hand grouping in `ResultPanel`, tap-to-expand
  `findScoringRule` pattern explanations (`scoreRuleTooltip.ts`) in
  `CalculatorScreen` & `ScoringBreakdownModal`, and instant
  `searchScoringRules` filtering in `ScoringRulesSheet`.
  Sounds, animations, and recorder hooks fan in through
  `transport-context.tsx` (universal, not per-shell) — that's also where
  engine events (`drew`, `discarded`, `opened`, `claimsResolved`,
  `gangDeclared`) are dispatched. Root-level overlays (post-draw popup,
  claim-announcement banner, shuffle ceremony) are mounted per shell —
  check all active shells when adding one.

When operating from a web session without a local checkout: lean on the
GitHub MCP for code reads / PR ops, and be explicit about what you can
and can't verify. Don't claim a local run you didn't actually do.

## Branching policy

**Default: one PR = one new branch off `main`.**

Do NOT reuse a long-lived feature branch and force-push for each PR. After
a PR merges, branch off `main` again for the next chunk:

```sh
git fetch origin main
git checkout -b claude/<short-slug> origin/main
# ...do the work, commit, push, open PR, wait for CI, merge...
```

This keeps the repo's branch history clean and avoids force-pushes that
rewrite history other tools may have linked to.

If a session-startup instruction names a specific branch, prefer the naming
convention from that instruction but still create a fresh branch per PR
rather than reusing the named one across multiple PRs.

### Carve-out: long-lived migration branches

For explicitly-bounded multi-week refactors that touch the build system or
swap out a major dependency wholesale (e.g., Vite → Expo + Metro,
Capacitor → React Native), a single long-lived branch is acceptable. The
default per-PR-stays-green discipline isn't compatible with a coordinated
stack-replacement that breaks `main` halfway through.

Rules for these branches:

- Get explicit user approval before opening one. Do not unilaterally
  decide a task is "long-lived migration" — assume the default applies
  unless the user has waived it.
- The first commit on the branch should reference / link to the plan or
  user instruction that approved it.
- Commits along the way are fine — treat the branch like a feature branch
  with multiple commits, not like `main`.
- At the end, **still squash-merge** to a single mainline commit.
- The default ("one PR = one branch") still applies to all other work
  done in parallel during the migration period.

### Carve-out: iterating on an open PR that's awaiting manual merge

When there is already an open PR that is **awaiting the user's manual-merge
decision** ("don't auto-merge", "wait for me to review"), the default flips:
**any further change request from the user stacks onto that same PR's
branch as additional commits**, NOT a fresh branch off `main`. Branching
off `main` for each tweak forces the user to merge the earlier PR before
seeing the next iteration, which breaks the "I want to keep tweaking and
reviewing before merging" workflow they're explicitly using.

Two overrides revert to a fresh branch off `main`:

1. The user **explicitly** asks for the new work to land in its own PR
   ("open a separate PR for this", "new PR please").
2. A **multi-PR plan** has already been generated and shared (e.g. from a
   `/ce-code-review` output, an approved planning doc, or a prior session
   that produced a queued PR list) — then each PR in that plan lands on
   its own branch as planned.

Once the open PR squash-merges, the default ("one PR = one branch off
`main`") immediately resumes for the next chunk of work.

## PR workflow

1. Run the full check pipeline locally before pushing: `pnpm -r typecheck`,
   `pnpm lint`, `pnpm test`, and where relevant `pnpm --filter @mahjong/client
   export-web && pnpm --filter @mahjong/client e2e` + a build. Playwright
   serves `apps/client/dist/`, so skip `export-web` (or forget to rerun it
   after a merge) and you're testing a stale bundle. Pushing red-on-CI
   burns a CI cycle for nothing.
2. After opening the PR, **always poll the CI status every ~2 minutes**
   until `ci-ok` is green, then squash-merge — don't wait to be told.
   The default is "open → poll → merge" as one continuous flow, not
   three separate user-prompted steps. Stop only if the user explicitly
   says to hold the merge (e.g. "wait for me to review", "don't merge
   yet"). Webhook activity events for the subscribed PR are unreliable —
   treat them as a hint, not a source of truth, and always re-check
   directly. From a web session, that's `mcp__github__pull_request_read`
   with `method: 'get_check_runs'`. From a local checkout it's:

   ```sh
   until s=$(gh pr view <PR> --json statusCheckRollup --jq \
     '.statusCheckRollup[] | select(.name == "ci-ok" and .status == "COMPLETED") | .conclusion') \
     && [ -n "$s" ]; do sleep 30; done; echo "ci-ok: $s"
   ```

   Merge only on `SUCCESS`. The jobs of a `ci` run depend on each other like
   this.

   ```
   changes ─┬─ docs ────────────────────────────┬─ ci-ok
            ├─ test ─┬─ build-server ───────────┤
            │        └─ lighthouse ─────────────┤
            └─ e2e-shard (1..4) ────────────────┘
   ```

   The four browser shards run when the client changes. They start alongside
   `test`, so they still finish when a unit test or lint fails. Only their
   exports reuse Metro transforms, which come from a cache saved on `main`.
   Lighthouse and deployment always export from scratch. `ci-ok` fails unless
   every other job passed or was skipped by the path filter.

   "No unfinished checks" is not the same as green. It is also true of a red
   PR, and of one whose jobs haven't started. Don't suppress stderr on the poll — that's how
   `gh pr checks --json` (an invalid flag) silently turned past loops into
   infinite no-ops.

   For PRs that came with a sidecar screenshot branch, delete that
   branch immediately after the squash-merge lands (see "PR screenshots"
   below).
3. After merge, sync `main` (`git fetch origin main && git reset --hard
   origin/main` is fine on the working branch since it's just been
   incorporated) and branch off again for the next PR. Production deploys
   once the merge commit's own `ci` run on `main` has passed.
4. Squash-merge by default. The repo's history reads cleanest with one
   commit per PR; the title format is `<change summary> (#NN)` (the GitHub
   default).

The default flow is one continuous loop, not a series of user-prompted
checkpoints: **simplify → branch off main → commit → push → open PR →
poll → squash-merge → sync working tree → branch off again**. Don't
commit straight to `main`. Don't park work as an uncommitted diff
expecting the user to ship it manually. Don't skip the `simplify`
sweep on the grounds that the diff is small. Diverge from the flow
only when the user explicitly asks you to.

## Local validation for client-touching PRs

Any PR that touches the engine, transports, hooks, UI, or claim / turn
flow must run the full Playwright suite locally before pushing:

```sh
pnpm --filter @mahjong/client export-web && pnpm --filter @mahjong/client e2e
```

CI is the final check, not the first signal. Don't burn a CI cycle on
something a local run would have caught. To iterate on one spec:

```sh
pnpm --filter @mahjong/client exec playwright test e2e/solo-match.spec.ts
```

For a quick smoke run between edits, export first and then run:

```sh
pnpm --filter @mahjong/client e2e e2e/playtest-audit.spec.ts e2e/quick-matchmaking.spec.ts
```

It covers the main pages at desktop and phone sizes, accessibility, the start
of a solo match in 2D and 3D, the Chinese pages and Quick Match. It misses
most lessons, claims, 3D layout and motion, reconnecting, offline play and
LAN, so it never replaces the full suite before a push.

On Linux, `PW_GPU=vulkan` draws WebGL on a GPU with working Vulkan drivers.
WebGL2 must work there. Unset it to return to the software drawing CI uses.

A failed test leaves a screenshot. A full trace is recorded only on the first
retry, and local runs have no retries by default. Pass
`--trace retain-on-failure` to trace local failures.

To reproduce a single failing CI shard locally (matrix shard N maps to
the `shard-N` Playwright project):

```sh
pnpm --filter @mahjong/client e2e --project=shard-N
```

Shard membership is balanced by hand in `apps/client/playwright.config.ts`
through a `testMatch` list per shard. A new spec that no list names runs in
shard 4. Move a heavy one to the shard that has been quickest over several CI
runs by adding it to that `SHARD_N_SPECS` list. A vitest case
(`src/playwright-shards.test.ts`) catches duplicate or missing assignments.

A Classic spec that isn't about the opening rolls starts its hand with
`startHandPastDice(page)` from `./_helpers` instead of waiting for them to
close. A 3D spec that only measures a settled layout can ask for reduced
motion. Tests of movement keep full motion.

A spec that reaches `/puzzle` calls `pinPuzzleDate(page)` from
`./_helpers` before navigating (the same vitest file enforces it). Deals
are seeded from today's date, so an unpinned spec can go red overnight;
`E2E_PUZZLE_DATE=YYYY-MM-DD` replays the pinned specs as of another day.

Pure logic, copy, or refactor PRs that don't reach the client can skip
the e2e step.

Add coverage in the same PR if the change isn't already exercised. Solo
flows have two test hatches for determinism:

- `__MAHJONG_TEST_GET_STATE__` — read the live engine state from the page.
- `__MAHJONG_TEST_BOT_SCRIPTS__` — pin bot actions to a scripted sequence.

## Dev server policy

Don't start a dev server by default. Spin one up only when the PR
genuinely needs a visual smoke test (UI layout, animation, skinning)
that typecheck + lint + unit + e2e can't validate. Logic, copy, or
refactor PRs don't warrant one.

When you do need one:

- One Expo web dev server per PR, always on port `8081`.
- Reuse it across iterations of the PR; stop the process tree once the
  PR merges.
- Use plain `expo start` (or `pnpm --filter @mahjong/client start`).
  **Never** start with `--web` or the `web` script — those auto-open
  browser tabs that pile up. Press `w` only if you actually need a
  browser; for scripted launches prefix with `BROWSER=none`.
- Don't escalate to `8082+` if the port is in use; kill the prior
  `8081` process tree and reclaim it.
- On Windows, `TaskStop` only kills the wrapper bash — the Metro node
  process gets re-parented and keeps the port. Clean up with
  `Stop-Process -Force` or `taskkill /F /T /PID <pid>`.

## PR screenshots — required for UI changes, hosted on a sidecar branch

**Any PR that changes how the client renders MUST include before/after
comparison screenshots in the PR body.** That means anything touching
component output, layout, styling, copy, animation timing, or the
match/replay/lobby shells. Logic-only, server, protocol, engine, copy-
that-isn't-rendered-as-UI, or test-only PRs are exempt. When in doubt
(refactor that *might* change rendering, theming-token edit, etc.),
take the screenshot — the cost is one extra Playwright run.

The screenshot driver lives in
`apps/client/e2e/replay-screenshot-{portrait,landscape,desktop}.spec.ts`
and `replay-library-screenshot-{portrait,desktop}.spec.ts` for the
replay surfaces (one file per orientation so each can land in a
different e2e shard) and as ad-hoc specs for match-shell shots (set
viewport, drive to the state you want, `page.screenshot({ path: ... })`).
Shared setup lives in `apps/client/e2e/_helpers-replay.ts`. Output
lands in `apps/client/e2e-output/` (gitignored), so capturing at
multiple commits is fine — switch HEAD, re-`export-web`, re-run the
spec under
a different `*_SHOT_LABEL` env, repeat.

Hosting: **do not** commit the PNGs to the PR branch — they'd land on
`main` at squash-merge time and bloat the repo. Instead:

1. Create a sidecar branch off `main` named
   `claude/<pr-slug>-screenshots`, commit the PNGs there under
   `docs/screenshots/<topic>/`, and push it.
2. Reference the images in the PR body using absolute
   `https://github.com/jzyrobert/modern-mahjong/raw/<sidecar-branch>/docs/screenshots/<topic>/<file>.png`
   URLs so they render in the PR description without the screenshots
   appearing in the PR's diff. A side-by-side markdown table
   (`| Before | After |`) reads cleanest.
3. After the PR squash-merges, delete the sidecar branch (`git push
   origin --delete claude/<pr-slug>-screenshots`). The image links in
   the merged PR body will 404, but that's fine — reviewers only need
   them while the PR is open.

**Keep every image URL under ~150 characters.** The GitHub MCP write
path (`update_pull_request`, comments) code-wraps any URL longer than
that in double backticks, which silently breaks the `<img>` / `![]()`
and the screenshot renders as a broken link. Measured on PR #434: the
125-char `github.com/<owner>/<repo>/raw/<branch>/<path>/` prefix plus a
32-char filename was wrapped, 31 chars was not, and the same body was
otherwise untouched. Use a short sidecar slug and folder
(`claude/3d-screenshots` + `docs/screenshots/3d/`) rather than the
long descriptive form, prefer `github.com/.../raw/...` over
`raw.githubusercontent.com` (11 chars shorter), and read the PR back
after updating to confirm no `` `` `` landed around a URL.

Any ad-hoc Playwright spec written purely to drive these shots stays
untracked — it's a capture tool, not test coverage, and committing it
clutters the suite. Stash or delete it after the shots are saved.

## Commit messages

- Long-form body: lead with the user-facing summary, then break into a
  per-file or per-area block describing what changed and why. Skip
  bookkeeping noise ("ran tests"). Reference earlier PRs by `#NN` when
  building on them.
- End every commit with `https://claude.ai/code/session_<id>` so the user
  can trace it back to the originating session.

## TODO.md is the source of truth for queued work

When picking up a new chunk, read `TODO.md`'s `Open` section (whichever
queue is currently active) to choose the next item.
After landing a PR, edit `TODO.md` in the same commit so the queue stays in
sync with `main`:

- `[x]` an item with `_Shipped in #NN._` once the PR's commit lands.
- Split larger items into smaller ones if you only ship part. Don't leave
  the same bullet half-checked.
- New ideas / queued follow-ups go at the bottom of the relevant section.

## Cross-package conventions

- **Engine state shape changes** (e.g. adding a field to `GameState`):
  initialize the field in `emptyState()` so `startHand` (which spreads
  `emptyState`) resets it cleanly each hand. Confirm `MatchSession.snapshot()`
  / `restore()` round-trip the new field — partyserver / local persistence
  serialise via `JSON.stringify` so plain-object fields just work. Replays
  don't: saved, exported and shared ones all go through
  `packages/game-logic/src/replay-codec.ts`, which drops fields it doesn't know.
- **Protocol additions**: the `ServerMessage` / `ClientMessage` unions in
  `packages/protocol/src/index.ts` are the wire contract. Add zod schemas
  alongside the type if the field is something the server validates;
  optional fields (`viewers?: number`) keep older servers / clients
  parse-clean.
- **Play statistics** (`apps/server/src/stats.ts`, `apps/client/src/net/
  stats.ts`, D1 `modern-mahjong-stats`): the client beacons every mode
  (solo / LAN never reach the server); the wire shape is
  `statsEventSchema` in `packages/protocol`. A new metric = an optional
  schema field + a new `migrations/000N_*.sql` (never edit `0001`) +
  a `SUMMARY_QUERIES` entry. Beacons are off under `navigator.webdriver`,
  so e2e never writes; validate dashboard SQL against `wrangler dev`
  with `wrangler d1 migrations apply --local`. The `/stats` dashboard is
  intentionally public and must stay unlinked from the app (user call).
- **Client state**: `useGame` (zustand) holds session state. New slices that
  shouldn't survive a `reset()` need explicit clearing in the reset action.
  Anything that should outlive a tab refresh goes through `safeStorage`
  (`apps/client/src/safeStorage.ts`), never `localStorage` itself: in a
  browser that blocks site data the bare name throws, and one throw while
  modules load keeps the app from starting. Biome enforces it. (Native backs
  it with `expo-sqlite/localStorage/install` via
  `apps/client/src/polyfills.ts`.) Settings (the `useGame.settings` slice)
  round-trip via `loadSettings()` / `persistSettings()`;
  new settings default in `DEFAULT_SETTINGS` and users with persisted
  overrides keep theirs.
- **Offline web app**: `apps/client/public/sw.js` keeps one whole build on
  the device; `export-web` fills in its file list
  (`apps/client/scripts/build-sw.mjs`). It waits for every tab to close
  before it replaces an old build, so don't add `skipWaiting`. The app doesn't
  register it on `localhost` or `127.0.0.1`; `e2e/offline.spec.ts` serves the
  export on `mj.localhost` instead.
- **Dialogs**: a dialog is a React Native `Modal` with its title as `aria-label`,
  `useDismissLayer` (Escape / back order) and, inside it, a `DialogScrim` around a
  `DialogCard` (`apps/client/src/ui/DialogScrim.tsx`), which move keyboard
  focus in and back out on web. Never use a `Pressable` as the backdrop:
  react-native-web focuses it first, and Enter there closes the dialog.
  Page-wide letter keys check `isDialogOpen()` first.
- **Pages and touch areas**: every route wraps its content in one `Main`
  (`apps/client/src/ui/Main.tsx`), below its top bar. react-native-web ignores
  `hitSlop`; for a small control use `TouchTarget` / `TouchSwitch`
  (`apps/client/src/ui/TouchTarget.tsx`). `e2e/accessibility.spec.ts` runs
  axe-core over every page but the replays.
- **Lesson text** (`apps/client/src/ui/tutorial/lessons/*.ts` and the
  `/learn` course in `apps/client/src/ui/learn/course.ts`): every text is a
  `LessonText` with `en`, `zh-HK` and `zh-Hans` side by side. Both use the
  same Chinese word for the same thing. "Which tile is West Wind?" is no
  question next to a tile that reads 西, so the Chinese course asks for such
  a tile in another way. A sentence that names the chow or win button is a
  function of the claim terms, because those two words follow a setting. The
  card and menu around the lessons read `src/i18n/tutorial.ts`. Never find
  an element by its visible label (`TARGET_FOCUS` takes test ids).
- **CSS-var skinning**: per-skin overrides (felt, tile-back) are applied as
  CSS vars on the `Match` container. Components like `Tile.tsx` and
  `Table.tsx` read `var(--token, fallback)` so they render correctly outside
  a Match too (e.g. inside `SettingsPanel`'s tile reference).

## State that needs a synchronous external reset → put it in zustand

If a component's state must be cleared by an action that runs outside the
component's normal render cycle (e.g. a zustand store action fired
several layers away), lift the state into the store. Don't fight React
render timing with `useEffect` or render-time `setState` — those patterns
can pass tests and still fail in production. Clear inside the store's
`set(...)` call so the clear lands synchronously before any consumer
renders.

PRs #274 → #279 → #282 took three iterations to learn this for the
tutorial overlay. Render-time `setState` ("Adjusting state based on
props") is valid in React but fragile under concurrent / batched
updates — reach for it only when there's no zustand-shaped alternative.
`useEffect`-based clears are never sufficient when an open / visible
predicate evaluates against the stale value, because effects run after
commit. Note also that Playwright `page.goto('/')` is a hard reload that
wipes in-memory state; for regressions that depend on root-mounted
components surviving a soft nav, drive the in-app nav path instead.

### `useRef` dedup guards have the same remount-reset trap

A `useRef(initialValue)` re-runs its initialiser on every mount, same as
`useState`. When a ref is used as a dedupe guard against a monotonic
counter on the store (e.g. `lastSeq` in `ClaimMissedToast` /
`ClaimAnnouncementToast`), a hard-coded `0` seed will treat any
already-fired event as fresh after a remount and re-fire the toast.
Seed from the live store value at construction:

```ts
// Good — survives a remount mid-match without re-firing.
const lastSeq = useRef(announcement?.seq ?? -1);
```

Use a sentinel that can't alias a real seq (the store starts at 1, so
`?? 0` is fine in practice but `?? -1` documents the intent). PR #390
fixed `ClaimAnnouncementToast` after a multiplayer game showed the
PENG toast popping up on every move once one claim had fired.

## Live-read from `useGame.getState()` inside callbacks that read-modify-write

When a callback reads a store slice, applies a patch, and writes it back,
do not close over the render-time selector value — read live inside the
callback:

```ts
// Bad — two same-tick chip taps clobber each other.
const lobbyPrefs = useGame((s) => s.settings.lobbyRulePrefs);
return (patch) => setSettings({ lobbyRulePrefs: { ...lobbyPrefs, ...patch } });

// Good — second tap merges onto the first's persisted value.
return (patch) => {
  const livePrefs = useGame.getState().settings.lobbyRulePrefs;
  setSettings({ lobbyRulePrefs: { ...livePrefs, ...patch } });
};
```

The render-time variant looks correct in isolation, but two callback
calls fired in the same React batch each see the same pre-batch
snapshot — the second write silently drops the first. Examples include
`RulePanel` (PR #384) and `LobbyGlassView.usePersistedOpenSections`. Applies to *any* read-modify-write pattern against a
store slice: settings, lobby prefs, accordion-open sections,
hand-local UI state that's been lifted. Selectors are still the right
choice for plain *reads* (rendered values); the live-read rule is
specifically about the write path.

## Orientation: use `matchMedia`, not `width > height`

Deriving `isLandscape` from `useWindowDimensions().width > height` on
web is a soft-keyboard hazard. Android Chrome shrinks
`window.innerHeight` when the soft keyboard opens, which can flip the
comparison mid-tap on phone-class viewports. Any subtree conditionally
rendered on that boolean unmounts — taking a focused `TextInput` (and
the keyboard) with it.

Use the shared `useIsLandscape` hook in
`apps/client/src/ui/useOrientation.ts` instead, which reads
`matchMedia('(orientation: landscape)')` on web and falls back to
`width > height` on native (where `useWindowDimensions` reflects the
stable layout viewport and matchMedia isn't available). PR #389 hit
this in `MobileLobby` (the home lobby) and the follow-up extended it
to the waiting room. In `LobbyGlassView`, `useStableViewportHeight` keeps
the rules field mounted through height-only resizes. The same rule applies
to any *other* dimension-derived boolean that gates which subtree
mounts — phone-vs-tablet width gates can flip the same way if the
short edge is near the breakpoint and the keyboard opens.

## Animation primitives

- The `FlipBag` context (`apps/client/src/ui/FlipBag.tsx`) does most of
  the heavy lifting for tile movement (wall → hand on draw, discard →
  meld on claim, between-hand re-deal). Wrap a tile in `<FlipView
  flipId="...">` and the context records its rect on layout, then
  springs from the previous rect on the next layout pass — layoutId-
  style FLIP without a `framer-motion` / `react-native-reanimated`
  dependency (both stripped in the Expo migration). Don't reach for
  absolute positioning + manual interpolation unless `FlipView` can't
  express the motion.
- Pulses / halos use scale + opacity overlays (transform/opacity only, no
  box-shadow keyframes) so the compositor can run them without per-frame
  paint. See `WallEdge.tsx`'s next-draw halo (`Animated.loop` with
  scale + opacity) for the canonical pattern.
- The `useGame.shuffling` flag flips `Tile.tsx` to a slower spring during
  the between-hand dispense — don't shorten the spring, that's a deliberate
  readability choice.

## Tests + e2e are load-bearing for `data-testid`s

- `data-testid="own-hand-tile"` on the user's hand tiles and
  `data-testid="wall-draw-next"` on the pulsing draw cue are exercised by
  `apps/client/e2e/solo-match.spec.ts`. Refactors that change Hand or Wall
  must keep these testIds on the live click-target.
- Client unit tests use jsdom, except the folders of plain logic that
  `apps/client/vitest.config.ts` runs in Node. A test there that needs the DOM
  begins with `// @vitest-environment jsdom`.
- `pnpm test` covers engine, protocol, bots, match-session, server, and
  client unit tests; `packages/match-session/test/MatchSession.test.ts`
  and `stress.test.ts` guard snapshot/restore round-trips, host gates,
  adversarial security/reconnect bursts, and spectator transitions.
  `apps/client/src/ui/ariaChecked.test.ts` ensures every RN Web
  `switch`/`checkbox`/`radio` passes direct `aria-checked`,
  `apps/client/src/ui/tutorial/lessons/other-moves.test.ts` plays every
  guided lesson with every move the player could make instead and fails where
  the card asks for something out of reach (a step that waits for a claim names
  it in `claim`; a discard the lesson can't survive is refused by
  `onlyDiscard`),
  `apps/client/src/docs-links.test.ts` verifies relative markdown links
  and concrete inline paths in top-level docs exist on disk, and
  `biome.json` enforces `noExplicitAny: "error"`.
- Wave 4–10 UI surfaces are covered by `apps/client/e2e/wave45-features.spec.ts`
  (Lobby Settings i18n/terminology/tileAssist persistence, Personal Stats
  modal, `/replays` search & filter chips — `shard-1`),
  `apps/client/e2e/wave6-features.spec.ts` (`/puzzle` Best Discard / Find
  Waits grading, Replay Review + "Guess my move", Extended HK Yaku toggle
  — `shard-2`), `apps/client/e2e/wave78-features.spec.ts` (`/puzzle`
  Claim-or-Pass mode, one-tap HK Rule Presets + Solo `CoachingHintBar`,
  replay heatmap + 4-seat accuracy + Community tab — `shard-3`),
  `apps/client/e2e/wave910-features.spec.ts` (`/puzzle` 5-category Skill
  Drills, Replay Opening-Hand Efficiency, desktop `ShortcutsModal` `?` &
  `H` hotkey — `shard-2`), `apps/client/e2e/wave13-features.spec.ts` (3D
  tutorial `phone-small` `TurnChip` suppression & `phone-landscape`
  tight-card fit — `shard-1`), `apps/client/e2e/wave1415-features.spec.ts`
  (Replay Discard Danger Heatmap, Yaku Coaching Targets, `/learn` & `/tiles`
  `zh-HK` i18n — `shard-2`), `apps/client/e2e/wave16-features.spec.ts`
  (Multi-Hand Replay Match Breakdown & Desktop Tutorial Soft Keep-Outs —
  `shard-3`), `apps/client/e2e/wave34-features.spec.ts` (`zh-HK` Cantonese
  default + explicit override persistence, active-match leave confirmation —
  `shard-2`), `apps/client/e2e/wave35-features.spec.ts` (`<700px` landscape
  single-row classic 14-tile hand fit & 3D tutorial post-restart card settle —
  `shard-2`), `apps/client/e2e/wave36-features.spec.ts` (Stay clears stale
  `?join=`/`?spectate=` while preserving safe params so Resume match works,
  plus confirm-leave guards across all web lobby entry points — `shard-2`),
  `apps/client/e2e/wave37-38-features.spec.ts` (`FullscreenPrompt` utility-route
  suppression, `/match` `spectate` address switch reconnect, unified Replay
  Review consistency across seats/report card/highlights, and `lazy3D` chunk
  failure fallback + recovery — `shard-2`),
  `apps/client/e2e/wave39-42-features.spec.ts` (`#hash`-relocated invite URL
  confirm-leave/Stay/Resume `#683`, `/calculator` `+ <tile>` Hand Structure &
  `/tiles` pocket print CSS unmount cleanup `#685`, `/puzzle?drill=defense-folding`
  defense-first comparison `#685`, and Classic desktop/mobile `ResultPanel`
  `inert` focus containment `#669` — `shard-2`),
  `apps/client/e2e/wave43-44-features.spec.ts` (`/calculator` situational
  toggle mutual exclusion, opening-win meld lock/removal & `zh-HK` notation
  errors `#689`, `/puzzle?drill=flush-building` 3-faan badge & `min=3` link
  plus `/learn` `course-title` heading & persistent `course-feedback-region`
  `#696`, `/replays` play-from-end rewind on Play/Space & `zh-HK` Cantonese
  `ClaimComparisonCard` labels `#697` — `shard-2`),
  `apps/client/e2e/wave45-46-features.spec.ts` (`/puzzle` top-candidate live
  ukeire & `zh-HK` `3 番` `ClaimComparisonCard` `#700`, `/match`
  `<TutorialOverlay>` route guard over `/calculator` `#702`, `zh-HK` `上碰槓` /
  `確認重設` copy & EN `seatBadge` full wind names on 3D table `#704`, and
  `RulePanel` decimal timeout rounding `10.1234 → 10123 ms` `#706` —
  `shard-1`),
  and `apps/client/e2e/hermetic-lobby-summary.spec.ts` (default
  external worker route stubs, LIFO overrides & local bypass — `shard-1`). Lighthouse CI checks the routes listed in
  `apps/client/lighthouserc.json`. `.github/dependabot.yml` guards Expo
  SDK 54 compatibility by ignoring major bumps of Expo/React/Babel
  packages, and minor bumps of those the SDK pins to a minor version.
  `apps/client/src/ci.test.ts` covers that list, the `ci-ok` gate and the
  retirement of Android build and release workflows.

- **Archived native LAN server (`expo-lan-server`)**. The web build can join a LAN host.
  Android `LanServerModule.kt`
  uses Android 14+ (API 34+) `serviceInfo.hostAddresses` with IPv4-first /
  bracketed scope-stripped IPv6 mDNS resolution (filtering cellular/VPN IPs),
  enforces `wsPath`, avoids head-of-line blocking and concurrency races
  (`#670`, `#677`), caps inbound WebSocket frames at 64 KiB
  (`MAX_WS_MESSAGE_BYTES`), enforces an atomic 32-socket cap
  (`MAX_LAN_SOCKETS`) with paired `pingThreads` cleanup, and throws
  `Exceptions.ReactContextLost()` if `appContext.reactContext` is null; iOS
  availability is gated unavailable (`LanServerModule.swift`, `#677`).

- **Waves 39–42 operational notes** (`#668`–`#674`, `#676`–`#678`,
  `#680`–`#681`, `#683`–`#685`): cloud replay uploads enforce stricter
  validation + faan/hands clamps (`#668`); Classic shells wrap the background
  table in `inert` + `aria-hidden="true"` while `ResultPanel` is open (`#669`);
  Three.js disposes PMREM/`HeroScene` GPU resources, pauses on context loss,
  and avoids skin-toggle rebuilds (`#671`); `transport.ts`/`transport-context.tsx`
  eliminate close races, leaked heartbeats, and `ROOM_EXPIRED` LAN leaks
  (`#672`); `sw.js` avoids partial-cache eviction (`#673`, `#681`); client
  replay decoding uses single-pass validation with hardened storage/recorder
  integrity (`#674`); `ShuffleOverlay`/audio guard against freezes and Web/Native
  failures (`#676`); `MatchSession`/`MatchRoom` harden grace predicates, lobby
  sync, D1 snapshots, DO storage, and `/parties` routing (`#678`); engine/bots
  fix claim/discard visibility accounting, dense-flush DFS performance,
  `highlights.ts` blunder retention, and backwards CCW danger scanning (`#680`);
  `STATS_DB` parity & tightened Android smoke CI paths (`#681`); `invite-url.ts`
  parses/strips Expo Router `#hash`-relocated `?join=`/`?spectate=` params plus
  `quickMatch` race/i18n and corrupted-locale guards (`#683`); tutorial resets
  `cancelledRef` and wraps `CompletionPrompt` in a modal (`#684`); `/puzzle`
  keeps defense-first comparison reasons + midnight rollover buffer,
  `/calculator` includes `+ <tile>` in Hand Structure, and `pocketPrint.web.ts`
  cleans up `#mahjong-pocket-card-print-styles` on unmount (`#685`).

- **Waves 43–44 operational notes** (`#687`–`#693`, `#695`–`#697`): server
  hardens `delta-v1` detection, upload rate limiting, and room-code dedup
  (`#687`); `MatchSession`/`MatchRoom` prevent hibernation hybrid zombie seats,
  stale `botActionDeadline`, and ghost lobbies (`#688`); `/calculator` enforces
  situational mutual exclusion, meld-locks/clears opening blessings, makes meld
  chips removable, aligns tenpai grade parity, and localizes notation errors
  (`#689`); `decomposition.test.ts` warms flush shapes and relaxes CI timing
  (`#690`); `game-logic` resets casual `faanMax`, emits exposed gang events,
  enforces rob deadline, bounds highlights, and fixes report-card kong tenpai
  (`#691`); `bots` fix planner, kong-trap, claim correctness, and hot-path
  perf (`#692`); client recovers reconnect stats, passes desktop
  `turnCountdown`, and localizes `MeldStrip` (`#693`); replay library/player
  harden legacy imports, delete/export parity, `shouldRegisterReplayFixtureHatch`
  gating, share downloads, and saved filter (`#695`); `CourseScreen` preserves
  the active-match URL via `matchUrlFor`, exposes `heading` on `course-title`
  and persistent `course-feedback-region`, `/puzzle?drill=flush-building` shows
  the 3-faan minimum badge and links `min=3` to `/calculator`, and `sw.js` /
  `build-sw.mjs` precache `/manifest.webmanifest` and `/icons/` (`#696`);
  replays share `ReplayAnalysisContext`, localize `ClaimComparisonCard`
  reasons/Cantonese labels, fix multi-wind chapters, and rewind from the last
  frame to frame 0 on Play/Space (`#697`).

- **Waves 45–46 operational notes** (`#699`–`#704`, `#706`–`#707`):
  `solo-persist.ts` hardens solo snapshot validation, quota rollback, and live
  resume sync via `subscribeSoloSnapshot` (`#699`); `/puzzle` populates full
  discard-candidate live ukeire, removes double-localization in
  `ClaimChallenge` (preserving `3 番`), and fixes westward streak &
  submit/midnight rollover bugs (`#700`); route switching
  (`isSameActiveMatchTarget`), lesson replay, reconnect, solo guards, LAN host
  cleanup, and `drawAnimation` are hardened (`#701`); `<TutorialOverlay>`
  adds production bot pacing, `/match` route guarding (keeping `_stub`
  exempt), and `ActiveStep` Escape/Tab containment, and `ResultPanel` hides
  the calculator win bridge during active lessons (`#702`); Three.js fixes
  portrait safe-area overlap, resize badge leaks, gang replacement highlight,
  drag bugs, and 3D lobby open seats (`#703`); EN `seatBadge` spells out full
  wind names, `zh-HK` aligns HK/Cantonese copy (`上碰槓`, `確認重設`), and
  `replay/headers.ts` splits out of `storage.ts` (`#704`); `fetchLobbyList`
  adds abort/timeout + `lobbySummarySchema` validation, `BrowseLobbyModal` &
  `stats-dashboard.ts` guard fetch races, and `RulePanel` rounds
  `turnTimeoutMs` to integer ms (`#706`); `SceneHost` guards pre-first-frame
  resize renders & cleans up `build()` throws while `ReplayTable3D`/
  `replay/layout.ts` match phone replay seam tuning (`#707`).

## Three.js render layer (`apps/client/src/three/`)

ARCHITECTURE.md is the contract: folder-per-subsystem, perf budget,
CC0-only asset policy, verifier rules. Operational notes:

- **Renderer switch**: `resolveRenderer(settings.renderer)` in
  `src/three/renderer.ts`. Precedence: `__MAHJONG_TEST_RENDERER__`
  global > `?renderer=classic|3d` query > persisted setting > auto
  (3D on web with WebGL2, 2D elsewhere). The stored `classic` value
  names the 2D view. Both views use the same styling. The legacy
  Playwright suite pins `classic` through `e2e/_helpers.ts` (the
  fixture wraps `browser.newContext` and installs external non-localhost
  worker route stubs on `context` via `hermeticTest` with a `WeakSet`
  double-install guard, so every spec must import `test` — or `hermeticTest`
  for 3D/unpinned specs — from `./_helpers`, never from `@playwright/test`).
  New 3D specs are `e2e/three-*.spec.ts` and pin `'3d'` themselves.
- **Platform split**: consumers import from `src/three/entry` (native
  stub exporting `null`s) — Metro picks `entry.web.tsx` on web. Always
  null-check the exports. Nothing under `src/three/` other than
  `renderer.ts` and `entry.tsx` may be imported by universal code.
- **Evidence rule**: no visual claim without a screenshot from
  `node scripts/shot.mjs --state <name> --viewport
  phone|phone-tall|phone-small|phone-landscape|desktop --renderer
  3d|classic [--dist dist-x] [--label run]` (writes PNG + JSON with
  console/page errors, `__MAHJONG_PERF__`, budget verdict to
  `apps/client/shots/<label>/`). Recipes live in
  `scripts/shot-states.mjs`; add a recipe rather than hand-driving. The
  tool needs an export first (`npx expo export --platform web
  [--output-dir dist-x]`, ~35 s). It runs on SwiftShader — gate on draw
  calls / triangles / programs / JS frame time, not fps.
- **Deep 3D geometry, camera, parallax, carving & critic notes**: see
  [`apps/client/src/three/NOTES.md`](apps/client/src/three/NOTES.md) —
  read it before changing anything in `apps/client/src/three/` (phone
  viewports, river zoom, pinwheel walls, projection-sized seams, menu
  hero scroll invariants, carved glyph relief, shot tooling under load).
