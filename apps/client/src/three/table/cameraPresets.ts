import type { Meld, Seat } from '@mahjong/game-logic';
import type { CameraPreset } from '../core/camera';
import { TILE_D, TILE_H, TILE_W } from '../tiles/dimensions';
import {
  DRAWN_GAP,
  FELT_HALF,
  HAND_PITCH,
  HAND_TILT,
  HAND_Z,
  HELD_ROW_GAP,
  HELD_ROW_MAX,
  HELD_ROW_UNITS,
  type HeldHandFrame,
  type HeldRowFit,
  heldRowSplit,
  OWN_HAND_Z,
  ownRowSpan,
  RAIL_H,
  RAIL_WIDTH,
  RIVER_COLS,
  RIVER_LAST_ROW_MAX,
  RIVER_NEAR_EDGE,
  RIVER_ROWS,
  ROW_OVERHANG_FELT,
  type RowSpan,
  relOf,
  riverMetrics,
  riverZ0,
  rowTuningFor,
  SIDE_MELD_RACK_FELT,
  SIDE_WALL_IN_LOW,
  STAND_Y,
  toWorld,
  WALL_D,
  WALL_END,
  WALL_OVERHANG_INNER,
  ZOOM_BLOCK_PAD,
  type ZoomShelfBlock,
  zoomShelfXHalf,
} from './layout';

/**
 * Camera presets per viewport class. Numbers were tuned against the
 * table metrics in `layout.ts` (hand row at z ≈ 10.5, walls at 8.8,
 * rail out to 13): phone portrait frames the *whole* table (both side
 * rails, every seat's melds) and lifts the user's hand off the table
 * into a near-camera "held hand" (see `heldHandFrameFor`); phone
 * landscape sits lower and wider; desktop is the cinematic 3/4 view.
 */
export type ViewportClass = 'phone-portrait' | 'phone-landscape' | 'desktop';

export function classifyViewport(width: number, height: number): ViewportClass {
  if (width >= 768 && height >= 600) return 'desktop';
  return width > height ? 'phone-landscape' : 'phone-portrait';
}

/**
 * Fixed presets for the wide viewport classes. Portrait is computed
 * per viewport instead (`portraitCameraFor`) because it must fit the
 * table into the band the HUD leaves between the seat strip and the
 * held hand.
 */
export const TABLE_CAMERA: Record<Exclude<ViewportClass, 'phone-portrait'>, CameraPreset> = {
  // Solved numerically (27° camera elevation, 19 units from the target)
  // for a 915×412 viewport: a hand tile is 44.1 CSS px wide at its
  // centre depth (45.3 across its projected box — the 44 px touch floor
  // either way) with its bottom edge at y ≈ 359.5 — 7.5 px above the
  // 45 px footer strip that hosts the claim bar (round-3: at y ≈ 364 the
  // strip's border touched the tiles) — the far wall's top edge at
  // y ≈ 79 and the far seat's rail-standing melds' tops at y ≈ 58, ≥ 8
  // px under the 46 px chrome row (round-6: at 31° / 45 px tiles the
  // melds stood at y ≈ 35, inside the row of pills). Lower than the
  // round-3 31° by 4°: with the hand pinned to the footer the far side
  // comes down as the table foreshortens (≈ 6 px per degree at the far
  // rail), the one lever that moves it without shrinking the tiles; the
  // river's flat faces lose 9 % of their height (sin 27° / sin 31°),
  // which the landscape zoom exists for. Not higher: the hand's
  // silhouette top (≈ 1.3 above the felt for any lean) meets the near
  // wall's stack seam on every camera between 25° and 35° — see the
  // CLAUDE.md note on the landscape hand / near-wall tangency.
  'phone-landscape': { position: [0, 8.63, 20.67], target: [0, 0, 3.72], fov: 42 },
  // Cinematic 3/4 view with the full table in frame.
  desktop: { position: [0, 22, 25], target: [0, 0, 1.5], fov: 40 },
};

// ─── Portrait (computed) ───────────────────────────────────────────
/**
 * Half-width of the table with its side seats: their rows stand at
 * |x| = HAND_Z and their flat melds reach |x| ≈ 11.53. Every upright
 * screen shows at least this much to each side.
 */
export const PORTRAIT_X_HALF = 11.6;
/**
 * Half-width of the world the portrait camera frames edge to edge at the
 * *target* depth. The near half of the table projects larger than that
 * plane, so a frame of `PORTRAIT_X_HALF` cut 1–3 px off a side seat's
 * nearest meld tile. This one keeps its box within half a px of the edge,
 * and the tile's rounded corner inside it. The wood rails still crop
 * off-screen.
 */
export const PORTRAIT_FRAME_X_HALF = 11.75;
/**
 * Camera elevation, degrees. 70° (round-2: down from 76°) shows the
 * walls' front faces, the rail bevels and the side rows' tops-vs-sides
 * so the table reads as an object rather than a flat plan, while the
 * keystone stays mild (near/far scale ratio ≈ 1.06) so the side rows
 * fit at both ends and river glyphs stay near face-on. The frame is
 * width-bound: the side seats' rows (|x| ≈ 11.6 at their near end) must
 * fit, which fixes the scale at ≈ 17 CSS px per unit on a 412 px phone
 * regardless of elevation. `PORTRAIT_ELEV_TALL_DEG` takes over where that
 * leaves height to spare.
 */
export const PORTRAIT_ELEV_DEG = 70;
/**
 * Elevation on a phone whose band is taller than the table. The table is
 * width-bound there, so a steeper view is the one way to spend that height
 * on the tiles: a far discard gains 5 % of its height. The walls keep four
 * fifths of the front face they show at 70°, and past this the far rail
 * would rise into the toast slot at 390×844.
 */
export const PORTRAIT_ELEV_TALL_DEG = 74;
/**
 * Spare height, CSS px, at which the tall elevation is reached. It eases in
 * from `PORTRAIT_ELEV_DEG`, so no phone size sits on a step; the 4° use up
 * about a third of this.
 */
const PORTRAIT_ELEV_EASE_PX = 40;
/**
 * Lowest elevation the portrait camera drops to on short phones. A phone
 * *in a browser* (1080×1830 device px once the address bar and system
 * bars take their share — ≈ 412×700 CSS px) leaves the table a band of
 * ~290 px between the seat strip and the held hand, where the 70° view
 * of a width-bound table (rail to rail ≈ 26 units) needs ~460. Instead
 * of zooming out until it fits (round-5 feedback: a 280 px table with
 * 65 px void columns and 13 px river tiles), the camera pitches down
 * until the near rail's corners just fill the width (`portraitFitFor`):
 * the table foreshortens into the band, the rails stay flush with the
 * viewport edges and a river tile keeps ~19 px. 50° is the floor: below
 * it the far river's glyphs (upside down, foreshortened to sin 50° ≈
 * 0.77 of their height) stop reading; only the 360×640 class goes
 * further down by zooming out a little at the floor.
 */
export const PORTRAIT_ELEV_MIN_DEG = 50;
export const PORTRAIT_FOV = 44;
/**
 * Portrait discards render 36 % larger than the other table tiles: the
 * full-table view is width-bound at ~17.8 CSS px per tile, and the river
 * is the one zone the player reads at a glance — 1.36 puts a river tile
 * at ~24 CSS px on a 412 px phone (the far row, foreshortened, ~22.5),
 * where the bold-cut 萬 numerals (`faceAtlas.drawMan`) read rather than
 * get guessed (round-4 #1: up from 1.3). It is the most six columns ×
 * three rows can take: with the first row's near edge pinned a fifth of
 * a tile off the plate (`layout.RIVER_NEAR_EDGE`) the third row's far
 * edge lands at 7.92 < 8.12 (the wall's inner edge), a 19th discard's
 * right edge at 8.06, and the dealer chip's pocket beyond the pinwheel
 * arm still clears the wall (`TableScene.CHIP_RADIUS`).
 */
export const PORTRAIT_RIVER_SCALE = 1.36;
/**
 * Where the table centre sits in the band (0 top … 1 bottom). A touch
 * above centre: the far half of the table foreshortens, so 0.485 leaves
 * the visible rail-to-HUD gaps equal above (toast slot) and below
 * (apron) instead of ~100 / ~80 px.
 */
