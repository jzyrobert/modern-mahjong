# Three.js render layer — geometry, camera & visual notes

Extracted from `CLAUDE.md` so session context stays lean for non-3D work.
Read this file alongside [`ARCHITECTURE.md`](../../../../ARCHITECTURE.md)
before touching anything under `apps/client/src/three/`.

- **Phone viewports are a phone *in a browser***: `phone` is 412×700
  CSS px at dpr 2.625 (1080×1830 device px once Chrome's address bar
  and the system bars take their share of a 1080×2400 panel). The
  full-screen 412×915 (installed PWA / fullscreen) is `phone-tall`,
  and `phone-small` is a 360×640 budget phone. Every portrait match
  state must compose at `phone` and `phone-small`, not only at the tall
  size (round-5 feedback: the tall-only tuning zoomed the table out into
  a 280 px square with void columns on a real phone). A recipe pinned
  to `viewport: 'phone'` shoots at whichever portrait phone size the
  CLI asks for. Portrait maths that must give ground on short phones
  goes through `cameraPresets.portraitMetrics(height)` /
  `portraitFitFor` rather than per-size constants. Short-phone rules
  that follow from the pitched camera: portrait toasts take the seat
  strip's row (`data-toast-slot="strip"`, badges step aside) because
  the far rail sits ~10 px under the strip; the tutorial's opening-dice
  step parks the held hand below the viewport (`heldHandParkedBaseline`,
  `data-hand-parked`) so the dense dice card and the lesson card share
  the band, centred as a pair (`portraitDiceLessonTop`) rather than
  pinned under the strip; the portrait lobby is one scrolling panel
  over a 56 px felt band (`LOBBY_PORTRAIT_FELT_BAND`) with Start /
  Leave pinned under it, and its Rules card collapses to the summary
  row only when the expanded card would overflow the capped panel
  (`usePortraitRulesCollapse` — the tall phone keeps it expanded);
  the 360×640 result card pins to the top (`resultPanelPinsTop`) so the
  scoring caption docks below the winning hand. Timing-dependent HUD
  (a bot's claim toast) gets its own store-driven recipe
  (`match-claim-toast-flash` fires `flashClaimAnnouncement` through
  `__MAHJONG_TEST_GET_STATE__`) instead of hoping `match-claim` catches
  one. Shoot with one `shot.mjs` process at a time — three in parallel on SwiftShader once
  produced a frame with the camera still easing in from the lobby.
- **The portrait river zoom is a plan view of the four rivers, not a
  dolly of the resting camera** (`cameraPresets.riverZoomFrameFor`,
  84°): the raised faces of the far river's last row pin 4 px under the
  zoom header (they project 6–11 px above the tiles' feet, so a pin on the
  felt put them under it), the
  frame is the tight river block (`ZOOM_X_HALF_MIN`) where the block
  then clears the held hand (the tall phone) and backs off until it
  does on short phones — a 412×700 band cannot hold a plan-view block
  and a wall, so the zoom lays out no wall and no side seat
  (`LayoutOptions.hideWalls` / `hideSideSeats`) and the tray's turn cell
  carries the `wall-draw-next` pill (`hud/HandRail.DrawPill`). Do not
  re-introduce a near-wall-in-frame constraint: at 84° it caps the
  short phone at 1.2× (round-FB4). **The zoom lays the user's melds on
  a shelf past their river** (`layout.zoomMeldShelf`, `LayoutOptions.
  heldMeldsShelf`; 1.3×, right-aligned `SHELF_MARGIN` inside the block,
  shrunk to fit four) and the frame pins the shelf's near edge — not the
  river's — above the hand (`riverZoomFrameFor(..., shelfDepth)`,
  `zoomNearPoint`): the held hand's rack line lies *under* the hand on
  screen in the plan view (round-FB5 "the hand tiles hide the peng / chi
  tiles"). The shell re-fits the camera when the meld count changes
  mid-zoom and projects the shelf's edge for the zoomed toast slot.
- **The held hand follows the live camera** (`TableScene.followCamera` /
  `placeHeldHand`, `Choreographer.moveHeld`). Its frame is built for the
  goal preset, but the camera eases for longer than the tile springs do, so
  tiles sprung to that frame in world space swept hundreds of px across the
  screen mid-zoom. The scene now applies the camera's own motion to the hand,
  its springs, the end of a flight into it and a dragged tile, every frame
  the camera moves. Don't compare a held tile's world position across frames;
  compare its screen rect.
- **Leaving a result finishes its reveal** (`SceneHandle.covered` →
  `TableScene.settle`). A covered table stops its loop, and the first frame
  back draws the poses it stopped on. A hand still in play is left as it was.
- **Table pointer parallax is a drift, not a follow**
  (`cameraPresets.TABLE_PARALLAX`: 0.08 units, 0.5 s half-life via
  `CameraRig.parallaxHalfLife`) on the match table and the replay.
  Round-FB4 desktop feedback called the old 0.45 / 0.15 s sway
  nauseating. The rig's default stays 0.35 / 0.15 for the menu; the
  lobby backdrop keeps its own gentler value. The gold turn cue under
  the standing hand is a contact glow at the tiles' feet
  (`TableScene` `CUE_HALO_HAND_FRONT` / `CUE_HALO_BAND_OPACITY`), never
  a bar on the felt behind the row.
- **Sandboxed containers**: `pnpm install --offline --frozen-lockfile`
  works in a fresh worktree (store is warm). Point
  `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium` at the pre-installed
  browser for `pnpm e2e`; `shot.mjs` auto-detects it.
- **Critic scoreboard**: `docs/STATUS.json` — every gauntlet round
  writes scores + ranked open issues there; the next `/loop` iteration
  resumes from the lowest-scoring subsystem.
- **All routes use the same dark surface.** The static HTML, hydration
  view, status bar and navigation stack use `MENU.void0`. The 2D and
  3D views share the same waiting room, menus, sheets and results.
  Android Chrome can reveal the area behind the app when the URL bar
  retracts. Keep the page background dark and extend the felt behind
  the safe area. Sticky bars over the hero rack need a dark fill with
  alpha ≥ 0.94 to keep the ivory tiles from showing through.
- **The menu hero scrolls as DOM, not as a re-aimed camera**: the rack +
  dice render into a canvas mounted *inside* `HeroBandSlot` (ScrollView
  content, `data-testid="menu-3d-hero"`), so the compositor moves them
  with the title; only the drift field stays in the fixed backdrop
  canvas (`menu-3d`). Round-3 phone feedback ("background tiles jitter
  when scrolling") was the previous design re-applying `setViewOffset`
  from scroll events a frame behind the compositor. The hero scene
  (`three/menu/HeroScene.ts`) fits the rack in a *viewport-sized* frame
  with the band at the origin and renders the band's sub-rectangle
  (`setViewOffset(frameW, frameH, ox, oy, bandW, bandH)`, camera aspect =
  viewport) — pixel-identical to the single-canvas rack, and the fit is
  translation-invariant (layout test) so scroll position never enters.
  Never subscribe the hero to `heroBand` / scroll; a re-fit is a resize
  only (`__MAHJONG_MENU_DEBUG__.viewOffsetApplies` must stay flat across
  a scroll — `three-menu.spec.ts` asserts it). `__MAHJONG_PERF__` is the
  *sum* over live canvases (`core/perf.ts`), so a budget still judges the
  page. A scene frame that writes poses must return `live` even when its
  last tween just finished, or the final frame never renders (the hero
  was captured "settled" half-way through its drop-in on SwiftShader).
  Both menu frames are **keyed on the viewport width**: Android Chrome
  fires `resize` (innerHeight +56–100 px) as the URL bar retracts
  *mid-scroll*, so a height-only change with the same width re-fits
  nothing — the hero frame (`HeroScene.onWindowResize`), the drift fit
  (`DriftScene.resize` just extends the view offset over the taller
  canvas) and the portrait band height (`useStableViewportHeight`)
  all hold; a width change / band resize re-fits. `SceneHost` redraws
  **synchronously** after a real `setSize` (`Loop.renderNow`) — the
  re-allocated buffer is cleared, and waiting for the next rAF presents
  an empty canvas for a frame (round-4 "tiles flicker when scrolling").
  `__MAHJONG_MENU_DEBUG__.heroRelayouts` / `driftRelayouts` count re-fits
  for the spec. Menu parallax strengths live in `three/menu/parallax.ts`
  (40 % of the rig default, smoothed over 0.42 s) — never retune the
  `CameraRig` default for the menu's sake.
- **Anything that hugs a tile is scene geometry, not a DOM overlay**:
  the discard hint is a gold frame quad in `TableScene` (`hintFrame`)
  placed from the hinted tile's pool pose every `writePoses` — same
  quaternion, +Z offset of `TILE_D / 2 + HINT_GAP`, scaled with the
  tile — so it is aligned by construction on every camera and follows
  the tile through drags, re-sorts and the draw / discard springs (a
  DOM ring re-projected from the HUD side lagged the desktop camera).
  The hinted tile also rides `HINT_LIFT` on its up axis through the
  shared `lift` array. `HitTargets` keeps a zero-visual
  `data-testid="hand-tile-recommended"` span for the shared count
  assertion only. `TableScene.tileRect` is the projection of the whole
  tile box (top bevel + back edge included, then floored to 44 px for
  the tap target); `tileFaceRect` / `projectTileFaceRect` is the +Z
  printed face only — the debug snapshot's `hint.faceRect` and any DOM
  overlay that must still hug a face use it, and
  `three-table.spec.ts` asserts the frame's projected stroke
  (`hint.markerRect`) matches it. Do not inherit the classic shell's
  `bottom: 10` lift zone on 3D overlays.
- **Glass result card**: the top-right corner belongs to the 和 seal
  (`ResultVeil.WinStamp`); controls (save replay) ride inline in the
  action rows via `SaveReplayButton inline`.
- **Replay under 3D**: `src/three/replay/ReplayTable3D` mounts the
  match's `TableScene` for `frames[cursor].state` (`sync({ state, me,
  revealAll, snap })`) — the same pattern as `LobbyTableBackdrop`; the
  documented `replay/ → table/` import exception is in ARCHITECTURE.md.
  Recipes seed a deterministic record through
  `__MAHJONG_TEST_REPLAY_FIXTURE__` (`src/replay/fixture.ts`) and deep-
  link with `?frame=`. RN-web `nativeEvent` has no `locationX` — use
  `src/ui/replay/timeline.ts`'s `pressX` for any tap-to-seek surface.
- **A tile id is one physical tile only once its face is known.** Online,
  LAN and spectator states (and replays of them) name hidden tiles with
  placeholder ids in ascending order, so ids shift every time a tile turns
  up. `TableScene.sync` passes each state through
  `hiddenTiles.settleHiddenTiles` first: backs keep their id from one state
  to the next, and a tile that turns up trades places with the back it must
  have been (`swaps`, applied by `Choreographer.setLayout`). Key motion off
  the state `sync` laid out, never off a raw `wall` or opponent's `hands`
  id, and never sort by one: a hand shown as backs (`concealOwn`) keeps the
  order it has. A discard always leaves the middle of a hidden rack: the
  server does not say which tile was played, and the table must not pretend
  to know.
- **Tiles leave a layout by sinking, never blinking**
  (`choreography` `vanish` / `rise`, `SINK_DEPTH` 1.7, 360 / 320 ms):
  a tile whose next slot is null sinks straight down through the felt
  at full size and is hidden only once under; a tile re-entering the
  layout rises from the same depth. Reduced motion and `snap` keep the
  instant hide. The portrait zoom's felt spread (`ZOOM_FELT_SCALE`)
  and rail sink (`RAIL_SINK`) blend in `TableScene.applyZoomBlend`
  on the same beat instead of switching in `sync` (round-FB5: "all
  other tiles suddenly being unrendered and then re-rendered is
  jarring"). Never `t.scale = 0` a visible tile from `apply`. The e2e
  samples the sink *alongside* the zoom tap under `×8` slow motion —
  on a loaded SwiftShader shard `click()` returns seconds later, after
  a 360 ms motion has finished — and reads three samples, because the
  snapshot rounds `y` to 0.01 and the ease-in drops nothing visible in
  the first half second.
- **Glyphs are carved** (`tiles/materials.ts` `INLAY_STEP` 3 texels,
  `INLAY_DEPTH` 1.6, program key v11): the atlas' ink mask is a height
  map — finite differences at least `INLAY_STEP` texels *and* ~0.6
  screen px apart (`fwidth`) tilt the shading normal and the clearcoat
  normal along the face tangents (`vTanV` / `vBitV`, transformed like
  the normal, instanced) — **on the ivory side of the edge only**
  (weighted by `inkMask`): the paint in the groove lies flat and keeps
  its colour. The round-5 critic measured the symmetric version
  darkening green / red ink toward black (發 142 → 123) and adding edge
  noise on 24 px river tiles; the footprint-aware step plus a fade on
  faces under ~40 device px (≥ 6 texels per px) left the river
  pixel-identical. A 1.25-texel step at depth 0.9 was invisible on the
  phone (two texels per device px); judge any retune on a ≥ 3× crop of
  `match-my-turn` at phone and desktop against `dist-before`, and keep
  the phone luminance guard in
  [`three-table-layout.spec.ts`](../../e2e/three-table-layout.spec.ts) green.
- **Ivory is satin, ink is matte** (`src/three/tiles/materials.ts`).
  Body roughness is 0.52. Clearcoat is 0.45 on the bevels and a quarter
  of that on the printed face. Ink takes no specular, clearcoat or sheen.
  The scaling sits after `#include <lights_physical_fragment>` because
  `onBeforeCompile` sees unexpanded includes, where replacing a line
  inside a chunk silently does nothing. The steep phone camera looks at
  the held hand almost face-on, so reflections greyed the ink toward the
  right of both rows. Moving the light only moves the wash. Keep the
  finish and the "phone hand row" luminance guard in
  [`three-table-layout.spec.ts`](../../e2e/three-table-layout.spec.ts).
