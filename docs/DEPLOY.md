# Deployment

This repo ships three deployable artifacts, all built by GitHub Actions
from `main`. The first two deploy once a commit's `ci` run has passed:

| Surface         | Where it runs                                | Tier needed                                            |
| --------------- | -------------------------------------------- | ------------------------------------------------------ |
| Client (web)    | Cloudflare Pages (`modern-mahjong`)          | Free                                                   |
| Server          | Cloudflare Workers + Durable Objects         | Workers Paid ($5/mo) — Durable Objects require this    |
| Client (Android) | Versioned production APK attached to a GitHub Release (+ workflow artifact) | Free |

> **Toolchain note.** The client runs on Expo Router + Metro
> (`expo export --platform web` writes `apps/client/dist/`); the
> previous Vite + Capacitor stack was retired in #80. The Android
> APK comes from `eas build --platform android --local` running on
> the GitHub Actions runner.

> **Heads-up.** The free Workers plan does *not* include Durable Objects. Because partyserver rooms are DOs, the server deploy needs **Workers Paid**. Pages and the Android APK both stay free.

## One-time setup

You'll do this once, in this order. The workflow at [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml) handles the actual deploys. The `ci` workflow calls it as its last job, and **Actions → deploy → Run workflow** starts it by hand without waiting for CI.

### 1. Cloudflare account

