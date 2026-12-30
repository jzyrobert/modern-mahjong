import { emptyState, type GameState, type Seat, startHand, tileId } from '@mahjong/game-logic';
import { Quaternion, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { TILE_D, TILE_H, TILE_W } from '../tiles/geometry';
import {
  cameraFor,
  heldHandFrameFor,
  heldHandTopPx,
  PORTRAIT_RIVER_SCALE,
  PORTRAIT_STRIP_TOP,
  projectPreset,
  rowOverhangFeltFor,
  sideSeamFeltFor,
} from './cameraPresets';
import { slotQuaternion } from './choreography';
import {
  computeLayout,
  FAR_SEAT_OUT,
  rowTuningFor,
  SIDE_MELD_SCALE_PORTRAIT,
  SIDE_SEAT_OUT_PORTRAIT,
  STACKS_PER_WALL,
  type TileSlot,
  wallSlotPosition,
} from './layout';
import {
  padRect,
  type ScreenRect,
  type TileCornerPoint,
  topFaceRect,
  unionRects,
  wallTargetRect,
} from './picking';

const middleOf = (r: ScreenRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
const holds = (r: ScreenRect, p: { x: number; y: number }) =>
  p.x > r.left && p.x < r.left + r.width && p.y > r.top && p.y < r.top + r.height;

const around = (corners: readonly TileCornerPoint[]) =>
  unionRects(corners.map((c) => ({ left: c.sx, top: c.sy, width: 0, height: 0 })))!;
const contains = (r: ScreenRect, f: ScreenRect) =>
  f.left >= r.left - 0.01 &&
  f.top >= r.top - 0.01 &&
  f.left + f.width <= r.left + r.width + 0.01 &&
  f.top + f.height <= r.top + r.height + 0.01;
const coveredBy = (r: ScreenRect, faces: readonly ScreenRect[]) =>
  faces.reduce(
    (sum, f) =>
      sum +
      Math.max(0, Math.min(r.left + r.width, f.left + f.width) - Math.max(r.left, f.left)) *
        Math.max(0, Math.min(r.top + r.height, f.top + f.height) - Math.max(r.top, f.top)),
    0,
  );

describe('wallTargetRect', () => {
  const PHONE = { left: 0, top: 48, right: 320, bottom: 285 };

  test('a tile with no discard near it keeps the centred 44 px box', () => {
    const tile = { left: 100, top: 100, width: 12, height: 14 };
    expect(wallTargetRect(tile, [], PHONE)).toEqual(padRect(tile, 6, 44, 44));
    const far = { left: 200, top: 100, width: 15, height: 12 };
    expect(wallTargetRect(tile, [far], PHONE)).toEqual(padRect(tile, 6, 44, 44));
  });

  test('the last wall tile of a long hand at 320×568 leaves all six discards their taps', () => {
    // Measured in a browser: a hold or a tap on any of these drew a tile.
    const tile = { left: 174.94, top: 101.73, width: 9.84, height: 12.83 };
    const faces = [
      { left: 151.8, top: 109.68, width: 13.1, height: 10.81 },
      { left: 151.65, top: 121.3, width: 13.33, height: 11.19 },
      { left: 165.69, top: 121.3, width: 13.43, height: 11.19 },
      { left: 180.13, top: 117.26, width: 18.19, height: 8.1 },
      { left: 180.39, top: 125.85, width: 18.43, height: 8.31 },
      { left: 165.59, top: 109.68, width: 13.19, height: 10.81 },
    ];
    const centred = padRect(tile, 6, 44, 44);
    expect(faces.filter((f) => holds(centred, middleOf(f)))).toHaveLength(6);
    const box = wallTargetRect(tile, faces, PHONE);
    expect(faces.filter((f) => holds(box, middleOf(f)))).toHaveLength(0);
    expect(box.width).toBeCloseTo(44, 9);
    expect(box.height).toBeCloseTo(44, 9);
    // The whole wall tile still draws.
    expect(box.left).toBeLessThanOrEqual(tile.left + 1e-9);
    expect(box.top).toBeLessThanOrEqual(tile.top + 1e-9);
    expect(box.left + box.width).toBeGreaterThanOrEqual(tile.left + tile.width - 1e-9);
    expect(box.top + box.height).toBeGreaterThanOrEqual(tile.top + tile.height - 1e-9);
  });

  test('a discard behind the wall tile’s side keeps all of its face but what the tile’s top hides', () => {
    // The same hand: with the whole tile inside, the box went on to y 114.6.
    const tile = { left: 174.94, top: 101.73, width: 9.84, height: 12.83 };
    const topFace = { left: 175, top: 103.37, width: 9.72, height: 7.97 };
    const face = { left: 165.59, top: 109.68, width: 13.19, height: 10.81 };
    const beside = { left: 180.13, top: 117.26, width: 18.19, height: 8.1 };
    const whole = wallTargetRect(tile, [face, beside], PHONE);
    const box = wallTargetRect(tile, [face, beside], PHONE, topFace);
    expect(whole.top + whole.height).toBeCloseTo(tile.top + tile.height, 9);
    expect(box.top + box.height).toBeCloseTo(topFace.top + topFace.height, 9);
    expect([box.width, box.height]).toEqual([44, 44]);
    expect(contains(box, topFace)).toBe(true);
    expect(holds(box, middleOf(tile))).toBe(true);

    // A face further down stops the box at its edge, and no sooner.
    const lower = { ...face, top: 112.5 };
    const later = wallTargetRect(tile, [lower, beside], PHONE, topFace);
    expect(coveredBy(later, [lower, beside])).toBe(0);
    expect(later.top + later.height).toBeCloseTo(112.25, 9);
  });

  test('hemmed in on every side, it gives way to the discards and keeps the tile’s middle', () => {
    const tile = { left: 155, top: 150, width: 10, height: 12 };
    const faces = [-1, 0, 1].flatMap((col) =>
      [-1, 0, 1]
        .filter((row) => col !== 0 || row !== 0)
        .map((row) => ({ left: 153 + col * 15, top: 149 + row * 15, width: 14, height: 14 })),
    );
    const box = wallTargetRect(tile, faces, PHONE);
    for (const f of faces) expect(holds(box, middleOf(f))).toBe(false);
    expect(holds(box, middleOf(tile))).toBe(true);
    expect(box.width).toBeLessThan(44);
  });

  test('it moves neither onto the header’s buttons nor onto the hand', () => {
    const tile = { left: 150, top: 60, width: 10, height: 12 };
    const below = [{ left: 148, top: 74, width: 14, height: 12 }];
    const box = wallTargetRect(tile, below, PHONE);
    expect(box.top).toBeGreaterThanOrEqual(48 - 4.0001);
    expect(holds(box, middleOf(below[0]!))).toBe(false);
    const low = { left: 150, top: 262, width: 10, height: 12 };
    const above = [{ left: 148, top: 246, width: 14, height: 12 }];
    const lowBox = wallTargetRect(low, above, PHONE);
    expect(holds(lowBox, middleOf(above[0]!))).toBe(false);
    expect(lowBox.top + lowBox.height).toBeLessThanOrEqual(290.0001);
  });

  // Every place in the wall, with rivers of every length: more than play can bring together.
  const deal = startHand(emptyState(), 5, 0).state;
  const RIVERS = [
    [3, 3, 2, 2],
    [9, 9, 8, 8],
    [17, 17, 15, 20],
    [16, 16, 20, 17],
    [15, 20, 17, 16],
    [22, 17, 14, 17],
    [18, 18, 18, 18],
  ] as const;
  for (const [w, h] of [
    [320, 568],
    [360, 640],
    [390, 664],
    [412, 700],
    [390, 844],
    [412, 915],
    [480, 960],
  ] as const) {
    test(`no discard’s middle draws a tile at ${w}×${h}, wherever the wall stands`, () => {
      const preset = cameraFor(w, h);
      const held = heldHandFrameFor(preset, w, h);
      const bounds = {
        left: 0,
        top: PORTRAIT_STRIP_TOP,
        right: w,
        bottom: heldHandTopPx(w, h),
      };
      const rectOf = (sl: TileSlot, faceOnly: boolean): ScreenRect =>
        around(cornersOf(sl, faceOnly));
      const cornersOf = (sl: TileSlot, faceOnly: boolean): TileCornerPoint[] => {
        const q = slotQuaternion(sl, new Quaternion());
        const k = (sl.scale ?? 1) / 2;
        return [-1, 1].flatMap((a) =>
          [-1, 1].flatMap((b) =>
            (faceOnly ? [1] : [-1, 1]).map((c) => {
              const v = new Vector3(a * TILE_W * k, b * TILE_H * k, c * TILE_D * k)
                .applyQuaternion(q)
                .add(new Vector3(sl.x, sl.y, sl.z));
              const p = projectPreset(preset, w, h, [v.x, v.y, v.z]);
              return { x: v.x, y: v.y, z: v.z, sx: p.x, sy: p.y };
            }),
          ),
        );
      };
      for (const counts of RIVERS) {
        const pool = [...deal.wall, ...deal.deadWall];
        const next = pool.pop()!;
        const discards = { ...deal.discards };
        counts.forEach((n, seat) => {
          discards[seat as Seat] = pool.splice(0, n);
        });
        const state: GameState = { ...deal, wall: [next], deadWall: [], discards };
        const slots = computeLayout(state, 0, {
          sortMode: 'suit',
          manualOrder: [],
          drawnTileId: null,
          reveal: false,
          heldHand: held,
          riverScale: PORTRAIT_RIVER_SCALE,
          sideMeldsNear: true,
          sideMeldScale: SIDE_MELD_SCALE_PORTRAIT,
          sideSeatOut: SIDE_SEAT_OUT_PORTRAIT,
          farSeatOut: FAR_SEAT_OUT,
          rows: rowTuningFor(preset.position, rowOverhangFeltFor(preset, w, h), 0),
          sideSeamCamera: preset.position,
          sideSeamFelt: sideSeamFeltFor(preset, w, h),
        });
        const faces = slots
          .filter((sl): sl is TileSlot => sl?.zone === 'discard')
          .map((sl) => rectOf(sl, true));
        const wallTile = slots[tileId(next)]!;
        for (const wallSeat of [0, 1, 2, 3] as Seat[])
          for (let stack = 0; stack < STACKS_PER_WALL; stack++)
            for (const level of [0, 1] as const) {
              const at = wallSlotPosition({ wallSeat, stack, level, dead: false }, 0);
              const tile = rectOf({ ...wallTile, ...at }, false);
              const topFace = topFaceRect(cornersOf({ ...wallTile, ...at }, false))!;
              const box = wallTargetRect(tile, faces, bounds, topFace);
              const label = `rivers ${counts}, wall ${wallSeat}, stack ${stack}, level ${level}`;
              expect(holds(box, middleOf(tile)), label).toBe(true);
              expect(
                faces.filter((f) => holds(box, middleOf(f))),
                label,
              ).toHaveLength(0);
              expect(box.top, label).toBeGreaterThanOrEqual(bounds.top);
              expect(box.top + box.height, label).toBeLessThanOrEqual(bounds.bottom);
              // Leaving out some of the tile's side never costs a discard more.
              const whole = wallTargetRect(tile, faces, bounds);
              const full = (r: ScreenRect) => Math.min(r.width, r.height) > 43.99;
              if (full(whole)) {
                expect(full(box), label).toBe(true);
                expect(coveredBy(box, faces), label).toBeLessThanOrEqual(
                  coveredBy(whole, faces) + 0.02,
                );
              }
              if (full(box)) expect(contains(box, topFace), label).toBe(true);
              // Only the smallest phone gives up more than a sliver of the 44 px.
              if (w > 320) {
                expect(box.width, label).toBeGreaterThan(43.5);
                expect(box.height, label).toBeGreaterThan(43.5);
              }
            }
      }
    });
  }
});
