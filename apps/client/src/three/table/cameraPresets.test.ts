import { Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import type { CameraPreset } from '../core/camera';
import { portraitDiceBandShort as entryPortraitDiceBandShort } from '../entryHelpers.web';
import { TILE_D, TILE_H, TILE_W } from '../tiles/geometry';
import {
  cameraFor,
  classifyViewport,
  DICE_LESSON_GAP,
  diceLessonCardH,
  fitZoomBlockToShelf,
  growZoomBlock,
  HELD_BOTTOM_PX,
  heldHandFrameFor,
  heldHandParkedBaseline,
  heldHandTilePx,
  heldHandTopPx,
  LANDSCAPE_ZOOM_ELEV_DEG,
  LANDSCAPE_ZOOM_HALF,
  LANDSCAPE_ZOOM_NEAR_POINT,
  landscapeZoomCameraFor,
  PORTRAIT_APRON_MIN,
  PORTRAIT_BAND_BIAS,
  PORTRAIT_BAND_GAP,
  PORTRAIT_BAND_TOP,
  PORTRAIT_DICE_REGULAR_H,
  PORTRAIT_ELEV_DEG,
  PORTRAIT_ELEV_MIN_DEG,
  PORTRAIT_ELEV_TALL_DEG,
  PORTRAIT_FAR_RAIL_GAP,
  PORTRAIT_FAR_RAIL_POINT,
  PORTRAIT_RIVER_SCALE,
  PORTRAIT_STRIP_H,
  PORTRAIT_STRIP_PAD,
  PORTRAIT_STRIP_TOP,
  PORTRAIT_X_HALF,
  portraitCameraAnchored,
  portraitCameraFor,
  portraitDiceBandShort,
  portraitDiceDenseH,
  portraitDiceLessonTop,
  portraitElevationFor,
  portraitMetrics,
  projectPreset,
  RESULT_PANEL_H_ESTIMATE,
  type RiverZoomBlock,
  resultCaptionNeed,
  resultPanelPinsTop,
  riverZoomBlock,
  riverZoomCameraFor,
  riverZoomFrameFor,
  sheetCameraFor,
  TABLE_CAMERA,
  ZOOM_BLOCK_RESERVED,
  ZOOM_ELEV_DEG,
  ZOOM_FAR_RIVER_GAP,
  ZOOM_FAR_RIVER_POINT,
  ZOOM_FAR_RIVER_Y,
  ZOOM_HEADER_BOTTOM,
  ZOOM_NEAR_RIVER_GAP,
  ZOOM_NEAR_RIVER_POINT,
  ZOOM_X_HALF_MIN,
  zoomFarPoint,
  zoomNearPoint,
} from './cameraPresets';
import {
  FELT_HALF,
  HAND_TILT,
  HAND_Z,
  MELD_Z,
  OWN_HAND_Z,
  RAIL_MELD_TILT,
  RAIL_MELD_Z,
  RAIL_TOP,
  RAIL_WIDTH,
  riverMetrics,
  riverZ0,
  SHELF_GAP,
  SHELF_MARGIN,
  SIDE_MELD_SCALE_PORTRAIT,
  SIDE_SEAT_OUT_PORTRAIT,
  STAND_Y,
  WALL_D,
  ZOOM_BLOCK_PAD,
  zoomMeldShelf,
  zoomShelfXHalf,
} from './layout';

function ndc(
  preset: { position: number[]; target: number[]; fov: number },
  w: number,
  h: number,
  p: [number, number, number],
) {
  const cam = new PerspectiveCamera(preset.fov, w / h, 0.1, 100);
  cam.position.set(preset.position[0]!, preset.position[1]!, preset.position[2]!);
  cam.lookAt(preset.target[0]!, preset.target[1]!, preset.target[2]!);
  cam.updateMatrixWorld();
  return new Vector3(...p).project(cam);
}

describe('classifyViewport', () => {
  test('phones split on orientation, wide+tall is desktop', () => {
    expect(classifyViewport(412, 915)).toBe('phone-portrait');
    expect(classifyViewport(915, 412)).toBe('phone-landscape');
    expect(classifyViewport(1440, 900)).toBe('desktop');
    expect(classifyViewport(834, 1194)).toBe('desktop');
    expect(cameraFor(1440, 900)).toBe(TABLE_CAMERA.desktop);
    expect(cameraFor(915, 412)).toBe(TABLE_CAMERA['phone-landscape']);
    // Portrait keeps the centred fit's scale + elevation and only pans, to
    // leave the far rail room for a toast and the hand its least apron.
    const fit = portraitCameraFor(
      360,
      800,
      PORTRAIT_BAND_TOP,
      heldHandTopPx(360, 800) - PORTRAIT_BAND_GAP,
      undefined,
      portraitElevationFor(360, 800),
    );
    const got = cameraFor(360, 800);
    expect(got.fov).toBe(fit.fov);
    expect(got.position[1]).toBeCloseTo(fit.position[1], 6);
    expect(got.position[2] - got.target[2]).toBeCloseTo(fit.position[2] - fit.target[2], 6);
    expect(projectPreset(got, 360, 800, [0, 0, FELT_HALF + RAIL_WIDTH]).y).toBeCloseTo(
      heldHandTopPx(360, 800) - PORTRAIT_BAND_GAP - PORTRAIT_APRON_MIN,
      1,
    );
    expect(projectPreset(got, 360, 800, PORTRAIT_FAR_RAIL_POINT).y).toBeGreaterThan(
      PORTRAIT_BAND_TOP + 30,
    );
  });
});

describe('table presets keep the hand and the far rail in frame', () => {
  const cases: [string, number, number][] = [
    ['phone-portrait', 412, 915],
    ['phone-landscape', 915, 412],
    ['desktop', 1440, 900],
  ];
  for (const [name, w, h] of cases) {
    test(name, () => {
      const preset = cameraFor(w, h);
      expect(classifyViewport(w, h)).toBe(name);
      // Hand row (14 tiles + drawn gap ≈ ±7.9) fully inside the viewport.
      const handR = ndc(preset, w, h, [7.9, STAND_Y, HAND_Z]);
      const handC = ndc(preset, w, h, [0, STAND_Y, HAND_Z]);
      expect(Math.abs(handR.x)).toBeLessThanOrEqual(1);
      expect(handC.y).toBeLessThan(0); // lower half of the screen
      expect(handC.y).toBeGreaterThan(-0.9);
      // Far rail visible below the top edge.
      const far = ndc(preset, w, h, [0, 0.5, -(FELT_HALF + RAIL_WIDTH)]);
      expect(far.y).toBeLessThan(0.95);
      expect(far.y).toBeGreaterThan(handC.y);
    });
  }
});

describe('cameraFor with a degenerate host', () => {
  test('a 0×0 or NaN measurement still yields a finite preset', () => {
    for (const [w, h] of [
      [0, 0],
      [1, 915],
      [Number.NaN, Number.NaN],
    ] as const) {
      const p = cameraFor(w, h);
      expect(p.position.every(Number.isFinite)).toBe(true);
      expect(p.target.every(Number.isFinite)).toBe(true);
      expect(Number.isFinite(p.fov)).toBe(true);
    }
  });
});

describe('sheetCameraFor', () => {
  test('fits the 9-column sheet at any aspect', () => {
    for (const [w, h] of [
      [412, 915],
      [915, 412],
      [1440, 900],
    ] as const) {
      const preset = sheetCameraFor(w, h);
      const edge = ndc(preset, w, h, [5.6, 0.68, 0]);
      expect(Math.abs(edge.x)).toBeLessThan(1);
      expect(preset.position[1]).toBeGreaterThan(5);
    }
  });
});

describe('heldHandFrameFor', () => {
  test('one held tile is ≥ 44 CSS px wide and the block sits above the action row', () => {
    const w = 412;
    const h = 915;
    const preset = cameraFor(w, h);
    const f = heldHandFrameFor(preset, w, h);
    expect(f.pxPerUnit).toBeGreaterThanOrEqual(44);
    // `forward` is the view axis; the hand sits ~20° below it, so the
    // direction to the camera is close but not identical.
    const toCam = [
      preset.position[0] - f.origin[0],
      preset.position[1] - f.origin[1],
      preset.position[2] - f.origin[2],
    ];
    const len = Math.hypot(...(toCam as [number, number, number]));
    const dot =
      (toCam[0]! * f.forward[0] + toCam[1]! * f.forward[1] + toCam[2]! * f.forward[2]) / len;
    expect(dot).toBeGreaterThan(0.9);
    // Baseline projects to HELD_BOTTOM_PX above the bottom edge.
    const cam = new PerspectiveCamera(preset.fov, w / h, 0.1, 200);
    cam.position.set(...preset.position);
    cam.lookAt(...preset.target);
    cam.updateMatrixWorld();
    const p = new Vector3(...f.origin).project(cam);
    const yPx = (-p.y * 0.5 + 0.5) * h;
    expect(yPx).toBeCloseTo(h - HELD_BOTTOM_PX, 0);
    // The ray through the hand misses the table: it hits y = 0 beyond the rail.
    const dir = new Vector3(...f.origin).sub(cam.position).normalize();
    const t = -cam.position.y / dir.y;
    const zHit = cam.position.z + dir.z * t;
    expect(zHit).toBeGreaterThan(14);
  });
  test('the hand is behind the key light so it casts no shadow on the felt', () => {
    const f = heldHandFrameFor(cameraFor(412, 915), 412, 915);
    const light = new Vector3(7, 18, 9);
    const dir = light.clone().normalize().negate();
    const depth = new Vector3(...f.origin).sub(light).dot(dir);
    expect(depth).toBeLessThan(4);
  });
  test('portrait frames the side rows edge to edge and centres the table in its band', () => {
    for (const [w, h] of [
      [412, 915],
      [360, 780],
      [430, 932],
    ] as const) {
      const preset = cameraFor(w, h);
      const cam = new PerspectiveCamera(preset.fov, w / h, 0.1, 200);
      cam.position.set(...preset.position);
      cam.lookAt(...preset.target);
      cam.updateMatrixWorld();
      const px = (x: number, y: number, z: number) => {
        const p = new Vector3(x, y, z).project(cam);
        return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h };
      };
      // Side seats' rows (hands + flat melds) stay inside the viewport
      // while the rails (|x| = 13) crop off-screen (a short phone zooms
      // out a little so the rail never runs under the hand — see
      // `cameraFor`).
      expect(px(PORTRAIT_X_HALF, 0, 0).x).toBeLessThanOrEqual(w + 1);
      expect(px(-PORTRAIT_X_HALF, 0, 0).x).toBeGreaterThanOrEqual(-1);
      if (h >= 900) expect(px(13, 0, 0).x).toBeGreaterThan(w);
      // The far rail's top edge is pinned PORTRAIT_FAR_RAIL_GAP under the
      // seat strip whenever the table leaves slack in the band (the
      // 412 / 430 px phones); a short phone whose table fills the band
      // keeps the centred fit, which never lifts the rail *above* the
      // pinned line. The table never sits lower than the centred fit.
      const bandTop = PORTRAIT_BAND_TOP;
      const bandBottom = heldHandTopPx(w, h) - PORTRAIT_BAND_GAP;
      const centreY = bandTop + PORTRAIT_BAND_BIAS * (bandBottom - bandTop);
      const railY = PORTRAIT_STRIP_TOP + PORTRAIT_STRIP_H + PORTRAIT_FAR_RAIL_GAP;
      const farRail = px(...PORTRAIT_FAR_RAIL_POINT).y;
      const nearRailBottom = px(0, 0, FELT_HALF + RAIL_WIDTH).y;
      // Pinned whenever pinning leaves the minimum apron; otherwise the
      // table is height-bound and sits as low as the apron allows.
      const pinned = Math.abs(farRail - railY) < 1;
      const heightBound = nearRailBottom > bandBottom - PORTRAIT_APRON_MIN - 1;
      expect(pinned || heightBound).toBe(true);
      if (w === 412) expect(pinned).toBe(true);
      expect(farRail).toBeGreaterThan(bandTop - PORTRAIT_STRIP_H);
      // The table centre lands inside the band (the pinned view sits a
      // little below the centred fit by design — the apron closes).
      expect(px(0, 0, 0).y).toBeGreaterThan(bandTop);
      expect(px(0, 0, 0).y).toBeLessThan(centreY + 40);
      // The near rail's bottom edge stays clear of the held hand, and on
      // the reference phone the apron between them stays in proportion with
      // the felt over the far rail: its table is as wide as the screen, so
      // height the HUD gives up is shared between the two.
      expect(nearRailBottom).toBeLessThan(bandBottom);
      if (w === 412) {
        const apron = heldHandTopPx(w, h) - nearRailBottom;
        expect(apron).toBeGreaterThanOrEqual(24);
        expect(apron).toBeLessThanOrEqual(48);
      }
      // Far row below the seat strip, near row above the held hand.
      expect(px(0, 0, -HAND_Z - 0.7).y).toBeGreaterThan(bandTop);
      expect(px(0, 0, HAND_Z + 0.7).y).toBeLessThan(bandBottom);
      // A river tile (drawn at PORTRAIT_RIVER_SCALE) is at least 22 CSS px
      // wide on a 412 px phone — readable, not guessable.
      if (w === 412)
        expect((px(1, 0.3, 0).x - px(0, 0.3, 0).x) * PORTRAIT_RIVER_SCALE).toBeGreaterThanOrEqual(
          22,
        );
      // The side seats' flat melds (in the rack line at MELD_Z, reaching
      // a flat tile's half-height further out) stay inside the viewport
      // at their nearest corner, where perspective scale is largest
      // (round-3: the left meld was half-clipped at ±11.2).
      const meldNear = px(-(MELD_Z + TILE_H / 2), TILE_D, 8.0);
      expect(meldNear.x).toBeGreaterThanOrEqual(2);
      const handNear = px(-(HAND_Z + TILE_D / 2), 0, 7.5);
      expect(handNear.x).toBeGreaterThanOrEqual(6);
    }
  });
  test('river zoom is an 84° plan view over the four rivers, header to held hand', () => {
    // Round-FB4: "zooming into the table should present a more top-down
    // close-up view of the discard tiles". Every phone gets the same
    // view; only the distance gives ground (see the short-phone suite).
    const farEdge = riverMetrics(PORTRAIT_RIVER_SCALE).farEdge;
    for (const [w, h] of [
      [412, 915],
      [412, 700],
      [360, 640],
    ] as const) {
      const { preset, xHalf } = riverZoomFrameFor(w, h);
      expect(riverZoomCameraFor(w, h)).toEqual(preset);
      const cam = new PerspectiveCamera(preset.fov, w / h, 0.1, 200);
      cam.position.set(...preset.position);
      cam.lookAt(...preset.target);
      cam.updateMatrixWorld();
      const px = (x: number, y: number, z: number) => {
        const p = new Vector3(x, y, z).project(cam);
        return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h };
      };
      const elev = Math.atan2(
        preset.position[1] - preset.target[1],
        preset.position[2] - preset.target[2],
      );
      expect((elev * 180) / Math.PI).toBeCloseTo(ZOOM_ELEV_DEG, 4);
      // The faces of the far river's last row sit just under the zoom
      // header, the far seat's rack behind it.
      expect(Math.abs(px(...ZOOM_FAR_RIVER_POINT).y - ZOOM_FAR_RIVER_Y)).toBeLessThan(1);
      expect(px(0, TILE_D * PORTRAIT_RIVER_SCALE, -farEdge).y).toBeGreaterThan(
        ZOOM_HEADER_BOTTOM + 3,
      );
      expect(px(0, TILE_H, -HAND_Z).y).toBeLessThan(ZOOM_HEADER_BOTTOM - 20);
      // The near river's last row clears the held hand's band.
      const bandBottom = heldHandTopPx(w, h) - PORTRAIT_BAND_GAP;
      expect(px(...ZOOM_NEAR_RIVER_POINT).y).toBeLessThanOrEqual(
        bandBottom - ZOOM_NEAR_RIVER_GAP + 0.5,
      );
      // The side rivers' outer corners (nearest the camera, so the widest
      // projection) stay inside the viewport with a little felt.
      expect(px(farEdge, TILE_D, farEdge).x).toBeLessThanOrEqual(w - 4);
      expect(px(-farEdge, TILE_D, farEdge).x).toBeGreaterThanOrEqual(4);
      expect(xHalf).toBeGreaterThanOrEqual(ZOOM_X_HALF_MIN - 1e-9);
      // Face-on glyphs: a river tile projects at ≥ 0.97 of its 1.36 : 1
      // proportions (sin 84° ≈ 0.99 less a little perspective; the resting
      // 50–70° views foreshorten to 0.77–0.94).
      const tileW = px(1, TILE_D, 0).x - px(0, TILE_D, 0).x;
      const tileH = px(0, TILE_D, TILE_H / 2).y - px(0, TILE_D, -TILE_H / 2).y;
      expect(tileH / tileW).toBeGreaterThanOrEqual(TILE_H * 0.97);
      // The held hand's ray still misses the table, and the hand stays
      // behind the key light so it casts nothing onto the felt.
      const f = heldHandFrameFor(preset, w, h);
      const dir = new Vector3(...f.origin).sub(cam.position).normalize();
      const t = -cam.position.y / dir.y;
      expect(cam.position.z + dir.z * t).toBeGreaterThan(14);
      const light = new Vector3(7, 18, 9);
      const depth = new Vector3(...f.origin).sub(light).dot(light.clone().normalize().negate());
      expect(depth).toBeLessThan(4);
    }
    // The tall phone takes the tight frame: ≈ 33 px river tiles, 1.4× the
    // resting view (the round-4 frame at 70° gave 33.5 px at 0.94 height).
    const tall = riverZoomFrameFor(412, 915);
    expect(tall.xHalf).toBeCloseTo(ZOOM_X_HALF_MIN, 9);
    const tile = (p: ReturnType<typeof cameraFor>) =>
      (projectPreset(p, 412, 915, [1, 0.3, 0]).x - projectPreset(p, 412, 915, [0, 0.3, 0]).x) *
      PORTRAIT_RIVER_SCALE;
    expect(tile(tall.preset)).toBeGreaterThanOrEqual(32);
    expect(tile(tall.preset) / tile(cameraFor(412, 915))).toBeGreaterThanOrEqual(1.4);
    // Header geometry the solve assumes matches the shell's zoom bar: the
    // whole 84 px chrome band and nothing of the table band.
    expect(PORTRAIT_BAND_TOP).toBe(84);
    expect(PORTRAIT_STRIP_TOP + PORTRAIT_STRIP_H + PORTRAIT_STRIP_PAD).toBe(PORTRAIT_BAND_TOP);
    expect(ZOOM_HEADER_BOTTOM).toBe(PORTRAIT_BAND_TOP);
    expect(ZOOM_FAR_RIVER_Y).toBe(ZOOM_HEADER_BOTTOM + ZOOM_FAR_RIVER_GAP);
  });
  test('landscape: 44 px hand tiles above the footer, far side ≥ 8 px under the chrome row', () => {
    const w = 915;
    const h = 412;
    const preset = cameraFor(w, h);
    // 27°: round 6 lowered the round-3 31° so the far seat's rail melds
    // clear the chrome row (see `TABLE_CAMERA`).
    const elev =
      (Math.atan2(preset.position[1] - preset.target[1], preset.position[2] - preset.target[2]) *
        180) /
      Math.PI;
    expect(elev).toBeCloseTo(27, 0);
    const cam = new PerspectiveCamera(preset.fov, w / h, 0.1, 200);
    cam.position.set(...preset.position);
    cam.lookAt(...preset.target);
    cam.updateMatrixWorld();
    const px = (x: number, y: number, z: number) => {
      const p = new Vector3(x, y, z).project(cam);
      return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h };
    };
    // Projected bounds of a tile box posed at (x, y, z) with `quat`.
    const box = (x: number, y: number, z: number, quat: Quaternion) => {
      const m = new Matrix4().compose(new Vector3(x, y, z), quat, new Vector3(1, 1, 1));
      const pts: { x: number; y: number }[] = [];
      for (const sx of [-1, 1])
        for (const sy of [-1, 1])
          for (const sz of [-1, 1]) {
            const c = new Vector3((sx * TILE_W) / 2, (sy * TILE_H) / 2, (sz * TILE_D) / 2);
            c.applyMatrix4(m);
            pts.push(px(c.x, c.y, c.z));
          }
      return {
        left: Math.min(...pts.map((p) => p.x)),
        right: Math.max(...pts.map((p) => p.x)),
        top: Math.min(...pts.map((p) => p.y)),
        bottom: Math.max(...pts.map((p) => p.y)),
      };
    };
    const X = new Vector3(1, 0, 0);
    const Y = new Vector3(0, 1, 0);
    // A hand tile: ≥ 44 px wide at its centre depth (the touch floor);
    // the leaned row's bottom edge 6–12 px above the 45 px footer strip
    // (5 px pad + 40 px pills) that hosts the claim bar.
    expect(px(1, STAND_Y, OWN_HAND_Z).x - px(0, STAND_Y, OWN_HAND_Z).x).toBeGreaterThanOrEqual(44);
    const hand = box(0, STAND_Y, OWN_HAND_Z, new Quaternion().setFromAxisAngle(X, -HAND_TILT));
    expect(hand.bottom).toBeLessThanOrEqual(h - 45 - 6);
    expect(hand.bottom).toBeGreaterThan(h - 45 - 12);
    // The far wall's top edge and the far seat's rail-standing melds
    // (`RAIL_MELD_Z`, leaning `RAIL_MELD_TILT`) keep ≥ 8 px under the
    // chrome row (8 px pad + 38 px pills); the melds stay legible (≥ 20
    // px tall). Round 6: at 31° their tops stood at y ≈ 35, in the row.
    const chromeBottom = 8 + 38;
    expect(px(0, 2 * TILE_D, -(WALL_D + TILE_H / 2)).y).toBeGreaterThanOrEqual(chromeBottom + 8);
    const railQuat = new Quaternion()
      .setFromAxisAngle(Y, Math.PI)
      .multiply(new Quaternion().setFromAxisAngle(X, -RAIL_MELD_TILT));
    const rail = box(0, RAIL_TOP + STAND_Y, -RAIL_MELD_Z, railQuat);
    expect(rail.top).toBeGreaterThanOrEqual(chromeBottom + 8);
    expect(rail.bottom - rail.top).toBeGreaterThanOrEqual(20);
    // … whereas the round-3 preset (31°, rail centre line) put them inside it.
    const old: CameraPreset = { position: [0, 9.06, 20.25], target: [0, 0, 4.55], fov: 42 };
    const oldTop = projectPreset(old, w, h, [0, RAIL_TOP + TILE_H, -(FELT_HALF + RAIL_WIDTH / 2)]);
    expect(oldTop.y).toBeLessThan(chromeBottom);
    // Side rows inside the viewport; the plate and the far rack in frame.
    expect(px(-PORTRAIT_X_HALF, 0, 0).x).toBeGreaterThan(0);
    expect(px(PORTRAIT_X_HALF, 0, 0).x).toBeLessThan(w);
    expect(px(0, TILE_H, -HAND_Z).y).toBeGreaterThan(chromeBottom);
    expect(px(0, 0, 0).y).toBeGreaterThan(100);
    expect(px(0, 0, 0).y).toBeLessThan(hand.top);
  });
  test('landscape river zoom frames the river block between the chrome and the footer at 62°', () => {
    const w = 915;
    const h = 412;
    const yTop = 8 + 38 + 6;
    const yBottom = h + 3;
    const preset = landscapeZoomCameraFor(w, h, yTop, yBottom);
    const cam = new PerspectiveCamera(preset.fov, w / h, 0.1, 200);
    cam.position.set(...preset.position);
    cam.lookAt(...preset.target);
    cam.updateMatrixWorld();
    const px = (x: number, y: number, z: number) => {
      const p = new Vector3(x, y, z).project(cam);
      return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h };
    };
    const elev = Math.atan2(
      preset.position[1] - preset.target[1],
      preset.position[2] - preset.target[2],
    );
    expect((elev * 180) / Math.PI).toBeCloseTo(LANDSCAPE_ZOOM_ELEV_DEG, 4);
    // The block's far edge lands under the chrome; the near wall's inner
    // top edge just off the bottom, so the footer pills sit on felt …
    expect(Math.abs(px(0, TILE_D / 2, -LANDSCAPE_ZOOM_HALF).y - yTop)).toBeLessThan(1);
    expect(Math.abs(px(...LANDSCAPE_ZOOM_NEAR_POINT).y - yBottom)).toBeLessThan(1);
    // (the rivers' third-row far edge at 1× is 6.38 — see `riverMetrics`).
    const footerTop = h - 5 - 40;
    expect(px(0, TILE_D, 6.4).y).toBeLessThan(footerTop);
    // … the block fits the width with room, and a river tile is ≥ 25 px
    // wide and ≥ 18 px tall (vs ~20 × 8 from the resting 31° camera).
    expect(px(-LANDSCAPE_ZOOM_HALF, 0, 0).x).toBeGreaterThan(40);
    expect(px(1, TILE_D, 0).x - px(0, TILE_D, 0).x).toBeGreaterThanOrEqual(25);
    expect(px(0, TILE_D, TILE_H / 2).y - px(0, TILE_D, -TILE_H / 2).y).toBeGreaterThanOrEqual(18);
    // The hand row leaves the frame below the footer; the far wall's
    // top edge sits above the chrome row's bottom.
    expect(px(0, STAND_Y, OWN_HAND_Z).y).toBeGreaterThan(h);
    expect(px(0, 2 * TILE_D, -(WALL_D - TILE_H / 2)).y).toBeLessThan(yTop);
  });
  test('projectPreset matches three.js projection and anchored presets pin their point', () => {
    for (const [w, h] of [
      [412, 915],
      [915, 412],
      [1440, 900],
    ] as const) {
      const preset = cameraFor(w, h);
      for (const pt of [
        [0, 0, 0],
        [7.9, STAND_Y, OWN_HAND_Z],
        [-8.8, 1.2, -3.3],
      ] as const) {
        const v = ndc(preset, w, h, [pt[0], pt[1], pt[2]]);
        const q = projectPreset(preset, w, h, pt);
        expect(q.x).toBeCloseTo((v.x * 0.5 + 0.5) * w, 3);
        expect(q.y).toBeCloseTo((-v.y * 0.5 + 0.5) * h, 3);
      }
    }
    const anchored = portraitCameraAnchored(412, 915, 7.9, [0, 1.24, -8.12], 300);
    expect(Math.abs(projectPreset(anchored, 412, 915, [0, 1.24, -8.12]).y - 300)).toBeLessThan(
      0.01,
    );
    // Same scale + elevation as the centred portrait preset.
    const centred = portraitCameraFor(412, 915, 100, 700, 7.9);
    expect(anchored.position[1]).toBeCloseTo(centred.position[1], 6);
    expect(anchored.position[2] - anchored.target[2]).toBeCloseTo(
      centred.position[2] - centred.target[2],
      6,
    );
  });
});