export const PORTRAIT_BAND_BIAS = 0.485;
/** Top of the chrome row on portrait, CSS px under the device inset. */
export const PORTRAIT_CHROME_TOP = 4;
/** Height of the chrome row on portrait: one full touch target. */
export const PORTRAIT_CHROME_H = 44;
/**
 * Top of the score strip on portrait. It follows the chrome row without a
 * gap: the row's marks are drawn well inside their touch targets, and the
 * strip itself takes no taps.
 */
export const PORTRAIT_STRIP_TOP = PORTRAIT_CHROME_TOP + PORTRAIT_CHROME_H;
/** Height of the score strip, CSS px. */
export const PORTRAIT_STRIP_H = 32;
/** Space under the score strip, CSS px; the zoom header's bottom padding. */
export const PORTRAIT_STRIP_PAD = 4;
/** Top of the table band on portrait: everything above it is chrome. */
export const PORTRAIT_BAND_TOP = PORTRAIT_STRIP_TOP + PORTRAIT_STRIP_H + PORTRAIT_STRIP_PAD;
/** Gap kept between the table band and the held hand's top edge. */
export const PORTRAIT_BAND_GAP = 8;
/**
 * Portrait full table: the width-bound table is shorter than the band
 * between the seat strip and the held hand, so instead of centring it
 * (≈ 90 px of void above *and* below — round-2 #3) the far rail's top
 * edge is pinned this far under the seat strip. A 52 px toast, its
 * bottom 6 px above the far rack's tops, needs at least 38 px here: the
 * rack's top edge projects 27 px below the rail's, so rail = strip + 6 +
 * 52 − 21 − 1. The other 18 px are what the chrome band gave back when it
 * went from 106 to 84 px: tall phones keep their table where it was, with
 * the apron below at its 24–44 px, and short ones get a larger table. The
 * rest of the slack that used to sit here is spent below the table:
 * a lit ~38 px apron, a taller held-hand row gap and a 96 px action tray
 * (`HELD_ROW_GAP`, `PORTRAIT_TRAY_H`). Falls back to the centred fit
 * when the table fills the band (short phones).
 */
export const PORTRAIT_FAR_RAIL_GAP = 56;
/** Least apron (near rail bottom → hand top) the pinned view may leave. */
export const PORTRAIT_APRON_MIN = 12;
/** The far rail's top-back edge (world). */
export const PORTRAIT_FAR_RAIL_POINT: [number, number, number] = [
  0,
  RAIL_H,
  -(FELT_HALF + RAIL_WIDTH),
];
// ─── Portrait river zoom ───────────────────────────────────────────
/**
 * Elevation of the portrait *river zoom* (tap the discards): a near
 * plan view. Round-FB4 feedback ("zooming into the table should present
 * a more top-down close-up view of the discard tiles") — the resting
 * view's 50–70° pitch read the far river upside down and foreshortened
 * (sin 55° ≈ 0.82 of a tile's height at 412×700) with a visible
 * keystone across the block. At 84° every river's glyphs are face-on
 * (≥ 0.99 of their height) and the block projects as a square; the
 * last 6° keep a hint of the tiles' front faces so the rivers still
 * read as objects, and keep the look-at's up vector off the pole.
 * Fixed across phone sizes: the frame (`riverZoomFrameFor`) gives
 * ground on short phones instead of the pitch, so the zoom is the same
 * view everywhere, only nearer or farther.
 */
export const ZOOM_ELEV_DEG = 84;
/**
 * Tightest half-width the zoom frames at the target depth: the four
 * rivers' furthest rows (`riverMetrics(PORTRAIT_RIVER_SCALE).farEdge`
 * ≈ 7.92 — the third row's far edge at the portrait river scale) plus
 * half a unit of felt, so the side rivers' outer corners (which
 * project ~2 % larger than the target plane, being nearer the camera)
 * land 4–8 px inside a 412 px viewport. Nothing else is in the frame:
 * the zoom hides the walls and the side seats (`LayoutOptions.hideWalls`
 * / `hideSideSeats`), so there is no wall column or rack sliver to veil
 * at the edges.
 */
export const ZOOM_X_HALF_MIN = riverMetrics(PORTRAIT_RIVER_SCALE).farEdge + ZOOM_BLOCK_PAD;
/**
 * World points the zoom frames between, on the camera's centre line: the
 * far edge of the far river's last row, on the tiles' raised faces, and
 * the near river's last row's far edge, on the felt. A face there projects
 * 6–11 px above its foot, so a pin on the felt left it under the header.
 */
export const ZOOM_FAR_RIVER_POINT: [number, number, number] = [
  0,
  TILE_D * PORTRAIT_RIVER_SCALE,
  -riverMetrics(PORTRAIT_RIVER_SCALE).farEdge,
];
export const ZOOM_NEAR_RIVER_POINT: [number, number, number] = [
  0,
  0,
  riverMetrics(PORTRAIT_RIVER_SCALE).farEdge,
];
/**
 * The near point the zoom pins above the held hand: the block's near
 * edge (`near`, default the reserved near river's last row's far edge),
 * or — with the user's melds on the zoom shelf (`layout.zoomMeldShelf`)
 * — the shelf's near edge `shelfDepth` past it, so the melds sit in
 * frame between the block and the hand.
 */
export function zoomNearPoint(
  shelfDepth = 0,
  near: number = ZOOM_NEAR_RIVER_POINT[2],
): [number, number, number] {
  return [0, 0, near + shelfDepth];
}
/**
 * The far point the zoom pins under the header: the raised faces' edge at the
 * block's far edge (default the reserved line).
 */
export function zoomFarPoint(far = -ZOOM_FAR_RIVER_POINT[2]): [number, number, number] {
  return [0, ZOOM_FAR_RIVER_POINT[1], -far];
}

/**
 * The river block the portrait zoom frames: half-width (world x, the
 * frame's `ZOOM_BLOCK_PAD` included) and the far / near edges (world
 * |z|, no pad — the header and hand gaps are the pads). The reserved
 * block (`ZOOM_BLOCK_RESERVED`) is the four rivers' full three rows;
 * `riverZoomBlock` fits one to the rows present.
 */
export interface RiverZoomBlock extends ZoomShelfBlock {
  far: number;
  /** The held hand stays in one row: the frame takes the empty row's room (`zoomBlockForHand`). */
  oneHeldRow?: true | undefined;
}
export const ZOOM_BLOCK_RESERVED: RiverZoomBlock = {
  xHalf: ZOOM_X_HALF_MIN,
  far: riverMetrics(PORTRAIT_RIVER_SCALE).farEdge,
  near: riverMetrics(PORTRAIT_RIVER_SCALE).farEdge,
  ownNear: riverMetrics(PORTRAIT_RIVER_SCALE).farEdge,
};

/**
 * The block the four rivers occupy *now*, one step of growth reserved,
 * capped at the reserved block (but for the right seat's 19th tile, 0.14
 * past its far edge). Round-5 critic: early in the hand the
 * zoom framed three empty river rows (1.3× over the resting view on
 * 412×700 for a table with one row per river). Each river with `n`
 * discards is taken as its rows present plus one (a discard landing in
 * a new row does not move the frame at once; `min(reserved 3-row line,
 * last row + one pitch)`) and its columns present plus one, mapped to
 * world space (`toWorld`) and unioned — so the side rivers' arms bound
 * the far / near edges once they fill, and the near / far rivers' rows
 * bound the width. No discards at all reads as the first row coming.
 * `ownNear` is the user's own river's last row *present* (no reserved
 * row) — the line the zoom's meld shelf lies past (`layout.zoomMeldShelf`);
 * `leftNear` is how far the left seat's rows present run beside it.
 * `growZoomBlock` gives the frame its grow-only hysteresis: a claim
 * takes a tile back out of a river, and the frame must not zoom back
 * in. Pure.
 */
