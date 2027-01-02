# Modern Mahjong

Play Hong Kong mahjong in a desktop or mobile browser. Practice against bots, play online with friends, or install the web app for offline solo play.

Read the [web playtest and polish review](./docs/WEB-POLISH.md) for the score, test hands and design decisions.

The game runs at <https://mahjong.robertj.in> (hosted on Cloudflare Pages with a Cloudflare Workers backend). See the design plan in [`docs/PLAN.md`](./docs/PLAN.md) (historical reference, before Expo Router + Metro replaced Vite + Capacitor), the deployment guide in [`docs/DEPLOY.md`](./docs/DEPLOY.md), and the live roadmap in [`TODO.md`](./TODO.md).

Under **Settings → Table view**, choose **2D** for a lighter table or **3D** for a perspective view. **Auto** uses 3D when WebGL2 is available. Both views share the same waiting room, menus, results and replay controls. Previous Classic preferences still open in 2D.

## Layout

```
packages/
  game-logic/     # Pure TS engine: tiles, state, shanten (fast Uint8Array table
                  # + sevenPairsShanten/thirteenOrphansShanten), modular scoring
                  # (`scoring-{patterns,core,tenpai}.ts`, HK exponential payouts,
                  # faanMax cap, 全帶么, opt-in extendedYaku: 三暗刻/一條龍/全求人/
                  # 無字, multi-hand wind progression), named RULE_PRESETS, claims,
                  # tenpaiWaitBreakdown, classifyWaitShape (兩面/嵌張/邊張/雙碰/
                  # 單釣/多面/七對子/十三幺), interactive coaching
                  # (getTurnCoachingHint + gradeTenpaiHand tenpai quality grader
                  # in `coaching.ts` + suggestYakuTargets), replay decision
                  # analysis + multi-hand analyzer (`analyzeMatchFrames` +
                  # shared `ReplayAnalysisContext` / `createReplayAnalysisContext`
                  # unifying review, report card, and highlights) +
                  # heatmap + 4-seat comparison + discard danger heatmap
                  # (`computeDiscardDangerMap` / `assessTileDanger` /
                  # `summarizeFrameDanger` / fog-of-war safe
                  # `estimateOpponentThreat`) + hand-efficiency simulator
                  # (analyzeDiscardDecision / analyzeClaimDecision /
                  # compareDiscardCandidates / fog-of-war safe
                  # `compareClaimDecision` side-by-side claim comparator /
                  # 4-pillar `buildPlayerReportCard` & drill recommender
                  # (`report-card.ts`) / auto-detected `extractMatchHighlights`
                  # clutch moment extractor (`highlights.ts`) /
                  # fog-of-war safe `simulateDiscardOutcome` next-draw
                  # probability simulator / buildDecisionHeatmap / compareSeatAccuracy /
                  # evaluateHandEfficiency), compact hand notation
                  # (`parseHandNotation` with `+ <tile>` suffix /
                  # `formatHandNotation` / `normalizeHandNotation`), custom hand
                  # scoring sandbox (`evaluateCustomHand` & one-tile swap suggester
                  # `suggestHandUpgrades` in `sandbox.ts`), winning-hand pattern
                  # decomposition & shanten structure explainer
                  # (`decomposeWinningHand` — cross-validated across all 33
                  # `SCORING_RULES` examples — & `describeHandStructure` in
                  # `decomposition.ts`), searchable 33-rule HK scoring catalog
                  # (`searchScoringRules` & O(1) runtime `findScoringRule` in
                  # `scoring-catalog.ts`), 40-hand multi-rule XState/scoring/
                  # decomposition fuzz (`wave22-multi-rule-fuzz.test.ts`), rare
                  # situational/9-way/13-way/4-kong invariants
                  # (`situational-edge.test.ts`), lossless frame-delta replay codec (`encodeFrameDeltas` /
                  # `decodeFrameDeltas` / single-pass non-throwing
                  # `validateCompactFrameStream` in `replay-codec.ts`,
                  # 15×–40× byte savings), dominant-memoized flush DFS in
                  # `decomposition.ts`, claim/discard tile-accounting fixes
                  # across `analysis.ts`/`heuristic.ts`/`coaching.ts`,
                  # (`extractMatchHighlights` clutch moment extractor in
                  # `highlights.ts`, blunder-retaining & bounded) +
                  # tactical puzzles &
                  # skill drills (generateTacticalPuzzle incl. claim-or-pass with
                  # exposed-`gang` scenario, `generatePatternQuiz` scoring quizzes,
                  # 365-day diversity audit, `PuzzleDifficulty` tiers &
                  # `tacticalTag` metadata, DRILL_CATEGORIES, full top-candidate
                  # discard ukeire), deterministic `reduce(state, action,
                  # nowMs?)` (enforcing `!state.drewThisTurn` guard so post-claim
                  # concealed/promoted kong requires drawing first, casual
                  # `faanMax` reset, exposed gang event & rob deadline). Driven by a
                  # state-scoped XState v5 machine — see `docs/state-diagram.md`.
  protocol/       # Shared client ↔ server message types, `PROTOCOL_VERSION`,
                  # structured `matchSummary`, `extendedYaku` wire sync, in-room
                  # `resetMatch`, host `transferHost`/`kickSeat`, enriched
                  # `lobbySummarySchema`, `lobbyRoomPreviewResponseSchema` &
                  # `normalizeMatchCode`, `REPLAY_MAX_BYTES = 512 KiB`,
                  # `cloudReplayListResponseSchema` (`totalCount`/`hasMore`),
                  # `CLOUD_REPLAY_SORTS` (`recent`/`views`/`faan`),
                  # `cloudReplayMetaResponseSchema`,
                  # `cloudReplayDeleteResponseSchema` (optional `deleteToken`), &
                  # compact `delta-v1` replay upload schema (hardened
                  # validation & faan/hands clamps, `encoding`,
                  # `summary`, `compactFrames`), strict zod schemas
                  # (`clientMessageSchema`, `serverMessageSchema`) & bidirectional
                  # compile-time type-parity audit (`protocol.test.ts`)
  bots/           # AI strategies (simple / heuristic / rules-aware strong /
                  # easy, & the passive stand-in for absent players) reading only
                  # `PublicPlayerView`; shapes that reach `faanMin` (`plans.ts`),
                  # which `strongBot` weighs by chance to win, payout & danger
                  # (`outlook.ts`, `opponents.ts` with `detectFlushTell` unified
                  # with `danger.ts`); concealed/added kong tenpai
                  # preservation & `搶槓` safety; planner, kong-trap, claim
                  # correctness & hot-path perf fixes; same-deal duels that keep the
                  # 4 levels in order & a 16-hand 4-wind (`一雀`) match
  match-session/  # Shared engine session wrapper (server DO + solo/LAN host);
                  # owns versioned snapshot/restore (`snapshotVersion: 1`), seat
                  # auth, host `transferHost`/`kickSeat` (with kick-token revocation),
                  # clean spectator↔seat transitions, live spectator rewind ring
                  # buffer (`recentFrames`, max 24 projected frames), `resetMatch`
                  # rematches, structured `getDiagnostics()`, hidden-info state
                  # projection (single-projection multi-spectator fanout verified
                  # by the 20-spectator fanout test in `stress.test.ts`), claim
                  # soft-floor enforcement under stand-in/early alarms, alarm
                  # clock-skew, stale `botActionDeadline`, zombie-seat &
                  # post-hibernation idempotency,
                  # reconnect grace, `serverMessageSchema` contract,
                  # cross-package replay analysis fidelity
                  # (`replay-fidelity.test.ts`) & adversarial stress tests
apps/
  server/         # partyserver Worker (online matches + 30-min abandoned-room
                  # DO TTL cleanup + authoritative single-slot hibernation alarm
                  # reconciliation, serialized async I/O (`ioQueue` + in-flight
                  # dedup keys), `MAX_ROOM_CONNECTIONS = 64` WS cap & persisted
                  # D1 recorded keys in `MatchRoom.ts` +
                  # bounded per-socket rate-limit hygiene +
                  # in-memory `MatchRoom.getRoomMetrics()` operational counters +
                  # structured `MatchSession.getDiagnostics()` lifecycle logs,
                  # authoritative match-complete D1 telemetry, hardened
                  # grace/lobby sync/D1 snapshots/DO storage & `/parties`
                  # routing (`MatchRoom.ts`, `index.ts`), `STATS_DB`
                  # parity (`stats.ts`), unified `http.ts`
                  # security/CORS/`X-Request-Id`/URL-normalization & malformed
                  # percent-encoding middleware, bounded-memory
                  # `SlidingWindowLimiter`, rate-limited `/parties/match-room/:code`
                  # (`120/min` per IP), filtered/rate-limited `GET`/`HEAD /lobbies`
                  # (with conditional `ETag`/`304`, chunked `<=128`-key DO stale-room pruning & `alarm()`
                  # cleanup in `LobbyRegistry.ts`), `GET`/`HEAD /lobbies/summary`,
                  # & `GET`/`HEAD /lobbies/:code` single-room preview endpoint,
                  # hardened `POST/GET/HEAD/DELETE /replays` (with batched
                  # `totalCount`/`hasMore` pagination, SHA-256 `X-Delete-Token`
                  # deletion via `0004_replay_delete_token.sql`, +
                  # `GET`/`HEAD /replays/:id/raw`
                  # download with `Content-Disposition`, `X-Replay-Encoding`,
                  # & `ETag`/`304`, + lightweight `GET`/`HEAD /replays/:id/meta`
                  # zero-payload metadata route preferring materialized `0006`
                  # columns) with
                  # `?mode=`/`?minFaan=`/`?q=`/`?sort=recent|views|faan` filters (with SQL
                  # `COALESCE` parity across `full` & `delta-v1` envelopes up to
                  # `512 KiB` + server-side `validateCompactFrameStream` upload
                  # guard), 120/min per-IP replay read rate limiting, deleted-
                  # replay stale-`304` checks, prefix-matched `delta-v1` encoding
                  # queries, hardened `delta-v1` detection & upload limiter,
                  # room-code dedup, 15s SHA-256 double-click upload dedup, view dedup,
                  # `REPLAY_MAX_FRAMES = 2_000`, prototype-pollution
                  # check & ETag/`304`, `GET`/`HEAD /health` (with
                  # `lobbiesConfigured` & rate-limited `?check=db` live D1 +
                  # `0001`–`0006` `migrations` readiness probe + informational
                  # `handsMatchIdIndex` from `0007_hands_match_id_index.sql` and
                  # `funnelTable` from `0008_funnel.sql`),
                  # edge-cached `GET`/`HEAD /stats/summary` +
                  # replay metrics (`totalReplayBytes`, `deltaReplays`,
                  # `replaysLast7d` & `avgReplayBytes` telemetry) +
                  # `pruneOldStats` / daily cron (`wrangler.toml` `17 4 * * *`)
                  # Worker `scheduled()` retention pruning +
                  # Worker fault-injection & malformed-POST hardening
                  # matrix (`error-resilience.test.ts`) + full-Worker E2E
                  # integration (`worker-e2e.test.ts`) + real Cloudflare `workerd`
                  # runtime parity suite (`runtime.test.ts`: unmigrated +
                  # `0001`–`0006` D1, `/lobbies*`, WS redaction, replay CRUD) +
                  # SQL migration parity & 500-room stress suites +
                  # `[observability]`)
  client/         # Expo Router + Metro offline PWA — one codebase for web
                  # (lazy-loaded Three.js 3D default incl. 3D spectators + 2D
                  # fallback via react-native-web, `manifest.webmanifest` +
                  # `sw.js` precaching `/manifest.webmanifest` & `/icons/`,
                  # full 3-locale i18n `en`/`zh-HK`/`zh-Hans` incl. `/learn` &
                  # `/tiles` + Cantonese/Mandarin terms (`zh-HK` defaults to
                  # Cantonese unless explicitly overridden), opt-in high-contrast
                  # corner-index `tileAssist`, active-match leave confirmation
                  # (`useConfirmLeaveMatch` + `ConfirmLeaveMatchModal` across all
                  # lobby entry points, clearing stale `?join=`/`?spectate=`
                  # incl. `#hash`-relocated invite params via `invite-url.ts` on
                  # Stay), 2D `ResultPanel` `inert` focus containment,
                  # `ShuffleOverlay`/audio resilience, transport close/heartbeat
                  # cleanup, `quickMatch` race & corrupted-locale guards,
                  # reconnect stats recovery, desktop `turnCountdown`, localized
                  # `MeldStrip`, hardened solo snapshot validation / quota rollback
                  # / live resume sync (`solo-persist.ts`), `fetchLobbyList`
                  # abort/timeout + `lobbySummarySchema` validation, integer
                  # `RulePanel` `turnTimeoutMs` rounding, `/match`
                  # `<TutorialOverlay>` route guard & `ActiveStep` Tab/Escape
                  # containment, spelled-out EN `seatBadge` winds, aligned
                  # `zh-HK` copy (`上碰槓`, `確認重設`), split `replay/headers.ts`,
                  # `/stats` summary fetch-race abort guard,
                  # tutorial `cancelledRef`/modal `CompletionPrompt` &
                  # dead-wall kong guard, single-row `<700px` landscape
                  # 2D 14-tile hand fit (`handFit.ts`), post-restart
                  # tutorial card-shift guard (`src/ui/tutorial/session.ts`),
                  # hermetic Playwright worker stubs (`e2e/_helpers.ts`),
                  # retryable `lazy3D` chunk loading + `Lazy3DErrorBoundary`
                  # fallbacks (`src/three/entry.web.tsx`), native WAV SFX
                  # fallbacks (`src/sound.ts`), `FullscreenPrompt` suppression
                  # on utility routes (`/learn`, `/tiles`, `/calculator`,
                  # `/puzzle`), repo-wide `aria-checked` guard &
                  # modal focus restoration). Maintained as web/PWA only
                  # (Android distribution is retired).
                  # Routes: `/` (lobby + Quick Match + live online activity pill
                  # + live `GET /lobbies/:code` invite room preview pill
                  # + filtered lobby browser + invite links/QR), `/match` (normalized
                  # `spectate` route address key so `?code=` ↔ `?code=&spectate=1`
                  # reconnects cleanly, one-tap
                  # rule presets, host moderation controls, opt-in solo
                  # `CoachingHintBar` with yaku path targets, Tenpai Quality Grade
                  # chip & `H` hotkey, desktop `ShortcutsModal` via `?`, live
                  # Tenpai Faan Preview + wait-shape & Tenpai Quality Grade
                  # badges + dead/min-faan callouts, live Spectator DVR rewind controls, Match-End Podium +
                  # in-room Rematch + decomposed winning-hand grouping,
                  # tap-to-expand scoring explanations (`scoreRuleTooltip.ts`) &
                  # `"Open in Calculator"` win bridge in `ResultPanel` +
                  # searchable `ScoringRulesSheet`), `/puzzle` (jade-felt table
                  # staging + 4-challenge daily progress hero, 4/4 Daily Sweep
                  # sharing, difficulty/tactical badges, `?drill=`/`?mode=` deep
                  # links + Best Discard /
                  # Find Waits / Claim-or-Pass / `"Score the Hand!"` faan quiz /
                  # 5-category Skill Drills + side-by-side `"Why was optimal
                  # better?"` discard & claim comparisons +
                  # `/puzzle?drill=flush-building` 3-faan minimum badge & `min=3`
                  # Calculator bridge + `"Explore in Calculator"`
                  # bridge + streaks + accurate top-candidate live ukeire &
                  # single-pass `zh-HK` `ClaimComparisonCard` localization), `/calculator` (zero-3D interactive HK Mahjong Hand
                  # Calculator & scoring sandbox with presets, visual winning-hand
                  # decomposition & shanten hand structure breakdown, Tenpai
                  # Quality Grade badge, 1-tile hand upgrade swaps, situational
                  # win mutual exclusion, meld-locked opening blessings, removable
                  # meld chips, localized notation errors, interactive
                  # next-draw probability & what-if discard explorer, shareable
                  # `/calculator?h=...` deep links with `+ <tile>` & situational
                  # param support, compact notation & 34-tile palette), `/learn`
                  # (3-locale beginner course preserving active-match URL via
                  # `matchUrlFor`, `heading` role on `course-title`, persistent
                  # `course-feedback-region` live region, & `"What's Next"` bridge to
                  # `/puzzle` & `/calculator`), `/tiles` (pocket tile guide with
                  # mount-scoped print CSS cleanup + searchable
                  # HK scoring patterns reference), `/replays`
                  # (Local + Community shared replays browser with Mode & Min-Faan
                  # filter chips, total count indicator, `"Load more"` pagination,
                  # & uploader `"Unshare"` delete-token flow + hardened legacy
                  # imports, delete/export parity, `shouldRegisterReplayFixtureHatch`
                  # gating, saved filter, play-from-end rewind, localized
                  # Cantonese `ClaimComparisonCard`, & multi-wind chapters +
                  # lossless `delta-v1` compact cloud replay
                  # uploads/downloads + one-tap local/cloud `.json` export &
                  # file import (`full` & `delta-v1`) + interactive Replay Review with 4-pillar
                  # `PlayerReportCardView` & `/puzzle?drill=` recommendation + side-by-side discard
                  # & claim comparisons + `"Open in Calculator"` bridge + multi-hand match
                  # breakdown + opt-in Discard Danger Heatmap &
                  # opponent tenpai pressure meters + opening-hand
                  # efficiency + timeline heatmap + 4-seat accuracy). Plus a
                  # Personal Stats modal in the lobby (outcome breakdown
                  # bar, Yaku Mastery progress/tier filters, tap-to-expand rule
                  # explanations & 2-step reset).
  client/src/three/
                  # Web-only Three.js 3D render layer — see `ARCHITECTURE.md`
  client/modules/expo-lan-server/
                  # Local Expo Module for the LAN host's embedded
                  # HTTP+WS server (NanoHTTPD-WebSockets + HTTP `Range`/`206`
                  # static asset support, 64 KiB WS frame cap, atomic 32-socket
                  # cap, safe `reactContext`) + mDNS advertise/discover
                  # (NsdManager with Android 14+ `hostAddresses` IPv4-first /
                  # bracketed IPv6 resolution).
                  # Existing native source retained for reference after
                  # Android distribution retirement. The Android Kotlin
                  # module is complete, and iOS is an unavailable Swift
                  # skeleton that throws on `start()`.
```

## Quick start

```sh
pnpm install
pnpm check          # typecheck + lint + all unit tests (Node 22.13+ required)
pnpm build:all      # build packages + dry-run server bundle + export web client
pnpm test           # run all package, server, and client unit tests
pnpm -r typecheck   # type-check the whole workspace
pnpm lint           # biome check
```

Day-to-day client work:

```sh
pnpm --filter @mahjong/client start        # Metro dev server
pnpm --filter @mahjong/client web          # web-only dev (browser at :8081)
pnpm --filter @mahjong/client export-web   # static web bundle + its offline worker into apps/client/dist/
pnpm --filter @mahjong/client e2e          # Playwright (against the static bundle)
```

For the online server: `pnpm --filter @mahjong/server dev` (`wrangler dev` on `:8787`). The client picks up `EXPO_PUBLIC_SERVER_URL` if set and falls back to `localhost:8787`.

## Playing on mobile

Open <https://mahjong.robertj.in> in a mobile browser or install the web app from the browser menu. The [Android APK](./docs/DEPLOY.md#android-apk) is retired. Existing installations no longer receive releases.

Hold your phone upright and choose **Left** or **Right** under **One-handed play** on the home screen or in Settings. This moves the main play buttons and the controls for each turn towards that thumb. The choice is saved. Choose **Off** to return to the usual layout. Lessons and landscape games keep their own controls.

Tap **Draw**. To choose a tile on the other side of your hand, tap the arrows or slide across them. Check the tile pictured on **Discard** before tapping it. Sliding only changes the selection. You can still tap tiles directly, and the usual discard confirmation setting applies to those taps.

If 3D graphics stop working, the browser can continue the same hand in 2D. You can also choose **2D** under **Settings → Table view** at any time.

## Sound credits

The tile, dice and shuffle recordings in `apps/client/assets/sounds` come from [みんなの創作支援サイトTスタ/T-STUDIO](https://tnosite.com/en/board-game_casino_mahjong_sound-effects/). The creator [permits use in games and retains the rights to the recordings](https://tnosite.com/en/agreement-4/). Please keep the credit with edited effects and link to the original source instead of distributing the recordings as a sound pack.

## Running tests

On Linux with CPUs 0 and 1 available, you can monitor a check with `node scripts/run-bounded.mjs --cpus 0,1 --max-rss-mb 2200 --telemetry /tmp/mahjong-check.json -- pnpm -r typecheck`. The runner samples each thread’s CPU affinity and counts memory once per process. It stops the command if it observes a thread outside the selected CPUs or total RSS above the limit. The report records the peak thread count and any offending thread. The default sampling interval is 100 ms, so a short spike can fall between samples.

Run the full checks before you push. CI runs them too, along with a server build and Lighthouse.

```sh
pnpm -r typecheck                  # tsc --noEmit across all packages
pnpm lint                          # biome check
pnpm test                          # vitest across packages, server, and client
pnpm --filter @mahjong/client export-web   # rebuild dist/ — required before e2e
pnpm --filter @mahjong/client e2e          # Playwright against the static bundle
```

Notes for anyone running this for the first time:

- **`pnpm test`** requires **Node 22.13+** for the server tests' built-in `node:sqlite`. It covers engine reducers, shanten, scoring, claim flows, the heuristic ranker, the bots, the protocol schemas, `MatchSession` snapshot/restore, server stats aggregation, Playwright shard validation, doc-link integrity (`apps/client/src/docs-links.test.ts`), and client unit tests. Run `pnpm -r --filter="./packages/*" test` as a faster inner loop while iterating on `packages/`.
- **E2e serves `apps/client/dist/`, not the dev server.** Playwright's `webServer` runs `npx serve dist`. If you skip `export-web` (or forget to rebuild after a code change) you'll be testing a stale bundle and may see confusing failures. Every CI browser shard exports its own bundle before Playwright. Do the same locally.
- **First-run Playwright setup**: `pnpm --filter @mahjong/client exec playwright install chromium` if you don't have the browser cached. After that, `pnpm --filter @mahjong/client e2e` runs the whole suite. To run a single spec, drop down to Playwright directly:
  ```sh
  pnpm --filter @mahjong/client exec playwright test e2e/discard-hint.spec.ts
  ```
- **Quick smoke run**: after `export-web`, this checks the main flows while you work.
  ```sh
  pnpm --filter @mahjong/client e2e e2e/playtest-audit.spec.ts e2e/quick-matchmaking.spec.ts
  ```
  It opens the home screen, puzzles, calculator, course, tile guide and replays at desktop and phone sizes, with accessibility checks. It also starts a solo match in 2D and 3D, opens the Chinese pages, and plays Quick Match against a local test server. It misses most of the lessons, claims, 3D layout and motion, reconnecting, offline play and LAN. Run the full suite before you push.
- **Graphics card on Linux**: set `PW_GPU=vulkan` to draw 3D on a GPU with working Vulkan drivers. WebGL2 must work in that browser. Unset it to return to the software drawing that CI uses.
  ```sh
  PW_GPU=vulkan pnpm --filter @mahjong/client e2e
  ```
- **Failure details**: a failed test leaves a screenshot. Playwright records a full trace only on the first retry, and local runs don't retry by default. Add `--trace retain-on-failure` to keep a trace of a local failure.
  ```sh
  pnpm --filter @mahjong/client e2e --trace retain-on-failure
  ```
- **Deterministic seeds for e2e**: specs that need a specific dice outcome (e.g. forcing the user to be dealer) inject a seed via `globalThis.__MAHJONG_TEST_SEED__` in a `page.addInitScript`. See `e2e/solo-match.spec.ts` and `e2e/discard-hint.spec.ts` for the pattern.
- **Engine state hatch**: `globalThis.__MAHJONG_TEST_GET_STATE__()` returns the live zustand store. Useful in specs when threading a `data-testid` through the component tree would be heavier than just reading the engine state.
- **Load-bearing test IDs**: `data-testid="own-hand-tile"`, `wall-draw-next`, and `hand-tile-recommended` are exercised by the e2e suite. Refactors to `Hand`, `Wall`, or `HandTile` need to keep these on the live click target — see `CLAUDE.md` for the full list.
- **Property tests**: `packages/game-logic/test/property.test.ts` and `invariants.test.ts` run random-action fast-check sequences against the XState reducer to guard against regressions. `fuzz-campaign.test.ts` is the long-running variant (`MAHJONG_FUZZ=1` env opt-in; defaults to 30 min split across three properties).

## Architecture

The same `@mahjong/game-logic` package is the single source of truth on both server and client. Clients send `Action` messages over a thin `Transport` interface (with exponential-backoff reconnection and heartbeat keepalives); the server validates payloads, verifies seat ownership, runs them through the engine, and broadcasts per-viewer projected state (hiding opponents' concealed hands, walls, and PRNG seed until resolution). All claim races (`chi`/`peng`/`gang`/`hu`) are resolved server-authoritatively in the room actor's single-threaded event loop.

The engine itself is a state-scoped XState v5 state machine (`packages/game-logic/src/machine.ts`) — `waiting` / `turn` / `awaitingClaims.{normal,robWindow}` / `resolved` — invoked via the stateless `transition()` API so `reduce(state, action, nowMs?) → {state, events}` stays pure, deterministic, and JSON-serializable. The committed Mermaid diagram in [`docs/state-diagram.md`](./docs/state-diagram.md) is auto-generated from the machine via `pnpm --filter @mahjong/game-logic diagram` and CI fails if it drifts from the source.

There are three transport flavours, sharing a `createWsTransport` core:

- **Online** — a `partyserver` Durable Object on Cloudflare Workers. Each match code maps 1:1 to a single-threaded DO actor.
- **Solo** — an in-process engine loop that seats three bots (strong / heuristic / simple / passive). No WebSocket, no server. Works offline when installed as a PWA.
- **LAN** — join an existing compatible host using its local address and match code. Browsers can create online matches and join LAN matches. The archived native host is documented in [expo-lan-server](./apps/client/modules/expo-lan-server/README.md).
