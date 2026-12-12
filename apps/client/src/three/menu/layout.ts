import {
  type ViewportClass,
  classifyAspect,
  classifyViewport,
  heroAnchor,
} from '../../ui/menu/heroAnchor';
import { type HeroBand, heroBox } from '../../ui/menu/heroBand';
import type { CameraPreset } from '../core/camera';
import { TILE_D, TILE_H, TILE_W } from '../tiles/geometry';

/**
 * Pure layout maths for the menu hero — no three.js objects so it
 * can be unit-tested. Everything is derived from the viewport aspect:
 * the fanned hero hand, the camera preset that frames it, and the fog
 * density that keeps the hero crisp.
 */

/** Atlas cells for the hero hand — a clean Hong Kong "mixed one suit"
 *  style winning hand: 1-2-3 萬, 4-5-6 筒, 7-8-9 索, 東東東, 中中.
 *  Cell index = `tileId >> 2` (see `tiles/faceAtlas.ts`). */
export const HERO_HAND_CELLS: readonly number[] = [
  0, 1, 2, 12, 13, 14, 24, 25, 26, 27, 27, 27, 31, 31,
];

export const HERO_COUNT = HERO_HAND_CELLS.length;
/** Edge length of a die (world units). Lives here, not in `dice.ts`,
 *  so the footprint maths below stays free of three imports. */
export const DIE_SIZE = 0.52;
/** Keep-out disc radius of a die (`HeroScene` uses the same value). */
export const DIE_R = DIE_SIZE * 0.87;

export interface Slot {
  x: number;
  y: number;
  z: number;
  /** Euler XYZ in radians. */
  rx: number;
  ry: number;
  rz: number;
}

export interface FanParams {
  /** Centre-to-centre spacing along the arc, in tile widths. */
  spacing: number;
  /** Angle of the face from the horizontal, radians: 0 = lying flat
   *  face-up, π/2 = standing upright. Applies to the front row. */
  lean: number;
  /** Lean for the rows behind the front one (steeper so their faces
   *  clear the front row's top edge from the camera). Defaults to `lean`. */
  backLean?: number;
  /** Yaw per tile away from centre (ends turn inward), radians. */
  yaw: number;
  /** Depth pulled toward the camera per tile of distance from centre
   *  (positive = centre tiles closest). */
  zStep: number;
  /** Parabolic bow: z offset = -curve · x². */
  curve: number;
  /** Rows the hand is split into (2 = a two-tier rack for short viewports). */
  rows: number;
  /** Depth between the rows' resting edges (back rows further from the
   *  camera). */
  rowGap: number;
}

export interface MenuLayout {
  aspect: number;
  cls: ViewportClass;
  fan: FanParams;
  /** Radians the camera looks down at the hero. */
  elevation: number;
  camera: CameraPreset;
  /** Camera distance to the fan centre. */
  distance: number;
  /** World width the frustum spans at the hero depth. */
  frameWidth: number;
  /** Where the projection centre (the hero) lands on screen, as
   *  fractions of the viewport — `setViewOffset` shifts the frustum. */
  viewCenter: { x: number; y: number };
  fogDensity: number;
  dice: [Slot, Slot];
  /** The measured hero band the layout was fitted to (`heroBand.ts`),
   *  or `null` when the viewport-fraction anchor placed the hero. */
  band: HeroBand | null;
  /** Where the settled rack (tiles + dice) projects on screen, CSS px,
   *  when the layout was fitted to a band (`rackFootprint`). */
  footprint: RackFootprint | null;
}

/** Canvas size + the measured band `menuLayout` fits the hero into. */
export interface MenuView {
  width: number;
  height: number;
  band: HeroBand | null;
}

/** Default camera elevation (wide viewports). Two-tier racks look down
 *  more steeply so the back row's face clears the front row — see
 *  `heroElevation`. Kept exported for callers that predate `layout.elevation`. */
export const HERO_ELEVATION = 0.44;
export const HERO_BASE_Y = 0;

export function heroElevation(cls: ViewportClass): number {
  return cls === 'wide' ? HERO_ELEVATION : 0.64;
}

