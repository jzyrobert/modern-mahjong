# expo-lan-server

> Archived native module. Android builds have been retired. This document describes the host bundled with earlier APKs.

Local Expo native module for hosting an HTTP + WebSocket server inside the
Modern Mahjong app — used by the lobby's **Host LAN match** flow. Mirrors the
shape of the legacy Capacitor `LanServer` plugin so adopting it requires no
call-site changes elsewhere in the client.

## Status

| Platform | Status |
|---|---|
| Android | Implemented via NanoHTTPD-WebSockets. WebSocket upgrade at the configured `wsPath` (default `/ws`); other HTTP requests serve the Expo Web export bundled into `assets/lan-bundle/` at APK build time, so guests can browser-join without installing the app (see "Bundling the web client" below). mDNS host advertisement + discovery are wired through `NsdManager`. |
| iOS     | Skeleton only — `start()` / `advertise()` / `startDiscovery()` throw. **No iOS build is currently planned**, so the file is intentionally a stub; if someone forks the project to ship iOS, the comment block in `ios/LanServerModule.swift` lists the reference Android maps to (Telegraph for HTTP+WS, `NetService` / `NWBrowser` for mDNS). |

The TS bridge in `src/LanServer.ts` uses `requireOptionalNativeModule`, so on
web (and in Expo Go, where third-party modules aren't bundled) the module
resolves to `null`, `isLanServerAvailable()` returns `false`, and `start()`
throws the legacy "needs dev client" error. The lobby's "Host LAN match"
button checks `isLanServerAvailable()` up-front and hides the option on
unsupported environments.

## Wiring

The module is autolinked into every native build via
`apps/client/package.json`'s `"expo-lan-server": "file:./modules/expo-lan-server"`
dependency. There's nothing to opt into — `pnpm install` resolves the local
module, `expo prebuild` writes `android/`/`ios/` projects that include it,
and `eas build` ships the resulting APK / IPA with the Kotlin / Swift
modules linked in.

| Environment | `isLanServerAvailable()` | Behaviour |
|---|---|---|
| Android dev / preview / production APK | `true` | Kotlin module hosts the WS + HTTP server. |
| iOS native build (any profile) | `true` | Swift skeleton loads; `start()` etc. throw. No iOS build profile is configured — the stub is here for forks that want to add one. |
| Web bundle (Cloudflare Pages) | `false` | `requireOptionalNativeModule` returns `null`; lobby falls back to manual host URL entry. |
| Expo Go | `false` | Same as web — third-party modules aren't bundled. |

## Browser guests

Existing Android hosts can serve a bundled copy of the web client from their LAN address. That copy stays at the version packaged in the APK. Browser guests can join a compatible host via its local address and match code. The maintained web app uses online rooms when a group needs to start a new match without a native host.

## Architecture

```
┌────────────────┐  WebSocket       ┌────────────────────────┐
│ Guest device   │ ─────────────▶   │ Host device (this app) │
│ (this app or   │  ws://lan-ip/ws  │ ┌────────────────────┐ │
│  any browser)  │ ◀────────────    │ │ NanoHTTPD WSD      │ │
└────────────────┘                  │ │  (port 7777)       │ │
                                    │ └─────────┬──────────┘ │
                                    │           │  events    │
                                    │ ┌─────────▼──────────┐ │
                                    │ │ LanServerModule.kt │ │
                                    │ │  sendEvent(…)      │ │
                                    │ └─────────┬──────────┘ │
                                    │           │  JS bridge │
                                    │ ┌─────────▼──────────┐ │
                                    │ │ MatchSession (host │ │
                                    │ │  process — same    │ │
                                    │ │  reducer as Worker)│ │
                                    │ └────────────────────┘ │
                                    └────────────────────────┘
```

The host's `MatchSession` runs the same authoritative engine the Cloudflare
Worker uses for online matches. Per-connection messages from native fire as
JS `message` events; `applyClientMessage(connId, msg)` dispatches them and
the host calls `LanServer.send({ id, data })` to reply.

## Events

```ts
LanServer.addListener('connection', ({ id, query }) => { /* … */ });
LanServer.addListener('message',    ({ id, data })  => { /* … */ });
LanServer.addListener('close',      ({ id })        => { /* … */ });
```

The query string carries the legacy `playerId` + `name` + `matchCode`
parameters — same shape `MatchRoom.onConnect` expects.

## mDNS host advertisement / discovery

The host advertises `_modernmahjong._tcp.` via Android's `NsdManager`
once `start({ port })` returns; guests on the same Wi-Fi pick it up
automatically without the user typing a URL.

```ts
import { advertise, addListener, startDiscovery } from 'expo-lan-server';

// Host side, after `start()`:
await advertise({ serviceName: 'Robert\'s phone', port: result.port });

// Guest side:
await startDiscovery();
addListener('hostFound', ({ name, host, port }) => {
  console.log(`${name} → ws://${host}:${port}/ws`);
});
addListener('hostLost', ({ name }) => {
  console.log(`${name} left`);
});
```

The Android side uses `NsdManager.PROTOCOL_DNS_SD` for both register
and discover; the manifest declares
`CHANGE_WIFI_MULTICAST_STATE` so the mDNS announcements traverse
Wi-Fi multicast. iOS is intentionally a stub — no iOS build is
currently planned — so `advertise()` / `startDiscovery()` throw
`"not implemented"` there.

The host side advertises automatically once `lanStart` succeeds in
`apps/client/src/net/transport-context.tsx`. The guest-side
discovery hookup in `JoinLanModal` is queued in TODO.md.

## Notes for forks

If you fork this project to ship iOS as well, the Swift skeleton in
`ios/LanServerModule.swift` is the place to start: drop in
Telegraph for the HTTP+WS server, mDNS comes free with `NetService` /
`NWBrowser` once the server boots. Upstream isn't planning an iOS
build, so this isn't being actively worked on.