- **Walls are a yawed pinwheel** (`layout.WALL_STAGGER` + `WALL_YAW`,
  round-4 feedback): every 17-stack run is shifted 2.0 units along its
  own axis toward its owner's right and turned 2.5° about its centre
  with the overhanging end swinging *out* toward its owner's rail (same
  sense on all four), so from the user's seat the near wall overhangs
  on their right (`WALL_END` ≈ 10.76) and no wall lies parallel to its
  rail — like a real table. The sign is load-bearing: an overhang's tip
  stands in the next seat's row corridor, and swinging it out is what
  opens the along-row gap (`WALL_OVERHANG_INNER`; rows slide right to
  keep `ROW_OVERHANG_GAP` = 1.0 via `rowLeftLimit`, the user's row 0.6)
  and the 0.88 between the left wall's tip and a 14-tile hand. The yaw
  costs the rows around the wall their slack, so the portrait side rows
  (`SIDE_SEAT_OUT_PORTRAIT`) and every preset's far row (`FAR_SEAT_OUT`)
  step out by 0.25–0.35;
  the in-swinging half clears the 1.36× river's third row by 0.03
  (`WALL_YAW_LIFT`). `wallSlotRefs` (break / dead / live bookkeeping) is
  untouched; only `wallSlotPosition` → `wallRunPoint` carries the
  stagger + yaw, so anything that hard-codes a wall *end* or face
  (lobby framing tests, HUD anchors near a corner, the river-interior
  rect) must read `WALL_END` / `WALL_OVERHANG_*` / `wallInnerFaceAt`
  rather than assume a straight ±8.74 run at z 8.12–9.48.
- **Row gaps at the wall overhangs are sized by the camera, not the
  felt** (`layout.RowTuning` / `rowTuningFor(camera.position)`, passed
  as `LayoutOptions.rows` by the shell; round-6). The world-space
  floors (`ROW_OVERHANG_GAP` 1.0 / `OWN_ROW_OVERHANG_GAP` 0.6) keep the
  felt clear, but two overhang contacts are projections: the near
  wall's tip stands *between the camera and the right seat's near end*,
  so its two-high top face hides the felt out to its shadow (0–2 px of
  felt at 1.0 on the phones, 0.87 deep on landscape) — the gap is that
  shadow + `ROW_OVERHANG_FELT` (≈ 1.34 at 412×700, 1.54 at 360×640,
  2.27 landscape, 1.39 desktop, the floor on the tall phone); and
  on landscape the *raised* top-left corner of the leaned 14-tile hand
  casts onto the left wall's inner face (0 px of felt with 0.88 of
  world clearance), so the own row slides right until the corner's
  shadow keeps `OWN_ROW_OVERHANG_FELT` off the face (≈ 1.5 → the
  14-tile hand slides 0.63; 0.74 on desktop, inside the centred hand).
  Reason about these with `feltShadow` (camera → point → y = 0), never
  with world distances alone — the round-4 side-seat note that "a ray
  at 31° crosses the wall's outer edge at y ≈ 0.91" was wrong by 3×
  (the ray descends 9.06 over ~20 units, so it crosses at ≈ 0.3).
  `layout.test.ts` pins the numbers against the real presets.