export function riverZoomBlock(
  discardCounts: readonly number[],
  me: Seat,
  riverScale: number = PORTRAIT_RIVER_SCALE,
): RiverZoomBlock {
  const m = riverMetrics(riverScale);
  const z0 = riverZ0(riverScale);
  const halfW = (TILE_W / 2) * riverScale;
  const halfH = (TILE_H / 2) * riverScale;
  let maxX = 0;
  let far = 0;
  let near = 0;
  let ownNear = 0;
  let leftNear: number[] = [];
  for (let seat = 0; seat < 4; seat++) {
    const n = discardCounts[seat] ?? 0;
    const rowsNow = n <= 0 ? 0 : Math.min(RIVER_ROWS, Math.ceil(n / RIVER_COLS));
    const colsNow = n >= RIVER_COLS ? RIVER_COLS : n;
    const rows = Math.min(RIVER_ROWS, Math.max(1, rowsNow) + 1);
    if (seat === me) ownNear = z0 + (Math.max(1, rowsNow) - 1) * m.pitchZ + halfH;
    // Past the regular rows the last one runs on, to `RIVER_LAST_ROW_MAX` at most.
    const cols =
      n > RIVER_COLS * RIVER_ROWS
        ? RIVER_LAST_ROW_MAX
        : Math.min(RIVER_COLS, Math.max(1, colsNow) + 1);
    // Owner's frame: the rows march toward the owner (+lz), the columns
    // run to the owner's right (+lx), every row shifted by `m.shift`.
    const lz1 = z0 + (rows - 1) * m.pitchZ + halfH;
    const lx0 = -((RIVER_COLS - 1) / 2) * m.pitchX + m.shift - halfW;
    const lx1 = (cols - 1 - (RIVER_COLS - 1) / 2) * m.pitchX + m.shift + halfW;
    const rel = relOf(seat as Seat, me);
    if (rel === 3) {
      // The last row also takes every tile past the regular rows, in the
      // width of `RIVER_LAST_ROW_MAX` (`layout.riverLastRowFit`).
      leftNear = Array.from({ length: RIVER_ROWS }, (_, row) => {
        const left = n - row * RIVER_COLS;
        const inRow = Math.min(row === RIVER_ROWS - 1 ? RIVER_LAST_ROW_MAX : RIVER_COLS, left);
        return inRow > 0 ? (inRow - 1 - (RIVER_COLS - 1) / 2) * m.pitchX + m.shift + halfW : 0;
      });
    }
    for (const [lx, lz] of [
      [lx0, RIVER_NEAR_EDGE],
      [lx1, RIVER_NEAR_EDGE],
      [lx0, lz1],
      [lx1, lz1],
    ] as const) {
      const [x, z] = toWorld(rel, lx, lz);
      maxX = Math.max(maxX, Math.abs(x));
      far = Math.max(far, -z);
      near = Math.max(near, z);
    }
  }
  return {
    xHalf: Math.min(ZOOM_X_HALF_MIN, maxX + ZOOM_BLOCK_PAD),
    // Not capped: the right seat's 19th tile lies past the reserved line.
    far,
    near: Math.min(m.farEdge, near),
    ownNear: Math.min(m.farEdge, ownNear),
    leftNear,
  };
}

/**
 * The fitted block widened, if need be, so the user's melds lie on its
 * shelf at `layout.SHELF_MIN_SCALE` or more (`zoomShelfXHalf`), never
 * past the reserved half-width. Same object when nothing changes. Pure.
 */
export function fitZoomBlockToShelf(block: RiverZoomBlock, meldsWidthAt1: number): RiverZoomBlock {
  const xHalf = Math.min(ZOOM_X_HALF_MIN, Math.max(block.xHalf, zoomShelfXHalf(meldsWidthAt1)));
  return xHalf === block.xHalf ? block : { ...block, xHalf };
}

/**
 * The block for a hand with `meldCount` melds out. From three on, the tiles
 * left are held in one row for the rest of the hand, drawn tile and all
 * (`heldRowSplit`), so the zoom may come down to that row. Same object with
 * fewer. Pure.
 */
export function zoomBlockForHand(block: RiverZoomBlock, meldCount: number): RiverZoomBlock {
  const oneRow = heldRowSplit(13 - 3 * meldCount, false).length === 1;
  return oneRow ? { ...block, oneHeldRow: true } : block;
}

/** Grow-only hysteresis for the zoom block: `prev` grown to cover `next` (same object when nothing grew). */
export function growZoomBlock(prev: RiverZoomBlock | null, next: RiverZoomBlock): RiverZoomBlock {
  if (!prev) return next;
  const prevOwn = prev.ownNear ?? prev.near;
  const nextOwn = next.ownNear ?? next.near;
  const prevLeft = prev.leftNear ?? [];
  const nextLeft = next.leftNear ?? [];
  const oneHeldRow = prev.oneHeldRow ?? next.oneHeldRow;
  if (
    oneHeldRow === prev.oneHeldRow &&
    next.xHalf <= prev.xHalf &&
    next.far <= prev.far &&
    next.near <= prev.near &&
    nextOwn <= prevOwn &&
    nextLeft.every((near, row) => near <= (prevLeft[row] ?? 0))
  )
    return prev;
  return {
    xHalf: Math.max(prev.xHalf, next.xHalf),
    far: Math.max(prev.far, next.far),
    near: Math.max(prev.near, next.near),
    ownNear: Math.max(prevOwn, nextOwn),
    leftNear: Array.from({ length: Math.max(prevLeft.length, nextLeft.length) }, (_, row) =>
      Math.max(prevLeft[row] ?? 0, nextLeft[row] ?? 0),
    ),
    ...(oneHeldRow ? { oneHeldRow } : null),
  };
}
/**
 * Bottom edge of the zoom header — the seat strip grown into a
 * full-bleed solid band from y = 0 to the top of the table band (see
 * `Table3DShell`'s zoom bar). Everything the plan view puts above it —
 * the far seat's rack — sits behind it.
 */
export const ZOOM_HEADER_BOTTOM = PORTRAIT_BAND_TOP;
/** Felt that shows between the zoom header and the far river's faces, CSS px. */
export const ZOOM_FAR_RIVER_GAP = 4;
/** Felt the near river's last row keeps above the held hand's band, CSS px. */
export const ZOOM_NEAR_RIVER_GAP = 4;
/** Screen y the zoom pins `ZOOM_FAR_RIVER_POINT` to (before the device inset). */
export const ZOOM_FAR_RIVER_Y = ZOOM_HEADER_BOTTOM + ZOOM_FAR_RIVER_GAP;

/**
 * Screen-space top of the held hand block (two rows), CSS px from the
 * viewport top. Independent of the camera by construction (the held
 * frame is built so one tile is `heldHandTilePx` wide and the block's
 * baseline sits `HELD_BOTTOM_PX` above the bottom).
 */
export function heldHandTopPx(width: number, height: number, bottomInset = 0): number {
  const m = portraitMetrics(height, bottomInset);
  const tilePx = heldHandTilePx(width, height);
  const block = (2 * TILE_H + m.rowGap) * tilePx;
  return height - m.heldBottom - block;
}

/**
 * Portrait camera fitted to the viewport: frames x ∈ ±PORTRAIT_FRAME_X_HALF
 * across the full width and centres the table (biased by
 * `PORTRAIT_BAND_BIAS`) in the band between `bandTop` and
 * `bandBottom`. Pure — a function of the viewport + band only.
 *
 * Derivation (near-top-down, so screen scale is ~uniform across the
 * table): px per world unit `ppu = width / (2·X_HALF)`; the distance
 * along the view axis where one unit is `ppu` px is
 * `d = (height/2) / (tan(fov/2)·ppu)`; a world point Δz nearer the
 * camera than the target appears `Δz·sin(elev)·ppu` px lower, so the
 * target's z is chosen to put the table centre at the band centre.
 */
export function portraitCameraFor(
  width: number,
  height: number,
  bandTop: number,
  bandBottom: number,
  xHalf: number = PORTRAIT_FRAME_X_HALF,
  elevDeg: number = PORTRAIT_ELEV_DEG,
): CameraPreset {
  const ppu = Math.max(1, width) / (2 * xHalf);
  const tanV = Math.tan((PORTRAIT_FOV * Math.PI) / 360);
  const dist = Math.max(1, height) / 2 / (tanV * ppu);
  const elev = (elevDeg * Math.PI) / 180;
  const centreY = bandTop + PORTRAIT_BAND_BIAS * Math.max(0, bandBottom - bandTop);
  const offsetPx = centreY - height / 2;
  const tz = -offsetPx / (Math.sin(elev) * ppu);
  return {
    position: [0, dist * Math.sin(elev), tz + dist * Math.cos(elev)],
    target: [0, 0, tz],
    fov: PORTRAIT_FOV,
  };
}