/** Camera distance so that `worldWidth` fills the viewport width. */
export function fitDistance(worldWidth: number, fovDeg: number, aspect: number): number {
  const halfTan = Math.tan((fovDeg * Math.PI) / 360);
  return worldWidth / 2 / (halfTan * aspect);
}

/** Horizontal world extent visible at `distance` for a camera. */
export function frameWidthAt(distance: number, fovDeg: number, aspect: number): number {
  return 2 * distance * Math.tan((fovDeg * Math.PI) / 360) * aspect;
}

/** Fog density such that the hero (at `distance`) is ~10 % fogged. */
export function fogDensityFor(distance: number): number {
  return 0.325 / distance;
}

export function fanWidth(count: number, spacing: number): number {
  return (count - 1) * spacing * TILE_W + TILE_W;
}

/** Centre of a tile whose near (bottom) edge rests on the y=0 plane at
 *  `zEdge`, leaning back by `lean` (face angle from the horizontal). The
 *  tile extends `TILE_H` along (0, sin, −cos) and `TILE_D` along its face
 *  normal (0, cos, sin). */
export function restingCentre(lean: number, zEdge = 0): { y: number; z: number } {
  return {
    y: (TILE_H / 2) * Math.sin(lean) + (TILE_D / 2) * Math.cos(lean),
    z: zEdge - (TILE_H / 2) * Math.cos(lean) + (TILE_D / 2) * Math.sin(lean),
  };
}

/** Slots for a fanned hand resting on the y=0 plane, centred on x=0.
 *  Row 0 is the back row; the last row is the front (nearest the camera). */
export function fanSlots(count: number, p: FanParams): Slot[] {
  const out: Slot[] = [];
  const rows = Math.max(1, p.rows);
  const perRow = Math.ceil(count / rows);
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / perRow);
    const inRow = Math.min(perRow, count - row * perRow);
    const mid = (inRow - 1) / 2;
    const u = i - row * perRow - mid;
    const x = u * p.spacing * TILE_W;
    const front = row === rows - 1;
    const lean = front ? p.lean : (p.backLean ?? p.lean);
    // Back rows rest further from the camera; the front row is the
    // last one so it reads as the near edge of a rack.
    const rest = restingCentre(lean, -(rows - 1 - row) * p.rowGap);
    const z = rest.z - p.curve * x * x - Math.abs(u) * p.zStep;
    out.push({
      x,
      y: HERO_BASE_Y + rest.y,
      z,
      // Face (+Z in object space) must point up-and-toward the camera:
      // rotate −(90° − lean) about X.
      rx: -(Math.PI / 2 - lean),
      ry: -u * p.yaw,
      rz: 0,
    });
  }
  return out;
}

/** Atlas cells per slot for a `rows`-row rack. A single row reads the
 *  hand left to right; two rows keep every set intact and end each row
 *  on a red 中 so the rack is symmetric: back 萬萬萬 筒筒筒 中 / front
 *  索索索 東東東 中. */
export function heroCells(rows: number): readonly number[] {
  if (rows >= 2) return [0, 1, 2, 12, 13, 14, 31, 24, 25, 26, 27, 27, 27, 31];
  return HERO_HAND_CELLS;
}

/** Viewport classes + the on-screen hero anchor are shared with the
 *  classic DOM fan — see `ui/menu/heroAnchor.ts`. Re-exported so the
 *  three-side callers keep one import. */
export { classifyAspect, type ViewportClass };