- Sign up at <https://dash.cloudflare.com>.
- Note your **Account ID** (sidebar of any zone, or in the URL after `dash.cloudflare.com/`).
- Subscribe to **Workers Paid** under "Workers & Pages → Plans" if you want the online server. (Skip if you'll only use LAN play.)

### 2. API token

- In the Cloudflare dashboard: **My Profile → API Tokens → Create Token**.
- Use the **"Edit Cloudflare Workers"** template.
- Add a second permission: **Account → Cloudflare Pages → Edit**.
- Copy the token — you only see it once.

### 3. GitHub secrets

In **GitHub → Settings → Secrets and variables → Actions → New repository secret**, add:

| Name                       | Value                                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CLOUDFLARE_API_TOKEN`     | The token from step 2.                                                                                                                                 |
| `CLOUDFLARE_ACCOUNT_ID`    | Your account ID from step 1.                                                                                                                           |
| `EXPO_PUBLIC_SERVER_URL`   | The deployed Worker's URL — fill in **after the first server deploy** (see below). Example: `https://modern-mahjong-server.your-subdomain.workers.dev`. Expo's runtime reads any env var prefixed with `EXPO_PUBLIC_*`. |
| `EXPO_TOKEN`               | Generated at `expo.dev → Account Settings → Access Tokens`. Authenticates `eas build --local` on the GitHub Actions runner. No EAS cloud usage; just identity for the CLI. Required for the `build-and-deploy` job in `react-native-cicd.yml` (and `android-lifecycle-smoke.yml`). |

### 4. First deploy

Push a code change to `main`. Once its `ci` run has passed, the `deploy` job will:

1. **Deploy the Worker first.** On success, look at the Action logs — wrangler prints the worker URL (e.g. `https://modern-mahjong-server.your-subdomain.workers.dev`).
2. **Deploy Pages second.** The `deploy-client` job runs `wrangler pages project create modern-mahjong` (idempotent — succeeds if the project already exists), runs `pnpm --filter @mahjong/client export-web` to produce `apps/client/dist/`, then deploys the bundle. The build picks up `EXPO_PUBLIC_SERVER_URL` if you've set it; otherwise it hard-fails the job.

If this is the *very* first deploy, `EXPO_PUBLIC_SERVER_URL` is still empty and the `deploy-client` job will **fail loudly** rather than silently bake `http://localhost:8787` into the production bundle. Fix it by adding the secret (step 3 above) and deploying again:

- **Actions → deploy → Run workflow** on `main`, or
- push another commit.

Subsequent deploys are fully automated. How they behave:

- `ci` runs on `main` wait for each other. If several commits land during one run, only the newest waits; it is tested and deployed with everything since the last green run.
- A commit that changes nothing production serves (docs, e2e specs, the Android workflows) doesn't deploy.
- Re-running the `ci` run of an older commit refuses to deploy, so it can't replace a newer one.
- To ship a commit without waiting, run the `deploy` workflow by hand. Cancel any older `ci` run on `main` first: when it passes, it deploys its own commit over yours.

## Production URL

The project root is **`https://modern-mahjong.pages.dev`** — that's the URL you bookmark and share. Each individual deploy *also* gets a unique hashed alias (e.g. `https://7b19a3.modern-mahjong.pages.dev`) for stable historical access; that's what wrangler logs at the end of `pages deploy`. Both are valid; the root URL just always reflects the *latest production* deploy.

A deploy lands on production iff the project's **Production branch** setting matches the `--branch=` argument we pass (`main`). Our CI creates the project with `--production-branch=main`, so this works out of the box for fresh setups.

**If your deploys are landing on hashed preview URLs but the root URL never updates**, the project's Production branch is probably set to something else (often `production`, the Cloudflare default if the project was created via the dashboard). Fix it once in the dashboard:

1. Cloudflare dashboard → **Workers & Pages → modern-mahjong → Settings → Builds & deployments**
2. **Production branch** → change to `main` → Save
3. Start **Actions → deploy → Run workflow**. This and later deploys will update `https://modern-mahjong.pages.dev`.

Alternative if you'd rather start clean: `wrangler pages project delete modern-mahjong` (run locally with the API token) and let CI recreate it on the next push — the auto-create call uses `--production-branch=main`.

## Preview deploys (any branch, production untouched)

[`.github/workflows/preview.yml`](../.github/workflows/preview.yml) is a
manual (`workflow_dispatch`) Pages deploy of whatever branch you run it
from. It reuses the `cloudflare` environment secrets and the production
Worker (`EXPO_PUBLIC_SERVER_URL`), but passes `--branch=<alias>` instead
of `main`, so the bundle lands on a **preview alias** and the production
URL never changes:

```
https://<alias>.modern-mahjong.pages.dev
```

- Run it from **Actions → preview → Run workflow**, pick the branch, and
  optionally type an alias (lower-case, digits, hyphens, ≤ 28 chars —
  Cloudflare's own sanitisation rule). Empty alias = the branch name
  sanitised the same way. `main` is refused.
- Re-running with the same alias replaces that preview; each run also
  keeps its own hashed `https://<hash>.modern-mahjong.pages.dev` URL.
- Only preview branches that leave `apps/server` and `packages/protocol`
  untouched — the preview client speaks to the *production* Worker.
- Previews are not garbage-collected automatically. Delete stale ones in
  the Pages dashboard (Deployments → ⋯ → Delete) or with
  `wrangler pages deployment delete`.

### Preview on a `mahjong.robertj.in` subdomain

Pages custom domains attach only to production, but a preview alias can
be fronted by a plain DNS record in the `robertj.in` zone (it is on
Cloudflare, so the CNAME is proxied and TLS is automatic):

1. Deploy the preview with a fixed alias, e.g. `3d`.
2. DNS → `robertj.in` → add **CNAME** `3d.mahjong` →
   `3d.modern-mahjong.pages.dev`, proxied.
3. Pages project → **Custom domains** → add `3d.mahjong.robertj.in`.
   Cloudflare sees the CNAME points at a preview alias and serves that
   alias on the custom hostname.

That is a dashboard / DNS-API action on the zone, not something the
repo's `CLOUDFLARE_API_TOKEN` (Workers + Pages scopes only) can do.

## Play statistics (D1) & Worker observability

The Worker records anonymous play stats and shared cloud replays into the
D1 database `modern-mahjong-stats` (binding `STATS` in
`apps/server/wrangler.toml`, [migrations](#d1-migrations) in
`apps/server/migrations/`). Clients
beacon `POST /stats/event` — one visit per player per day, plus hand
start / end and tutorial starts — and `MatchRoom` also emits authoritative
online hand records directly to D1 (deduplicated by deterministic hand
key). The Worker stamps country / region / city from `request.cf` (no IPs
stored). Client beacons are skipped under automation
(`navigator.webdriver`), Do-Not-Track / Global Privacy Control, and for
spectators.

Worker endpoints & observability:
- `GET /health` & `HEAD /health` — lightweight deploy-verification and
  uptime-monitor endpoint returning
  `{ ok: true, d1: boolean, statsConfigured: boolean, lobbiesConfigured: boolean, protocolVersion }`
  (zero-query instant by default; pass `?check=db` or `?check=1` for a
  per-IP rate-limited `30/60s` live D1 `SELECT 1` + read-only metadata
  probe via `sqlite_master` and `PRAGMA table_info(replays)`, returning
  `d1Healthy: true`, `d1LatencyMs`, and the additive `migrations`
  readiness object `{ statsTable, statsIndexes, replaysTable,
  deleteTokenColumn, replayIndexes, replayDedupColumn, allApplied }` on
  `200`, or `503` when D1 is unbound or fails; empty body on `HEAD`, with
  graceful `500`/`503` JSON fault-resilience guards verified across all
  top-level routes in `apps/server/test/error-resilience.test.ts`,
  `migrations.test.mjs`, and `worker-e2e.test.ts`).
- `GET /lobbies?faanMin=&hasOpenSeat=&phase=&matchLength=`,
  `GET`/`HEAD /lobbies/summary`, & `GET`/`HEAD /lobbies/:code` — live
  public lobby list, aggregate room/player/viewer counts, and single-room
  code preview (`LobbyRoomPreviewResponse` via `normalizeMatchCode`, `400`
  on invalid/malformed codes, `404` when absent/stale, `Cache-Control:
  public, max-age=3`) from the `LobbyRegistry` DO (500-room cap,
  chunked `<= 128`-key DO storage stale eviction, proactive `alarm()`
  cleanup & `getPruneStats()` telemetry verified by
  `apps/server/test/lobby-registry.test.ts`), with
  joinable-first sorting, enriched rule metadata (`matchLength`,
  `payoutMode`, `extendedYaku`, `viewers`), per-IP sliding-window rate
  limiting (`60/60s`, `429` + `Retry-After`), and short-lived edge caching
  (`Cache-Control: public, max-age=2` on unfiltered `/lobbies`, `max-age=5`
  on `/lobbies/summary`, `max-age=3` on `/lobbies/:code`).
- `POST /quick-match` — matches into an open public waiting lobby
  (optionally filtered by `faanMin`) or allocates a collision-checked
  fresh 5-char match code (`{ matchCode, created }`). Protected by
  per-IP sliding-window rate limiting (returns `429` + `Retry-After` on
  burst abuse; same limiter guards `POST /stats/event`).
- `POST /replays` /
  `GET /replays?q=&mode=&minFaan=&sort=recent|views|faan&offset=&limit=` /
  `GET`, `HEAD` & `DELETE /replays/:id` / `GET` & `HEAD /replays/:id/meta` /
  `GET` & `HEAD /replays/:id/raw`
  — cloud replay share links stored in D1 (512 KiB streaming
  cap supporting both legacy `full` and compact `delta-v1` envelopes with
  optional `summary` / `compactFrames` (strictly validated server-side via
  `validateCompactFrameStream`; the client gzips the frames of a match too long
  for that, `{ v: 2, gz }`, and they are stored unread) and D1 SQL
  `COALESCE` metadata extraction, `REPLAY_MAX_FRAMES = 2_000` and recursive
  prototype-pollution rejection, 24-byte URL-safe `deleteToken` issued once on
  `201` with `SHA-256(deleteToken)` stored in `delete_token_hash` (never leaked on
  `200` dedup hits), authenticated
  `DELETE /replays/:id` via `X-Delete-Token` header with constant-time
  hash check (`401`/`403`/`404`/`429`/`503`) and dedup cache eviction,
  15 s double-click upload deduplication by SHA-256 of title and payload,
  checked inside the D1 insert and returning `200` with existing ID,
  per-client limits in each isolate (uploads: 10 at once, then one per 10 s,
  50 a day; lists: `60/60s` with `429` + `Retry-After`), validated query bounds
  `limit <= 50` / `offset <= 10_000` / `q.length <= 120` + SQLite/D1
  `?mode=solo|online|lan` & `?minFaan=0..100` filters + `?sort=faan`
  (highest winning faan across `delta-v1` & `full` payloads with
  deterministic tie-breaking), batched
  `SELECT COUNT(*)` pagination returning exact `totalCount` & `hasMore`
  with lightweight `handsCount`/`maxFaan`/`mode` extraction, lightweight
  `GET`/`HEAD`/`OPTIONS /replays/:id/meta` zero-payload metadata endpoint
  (`ETag`/`304`, `Cache-Control: public, max-age=30`, `X-Replay-Encoding`,
  zero view increment), strong `ETag`
  + `If-None-Match` (incl. `*`) → `304 Not Modified` short-circuit before
  D1, bounded 60 s per-`(IP, replayId)` view-count deduplication,
  `HEAD /replays/:id` probe without incrementing views (with
  `X-Replay-Encoding: delta-v1 | full` exposed via CORS on
  `GET`/`HEAD /replays/:id` and `/raw`, extracted via `json_extract` on
  `HEAD` without reading payload blobs), direct portable
  JSON downloads via `GET`/`HEAD /replays/:id/raw` with
  `Content-Disposition: attachment; filename="mahjong-replay-<id>.json"`,
  `ETag`/`304`, and zero view inflation (raw-download → re-upload
  round-trip & unicode/UTF-8 title hygiene verified in `replays.test.ts`
  and `migrations.test.mjs`), automatic pruning to the newest 2,000 replays
  of the last 90 days). A full library takes at most 100 new replays a day and
  answers further uploads with `429` (logged as `replay_library_full`), so a
  flood of uploads cannot push out what everybody else shared.
- `GET /stats` / `GET` & `HEAD /stats/summary?days=N` — unauthenticated,
  unlinked aggregate dashboard (memoised per isolate for 60 s,
  `Cache-Control: public, max-age=30` + `ETag`/`304`, `HEAD` returns
  empty body + `Allow: GET, HEAD, OPTIONS` on `405`, including shared
  replay metrics, `totalReplayBytes` storage usage, `deltaReplays`
  compact-format share, rolling 7-day `replaysLast7d` count, and
  `avgReplayBytes` average size rendered via pure DOM APIs with graceful
  `0` fallback pre-`0003`). `MatchRoom` also
  records completed structured (`east`/`full`) matches idempotently into
  D1 `matches` (`INSERT OR IGNORE`) with human/bot counts and hand
  totals; the dashboard counts them only for games that no client reported.
  `pruneOldStats()` (`apps/server/src/stats.ts`, default 365-day
  stats / 90-day replay retention) is wired into the Worker's
  `scheduled()` handler and triggered daily at 04:17 UTC via
  `[triggers] crons = ["17 4 * * *"]` in `apps/server/wrangler.toml`
  with structured JSON logs and safe unbound-D1 handling. An automated
  `node:sqlite` suite (`apps/server/test/migrations.test.mjs`) applies
  all `apps/server/migrations/*.sql` files in order and validates every
  runtime SQL and retention query against them,
  `apps/server/test/replay-library.test.ts` runs the D1 routes on workerd's own
  D1 with only the first 1, 2, … migrations applied, while
  `apps/server/test/worker-e2e.test.ts` exercises the complete Worker
  `fetch` + `scheduled` lifecycle end-to-end against real `node:sqlite`
  and `LobbyRegistry` (including full multi-hand `MatchSession` →
  `encodeFrameDeltas` → `POST /replays` `delta-v1` → `GET /replays/:id`
  & `/raw` → `decodeFrameDeltas` → `analyzeMatchFrames` round-trip
  fidelity and `compactFrames` DoS bounds).
- **Abandoned-room DO TTL cleanup, room controls & snapshot safety:**
  `MatchRoom` schedules an alarm when all human sockets disconnect
  (30 min default; cancelled on reconnect) to evict abandoned state and
  prune its `LobbyRegistry` entry, and bounds per-socket rate-limit
  buckets (`MAX_SOCKET_BUCKETS = 256` with `onError`/`alarm`/`onStart`
  cleanup so ephemeral spectator churn never leaks memory). Supports
  host-only `transferHost`, waiting-room `kickSeat` (with bounded
  `revokedTokens` persistence so kicked tokens cannot hijack back in),
  clean spectator↔seat transitions, live mid-hand spectator rewind ring
  buffer (`recentFrames`, max 24 spectator-projected frames with
  concealed-gang fog-of-war redaction kept strictly in memory so DO
  snapshot size stays flat), and post-`MATCH_COMPLETE` `resetMatch: true`
  rematches. Persisted DO snapshots carry `snapshotVersion: 1` and pass
  through `migrateMatchSessionSnapshot()` so legacy or corrupt snapshots
  never crash `MatchRoom.onStart()`, and `MatchSession.fireAlarm()`
  handles early DO alarm skew, 60 s+ post-hibernation multi-deadline
  wakes, and post-dissolve/duplicate alarms idempotently.
- **Unified HTTP security, bounded rate limiting & observability:**
  `apps/server/src/http.ts` enforces `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, `X-Request-Id`, CORS (verified with
  `OPTIONS` preflight across all 10 canonical + trailing-slash routes),
  trailing-slash normalization (`normalizePathname`), malformed
  percent-encoding safety (`safeDecodePathSegment`, returning `400`
  instead of `500`), strict CSP on `/stats` HTML, and `405` + `Allow`
  across all HTTP routes (leaving `101` WebSocket upgrades untouched),
  while every POST endpoint
  (`/replays`, `/quick-match`, `/stats/event`) returns structured
  `400`/`413` JSON on malformed/oversized bodies (verified by the
  malformed-body matrix in `apps/server/test/error-resilience.test.ts`).
  `SlidingWindowLimiter` knows a client by its IPv4 address or IPv6 `/64` and enforces a
  10,000-key memory cap with expired-bucket sweeps, LRU/FIFO eviction,
  backwards clock-jump ordering & bounded `Retry-After` clamping (audited
  in `apps/server/test/rate-limit.test.ts`).
  `[observability]` (`enabled = true` in `apps/server/wrangler.toml`,
  `compatibility_date = "2025-12-01"`, deployed via `wrangler@3.114.17` on
  Node 24 GitHub Actions) + structured JSON logging (`apps/server/src/log.ts`,
  including `MatchSession.getDiagnostics()` snapshots and in-memory
  `MatchRoom.getRoomMetrics()` operational counters (`messagesHandled`,
  `errorsReturned`, `rateLimitedCount`, `hibernationWakes`) on
  `room_start`, `room_close`, `room_ws_error`, and `room_dissolved`) and
  `X-Request-Id` response/log correlation capture room lifecycle and
  error events in Cloudflare Workers Logs.

- The database already exists (created out of band; its id is in
  `wrangler.toml`), and deploying a Worker with a D1 binding needs only
  Workers edit, so the CI `CLOUDFLARE_API_TOKEN` needs no D1 scope.
  Only the `wrangler d1 …` commands below need D1 permissions.
- Ad-hoc queries: `pnpm --filter @mahjong/server exec wrangler d1 execute
  modern-mahjong-stats --remote --command "SELECT country, COUNT(*) FROM hands GROUP BY 1"`.

### D1 migrations

Deploying does not apply them. New schema changes go in a new
`migrations/000N_*.sql`; once the Worker that came with one is live, apply it with
`pnpm --filter @mahjong/server exec wrangler d1 migrations apply modern-mahjong-stats --remote`.
Not earlier: an older Worker leaves columns it does not know empty.

| Migration                      | Adds                                                                                         | Probe flag (`migrations.*`) | Until it is applied                                                               |
| ------------------------------ | -------------------------------------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------- |
| `0001_stats.sql`               | `visits`, `matches`, `hands`, `matches_day`, `hands_day`                                     | `statsTable`                | No statistics.                                                                    |
| `0002_stats_indexes.sql`       | `visits_player_day`, `hands_mode_day`, `matches_mode_day`                                    | `statsIndexes`              | The dashboard is slower.                                                          |
| `0003_replays.sql`             | `replays`, `replays_created_at`                                                              | `replaysTable`              | The replay library is empty: uploads and deletes answer `503`, reads by id `404`. |
| `0004_replay_delete_token.sql` | `delete_token_hash` column on `replays`                                                      | `deleteTokenColumn`         | Uploads issue no `deleteToken`, deletes answer `503`.                             |
| `0005_replays_indexes.sql`     | `idx_replays_created_at`, `idx_replays_views`                                                | `replayIndexes`             | The list is slower.                                                               |
| `0006_replay_list_columns.sql` | `hands_count`, `max_faan`, `mode`, `content_hash`, `idx_replays_list`, `idx_replays_content_hash` | `replayDedupColumn`         | The list parses every stored replay, and a double click can store one twice.      |

Verify D1 connectivity and migration readiness in one command:

```sh
curl -fsS "https://<worker>/health?check=db"
```

A fully migrated database returns HTTP `200` with `"d1Healthy":true` and
`"migrations":{"statsTable":true,"statsIndexes":true,"replaysTable":true,"deleteTokenColumn":true,"replayIndexes":true,"replayDedupColumn":true,"allApplied":true}`.
Partially migrated databases still return HTTP `200` with individual flags
set to `false` (and `"allApplied":false`) so rollout windows do not trigger
false outages; unbound or failing D1 bindings return HTTP `503`.

## Custom domain (optional)

By default you'll get:
- Client: `https://modern-mahjong.pages.dev`
- Server: `https://modern-mahjong-server.<your-subdomain>.workers.dev`

To use your own domain:
- **Pages**: project settings → Custom domains → add.
- **Workers**: `wrangler.toml` → add `routes = [{ pattern = "api.example.com/*", custom_domain = true }]` and set `EXPO_PUBLIC_SERVER_URL=https://api.example.com` in GitHub secrets.

## Local-only development

Nothing in this guide is required to run the app locally. The
client uses Expo Router + Metro now; the developer flow is:

- `pnpm --filter @mahjong/client start` — Metro dev server. With
  an Android emulator running, hit `a` (or `expo start --android`)
  to install Expo Go and load the JS bundle. The first run on a
  fresh emulator needs `adb reverse tcp:8081 tcp:8081` so Expo
  Go can reach Metro at the host's localhost.
- `pnpm --filter @mahjong/server dev` — `wrangler dev` against
  `localhost:8787`. The client's transport defaults to that URL
  if `EXPO_PUBLIC_SERVER_URL` is unset.
- LAN play runs entirely peer-to-peer between devices on the same
  Wi-Fi and never touches Cloudflare. The native LAN host bridge
  ships as a local Expo Module at
  `apps/client/modules/expo-lan-server/`. The Android (Kotlin /
  NanoHTTPD-WebSockets) side is implemented; the iOS (Swift) side
  is a skeleton that throws. The module is **autolinked** into
  every native build via `apps/client/package.json`'s
  `"expo-lan-server": "file:./modules/expo-lan-server"` dependency,
  so any Android dev/preview/production APK hosts; the web bundle
  and Expo Go fall back to manual host-URL entry since
  `requireOptionalNativeModule` returns null there. Module-side
  notes: `apps/client/modules/expo-lan-server/README.md`.

## Android APK

Client/package pushes to `main` trigger `react-native-cicd.yml`, which
runs `eas build --local` on the GitHub Actions runner for the
`production-apk` profile in `apps/client/eas.json`, stamps a monotonic
`versionCode` / `versionName` (`0.1.<commit-count>`), uploads
`modern-mahjong-v0.1.<N>.apk` as the `app-builds` workflow artifact
(7-day retention), and publishes it directly on a **GitHub Release**
(`v0.1.<N>`). The `development` APK step is currently commented out in
`react-native-cicd.yml` (re-enable there if a dev-client APK is needed).
Server-only, docs-only, and E2E-only pushes do not trigger an Android
build; use `workflow_dispatch` to run a manual build on demand.

The local-EAS flow runs entirely on the GitHub runner — no EAS
cloud minutes / paid plan needed. The `EXPO_TOKEN` repo secret is
required for CLI authentication only; nothing actually flows
through Expo's build infrastructure.

To install on a device, enable "Install unknown apps" for your
browser/file manager, transfer the APK, and tap to install. For
Play Store releases you'll need to add a release-signing keystore
and switch to the `production` app-bundle profile in
`apps/client/eas.json` — configured but not wired into the workflow
until release time.

- **Android lifecycle smoke (`.github/workflows/android-lifecycle-smoke.yml`):**
  runs on pushes to `main` touching client/manifest files (and via
  `workflow_dispatch`), builds a local `preview` APK, boots an x86_64
  Pixel 5 AVD, and runs `apps/client/scripts/android-lifecycle-smoke.sh`
  using UIAutomator to drive Lobby → Solo waiting room → active mid-hand
  match, background with a `MODERATE` memory trim for 35 s, resume, and
  assert both zero fatal logcat crashes and that the active match UI
  remained restored. `apps/client/scripts/android-lan-host-smoke.sh` then
  hosts a LAN match on the same device, and a guest on the runner loads the
  web client from it, stays silent for 30 s and must still get an answer.
  The phone's screen has to stay on meanwhile, and the guest has to hear
  that the host left.

### Android manifest notes (`apps/client/app.json`)

- **`android.edgeToEdgeEnabled: false`** — kept disabled intentionally
  (#301) so the game felt stops cleanly above translucent system
  navigation bars on real devices. Revisit with full inset padding
  verification before targeting Android 16+ (`targetSdkVersion` 36,
  where edge-to-edge becomes mandatory).
- **`expo-build-properties` `android.usesCleartextTraffic: true`** —
  required so the embedded LAN host (`expo-lan-server`) and LAN guests
  can communicate over plain `http://` / `ws://` on local Wi-Fi
  (RFC1918 addresses). Replace with a scoped `network_security_config.xml`
  config plugin only if Play Store review requires restricting cleartext
  strictly to local subnets.

## iOS

Deferred. iOS builds need a `macos-latest` runner + Apple
Developer signing certs; the EAS local build flow we use for
Android works on macOS too, but it's unwired in the current
workflow. Until then, iOS dev is local-only via
`pnpm --filter @mahjong/client ios` (Xcode required).

## Offline copies of the web app

After its first page load the app installs a service worker, `dist/sw.js`,
which keeps one whole build on the device so that the app opens and plays solo
matches offline. `export-web` writes that build's file list into it
(`apps/client/scripts/build-sw.mjs`). Deploy what `export-web` wrote: after a
bare `expo export` the worker refuses to install.

- A page load asks the network first, so a deploy or rollback reaches players on
  their next reload. The copy on the device is only opened when they are offline.
- A tab keeps the files of the build it was opened with. They are deleted once
  every tab of the app has been closed.

## Rolling back a bad deploy

### Cloudflare Pages (web client)

1. **Cloudflare Pages dashboard → modern-mahjong → Deployments** → find a known-good deploy → "Rollback to this deployment".
2. The page root URL flips back to the rollback target within ~30 s.
3. After diagnosing, fix forward on a new branch and re-deploy.

The Vite-era artifacts (everything before #80) are still in the deployment history if a deeper rollback is ever needed.

### Cloudflare Worker (server + Durable Objects)

1. List recent deployments and roll back to the previous known-good version:
   ```sh
   pnpm --filter @mahjong/server exec wrangler deployments list
   pnpm --filter @mahjong/server exec wrangler rollback
   ```
2. Verify `GET https://<worker>/health` returns `{"ok":true,"statsConfigured":true,"lobbiesConfigured":true,...}` (or `curl -fsS "https://<worker>/health?check=db"` to also verify `d1Healthy` and `migrations.allApplied`).
3. **Durable Object migration caution:** `apps/server/wrangler.toml` `[[migrations]]` tags (`v1` `MatchRoom`, `v2` `LobbyRegistry`) are append-only in Cloudflare. Never rename, reorder, or delete an applied migration tag; if a new DO class is introduced and rolled back, keep its migration tag intact until any replacement migration lands.

### Cloudflare D1 (`modern-mahjong-stats`)

D1 keeps continuous Time Travel bookmarks (30 days on Workers Paid). To inspect or restore before a bad migration or data issue:

```sh
pnpm --filter @mahjong/server exec wrangler d1 time-travel info modern-mahjong-stats
pnpm --filter @mahjong/server exec wrangler d1 time-travel restore modern-mahjong-stats --bookmark=<BOOKMARK_ID>
```

Prefer additive, `IF NOT EXISTS`-safe SQL migrations (`000N_*.sql`) so rolling back Worker code remains compatible with newer tables/indexes without needing a D1 restore.

## Why these tools

- **Cloudflare Pages** for the client: free, edge-cached, deploys
  from GitHub in ~30s, gives you `https://` for free (needed for
  camera APIs in the future).
- **Cloudflare Workers + Durable Objects** for the server:
  partyserver is built on DOs; the same code works locally
  (`wrangler dev`) and in production with no rewrites. Each match
  code maps 1:1 to a single-threaded DO, which is what makes
  claim resolution race-condition-proof. The migration didn't
  touch the server.
- **GitHub-hosted runners + EAS local** for the Android APK: no
  Android Studio needed locally; `setup-java` + EAS CLI + Gradle
  do everything in a clean `ubuntu-latest` runner. APKs are
  reproducible from the source tree alone. Replaces the previous
  Capacitor + `npx cap add android` + `assembleDebug` flow.
