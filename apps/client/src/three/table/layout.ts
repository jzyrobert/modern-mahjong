import type { GameState, Meld, Seat, Tile } from '@mahjong/game-logic';
import { acrossSeat, nextSeat, prevSeat, TOTAL_TILES, tileId } from '@mahjong/game-logic';
import { manualOrderHand, orderHand } from '../../ui/handSort';
import type { SortMode } from '../../ui/match/SortPicker';
import { TILE_D, TILE_H, TILE_W } from '../tiles/dimensions';

/**
 * World-space slots for every tile given a `GameState` and the user's
 * seat. Pure, dependency-light (no three.js objects) so it unit-tests
 * in node and so `choreography.ts` can diff two layouts cheaply.
 *
 * Coordinate system: Y up, the user sits at +Z looking toward −Z.
 * Every zone is authored in the *seat-local* frame of its owner
 * (x → the owner's right, z → toward the owner) and then rotated
 * about Y by `rel · 90°`, where `rel = (seat − me + 4) % 4`
 * (0 bottom / 1 right / 2 top / 3 left — the same order
 * `seatPlacement.layoutFor` uses). Units: 1 = one tile width.
 *
 * Orientation of a slot is `base` (flat face-up / flat face-down /
 * standing, face toward the owner) plus `yaw`, the total rotation
 * about world Y (seat rotation + the 90° spin of a claimed tile).
 */
export type Rel = 0 | 1 | 2 | 3;
export type Zone = 'hand' | 'oppHand' | 'wall' | 'deadWall' | 'discard' | 'meld' | 'sheet';
export type BaseOrient = 'flatUp' | 'flatDown' | 'standing';

export interface TileSlot {
  id: number;
  zone: Zone;
  /** Owner seat (for walls: the seat whose side the stack sits on). */
  seat: Seat;
  rel: Rel;
  x: number;
  y: number;
  z: number;
  base: BaseOrient;
  /** Rotation about world Y, radians. */
  yaw: number;
  /**
   * Backward lean for standing tiles, radians — the top edge leans
   * *away* from the owner (toward the table centre) so the printed
   * face tips up toward a camera looking down over the owner's
   * shoulder. 0 = bolt upright.
   */
  tilt: number;
  /** Show the tile-back on the printed side (concealed opponent tiles). */
  back: boolean;
  /** Ordinal within its zone (dispense stagger, river order). */
  index: number;
  /**
   * Explicit orientation (x, y, z, w) that overrides `base` / `yaw` /
   * `tilt` — used by the held hand, whose tiles face the camera
   * rather than a table edge.
   */
  quat?: [number, number, number, number];
  /** Uniform size multiplier (portrait rivers 1.36×, portrait side melds 1.15×). Default 1. */
  scale?: number;
}

/**
 * Near-camera frame the user's hand is laid out in on phone portrait
 * (see `cameraPresets.heldHandFrameFor`). `origin` is the block's
 * bottom-centre baseline; `right` / `up` span the plane the rows lie
 * in; `forward` is the direction the faces look (toward the camera);
 * `lean` tips each tile's top edge away from the camera.
 */
export interface HeldHandFrame {
  origin: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  forward: [number, number, number];
  lean: number;
  /** CSS px per world unit at the hand's depth (HUD sizing hint). */
  pxPerUnit: number;
  /** Distance between the two rows' centre lines, world units. */
  rowPitch: number;
  /** Only where a full row would run off the screen (`cameraPresets.heldRowFit`). */
  fit?: HeldRowFit;
}

/** How a held row is drawn together to fit a very narrow phone, world units. */
export interface HeldRowFit {
  /** Size of the tiles, 1 = full. */
  scale: number;
  /** Space between two tiles of the front row, which may hold the drawn one. */
  gap: number;
  /** Space before the drawn tile, on top of `gap`. */
  drawnGap: number;
}

export type Layout = (TileSlot | null)[];

// ─── Table metrics ─────────────────────────────────────────────────
export const HAND_PITCH = TILE_W + 0.06;
export const WALL_PITCH = TILE_W + 0.03;
export const STACKS_PER_WALL = 17;
export const DEAD_WALL_STACKS = 7;
/** Distance from the table centre to the wall tiles' centre line. */
export const WALL_D = 8.8;
/**
 * Pinwheel stagger: every wall is shifted this far along its own axis
 * toward its owner's right, all four in the same rotational sense, so
 * the ring reads like an automatic table's — one end of each wall
 * overhangs past the neighbouring wall's inner face
 * (`WALL_D − TILE_H / 2` = 8.12; the run's own end reaches
 * `WALL_END` ≈ 10.76, 2.6 units past it and 1.14 inside the felt edge)
 * and the other end stops `WALL_STAGGER − 0.62` = 1.38 units short of
 * the opposite neighbour, so no stack can touch a perpendicular wall
 * for any break. Round-4 feedback asked for the staggered square of a
 * real table; the earlier 0.75 read as four centred runs whose corners
 * merely failed to collide (0.13 clearance). From the user's seat the
 * near wall's overhang is on their right; the live wall drains
 * leftward from the break, wrapping onto the previous seat's right
 * (overhanging) end, so an arm's overhang is the first part of it to go
 * once the draw reaches that wall (`wallSlotRefs`).
 */
export const WALL_STAGGER = 2.0;
/**
 * Wall yaw (round-4 follow-up: "staggered, but not at a slight angle
 * like a real table"): every run is turned this far about its own
 * centre, in the same rotational sense on all four walls, so the ring
 * keeps its symmetry but no wall lies parallel to its rail. The sense
 * is *overhang out*: the owner's right (overhanging) end swings toward
 * the owner's rail and the retreated left end toward the table centre.
 * That is the sign the rows need — the overhang's tip stands in the
 * next seat's row corridor, and swinging it outward opens the gap to
 * that row's end (`WALL_OVERHANG_INNER`, `ROW_OVERHANG_GAP`) and to
 * the user's own hand at the left wall (0.52 → 0.88). 2.5° puts the
 * ends 0.36 either side of the wall line, which is what the rows
 * around the wall can give: the in-swinging half stays 0.03 off the
 * portrait river's third row (7.92, `riverMetrics(1.36)`) thanks to
 * `WALL_YAW_LIFT`, and the out-swinging half is what the portrait side
 * rows (`SIDE_SEAT_OUT_PORTRAIT`) and the far row (`FAR_SEAT_OUT`) step
 * out for; the held hand's melds lie on the rail (`OWN_MELD_Z_HELD`).
 */
export const WALL_YAW = (2.5 * Math.PI) / 180;
/**
 * The yawed run's centre sits this far outside `WALL_D` (toward its
 * owner): 0.02 traded from the outer rows' clearance to keep the
 * in-swinging half's inner face ≥ 0.03 off the portrait river.
 */
export const WALL_YAW_LIFT = 0.02;
/** Half-length of a full 17-stack run (edge to edge), world units. */
export const WALL_HALF = ((STACKS_PER_WALL - 1) / 2) * WALL_PITCH + TILE_W / 2;
/** Along-offset of the outermost stacks' centres from the run's centre. */
const WALL_TIP_DX = WALL_HALF - TILE_W / 2;
/**
 * Owner-frame centre `[lx, lz]` of a wall stack whose centre sits `dx`
 * along the run from the run's centre (stack 8 is `dx` 0): the stagger
 * shift, then the yaw about the lifted centre. Every wall is this run
 * rotated by its seat (`toWorld`).
 */
export function wallRunPoint(dx: number): [number, number] {
  return [WALL_STAGGER + dx * Math.cos(WALL_YAW), WALL_D + WALL_YAW_LIFT + dx * Math.sin(WALL_YAW)];
}
/** Half-extent of a yawed flat stack across the wall (owner's z). */
export const WALL_ACROSS_HALF =
  (TILE_H / 2) * Math.cos(WALL_YAW) + (TILE_W / 2) * Math.sin(WALL_YAW);
/** Half-extent of a yawed flat stack along the wall (owner's x). */
export const WALL_ALONG_HALF =
  (TILE_W / 2) * Math.cos(WALL_YAW) + (TILE_H / 2) * Math.sin(WALL_YAW);
/** Along-axis reach of a wall's overhanging end in its owner's frame (edge). */
export const WALL_END = wallRunPoint(WALL_TIP_DX)[0] + WALL_ALONG_HALF;
/**
 * Inner (centre-facing) and outer faces of the overhanging tip stack,
 * owner's frame z. The tip stands in the *next* seat's row corridor
 * (x ≈ 10.24–11.18 across, z 8.12–9.48 along that row), so that row's
 * near end keeps `ROW_OVERHANG_GAP` from `WALL_OVERHANG_INNER` — in the
 * row owner's frame the face sits at lx = −WALL_OVERHANG_INNER.
 */
export const WALL_OVERHANG_INNER = wallRunPoint(WALL_TIP_DX)[1] - WALL_ACROSS_HALF;
export const WALL_OVERHANG_OUTER = wallRunPoint(WALL_TIP_DX)[1] + WALL_ACROSS_HALF;
/**
 * Owner-frame z of a wall's inner face at along-coordinate `lx`, the
 * run treated as continuous (scene helpers that sample the walls'
 * felt-contact lines — the river-interior rect — read it).
 */
export function wallInnerFaceAt(lx: number): number {
  const dx = (lx - WALL_STAGGER) / Math.cos(WALL_YAW);
  return wallRunPoint(dx)[1] - WALL_ACROSS_HALF;
}
/**
 * Felt a seat's row keeps between its left end and the inner face of
 * the overhang standing at that end (round-4 critic: the right seat's
 * near-end melds abutted the near wall's overhang, its top face
 * projecting onto the meld's edge on every camera, and the user's
 * 14-tile hand ran to 0.52 of the left wall's tip). A row whose left
 * end would come closer slides right by the overrun (`rowLeftLimit`).
 * Opponents keep a whole tile; the user's row keeps 0.6 — 14 tiles
 * plus the drawn gap (−7.6) stay centred at 0.88, only a hand with two
 * or more standing melds ever slides (0.09 with two, 0.21 with three).
 */
export const ROW_OVERHANG_GAP = 1.0;
export const OWN_ROW_OVERHANG_GAP = 0.6;
/**
 * Leftmost owner-frame x a rack + melds row may start at. `gap` is the
 * felt kept from the overhang's inner face (default the world-space
 * floors above; the shells pass the camera-sized `RowTuning` gaps).
 * `tipIn` is the inward step of the wall whose tip stands at this end
 * (`LayoutOptions.sideWallIn` for the user's and the far seat's rows,
 * whose tips belong to the side walls; 0 otherwise).
 */
export function rowLeftLimit(own = false, gap?: number, tipIn = 0): number {
  return -(WALL_OVERHANG_INNER - tipIn) + (gap ?? (own ? OWN_ROW_OVERHANG_GAP : ROW_OVERHANG_GAP));
}
/** Where the user's row of hand + standing melds begins and ends, world x. */
export interface RowSpan {
  left: number;
  right: number;
}
/**
 * The user's row at its widest for these melds: just after a draw, with the
 * drawn tile's gap. It does not change as they draw and discard, so a camera
 * fitted to it (`cameraPresets.cameraFor`) only moves when a meld lands.
 * `gap` and `tipIn` as for `rowLeftLimit`.
 */
