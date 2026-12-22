# Performance audit — animations + tile transitions

**Goal**: every animation in the app runs off the main-thread layout/paint
path — classic RN shells animate only `transform` and `opacity` (never
`width`, `top`, `left`, `box-shadow`, or `background-color`), and the web
Three.js 3D renderer drives all tile/camera motion inside its imperative
render loop (`apps/client/src/three/core/tween.ts` and
`table/choreography.ts`; see [`ARCHITECTURE.md`](../ARCHITECTURE.md) §4
for the 3D draw-call/frame-time budgets). Static visual styling (resting
shadows for tile depth, etc.) is fine — only animated props matter.

In the classic shells, tile transitions are bounded at **≤ 250 ms** so the
table never feels sluggish, driven by `FlipBag` / `FlipView`
(`apps/client/src/ui/FlipBag.tsx`, which replaced `framer-motion` during
the Expo migration). During the between-hand shuffle window
(`useGame.shuffling === true`), `Tile.tsx` switches to a slower spring
(~400 ms settling) so table-wide tile flights during dispense stay
readable instead of a 150 ms blur. The ≤ 250 ms budget intentionally
applies to mid-hand transitions only.

## Animations inventory

| Component | Property | Type | Notes |
| --- | --- | --- | --- |
| `TableScene` / `TilePool` (3D web) | instance matrices (`choreography.ts` + `tween.ts`) | WebGL GPU | Lazy-loaded `three` chunk; idle rAF pause (`core/loop.ts`) stops scheduling callbacks when nothing animates (0 GPU frames & 0 idle rAF ticks); Settings preview reuses `table/textures.ts` at ≤ 256² with explicit disposal. |
| `Tile` (`FlipView`, classic) | `transform` (`FlipBag` rect cache) | transform | RN `Animated.spring` FLIP layout transitions (no `framer-motion`). |
| `Tile` (press, classic) | `scale` | transform | |
| `WallEdge` (pulse halo, classic) | `scale`, `opacity` | transform + opacity | Separate halo `<View>` overlay driven by `Animated.loop` so the tile's static shadow stays untouched. |
| `ShuffleOverlay` (backdrop) | `opacity` | opacity | |
| `ShuffleOverlay` (spinning tile) | `translateX`, `translateY`, `rotate`, `opacity` | transform + opacity | |
| `DiceCeremony` (backdrop) | `opacity` | opacity | |
| `DiceCeremony` (die) | `rotate`, `scale`, `opacity` | transform + opacity | |
| `ScoringBreakdownModal` / glass sheets | `transform`, `opacity` | transform + opacity | Glass modals drive a 280/180 ms presence tween (`useGlassPresence`). |

No animation in the codebase mutates a paint-triggering property per
frame. The static shadows in the source are set once for resting depth
and do not animate.

## How to verify

- Open Chrome DevTools → **Performance → Rendering** → enable **Paint
  flashing**. Trigger any animation. Only the very first paint should
  flash (initial composite). Subsequent frames should be empty.
- Open **More tools → Layers**. Animated elements should each get their
  own composited layer (look for `transform: translate3d(...)` in the
  compositing reasons).
- For the 3D renderer, check `window.__MAHJONG_PERF__` or run
  `pnpm --filter @mahjong/client shot` to verify draw-call, triangle,
  texture, and JS p95 frame-time budgets (`ARCHITECTURE.md` §4 & §6).
- The Lighthouse CI job (`lighthouse` step on every PR, configured in
  `apps/client/lighthouserc.json`) audits `/`, `/learn`, and `/tiles`
  against the static Expo Web export served via `npx serve dist -l 4173 -s`
  (median of 3 runs each) and enforces Performance ≥ 0.9,
  Accessibility ≥ 0.9, and Best Practices ≥ 0.85 as hard CI errors. A
  regression in animation paint cost or bundle chunking surfaces here as
  a drop in **Speed Index** or **Total Blocking Time**.

## Future regressions to watch for

- Any new RN `Animated` / CSS keyframe animating `box-shadow`, `width`,
  `height`, `top`, `left`, or `background-color`. For glow effects,
  render an absolutely-positioned overlay `<View>` and animate its
  `opacity`/`scale` (as `WallEdge.tsx` does for the next-draw pulse).
- Per-frame React `setState` or geometry/material rebuilds inside the 3D
  render loop — keep 3D motion in `tween.ts` / `choreography.ts`.
- Long springs. Anything > 250 ms feels slow on a phone. Prefer a
  shorter `duration` or stiffer spring.