export function menuLayout(aspect: number, view?: MenuView): MenuLayout {
  // The class follows the viewport: with a measured view its size
  // (`classifyViewport` — a rotated phone is a landscape phone whatever
  // its aspect), else the aspect alone.
  const cls =
    view && view.width > 0 && view.height > 0
      ? classifyViewport(view.width, view.height)
      : classifyAspect(aspect);
  const anchor = heroAnchor(aspect, cls);
  let fan: FanParams;
  let fov: number;
  let margin: number;
  // Phones get a two-tier rack of 7 + 7 with no overlap: fourteen
  // overlapping tiles in one row put the end glyphs behind their
  // neighbours at phone widths. The back row leans steeper and rests
  // `rowGap` behind the front row so, from the raised phone camera
  // (`heroElevation`), every face clears the front row's top edge —
  // `heroVisibility` + the layout test pin that.
  const rack: FanParams = {
    spacing: 1.02,
    lean: 0.5,
    backLean: 0.6,
    yaw: 0,
    zStep: 0,
    curve: 0.004,
    rows: 2,
    rowGap: 2.0,
  };
  if (cls === 'portrait') {
    // Margin leaves room for the dice past the rack's right end
    // (`diceSlots`) while keeping the tiles ≥ 44 CSS px wide at 412 px.
    fan = rack;
    fov = 44;
    margin = 2.1;
  } else if (cls === 'landscape-phone') {
    // The margin pulls the camera back until the rack spans ≈ 25 % of
    // the width so it clears the card stack (x ≥ 0.32) even with
    // parallax applied.
    fan = rack;
    fov = 30;
    margin = 21;
  } else {
    fan = { spacing: 1.0, lean: 0.46, yaw: 0.045, zStep: 0.06, curve: 0.006, rows: 1, rowGap: 0 };
    fov = 34;
    margin = 9;
  }
  const perRow = Math.ceil(HERO_COUNT / fan.rows);
  const width = fanWidth(perRow, fan.spacing);
  const elevation = heroElevation(cls);
  const target: [number, number, number] = [0, HERO_BASE_Y + 0.5, fan.rows > 1 ? -0.6 : 0];
  const dice = diceSlots(cls, width);
  const build = (distance: number, viewCenter: { x: number; y: number }): MenuLayout => {
    const position: [number, number, number] = [
      0,
      target[1] + distance * Math.sin(elevation),
      target[2] + distance * Math.cos(elevation),
    ];
    const frameWidth = frameWidthAt(distance, fov, aspect);
    return {
      aspect,
      cls,
      fan,
      elevation,
      camera: { position, target, fov },
      distance,
      frameWidth,
      viewCenter,
      fogDensity: fogDensityFor(distance),
      dice,
      band: null,
      footprint: null,
    };
  };
  const base = build(fitDistance(width + margin, fov, aspect), { x: anchor.x, y: anchor.y });
  const box = view && view.width > 0 && view.height > 0 ? heroBox(view.band) : null;
  if (!box || !view) return base;
  return fitLayoutToBox(base, box, view, build);
}

/**
 * Fit a base layout into the measured hero box: dolly the camera out
 * until the rack's projected footprint (tiles + dice) fits the box,
 * then shift the frustum so the tiles are centred on the box
 * horizontally and the whole footprint is centred vertically. The
 * view offset is a pure image shift, so the footprint's size does not
 * depend on the centre and two dolly passes converge to well under a
 * pixel.
 */
function fitLayoutToBox(
  base: MenuLayout,
  box: HeroBand,
  view: MenuView,
  build: (distance: number, viewCenter: { x: number; y: number }) => MenuLayout,
): MenuLayout {
  const W = view.width;
  const H = view.height;
  const centre = { x: 0.5, y: 0.5 };
  let layout = base;
  let fp = rackFootprint(layout, W, H, centre);
  for (let i = 0; i < 3; i++) {
    const s = Math.min(1, box.w / fp.all.w, box.h / fp.all.h);
    if (s > 0.999) break;
    layout = build(layout.distance / s, centre);
    fp = rackFootprint(layout, W, H, centre);
  }
  // Offsets of the footprint from the image centre (vc = 0.5 / 0.5).
  const tilesCx = fp.tiles.x + fp.tiles.w / 2 - W / 2;
  const allTop = fp.all.y - H / 2;
  const allBot = allTop + fp.all.h;
  const allLeft = fp.all.x - W / 2;
  const allRight = allLeft + fp.all.w;
  let cx = box.x + box.w / 2 - tilesCx;
  cx = Math.min(Math.max(cx, box.x - allLeft), box.x + box.w - allRight);
  const cy = box.y + box.h / 2 - (allTop + allBot) / 2;
  const viewCenter = { x: cx / W, y: cy / H };
  const fitted = build(layout.distance, viewCenter);
  const band = view.band as HeroBand;
  return {
    ...fitted,
    band: { ...band },
    footprint: rackFootprint(fitted, W, H, viewCenter),
  };
}