export function ownRowSpan(melds: readonly Meld[], gap?: number, tipIn = 0): RowSpan {
  const hand = 14 - 3 * melds.length;
  const groups = melds.map((m) => layoutMeldStanding(m));
  const width =
    hand * HAND_PITCH -
    (HAND_PITCH - TILE_W) +
    DRAWN_GAP +
    (groups.length > 0 ? MELD_GAP + meldGroupsWidth(groups) : 0);
  const left = Math.max(-width / 2, rowLeftLimit(true, gap, tipIn));
  return { left, right: left + width };
}
/**
 * Per-camera row tuning (`LayoutOptions.rows`, from `rowTuningFor`).
 * The world-space floors above keep the felt clear; the two overhang
 * contacts the cameras actually show are projections (round-4 final
 * critic, round-6 feedback):
 *
 * - The near wall's overhanging tip stands *between the camera and the
 *   right seat's near end*. Its two-high top face (y = 2 · TILE_D)
 *   hides the felt behind it out to `topInnerCornerShadow`, so a meld
 *   whose base edge sits 1.0 behind the inner face still meets the
 *   stack's top edge on screen (2 px at 412×700, 0 at 360×640 and
 *   landscape, where the low 31° camera casts the shadow 1.87 deep).
 *   `overhangGap` is that shadow plus `ROW_OVERHANG_FELT` of visible
 *   felt: ≈ 1.34 on a 412×700 phone, 1.54 at 360×640, 2.27 landscape,
 *   1.39 desktop, the 1.0 floor on the tall (70°) phone.
 * - The user's 14-tile hand at the left wall's tip: the raised top-left
 *   corner of the leaned row projects *onto the wall's inner face*
 *   (its felt shadow lands under the stacks) from the landscape camera
 *   — 0 px of felt at the row top with 0.88 of world clearance. The
 *   row slides right until the corner's shadow keeps
 *   `OWN_ROW_OVERHANG_FELT` off the inner face: ≈ 1.5 on landscape (a
 *   14-tile hand with its drawn gap slides 0.63; a 13-tile hand stays
 *   centred 0.12 inside the limit, so the draw moves the row's left end
 *   0.12 instead of the centred 0.74 and the right end takes the rest);
 *   0.74 on the 44° desktop, inside a centred 14-tile hand's 0.88, so
 *   nothing slides there; the near-overhead portrait cameras sit on the
 *   0.6 floor (the hand is held off the table anyway).
 */
export interface RowTuning {
  /**
   * Felt the *right* seat's row keeps past the near wall's overhang at
   * its near end (≥ `ROW_OVERHANG_GAP`). The far and left seats' left
   * ends stand beside the right / far walls' tips, whose top faces cast
   * *away* from those rows on every camera, so they keep the floor.
   */
  overhangGap: number;
  /** The same for the user's row (≥ `OWN_ROW_OVERHANG_GAP`). */
  ownOverhangGap: number;
}
/** Visible felt kept between the tip stack's projected top edge and the right seat's near end. */
export const ROW_OVERHANG_FELT = 0.4;
/** Felt kept between the user's row's top-corner shadow and the left wall's inner face. */
export const OWN_ROW_OVERHANG_FELT = 0.2;
/**
 * Felt point hidden behind `p` from a camera at `cam` (the ray through
 * `p` continued to y = 0); `p` below the camera.
 */
function feltShadow(
  cam: readonly [number, number, number],
  p: readonly [number, number, number],
): [number, number] {
  const t = cam[1] / Math.max(1e-6, cam[1] - p[1]);
  return [cam[0] + (p[0] - cam[0]) * t, cam[2] + (p[2] - cam[2]) * t];
}
/**
 * Row gaps for a camera position (world units) — see `RowTuning`.
 * `overhangFelt` is the visible felt past the tip's projected top edge
 * (`ROW_OVERHANG_FELT` by default; the shell passes
 * `cameraPresets.rowOverhangFeltFor`'s value, which lifts it where 0.4
 * projects under `ROW_OVERHANG_FELT_PX` — the 360×640 phone).
 * `sideWallIn` is the side walls' inward step (`LayoutOptions.
 * sideWallIn`): the left wall's tip, whose inner face the user's row
 * keeps its corner shadow off, stands that much nearer the centre.
 */
export function rowTuningFor(
  cam: readonly [number, number, number],
  overhangFelt: number = ROW_OVERHANG_FELT,
  sideWallIn = 0,
): RowTuning {
  // Near wall's tip, top inner corner: where its shadow ends behind the
  // wall is where the right seat's row may begin (plus visible felt).
  const shadowZ = feltShadow(cam, [WALL_END, 2 * TILE_D, WALL_OVERHANG_INNER])[1];
  const overhangGap = Math.max(ROW_OVERHANG_GAP, WALL_OVERHANG_INNER - shadowZ + overhangFelt);
  // The user's row: its top-left front corner (x, topY, topZ) casts to
  // x · cy / (cy − topY); solve for the corner x that lands
  // `OWN_ROW_OVERHANG_FELT` inside the left wall's inner face.
  const topY = TILE_H / 2 + (TILE_H / 2) * Math.cos(HAND_TILT) + (TILE_D / 2) * Math.sin(HAND_TILT);
  const k = cam[1] / Math.max(1e-6, cam[1] - topY);
  const tipInner = WALL_OVERHANG_INNER - sideWallIn;
  const cornerX = (-tipInner + OWN_ROW_OVERHANG_FELT) / k;
  const ownOverhangGap = Math.max(OWN_ROW_OVERHANG_GAP, cornerX + tipInner);
  return { overhangGap, ownOverhangGap };
}
/**
 * Visible felt kept on screen between a side seat's flat melds and its
 * standing rack (`sideMeldGapFor`'s default, world units): ≈ 4 CSS px
 * at the far end of a 412×700 phone's table (9.7 px per unit of depth
 * there). The shell passes a px-sized value instead
 * (`cameraPresets.sideSeamFeltFor`, `SIDE_SEAM_FELT_PX`).
 */
export const SIDE_MELD_RACK_FELT = 0.4;
/** Top edge height of a standing opponent tile leaned `OPP_TILT`. */
function oppTopY(): number {
  return TILE_H / 2 + (TILE_H / 2) * Math.cos(OPP_TILT) + (TILE_D / 2) * Math.sin(OPP_TILT);
}
/**
 * Along-row felt between a side seat's melds (at its left end,
 * `sideMeldsNear`, `meldScale` × a flat tile high) and its rack, sized
 * by projection for a camera at `cam` with the seam (the melds' right
 * edge, owner's frame x) at `seamLx`, so that `felt` of cloth shows on
 * screen between the two — never under `MELD_GAP`. The world-space gap
 * reads as nothing from the pitched portrait cameras (round-6 critic:
 * "0–0.8 px of felt at the seam", the rack's column read as a wall
 * stack wedged against the meld):
 *
 * - Left seat (rel 3): its melds lie at its *far* end, beyond the rack
 *   from the camera. The rack's far-end tile stands `oppTopY()` high and
 *   its top corner casts `(cz − z) · h / (cy − h)` further along the
 *   row onto the felt — 1.4 units on a 412×700 phone (camera 46 up,
 *   46 back from a seam at z −3) — over the meld's near end (its side
 *   face and 0.2 of its top). The felt that counts is between that
 *   silhouette and the meld's near *bottom* edge (the flat tile's 0.7
 *   side face is ivory too, so a gap that only clears its top face
 *   still reads as touching): the gap grows until the rack's shadow
 *   ends `felt` short of the meld — ≈ 1.8 at 412×700, 2.1 at 360×640,
 *   1.05 on the 70° tall phone. A row that would then run past
 *   `ROW_END_LIMIT` gives the seam back (`computeLayout`).
 * - Right seat (rel 1): its melds lie at its *near* end, nearer the
 *   camera than the rack, so only the meld's own top face casts onto the
 *   gap (≈ 0.6 at 412×700): ≈ 1.0 / 1.1 / 0.55 (the floor).
 *
 * Portrait only — the shell passes `LayoutOptions.sideSeamCamera` for
 * the held-hand table; the low landscape camera would ask for ~5 units
 * (its side rows are seen almost edge-on) and keeps `MELD_GAP`.
 */
export function sideMeldGapFor(
  cam: readonly [number, number, number],
  rel: 1 | 3,
  seamLx: number,
  meldScale = 1,
  felt: number = SIDE_MELD_RACK_FELT,
): number {
  const cy = cam[1];
  const cz = cam[2];
  if (rel === 1) {
    // Owner's +x runs toward world −z: the seam is at world z = −seamLx.
    const hM = TILE_D * meldScale;
    const kM = hM / Math.max(1e-6, cy - hM);
    const zM = -seamLx;
    return Math.max(MELD_GAP, felt + kM * (cz - zM));
  }
  // Owner's +x runs toward world +z: the seam is at world z = seamLx; the
  // rack begins `gap` nearer the camera than the meld's edge, and its top
  // corner's shadow must end `felt` short of that edge.
  const hR = oppTopY();
  const kR = hR / Math.max(1e-6, cy - hR);
  const zM = seamLx;
  return Math.max(MELD_GAP, (felt + kR * (cz - zM)) / (1 + kR));
}
/** Opponent hand rows sit just outside the wall. */
export const HAND_Z = 10.55;
/**
 * The user's own row sits half a tile nearer the camera than the
 * opponents' so, from the low landscape / desktop presets, its top edge
 * clears the near wall's front face and the two rows read separately.
 */
export const OWN_HAND_Z = HAND_Z + 0.5;
/**
 * Exposed melds lie flat in the rack line: a flat tile reaches ±TILE_H/2
 * from this centre line, so 10.5 keeps the meld's inner edge (9.82) a
 * clear third of a tile off the wall's outer edge (9.48) — round-3: at
 * 10.3 the side seats' melds sat within 2 px of the wall and read as
 * wedged under it — while the outer edge (11.18) stays on the felt and
 * inside the portrait frame (see `PORTRAIT_X_HALF`).
 */
export const MELD_Z = 10.5;
/**
 * Dead-wall stacks step this far toward the rail so the block reads as
 * distinct from the live wall at every viewport (with the darker tint).
 */
export const DEAD_WALL_OFFSET = 0;
/** Own hand leans back ~29° — matches the ~70° camera elevation. */
export const HAND_TILT = 0.5;
/** Opponents' concealed rows stand nearly upright. */
export const OPP_TILT = 0.14;
/** Live / dead wall sizes at hand start (17 stacks × 2 × 4 − 7 × 2). */
export const LIVE_TILES = 122;
export const DEAD_TILES = 14;
export const DRAWN_GAP = 0.42;
/**
 * Held hand (phone portrait): the most tiles one row carries, the drawn
 * tile included. The frame (`cameraPresets.heldHandTilePx`) sizes tiles
 * so a row of this many — `HELD_ROW_MAX − 1` at pitch plus the drawn
 * tile behind its gap — spans the viewport minus the side margins.
 */
export const HELD_ROW_MAX = 7;
/** Width of the widest row the held frame is sized for, world units. */
export const HELD_ROW_UNITS = (HELD_ROW_MAX - 1) * HAND_PITCH + TILE_W + DRAWN_GAP;
/**
 * Gap between the two held rows, tile widths. 0.55 (round-4: up from
 * 0.34) spends part of the slack recovered from the far-rail band on
 * the hand block itself, so the rows read as two distinct rows rather
 * than one stacked slab.
 */
export const HELD_ROW_GAP = 0.55;
/** Depth step between the held rows (the back row sits a little further). */
export const HELD_ROW_DEPTH = 0.3;
/**
 * Right edge of the user's flat melds when the hand is held off-table: the
 * least that keeps ≈ 9 px to the screen's edge on the 70° tall phones, whose
 * frame crops the rail's corners.
 */
export const OWN_MELD_RIGHT = 10.4;
/**
 * Scale of the user's flat melds while the hand is held off the table
 * (phone portrait). At 1× a meld tile projects to ~30 px there — barely
 * legible; 1.3× brings it to ~39 px.
 */
