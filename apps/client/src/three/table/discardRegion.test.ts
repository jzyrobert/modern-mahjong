import { emptyState, type GameState, type Seat, startHand } from '@mahjong/game-logic';
import { Quaternion, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { TILE_D, TILE_H, TILE_W } from '../tiles/geometry';
import {
  cameraFor,
  heldHandFrameFor,
  heldHandTopPx,
  PORTRAIT_RIVER_SCALE,
  PORTRAIT_STRIP_H,
  PORTRAIT_STRIP_TOP,
  projectPreset,
  riverZoomBlock,
  riverZoomCameraFor,
  rowOverhangFeltFor,
  sideSeamFeltFor,
} from './cameraPresets';
import { discardBoxCorners, slotQuaternion } from './choreography';
import {
  computeLayout,
  FAR_SEAT_OUT,
  rowTuningFor,
  SIDE_MELD_SCALE_PORTRAIT,
  SIDE_SEAT_OUT_PORTRAIT,
  type TileSlot,
} from './layout';
import { growRect, type ScreenRect } from './picking';

const around = (pts: { x: number; y: number }[]): ScreenRect => {
  const left = Math.min(...pts.map((p) => p.x));
  const top = Math.min(...pts.map((p) => p.y));
  return {
    left,
    top,
    width: Math.max(...pts.map((p) => p.x)) - left,
    height: Math.max(...pts.map((p) => p.y)) - top,
  };
};
const holds = (r: ScreenRect, f: ScreenRect) =>
  f.left >= r.left - 0.01 &&
  f.top >= r.top - 0.01 &&
  f.left + f.width <= r.left + r.width + 0.01 &&
  f.top + f.height <= r.top + r.height + 0.01;

describe('growRect', () => {
  const bounds = { left: 0, top: 80, right: 320, bottom: 300 };
  test('takes the other in, up to the bounds', () => {
    const base = { left: 50, top: 120, width: 200, height: 100 };
    const extra = { left: 60, top: 60, width: 300, height: 100 };
    expect(growRect(base, extra, bounds)).toEqual({ left: 50, top: 80, width: 270, height: 140 });
  });
  test('never shrinks what already lies past the bounds', () => {
    const base = { left: -5, top: 70, width: 330, height: 240 };
    const extra = { left: -20, top: 40, width: 400, height: 400 };
    expect(growRect(base, extra, bounds)).toEqual(base);
  });
});

test('no discards, no box', () => {
  expect(discardBoxCorners([])).toEqual([]);
});

const deal = startHand(emptyState(), 5, 0).state;
describe('every printed face can be pressed, however long the river', () => {
  for (const [w, h] of [
    [320, 568],
    [360, 640],
    [390, 664],
    [412, 700],
    [390, 844],
    [412, 915],
    [480, 960],
  ] as const)
    for (const [topInset, bottomInset] of [
      [0, 0],
      [47, 34],
    ] as const)
      for (const zoomed of [false, true])
        test(`${w}×${h}, insets ${topInset}/${bottomInset}, ${zoomed ? 'zoomed' : 'whole table'}`, () => {
          let past = 0;
          for (const long of [0, 1, 2, 3])
            for (const n of [6, 18, 19, 20, 21, 22]) {
              const pool = [...deal.wall, ...deal.deadWall];
              const counts = [0, 1, 2, 3].map((seat) => (seat === long ? n : Math.min(n, 15)));
              const discards = { ...deal.discards };
              counts.forEach((count, seat) => {
                discards[seat as Seat] = pool.splice(0, count);
              });
              const state: GameState = { ...deal, wall: pool, deadWall: [], discards };
              const rest = cameraFor(w, h, topInset, undefined, bottomInset);
              const preset = zoomed
                ? riverZoomCameraFor(w, h, topInset, 0, riverZoomBlock(counts, 0), bottomInset)
                : rest;
              const layout = computeLayout(state, 0, {
                sortMode: 'suit',
                manualOrder: [],
                drawnTileId: null,
                reveal: false,
                heldHand: heldHandFrameFor(preset, w, h, undefined, bottomInset),
                riverScale: PORTRAIT_RIVER_SCALE,
                sideMeldsNear: true,
                sideMeldScale: SIDE_MELD_SCALE_PORTRAIT,
                sideSeatOut: SIDE_SEAT_OUT_PORTRAIT,
                farSeatOut: FAR_SEAT_OUT,
                rows: rowTuningFor(rest.position, rowOverhangFeltFor(rest, w, h), 0),
                sideSeamCamera: rest.position,
                sideSeamFelt: sideSeamFeltFor(rest, w, h),
              });
              const project = (p: readonly [number, number, number]) =>
                projectPreset(preset, w, h, p);
              const square = around(
                [-7.6, 7.6].flatMap((x) => [-7.6, 7.6].map((z) => project([x, 0.3, z]))),
              );
              const left = Math.max(0, square.left);
              const top = Math.max(0, square.top);
              const river = {
                left,
                top,
                width: Math.min(w, square.left + square.width) - left,
                height: Math.min(h, square.top + square.height) - top,
              };
              const area = growRect(river, around(discardBoxCorners(layout).map(project)), {
                left: 0,
                top: PORTRAIT_STRIP_TOP + PORTRAIT_STRIP_H + topInset,
                right: w,
                bottom: heldHandTopPx(w, h, bottomInset),
              });
              const faces = layout
                .filter((s): s is TileSlot => s?.zone === 'discard')
                .map((s) => {
                  const q = slotQuaternion(s, new Quaternion());
                  const k = (s.scale ?? 1) / 2;
                  return around(
                    [-1, 1].flatMap((a) =>
                      [-1, 1].map((b) => {
                        const v = new Vector3(a * TILE_W * k, b * TILE_H * k, TILE_D * k)
                          .applyQuaternion(q)
                          .add(new Vector3(s.x, s.y, s.z));
                        return project([v.x, v.y, v.z]);
                      }),
                    ),
                  );
                });
              expect(faces).toHaveLength(counts.reduce((a, b) => a + b, 0));
              past += faces.filter((f) => !holds(river, f)).length;
              expect(
                faces.filter((f) => !holds(area, f)),
                `seat ${long}, ${n} discards`,
              ).toEqual([]);
              // It grows neither under the header nor over the hand.
              expect(area.top).toBeGreaterThanOrEqual(
                Math.min(river.top, PORTRAIT_STRIP_TOP + PORTRAIT_STRIP_H + topInset),
              );
              expect(area.top + area.height).toBeLessThanOrEqual(
                Math.max(river.top + river.height, heldHandTopPx(w, h, bottomInset)),
              );
            }
          // The square inside the walls alone would miss some.
          expect(past).toBeGreaterThan(0);
        });
});