describe('short phones (a phone in a browser)', () => {
  // 1080×1830 device px of browser viewport ≈ 412×700 CSS px; 360×640 is
  // the budget-phone floor. The tall 412×915 is the installed / fullscreen case.
  const px = (preset: ReturnType<typeof cameraFor>, w: number, h: number) => {
    const cam = new PerspectiveCamera(preset.fov, w / h, 0.1, 200);
    cam.position.set(...preset.position);
    cam.lookAt(...preset.target);
    cam.updateMatrixWorld();
    return (x: number, y: number, z: number) => {
      const p = new Vector3(x, y, z).project(cam);
      return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h };
    };
  };
  test('the hand tapers from the tall to the short values over the same HUD', () => {
    const tall = portraitMetrics(915);
    expect(tall).toEqual({
      trayH: 84,
      trayGap: 8,
      footGap: 4,
      heldBottom: HELD_BOTTOM_PX,
      rowGap: 0.55,
      tileMax: 68,
    });
    expect(tall.heldBottom).toBe(12 + 44 + 4 + 84 + 8);
    const short = portraitMetrics(700);
    expect(short).toMatchObject({ trayH: 84, trayGap: 8, footGap: 4, heldBottom: 152 });
    expect(short.rowGap).toBeCloseTo(0.3, 6);
    expect(short.tileMax).toBe(46);
    expect(portraitMetrics(640)).toEqual(short);
    const mid = portraitMetrics(780);
    expect(mid.heldBottom).toBe(152);
    expect(mid.rowGap).toBeGreaterThan(0.3);
    expect(mid.rowGap).toBeLessThan(0.55);
    expect(mid.tileMax).toBeGreaterThan(46);
    expect(mid.tileMax).toBeLessThan(68);
    expect(Number.isInteger(mid.tileMax)).toBe(true);
    expect(portraitMetrics(Number.NaN)).toEqual(tall);
  });
  test('bottomInset raises heldBottom, heldHandTopPx, and heldHandFrameFor strictly above the notched-phone action tray', () => {
    const bottomInset = 34;
    for (const [w, h] of [
      [390, 844],
      [412, 915],
      [412, 700],
    ] as const) {
      const base = portraitMetrics(h);
      const notched = portraitMetrics(h, bottomInset);
      expect(notched.trayH).toBe(base.trayH);
      expect(notched.trayGap).toBe(base.trayGap);
      expect(notched.rowGap).toBeCloseTo(base.rowGap, 9);
      expect(notched.tileMax).toBe(base.tileMax);
      expect(notched.heldBottom).toBe(base.heldBottom + bottomInset);

      // Action tray top edge (measured from viewport top) in Table3DShell:
      // bottom = 12 + insets.bottom + 44 + footGap, height = trayH.
      const trayTopY = h - (12 + bottomInset + 44 + notched.footGap + notched.trayH);
      const heldBaselineY = h - notched.heldBottom;
      expect(heldBaselineY).toBe(trayTopY - notched.trayGap);
      expect(heldBaselineY).toBeLessThan(trayTopY);

      expect(heldHandTopPx(w, h, bottomInset)).toBeCloseTo(heldHandTopPx(w, h) - bottomInset, 6);

      // Projected baseline of heldHandFrameFor stays strictly above the action tray.
      const preset = cameraFor(w, h, 47, undefined, bottomInset);
      const frame = heldHandFrameFor(preset, w, h, undefined, bottomInset);
      const p = px(preset, w, h);
      const projectedBaseY = p(...frame.origin).y;
      expect(projectedBaseY).toBeCloseTo(heldBaselineY, 1);
      expect(projectedBaseY).toBeLessThan(trayTopY);
    }
    // Negative and NaN bottomInset clamp safely to 0.
    expect(portraitMetrics(915, -10)).toEqual(portraitMetrics(915, 0));
    expect(portraitMetrics(915, Number.NaN)).toEqual(portraitMetrics(915, 0));
  });
  test('the camera pitches down instead of shrinking the table: rails flush, no void column', () => {
    for (const [w, h] of [
      [412, 700],
      [360, 640],
      [412, 740],
    ] as const) {
      const preset = cameraFor(w, h);
      const p = px(preset, w, h);
      const elev = portraitElevationFor(w, h);
      expect(elev).toBeGreaterThanOrEqual(PORTRAIT_ELEV_MIN_DEG);
      expect(elev).toBeLessThan(PORTRAIT_ELEV_DEG);
      const elevOf = Math.atan2(
        preset.position[1] - preset.target[1],
        preset.position[2] - preset.target[2],
      );
      expect((elevOf * 180) / Math.PI).toBeCloseTo(elev, 4);
      // The near rail's corners sit within 2 px of the viewport edges —
      // the table fills the width edge to edge, neither cropped nor
      // floating in a void column.
      const cornerR = p(FELT_HALF + RAIL_WIDTH, 0.55, FELT_HALF + RAIL_WIDTH).x;
      const cornerL = p(-(FELT_HALF + RAIL_WIDTH), 0.55, FELT_HALF + RAIL_WIDTH).x;
      expect(cornerR).toBeGreaterThanOrEqual(w - 3);
      expect(cornerR).toBeLessThanOrEqual(w + 3);
      expect(cornerL).toBeLessThanOrEqual(3);
      expect(cornerL).toBeGreaterThanOrEqual(-3);
      // Far rail below the seat strip's band top, near rail's bottom
      // above the held hand by the apron, four walls in between.
      const bandTop = PORTRAIT_BAND_TOP;
      const handTop = heldHandTopPx(w, h);
      expect(p(...PORTRAIT_FAR_RAIL_POINT).y).toBeGreaterThanOrEqual(bandTop - 1);
      const nearRailBottom = p(0, 0, FELT_HALF + RAIL_WIDTH).y;
      expect(nearRailBottom).toBeLessThanOrEqual(
        handTop - PORTRAIT_BAND_GAP - PORTRAIT_APRON_MIN + 1,
      );
      expect(p(0, 2 * TILE_D, WALL_D + TILE_H / 2).y).toBeLessThan(nearRailBottom);
      expect(p(0, 2 * TILE_D, -(WALL_D + TILE_H / 2)).y).toBeGreaterThan(bandTop);
      // The side seats' melds keep their nearest corner inside the frame.
      expect(p(-(MELD_Z + TILE_H / 2), TILE_D, 8.0).x).toBeGreaterThanOrEqual(2);
      // Held hand: ≥ 44 px wide (so ≥ 59 px tall) tiles, two rows above the tray.
      const tile = heldHandTilePx(w, h);
      expect(tile).toBeGreaterThanOrEqual(44);
      expect(tile * TILE_H).toBeGreaterThanOrEqual(40);
      expect(handTop).toBeGreaterThan(bandTop);
      expect(handTop + (2 * TILE_H + portraitMetrics(h).rowGap) * tile).toBeLessThanOrEqual(
        h - portraitMetrics(h).heldBottom + 1,
      );
    }
    // A river tile still reads on the reference short phone.
    const p = px(cameraFor(412, 700), 412, 700);
    expect((p(1, 0.3, 0).x - p(0, 0.3, 0).x) * PORTRAIT_RIVER_SCALE).toBeGreaterThanOrEqual(18);
  });
  test('a tall phone spends its spare height on a steeper view, without a step', () => {
    for (const [w, h] of [
      [360, 800],
      [390, 844],
      [412, 915],
      [430, 932],
    ] as const)
      expect(portraitElevationFor(w, h)).toBeCloseTo(PORTRAIT_ELEV_TALL_DEG, 6);
    // Well short of the zoom's plan view, so the walls still show their fronts.
    expect(PORTRAIT_ELEV_TALL_DEG).toBeLessThanOrEqual(ZOOM_ELEV_DEG - 10);
    // Where the table fills the band nothing is spare.
    expect(portraitElevationFor(412, 780)).toBeCloseTo(PORTRAIT_ELEV_DEG, 6);
    // It eases in: a px of height is never more than a fraction of a degree.
    let last = portraitElevationFor(412, 780);
    for (let h = 781; h <= 915; h++) {
      const elev = portraitElevationFor(412, h);
      expect(elev, `412×${h}`).toBeGreaterThanOrEqual(last - 1e-6);
      expect(elev - last, `412×${h}`).toBeLessThan(0.25);
      last = elev;
    }
    // A far discard is larger than the resting 70° view drew it (26.7 px).
    const p = px(cameraFor(412, 915), 412, 915);
    const far = -(riverMetrics(PORTRAIT_RIVER_SCALE).farEdge - (TILE_H / 2) * PORTRAIT_RIVER_SCALE);
    const half = (TILE_H / 2) * PORTRAIT_RIVER_SCALE;
    expect(p(0, 0.95, far + half).y - p(0, 0.95, far - half).y).toBeGreaterThan(27.5);
  });
  test('a tall phone keeps a side seat’s flat melds on screen, corner and all', () => {
    const outer = MELD_Z + SIDE_SEAT_OUT_PORTRAIT + (TILE_H / 2) * SIDE_MELD_SCALE_PORTRAIT;
    for (const [w, h] of [
      [360, 800],
      [390, 844],
      [412, 915],
      [430, 932],
    ] as const) {
      const p = px(cameraFor(w, h), w, h);
      const top = TILE_D * SIDE_MELD_SCALE_PORTRAIT;
      // Four melds reach this far down the table's side. The tile's box may
      // touch the edge; its corner is rounded inside that.
      expect(p(outer, top, 9.3).x, `${w}×${h}`).toBeLessThanOrEqual(w + 0.5);
      expect(p(-outer, top, 9.3).x, `${w}×${h}`).toBeGreaterThanOrEqual(-0.5);
    }
  });
  test('the tall phone holds the hand at its full size', () => {
    expect(heldHandTilePx(412, 915)).toBeCloseTo(heldHandTilePx(412), 6);
    expect(heldHandTopPx(412, 915)).toBeCloseTo(
      915 - HELD_BOTTOM_PX - (2 * TILE_H + 0.55) * heldHandTilePx(412),
      6,
    );
  });
  test('the river zoom backs off on short phones until the block clears the held hand', () => {
    // A plan view of the ±7.92 block is ~395 px tall at the tight scale;
    // a phone in a browser has ~290 px between the zoom header and the
    // hand, so the zoom is height-bound there: same 84° view, farther.
    for (const [w, h, minTile, minRatio] of [
      [412, 700, 25, 1.3],
      [360, 640, 20, 1.2],
    ] as const) {
      const { preset: zoom, xHalf } = riverZoomFrameFor(w, h);
      const p = px(zoom, w, h);
      const bandBottom = heldHandTopPx(w, h) - PORTRAIT_BAND_GAP;
      expect(xHalf).toBeGreaterThan(ZOOM_X_HALF_MIN + 1);
      // Height-bound: the near river's last row sits exactly at the gap.
      expect(
        Math.abs(p(...ZOOM_NEAR_RIVER_POINT).y - (bandBottom - ZOOM_NEAR_RIVER_GAP)),
      ).toBeLessThan(1);
      expect(Math.abs(p(...ZOOM_FAR_RIVER_POINT).y - ZOOM_FAR_RIVER_Y)).toBeLessThan(1);
      // Still a zoom, and face-on: a river tile grows over the resting view
      // and keeps its upright proportions where the resting 50–55° view
      // foreshortened it.
      const full = px(cameraFor(w, h), w, h);
      const tileZoom = (p(1, 0.3, 0).x - p(0, 0.3, 0).x) * PORTRAIT_RIVER_SCALE;
      const tileFull = (full(1, 0.3, 0).x - full(0, 0.3, 0).x) * PORTRAIT_RIVER_SCALE;
      expect(tileZoom).toBeGreaterThanOrEqual(minTile);
      expect(tileZoom / tileFull).toBeGreaterThanOrEqual(minRatio);
      // Why the shell lays out no wall while zoomed: the near wall's outer
      // edge would land inside the held hand's band (round-5's regression
      // — stacks between the hand's rows); keeping it above the band at
      // 84° would leave ~1.2× (see `riverZoomFrameFor`).
      expect(p(0, 0, WALL_D + TILE_H / 2).y).toBeGreaterThan(bandBottom);
    }
  });
  test('the river zoom frames the meld shelf above the held hand when the user has melds out', () => {
    // Round-FB5: the held hand hid the user's peng / chi in the zoom (the
    // rack line lies under the hand on screen). With melds the shelf past
    // the near river is the point pinned above the hand: a short phone
    // backs off a little more; without melds nothing changes.
    const shelf = zoomMeldShelf(PORTRAIT_RIVER_SCALE, 2 * 3.42 + 0.3);
    expect(shelf.depth).toBeGreaterThan(1.5);
    for (const [w, h] of [
      [412, 915],
      [412, 700],
      [360, 640],
    ] as const) {
      const plain = riverZoomFrameFor(w, h);
      expect(riverZoomFrameFor(w, h, 0, 0)).toEqual(plain);
      expect(riverZoomCameraFor(w, h, 0, shelf.depth)).toEqual(
        riverZoomFrameFor(w, h, 0, shelf.depth).preset,
      );
      const { preset, xHalf } = riverZoomFrameFor(w, h, 0, shelf.depth);
      const p = px(preset, w, h);
      const bandBottom = heldHandTopPx(w, h) - PORTRAIT_BAND_GAP;
      // Same header anchor and elevation; the shelf's near edge clears the band.
      expect(Math.abs(p(...ZOOM_FAR_RIVER_POINT).y - ZOOM_FAR_RIVER_Y)).toBeLessThan(1);
      expect(p(...zoomNearPoint(shelf.depth)).y).toBeLessThanOrEqual(
        bandBottom - ZOOM_NEAR_RIVER_GAP + 0.5,
      );
      expect(zoomNearPoint(shelf.depth)[2]).toBeCloseTo(ZOOM_NEAR_RIVER_POINT[2] + shelf.depth, 9);
      // The shelf's melds (top faces at the tiles' height) sit between the
      // river block and the hand, inside the viewport's sides.
      const inner = ZOOM_NEAR_RIVER_POINT[2] + SHELF_GAP;
      const outer = ZOOM_NEAR_RIVER_POINT[2] + shelf.depth;
      expect(p(0, TILE_D * shelf.scale, inner).y).toBeGreaterThan(p(...ZOOM_NEAR_RIVER_POINT).y);
      expect(p(0, TILE_D * shelf.scale, outer).y).toBeLessThan(bandBottom);
      expect(p(shelf.right, TILE_D * shelf.scale, outer).x).toBeLessThanOrEqual(w - 2);
      expect(p(-shelf.right, TILE_D * shelf.scale, outer).x).toBeGreaterThanOrEqual(2);
      expect(xHalf).toBeGreaterThanOrEqual(plain.xHalf - 1e-9);
      if (h <= 700) {
        // Height-bound phones give ground for the shelf …
        expect(xHalf).toBeGreaterThan(plain.xHalf + 0.5);
        expect(
          Math.abs(p(...zoomNearPoint(shelf.depth)).y - (bandBottom - ZOOM_NEAR_RIVER_GAP)),
        ).toBeLessThan(1);
      }
    }
    // … the tall phone has felt enough under the block and keeps the tight frame.
    expect(riverZoomFrameFor(412, 915, 0, shelf.depth).xHalf).toBeCloseTo(ZOOM_X_HALF_MIN, 9);
  });
});