export const OWN_MELD_SCALE_HELD = 1.3;
/**
 * Felt the portrait river zoom's frame keeps beyond the rivers' far
 * edges on each side (`cameraPresets.ZOOM_X_HALF_MIN` = the portrait
 * river's far edge + this); the zoom meld shelf right-aligns inside it.
 */
export const ZOOM_BLOCK_PAD = 0.5;
/**
 * Portrait river zoom meld shelf (`LayoutOptions.heldMeldsShelf`): felt
 * between the user's river's far edge and the shelf's inner edge, and
 * the felt the shelf keeps inside the zoom block's side edge. The shelf
 * is nearer the camera than the frame's target plane, so it projects
 * ~2.5 % larger than the block: 0.5 leaves the right-aligned group's
 * outer tile ≈ 7 px inside the viewport at the tight (tall-phone) frame
 * (0.35 left it 4 px from the edge, reading cramped). The gap is seen
 * between upright tiles; a claimed tile lies turned, so its edge sits
 * 0.18 × the shelf's scale further from the river. 0.24 keeps that one
 * within 12 px of the river on a 412×700 phone too (0.3 put it at 12.04).
 */
export const SHELF_GAP = 0.24;
export const SHELF_MARGIN = 0.5;
/**
 * Least scale the shelf's melds shrink to inside a *fitted* zoom block
 * (`cameraPresets.riverZoomBlock`): four melds fit the reserved block at
 * ~1.09×, but an early-hand block is narrower and would take them to
 * ~0.9× — smaller than a wide-preset felt tile — so the block grows to
 * hold them at 1× instead (`zoomShelfXHalf`).
 */
export const SHELF_MIN_SCALE = 1.0;
export const MELD_GAP = 0.55;
export const MELD_GROUP_GAP = 0.3;
export const MELD_PITCH = TILE_W + 0.03;
/** Centre plate radius (mirrored below as `CENTRE_PLATE_RADIUS`; the river constants need it first). */
const CENTRE_PLATE_RADIUS_LOCAL = 1.9;
export const RIVER_COLS = 6;
export const RIVER_PITCH_X = TILE_W + 0.06;
export const RIVER_PITCH_Z = TILE_H + 0.1;
/**
 * Near edge of the first river row (owner's frame), every scale: a fifth
 * of a tile off the centre plate (radius 1.9). The first row's centre
 * line follows from the scale (`riverMetrics`): 2.78 at 1×, 3.02 at the
 * portrait 1.36×. Round-4: the edge used to sit at 2.32 whatever the
 * scale, which capped the portrait rivers at 1.3× before the third row
 * reached the wall's inner edge (8.12) — pulling the block 0.22 toward
 * the plate buys the extra size the far river's 萬 numerals needed.
 */
export const RIVER_NEAR_EDGE = CENTRE_PLATE_RADIUS_LOCAL + 0.2;
/** Centre line of the first river row at scale 1 (kept for callers that size by it). */
export const RIVER_Z0 = RIVER_NEAR_EDGE + TILE_H / 2;
/** Clearance kept between neighbouring seats' rivers at the corners. */
export const RIVER_CORNER_GAP = 0.15;
/** Rows the river fills before overflowing along the last row. */
export const RIVER_ROWS = 3;
/** Felt half-size and rail dimensions, shared with `TableScene`. */
export const FELT_HALF = 11.9;
/**
 * Owner-frame x an opponent's row may run to at its right end (the felt
 * edge less a margin): a camera-sized seam (`sideMeldGapFor`) never
 * pushes a rack onto the rail.
 */
export const ROW_END_LIMIT = FELT_HALF - 0.4;
export const RAIL_WIDTH = 1.1;
/** Height of the wood rail above the felt. */
export const RAIL_H = 0.55;
export const CENTRE_PLATE_RADIUS = CENTRE_PLATE_RADIUS_LOCAL;

export const FLAT_Y = TILE_D / 2;
export const STAND_Y = TILE_H / 2;

export function relOf(seat: Seat, me: Seat): Rel {
  return ((seat - me + 4) % 4) as Rel;
}

export function yawOf(rel: Rel): number {
  return (rel * Math.PI) / 2;
}

/** Rotate a seat-local (x, z) into world space for `rel`. */
export function toWorld(rel: Rel, x: number, z: number): [number, number] {
  switch (rel) {
    case 0:
      return [x, z];
    case 1:
      return [z, -x];
    case 2:
      return [-x, -z];
    default:
      return [-z, x];
  }
}

/** Inverse of `toWorld`: world (x, z) into the seat-local frame of `rel`. */
export function toLocal(rel: Rel, x: number, z: number): [number, number] {
  switch (rel) {
    case 0:
      return [x, z];
    case 1:
      return [-z, x];
    case 2:
      return [-x, -z];
    default:
      return [z, -x];
  }
}

// ─── Walls ─────────────────────────────────────────────────────────
export interface WallRef {
  /** Seat whose side of the table the stack sits on. */
  wallSeat: Seat;
  /** 0..16, leftmost first from that seat's point of view. */
  stack: number;
  /** 0 bottom, 1 top. */
  level: 0 | 1;
  dead: boolean;
}

/**
 * Maps the engine's `wall` / `deadWall` arrays onto physical stacks.
 * Mirrors `ui/match/wallLayout.ts`: the break wall is
 * `(dealer + N − 1) % 4`, the break sits `N` stacks in from that
 * seat's right end, the dead wall is the 7 stacks to the right of the
 * break (wrapping onto the next seat), and the live wall walks left
 * from the break (wrapping onto the previous seat).
 *
 * `live[k]` is the slot of `wall[wall.length − 1 − k]` — the engine
 * pops from the end, so `k = 0` is the next tile to be drawn. Top
 * tiles are taken before bottom ones. `dead[j]` is `deadWall[j]`, and
 * index 0 is the stack *at the break* — the dead wall's near end,
 * right across the gap from the live wall's drawing end (牌尾, the
 * tail of the deck). That is where the engine's order puts it: the
 * deal splits `deadWall = wall.splice(len − 14, 14)`, so `deadWall[0]`
 * is deck-adjacent to the first live draw (`wall.pop()`), and a gang
 * replacement (`deadWall.shift()`) is the tail tile — the same tile a
 * Hong Kong table's 補牌 comes from. Round FB1 mapped index 0 to the
 * far end instead, so the replacement visibly left the wrong end.
 */
export function wallSlotRefs(
  dealer: Seat,
  breakPosition: number | undefined,
  liveCount: number,
  deadCount: number,
): { live: WallRef[]; dead: WallRef[] } {
  const n =
    breakPosition !== undefined && breakPosition >= 2 && breakPosition <= 12 ? breakPosition : 7;
  const breakWall = ((dealer + (n - 1)) % 4) as Seat;
  const breakStack = STACKS_PER_WALL - n;

  const dead: WallRef[] = [];
  {
    // Fill the 7 dead stacks from the break outward (left→right from
    // the break wall's point of view): index 0 is the break-adjacent
    // stack, top tile first.
    let seat = breakWall;
    let idx = breakStack;
    const stacks: { seat: Seat; stack: number }[] = [];
    for (let k = 0; k < DEAD_WALL_STACKS; k++) {
      if (idx >= STACKS_PER_WALL) {
        idx = 0;
        seat = nextSeat(seat);
      }
      stacks.push({ seat, stack: idx });
      idx++;
    }
    for (const s of stacks) {
      dead.push({ wallSeat: s.seat, stack: s.stack, level: 1, dead: true });
      dead.push({ wallSeat: s.seat, stack: s.stack, level: 0, dead: true });
    }
    dead.length = Math.min(dead.length, Math.max(0, deadCount));
  }

  const live: WallRef[] = [];
  {
    let seat = breakWall;
    let idx = breakStack - 1;
    while (live.length < liveCount) {
      if (idx < 0) {
        idx = STACKS_PER_WALL - 1;
        seat = prevSeat(seat);
      }
      live.push({ wallSeat: seat, stack: idx, level: 1, dead: false });
      if (live.length < liveCount) live.push({ wallSeat: seat, stack: idx, level: 0, dead: false });
      idx--;
    }
  }
  return { live, dead };
}

/**
 * World position + yaw of a wall stack slot. The dead wall sits in its
 * natural slots along the row — the 68 stacks form a closed ring with
 * no slack, so any gap shift would push a dead stack into the live tail
 * that wraps onto the same wall from the other side (two coplanar top
 * faces z-fighting read as a ghost tile). The dead stacks are marked by
 * `TableScene`'s warm 0.5 tint alone (`DEAD_WALL_OFFSET` is 0: the
 * earlier fifth-of-a-tile step read as misaligned stacks rather than a
 * marker); the break gap grows naturally as tiles leave. Every stack
 * sits on its owner's staggered, yawed run (`wallRunPoint`).
 */
export function wallSlotPosition(
  ref: WallRef,
  me: Seat,
  sideWallIn = 0,
): { x: number; y: number; z: number; yaw: number; rel: Rel } {
  const rel = relOf(ref.wallSeat, me);
  const [lx, lz] = wallRunPoint((ref.stack - (STACKS_PER_WALL - 1) / 2) * WALL_PITCH);
  // Side walls (rel 1 / 3) step toward the centre by `sideWallIn`
  // (`LayoutOptions.sideWallIn`); the near and far runs stay.
  const across = lz + (ref.dead ? DEAD_WALL_OFFSET : 0) - (rel === 1 || rel === 3 ? sideWallIn : 0);
  const [x, z] = toWorld(rel, lx, across);
  // `setFromAxisAngle(Y, yaw)` turns local +x to (cos, −sin) in (x, z);
  // the run climbs +z with x, so the tile turns by −WALL_YAW.
  return { x, y: FLAT_Y + ref.level * TILE_D, z, yaw: yawOf(rel) - WALL_YAW, rel };
}

// ─── Hands + melds ─────────────────────────────────────────────────
export interface MeldSlotInfo {
  tile: Tile;
  /** Local x offset from the group's left edge to this tile's centre. */
  dx: number;
  rotated: boolean;
  /** Stacked on top of the tile below (gang's 4th). */
  stacked: boolean;
  faceDown: boolean;
}

/**
 * Who a concealed gang is laid out for. Other players see four backs
 * until the hand is over, then four faces. The owner sees the tile it is
 * made of between backs, so it still reads as concealed.
 */
export type ConcealedGangView = 'others' | 'owner' | 'handOver';

/**
 * Lays one meld out left→right in the owner's frame. The claimed
 * tile is rotated 90° at the end that points to the seat it came
 * from (left = previous seat, middle = across, right = next seat);
 * a gang's 4th tile stacks on top of the rotated tile (or the middle
 * tile when there is none). A concealed gang shows its owner that 4th
 * tile's face.
 */
export function layoutMeld(
  meld: Meld,
  owner: Seat,
  view: ConcealedGangView = 'others',
): { tiles: MeldSlotInfo[]; width: number } {
  const tiles = meld.tiles;
  const base = tiles.slice(0, 3);
  const extra = tiles.slice(3);
  const concealed = meld.kind === 'gang-concealed';
  let rotatedIdx = -1;
  if (meld.from !== undefined && meld.from !== owner && !concealed) {
    if (meld.from === prevSeat(owner)) rotatedIdx = 0;
    else if (meld.from === acrossSeat(owner)) rotatedIdx = 1;
    else if (meld.from === nextSeat(owner)) rotatedIdx = 2;
  }
  const out: MeldSlotInfo[] = [];
  let x = 0;
  const centres: number[] = [];
  base.forEach((t, i) => {
    const rotated = i === rotatedIdx;
    const w = rotated ? TILE_H : TILE_W;
    const cx = x + w / 2;
    centres.push(cx);
    out.push({
      tile: t,
      dx: cx,
      rotated,
      stacked: false,
      faceDown: concealed && view !== 'handOver',
    });
    x += w + (MELD_PITCH - TILE_W);
  });
  const width = x - (MELD_PITCH - TILE_W);
  const stackOn = rotatedIdx >= 0 ? rotatedIdx : 1;
  for (const t of extra) {
    out.push({
      tile: t,
      dx: centres[stackOn] ?? width / 2,
      rotated: rotatedIdx >= 0,
      stacked: true,
      faceDown: concealed && view === 'others',
    });
  }
  return { tiles: out, width };
}

