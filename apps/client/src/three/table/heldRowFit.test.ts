import { emptyState, type Tile, tileId } from '@mahjong/game-logic';
import { Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { describe, expect, test, vi } from 'vitest';
import type { CameraPreset } from '../core/camera';
import { replayCameraFor, replayHeldFrameFor } from '../replay/layout';
import {
  cameraFor,
  HELD_FIT_EDGE_PX,
  heldHandFrameFor,
  heldHandParkedBaseline,
  heldHandTopPx,
  portraitMetrics,
  riverZoomCameraFor,
  ZOOM_BLOCK_RESERVED,
} from './cameraPresets';
import { handHitInset } from './hud/HitTargets';
import {
  computeLayout,
  DRAWN_GAP,
  HAND_PITCH,
  type HeldHandFrame,
  heldRowSplit,
  type TileSlot,
} from './layout';
import {
  projectTileCorners,
  projectTileFaceRect,
  projectTileRect,
  type ScreenRect,
} from './picking';

vi.mock('../../ui/tutorial/TargetRegistry', () => ({
  TutorialTarget: () => null,
}));

const TILES = Array.from(
  { length: 14 },
  (_, i) => ({ kind: 'suit', suit: i < 9 ? 'man' : 'sou', rank: (i % 9) + 1, copy: 0 }) as Tile,
);
const VIEWS = ['table', 'zoom', 'replay'] as const;
type View = (typeof VIEWS)[number];

function viewOf(view: View, w: number, h: number): { preset: CameraPreset; frame: HeldHandFrame } {
  if (view === 'replay')
    return { preset: replayCameraFor(w, h, 0), frame: replayHeldFrameFor(w, h, 0)! };
  const preset =
    view === 'zoom' ? riverZoomCameraFor(w, h, 0, 0, ZOOM_BLOCK_RESERVED, 0) : cameraFor(w, h);
  return { preset, frame: heldHandFrameFor(preset, w, h) };
}

interface Shown {
  slot: TileSlot;
  box: ScreenRect;
  face: ScreenRect;
  /** Where the face's foot begins and ends. */
  foot: [number, number];
}

/** A hand of `count` through the table's own layout, projected as the hit targets are. */
function show(view: View, w: number, h: number, count: number, drawn: boolean): Shown[][] {
  const { preset, frame } = viewOf(view, w, h);
  const camera = new PerspectiveCamera(preset.fov, w / h, 0.1, 200);
  camera.position.set(...preset.position);
  camera.lookAt(...preset.target);
  camera.updateMatrixWorld();
  const hand = TILES.slice(0, count);
  const base = emptyState();
  const slots = computeLayout({ ...base, hands: { ...base.hands, 0: hand } }, 0, {
    sortMode: 'manual',
    manualOrder: hand.map(tileId),
    drawnTileId: drawn ? tileId(hand[count - 1]!) : null,
    reveal: false,
    heldHand: frame,
  })
    .filter((slot): slot is TileSlot => slot?.zone === 'hand' && slot.seat === 0)
    .sort((a, b) => a.index - b.index);
  expect(slots).toHaveLength(count);
  const shown = slots.map((slot) => {
    const matrix = new Matrix4().compose(
      new Vector3(slot.x, slot.y, slot.z),
      new Quaternion(...slot.quat!),
      new Vector3().setScalar(slot.scale ?? 1),
    );
    const corners = projectTileCorners(matrix, camera, w, h)!;
    return {
      slot,
      foot: [corners[1]!.sx, corners[5]!.sx] as [number, number],
      box: projectTileRect(matrix, camera, w, h)!,
      face: projectTileFaceRect(matrix, camera, w, h)!,
    };
  });
  let start = 0;
  return heldRowSplit(count, drawn).map((n) => {
    start += n;
    return shown.slice(start - n, start);
  });
}
const right = (r: ScreenRect) => r.left + r.width;
/** From one tile's face to the next one's, along their feet. */
const between = (row: Shown[]) => row.slice(1).map((tile, i) => tile.foot[0] - row[i]!.foot[1]);

const NARROW = [
  [320, 568],
  [320, 640],
  [320, 900],
  [330, 640],
  [340, 700],
  [349, 640],
  [355, 740],
] as const;
const HANDS = [
  [14, true],
  [14, false],
  [13, false],
  [11, true],
  [8, true],
  [7, true],
] as const;

describe.each(VIEWS)('the held hand on a narrow phone: %s', (view) => {
  test.each(NARROW)('%i×%i shows every tile whole, with room for a touch', (w, h) => {
    for (const [count, drawn] of HANDS) {
      const at = `${count} tiles, ${drawn ? 'drawn' : 'none drawn'}`;
      const rows = show(view, w, h, count, drawn);
      for (const row of rows) {
        const boxes = row.map((tile) => tile.box);
        for (const { box, face } of row) {
          expect(box.left, at).toBeGreaterThanOrEqual(HELD_FIT_EDGE_PX - 0.05);
          expect(right(box), at).toBeLessThanOrEqual(w - HELD_FIT_EDGE_PX + 0.05);
          expect(face.width, at).toBeGreaterThanOrEqual(41);
          // The button is at least 44 px wide; neighbours share what overlaps.
          const width = Math.max(44, box.width);
          const button = { ...box, width, left: box.left - (width - box.width) / 2 };
          const inset = handHitInset(button, box, boxes).split(' ').map(Number.parseFloat);
          const [, r = 0, , l = 0] = inset;
          expect(width - l - r, at).toBeGreaterThanOrEqual(42);
        }
        const gaps = between(row);
        // The drawn tile stands clearly apart, and no faces overlap.
        const apart = drawn && row === rows.at(-1) ? gaps.pop()! : null;
        for (const gap of gaps) expect(gap, at).toBeGreaterThan(0.5);
        if (apart !== null) expect(apart, at).toBeGreaterThan(Math.max(10, 3 * Math.max(...gaps)));
      }
    }
  });

  test('a draw moves nothing in the back row and changes no size', () => {
    const before = show(view, 320, 568, 13, false);
    const after = show(view, 320, 568, 14, true);
    expect(after[0]).toEqual(before[0]);
    const scales = new Set([...before, ...after].flat().map((tile) => tile.slot.scale));
    expect(scales.size).toBe(1);
    expect([...scales][0]).toBeGreaterThan(0.95);
  });

  test('from 360 px up the hand is laid out as before', () => {
    for (const [w, h] of [
      [360, 640],
      [360, 780],
      [390, 844],
      [412, 915],
    ] as const) {
      expect(viewOf(view, w, h).frame.fit).toBeUndefined();
      const front = show(view, w, h, 14, true)[1]!;
      expect(front.every((tile) => tile.slot.scale === undefined)).toBe(true);
      const xs = front.map((tile) => tile.slot.x);
      expect(xs[1]! - xs[0]!).toBeCloseTo(HAND_PITCH, 9);
      expect(xs[6]! - xs[5]!).toBeCloseTo(HAND_PITCH + DRAWN_GAP, 9);
    }
  });
});

test('the hand stays on its line and within its band, wherever that is', () => {
  const [w, h] = [320, 568];
  const [back, front] = show('table', w, h, 14, true) as [Shown[], Shown[]];
  const bottom = Math.max(...front.map(({ face }) => face.top + face.height));
  expect(Math.abs(bottom - (h - portraitMetrics(h).heldBottom))).toBeLessThan(3);
  expect(Math.min(...back.map(({ face }) => face.top))).toBeGreaterThan(heldHandTopPx(w, h) - 3);
  // Parked under the screen for the opening dice, it is the same hand.
  const preset = cameraFor(w, h);
  const parked = heldHandFrameFor(preset, w, h, heldHandParkedBaseline(w, h));
  expect(parked.fit).toEqual(heldHandFrameFor(preset, w, h).fit);
});

test('the fit sets in without a step as the screen narrows', () => {
  const rowAt = (w: number) => {
    const fit = heldHandFrameFor(cameraFor(w, 640), w, 640).fit;
    return fit ?? { scale: 1, gap: HAND_PITCH - 1, drawnGap: DRAWN_GAP };
  };
  for (let w = 320; w < 362; w++) {
    const [a, b] = [rowAt(w), rowAt(w + 1)];
    for (const key of ['scale', 'gap', 'drawnGap'] as const) {
      expect(b[key], `${key} at ${w}`).toBeGreaterThanOrEqual(a[key]);
      expect(b[key] - a[key], `${key} at ${w}`).toBeLessThan(0.02);
    }
  }
});
