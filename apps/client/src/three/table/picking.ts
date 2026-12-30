import { type Camera, Matrix4, Vector3 } from 'three';
import { TILE_D, TILE_H, TILE_W } from '../tiles/geometry';

/**
 * World → screen projection for the DOM hit-targets. Every tile the
 * user can tap (own hand, the next wall tile) gets a transparent
 * absolutely-positioned `<button>` whose rect is the 2D bounds of the
 * tile's projected box — that keeps `data-testid="own-hand-tile"` /
 * `wall-draw-next` meaningful for Playwright and screen readers while
 * the pixels come from WebGL.
 */
export interface ScreenRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const CORNERS: Vector3[] = [];
for (const sx of [-1, 1]) {
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) {
      CORNERS.push(new Vector3((sx * TILE_W) / 2, (sy * TILE_H) / 2, (sz * TILE_D) / 2));
    }
  }
}
/** The four corners of the +Z face only — the printed side the player
 *  sees. Standing hand tiles lean toward the camera, so the full box's
 *  projection also spans the top bevel and the back edge; anything that
 *  must measure the visible face (the discard-hint frame's debug rect,
 *  a DOM overlay that hugs a tile) projects these. */
const FACE_CORNERS: Vector3[] = [];
for (const sx of [-1, 1]) {
  for (const sy of [-1, 1]) {
    FACE_CORNERS.push(new Vector3((sx * TILE_W) / 2, (sy * TILE_H) / 2, TILE_D / 2));
  }
}
const _v = new Vector3();
const _m = new Matrix4();
const _quad: Vector3[] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];

/**
 * Project a tile's object→world matrix through `camera` into CSS
 * pixels for a `width`×`height` viewport. Returns null when the whole
 * box is behind the camera.
 */
export function projectTileRect(
  matrixWorld: Matrix4,
  camera: Camera,
  width: number,
  height: number,
  out: ScreenRect = { left: 0, top: 0, width: 0, height: 0 },
): ScreenRect | null {
  return projectCorners(CORNERS, matrixWorld, camera, width, height, out);
}

/** One box corner of a tile: world position and its screen projection (CSS px). */
export interface TileCornerPoint {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
}

/**
 * The eight box corners of a tile, in world space and projected — the
 * test seam behind silhouette checks (a wall stack's top outer edge vs a
 * meld's inner edge at the same screen row) that a whole-box rect cannot
 * express. Null when any corner is behind the camera.
 */
export function projectTileCorners(
  matrixWorld: Matrix4,
  camera: Camera,
  width: number,
  height: number,
): TileCornerPoint[] | null {
  const out: TileCornerPoint[] = [];
  for (const c of CORNERS) {
    _v.copy(c).applyMatrix4(matrixWorld);
    const x = _v.x;
    const y = _v.y;
    const z = _v.z;
    _v.project(camera);
    if (_v.z > 1) return null;
    out.push({ x, y, z, sx: (_v.x * 0.5 + 0.5) * width, sy: (-_v.y * 0.5 + 0.5) * height });
  }
  return out;
}

/** Like `projectTileRect`, but the 2D bounds of the tile's +Z face only. */
export function projectTileFaceRect(
  matrixWorld: Matrix4,
  camera: Camera,
  width: number,
  height: number,
  out: ScreenRect = { left: 0, top: 0, width: 0, height: 0 },
): ScreenRect | null {
  return projectCorners(FACE_CORNERS, matrixWorld, camera, width, height, out);
}

/**
 * 2D bounds of a `w`×`h` rectangle centred on the XY plane of
 * `matrixWorld` (the discard-hint frame's stroke, which lies a hair in
 * front of the hinted tile's face). Null when behind the camera.
 */
export function projectPlaneRect(
  w: number,
  h: number,
  matrixWorld: Matrix4,
  camera: Camera,
  width: number,
  height: number,
  out: ScreenRect = { left: 0, top: 0, width: 0, height: 0 },
): ScreenRect | null {
  _quad[0]!.set(-w / 2, -h / 2, 0);
  _quad[1]!.set(w / 2, -h / 2, 0);
  _quad[2]!.set(-w / 2, h / 2, 0);
  _quad[3]!.set(w / 2, h / 2, 0);
  return projectCorners(_quad, matrixWorld, camera, width, height, out);
}