export interface StandingMeldSlotInfo {
  tile: Tile;
  /** Local x offset from the group's left edge to this tile's centre. */
  dx: number;
  faceDown: boolean;
}

/**
 * Lays one meld out as a row of standing tiles at `HAND_PITCH` (the
 * user's own melds — see `LayoutOptions.ownMeldsStanding`): every tile
 * in the meld's own order, none turned or stepped out of the row (a
 * gang's fourth tile stands at the end). A concealed gang shows its owner
 * the two middle faces.
 * The claimed tile is not marked — under the 44° desktop camera a tile
 * stepped toward the camera read as misplaced (round-4 feedback), and
 * the flat opponents' melds keep the turned-tile rule for provenance.
 */
export function layoutMeldStanding(
  meld: Meld,
  view: ConcealedGangView = 'others',
): {
  tiles: StandingMeldSlotInfo[];
  width: number;
} {
  const concealed = meld.kind === 'gang-concealed';
  const tiles = meld.tiles.map((tile, i) => ({
    tile,
    dx: i * HAND_PITCH + TILE_W / 2,
    faceDown: concealed && (view === 'others' || (view === 'owner' && (i === 0 || i === 3))),
  }));
  return { tiles, width: meld.tiles.length * HAND_PITCH - (HAND_PITCH - TILE_W) };
}

export interface HandOrderOptions {
  sortMode: SortMode;
  manualOrder: readonly number[];
  drawnTileId: number | null;
}

/** Display order of the user's concealed hand; the drawn tile last. */
export function orderOwnHand(hand: readonly Tile[], opts: HandOrderOptions): Tile[] {
  const drawn = opts.drawnTileId;
  const rest = drawn === null ? [...hand] : hand.filter((t) => tileId(t) !== drawn);
  const drawnTile = drawn === null ? undefined : hand.find((t) => tileId(t) === drawn);
  let ordered: Tile[];
  if (opts.sortMode === 'manual' && opts.manualOrder.length > 0) {
    ordered = manualOrderHand(rest, opts.manualOrder);
  } else {
    ordered = orderHand(rest, opts.sortMode);
  }
  if (drawnTile) ordered.push(drawnTile);
  return ordered;
}

// ─── Full layout ───────────────────────────────────────────────────
export interface LayoutOptions extends HandOrderOptions {
  /** Hand end: opponents' concealed tiles lie face up in their row, concealed gangs included. */
  reveal: boolean;
  /**
   * Phone portrait: lay the user's hand out in this near-camera frame
   * (two standing rows) instead of on the table edge, and put their
   * exposed melds flat on the near rail (`OWN_MELD_Z_HELD`).
   */
  heldHand?: HeldHandFrame | null | undefined;
  /**
   * Portrait river zoom (with `heldHand`): lay the user's flat melds on
   * a shelf row just past their river (`zoomMeldShelf`) instead of at
   * `OWN_MELD_Z_HELD`. The plan-view zoom pins the near river's last
   * row above the held hand, so anything nearer the camera than that
   * row (the near rail) lies under the hand on screen —
   * round-FB5 ("when zooming in, the hand tiles hide the peng / chi
   * tiles"). The camera frames the shelf (`riverZoomFrameFor`'s
   * `shelfDepth`), so the group sits between the river block and the
   * hand at every phone size.
   */
  heldMeldsShelf?: boolean | undefined;
  /**
   * Portrait river zoom (with `heldMeldsShelf`): the river block the zoom
   * frames — its half-width and near edge (`cameraPresets.riverZoomBlock`,
   * fitted to the rows present) — which the meld shelf lies past and
   * right-aligns inside. Defaults to the reserved three-row block.
   */
  zoomBlock?: ZoomShelfBlock | undefined;
  /**
   * Uniform scale for river tiles (pitch + size) — phone portrait draws
   * discards 1.36× so their glyphs read at the width-bound table scale.
   */
  riverScale?: number | undefined;
  /**
   * Portrait river zoom: lay out no wall at all. The plan-view zoom
   * (`cameraPresets.riverZoomFrameFor`) frames the four rivers between
   * the zoom header and the held hand; the far wall would sit under the
   * header, the side walls off the frame's edges (or as 25 px strips of
   * backs on a short phone) and the near wall between the hand's rows —
   * so none of them is drawn, and the shell's tray hosts the draw
   * control (`wall-draw-next`) while the wall is away. A tile drawn
   * meanwhile appears in the hand (`flightFor` with no previous slot).
   */
  hideWalls?: boolean | undefined;
  /**
   * Show the user's own concealed hand and gangs backs-out (the pre-game
   * waiting table deals every filled seat a rack, the user's included).
   */
  concealOwn?: boolean | undefined;
  /**
   * Extra outward offset (world units, away from the table centre) for
   * the *side* seats' rows (rel 1 / 3): their concealed rack and their
   * flat melds move together so the row stays one line. The low phone-
   * landscape camera (31°) otherwise looks over the side wall's top
   * edge onto the inner half of a flat meld at `MELD_Z` — the wall
   * (two tiles high) hides it and the meld reads as sliding under the
   * wall (round-4 #1). `SIDE_SEAT_OUT_LOW` clears it; portrait and
   * desktop keep 0.
   */
  sideSeatOut?: number | undefined;
  /**
   * Outward offset (world units) for the *far* seat's (rel 2) row — rack
   * and flat melds together. Its melds lie at its own right, the half
   * of the far wall that the yaw swings toward them (`WALL_YAW`): at
   * `MELD_Z` a flat tile's inner edge (9.82) would sit 0.06 off the
   * outermost stack, so the row steps `FAR_SEAT_OUT` back. Default 0.
   */
  farSeatOut?: number | undefined;
  /**
   * Lay both *side* seats' (rel 1 / 3) exposed melds at the *left* end
   * of their row — before the concealed rack instead of after it. A
   * side seat's left end lies beside its own wall's heel, the half the
   * yaw swings *in* (outer face 9.16 → 9.52), and its right end beside
   * the overhanging half swung *out* (→ 9.88), whose two-high top face
   * projects 0.3–1.6 further onto the felt from every camera: melds
   * there read as wedged under the wall (round-6: "side-seat melds sit
   * flush against the side walls"). For the right seat the left end is
   * also the near end — the largest projection on the low landscape
   * camera, where the far end reads ~1.4× smaller (round-4 #1). The
   * group's internal order (claimed-tile rotation) is unchanged.
   */
  sideMeldsNear?: boolean | undefined;
  /**
   * Camera-sized row gaps (`rowTuningFor`); the world-space floors
   * apply when absent.
   */
  rows?: RowTuning | undefined;
  /**
   * Inward step (world units, toward the table centre) for the *side*
   * walls' runs (rel 1 / 3), stagger and yaw kept. The low phone-
   * landscape camera looks over a side wall's two-high top edge onto the
   * felt beyond it: from the 27° preset the heel half's top outer edge
   * (|x| 9.16–9.52) hides the felt out to |x| ≈ 10.7–11.1 — past a flat
   * side meld's inner edge at 10.47, so the meld read as wedged under
   * the wall (round-6 residual) and no step of the *row* could clear it
   * (its outer edge is 0.07 off the felt's edge). Stepping the walls in
   * `SIDE_WALL_IN_LOW` pulls that silhouette inside the meld's edge
   * instead; the tips (in the user's and the far seat's corridors) move
   * with the run — see `rowLeftLimit` / `rowTuningFor`. Default 0.
   */
  sideWallIn?: number | undefined;
  /**
   * Felt (world units) between the *left* seat's melds and its rack when
   * its melds lie first — at its far end (`sideMeldsNear`). From the low
   * landscape camera that end of the row recedes almost along the line
   * of sight, so the rack's end tile (standing, 1.36 high) overlaps the
   * flat meld behind it on screen: its outline drifts outward as it
   * recedes and covers the meld's outer half for ~1.5 units of felt
   * (round-6 critic: "the meld's first tile touches the stack's top
   * face, 0 px felt"). `SIDE_MELD_GAP_BEHIND` keeps the meld's end face
   * outside that outline; the right seat's melds lie *in front of* its
   * rack and keep `MELD_GAP`. Default `MELD_GAP`.
   */
  leftMeldGap?: number | undefined;
  /**
   * Camera position the side seats' meld → rack seam is sized from
   * (`sideMeldGapFor`, portrait); the world-space `MELD_GAP` applies when
   * absent. `sideSeamFelt` is the cloth to show at the seam (world
   * units; `SIDE_MELD_RACK_FELT` when absent — the shell passes a
   * px-sized value, `cameraPresets.sideSeamFeltFor`).
   */
  sideSeamCamera?: readonly [number, number, number] | undefined;
  sideSeamFelt?: number | undefined;
  /**
   * Uniform scale for the *side* seats' (rel 1 / 3) exposed melds. The
   * side melds are the smallest readable thing on the table: their
   * glyphs run sideways and, on the width-bound portrait camera, a flat
   * tile is ~19 CSS px across. 1.15 lifts that to ~22 px while the
   * meld's outer edge (10.5 + 0.78) stays inside the portrait frame and
   * its inner edge (9.72) a quarter-tile off the wall (round-4 #3).
   * Default 1.
   */
  sideMeldScale?: number | undefined;
  /**
   * Stand the *far* seat's (rel 2) exposed melds on the far rail, faces
   * toward the camera, instead of laying them flat in the rack line. The
   * low phone-landscape camera (31°) looks at the far side of the table
   * over the far wall: a flat meld at `MELD_Z` is hidden behind the
   * two-high stacks until the wall is drawn down, and even a flat tile
   * on a raised shelf there foreshortens to ~5 CSS px tall. Standing on
   * the rail (0.53 up, 1.9 further out) the tiles clear the wall's
   * silhouette and present their faces at ~21 px (round-4 #2). The rack
   * stays centred on the felt; the melds run from its right end.
   */
  farMeldsOnRail?: boolean | undefined;
  /**
   * Phone-landscape river zoom: drop the *side* seats' rows (rel 1 / 3 —
   * racks and melds) altogether. The 50° zoom frames the river block
   * between the chrome row and the footer; the side seats' melds fall on
   * the frame's left / right edges where perspective crops them to
   * ~60 % slivers (round-4 #5). The walls' near halves stay (they frame
   * the block); the far seat's row sits behind the header glass.
   */
  hideSideSeats?: boolean | undefined;
  /**
   * Stand the *user's* exposed melds upright in the hand row, faces to
   * the camera like the concealed tiles, instead of laying them flat in
   * the rack line with the claimed tile turned sideways (the user could
   * not read their own melds once a chi / peng landed — round-FB1). Each
   * meld is one aligned row — same z, same lean, no tile stepped out to
   * mark the claim (round-4: under the desktop camera a stepped tile
   * read as misplaced); a gang's fourth tile stands beside the third.
   * Ignored while the hand is held off the table (`heldHand`).
   */
  ownMeldsStanding?: boolean | undefined;
  /**
   * Waiting table (pre-game lobby): lay the wall tiles out as four
   * even, centred runs of whole stacks instead of the engine's break-
   * relative ring. The lobby state deals a rack per filled seat, so the
   * real ring would show a ragged run of missing stacks and a lone odd
   * tile beside one rack (round-4 #4); an odd remaining tile is hidden.
   */
  waitingWalls?: boolean | undefined;
}