- **Side seats' melds go at the owner's *left* end** (`sideMeldsNear`,
  both rel 1 and rel 3): a side row's left end lies beside its own
  wall's *heel* half (yawed in, outer face 9.16–9.52), its right end
  beside the overhanging half (out to 9.88) whose top face projects
  0.3–1.6 further onto the felt — melds there read as wedged under the
  wall on every camera (round-6). For the right seat the left end is
  also the near end (round-4 #1 legibility); the left seat's melds
  moved from its near end to its far end for this. Landscape residual:
  even at the heel half the 31° camera hides ~0.1–0.25 of a flat
  meld's inner edge behind the two-high stacks (nothing inside the
  11.9 felt clears a 1.24-high wall from that angle).
- **Portrait dealer chip sits in front of the near wall's heel**
  (`dealerChipLocal`, `CHIP_FRONT_GAP` / `CHIP_HEEL_OVERLAP`): on the
  felt strip between the wall and the rail that the held hand leaves
  empty at its left — nearer the camera than every stack, so no top
  face can project onto it; 0.62 to the left wall's tip, 1.0 to the
  rail. The pinwheel pocket between the left wall and the heel is 1.72
  wide for a 1.12 chip (round-6 "wedged"). The held hand's
  melds lie on that rail, and a fourth one covers part of the chip from
  the 50–55° cameras of short phones. With four own melds the user's
  chip therefore rests on the rail left of them (`ownChipOnRail`,
  `CHIP_RAIL_SPOT`). It moves once a hand at most, on the claim that
  needs it; every other view, seat and count keeps the felt.