/**
 * Where the two dice rest. Wide viewports have room to the right of
 * the fan. Portrait doesn't (the rack spans most of the width and the
 * first card starts right under it), so the dice sit just past the
 * rack's right end in the strip of felt between the two rows — inside
 * the frame, in the hero band, never behind a card. Landscape phones
 * toss them in front of the rack's right half (the card stack starts
 * at x ≈ 0.32, the rack ends well before it).
 */
export function diceSlots(cls: ViewportClass, fanWidthUnits: number): [Slot, Slot] {
  if (cls === 'wide') {
    const dieX = fanWidthUnits / 2 + 0.9;
    return [
      { x: dieX, y: 0.26, z: 1.1, rx: 0, ry: 0.5, rz: 0 },
      { x: dieX + 0.55, y: 0.26, z: 0.45, rx: 0, ry: -0.35, rz: 0 },
    ];
  }
  const right = fanWidthUnits / 2;
  if (cls === 'portrait') {
    return [
      { x: right + 0.48, y: 0.26, z: -1.0, rx: 0, ry: 0.5, rz: 0 },
      { x: right + 0.66, y: 0.26, z: -1.8, rx: 0, ry: -0.35, rz: 0 },
    ];
  }
  return [
    { x: right - 1.6, y: 0.26, z: 1.8, rx: 0, ry: 0.5, rz: 0 },
    { x: right - 0.95, y: 0.26, z: 1.3, rx: 0, ry: -0.35, rz: 0 },
  ];
}

/** Small LCG so the hero intro drop-in is reproducible without pulling in a lib. */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export interface DiceOffset {
  dx: number;
  dz: number;
}

/**
 * Ordered nudges for the dice pair when their resting slot straddles a
 * DOM card edge (the desktop pair used to sit on the Tutorial card's
 * corner). The pair moves together; nearer offsets come first, and the
 * open direction for the class (away from the card column — up-screen
 * / toward the fan end on wide + portrait, toward the camera on
 * landscape phones where the cards sit above the rack) is preferred at
 * equal distance. The first entry is the untouched slot.
 */