/**
 * Side-seat outward shift for the low phone-landscape camera. At 31°
 * elevation a ray from the camera to a flat meld's inner edge (MELD_Z −
 * TILE_H/2 = 9.82) crosses the side wall's outer edge (9.48) at y ≈
 * 0.91 — under the two-tile stack top (1.24), so the wall occludes it.
 * Shifted 0.65 the inner edge moves to 10.47 and the same ray crosses
 * at y ≈ 1.42, clear of the stacks; the meld's outer edge (11.83)
 * stays on the felt (11.9). The rack (10.55 → 11.2, base to 11.51)
 * follows so rack and melds remain one row.
 */
export const SIDE_SEAT_OUT_LOW = 0.65;

/**
 * Side walls' inward step on phone landscape (`LayoutOptions.sideWallIn`).
 * Sized by projection from the 27° preset (camera 8.6 up): a two-high
 * stack's top outer edge at |x| casts onto the felt at |x| · cy / (cy −
 * 1.24) ≈ 1.17 |x|; the heel half's outer face (9.16–9.52) needs to sit
 * at ≤ 8.97 for the shadow to end ≥ 4 CSS px (≈ 0.13) inside a flat
 * meld's inner edge (`MELD_Z` + `SIDE_SEAT_OUT_LOW` − 0.68 = 10.47) on
 * the far end too, where the left seat's melds lie beside mid-run
 * stacks. 0.6 keeps the walls' inner faces (7.52) 1.1 off the side
 * rivers' third row (6.38), the heel ends 0.8 off the neighbouring
 * runs' inner faces, and the tips' shadows still run away from the
 * user's and the far seat's rows (`layout.test.ts` pins the numbers).
 */
export const SIDE_WALL_IN_LOW = 0.6;

/**
 * Felt between the left seat's far-end melds and its rack on phone
 * landscape (`LayoutOptions.leftMeldGap`). From the 27° preset (camera
 * 8.6 up, 20.7 back) a ray over the rack's end tile at |x| 10.9–11.5
 * drifts outward ≈ 3.5 % per unit of depth, so the tile's outline still
 * covers the meld's outer half (|x| to 11.83) 1.2 units behind it and
 * clears the meld's end face from 1.5; 1.8 leaves the rack's silhouette
 * wholly beside the meld (`layout.test.ts` pins it by projection). A
 * one-meld row (3.4 + 1.8 + 10.3) then slides 0.27 toward the near end
 * off the far wall's tip; four melds slide 0.72, the near end at 8.9.
 */
export const SIDE_MELD_GAP_BEHIND = 1.8;

/**
 * Side-seat outward shift for the desktop preset (44°, camera on the
 * table's centre line). Seen from the inside, a side wall's two-high top
 * face overhangs the felt beyond its outer edge by ≈ 0.62 · 9.5 / 22 ≈
 * 0.27 units, so a flat meld whose inner edge sits at 9.82 (`MELD_Z`)
 * shows no felt between itself and the wall's ivory side and reads as
 * tucked under it (round-4 #2). 0.45 puts the meld's inner edge at 10.27
 * — a fifth of a tile of visible felt past the overhang — while the rack
 * (10.55 → 11.0, base to ≈ 11.3) stays inside the rail (11.9).
 */
export const SIDE_SEAT_OUT_DESKTOP = 0.45;

/**
 * Side-seat outward shift on the portrait table. A side seat's 1.15×
 * melds (`SIDE_MELD_SCALE_PORTRAIT`) lie at its left end beside its
 * wall's heel half (`sideMeldsNear`, outer face 9.16–9.52); the rack
 * runs on past the wall's centre toward the out-swinging half (9.88),
 * so the row's inner edge (9.72 at `MELD_Z`) would sit 0.16 short of
 * the outermost stack. 0.25 puts it at 9.97 while the meld's outer edge
 * (11.53) stays inside the ±11.6 portrait frame and the rack's base
 * (11.11) inside the rail — the frame leaves no room for more (a bigger
 * step crops the melds at the viewport edge), so the seam between a
 * side seat's melds and its rack is closed along the row instead
 * (`sideMeldGapFor`).
 */
export const SIDE_SEAT_OUT_PORTRAIT = 0.25;

/**
 * Far-seat outward shift, every preset (`LayoutOptions.farSeatOut`):
 * the far seat's flat melds at `MELD_Z` (inner edge 9.82) meet the far
 * wall's out-swinging half (outermost stack 9.88); 0.3 keeps 0.24 of
 * felt between them, with the rack's base at 11.16 inside the rail.
 */
export const FAR_SEAT_OUT = 0.3;

/**
 * Side-seat meld scale on the width-bound portrait table (see
 * `LayoutOptions.sideMeldScale`): 1.15 keeps the scaled tile's inner
 * edge (10.5 − 0.78 = 9.72) a quarter-tile off the wall's outer edge
 * (9.48) and its outer edge (11.28) inside the ±11.6 frame.
 */
export const SIDE_MELD_SCALE_PORTRAIT = 1.15;

/**
 * Row split for the held hand: one row while the hand *plus its drawn
 * slot* fits `HELD_ROW_MAX`, otherwise half the base hand (rounded up)
 * on the back row and the rest — drawn tile last — on the front row.
 * Returns row lengths, back row first.
 *
 * The split is decided from the base hand (`total` less the drawn tile
 * when `hasDrawn`) with the drawn slot always reserved, so the row
 * structure holds across a turn: a 13-tile hand is 7 + 6 and 7 + 7 once
 * drawn, a 7-tile hand (two melds out) 4 + 3 then 4 + 4. Round-4
 * feedback: splitting on the raw count kept 7 + the drawn tile on one
 * row, which the frame — sized for `HELD_ROW_MAX` tiles — cannot hold,
 * so the outer tiles ran off both edges of the phone.
 */
export function heldRowSplit(total: number, hasDrawn: boolean): number[] {
  if (total <= 0) return [];
  const base = hasDrawn ? total - 1 : total;
  if (base + 1 <= HELD_ROW_MAX) return [total];
  const back = Math.ceil(base / 2);
  return [back, total - back];
}

type V3 = [number, number, number];

/** Quaternion (x, y, z, w) whose columns are the orthonormal basis. */
export function quatFromBasis(right: V3, up: V3, forward: V3): [number, number, number, number] {
  const m00 = right[0];
  const m01 = up[0];
  const m02 = forward[0];
  const m10 = right[1];
  const m11 = up[1];
  const m12 = forward[1];
  const m20 = right[2];
  const m21 = up[2];
  const m22 = forward[2];
  const trace = m00 + m11 + m22;
  let x: number;
  let y: number;
  let z: number;
  let w: number;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    w = 0.25 / s;
    x = (m21 - m12) * s;
    y = (m02 - m20) * s;
    z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  return [x, y, z, w];
}

/**
 * Slots for the user's held hand. `hand` is already in display order
 * (drawn tile last); `drawnIdx` gets the extra gap.
 */
export function heldHandSlots(
  hand: readonly Tile[],
  drawnIdx: number,
  frame: HeldHandFrame,
  seat: Seat,
): TileSlot[] {
  const rows = heldRowSplit(hand.length, drawnIdx >= 0);
  const out: TileSlot[] = [];
  const { right, up, forward, origin, lean } = frame;
  const { scale, drawnGap } = frame.fit ?? { scale: 1, drawnGap: DRAWN_GAP };
  const tileW = TILE_W * scale;
  // Tile axes: the face tips up toward the sky by `lean`, so the
  // printed side catches the key light and reads as a 3D object.
  const c = Math.cos(lean);
  const sn = Math.sin(lean);
  const tUp: V3 = [
    up[0] * c - forward[0] * sn,
    up[1] * c - forward[1] * sn,
    up[2] * c - forward[2] * sn,
  ];
  const tFwd: V3 = [
    forward[0] * c + up[0] * sn,
    forward[1] * c + up[1] * sn,
    forward[2] * c + up[2] * sn,
  ];
  const quat = quatFromBasis(right, tUp, tFwd);
  let start = 0;
  rows.forEach((len, r) => {
    // Row 0 of `rows` is the back (top) row; the last row is the front.
    const rowFromFront = rows.length - 1 - r;
    const rowHasDrawn = drawnIdx >= start && drawnIdx < start + len;
    // The back row never holds the drawn tile, so it has room for the usual gaps.
    const usualGap = HAND_PITCH - TILE_W;
    const gap = rowFromFront === 0 ? (frame.fit?.gap ?? usualGap) : usualGap;
    const width = len * (tileW + gap) - gap + (rowHasDrawn ? drawnGap : 0);
    let cursor = -width / 2;
    // Smaller tiles still stand on the same line.
    const v = (TILE_H * scale) / 2 + rowFromFront * frame.rowPitch;
    const depth = -rowFromFront * HELD_ROW_DEPTH;
    for (let i = 0; i < len; i++) {
      const idx = start + i;
      if (idx === drawnIdx) cursor += drawnGap;
      const u = cursor + tileW / 2;
      cursor += tileW + gap;
      out.push({
        id: tileId(hand[idx]!),
        zone: 'hand',
        seat,
        rel: 0,
        x: origin[0] + right[0] * u + tUp[0] * v + forward[0] * depth,
        y: origin[1] + right[1] * u + tUp[1] * v + forward[1] * depth,
        z: origin[2] + right[2] * u + tUp[2] * v + forward[2] * depth,
        base: 'standing',
        yaw: 0,
        tilt: 0,
        back: false,
        index: idx,
        quat,
        ...(scale === 1 ? null : { scale }),
      });
    }
    start += len;
  });
  return out;
}

function emptyLayout(): Layout {
  const arr: Layout = [];
  for (let i = 0; i < TOTAL_TILES; i++) arr.push(null);
  return arr;
}

function put(layout: Layout, slot: TileSlot): void {
  layout[slot.id] = slot;
}

/**
 * The complete table: four walls, four hands (+ melds), four rivers.
 * Tiles not present anywhere in `state` (shouldn't happen mid-hand)
 * stay `null` and are hidden.
 */