/**
 * Pure world → CSS-px projection of a preset (look-at basis, vertical
 * fov). Mirrors `PerspectiveCamera` + `Vector3.project` closely enough
 * to anchor presets on world points without a three.js object; unit
 * tested against the presets' known landmarks.
 */
export function projectPreset(
  preset: CameraPreset,
  width: number,
  height: number,
  point: readonly [number, number, number],
): { x: number; y: number; depth: number } {
  const pos = preset.position;
  const fwd = norm(sub(preset.target, pos));
  const right = norm(cross(fwd, [0, 1, 0]));
  const up = norm(cross(right, fwd));
  const d: V3 = [point[0] - pos[0], point[1] - pos[1], point[2] - pos[2]];
  const depth = dot(d, fwd);
  const tanV = Math.tan((preset.fov * Math.PI) / 360);
  const aspect = Math.max(1e-6, width) / Math.max(1e-6, height);
  const ndcX = dot(d, right) / Math.max(1e-6, depth) / (tanV * aspect);
  const ndcY = dot(d, up) / Math.max(1e-6, depth) / tanV;
  return { x: (ndcX * 0.5 + 0.5) * width, y: (-ndcY * 0.5 + 0.5) * height, depth };
}

/**
 * Portrait camera with the same scale + elevation as `portraitCameraFor`
 * but panned so `point` projects at screen `y = screenY` (bisection on
 * the target's z — the pan is monotonic). Used by the river zoom to
 * tuck the far wall behind the strip instead of centring the table.
 */
export function portraitCameraAnchored(
  width: number,
  height: number,
  xHalf: number,
  point: readonly [number, number, number],
  screenY: number,
  elevDeg: number = PORTRAIT_ELEV_DEG,
): CameraPreset {
  const ppu = Math.max(1, width) / (2 * xHalf);
  const tanV = Math.tan((PORTRAIT_FOV * Math.PI) / 360);
  const dist = Math.max(1, height) / 2 / (tanV * ppu);
  const elev = (elevDeg * Math.PI) / 180;
  const make = (tz: number): CameraPreset => ({
    position: [0, dist * Math.sin(elev), tz + dist * Math.cos(elev)],
    target: [0, 0, tz],
    fov: PORTRAIT_FOV,
  });
  // Larger tz pans the camera toward +z, moving the scene *up* on
  // screen (smaller y).
  let lo = -40;
  let hi = 40;
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    const y = projectPreset(make(mid), width, height, point).y;
    if (y > screenY) lo = mid;
    else hi = mid;
  }
  return make((lo + hi) / 2);
}

// ─── Landscape river zoom ──────────────────────────────────────────
/**
 * Elevation of the phone-landscape river zoom. The resting landscape
 * camera sits at 31°, where a flat far-row river tile foreshortens to
 * ~8 CSS px tall and its upside-down 萬 numerals smear (round-4 #2).
 * Round 4 lifted the zoom to 50°; round-5 feedback ("when zooming in
 * the view should be more top down to see the discard pile properly")
 * takes it to 62°: a flat tile keeps sin 62° ≈ 0.88 of its height, so
 * the four rivers read near plan-view with upright proportions, and the
 * block still fits the 2.2 : 1 frame between the chrome row and the
 * footer (the camera backs off a little — ~30 px tiles instead of ~34).
 */
export const LANDSCAPE_ZOOM_ELEV_DEG = 62;
export const LANDSCAPE_ZOOM_FOV = 42;
/**
 * Half-size of the square the zoom frames: the rivers' third-row far
 * edge at the wide presets' 1× scale (`riverMetrics(1).farEdge` ≈ 6.4)
 * plus a little felt, so the far wall's stacks stay behind the chrome
 * and the near wall's under the footer.
 */
export const LANDSCAPE_ZOOM_HALF = 6.75;

/** World point the landscape zoom keeps just off the bottom edge: the near wall's inner top edge. */
export const LANDSCAPE_ZOOM_NEAR_POINT: [number, number, number] = [
  0,
  2 * TILE_D,
  WALL_D - TILE_H / 2,
];

/**
 * Phone-landscape river zoom: a `LANDSCAPE_ZOOM_ELEV_DEG` camera whose
 * distance and pan put the river block's far edge (z = −HALF) at
 * `yTop` — under the chrome row — and the near wall's inner top edge
 * (`LANDSCAPE_ZOOM_NEAR_POINT`) at `yBottom`, just past the viewport's
 * bottom, so the whole near wall, the hand row (z ≈ 11) and the near rail
 * leave the frame and the footer pills sit on felt, never on stacks.
 * Nested bisections: for a distance, the pan (target z) that lands the
 * far edge on `yTop` is monotonic in the target; the near point's y then
 * falls as the distance grows. Pure. The ✕ in the chrome row brings the
 * table back.
 */
export function landscapeZoomCameraFor(
  width: number,
  height: number,
  yTop: number,
  yBottom: number,
): CameraPreset {
  const elev = (LANDSCAPE_ZOOM_ELEV_DEG * Math.PI) / 180;
  const make = (dist: number, tz: number): CameraPreset => ({
    position: [0, dist * Math.sin(elev), tz + dist * Math.cos(elev)],
    target: [0, 0, tz],
    fov: LANDSCAPE_ZOOM_FOV,
  });
  const far: [number, number, number] = [0, TILE_D / 2, -LANDSCAPE_ZOOM_HALF];
  const near = LANDSCAPE_ZOOM_NEAR_POINT;
  const panFor = (dist: number): number => {
    // Larger tz pans the camera toward +z, moving the scene *up* (smaller y).
    let lo = -40;
    let hi = 40;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (projectPreset(make(dist, mid), width, height, far).y > yTop) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  // A farther camera spans fewer px per unit, so the near edge rises.
  let lo = 4;
  let hi = 80;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const p = make(mid, panFor(mid));
    if (projectPreset(p, width, height, near).y > yBottom) lo = mid;
    else hi = mid;
  }
  const dist = (lo + hi) / 2;
  return make(dist, panFor(dist));
}

/** Straight-on view of the debug tile sheet. */
export const SHEET_CAMERA: CameraPreset = {
  position: [0, 7.5, 12.5],
  target: [0, 0.5, 0],
  fov: 42,
};

/**
 * Sheet camera that fits the 9-column sheet (≈ 11.3 world units wide)
 * at any aspect: distance scales with 1 / aspect, elevation stays ~55°
 * so the leaning faces read square-on.
 */
export function sheetCameraFor(width: number, height: number): CameraPreset {
  const aspect = Math.max(0.3, width / Math.max(1, height));
  const fov = 42;
  const halfTanH = Math.tan((fov * Math.PI) / 360) * aspect;
  // Never closer than 14: the four rows span ±3.8 in z and the near
  // (honours) row would otherwise clip at wide aspects.
  const dist = Math.max(14, 6.1 / halfTanH + 1.5);
  const elev = (55 * Math.PI) / 180;
  return {
    position: [0, dist * Math.sin(elev) + 0.4, dist * Math.cos(elev) + 0.4],
    target: [0, 0.4, 0.4],
    fov,
  };
}

/**
 * Camera preset for a viewport. `topInset` is the device safe-area
 * inset the HUD's chrome is pushed down by (portrait only).
 */
/** The near rail's outer bottom edge (world), on the camera's centre line. */
export const PORTRAIT_NEAR_RAIL_POINT: [number, number, number] = [0, 0, FELT_HALF + RAIL_WIDTH];
/** The near rail's right corner, top edge — the widest projected point of the table. */
const NEAR_RAIL_CORNER: [number, number, number] = [
  FELT_HALF + RAIL_WIDTH,
  RAIL_H,
  FELT_HALF + RAIL_WIDTH,
];
/** Margin the near rail's corners may crop past the viewport edges before the elevation drops. */
const RAIL_FLUSH_PX = 2;

/** Elevation + framed half-width of the portrait full-table camera. */
export interface PortraitFit {
  elevDeg: number;
  xHalf: number;
}