- **The wide cameras are fitted to the user's row** (`cameraFor`'s
  `row`, from `matchRowFor` / `ownRowSpan`). A preset fixes the
  vertical field of view, so a narrower window sees less to each side:
  the drawn tile ran off a 667×375 phone, a gang's last tile off an
  844×390 one, and two tiles off *each* side of an upright tablet. The
  camera moves sideways first (tiles keep their size; the landscape row
  sits right of the centre, so there is spare screen on its left) and
  steps back only for a row wider than the screen. An upright tablet
  steps back until `PORTRAIT_X_HALF` (11.6) shows; an upright phone frames
  `PORTRAIT_FRAME_X_HALF` (11.75). The span is the row *after a
  draw*, so the camera moves only when a meld lands, and its left end
  comes from the preset (`ownRowGap`), not the fitted camera, or the two
  would chase each other. `ownRow.test.ts` checks every size and call.
- **The landscape hand's silhouette top is ≈ 292 CSS px for any lean**
  (round-6 item "hand row stands in front of the near wall's lower
  row", 7–12 px of overlap): the tile's 1.36 face height sets the
  silhouette — leaning it further back lowers the top-back edge but
  raises the top-front edge onto the same screen line, and standing it
  up reveals the top face at that line (measured: `HAND_TILT` 0.3 moved
  nothing). Closing the seam would need the hand ≥ 10 px lower or the
  near wall higher — and neither the camera nor the footer can give
  that: see "The landscape hand's top meets the near wall's stack seam
  on every camera" below for the derivation and the levers that were
  measured (elevation, distance, lean, wall step, hand step).
- **Parallel agents share the session scratchpad.** Four worktrees
  running from one session write to the same
  `/tmp/claude-0/.../scratchpad`; a sibling clobbered an unprefixed
  `before-shots.log` mid-run. Prefix scratch files with the worktree
  slug (`r6t-*`) and keep PNG output under the worktree
  (`apps/client/shots/<label>/`). Under 3–4 concurrent SwiftShader
  runs the `START_SOLO` recipe clicks (20 s) time out sporadically —
  re-shoot failures rather than treating them as regressions.
- **Dead wall = darker back shade only; own melds = plain aligned rows**
  (round-4 feedback). The 14 dead tiles are told apart by `aBackVariant`
  selecting `uDeadBack*` (`materials.deadBackColors`, same hue, darker)
  and nothing else — the gold inlay band that used to run along the
  stacks' inner edge read as "extra yellow stripes" on the walls, so it,
  its `aStackTop` attribute and `TileSlot.stackTop` are gone; do not
  bring back a per-tile marker. The user's standing melds
  (`layoutMeldStanding` / `placeStandingMelds`) sit on the hand's line
  with no claimed-tile step — under the 44° desktop camera a tile
  stepped toward the camera read as misplaced; only the flat opponents'
  melds keep the turned-tile provenance rule. A concealed kong
  (`ConcealedGangView`) shows its owner one face on top of three backs, or
  two faces between backs when standing; everyone else sees backs until the
  hand is over, then all four faces. The phone held hand splits
  rows from the hand *with the drawn slot reserved*
  (`heldRowSplit(total, hasDrawn)`): a row never exceeds
  `HELD_ROW_UNITS` (7 tiles incl. the drawn one) and the back row holds
  across a draw / discard — a 7-tile hand is 4 + 3 → 4 + 4, never one
  overflowing row of 8. Under ≈ 353 px of width that full row is wider
  than the screen at 44 px a tile, and lost a suit tile's outer column at
  320: `heldRowFit` closes the front row's gaps and then takes 4 % off the tiles,
  by viewport only. Camera, rack and the rows' feet don't move.
- **Coach-card body takes the room the placement has**
  (`src/ui/tutorial/bodyCap.ts`): cap = room − measured chrome, whole
  text when it fits, dense / tight frames on short phones, strips fill
  their band — but the hand and seat-strip keep-outs always win (a
  placement that intersects a tile is invalid; fall back to the strip
  or a shorter body). The card stays at opacity 0 until measurement,
  frame choice and hand-at-rest have settled, then reveals once
  (`revealed` seam; recipes wait on it) — never relayout after first
  paint.
- **The hero rack is a drift keep-out on every viewport class**
  (`DriftScene.sceneOccluders`, ramp `RACK_BAND_PX` 2 on phones /
  `RACK_BAND_PX_WIDE` 12 on wide): round-5 found a far back sitting on
  the desktop rack's 一萬 corner while the keep-out was phone-only — a
  tile "peeking past the fan" is debris, not depth. Drift tiles also
  fade against the *canvas edge* (`EDGE_FADE_R`: scale = d / 0.92 r, so
  a scaled tile never crosses the edge) and the re-seed scores a spot by
  the same fade, so no fragment clips in at a phone's edge and frozen
  reduced-motion seeds never park half-cut. Re-fits coalesce over
  `FIT_COALESCE_MS` (80 ms): a rotation is a canvas resize, then the
  band's re-measure a frame later — the frame / band latch at once (view
  offset with the new aspect immediately), the eased fit runs once.
  `three-menu.spec.ts` asserts exactly +1 `driftRelayouts` per width
  change. The lazy scene import also waits for the `first-contentful-
  paint` entry (`ui/afterPaint.ts`, 3 s cap).
- **In-match glass sheets follow the shell, not the phone**: placement
  comes from `ui/match/sheetLayout.ts` (`sheetPlacementFor` — bottom
  sheet under 768 × 600, centred panel above; the same breakpoint
  `SettingsPanel` uses for its side sheet) through `useSheetPlacement`,
  and every scrolling body is a `SheetBody` (ScrollView + bottom fade /
  chevron while `sheetShowsCue`, `data-testid="sheet-scroll-cue"`, plus
  an optional pinned `footer` — the breakdown's TOTAL row lives there so
  it is always reachable). The glass `Modal` drives its own presence
  tween (`useGlassPresence`: 280 ms in / 180 ms out, transform +
  opacity, ≤ 120 ms under reduced motion). The card is wrapped in an `Animated.View` that carries the
  width / height caps — the title's grandparent is still the card.
  Settings recipes measure the sheet *over the live table*, so the
  `settings` budget in `shot-states.mjs` is a page total (18 programs /
  20 textures), not the preview's own.