function projectCorners(
  corners: readonly Vector3[],
  matrixWorld: Matrix4,
  camera: Camera,
  width: number,
  height: number,
  out: ScreenRect,
): ScreenRect | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let any = false;
  for (const c of corners) {
    _v.copy(c).applyMatrix4(matrixWorld).project(camera);
    if (_v.z > 1) continue;
    any = true;
    const sx = (_v.x * 0.5 + 0.5) * width;
    const sy = (-_v.y * 0.5 + 0.5) * height;
    if (sx < minX) minX = sx;
    if (sx > maxX) maxX = sx;
    if (sy < minY) minY = sy;
    if (sy > maxY) maxY = sy;
  }
  if (!any) return null;
  out.left = minX;
  out.top = minY;
  out.width = maxX - minX;
  out.height = maxY - minY;
  return out;
}

/** Compose a tile matrix from position + quaternion + uniform scale. */
export function tileMatrix(
  pos: { x: number; y: number; z: number },
  quat: { x: number; y: number; z: number; w: number },
  scale = 1,
  out: Matrix4 = _m,
): Matrix4 {
  return out.compose(
    _v.set(pos.x, pos.y, pos.z),
    // biome-ignore lint/suspicious/noExplicitAny: Quaternion-like duck type
    quat as any,
    new Vector3(scale, scale, scale),
  );
}

/** Union of several rects (for the own-hand row / river hit regions). */
export function unionRects(rects: readonly ScreenRect[]): ScreenRect | null {
  if (rects.length === 0) return null;
  let l = Number.POSITIVE_INFINITY;
  let t = Number.POSITIVE_INFINITY;
  let r = Number.NEGATIVE_INFINITY;
  let b = Number.NEGATIVE_INFINITY;
  for (const rc of rects) {
    l = Math.min(l, rc.left);
    t = Math.min(t, rc.top);
    r = Math.max(r, rc.left + rc.width);
    b = Math.max(b, rc.top + rc.height);
  }
  return { left: l, top: t, width: r - l, height: b - t };
}

/** Grow a rect on every side (min touch size, halo padding). */
export function padRect(r: ScreenRect, pad: number, minW = 0, minH = 0): ScreenRect {
  const w = Math.max(minW, r.width + pad * 2);
  const h = Math.max(minH, r.height + pad * 2);
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  return { left: cx - w / 2, top: cy - h / 2, width: w, height: h };
}

/**
 * `base` grown to take in `extra`, but not past `bounds`. A side of `base`
 * already past them stays where it is. Pure.
 */
export function growRect(
  base: ScreenRect,
  extra: ScreenRect,
  bounds: { left: number; top: number; right: number; bottom: number },
): ScreenRect {
  const left = Math.min(base.left, Math.max(extra.left, bounds.left));
  const top = Math.min(base.top, Math.max(extra.top, bounds.top));
  const right = Math.max(base.left + base.width, Math.min(extra.left + extra.width, bounds.right));
  const bottom = Math.max(
    base.top + base.height,
    Math.min(extra.top + extra.height, bounds.bottom),
  );
  return { left, top, width: right - left, height: bottom - top };
}

/** Screen bounds of a lying tile's upper side, from its corners. Pure. */
export function topFaceRect(corners: readonly TileCornerPoint[]): ScreenRect | null {
  const upper = [...corners].sort((a, b) => b.y - a.y).slice(0, 4);
  return unionRects(upper.map((c) => ({ left: c.sx, top: c.sy, width: 0, height: 0 })));
}

/**
 * The tap area of the wall tile to draw, in the resting portrait view. On a
 * small phone the tile is 10–20 px wide, and a 44 px area centred on it takes
 * the taps of the discards beside it. So the area lies where it covers least of
 * `faces` (the discards' printed faces), with the tile in its middle or at an
 * edge or corner, inside `bounds`. Where it would still cover a face, it may
 * leave out some of the tile's side, but none of its `topFace`. If it would even
 * then take the middle of a face, that side is cut back. The tile's own middle
 * always stays in it. Pure.
 */