/** Viewport-bound layout the portrait camera fits into (pure). */
export function portraitBandFor(
  width: number,
  height: number,
  topInset = 0,
  bottomInset = 0,
): { bandTop: number; bandBottom: number } {
  return {
    bandTop: PORTRAIT_BAND_TOP + topInset,
    bandBottom: heldHandTopPx(width, height, bottomInset) - PORTRAIT_BAND_GAP,
  };
}

/**
 * Smallest half-width ≥ `PORTRAIT_FRAME_X_HALF` at which the table (far rail's
 * top-back edge to near rail's bottom) fits the band at `elevDeg`, near
 * rail anchored `PORTRAIT_APRON_MIN` above the band's bottom. Wider
 * frames span fewer px per unit, so the rail span shrinks monotonically.
 * `spare` is the band's height that the narrowest frame leaves over.
 */
function portraitXHalfFor(
  width: number,
  height: number,
  bandTop: number,
  bandBottom: number,
  elevDeg: number,
): { xHalf: number; spare: number } {
  const anchorY = bandBottom - PORTRAIT_APRON_MIN;
  // Rail-to-rail room once the apron is spent: far rail top at or below
  // the band's top.
  const bandH = Math.max(1, anchorY - bandTop);
  const span = (xHalf: number) => {
    const p = portraitCameraAnchored(
      width,
      height,
      xHalf,
      PORTRAIT_NEAR_RAIL_POINT,
      anchorY,
      elevDeg,
    );
    return anchorY - projectPreset(p, width, height, PORTRAIT_FAR_RAIL_POINT).y;
  };
  const spare = bandH - span(PORTRAIT_FRAME_X_HALF);
  if (spare >= 0) return { xHalf: PORTRAIT_FRAME_X_HALF, spare };
  let lo = PORTRAIT_FRAME_X_HALF;
  let hi = 60;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (span(mid) > bandH) lo = mid;
    else hi = mid;
  }
  return { xHalf: hi, spare: 0 };
}

/**
 * Portrait fit: the elevation and half-width for a viewport. At
 * `PORTRAIT_ELEV_DEG` the width-bound table (`PORTRAIT_FRAME_X_HALF`,
 * rails cropping off-screen) either fits the band — tall phones, which
 * pitch up toward `PORTRAIT_ELEV_TALL_DEG` as far as it has height to
 * spare — or the camera pitches down (never below `PORTRAIT_ELEV_MIN_DEG`) to the
 * steepest angle at which the fitted frame still keeps the near rail's
 * corners within `RAIL_FLUSH_PX` of the viewport edges: the table
 * shortens on screen without shrinking, so no void column opens beside
 * it. Only when the floor is reached does the frame widen further (the
 * rails then show whole with a little void either side). Pure.
 */
export function portraitFitFor(
  width: number,
  height: number,
  bandTop: number,
  bandBottom: number,
): PortraitFit {
  const fitAt = (elevDeg: number): PortraitFit => ({
    elevDeg,
    xHalf: portraitXHalfFor(width, height, bandTop, bandBottom, elevDeg).xHalf,
  });
  // Rail corner's screen x for a fit: inside the viewport when ≤ width.
  const cornerX = (fit: PortraitFit) => {
    const p = portraitCameraAnchored(
      width,
      height,
      fit.xHalf,
      PORTRAIT_NEAR_RAIL_POINT,
      bandBottom - PORTRAIT_APRON_MIN,
      fit.elevDeg,
    );
    return projectPreset(p, width, height, NEAR_RAIL_CORNER).x;
  };
  const { xHalf, spare } = portraitXHalfFor(width, height, bandTop, bandBottom, PORTRAIT_ELEV_DEG);
  // Width-bound at the default elevation (rails crop): the tall-phone view.
  if (spare > 0) {
    const t = Math.min(1, spare / PORTRAIT_ELEV_EASE_PX);
    return fitAt(PORTRAIT_ELEV_DEG + (PORTRAIT_ELEV_TALL_DEG - PORTRAIT_ELEV_DEG) * t);
  }
  const top: PortraitFit = { elevDeg: PORTRAIT_ELEV_DEG, xHalf };
  if (cornerX(top) >= width + RAIL_FLUSH_PX) return top;
  const floor = fitAt(PORTRAIT_ELEV_MIN_DEG);
  if (cornerX(floor) <= width + RAIL_FLUSH_PX) return floor;
  // Lower elevation → the fitted frame narrows → the corner moves out.
  let lo = PORTRAIT_ELEV_MIN_DEG;
  let hi = PORTRAIT_ELEV_DEG;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (cornerX(fitAt(mid)) > width + RAIL_FLUSH_PX) lo = mid;
    else hi = mid;
  }
  return fitAt(hi);
}

/**
 * Felt between the left wall's tip and the user's row on a wide camera
 * (`RowTuning.ownOverhangGap`). Sized for the preset itself, not the camera
 * `cameraFor` fits to the row, so the row and its camera can't chase each other.
 */
export function ownRowGap(cls: ViewportClass): number {
  return rowTuningFor(
    TABLE_CAMERA[cls === 'phone-landscape' ? cls : 'desktop'].position,
    ROW_OVERHANG_FELT,
    ownRowTipIn(cls),
  ).ownOverhangGap;
}
const ownRowTipIn = (cls: ViewportClass) => (cls === 'phone-landscape' ? SIDE_WALL_IN_LOW : 0);
/** The user's row in a match, for `cameraFor`. */
export function matchRowFor(cls: ViewportClass, melds: readonly Meld[]): RowSpan {
  return ownRowSpan(melds, ownRowGap(cls), ownRowTipIn(cls));
}
/** Screen kept free beside the user's row, CSS px. */
export const ROW_SCREEN_PAD = 8;
/** The user's row on a wide camera, and the screen a camera cut-out takes from its sides. */
export interface WideRow extends RowSpan {
  insetLeft?: number;
  insetRight?: number;
}
/** Top front edge of a hand tile: the part of the row nearest the camera. */
const ROW_EDGE: V3 = [
  0,
  STAND_Y + (TILE_H / 2) * Math.cos(HAND_TILT) + (TILE_D / 2) * Math.sin(HAND_TILT),
  OWN_HAND_Z - (TILE_H / 2) * Math.sin(HAND_TILT) + (TILE_D / 2) * Math.cos(HAND_TILT),
];
/**
 * A wide preset with the user's whole row on screen. The presets fix the
 * vertical field of view, so a narrower window simply sees less to each side:
 * the drawn tile ran off a 667×375 phone, and the first and last tiles off
 * every tablet held upright. The camera first moves sideways, which keeps the
 * tiles their size: on a sideways phone the row sits right of the centre
 * (`RowTuning`), so there is spare screen on its left. Only a row wider than
 * the screen makes it step back. A tablet held upright steps back far enough
 * to show `xHalf` to each side of the table's centre: the side seats' melds.
 * The row keeps its height on screen throughout.
 */
function fitWideCamera(
  base: CameraPreset,
  width: number,
  height: number,
  row: WideRow,
  xHalf: number,
): CameraPreset {
  const focal = height / 2 / Math.tan((base.fov * Math.PI) / 360);
  const depth = projectPreset(base, width, height, ROW_EDGE).depth;
  const min = (row.insetLeft ?? 0) + ROW_SCREEN_PAD;
  const max = width - (row.insetRight ?? 0) - ROW_SCREEN_PAD;
  const fwd = sub(base.target, base.position);
  // Stepping back by a factor puts the row that much further away, and the
  // table's centre line further by the same distance.
  const centre = projectPreset(base, width, height, [0, 0, 0]).depth;
  const back = Math.max(
    1,
    ((row.right - row.left) * focal) / depth / Math.max(1, max - min),
    1 + ((xHalf * focal) / (width / 2) - centre) / depth,
  );
  const scale = focal / (depth * back);
  const pan = Math.min(
    Math.max(0, row.right - (max - width / 2) / scale),
    row.left + (width / 2 - min) / scale,
  );
  if (back === 1 && pan === 0) return base;
  const move = (p: V3): V3 => [p[0] + pan, p[1], p[2]];
  const position = ROW_EDGE.map(
    (v, i) => v + ((base.position[i] ?? 0) - v) * back,
  ) as unknown as V3;
  return {
    position: move(position),
    target: move([position[0] + fwd[0], position[1] + fwd[1], position[2] + fwd[2]]),
    fov: base.fov,
  };
}