- **Replay timeline cards carry a fixed base** (`TIMELINE_CARD_BASE`
  18 px = 2 × padding + 2 × border): RN's `flex: weight` is
  `flex-basis: 0` on a border-box, which floors at padding + border, so
  a card is `base + share · free`. `ratioToX` / `xToRatio` include it;
  with unequal weights (the compact strip doubles the current card) the
  maths-only seam was ~4 px / 2 frames off. Chapter results split into
  a shrinkable name run and a fixed faan run (`splitChapterResult`).
- **Coach-card keep-outs come in two strengths** (`placement.ts`
  `PlacementInput.keepOut` / `keepOutSoft`, round 6): hard regions (the
  hand rows, the result panel, the portrait seat strip under a centred
  card, and the opponents' badges — `data-seat-badge="opponent"` on the
  3D `SeatBadge` — under a step about the other seats: `shared-discards`,
  `wall-draw`) are never crossed; soft groups (the river interior the
  table publishes, under a no-target card; the badges under any other
  card) are honoured while *some* placement clears them and dropped
  last-group-first otherwise (`placeCaption` wraps `placeCaptionStrict`).
  Consequences worth knowing: the phone river card sits *under* the hand
  over the turn chip + footer (badges, ring and near wall in view); the
  desktop no-target cards take the column beside the river block; a
  landscape side dock whose vertical slots cannot hold even a tight card
  is capped to `sideDockRoom` (the band between the badge and the hand)
  and takes the `tight` frame — decided from the halo, the regions and
  the viewport only. Running `chooseFrame` on short viewports with a
  room derived from the *placement* oscillated into React #185 (the
  frame → measure → place → room → frame loop); keep every short-viewport
  frame input placement-free. A `wall-draw` step registers its anchor on
  the next live wall tile even on a bot's turn (`Table3DShell`
  `tutorialWallAnchor`) and the spotlight publishes the dimmer
  `SPOTLIGHT_LEVEL_BACK` for it, so the face-down tile reads as a tile
  under a ring, not a cream slab. Strips in a band that ends at the safe
  line drop `STRIP_BREATHING` (`bandEndsAtRegion`), which is what lets
  the four-line river caption sit whole in the 130 px band under a
  412×700 hand; targets within `MIN_RING_PAD` (6 px) of a viewport edge
  open the ring there (the landscape footer's claim strip / tsumo).
- **One glow mesh, and casters are per instance** (round-6 lows). The
  cue halo (disc / band) and the discard-hint frame are two quads of
  *one* `TableScene.glow` mesh — one `MeshBasicMaterial` with RGBA
  vertex colours over one canvas atlas (`buildGlowAtlas`, 32 px
  gutters) — so a hint state costs the table's 12 draw calls, not 13;
  `hintMarkerRect` projects the frame from `hintPoseM`, so the
  `three-table.spec.ts` "hugs the face" assertion is unchanged. The tile
  pool's shadow pass is `materials.createTileDepthMaterial` with an
  instanced `aShadowCast` switch: a tile sinking through the felt
  (`vanish` / `rise`) leaves the casters once its top is within
  `choreography.SHADOW_CAST_FLOOR` (0.15) of the plane
  (`orientedBoxTop` / `sinkCastsShadow` — the felt speckled light where
  a caster's top face tied with its shadow depth), and the **held
  portrait hand never casts**: it floats in a near-camera frame, and the
  fitted river zoom's nearer camera put that frame inside the key
  light's shadow frustum, where its two rows threw a dark band across
  the left river. `TableDebugTile.top` / `castsShadow` expose the rule.
- **The river zoom frames the rows present, grow-only**
  (`cameraPresets.riverZoomBlock` / `growZoomBlock` /
  `fitZoomBlockToShelf`): each river's rows + 1 and columns + 1, capped
  at the reserved three-row block (`ZOOM_BLOCK_RESERVED`), unioned in
  world space — the side arms bound the far / near edges, the near / far
  rows the width. The shell holds the block grown-only while a zoom
  lasts (a claim takes a tile back out of a river) and clears it when
  the zoom ends or the hand has no discards. The meld shelf follows the
  block (`zoomMeldShelf(scale, width, block)`, `LayoutOptions.zoomBlock`)
  — past its near edge, right-aligned inside its half-width — and the
  block widens so four melds never lie under `SHELF_MIN_SCALE` (1×).
  Short phones stay height-bound (the toast slot stays the strip); on
  the tall phone a melds-out zoom still keeps the strip: the shelf takes
  ~66 of the ~105 px of felt under the block (see the `zoomSlotTop`
  note in `Table3DShell`).
- **Carve fade is in face device px** (`materials.INLAY_FADE_PX` 56 /
  `INLAY_FULL_PX` 76, `facePx = uCellScale / fwidth(vAtlasUv)`): the
  48 px desktop hand keeps its printed rings (no relief), the phone's
  held hand (≥ 80 px) keeps the carve, rivers (≤ 40 px) are untouched.
  Independent of the atlas raster scale, unlike the old texels-per-px
  fade.
- **Desktop sort control stops at the felt's near-right corner**
  (`HudRects.feltNearRight` → `ActionRow.sortInset`), off the rail's
  bottom-right mitre; the portrait pill carries "N left · 14 dead"
  (`StatusPill.deadAlways`); the breakdown header takes display names
  (`ScoringBreakdownModal.nameOf`).
- **Shot tooling under load**: the desktop and portrait recipes stall
  on the `Start match` / dice-dismiss clicks when the box's load
  average is ≳ 15 (four agents shooting at once) — rerun with
  `SHOT_TIMEOUT_SCALE=4` rather than reading a "drive: locator.click"
  FAIL as a regression. `match-river-zoom-four-melds` (seed 5752, two
  pengs from bot 1 then two chis from bot 3 — play resumes from the
  seat *after* the claimer, so bot 1 moves twice before bot 3 does) and
  `match-river-zoom-sink` (×200 slow motion, 45 s) are the new table
  recipes.
- **Landscape table is a 27° camera over an inset pinwheel** (round-6
  landscape items). `TABLE_CAMERA['phone-landscape']` dropped from 31°
  to 27° so the far seat's rail-standing melds (now on the rail's inner
  half, `RAIL_MELD_Z` = `FELT_HALF` + 0.35) sit ≥ 8 px under the 46 px
  chrome row (tops at y ≈ 58, from 35): with the hand pinned to the
  footer the far side only comes down by foreshortening — a higher or
  longer lens pushes it up, a wider one shrinks the tiles under 44 px.
  The **side walls step in `SIDE_WALL_IN_LOW` (0.6)** on landscape
  (`LayoutOptions.sideWallIn`, `wallSlotPosition(ref, me, sideWallIn)`):
  a two-high stack's top outer edge casts onto the felt at |x| ·
  cy / (cy − 1.24) ≈ 1.17 |x|, so from 9.16–9.52 it reached 10.7–11.1 —
  past a flat side meld's inner edge (10.47) whose outer edge is 0.07
  off the felt's edge, i.e. no step of the *row* could ever clear it;
  the walls move instead, their tips with them (`rowLeftLimit(own, gap,
  tipIn)` for the user's / far seat's rows, `rowTuningFor(cam,
  sideWallIn)` for the hand's corner shadow), and only the *right*
  seat's near end keeps the camera-sized overhang gap — the far and
  left seats' tips cast away from their rows and keep the 1.0 floor
  (they used to slide 0.47 for nothing). The left seat's far-end melds
  lie *behind* its rack from the low camera, whose end tile's outline
  drifts outward over the meld's outer half for ~1.5 units, so they keep
  `SIDE_MELD_GAP_BEHIND` (1.8, `LayoutOptions.leftMeldGap`) instead of
  `MELD_GAP`. `__MAHJONG_TABLE_3D_DEBUG__` tiles now carry `corners`
  (world + screen box corners, `TableScene.tileCorners`) — silhouette
  checks need the wall's top edge *at the meld's screen row*; a nearer
  stack's whole-box rect reaches ~12 px further out and reads as a
  false overlap. Recipes `match-far-meld` (seed 25, seat 2 pengs) and
  `match-left-meld-heel` (seed 49, seat 3) exist because `match-mid-hand`'s
  melds depend on bot timing; a scripted bot claim needs the user as
  dealer (`startHand` picks the dealer by dice per seed — check
  `state.dealer`, not the fixture's default).
- **The landscape hand's top meets the near wall's stack seam on every
  camera — do not re-attempt "felt between the hand tops and the near
  wall" by camera or footer.** Both edges are ≈ 1.2–1.4 above the felt
  (a tile's silhouette top is insensitive to its lean) 1.55 apart, so
  for elevation e the hand top sits (1.3 · cos e − 1.55 · sin e) above
  the seam's felt line: +0.47 units (≈ 20 px) at 27–31°, still +0.28 at
  39°, and 6 px of felt would need the wall 1.2 units nearer the centre
  — which puts the user's third river row behind it (its top edge line
  crosses the row at y ≈ 1.0) — or the hand 1.2 nearer the camera, past
  the felt's edge (its front foot is already at 11.65 of 11.9). A nearer
  wide-angle camera (dist 12, fov ~70°) gets to −7 px while shrinking
  the table to 680 px with void columns. The tangency moves ±3 px
  between 25° and 35° (hand top ≈ the level seam at 28°); treat it as
  the landscape composition and reason about "the hand in front of the
  wall" with occlusion and the 0.85 `nearWallDim`, not a gap.
- **Portrait drift field lives in the hero band's margins** (round-6
  menu). A 412×700 phone's only open ground beside the title, rack and
  card column is the band's two side margins (≈ 36 / 16 px) plus the
  corners above and below the dice, so portrait: sits the plane deeper
  (`layout.driftDepthRange` 34–66 units → r ≈ 8–12 px) with thinner
  fog (`driftFogDensity` 0.6×; the hero's `fogDensity` is untouched),
  floors the field at the band's bottom edge (`DriftKeepOut.y2` from
  `driftKeepOutFor(..., bandBottom)` — wraps re-enter at the band top
  so tiles cycle through the margins instead of a lap under glass),
  drifts vertically only, keeps out of the tiles' box **and each die's
  disc** (`RackFootprint.dice`, `DriftScene.rackRects`) rather than the
  joint box, fades DOM rects over a 10 px ramp
  (`OCCLUDER_BAND_PX_PORTRAIT`), and packs the columns far-first in
  lattice order (`SPREAD_PORTRAIT` 1.2, 56 × 96 lattice — a drifting
  column always has a tile mid-fade at an end, so the margins hold 8–9
  spots for 6 whole tiles at any moment). The dice in that keep-out are
  the hero's *live* discs (`heroDice.ts`, published from `writeDice`):
  the dice keep-out nudge moves them off the layout's slots. Reduced
  motion caps the frozen tilt (`FROZEN_TILT`) so no tile freezes
  edge-on. `__MAHJONG_MENU_DEBUG__.rackTiles` is the tiles-only box;
  `three-menu.spec.ts`'s `overRack` checks that plus `diceRects`, and
  asserts ≥ 6 whole tiles at 412×700 (≥ 4 frozen). A viewport's class
  is `classifyViewport(width, height)` — a rotated phone (700×412,
  aspect 1.7) is a landscape phone, not `wide`, so it keeps the two-row
  rack; the landscape lobby's secondary rows wrap below
  `LANDSCAPE_TIGHT_ROW_MIN_W` (`phone-landscape-short` is the 700×412
  shot viewport). Below 640 px wide (`landscapeStacks`) that lobby has
  no hero band: it mounts neither the canvas nor the classic fan.
- **Sheet fold cue ends in a flat strip; portrait sheets stop at 78 %**
  (round-6 settings). `SheetBody`'s chevron sits in the fade's bottom
  `SHEET_CUE_STRIP_PX` (16) at `SHEET_CUE_STRIP_ALPHA` (0.96) of the
  sheet fill (`sheetCueGradient`), so copy scrolls under the glyph;
  glass bottom sheets on portrait phones cap at `SHEET_PHONE_MAX_FRAC`
  (`sheetMaxHeightFrac` — landscape phones and the centred / side
  panels keep 90 %); every glass `Switch` (settings rows, the lobby's
  `RulePanel`) takes `sheetTheme.glassSwitchProps()` — gold track,
  ivory knob (RN-web's default on-knob is teal).
- **Portrait seams are projections too** (round-6 portrait follow-up).
  Three more contacts the felt-space constants could not close:
  - *A side seat's melds ↔ its rack* (`layout.sideMeldGapFor`, passed
    through `LayoutOptions.sideSeamCamera` — portrait only). The round-6
    critic's "left seat's meld row meets the left wall's heel stack
    end-on" was the seat's own **rack**, not a wall: the left seat's
    melds lie at its far end, and its standing rack's far-end tile
    (1.4 high) casts `(cz − z) · h / (cy − h)` ≈ 1.4 units along the
    row onto the felt from the 412×700 camera (46 up, 47 back) while
    the flat meld's near top edge casts 0.65, so the 0.55 `MELD_GAP`
    read as 0–0.8 px and the rack's silhouette ran over the meld's end.
    The felt that counts is between the rack's shadow and the meld's
    near *bottom* edge — the flat tile's ivory side face fills a gap
    that only clears its top face, and the projected boxes then still
    overlap (a first cut at 0.55 of "top-face felt" left the rack's
    box 1.6–2.2 px over the meld's). The seam is now
    `(felt + kR · (cz − z)) / (1 + kR)` with `felt` sized in px
    (`cameraPresets.sideSeamFeltFor`, `SIDE_SEAM_FELT_PX` 4 at the far
    seam's depth scale): ≈ 1.75 at 412×700, 1.95 at 360×640, 1.15 on
    the tall phone at 70° — a wide seam, but two objects; the right seat
    (melds at its near end, only its own meld's top face casting onto
    the gap) gets ≈ 0.95–1.15. A row that would run past `ROW_END_LIMIT`
    (11.5) gives the seam back. Stepping the row *out* instead is not
    available: the portrait frame is ±11.75 and a side meld's outer edge
    is already at 11.53. The low landscape camera would ask ~5 units
    and keeps `MELD_GAP`. `match-left-meld` (seed 33, bot 3 pengs)
    shoots it.
  - *The near tip's felt in px* (`cameraPresets.rowOverhangFeltFor`,
    `ROW_OVERHANG_FELT_PX` 5 → `rowTuningFor(cam, felt)`): 0.4 world
    units of felt is 4.8 px of depth at 412×700 but ~4 at 360×640;
    the 360×640 phone now takes ≈ 0.52.
  - *The held 1.3× melds lie on the near rail* (`OWN_MELD_Z_HELD`,
    `OWN_MELD_RIGHT`), not on the felt: the strip between the yawed
    wall's outer face (9.88) and the rail (11.9) is 2.02 units, a 1.3×
    flat tile takes 1.77 of it and its 0.8-high top face casts another
    0.57 toward the wall from the 55° camera, so it covered the wall's
    foot by ~4 px. On the rail 3–25 px of felt show. A kong's
    fourth tile lies across the row there and steps toward the player
    (`KONG_TOP_STEP_HELD`), or its top would cover the wall's foot on
    the shortest phones; 2.7 px show at 320×568. The zoom shelf and the
    other seats keep it square on the tile below.
- **The zoom hides the dealer chip and seats the shelf in the reserved
  row** (round-6 portrait follow-up). The chip's portrait spot (in front
  of the near wall's heel) is in the held hand's band under the plan
  view, so `TableScene.applyZoomBlend` sinks it `CHIP_SINK` (plus the
  rail's height when it rests there) with the rail on the walls' beat
  (hidden once under, `castShadow` off within `SHADOW_CAST_FLOOR`) — `TableDebugSnapshot.chip` exposes it. The meld
  shelf lies `SHELF_GAP` past the user's *own* river's last row present
  (`ZoomShelfBlock.ownNear`, filled by `riverZoomBlock` / grown by
  `growZoomBlock`) — i.e. in the row the block reserves for the next
  discard — so it reads as the river's next row (3–4 px under it, 10–12
  above the hand at 412×700 / 360×640; 3.5 / 145 on the tall phone; a
  claimed tile lies turned, so its edge is 8–11 px under the river)
  instead of 39–75 px under the river and 13 above the hand; the frame
  pins `block.near` plus the shelf's overrun above the hand, so a
  short phone's zoom is tighter than before. A discard landing in that
  row grows the block and moves the shelf out with it. The left seat's
  river runs down beside that row (`ZoomShelfBlock.leftNear`): from its
  fifth tile, one or two melds take the width right of it (two shrink from
  1.3× to about 1.2×), and three or four, too wide for that at 1×, move down
  past its end.
- **The rivers' press area follows the settled discards** (`HudRects.riverTap`,
  portrait only). A 20th discard lies past the ±7.6 square inside the walls,
  which stays the lessons' `shared-discards` target; the button inside it grows
  to the box around the discards' slots, between the header and the hand.
- **The wall's draw target makes way for discards** (`picking.wallTargetRect`,
  resting portrait view only). The tile is 10–20 px wide on small phones, and
  a 44 px box centred on it lay over the next river: a hold or tap there drew
  a tile. The box now sits where it covers least of the printed faces, with
  the wall tile whole inside it. Where a face lies over the tile's side, the
  box may stop at that face's edge, but always holds the tile's upper side and
  middle. It is cut back only if it would still take the middle of a face.
  Lessons keep the centred box.
- **With three melds out the zoom takes the held hand's empty row**
  (`zoomBlockForHand`, `RiverZoomBlock.oneHeldRow`). From then on the hand
  is one row for good, so the frame's near limit drops by a row: river tiles
  grow by a quarter to a third on short phones, nothing changes on tall ones,
  where the width is the limit. The hand's own place, the resting view, the
  toast check (`heldHandTopPx`, two rows) and replays do not follow it.
- **A river can hold more than 19 tiles** (claims skip other seats' draws; 22
  is reachable). On portrait an eighth tile in the last row would leave the
  zoom's frame, so that row alone shrinks to the width of seven
  (`layout.riverLastRowFit`). Desktop and landscape keep extending it.
- **Lobby fold snaps to a row** (`hud/LobbyGlass.useFoldSnap`,
  `data-lobby-row` on seat cards and bot-skill rows): when the portrait
  panel overflows and a row straddles the scroll region's bottom edge at
  rest, the region's `maxHeight` ends `FOLD_ROW_GAP` above that row —
  measured once per size / content key, like `usePortraitRulesCollapse`.
- **Contact glow: widen before brightening** (`textures.CUE_BAND_SIGMA`
  0.32, `CUE_HALO_BAND_OPACITY` 0.75): from the 44° desktop camera the
  standing tiles hide the band's centre line, so a narrow gaussian
  (σ 0.24, 11 % at the edges) showed as two end pools whatever the
  opacity; the quad's extent is unchanged (tiles' back edge → rail
  foot), only its edges carry more of the light.