export function computeLayout(state: GameState, me: Seat, opts: LayoutOptions): Layout {
  const layout = emptyLayout();

  if (opts.waitingWalls) placeWaitingWalls(layout, state, me);
  else if (opts.hideWalls !== true) placeWalls(layout, state, me, opts.sideWallIn ?? 0);

  for (const seat of [0, 1, 2, 3] as Seat[]) {
    const rel = relOf(seat, me);
    const yaw = yawOf(rel);
    const isMe = seat === me;
    const isSide = !isMe && (rel === 1 || rel === 3);
    if (isSide && opts.hideSideSeats === true) {
      // Zoomed landscape: the side seats' rivers still show; their rows do not.
      placeRiver(layout, state, seat, rel, yaw, opts.riverScale ?? 1);
      continue;
    }
    const sideOut = isSide ? (opts.sideSeatOut ?? 0) : rel === 2 ? (opts.farSeatOut ?? 0) : 0;
    const handZ = (isMe ? OWN_HAND_Z : HAND_Z) + sideOut;
    const meldZ = MELD_Z + sideOut;

    // Hand + melds share one row centred on the seat.
    // Placeholders are left as they stand: sorting them would shuffle the backs.
    const hand =
      isMe && opts.concealOwn !== true ? orderOwnHand(state.hands[seat], opts) : state.hands[seat];
    const standingOwn = isMe && opts.ownMeldsStanding === true && !opts.heldHand;
    const view: ConcealedGangView = opts.reveal
      ? 'handOver'
      : isMe && opts.concealOwn !== true
        ? 'owner'
        : 'others';
    const standingMelds = standingOwn
      ? state.melds[seat].map((m) => layoutMeldStanding(m, view))
      : [];
    const melds = standingOwn ? [] : state.melds[seat].map((m) => layoutMeld(m, seat, view));
    const drawnIdx =
      isMe && opts.drawnTileId !== null
        ? hand.findIndex((t) => tileId(t) === opts.drawnTileId)
        : -1;
    if (isMe && opts.heldHand) {
      // Phone portrait: the concealed hand is held near the camera and
      // the exposed melds lie flat on the near rail, right-aligned.
      for (const slot of heldHandSlots(hand, drawnIdx, opts.heldHand, seat))
        put(layout, { ...slot, back: opts.concealOwn === true });
      const widthAt1 = meldGroupsWidth(melds);
      if (opts.heldMeldsShelf === true) {
        // River zoom: the melds move to the shelf past the river, where
        // the plan view keeps them in frame above the hand.
        const shelf = zoomMeldShelf(opts.riverScale ?? 1, widthAt1, opts.zoomBlock);
        placeMelds(
          layout,
          melds,
          seat,
          rel,
          yaw,
          shelf.z,
          shelf.right - widthAt1 * shelf.scale,
          shelf.scale,
        );
      } else {
        const meldsWidth = widthAt1 * OWN_MELD_SCALE_HELD;
        placeMelds(
          layout,
          melds,
          seat,
          rel,
          yaw,
          OWN_MELD_Z_HELD,
          OWN_MELD_RIGHT - meldsWidth,
          OWN_MELD_SCALE_HELD,
          RAIL_TOP,
          KONG_TOP_STEP_HELD,
        );
      }
      // River below still applies.
      placeRiver(layout, state, seat, rel, yaw, opts.riverScale ?? 1);
      continue;
    }
    const handWidth =
      hand.length > 0
        ? hand.length * HAND_PITCH - (HAND_PITCH - TILE_W) + (drawnIdx >= 0 ? DRAWN_GAP : 0)
        : 0;
    const meldScale = !isMe && (rel === 1 || rel === 3) ? (opts.sideMeldScale ?? 1) : 1;
    const railMelds = !isMe && rel === 2 && opts.farMeldsOnRail === true && melds.length > 0;
    const groups = standingOwn ? standingMelds : melds;
    const meldsWidth = railMelds ? 0 : meldGroupsWidth(groups) * meldScale;
    // Side seats: melds first (their left end, beside their own wall's
    // in-swinging heel), then the rack. The left seat's melds then lie
    // behind its rack from the cameras (`LayoutOptions.leftMeldGap`).
    const meldsFirst = opts.sideMeldsNear === true && isSide && melds.length > 0 && !railMelds;
    const meldGap = meldsFirst && rel === 3 ? (opts.leftMeldGap ?? MELD_GAP) : MELD_GAP;
    const total =
      handWidth + (groups.length > 0 && hand.length > 0 && !railMelds ? meldGap : 0) + meldsWidth;
    // A row is centred on its seat unless its left end would run into
    // the overhang standing there (`rowLeftLimit`, the camera-sized gap
    // when the shell passes one): then the whole row slides right by
    // the overrun.
    // Only the right seat's near end stands *behind* the near wall's tip
    // from the cameras (its projected top face — `RowTuning`); the far and
    // left seats keep the world floor. The user's and the far seat's left
    // ends stand at the side walls' tips, which `sideWallIn` steps in.
    const gap = isMe ? opts.rows?.ownOverhangGap : rel === 1 ? opts.rows?.overhangGap : undefined;
    const tipIn = rel === 0 || rel === 2 ? (opts.sideWallIn ?? 0) : 0;
    const limit = rowLeftLimit(isMe, gap, tipIn);
    // Side seats with melds first: the meld → rack seam is camera-sized
    // (`sideMeldGapFor`, portrait) at the seam's own position — found from
    // the row as it would centre with the world gap (the gap's effect on
    // the seam's position is a hundredth of itself). The landscape left
    // seat keeps its wider world gap instead (`leftMeldGap`).
    let seamGap = meldGap;
    if (meldsFirst && hand.length > 0 && opts.sideSeamCamera) {
      const seamLx = Math.max(-total / 2, limit) + meldsWidth;
      seamGap = sideMeldGapFor(
        opts.sideSeamCamera,
        rel as 1 | 3,
        seamLx,
        meldScale,
        opts.sideSeamFelt,
      );
      // …but never so wide that the row's right end leaves the felt.
      const room = ROW_END_LIMIT - (Math.max(-total / 2, limit) + total);
      seamGap = Math.max(meldGap, Math.min(seamGap, meldGap + Math.max(0, room)));
    }
    const rowWidth = total + (seamGap - meldGap) * (meldsFirst && hand.length > 0 ? 1 : 0);
    let cursor = Math.max(-rowWidth / 2, limit);
    if (meldsFirst) {
      cursor = placeMelds(layout, melds, seat, rel, yaw, meldZ, cursor, meldScale);
      if (hand.length > 0) cursor += seamGap;
    }

    const revealOpp = !isMe && opts.reveal;
    hand.forEach((t, i) => {
      if (i === drawnIdx) cursor += DRAWN_GAP;
      const lx = cursor + TILE_W / 2;
      cursor += HAND_PITCH;
      const [x, z] = toWorld(rel, lx, handZ);
      put(layout, {
        id: tileId(t),
        zone: isMe ? 'hand' : 'oppHand',
        seat,
        rel,
        x,
        y: revealOpp ? FLAT_Y : STAND_Y,
        z,
        base: revealOpp ? 'flatUp' : 'standing',
        yaw,
        tilt: revealOpp ? 0 : isMe ? HAND_TILT : OPP_TILT,
        back: (!isMe || opts.concealOwn === true) && !revealOpp,
        index: i,
      });
    });
    if (railMelds) {
      placeRailMelds(layout, melds, seat, rel, yaw, handWidth / 2 + MELD_GAP);
    } else if (standingOwn) {
      if (hand.length > 0 && standingMelds.length > 0) cursor += MELD_GAP - (HAND_PITCH - TILE_W);
      placeStandingMelds(layout, standingMelds, seat, rel, yaw, handZ, cursor);
    } else if (!meldsFirst) {
      if (hand.length > 0 && melds.length > 0) cursor += MELD_GAP - (HAND_PITCH - TILE_W);
      placeMelds(layout, melds, seat, rel, yaw, meldZ, cursor, meldScale);
    }

    placeRiver(layout, state, seat, rel, yaw, opts.riverScale ?? 1);
  }
  return layout;
}

/** Width of a row of laid-out meld groups at scale 1 (`MELD_GROUP_GAP` between groups). */
function meldGroupsWidth(groups: readonly { width: number }[]): number {
  if (groups.length === 0) return 0;
  return groups.reduce((acc, m) => acc + m.width, 0) + (groups.length - 1) * MELD_GROUP_GAP;
}

/**
 * Width of a seat's exposed melds laid flat in one row at scale 1
 * (`layoutMeld` widths with `MELD_GROUP_GAP` between groups) — what
 * `zoomMeldShelf` sizes the shelf for. Pure.
 */
export function meldsRowWidth(melds: readonly Meld[], owner: Seat): number {
  return meldGroupsWidth(melds.map((m) => layoutMeld(m, owner)));
}

/**
 * The part of the zoom's river block the shelf lays out against: the
 * frame's half-width (world x, pad included) and the block's near edge
 * (world z) — `cameraPresets.RiverZoomBlock` without the far edge.
 */
export interface ZoomShelfBlock {
  xHalf: number;
  near: number;
  /**
   * Far edge (owner's z) of the user's own river's last row *present*
   * — the line the meld shelf lies `SHELF_GAP` past, so the melds read
   * as the river's next row rather than as a row attached to the hand.
   * `near` reserves one more row beyond it (`cameraPresets.riverZoomBlock`);
   * the shelf takes that reserved row. Defaults to `near`.
   */
  ownNear?: number | undefined;
  /**
   * Near end (world z) of each row of the *left* seat's river, first row
   * first, 0 for an empty one. That river runs toward the user, so from
   * its fifth tile it can lie beside the shelf; `zoomMeldShelf` keeps the
   * melds off it.
   */
  leftNear?: readonly number[] | undefined;
}

/**
 * Half-width a zoom block needs for a meld row of `meldsWidthAt1` (scale
 * 1, `meldsRowWidth`) to lie on its shelf at `SHELF_MIN_SCALE` or more,
 * `SHELF_MARGIN` inside each side; 0 with no melds. Pure.
 */
export function zoomShelfXHalf(meldsWidthAt1: number): number {
  return meldsWidthAt1 > 0 ? (meldsWidthAt1 * SHELF_MIN_SCALE) / 2 + SHELF_MARGIN : 0;
}

/** The portrait river zoom's meld shelf — see `zoomMeldShelf`. */
export interface ZoomMeldShelf {
  /** Centre line of the shelf row (owner's frame z). */
  z: number;
  /** Right edge the meld group is aligned to (owner's frame x). */
  right: number;
  /** Uniform tile scale of the shelf's melds. */
  scale: number;
  /** Felt the shelf adds past the block's near edge (0 with no melds, or when the shelf lies inside the block). */
  depth: number;
}

/**
 * Portrait river zoom meld shelf: the user's flat melds lie in one row
 * just past the zoom block's near edge (`SHELF_GAP` of felt),
 * right-aligned `SHELF_MARGIN` inside the block's right edge (its
 * half-width — the river's far edge + `ZOOM_BLOCK_PAD` for the
 * reserved three-row block, the frame's half-width at the tight scale),
 * at `OWN_MELD_SCALE_HELD` (1.3×, the held hand's melds) unless
 * the row at that scale is wider than the block minus its margins, in
 * which case the scale shrinks to fit (four turned-tile melds land at
 * ~1.1× in the reserved block). `depth` is the felt the shelf takes
 * past the block's edge — what `cameraPresets.riverZoomFrameFor` adds
 * to the near point it pins above the held hand — and 0 when there is
 * nothing on the shelf. `meldsWidthAt1` is the row's width at scale 1
 * (`meldsRowWidth`); `block` is the frame's fitted river block
 * (`cameraPresets.riverZoomBlock`), default the reserved one. Round-5
 * critic: with a one-row near river the shelf on the reserved line lay
 * 58–72 px under the block but 13–14 px above the hand, reading as
 * attached to the hand; following the block's near edge (its rows
 * present plus one, `riverZoomBlock`) still left it 39–75 px under the
 * river's last row and 13–38 above the hand (round-6). The shelf now
 * lies `SHELF_GAP` past the user's *own* river's last row present
 * (`block.ownNear`) — in the row the block reserves for the next
 * discard — so it reads as the river's next row (≈ 2–5 px of felt) and
 * the room the frame keeps is between the shelf and the hand; a discard
 * landing in that row grows the block and moves the shelf out with it.
 * `depth` is the felt the shelf takes past the block's near edge (0
 * while it lies inside the block).
 *
 * The left seat's river runs down beside that row (`block.leftNear`).
 * Where it reaches the shelf's line, the melds take the width right of
 * it if they fit there at `SHELF_MIN_SCALE` or more (one and two melds);
 * otherwise (three and four) the shelf moves down past its end. Pure.
 */