/**
 * Camera preset for a viewport. `topInset` is the device safe-area
 * inset the HUD's chrome is pushed down by (portrait only); `row` the
 * user's row of tiles, which the wide cameras keep on screen.
 */
export function cameraFor(
  rawWidth: number,
  rawHeight: number,
  topInset = 0,
  row: WideRow = ownRowSpan([]),
  bottomInset = 0,
): CameraPreset {
  // A host measured before layout (0×0) must still yield a *finite*
  // preset: the rig's springs would otherwise hold NaN forever, and the
  // real size arrives through `resize` a frame later.
  const width = Number.isFinite(rawWidth) && rawWidth >= 2 ? rawWidth : 412;
  const height = Number.isFinite(rawHeight) && rawHeight >= 2 ? rawHeight : 915;
  const cls = classifyViewport(width, height);
  if (cls === 'phone-portrait') {
    const { bandTop, bandBottom } = portraitBandFor(width, height, topInset, bottomInset);
    const { elevDeg, xHalf } = portraitFitFor(width, height, bandTop, bandBottom);
    // Slack in the band: pin the far rail `PORTRAIT_FAR_RAIL_GAP` under
    // the seat strip (toasts sit on the rail; the slack collects as the
    // lit apron above the hand) whenever the near rail then still clears
    // the hand by the minimum apron. A taller table (wide phones, short
    // phones) pins the near rail just above the hand instead and lets
    // the far rail rise toward the strip — the fit above keeps it below
    // the strip.
    const railY = PORTRAIT_STRIP_TOP + PORTRAIT_STRIP_H + topInset + PORTRAIT_FAR_RAIL_GAP;
    const anchored = portraitCameraAnchored(
      width,
      height,
      xHalf,
      PORTRAIT_FAR_RAIL_POINT,
      railY,
      elevDeg,
    );
    const nearY = projectPreset(anchored, width, height, PORTRAIT_NEAR_RAIL_POINT).y;
    if (nearY <= bandBottom - PORTRAIT_APRON_MIN) return anchored;
    return portraitCameraAnchored(
      width,
      height,
      xHalf,
      PORTRAIT_NEAR_RAIL_POINT,
      bandBottom - PORTRAIT_APRON_MIN,
      elevDeg,
    );
  }
  return fitWideCamera(
    TABLE_CAMERA[cls],
    width,
    height,
    row,
    cls === 'desktop' ? PORTRAIT_X_HALF : 0,
  );
}

/** Elevation (degrees) of the portrait full-table camera for a viewport. */
export function portraitElevationFor(
  width: number,
  height: number,
  topInset = 0,
  bottomInset = 0,
): number {
  const { bandTop, bandBottom } = portraitBandFor(width, height, topInset, bottomInset);
  return portraitFitFor(width, height, bandTop, bandBottom).elevDeg;
}

/** The portrait river zoom's camera and the half-width it frames. */
export interface RiverZoomFrame {
  preset: CameraPreset;
  xHalf: number;
}

/**
 * Portrait river-zoom frame: a `ZOOM_ELEV_DEG` plan view over the four
 * rivers, panned so the faces of the far river's last row sit
 * `ZOOM_FAR_RIVER_GAP` under the zoom header, and as near as the viewport allows — the
 * tight `ZOOM_X_HALF_MIN` frame (a river tile ≈ 34 CSS px on a 412 px
 * phone, 1.46× the resting view) wherever the block then also clears
 * the held hand, else backed off until the near river's last row sits
 * `ZOOM_NEAR_RIVER_GAP` above the hand's band (a phone in a browser,
 * 412×700, has ~290 px between the header and the hand for a block
 * that is ~395 px tall at the tight scale: ~26 px tiles, 1.36×). The
 * walls leave the frame: the far wall would be under the header on
 * every phone, the near wall would land between the hand's rows on the
 * short ones (round-5's regression) or cost the zoom itself — keeping
 * it in frame at 84° leaves 1.2× at 412×700 — so the shell hides all
 * four (`LayoutOptions.hideWalls`) and hosts the draw control in the
 * tray. Because the held-hand frame is derived from whichever preset
 * is active, the hand stays put on screen while the table eases in
 * underneath it. With the user's melds out, the zoom lays them on a
 * shelf past the near river (`layout.zoomMeldShelf`) and the point the
 * frame keeps above the hand is the shelf's near edge, `shelfDepth`
 * beyond the river's far edge (`zoomNearPoint`) — a short phone backs
 * off a little more so the melds stay between the block and the hand;
 * a tall phone with room under the block need not move at all. `block`
 * is the river block to frame — by default the reserved three rows;
 * the shell passes the rows present (`riverZoomBlock`), whose tighter
 * half-width and nearer edges are the tight frame and the header /
 * hand anchors instead, so an early-hand zoom is not a plan view of
 * empty rows. With `block.oneHeldRow` the hand's band starts one row lower:
 * the block grows into the room of the row that is not there. Pure.
 */
export function riverZoomFrameFor(
  width: number,
  height: number,
  topInset = 0,
  shelfDepth = 0,
  block: RiverZoomBlock = ZOOM_BLOCK_RESERVED,
  bottomInset = 0,
): RiverZoomFrame {
  const { bandBottom } = portraitBandFor(width, height, topInset, bottomInset);
  const farY = ZOOM_FAR_RIVER_Y + topInset;
  const nearPoint = zoomNearPoint(shelfDepth, block.near);
  const farPoint = zoomFarPoint(block.far);
  const make = (xHalf: number) =>
    portraitCameraAnchored(width, height, xHalf, farPoint, farY, ZOOM_ELEV_DEG);
  const nearY = (xHalf: number) => projectPreset(make(xHalf), width, height, nearPoint).y;
  /** The tightest half-width from `tight` up whose near point clears `limit`. */
  const fit = (tight: number, limit: number) => {
    if (nearY(tight) <= limit) return tight;
    // A wider frame spans fewer px per unit: the near edge rises (monotonic).
    let lo = tight;
    let hi = 40;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (nearY(mid) > limit) lo = mid;
      else hi = mid;
    }
    return hi;
  };
  const limit = bandBottom - ZOOM_NEAR_RIVER_GAP;
  let xHalf = fit(block.xHalf, limit);
  if (block.oneHeldRow && xHalf > block.xHalf) {
    const emptyRow =
      (TILE_H + portraitMetrics(height, bottomInset).rowGap) * heldHandTilePx(width, height);
    // A short phone's camera is close, so tiles at the sides lean out further:
    // 1 % more width keeps a kong's top tile 2 px inside the screen.
    xHalf = fit(Math.min(xHalf, block.xHalf * 1.01), limit + emptyRow);
  }
  return { preset: make(xHalf), xHalf };
}

/** Portrait river-zoom preset — see `riverZoomFrameFor`. */
export function riverZoomCameraFor(
  width: number,
  height: number,
  topInset = 0,
  shelfDepth = 0,
  block: RiverZoomBlock = ZOOM_BLOCK_RESERVED,
  bottomInset = 0,
): CameraPreset {
  return riverZoomFrameFor(width, height, topInset, shelfDepth, block, bottomInset).preset;
}

// ─── Pointer parallax ──────────────────────────────────────────────
/**
 * Pointer parallax for the match table (and the replay, which mounts
 * the same scene): a barely-there drift, not a hand-tracking sway.
 * Round-FB4 desktop feedback ("when moving the mouse left and right the
 * table constantly rotates a little, this can be a bit nauseating") was
 * the 0.45-unit offset easing with a 0.15 s half-life — it followed
 * every pass of the pointer across the hand. 0.08 units at the
 * desktop camera's ~33-unit distance is ≈ 5 px of drift edge to edge
 * (a 0.14° swing), and a 0.5 s half-life means it settles over ~2 s
 * instead of chasing the pointer, so the view still breathes as a 3D
 * scene when the mouse crosses the table but never moves *with* the
 * hand. Disabled outright would read as a flat render; this keeps the
 * depth cue at a level below what a moving hand notices. The lobby's
 * waiting-table backdrop keeps its own gentler setting.
 */
export const TABLE_PARALLAX = { strength: 0.08, halfLife: 0.5 } as const;