- **Portrait's zoom has a ground behind the header and the tray**
  (`header-ground`, `tray-ground`). It comes with the tap and stays on the
  way back until the far rail is below the names (`tableUnderHud`). Only
  the zoom sets it: a short phone's far rail rests exactly on the header's
  edge (84 px), so a plain comparison there would blink.
- **Portrait's lower band is 152 px under the hand on every phone**
  (`portraitMetrics`): gap 8 (the rack's lip takes 6), tray 84, gap 4,
  footer 44, pad 12. The tray's height is the tallest thing it ever holds,
  kong buttons over the coach's line (44 + 4 + 36), so nothing in it may
  grow and the hand never moves. At rest it is one row of two equal cells
  (`tray-row`): the last discard and the turn, mirrored for a left thumb.
  Data there is plain text. Solid gold means the next move, and there is
  one such control at a time: Draw is in the tray, or with the one-thumb
  controls when those are on.
- **A tall phone looks down at 74°, not 70°** (`PORTRAIT_ELEV_TALL_DEG`).
  Its table is as wide as the screen, so height the HUD gives up cannot
  make the tiles wider. The steeper view turns some of it into taller
  faces: a far discard is 5 % taller (21.6 × 26.5 px at 390×844), and
  the rest is felt. The pitch eases in over the first
  `PORTRAIT_ELEV_EASE_PX` of spare height, so no size sits on a step.
  Large safe areas leave less (390×844 with 47 + 34 px stays at 70°), and
  short phones are below 70° as before. Past 74° the far rail rises into
  the toast slot. The frame grew from ±11.6 to ±11.75 with it, because
  the nearest side meld was cut 1–3 px.
- **Any discard reads in the tray without zooming** (`browseDiscards.ts`).
  Hold or slide on the rivers, slide up from the tray's tile (14 px a
  discard, newest first, and less only when the oldest would be out of
  reach), or use the arrow keys on the river button. The
  tray's tile, thrower and name change, and `browse-frame` goes round the
  tile's face on the board. Letting go shows the newest again. A tap still
  zooms: only a hold (400 ms) or a slide (over 12 px) swallows its click.
  The choice is tied to the hand and its discards, so a bot's draw leaves
  it alone and a new or claimed discard ends it in the same render. The
  pointer is captured on the way down, and a child's bubbling
  `lostpointercapture` is ignored. It is off whenever the tray
  shows something else (a call, the coach, a lesson, a result, the deal).
  A press picks from the tiles' faces, not their boxes: a box takes in the
  tile's side, which on a short phone lies over the next tile's face, so
  the tile shown would not let go. The faces are projected when a press
  first asks and kept until `reproject` sees something move. Otherwise only
  the framed tile's face is, when it is chosen and while the camera moves,
  so the loop still sleeps at rest.