export function diceCandidateOffsets(cls: ViewportClass, steps = 7): DiceOffset[] {
  const preferZ = cls === 'landscape-phone' ? 1 : -1;
  const out: (DiceOffset & { cost: number })[] = [{ dx: 0, dz: 0, cost: 0 }];
  for (let i = 1; i <= steps; i++) {
    for (const dz of [0, -0.4 * i, 0.4 * i]) {
      for (const dx of [0, 0.3 * i, -0.3 * i]) {
        if (dx === 0 && dz === 0) continue;
        const wz = dz === 0 || Math.sign(dz) === preferZ ? 1 : 1.8;
        const wx = dx <= 0 ? 1.6 : 1;
        out.push({ dx, dz, cost: Math.hypot(dx * wx, dz * wz) });
      }
    }
  }
  const seen = new Set<string>();
  return out
    .sort((a, b) => a.cost - b.cost)
    .filter((o) => {
      const k = `${o.dx.toFixed(3)}:${o.dz.toFixed(3)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map(({ dx, dz }) => ({ dx, dz }));
}

// ─── Hero legibility maths ───────────────────────────────────────────

export type Vec3 = [number, number, number];

/** Object axes (columns of R = Rx·Ry·Rz — three.js Euler 'XYZ'). */
export function eulerXYZBasis(rx: number, ry: number, rz: number): [Vec3, Vec3, Vec3] {
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  // R = Rx · Ry · Rz, written out column by column.
  const ex: Vec3 = [cy * cz, cx * sz + sx * sy * cz, sx * sz - cx * sy * cz];
  const ey: Vec3 = [-cy * sz, cx * cz - sx * sy * sz, sx * cz + cx * sy * sz];
  const ez: Vec3 = [sy, -sx * cy, cx * cy];
  return [ex, ey, ez];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function len(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}
function madd(p: Vec3, d: Vec3, t: number): Vec3 {
  return [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];
}

/** Ray / oriented-box distance (slab test in the box's frame); +∞ on a miss. */
export function rayBoxDistance(
  origin: Vec3,
  dir: Vec3,
  centre: Vec3,
  axes: [Vec3, Vec3, Vec3],
  half: Vec3,
): number {
  const rel = sub(origin, centre);
  let tMin = Number.NEGATIVE_INFINITY;
  let tMax = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 3; i++) {
    const a = axes[i]!;
    const o = dot(rel, a);
    const d = dot(dir, a);
    const h = half[i]!;
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(o) > h) return Number.POSITIVE_INFINITY;
      continue;
    }
    let t1 = (-h - o) / d;
    let t2 = (h - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return Number.POSITIVE_INFINITY;
  }
  if (tMax < 0) return Number.POSITIVE_INFINITY;
  return Math.max(tMin, 0);
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function normalize(a: Vec3): Vec3 {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** Camera axes (right, up, back) of a three.js `lookAt` with +Y up. */
export function lookAtBasis(position: Vec3, target: Vec3): [Vec3, Vec3, Vec3] {
  const z = normalize(sub(position, target));
  const x = normalize(cross([0, 1, 0], z));
  const y = cross(z, x);
  return [x, y, z];
}

export interface ScreenPoint {
  x: number;
  y: number;
  /** CSS px per world unit at the point's depth. */
  pxPerUnit: number;
}

/**
 * Where a world point lands on a `width` × `height` canvas through the
 * layout's camera with its frustum shifted so the projection centre
 * sits at `vc` (the `setViewOffset` `HeroScene` applies): screen =
 * (vc.x·W + ndc.x·W/2, vc.y·H − ndc.y·H/2). Pure counterpart of the
 * scene's live `projectPoint`, exact for the settled camera.
 */
export function projectToScreen(
  layout: MenuLayout,
  p: Vec3,
  width: number,
  height: number,
  vc: { x: number; y: number } = layout.viewCenter,
): ScreenPoint {
  const cam = layout.camera;
  const [ex, ey, ez] = lookAtBasis(cam.position, cam.target);
  const rel = sub(p, cam.position);
  const depth = Math.max(0.01, -dot(rel, ez));
  const halfTan = Math.tan((cam.fov * Math.PI) / 360);
  const ndcX = dot(rel, ex) / depth / (halfTan * layout.aspect);
  const ndcY = dot(rel, ey) / depth / halfTan;
  return {
    x: vc.x * width + (ndcX * width) / 2,
    y: vc.y * height - (ndcY * height) / 2,
    pxPerUnit: height / (2 * depth * halfTan),
  };
}

export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RackFootprint {
  /** The hero tiles alone (every corner of every resting tile). */
  tiles: ScreenRect;
  /** Tiles plus the dice pair's discs — everything the hero covers. */
  all: ScreenRect;
  /** The dice pair's projected discs (`DIE_R`), CSS px. */
  dice: { x: number; y: number; r: number }[];
}

/**
 * The settled rack's projected footprint in CSS px: the hero tiles'
 * eight corners each, plus the dice as discs of `DIE_R`. Same maths as
 * `HeroScene.rackRect` (which projects through the live camera) so the
 * layout can be fitted to the DOM before the scene exists.
 */
export function rackFootprint(
  layout: MenuLayout,
  width: number,
  height: number,
  vc: { x: number; y: number } = layout.viewCenter,
): RackFootprint {
  const bounds = () => ({
    x0: Number.POSITIVE_INFINITY,
    y0: Number.POSITIVE_INFINITY,
    x1: Number.NEGATIVE_INFINITY,
    y1: Number.NEGATIVE_INFINITY,
  });
  const tiles = bounds();
  const all = bounds();
  const grow = (b: ReturnType<typeof bounds>, x: number, y: number, r: number) => {
    b.x0 = Math.min(b.x0, x - r);
    b.y0 = Math.min(b.y0, y - r);
    b.x1 = Math.max(b.x1, x + r);
    b.y1 = Math.max(b.y1, y + r);
  };
  for (const s of fanSlots(HERO_COUNT, layout.fan)) {
    const [ex, ey, ez] = eulerXYZBasis(s.rx, s.ry, s.rz);
    const centre: Vec3 = [s.x, s.y, s.z];
    for (const cx of [-1, 1]) {
      for (const cy of [-1, 1]) {
        for (const cz of [-1, 1]) {
          const corner = madd(
            madd(madd(centre, ex, (cx * TILE_W) / 2), ey, (cy * TILE_H) / 2),
            ez,
            (cz * TILE_D) / 2,
          );
          const sp = projectToScreen(layout, corner, width, height, vc);
          grow(tiles, sp.x, sp.y, 0);
          grow(all, sp.x, sp.y, 0);
        }
      }
    }
  }
  const dice: { x: number; y: number; r: number }[] = [];
  for (const d of layout.dice) {
    const sp = projectToScreen(layout, [d.x, d.y, d.z], width, height, vc);
    const r = DIE_R * sp.pxPerUnit;
    grow(all, sp.x, sp.y, r);
    dice.push({ x: sp.x, y: sp.y, r });
  }
  const rect = (b: ReturnType<typeof bounds>): ScreenRect => ({
    x: b.x0,
    y: b.y0,
    w: b.x1 - b.x0,
    h: b.y1 - b.y0,
  });
  return { tiles: rect(tiles), all: rect(all), dice };
}

export interface SlotVisibility {
  /** Face normal · direction to the camera (1 = square-on). */
  facing: number;
  /** Glyph sample points (corners + centre) hidden behind another tile. */
  occluded: number;
  /** Samples tested. */
  samples: number;
}

/**
 * For every hero slot, how squarely the camera sees its face and
 * whether the glyph region (the central `glyphFrac` of the face) is
 * hidden behind any other tile in the rack. Pure geometry — the view
 * offset only shifts the frustum, so this is exact for the rendered
 * frame. Used by the layout test to guarantee legible glyphs on every
 * viewport class.
 */
export function heroVisibility(layout: MenuLayout, glyphFrac = 0.72): SlotVisibility[] {
  const slots = fanSlots(HERO_COUNT, layout.fan);
  const cam = layout.camera.position;
  const boxes = slots.map((s) => ({
    centre: [s.x, s.y, s.z] as Vec3,
    axes: eulerXYZBasis(s.rx, s.ry, s.rz),
    half: [TILE_W / 2, TILE_H / 2, TILE_D / 2] as Vec3,
  }));
  return slots.map((s, i) => {
    const b = boxes[i]!;
    const [ex, ey, ez] = b.axes;
    const faceCentre = madd(b.centre, ez, TILE_D / 2 + 1e-4);
    const toCam = sub(cam, faceCentre);
    const facing = dot(ez, toCam) / len(toCam);
    const gw = (TILE_W / 2) * glyphFrac;
    const gh = (TILE_H / 2) * glyphFrac;
    const samples: Vec3[] = [
      faceCentre,
      madd(madd(faceCentre, ex, -gw), ey, -gh),
      madd(madd(faceCentre, ex, gw), ey, -gh),
      madd(madd(faceCentre, ex, -gw), ey, gh),
      madd(madd(faceCentre, ex, gw), ey, gh),
      madd(faceCentre, ey, gh),
      madd(faceCentre, ey, -gh),
    ];
    let occluded = 0;
    for (const p of samples) {
      const d = sub(p, cam);
      const dist = len(d);
      const dir: Vec3 = [d[0] / dist, d[1] / dist, d[2] / dist];
      for (let j = 0; j < boxes.length; j++) {
        if (j === i) continue;
        const o = boxes[j]!;
        if (rayBoxDistance(cam, dir, o.centre, o.axes, o.half) < dist - 1e-3) {
          occluded++;
          break;
        }
      }
    }
    return { facing, occluded, samples: samples.length };
  });
}