// ─── Row felt in screen px ─────────────────────────────────────────
/**
 * Visible felt (CSS px) the right seat's near end keeps under the near
 * wall tip's projected top edge. `layout.ROW_OVERHANG_FELT` (0.4 units)
 * is 5.7–6.5 px on a 412×700 phone but 4.7–5.0 at 360×640, where the
 * lower camera foreshortens the row's depth more (round-6 critic: "at
 * the 5 px floor"); 5 px of *projected depth* at the tip's inner face
 * lifts the small phone's felt to ≈ 0.5 units and leaves the other
 * presets on the world floor (the critic's column scans read ≈ 1 px
 * more than the projection, the stack's bevel).
 */
export const ROW_OVERHANG_FELT_PX = 5;
/**
 * World felt past the tip's projected top edge that shows as at least
 * `ROW_OVERHANG_FELT_PX` on `preset` at `width × height` — never under
 * `ROW_OVERHANG_FELT`. Measured along the row (world z) at the tip's
 * inner face, where the seam is. Feeds `layout.rowTuningFor`. Pure.
 */
/**
 * Visible felt (CSS px) between a side seat's melds and its rack
 * (`layout.sideMeldGapFor`). Sized at the far end of a side row (world
 * z −6 at x −10.8 — the shallowest depth scale a seam has: 9.2 px per
 * unit at 412×700, 7.2 at 360×640, 13.3 on the tall phone), so a seam
 * nearer the camera shows a little more.
 */
export const SIDE_SEAM_FELT_PX = 4;
const SIDE_SEAM_PROBE: [number, number] = [-(HAND_Z + 0.25), -6];
/** World felt for `SIDE_SEAM_FELT_PX` at the side seams on `preset` — never under `SIDE_MELD_RACK_FELT`. Pure. */
export function sideSeamFeltFor(preset: CameraPreset, width: number, height: number): number {
  const [x, z] = SIDE_SEAM_PROBE;
  const a = projectPreset(preset, width, height, [x, 0, z + 0.5]);
  const b = projectPreset(preset, width, height, [x, 0, z - 0.5]);
  const pxPerUnit = a.y - b.y;
  if (!(pxPerUnit > 1e-6)) return SIDE_MELD_RACK_FELT;
  return Math.max(SIDE_MELD_RACK_FELT, SIDE_SEAM_FELT_PX / pxPerUnit);
}
export function rowOverhangFeltFor(preset: CameraPreset, width: number, height: number): number {
  // Depth scale where the row's end lands (1–2 units behind the face).
  const a = projectPreset(preset, width, height, [WALL_END, 0, WALL_OVERHANG_INNER - 1]);
  const b = projectPreset(preset, width, height, [WALL_END, 0, WALL_OVERHANG_INNER - 2]);
  const pxPerUnit = a.y - b.y;
  if (!(pxPerUnit > 1e-6)) return ROW_OVERHANG_FELT;
  return Math.max(ROW_OVERHANG_FELT, ROW_OVERHANG_FELT_PX / pxPerUnit);
}

// ─── Held hand (phone portrait) ────────────────────────────────────
/**
 * Height reserved for the portrait *action tray* between the held hand
 * and the footer row: the last discard and the turn side by side while
 * the table is quiet, the claim strip, kongs or coach when the player has
 * a call. A fixed reservation keeps the hand from jumping when the strip
 * appears. The tallest of them needs it all: kong buttons (44), a gap of
 * 4 and the coach's line (36).
 */
export const PORTRAIT_TRAY_H = 84;
/** Between the hand's baseline and the tray. The rack's lip under the tiles takes 6 of it. */
export const PORTRAIT_TRAY_GAP = 8;
/** Between the tray and the footer row. */
export const PORTRAIT_FOOT_GAP = 4;
/** Safe pad + footer row + tray + gaps, CSS px (matches the shell). */
export const HELD_BOTTOM_PX = 12 + 44 + PORTRAIT_FOOT_GAP + PORTRAIT_TRAY_H + PORTRAIT_TRAY_GAP;

/**
 * Portrait HUD metrics. The tray and its gaps are the same on every phone.
 * The hand gives ground on short ones, where it competes with the table for
 * height: it tapers linearly from the tall values (≥ `PORTRAIT_TALL_H`) to
 * the short ones (≤ `PORTRAIT_SHORT_H`), a row gap of 0.3 tiles and a tile
 * width cap of 46 px (still ≥ 44 wide, 62 tall). The rest comes from the
 * lower camera (`portraitFitFor`). Pure, whole px.
 */
export interface PortraitMetrics {
  /** Action tray height, CSS px. */
  trayH: number;
  /** Gap between the hand's baseline and the tray, CSS px. */
  trayGap: number;
  /** Gap between the tray and the footer row, CSS px. */
  footGap: number;
  /** Safe pad + footer row + tray + gaps: the held hand's baseline offset from the bottom. */
  heldBottom: number;
  /** Gap between the held hand's two rows, tile widths. */
  rowGap: number;
  /** Own-hand tile width cap on screen, CSS px. */
  tileMax: number;
}
/** Viewport height at (and above) which the tall-phone metrics apply. */
export const PORTRAIT_TALL_H = 860;
/** Viewport height at (and below) which the short-phone metrics apply. */
export const PORTRAIT_SHORT_H = 700;
const HELD_ROW_GAP_SHORT = 0.3;
const HELD_TILE_MAX_PX_SHORT = 46;

export function portraitMetrics(height: number, bottomInset = 0): PortraitMetrics {
  const h = Number.isFinite(height) ? height : PORTRAIT_TALL_H;
  const inset = Number.isFinite(bottomInset) ? Math.max(0, bottomInset) : 0;
  const t = Math.min(1, Math.max(0, (h - PORTRAIT_SHORT_H) / (PORTRAIT_TALL_H - PORTRAIT_SHORT_H)));
  const lerp = (a: number, b: number) => a + (b - a) * t;
  return {
    trayH: PORTRAIT_TRAY_H,
    trayGap: PORTRAIT_TRAY_GAP,
    footGap: PORTRAIT_FOOT_GAP,
    heldBottom: HELD_BOTTOM_PX + inset,
    rowGap: lerp(HELD_ROW_GAP_SHORT, HELD_ROW_GAP),
    tileMax: Math.round(lerp(HELD_TILE_MAX_PX_SHORT, HELD_TILE_MAX_PX)),
  };
}
/** Side margin the hand keeps from the viewport edges, CSS px (the phone safe area). */
export const HELD_SIDE_PX = 12;
/** Own-hand tile width bounds on screen, CSS px. */
export const HELD_TILE_MIN_PX = 44;
export const HELD_TILE_MAX_PX = 68;
/** Backward lean of the held tiles, radians (top edge tips away). */
export const HELD_LEAN = 0.22;

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** On-screen width of one held tile for a viewport, CSS px, before `heldRowFit`. */
export function heldHandTilePx(width: number, height: number = PORTRAIT_TALL_H): number {
  // The widest row is the front one: HELD_ROW_MAX − 1 tiles at pitch +
  // the drawn tile with its gap (7.78 tile widths at the default
  // metrics). `heldRowSplit` never lets a row exceed it.
  const px = (width - HELD_SIDE_PX * 2) / HELD_ROW_UNITS;
  return Math.min(portraitMetrics(height).tileMax, Math.max(HELD_TILE_MIN_PX, px));
}

/** What a full held row keeps from the screen's edges when it has to be drawn together, CSS px. */
export const HELD_FIT_EDGE_PX = 1.5;
/** The least space between two held tiles and before the drawn one, world units. */
const HELD_GAP_MIN = 0.02;
const HELD_DRAWN_GAP_MIN = 0.22;

/**
 * Seven tiles of `HELD_TILE_MIN_PX` and the drawn tile's gap need ≈ 349 px.
 * On a narrower phone the row gives up its spaces first and then a little
 * of the tiles' size (4 % at 320 px), so that no face is cut off. `d` is the
 * hand's distance from the camera. Undefined where the row fits as it is.
 *
 * It depends on the viewport alone: a draw, a discard or a meld changes no
 * tile's size. `heldHandTilePx` stays as it was, since the camera and the
 * rack take the hand's height from it.
 */