- **Tiles meet the felt** (`table/contactShadows.ts`): the key light's
  shadow map darkens one side of a tile only, so the lit side looked as if
  it floated. One instanced quad per tile on the felt adds the shading,
  one draw call and one program for all 136. It fades as a tile lifts off
  or sinks through the felt, and the held hand has none.
- **A tile is two slabs**: the sides show the coloured back behind the
  ivory (`materials.BACK_LAYER`), so a skin's colour reads on every side.
  The slab swaps ends for a tile that shows `BACK_CELL` on +Z. With no
  ivory border round a back, the darker rim is what separates the tiles
  along a wall. `setTileFeltBounce` tints the tiles' feet with the felt's
  colour. It measures height from y = 0, so only a scene whose felt lies
  there should turn it on.
- **Never vary wear or finish by tile id**: a mark on a back would let a
  player recognise a hidden tile.
- **Keep a full table smooth**: the chip's work grows with the tiles on the
  felt, and no script timing shows it. The tiles are drawn before the felt
  (`renderOrder`), so what they hide is never shaded. Work that depends on
  a tile's size on screen has to end early for a small one: the carved
  relief costs four texture reads, and no discard is big enough to show it.
- **Motion starts when it is seen**: `TableScene.sync` runs inside a page
  render, and the first frame comes after it. `Choreographer.postpone`
  moves the flights to that frame. After a rest the springs take the
  loop's `dt`, not the time since the last frame.