export function zoomMeldShelf(
  riverScale: number,
  meldsWidthAt1: number,
  block?: ZoomShelfBlock | undefined,
): ZoomMeldShelf {
  const farEdge = riverMetrics(riverScale).farEdge;
  const nearEdge = block?.near ?? farEdge;
  let rowEdge = block?.ownNear ?? nearEdge;
  const right = (block?.xHalf ?? farEdge + ZOOM_BLOCK_PAD) - SHELF_MARGIN;
  const room = 2 * right;
  let scale =
    meldsWidthAt1 * OWN_MELD_SCALE_HELD > room ? room / meldsWidthAt1 : OWN_MELD_SCALE_HELD;
  const leftNear = block?.leftNear ?? [];
  const beside = leftNear.findIndex((near) => near > rowEdge);
  if (beside >= 0 && meldsWidthAt1 > 0) {
    // The first row that reaches the shelf is the one nearest to it.
    const riverRight = -(RIVER_NEAR_EDGE + beside * riverMetrics(riverScale).pitchZ);
    const fit = (right - riverRight - SHELF_GAP) / meldsWidthAt1;
    if (fit >= SHELF_MIN_SCALE) scale = Math.min(scale, fit);
    else rowEdge = Math.max(...leftNear);
  }
  const z = rowEdge + SHELF_GAP + (TILE_H / 2) * scale;
  return {
    z,
    right,
    scale,
    depth: meldsWidthAt1 > 0 ? Math.max(0, z + (TILE_H / 2) * scale - nearEdge) : 0,
  };
}

/**
 * Lays a seat's meld groups left→right from `left` (owner's frame) on the
 * rack line `meldZ`, on a surface `baseY` above the felt; returns the cursor
 * after the last group (the trailing group gap excluded). `kongTopStep` turns
 * every kong's fourth tile across the row and steps it that far toward the
 * owner (tile widths); without it the tile lies square on the one below.
 */
function placeMelds(
  layout: Layout,
  melds: readonly { tiles: MeldSlotInfo[]; width: number }[],
  seat: Seat,
  rel: Rel,
  yaw: number,
  meldZ: number,
  left: number,
  scale = 1,
  baseY = 0,
  kongTopStep = 0,
): number {
  let cursor = left;
  melds.forEach((m, mi) => {
    const groupLeft = cursor;
    let idx = 0;
    for (const ms of m.tiles) {
      const lx = groupLeft + ms.dx * scale;
      const stepped = ms.stacked && kongTopStep > 0;
      const [x, z] = toWorld(rel, lx, meldZ + (stepped ? kongTopStep * scale : 0));
      put(layout, {
        id: tileId(ms.tile),
        zone: 'meld',
        seat,
        rel,
        x,
        y: baseY + (FLAT_Y + (ms.stacked ? TILE_D : 0)) * scale,
        z,
        base: ms.faceDown ? 'flatDown' : 'flatUp',
        yaw: yaw + (ms.rotated || stepped ? Math.PI / 2 : 0),
        tilt: 0,
        back: ms.faceDown,
        index: mi * 4 + idx++,
        ...(scale !== 1 ? { scale } : {}),
      });
    }
    cursor += (m.width + MELD_GROUP_GAP) * scale;
  });
  return melds.length > 0 ? cursor - MELD_GROUP_GAP * scale : cursor;
}

/**
 * The user's melds stood upright in the hand row (`LayoutOptions.
 * ownMeldsStanding`), running right from `left` at `HAND_PITCH` with the
 * hand's lean, every tile on the hand's line.
 */
function placeStandingMelds(
  layout: Layout,
  melds: readonly { tiles: StandingMeldSlotInfo[]; width: number }[],
  seat: Seat,
  rel: Rel,
  yaw: number,
  handZ: number,
  left: number,
): void {
  let cursor = left;
  melds.forEach((m, mi) => {
    let idx = 0;
    for (const ms of m.tiles) {
      const [x, z] = toWorld(rel, cursor + ms.dx, handZ);
      put(layout, {
        id: tileId(ms.tile),
        zone: 'meld',
        seat,
        rel,
        x,
        y: STAND_Y,
        z,
        base: 'standing',
        yaw,
        tilt: HAND_TILT,
        back: ms.faceDown,
        index: mi * 4 + idx++,
      });
    }
    cursor += m.width + MELD_GROUP_GAP;
  });
}

/** Top of the wood rail (its box is centred `RAIL_H / 2 − 0.02` up). */
export const RAIL_TOP = RAIL_H - 0.02;
/**
 * Centre line of the user's flat melds while the hand is held (phone
 * portrait): on the near rail, 0.1 past its centre line. They don't fit on
 * the felt. The strip between the near wall's yawed tip
 * (`WALL_OVERHANG_OUTER` 9.88) and the rail (11.9) is 2.02 deep, a 1.3×
 * tile takes 1.77 of it, and its top face casts ≈ 0.6 more toward the wall
 * from the 50–55° cameras of short phones, over the wall's foot. Up here
 * (z 11.67–13.43) a tile's middle rests on the wood and its ends overhang by
 * 0.23 and 0.43. The near edge projects 1–5 px below the rail's own, so the
 * apron still parts it from the held hand.
 * `match-own-meld-near-wall` shoots it.
 */
export const OWN_MELD_Z_HELD = FELT_HALF + RAIL_WIDTH / 2 + 0.1;
/**
 * Step toward the player of a kong's fourth tile on the near rail, tile
 * widths at scale 1. Square on the tile below, its top face reached over the
 * wall's foot on the shortest phones. It lies across the row there, also on
 * a concealed kong: left lengthways that one would need half as much again
 * and then come too near the held hand on tall phones. Two thirds of it still rest on the tile
 * below, and the two together balance over the rail's flat top.
 */
export const KONG_TOP_STEP_HELD = 0.32;
/**
 * Centre line (owner's frame) of melds stood on the far rail — see
 * `LayoutOptions.farMeldsOnRail`. On the rail's inner half (0.35 past
 * the felt's edge: the tile's foot on the rail with its lean's overhang
 * still inside the 1.1 rail), not its centre line — every 0.1 nearer
 * the camera drops the tiles' tops ~1 CSS px below the landscape chrome
 * row (round-6 item "far-seat melds crowd the chrome row").
 */
export const RAIL_MELD_Z = FELT_HALF + 0.35;
/** Backward lean of rail-standing melds: the face tips up toward the low camera. */
export const RAIL_MELD_TILT = 0.2;

/**
 * The far seat's melds stood on the far rail (`LayoutOptions.
 * farMeldsOnRail`), faces toward the table centre, running from `left`
 * (the rack's right end) toward the owner's right at `MELD_PITCH`. A
 * claimed tile is not turned (a 90° yaw would stand it edge-on); a
 * gang's fourth tile stands beside the third.
 */
function placeRailMelds(
  layout: Layout,
  melds: readonly { tiles: MeldSlotInfo[]; width: number }[],
  seat: Seat,
  rel: Rel,
  yaw: number,
  left: number,
): void {
  let cursor = left;
  melds.forEach((m, mi) => {
    let idx = 0;
    for (const ms of m.tiles) {
      const lx = cursor + TILE_W / 2;
      cursor += MELD_PITCH;
      const [x, z] = toWorld(rel, lx, RAIL_MELD_Z);
      put(layout, {
        id: tileId(ms.tile),
        zone: 'meld',
        seat,
        rel,
        x,
        y: RAIL_TOP + STAND_Y,
        z,
        base: 'standing',
        // Standing tiles face their owner; a half turn faces the centre,
        // and the lean then tips the top edge toward the rail (away from
        // the camera) so the face looks up at it.
        yaw: yaw + Math.PI,
        tilt: RAIL_MELD_TILT,
        back: ms.faceDown,
        index: mi * 4 + idx++,
      });
    }
    cursor += MELD_GROUP_GAP;
  });
}

/**
 * Walls as the engine sees them: it pops live tiles from the end of
 * `wall` and shifts gang replacements from the front of `deadWall`;
 * physically the remaining tiles never move, so map them onto the *full*
 * set of slots offset by how many have already gone (the gap next to the
 * break grows as the hand progresses, the dead wall shrinks from its
 * break end — the two ends of the deck meet at the gap).
 */
function placeWalls(layout: Layout, state: GameState, me: Seat, sideWallIn: number): void {
  const refs = wallSlotRefs(
    state.dealer,
    state.openingRolls?.breakPosition,
    LIVE_TILES,
    DEAD_TILES,
  );
  const drawn = Math.max(0, LIVE_TILES - state.wall.length);
  refs.live.forEach((ref, k) => {
    const i = k - drawn;
    if (i < 0) return;
    const tile = state.wall[state.wall.length - 1 - i];
    if (!tile) return;
    const p = wallSlotPosition(ref, me, sideWallIn);
    put(layout, {
      id: tileId(tile),
      zone: 'wall',
      seat: ref.wallSeat,
      rel: p.rel,
      x: p.x,
      y: p.y,
      z: p.z,
      base: 'flatDown',
      yaw: p.yaw,
      tilt: 0,
      back: true,
      index: i,
    });
  });
  const deadGone = Math.max(0, DEAD_TILES - state.deadWall.length);
  refs.dead.forEach((ref, j) => {
    const i = j - deadGone;
    if (i < 0) return;
    const tile = state.deadWall[i];
    if (!tile) return;
    const p = wallSlotPosition(ref, me, sideWallIn);
    put(layout, {
      id: tileId(tile),
      zone: 'deadWall',
      seat: ref.wallSeat,
      rel: p.rel,
      x: p.x,
      y: p.y,
      z: p.z,
      base: 'flatDown',
      yaw: p.yaw,
      tilt: 0,
      back: true,
      index: i,
    });
  });
}

/**
 * Waiting-table walls (`LayoutOptions.waitingWalls`): every tile still in
 * `wall` + `deadWall` lies in one of four centred runs of whole stacks,
 * the runs as even as the count allows (the extra stacks go to the seats
 * nearest the viewer). A leftover single tile stays hidden. Keeps the
 * `WALL_STAGGER` pinwheel so the runs sit like the real walls will.
 */
function placeWaitingWalls(layout: Layout, state: GameState, me: Seat): void {
  const tiles = [...state.deadWall, ...state.wall];
  const stacks = Math.floor(tiles.length / 2);
  const base = Math.floor(stacks / 4);
  let extra = stacks - base * 4;
  let k = 0;
  for (let i = 0; i < 4; i++) {
    // Viewer's wall first (rel 0), then round the table, so the extra
    // stacks land on the near / side walls a portrait camera shows.
    const wallSeat = ((me + i) % 4) as Seat;
    const n = Math.min(STACKS_PER_WALL, base + (extra > 0 ? 1 : 0));
    if (extra > 0) extra--;
    const first = Math.floor((STACKS_PER_WALL - n) / 2);
    for (let j = 0; j < n; j++) {
      for (const level of [0, 1] as const) {
        const tile = tiles[k];
        if (!tile) return;
        const p = wallSlotPosition({ wallSeat, stack: first + j, level, dead: false }, me);
        put(layout, {
          id: tileId(tile),
          zone: 'wall',
          seat: wallSeat,
          rel: p.rel,
          x: p.x,
          y: p.y,
          z: p.z,
          base: 'flatDown',
          yaw: p.yaw,
          tilt: 0,
          back: true,
          index: k,
        });
        k++;
      }
    }
  }
}

/** Centre line of the first river row for a tile scale (near edge fixed). */
export function riverZ0(scale: number): number {
  return RIVER_NEAR_EDGE + (TILE_H / 2) * scale;
}

/**
 * River metrics for a tile scale, in the owner's frame. The four rivers
 * are laid out as a pinwheel: each row is shifted toward its owner's
 * right by `shift`, chosen so the row's *left* end never reaches past
 * the near edge of the neighbouring seat's first row (rotated 90°, that
 * neighbour's river occupies the strip |lx| ≤ its half-width beside
 * ours). Centred rows collided at the corners once both rivers held
 * six tiles — round-3: the right seat's rotated 六萬 sat on the user's
 * fifth discard.
 */