function heldRowFit(width: number, tilePx: number, d: number): HeldRowFit | undefined {
  // The faces stand half a tile's depth nearer to the camera than the frame.
  const face = 1 - ((TILE_D / 2) * Math.cos(HELD_LEAN)) / d;
  const room = ((width - HELD_FIT_EDGE_PX * 2) * face) / tilePx;
  if (room >= HELD_ROW_UNITS) return undefined;
  const gaps = HELD_ROW_MAX - 1;
  const least = gaps * HELD_GAP_MIN + HELD_DRAWN_GAP_MIN;
  const most = HELD_ROW_UNITS - HELD_ROW_MAX * TILE_W;
  const spare = room - HELD_ROW_MAX * TILE_W;
  if (spare < least) {
    const scale = (room - least) / (HELD_ROW_MAX * TILE_W);
    return { scale, gap: HELD_GAP_MIN, drawnGap: HELD_DRAWN_GAP_MIN };
  }
  const t = (spare - least) / (most - least);
  const gap = HELD_GAP_MIN + (HAND_PITCH - TILE_W - HELD_GAP_MIN) * t;
  const drawnGap = HELD_DRAWN_GAP_MIN + (DRAWN_GAP - HELD_DRAWN_GAP_MIN) * t;
  return { scale: 1, gap, drawnGap };
}

/**
 * Screen-space baseline (CSS px from the top) of the held hand while it
 * is *parked* below the viewport: the whole two-row block plus a margin
 * past the bottom edge, so no tile top peeks in. The tutorial's opening-
 * dice step parks the hand on short phones (`portraitDiceBandShort`):
 * the dense dice card and the lesson card together need ~500 px under
 * the seat strip, and a 412×700 phone has ~300 before the hand — the
 * card would otherwise sit on the dimmed tiles (round-6). The frame is
 * derived from the same preset, so the hand springs up into place when
 * the step advances and the camera never moves.
 */
export function heldHandParkedBaseline(width: number, height: number): number {
  const m = portraitMetrics(height);
  const tilePx = heldHandTilePx(width, height);
  // 40 px past the block: the leaned top row projects a few px above
  // the flat estimate and the DOM hit-targets pad their rects.
  return height + (2 * TILE_H + m.rowGap) * tilePx + PARKED_HAND_MARGIN;
}
/** Margin the parked hand's block keeps below the viewport's bottom edge, CSS px. */
export const PARKED_HAND_MARGIN = 40;

/** Height of the regular (48 px dice, 2×2, stacked totals) opening-rolls glass card, CSS px. */
export const PORTRAIT_DICE_REGULAR_H = 434;
/**
 * Whether the band between the portrait seat strip and the held hand is
 * too short for the regular opening-rolls card: the dense card (40 px
 * dice, inline totals) takes over, and a tutorial step that spotlights
 * the dice parks the hand (`heldHandParkedBaseline`). A phone in a
 * browser (412×700) has ~300 px there; the tall 412×915 has ~490. Pure.
 */
export function portraitDiceBandShort(
  width: number,
  height: number,
  topInset = 0,
  bottomInset = 0,
): boolean {
  const stripBottom = PORTRAIT_STRIP_TOP + PORTRAIT_STRIP_H + topInset;
  return heldHandTopPx(width, height, bottomInset) - stripBottom < PORTRAIT_DICE_REGULAR_H + 16;
}

/**
 * Height of the dense opening-rolls card (40 px dice, 2×2, inline totals)
 * before it has been measured, CSS px: the footer's dealer line and
 * dismiss hint share a row at ≥ 400 px wide and stack on a 360 px phone.
 */
export function portraitDiceDenseH(width: number): number {
  return width >= 400 ? 229 : 248;
}
/**
 * Height of the basics lesson's dice caption card, CSS px: four body
 * lines at ≥ 400 px wide, five on a 360 px phone (the body wraps).
 */
export function diceLessonCardH(width: number): number {
  return width >= 400 ? 236 : 270;
}
/** Air the tutorial overlay leaves between the dice card and the caption docked under it, CSS px. */
export const DICE_LESSON_GAP = 16;
/**
 * Top edge of the dice card on a short portrait phone while the lesson
 * spotlights it (`portraitDiceBandShort`, hand parked): the dice card and
 * the caption docked under it share the band between the seat strip and
 * the viewport bottom, so the slack splits equally above the dice and
 * below the caption instead of piling up as scrim under a top-pinned
 * stack (round-7). Never closer than 4 px to the strip; a phone whose
 * band the pair fills (360×640) keeps the pinned-top layout. Pure.
 */
export function portraitDiceLessonTop(
  width: number,
  height: number,
  topInset = 0,
  diceCardH: number | null = null,
): number {
  const stripBottom = PORTRAIT_STRIP_TOP + PORTRAIT_STRIP_H + topInset;
  const pair = (diceCardH ?? portraitDiceDenseH(width)) + DICE_LESSON_GAP + diceLessonCardH(width);
  const slack = height - stripBottom - pair;
  return stripBottom + Math.max(4, Math.round(slack / 2));
}

/**
 * The near-camera frame the user's hand is laid out in on phone
 * portrait. Fourteen tiles cannot reach 44 CSS px each in a single
 * table-scale row at 412 px, so the hand leaves the table and is held
 * "in the player's hands": two standing rows on a plane facing the
 * camera, close enough that one tile is `heldHandTilePx` wide, with
 * the block's baseline `HELD_BOTTOM_PX` above the viewport bottom.
 * The rays through the hand miss the table (they pass beyond the near
 * rail), so it never occludes play, and the block sits behind the
 * shadow camera's near plane so it casts nothing onto the felt.
 *
 * Pure: a function of the preset + viewport only.
 */
export function heldHandFrameFor(
  preset: CameraPreset,
  width: number,
  height: number,
  baselineY?: number,
  bottomInset = 0,
): HeldHandFrame {
  const tanV = Math.tan((preset.fov * Math.PI) / 360);
  const m = portraitMetrics(height, bottomInset);
  const tilePx = heldHandTilePx(width, height);
  // Distance along the view axis where one world unit is `tilePx`.
  const d = height / 2 / (tanV * tilePx);
  const fit = heldRowFit(width, tilePx, d);
  const pos = preset.position;
  const fwd = norm(sub(preset.target, pos));
  const right = norm(cross(fwd, [0, 1, 0]));
  const up = norm(cross(right, fwd));
  const baseY = baselineY ?? height - m.heldBottom;
  const ny = 1 - (2 * baseY) / height;
  const k = ny * tanV;
  const origin: V3 = [
    pos[0] + d * (fwd[0] + k * up[0]),
    pos[1] + d * (fwd[1] + k * up[1]),
    pos[2] + d * (fwd[2] + k * up[2]),
  ];
  return {
    origin,
    right,
    up,
    forward: [-fwd[0], -fwd[1], -fwd[2]],
    lean: HELD_LEAN,
    pxPerUnit: tilePx,
    rowPitch: TILE_H + m.rowGap,
    ...(fit ? { fit } : null),
  };
}

// ─── Portrait result card (`hud/ResultVeil`) ──────────────────────
/** Compact glass result card height assumed before it has been measured, CSS px. */
export const RESULT_PANEL_H_ESTIMATE = 350;
/**
 * Room a scoring-lesson caption card needs above a bottom-pinned result
 * card: the card's height (six body lines at ≥ 400 px wide, seven on a
 * 360 px phone — the body wraps) plus the overlay's 14 px dock gap and
 * 12 px safe inset.
 */
export function resultCaptionNeed(width: number): number {
  return (width >= 400 ? 272 : 316) + 14 + 12;
}
/**
 * Whether the portrait result card pins to the top of the veil. When
 * the band above a bottom-pinned card is shorter than a caption card
 * (`resultCaptionNeed`), the tutorial overlay's only option is its
 * overlap fallback — at 360×640 the card sat over the whole panel and
 * only the faan header peeked out (round-6). Pinned to the top, the
 * spotlit header + winning hand stay clear and the card docks below
 * them over the dimmed rules / buttons, as on the tall phone. Pure.
 */
export function resultPanelPinsTop(width: number, height: number, panelH: number | null): boolean {
  const pad = 12;
  const panel = panelH ?? RESULT_PANEL_H_ESTIMATE;
  return height - 2 * pad - panel < resultCaptionNeed(width);
}