- **`'calm'`**: a glow that breathes returns it from `update`, a tile that
  moves returns `true`. Cues pulse for longer than a bot thinks, so
  before this the table drew at the full rate through the whole hand.
- **Measuring**: compare two builds in one browser, taking turns. On a shared
  graphics chip two runs minutes apart differ by more than most changes save.
- **One picture for the rail** (`table/railMaterial.ts`): grain relief, the
  difference in shine, the brass and the worn edges are all worked out from
  the grain texture and the place on the rail. It is the table's twelfth
  program and its twelfth texture is taken too, so the next effect has to go
  into a material that is already there.
- **Thin ivory glows**: `vBevel` is 1 along a tile's rounded edges. It adds
  a little warm light and shine there, the same on every tile.
- **The felt** (`table/feltMaterial.ts`): on the `high` tier a tile's
  shadow is crisp at its foot and softer further off. The felt reads how far
  away the caster is from the shadow map's colour half, so anything that
  casts on it needs `createCasterDepthMaterial` (or the tiles' own) as its
  `customDepthMaterial`. It shades no other surface, and the felt must not
  cast. Phones keep the plain shadow: it took about 4% of a frame there and
  could hardly be seen. A faint sheen runs on every tier.
- **Tried and dropped**: blending shifted patches of the weave (it cost reads
  on every pixel and changed the picture by less than 1 in 255; the streaks
  were ruled lines in the shade map), and an edge glow that follows the light
  (the key light is behind the camera, so nothing is lit from behind).