describe('river zoom block — the rows present (round-5: three empty rows framed)', () => {
  const S = PORTRAIT_RIVER_SCALE;
  const m = riverMetrics(S);
  const px = (preset: ReturnType<typeof cameraFor>, w: number, h: number) => {
    const cam = new PerspectiveCamera(preset.fov, w / h, 0.1, 200);
    cam.position.set(...preset.position);
    cam.lookAt(...preset.target);
    cam.updateMatrixWorld();
    return (x: number, y: number, z: number) => {
      const p = new Vector3(x, y, z).project(cam);
      return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h };
    };
  };
  /** Far edge of the second row: the line a one-row (or empty) river reserves. */
  const secondRow = riverZ0(S) + m.pitchZ + (TILE_H / 2) * S;
  const close = (a: RiverZoomBlock, b: RiverZoomBlock) => {
    expect(a.xHalf).toBeCloseTo(b.xHalf, 9);
    expect(a.far).toBeCloseTo(b.far, 9);
    expect(a.near).toBeCloseTo(b.near, 9);
  };
  test('full rivers are the reserved block; only the right seat’s 19th tile reaches past it', () => {
    close(riverZoomBlock([18, 18, 18, 18], 0), ZOOM_BLOCK_RESERVED);
    close(riverZoomBlock([21, 19, 18, 20], 1), ZOOM_BLOCK_RESERVED);
    // Its row runs along the far edge: the frame takes in the seventh tile, and
    // no more after that (`layout.riverLastRowFit`).
    const far = m.rightEdge + m.pitchX;
    for (const n of [19, 20, 24])
      close(riverZoomBlock([21, 19, n, 18], 1), { ...ZOOM_BLOCK_RESERVED, far });
    expect(far - ZOOM_BLOCK_RESERVED.far).toBeLessThan(0.15);
    expect(ZOOM_BLOCK_RESERVED.xHalf).toBe(ZOOM_X_HALF_MIN);
    expect(ZOOM_BLOCK_RESERVED.near).toBeCloseTo(m.farEdge, 9);
    expect(ZOOM_BLOCK_RESERVED.far).toBeCloseTo(m.farEdge, 9);
  });
  test('no discards: the first rows plus one, a fifth tighter than the reserved block', () => {
    const empty = riverZoomBlock([0, 0, 0, 0], 0);
    expect(empty.far).toBeCloseTo(secondRow, 9);
    expect(empty.near).toBeCloseTo(secondRow, 9);
    expect(empty.xHalf).toBeCloseTo(secondRow + ZOOM_BLOCK_PAD, 9);
    expect(empty.xHalf / ZOOM_X_HALF_MIN).toBeLessThan(0.8);
    // A river tile on a 412 px phone: ~43 px against the reserved frame's ~33.
    expect((412 / (2 * empty.xHalf)) * S).toBeGreaterThan(42);
  });
  test('one full row per river: the side arms bound the depth, the second row the growth', () => {
    const one = riverZoomBlock([6, 6, 6, 6], 0);
    // The side rivers' arms run along world z to their `rightEdge` (6.62),
    // past the near / far rivers' reserved second row (5.93).
    expect(m.rightEdge).toBeGreaterThan(secondRow);
    expect(one.near).toBeCloseTo(m.rightEdge, 9);
    expect(one.far).toBeCloseTo(m.rightEdge, 9);
    // …and the near / far rivers' arms bound the width the same way.
    expect(one.xHalf).toBeCloseTo(m.rightEdge + ZOOM_BLOCK_PAD, 9);
    // A seventh discard anywhere reserves the third row: the reserved block.
    close(riverZoomBlock([7, 7, 7, 7], 0), ZOOM_BLOCK_RESERVED);
    // Three tiles each: the arms are short, the rows-plus-one line rules.
    const three = riverZoomBlock([3, 3, 3, 3], 0);
    expect(three.near).toBeCloseTo(secondRow, 9);
    expect(three.xHalf).toBeCloseTo(secondRow + ZOOM_BLOCK_PAD, 9);
  });
  test('seats map through the point of view: the near river bounds the near edge only', () => {
    const mineOnly = riverZoomBlock([7, 0, 0, 0], 0);
    expect(mineOnly.near).toBeCloseTo(m.farEdge, 9);
    expect(mineOnly.far).toBeCloseTo(secondRow, 9);
    // From seat 2, seat 0's river is the far one.
    const across = riverZoomBlock([7, 0, 0, 0], 2);
    expect(across.far).toBeCloseTo(m.farEdge, 9);
    expect(across.near).toBeCloseTo(secondRow, 9);
    // The right seat's arm runs along world z toward the far side: its full
    // row bounds the far edge, not the width or the near edge.
    const side = riverZoomBlock([0, 6, 0, 0], 0);
    expect(side.far).toBeCloseTo(m.rightEdge, 9);
    expect(side.xHalf).toBeCloseTo(secondRow + ZOOM_BLOCK_PAD, 9);
    expect(side.near).toBeCloseTo(secondRow, 9);
    // The left seat's arm runs toward the near side.
    const left = riverZoomBlock([0, 0, 0, 6], 0);
    expect(left.near).toBeCloseTo(m.rightEdge, 9);
    expect(left.far).toBeCloseTo(secondRow, 9);
  });
  test('grow-only hysteresis: a claim taking a tile back never shrinks the frame', () => {
    const a = riverZoomBlock([7, 6, 6, 6], 0);
    const b = riverZoomBlock([6, 6, 6, 6], 0);
    expect(growZoomBlock(null, b)).toBe(b);
    expect(growZoomBlock(a, b)).toBe(a);
    expect(growZoomBlock(b, a)).toEqual(a);
    const mixed = growZoomBlock(riverZoomBlock([7, 0, 0, 0], 0), riverZoomBlock([0, 0, 7, 0], 0));
    expect(mixed.near).toBeCloseTo(m.farEdge, 9);
    expect(mixed.far).toBeCloseTo(m.farEdge, 9);
  });
  test('a claim from the left river moves neither the meld shelf nor the frame', () => {
    const three = 3 * 3.42 + 2 * 0.3;
    const at = (counts: number[]) => fitZoomBlockToShelf(riverZoomBlock(counts, 0), three);
    const before = growZoomBlock(null, at([5, 5, 5, 5]));
    // The left seat's fifth discard is claimed, then its place is filled again.
    const claimed = growZoomBlock(before, at([5, 5, 5, 4]));
    expect(claimed).toBe(before);
    expect(growZoomBlock(claimed, at([5, 5, 5, 5]))).toBe(before);
    expect(zoomMeldShelf(S, three, claimed)).toEqual(zoomMeldShelf(S, three, before));
    // A longer left river moves both outward only, whatever else changes.
    let block = before;
    let shelf = zoomMeldShelf(S, three, block);
    for (const counts of [
      [5, 5, 5, 6],
      [6, 6, 6, 6],
      [5, 6, 6, 7],
      [7, 6, 7, 6],
      [13, 12, 12, 12],
    ]) {
      const next = growZoomBlock(block, at(counts));
      const moved = zoomMeldShelf(S, three, next);
      expect(moved.z).toBeGreaterThanOrEqual(shelf.z - 1e-9);
      for (const [w, h] of [
        [412, 700],
        [412, 915],
      ] as const)
        expect(riverZoomFrameFor(w, h, 0, moved.depth, next).xHalf).toBeGreaterThanOrEqual(
          riverZoomFrameFor(w, h, 0, shelf.depth, block).xHalf - 1e-6,
        );
      block = next;
      shelf = moved;
    }
  });
  test('the frame anchors the fitted block: far edge under the header, tighter than the reserved frame', () => {
    const block = riverZoomBlock([6, 6, 6, 6], 0);
    for (const [w, h] of [
      [412, 915],
      [412, 700],
      [360, 640],
    ] as const) {
      const reserved = riverZoomFrameFor(w, h);
      const { preset, xHalf } = riverZoomFrameFor(w, h, 0, 0, block);
      expect(riverZoomCameraFor(w, h, 0, 0, block)).toEqual(preset);
      const p = px(preset, w, h);
      const bandBottom = heldHandTopPx(w, h) - PORTRAIT_BAND_GAP;
      expect(Math.abs(p(...zoomFarPoint(block.far)).y - ZOOM_FAR_RIVER_Y)).toBeLessThan(1);
      expect(p(...zoomNearPoint(0, block.near)).y).toBeLessThanOrEqual(
        bandBottom - ZOOM_NEAR_RIVER_GAP + 0.5,
      );
      expect(xHalf).toBeLessThan(reserved.xHalf - 0.5);
      expect(xHalf).toBeGreaterThanOrEqual(block.xHalf - 1e-9);
      // The default is the reserved block, unchanged.
      expect(riverZoomFrameFor(w, h, 0, 0, ZOOM_BLOCK_RESERVED)).toEqual(reserved);
    }
    // The tall phone takes the block at its own half-width; a phone in a
    // browser is height-bound even for the one-row block and backs off less
    // than it did for the reserved one.
    expect(riverZoomFrameFor(412, 915, 0, 0, block).xHalf).toBeCloseTo(block.xHalf, 9);
    const short = riverZoomFrameFor(412, 700, 0, 0, block);
    expect(short.xHalf).toBeLessThan(riverZoomFrameFor(412, 700).xHalf - 1);
  });
  test('the fitted block widens for the shelf so four melds never shrink under 1×', () => {
    const early = riverZoomBlock([5, 4, 4, 4], 0);
    const two = 2 * 3.42 + 0.3;
    const four = 4 * 3.42 + 3 * 0.3;
    // Two melds fit the early block at the held hand's 1.3×: nothing changes.
    expect(fitZoomBlockToShelf(early, two)).toBe(early);
    expect(fitZoomBlockToShelf(early, 0)).toBe(early);
    expect(zoomMeldShelf(S, two, early).scale).toBeCloseTo(1.3, 9);
    // Four melds would shrink to ~0.9× in it: the block grows to hold them at 1×.
    expect(zoomMeldShelf(S, four, early).scale).toBeLessThan(1);
    const grown = fitZoomBlockToShelf(early, four);
    expect(grown.xHalf).toBeCloseTo(zoomShelfXHalf(four), 9);
    expect(grown.near).toBe(early.near);
    expect(grown.far).toBe(early.far);
    expect(zoomMeldShelf(S, four, grown).scale).toBeCloseTo(1, 9);
    // …never past the reserved half-width, where four melds fit at ~1.09×.
    expect(grown.xHalf).toBeLessThan(ZOOM_X_HALF_MIN);
    expect(fitZoomBlockToShelf(ZOOM_BLOCK_RESERVED, four)).toBe(ZOOM_BLOCK_RESERVED);
    expect(fitZoomBlockToShelf(early, 40).xHalf).toBe(ZOOM_X_HALF_MIN);
  });
  test('the meld shelf follows the fitted block: in the row it reserves past the own river, inside its width', () => {
    const block = riverZoomBlock([6, 6, 6, 6], 0);
    const m = riverMetrics(S);
    const width = 2 * 3.42 + 0.3;
    const shelf = zoomMeldShelf(S, width, block);
    const reservedShelf = zoomMeldShelf(S, width);
    // The block carries the own river's last row present (one row here)
    // and reserves the next one; the shelf lies SHELF_GAP past the row
    // present — inside the block, in the reserved row — not past the
    // block's near edge (round-6: 39–75 px under the river, 13–38 above
    // the hand, reading as attached to the hand).
    expect(block.ownNear).toBeCloseTo(riverZ0(S) + (TILE_H / 2) * S, 9);
    // (The near edge is the left arm's end here, past the reserved row.)
    expect(block.near).toBeGreaterThanOrEqual(block.ownNear! + m.pitchZ - 1e-9);
    expect(shelf.z - (TILE_H / 2) * shelf.scale).toBeCloseTo(block.ownNear! + SHELF_GAP, 9);
    expect(shelf.z + (TILE_H / 2) * shelf.scale).toBeLessThan(block.near + 0.1);
    expect(shelf.depth).toBeLessThan(0.1);
    expect(shelf.z).toBeLessThan(reservedShelf.z - 1);
    expect(shelf.right).toBeCloseTo(block.xHalf - SHELF_MARGIN, 9);
    // With every row present the reserved block's shelf is unchanged: past the third row.
    expect(ZOOM_BLOCK_RESERVED.ownNear).toBe(ZOOM_BLOCK_RESERVED.near);
    const full = riverZoomBlock([18, 18, 18, 18], 0);
    expect(full.ownNear).toBeCloseTo(m.farEdge, 9);
    expect(zoomMeldShelf(S, width, full).z).toBeCloseTo(reservedShelf.z, 9);
    expect(zoomMeldShelf(S, width, full).depth).toBeCloseTo(reservedShelf.depth, 9);
    // Grow-only hysteresis covers the own row too.
    const two = riverZoomBlock([7, 6, 6, 6], 0);
    expect(two.ownNear).toBeCloseTo(block.ownNear! + m.pitchZ, 9);
    expect(growZoomBlock(two, block)).toBe(two);
    expect(growZoomBlock(block, two).ownNear).toBeCloseTo(two.ownNear!, 9);
    // The frame pins the block's near edge (plus the shelf's overrun)
    // above the hand on every phone, and the shelf's tiles stay in frame.
    for (const [w, h] of [
      [412, 915],
      [412, 700],
      [360, 640],
    ] as const) {
      const { preset } = riverZoomFrameFor(w, h, 0, shelf.depth, block);
      const p = px(preset, w, h);
      const bandBottom = heldHandTopPx(w, h) - PORTRAIT_BAND_GAP;
      expect(p(...zoomNearPoint(shelf.depth, block.near)).y).toBeLessThanOrEqual(
        bandBottom - ZOOM_NEAR_RIVER_GAP + 0.5,
      );
      const shelfNear = shelf.z + (TILE_H / 2) * shelf.scale;
      expect(p(shelf.right, TILE_D * shelf.scale, shelfNear).x).toBeLessThanOrEqual(w - 2);
      // The shelf's tiles lie ≥ 8 px above the hand's band and ≤ 8 px
      // under the own river's last row (its far edge, on the felt).
      expect(p(0, TILE_D * shelf.scale, shelfNear).y).toBeLessThanOrEqual(bandBottom - 8);
      const rowBottom = p(0, 0, block.ownNear!).y;
      const shelfTop = p(0, TILE_D * shelf.scale, shelf.z - (TILE_H / 2) * shelf.scale).y;
      expect(shelfTop - rowBottom).toBeGreaterThan(0);
      expect(shelfTop - rowBottom).toBeLessThanOrEqual(8);
    }
  });
  test('whole tiles on the meld shelf, turned ones too, stay close under the own river and clear of the hand', () => {
    const width = 2 * 3.42 + 0.3;
    const m = riverMetrics(S);
    for (const [w, h, most] of [
      [320, 568, 11],
      [360, 640, 11],
      [390, 664, 11],
      [412, 700, 11],
      [390, 844, 13],
      [412, 915, 13],
      [430, 932, 13],
    ] as const) {
      for (const own of [4, 12, 18]) {
        const block = fitZoomBlockToShelf(riverZoomBlock([own, 4, 4, 4], 0), width);
        const shelf = zoomMeldShelf(S, width, block);
        const { preset } = riverZoomFrameFor(w, h, 0, shelf.depth, block);
        const p = px(preset, w, h);
        /** Screen top and bottom of a flat tile's whole box. */
        const span = (x: number, z: number, halfX: number, halfZ: number, scale: number) => {
          const ys = [-halfX, halfX].flatMap((dx) =>
            [-halfZ, halfZ].flatMap((dz) =>
              [0, TILE_D].map((y) => p(x + dx * scale, y * scale, z + dz * scale).y),
            ),
          );
          return { top: Math.min(...ys), bottom: Math.max(...ys) };
        };
        const riverRow = Math.ceil(own / 6) - 1;
        const river = span(m.shift, riverZ0(S) + riverRow * m.pitchZ, TILE_W / 2, TILE_H / 2, S);
        const upright = span(shelf.right - 1, shelf.z, TILE_W / 2, TILE_H / 2, shelf.scale);
        const turned = span(shelf.right - 1, shelf.z, TILE_H / 2, TILE_W / 2, shelf.scale);
        const label = `${w}×${h}, ${own} own discards`;
        expect(upright.top - river.bottom, label).toBeGreaterThan(1);
        expect(turned.top - river.bottom, label).toBeLessThanOrEqual(most);
        expect(heldHandTopPx(w, h) - upright.bottom, label).toBeGreaterThanOrEqual(8);
      }
    }
  });
});