export function wallTargetRect(
  tile: ScreenRect,
  faces: readonly ScreenRect[],
  bounds: { left: number; top: number; right: number; bottom: number },
  topFace: ScreenRect = tile,
): ScreenRect {
  const centred = padRect(tile, 6, 44, 44);
  const { width, height } = centred;
  const right = tile.left + tile.width;
  const bottom = tile.top + tile.height;
  const middle = { x: tile.left + tile.width / 2, y: tile.top + tile.height / 2 };
  const takes = (b: ScreenRect, x: number, y: number) =>
    x > b.left - 1 && x < b.left + b.width + 1 && y > b.top - 1 && y < b.top + b.height + 1;
  const taken = (b: ScreenRect) =>
    faces.filter((f) => takes(b, f.left + f.width / 2, f.top + f.height / 2));
  const covered = (b: ScreenRect) =>
    faces.reduce((sum, f) => {
      const w = Math.min(b.left + b.width, f.left + f.width) - Math.max(b.left, f.left);
      const h = Math.min(b.top + b.height, f.top + f.height) - Math.max(b.top, f.top);
      return sum + Math.max(0, w) * Math.max(0, h);
    }, 0);

  const placesAt = (lefts: number[], tops: number[]): ScreenRect[] =>
    tops
      .flatMap((top) => lefts.map((left) => ({ left, top, width, height })))
      .filter(
        (b) =>
          b.left >= bounds.left &&
          b.left + width <= bounds.right &&
          b.top >= bounds.top &&
          b.top + height <= bounds.bottom,
      );
  const lefts = [centred.left, right - width, tile.left];
  const tops = [centred.top, bottom - height, tile.top];
  const places = [centred, ...placesAt(lefts, tops)];
  let best = centred;
  let bestTaken = Number.POSITIVE_INFINITY;
  let bestCovered = Number.POSITIVE_INFINITY;
  for (const place of places) {
    const count = taken(place).length;
    const area = covered(place);
    // Within a pixel the earlier place stays: the middle, if it does as well.
    if (count < bestTaken || (count === bestTaken && area < bestCovered - 1)) {
      best = place;
      bestTaken = count;
      bestCovered = area;
    }
  }
  if (bestTaken === 0 && bestCovered < 0.01) return best;

  // Next, stop at a face's edge that lies over the tile's side.
  const coreLeft = Math.min(topFace.left, middle.x - 1);
  const coreTop = Math.min(topFace.top, middle.y - 1);
  const coreRight = Math.max(topFace.left + topFace.width, middle.x + 1);
  const coreBottom = Math.max(topFace.top + topFace.height, middle.y + 1);
  const gap = 0.25;
  for (const f of faces) {
    const l = Math.min(coreLeft, f.left + f.width + gap);
    const r = Math.max(coreRight, f.left - gap);
    const t = Math.min(coreTop, f.top + f.height + gap);
    const b = Math.max(coreBottom, f.top - gap);
    if (l > tile.left) lefts.push(l);
    if (r < right) lefts.push(r - width);
    if (t > tile.top) tops.push(t);
    if (b < bottom) tops.push(b - height);
  }
  const kept = (b: ScreenRect) =>
    (Math.min(b.left + width, right) - Math.max(b.left, tile.left)) *
    (Math.min(b.top + height, bottom) - Math.max(b.top, tile.top));
  for (const place of placesAt(lefts, tops)) {
    const count = taken(place).length;
    const area = covered(place);
    if (
      count < bestTaken ||
      (count === bestTaken &&
        (area < bestCovered - 0.01 || (area < bestCovered + 0.01 && kept(place) > kept(best))))
    ) {
      best = place;
      bestTaken = count;
      bestCovered = area;
    }
  }
  if (bestTaken === 0) return best;

  /** `place` without the middles of the faces it takes, each cut off on the side that costs least. */
  const cut = (place: ScreenRect): ScreenRect => {
    let box = place;
    for (const f of taken(place)) {
      const x = f.left + f.width / 2;
      const y = f.top + f.height / 2;
      if (!takes(box, x, y)) continue;
      // At the face's edge, or as near to it as leaves the wall tile whole.
      const l = Math.max(x + 1, Math.min(f.left + f.width, tile.left));
      const r = Math.min(x - 1, Math.max(f.left, right));
      const t = Math.max(y + 1, Math.min(f.top + f.height, tile.top));
      const b = Math.min(y - 1, Math.max(f.top, bottom));
      const boxRight = box.left + box.width;
      const boxBottom = box.top + box.height;
      const sides: ScreenRect[] = [];
      if (l < middle.x) sides.push({ ...box, left: l, width: boxRight - l });
      if (r > middle.x) sides.push({ ...box, width: r - box.left });
      if (t < middle.y) sides.push({ ...box, top: t, height: boxBottom - t });
      if (b > middle.y) sides.push({ ...box, height: b - box.top });
      for (const [i, side] of sides.entries())
        if (i === 0 || side.width * side.height > box.width * box.height) box = side;
    }
    return box;
  };
  const cuts = places.map(cut);
  return cuts.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a));
}

export function rectsClose(a: ScreenRect | null, b: ScreenRect | null, eps = 0.75): boolean {
  if (a === null || b === null) return a === b;
  return (
    Math.abs(a.left - b.left) < eps &&
    Math.abs(a.top - b.top) < eps &&
    Math.abs(a.width - b.width) < eps &&
    Math.abs(a.height - b.height) < eps
  );
}