export function riverMetrics(scale: number): {
  pitchX: number;
  pitchZ: number;
  /** Half-width of a full row (edge to edge). */
  halfWidth: number;
  /** Rightward pinwheel shift of every row. */
  shift: number;
  /** Near edge (toward the table centre) of the first row. */
  nearEdge: number;
  /** Far edge of the last regular row. */
  farEdge: number;
  /** Right edge of a full row (the far end of the owner's pinwheel arm). */
  rightEdge: number;
} {
  const pitchX = RIVER_PITCH_X * scale;
  const pitchZ = RIVER_PITCH_Z * scale;
  const halfWidth = (RIVER_COLS * pitchX - (pitchX - TILE_W * scale)) / 2;
  const nearEdge = RIVER_NEAR_EDGE;
  const z0 = riverZ0(scale);
  const shift = Math.max(0, halfWidth - nearEdge + RIVER_CORNER_GAP);
  const farEdge = z0 + (RIVER_ROWS - 1) * pitchZ + (TILE_H / 2) * scale;
  return { pitchX, pitchZ, halfWidth, shift, nearEdge, farEdge, rightEdge: shift + halfWidth };
}

/** Along-x of the dealer chip beside the left neighbour's river arm (dealer's frame). */
const CHIP_X = -5.2;
/**
 * Felt the chip keeps between its far edge and the near wall's inner
 * face before it moves out of the wall's shadow into the corner spot.
 */
const CHIP_WALL_ROOM = 1.0;
/**
 * Portrait corner spot (`dealerChipLocal`): felt between the near
 * wall's heel stack (its outer face) and the chip's far edge, and the
 * chip's centre past the heel's left edge toward the left wall.
 */
export const CHIP_FRONT_GAP = 0.6;
export const CHIP_HEEL_OVERLAP = 0.55;

/**
 * Dealer chip centre in the dealer's seat frame (x right, z toward
 * them): the near-*left* corner, just beyond the right end of the left
 * neighbour's pinwheel arm (which runs along our left side at
 * z ≤ `rightEdge`) and left of our own river (which starts at
 * lx ≥ shift − halfWidth). Two spots, by river scale:
 *
 * - Wide presets (1×): beside the arm's end at x −5.2, z ≈ 5.1 — a
 *   whole tile of felt (`CHIP_WALL_ROOM`) under the near wall's yawed
 *   inner face (7.80 there), so the two-high stacks' top face, which
 *   overhangs the felt by ≈ 0.22 from the cameras, never reaches it.
 * - Portrait (1.36×): the arm's end is at z 6.61 and the chip's far
 *   edge would sit at 7.93, past the yawed face — round-4 #3 nudged it
 *   toward the centre, which put it on the arm's twelfth discard. Round
 *   4 parked it in the pocket the pinwheel leaves between the left
 *   wall's inner face and the near wall's retreated end, but that
 *   pocket is 1.72 wide for a 1.12 chip: 0.24 of felt (2–3 CSS px) each
 *   side, wedged (round-6). It parks instead *in front of* the near
 *   wall's heel, on the felt strip between the wall and the rail that
 *   the held hand leaves empty at its left: `CHIP_FRONT_GAP` past the
 *   heel stack's outer face (nearer the camera than the wall, so no
 *   stack's top face can project onto it), its right edge under the
 *   heel's left edge (`CHIP_HEEL_OVERLAP` = the chip's radius − 0.01):
 *   0.62 of felt to the left wall's tip (inner face −8.48, standing to
 *   `WALL_END` 10.76 — its top face projects *outward*, away from the
 *   chip), 1.0 to the near rail (11.9), where the held hand's melds lie
 *   (`OWN_MELD_Z_HELD`).
 */
export function dealerChipLocal(riverScale: number, chipRadius: number): [number, number] {
  const m = riverMetrics(riverScale);
  const lz = m.rightEdge + chipRadius + 0.2;
  if (wallInnerFaceAt(CHIP_X) - (lz + chipRadius) >= CHIP_WALL_ROOM) return [CHIP_X, lz];
  // The near wall's heel (stack 0): left edge along x, outer face along z.
  const [heelX, heelZ] = wallRunPoint(-WALL_TIP_DX);
  const heelEdge = heelX - WALL_ALONG_HALF;
  const heelOuter = heelZ + WALL_ACROSS_HALF;
  return [heelEdge - CHIP_HEEL_OVERLAP, heelOuter + CHIP_FRONT_GAP + chipRadius];
}

/**
 * The user's dealer chip once a fourth meld covers its corner spot from the
 * phone cameras (`ownChipOnRail`): centred across the near rail, resting on
 * `RAIL_TOP`, left of the widest row there is (four claimed sets end at
 * x −8.55).
 */
export const CHIP_RAIL_SPOT: readonly [number, number] = [-9.6, FELT_HALF + RAIL_WIDTH / 2];
/** Three melds end 3 units right of the corner spot; a fourth runs past it. */
const CHIP_RAIL_MELDS = 4;

/** Whether the user's own dealer chip leaves the felt for `CHIP_RAIL_SPOT`:
 *  only with the hand held, whose melds share that rail. */
export function ownChipOnRail(state: GameState, me: Seat, handHeld: boolean): boolean {
  return handHeld && state.dealer === me && state.melds[me].length >= CHIP_RAIL_MELDS;
}

/** Most tiles the last row of an enlarged (portrait) river holds at full size. */
export const RIVER_LAST_ROW_MAX = RIVER_COLS + 1;
/**
 * Size of the last row's tiles, relative to the rest of a river of `count`
 * discards. A seat can reach 20 or more (claims skip the other seats' draws).
 * On the enlarged portrait rivers an eighth tile in that row would leave the
 * river zoom's frame or go under the held hand, so from there the row shrinks,
 * gaps and all, to the width of seven. 1 in every other case. Pure.
 */
export function riverLastRowFit(count: number, scale: number): number {
  const inRow = count - RIVER_COLS * (RIVER_ROWS - 1);
  if (scale <= 1 || inRow <= RIVER_LAST_ROW_MAX) return 1;
  const { pitchX } = riverMetrics(scale);
  const width = (tiles: number) => (tiles - 1) * pitchX + TILE_W * scale;
  return width(RIVER_LAST_ROW_MAX) / width(inRow);
}

/**
 * River: 6 per row, rows marching toward the owner, every row shifted
 * right into the pinwheel (`riverMetrics`). Past `RIVER_ROWS` rows the
 * extra tiles continue along the last row's right end (the near wall
 * in that corner is long gone by then) instead of starting a fourth
 * row on the wall; `riverLastRowFit` keeps that row in the portrait zoom.
 */
function placeRiver(
  layout: Layout,
  state: GameState,
  seat: Seat,
  rel: Rel,
  yaw: number,
  scale: number,
): void {
  const m = riverMetrics(scale);
  const z0 = riverZ0(scale);
  const regular = RIVER_COLS * RIVER_ROWS;
  const lastRowFit = riverLastRowFit(state.discards[seat].length, scale);
  const rowLeft = m.shift - m.halfWidth;
  state.discards[seat].forEach((t, i) => {
    const overflow = i >= regular;
    const col = overflow ? RIVER_COLS + (i - regular) : i % RIVER_COLS;
    const row = overflow ? RIVER_ROWS - 1 : Math.floor(i / RIVER_COLS);
    const fit = row === RIVER_ROWS - 1 ? lastRowFit : 1;
    const tileScale = scale * fit;
    // A shrunk row keeps its left end and its centre line.
    const lx =
      fit === 1
        ? (col - (RIVER_COLS - 1) / 2) * m.pitchX + m.shift
        : rowLeft + (col * m.pitchX + (TILE_W / 2) * scale) * fit;
    const lz = z0 + row * m.pitchZ;
    const [x, z] = toWorld(rel, lx, lz);
    put(layout, {
      id: tileId(t),
      zone: 'discard',
      seat,
      rel,
      x,
      y: FLAT_Y * tileScale,
      z,
      base: 'flatUp',
      yaw,
      tilt: 0,
      back: false,
      index: i,
      ...(tileScale !== 1 ? { scale: tileScale } : {}),
    });
  });
}

/**
 * A "full wall" pose for every tile — the starting point of the
 * hand-start dispense. Tiles still in the walls sit in their real
 * slots; every tile that has left the wall (hands, melds, discards)
 * is placed back into the live slots it was dealt from, in deal order
 * (dealer first, four at a time, walking `nextSeat`), so the dispense
 * flies out of the stacks next to the break exactly as a real deal
 * would.
 */
export function fullWallLayout(state: GameState, me: Seat): Layout {
  const layout = emptyLayout();
  const refs = wallSlotRefs(
    state.dealer,
    state.openingRolls?.breakPosition,
    LIVE_TILES,
    DEAD_TILES,
  );
  const wallSlot = (tile: Tile, ref: WallRef, index: number) => {
    const p = wallSlotPosition(ref, me);
    put(layout, {
      id: tileId(tile),
      zone: ref.dead ? 'deadWall' : 'wall',
      seat: ref.wallSeat,
      rel: p.rel,
      x: p.x,
      y: p.y,
      z: p.z,
      base: 'flatDown',
      yaw: p.yaw,
      tilt: 0,
      back: true,
      index,
    });
  };
  const drawn = Math.max(0, LIVE_TILES - state.wall.length);
  state.wall.forEach((tile, i) => {
    const k = drawn + (state.wall.length - 1 - i);
    const ref = refs.live[k];
    if (ref) wallSlot(tile, ref, k);
  });
  const deadGone = Math.max(0, DEAD_TILES - state.deadWall.length);
  state.deadWall.forEach((tile, j) => {
    const ref = refs.dead[j + deadGone];
    if (ref) wallSlot(tile, ref, j);
  });

  // Deal order: dealer, next, across, previous — four tiles a go.
  const dealt: Tile[] = [];
  const seats: Seat[] = [];
  for (let i = 0; i < 4; i++) seats.push(((state.dealer + i) % 4) as Seat);
  const hands = seats.map((seat) => state.hands[seat]);
  const longest = Math.max(...hands.map((h) => h.length));
  for (let chunk = 0; chunk * 4 < longest; chunk++) {
    for (const hand of hands) dealt.push(...hand.slice(chunk * 4, chunk * 4 + 4));
  }
  for (const seat of seats) {
    for (const m of state.melds[seat]) dealt.push(...m.tiles);
    dealt.push(...state.discards[seat]);
  }
  dealt.forEach((tile, i) => {
    const ref = refs.live[i];
    if (ref && i < drawn) wallSlot(tile, ref, i);
  });
  return layout;
}

/**
 * Debug "tile sheet": all 34 faces standing in rows so glyph quality
 * can be inspected (`shot-states.mjs` → `tile-sheet`).
 */
export function tileSheetLayout(): Layout {
  const layout = emptyLayout();
  const cols = 9;
  const rows: number[][] = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8],
    [9, 10, 11, 12, 13, 14, 15, 16, 17],
    [18, 19, 20, 21, 22, 23, 24, 25, 26],
    [27, 28, 29, 30, 31, 32, 33],
  ];
  rows.forEach((cells, r) => {
    cells.forEach((cell, c) => {
      // Each row centres on the sheet axis (the 7-tile honours row too).
      const x = (c - (cells.length - 1) / 2) * (TILE_W + 0.28);
      const z = (r - 1.5) * (TILE_H + 1.15);
      put(layout, {
        id: cell * 4,
        zone: 'sheet',
        seat: 0,
        rel: 0,
        x,
        y: STAND_Y,
        z,
        base: 'standing',
        yaw: 0,
        tilt: 0.55,
        back: false,
        index: r * cols + c,
      });
    });
  });
  return layout;
}

/** Bounding metrics used by the camera presets + HUD anchors. */
export function seatAnchor(rel: Rel): { x: number; z: number } {
  const [x, z] = toWorld(rel, 0, HAND_Z);
  return { x, z };
}