describe('short-phone opening-dice step', () => {
  test('the dice band is short on a phone in a browser and tall on the fullscreen phone', () => {
    expect(portraitDiceBandShort(412, 700)).toBe(true);
    expect(portraitDiceBandShort(360, 640)).toBe(true);
    expect(portraitDiceBandShort(412, 915)).toBe(false);
    // The predicate is the band test the dice card uses for its dense layout.
    const band = heldHandTopPx(412, 915) - (PORTRAIT_STRIP_TOP + PORTRAIT_STRIP_H);
    expect(band).toBeGreaterThanOrEqual(PORTRAIT_DICE_REGULAR_H + 16);
    // Large topInset / bottomInset shrinks the available band and flips the predicate.
    expect(portraitDiceBandShort(412, 915, 59, 34)).toBe(true);
    // entryHelpers.web forwards optional topInset to portraitDiceBandShort.
    expect(entryPortraitDiceBandShort?.(412, 915)).toBe(false);
    expect(entryPortraitDiceBandShort?.(412, 915, 80)).toBe(true);
    expect(entryPortraitDiceBandShort?.(1280, 720, 60)).toBeNull();
  });
  test('the dice card + lesson card pair is centred in the band under the strip', () => {
    const strip = PORTRAIT_STRIP_TOP + PORTRAIT_STRIP_H;
    // A phone in a browser: ~120 px of slack splits above the dice card
    // and below the caption instead of piling up under a top-pinned stack.
    const top = portraitDiceLessonTop(412, 700);
    const pair = portraitDiceDenseH(412) + DICE_LESSON_GAP + diceLessonCardH(412);
    const above = top - strip;
    const below = 700 - (top + pair);
    expect(above).toBeGreaterThan(40);
    expect(Math.abs(above - below)).toBeLessThanOrEqual(1);
    // The measured card height replaces the estimate.
    expect(portraitDiceLessonTop(412, 700, 0, portraitDiceDenseH(412) + 20)).toBe(top - 10);
    // A 320×568 phone's band is filled by the pair: the card stays 4 px
    // under the strip (the round-6 pinned-top layout).
    expect(portraitDiceLessonTop(320, 568)).toBe(strip + 4);
    // The device inset moves the strip and the card with it.
    expect(portraitDiceLessonTop(412, 700, 24)).toBe(top + 12);
  });
  test('the parked hand lies wholly below the viewport from the same preset', () => {
    for (const [w, h] of [
      [412, 700],
      [360, 640],
    ] as const) {
      const preset = cameraFor(w, h);
      const parked = heldHandFrameFor(preset, w, h, heldHandParkedBaseline(w, h));
      const held = heldHandFrameFor(preset, w, h);
      // Same plane, same scale and lean — only the baseline moves.
      expect(parked.pxPerUnit).toBeCloseTo(held.pxPerUnit, 6);
      expect(parked.rowPitch).toBeCloseTo(held.rowPitch, 6);
      expect(parked.right).toEqual(held.right);
      // The block's top row's top edge projects below the bottom edge.
      const tile = heldHandTilePx(w, h);
      const blockPx = (2 * TILE_H + portraitMetrics(h).rowGap) * tile;
      expect(heldHandParkedBaseline(w, h) - blockPx).toBeGreaterThanOrEqual(h + 24);
    }
  });
});

describe('portrait result card pin (hud/ResultVeil)', () => {
  test('bottom-pinned where a caption fits above; top-pinned on short, narrow phones', () => {
    // 412×700 phone in a browser: a ~313 px card leaves 363 px above ≥ 298.
    expect(resultPanelPinsTop(412, 700, 313)).toBe(false);
    expect(resultPanelPinsTop(412, 915, 313)).toBe(false);
    // 360×640 budget phone: a 349 px card leaves 267 px < 342 (seven body lines).
    expect(resultPanelPinsTop(360, 640, 349)).toBe(true);
    // Before the card is measured the estimate decides the same way.
    expect(resultPanelPinsTop(360, 640, null)).toBe(true);
    expect(resultPanelPinsTop(412, 700, null)).toBe(false);
    expect(RESULT_PANEL_H_ESTIMATE).toBeGreaterThan(300);
    expect(resultCaptionNeed(360)).toBeGreaterThan(resultCaptionNeed(412));
  });
});
