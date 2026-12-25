import {
  type GameState,
  type Meld,
  type Seat,
  emptyState,
  startHand,
  tileId,
} from '@mahjong/game-logic';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import type { CameraPreset } from '../core/camera';
import { replayCameraFor, replaySyncTuning } from '../replay/layout';
import { TILE_D, TILE_H, TILE_W } from '../tiles/geometry';
import {
  TABLE_CAMERA,
  type ViewportClass,
  type WideRow,
  cameraFor,
  classifyViewport,
  matchRowFor,
  ownRowGap,
  projectPreset,
} from './cameraPresets';
import { slotQuaternion } from './choreography';
import {
  FAR_SEAT_OUT,
  type LayoutOptions,
  SIDE_SEAT_OUT_DESKTOP,
  SIDE_SEAT_OUT_LOW,
  SIDE_WALL_IN_LOW,
  type TileSlot,
  computeLayout,
  ownRowSpan,
  rowTuningFor,
} from './layout';

const dealt = startHand(emptyState(), 5, 0).state;
const DECK = [...dealt.hands[0], ...dealt.wall];

/** The user, just after a draw, with these many threes and fours laid down. */
function holding(threes: number, fours: number): { state: GameState; drawnTileId: number } {
  let used = 0;
  const take = (n: number) => {
    used += n;
    return DECK.slice(used - n, used);
  };
  const melds: Meld[] = [
    ...Array.from({ length: threes }, () => ({ kind: 'peng' as const, tiles: take(3) })),
    ...Array.from({ length: fours }, () => ({ kind: 'gang-exposed' as const, tiles: take(4) })),
  ].map((m) => ({ ...m, from: 1 as Seat }));
  const hand = take(14 - 3 * melds.length);
  return {
    state: {
      ...dealt,
      hands: { ...dealt.hands, 0: hand },
      melds: { ...dealt.melds, 0: melds },
      wall: DECK.slice(used),
    },
    drawnTileId: tileId(hand.at(-1)!),
  };
}
const CALLS: [number, number][] = [
  [0, 0],
  [1, 0],
  [4, 0],
  [0, 1],
  [0, 2],
  [0, 4],
];

/** Screen x of every corner of the user's tiles, and one tile's width. */
function rowOnScreen(
  cam: CameraPreset,
  w: number,
  h: number,
  held: ReturnType<typeof holding>,
  opts: Partial<LayoutOptions>,
) {
  const slots = computeLayout(held.state, 0, {
    sortMode: 'suit',
    manualOrder: [],
    reveal: false,
    drawnTileId: held.drawnTileId,
    ownMeldsStanding: true,
    ...opts,
  }).filter((s): s is TileSlot => s?.seat === 0 && (s.zone === 'hand' || s.zone === 'meld'));
  const xs = slots.map((s) => {
    const at = new Matrix4().compose(
      new Vector3(s.x, s.y, s.z),
      slotQuaternion(s, new Quaternion()),
      new Vector3(1, 1, 1),
    );
    return [-1, 1].flatMap((x) =>
      [-1, 1].flatMap((y) =>
        [-1, 1].map((z) => {
          const c = new Vector3((x * TILE_W) / 2, (y * TILE_H) / 2, (z * TILE_D) / 2);
          c.applyMatrix4(at);
          return projectPreset(cam, w, h, [c.x, c.y, c.z]).x;
        }),
      ),
    );
  });
  return {
    left: Math.min(...xs.flat()),
    right: Math.max(...xs.flat()),
    tile: Math.min(...xs.map((x) => Math.max(...x) - Math.min(...x))),
  };
}

const matchOptions = (cls: ViewportClass, cam: CameraPreset): Partial<LayoutOptions> => {
  const low = cls === 'phone-landscape';
  const sideWallIn = low ? SIDE_WALL_IN_LOW : 0;
  return {
    sideSeatOut: low ? SIDE_SEAT_OUT_LOW : SIDE_SEAT_OUT_DESKTOP,
    farSeatOut: FAR_SEAT_OUT,
    farMeldsOnRail: low,
    sideMeldsNear: true,
    sideWallIn,
    rows: {
      ...rowTuningFor(cam.position, undefined, sideWallIn),
      ownOverhangGap: ownRowGap(cls),
    },
  };
};

const SIZES: [string, number, number, Pick<WideRow, 'insetLeft' | 'insetRight'>?][] = [
  ['the smallest iPhone sideways', 568, 320],
  ['a small Android phone sideways', 640, 360],
  ['iPhone SE sideways', 667, 375],
  ['iPhone 8 Plus sideways', 736, 414],
  ['a notched iPhone sideways', 844, 390, { insetLeft: 47, insetRight: 47 }],
  ['a wide phone sideways', 915, 412],
  ['iPad mini upright', 768, 1024],
  ['iPad upright', 820, 1180],
  ['a narrow tablet upright', 800, 1280],
  ['iPad sideways', 1024, 768],
  ['a laptop', 1440, 900],
];

describe("the user's whole row stays on screen", () => {
  for (const [name, w, h, insets = {}] of SIZES) {
    const cls = classifyViewport(w, h);
    const wide = cls === 'phone-landscape' ? cls : 'desktop';
    const min = insets.insetLeft ?? 0;
    const max = w - (insets.insetRight ?? 0);
    test(name, () => {
      for (const [threes, fours] of CALLS) {
        const held = holding(threes, fours);
        const melds = held.state.melds[0];
        const match = cameraFor(w, h, 0, { ...matchRowFor(cls, melds), ...insets });
        const replay = replayCameraFor(w, h, 0, { ...ownRowSpan(melds), ...insets });
        for (const [table, cam, opts] of [
          ['match', match, matchOptions(cls, match)],
          ['replay', replay, replaySyncTuning(cls, false)],
        ] as const) {
          const row = rowOnScreen(cam, w, h, held, opts);
          const what = `${table}, ${threes} threes and ${fours} fours`;
          expect(row.left, what).toBeGreaterThanOrEqual(min);
          expect(row.right, what).toBeLessThanOrEqual(max);
          // Before any call, a sideways phone's tiles are as large as ever,
          // and a tablet's about the size they are on a laptop (43 px).
          if (melds.length > 0) continue;
          const preset = rowOnScreen(TABLE_CAMERA[wide], w, h, held, opts).tile;
          expect(row.tile, what).toBeGreaterThanOrEqual(
            cls === 'phone-landscape' ? preset * 0.98 : 41,
          );
        }
      }
    });
  }
  test('the camera holds still while the row fits, and through every draw and discard', () => {
    expect(cameraFor(915, 412, 0, matchRowFor('phone-landscape', []))).toBe(cameraFor(915, 412));
    const cam = cameraFor(667, 375, 0, matchRowFor('phone-landscape', []));
    const wide = cameraFor(915, 412);
    // It only moves sideways: the tiles keep their size and their place above the footer.
    expect(cam.position[0]).toBeGreaterThan(0);
    expect(cam.target[0]).toBe(cam.position[0]);
    expect(cam.position.slice(1)).toEqual(wide.position.slice(1));
  });
  test('an upright tablet sees the side seats too, with the hand at the same height', () => {
    const upright = cameraFor(820, 1180, 0, matchRowFor('desktop', []));
    for (const x of [-11.6, 11.6]) {
      const at = projectPreset(upright, 820, 1180, [x, 0, 0]).x;
      expect(at).toBeGreaterThanOrEqual(0);
      expect(at).toBeLessThanOrEqual(820);
    }
    expect(upright.position[0]).toBeCloseTo(0, 6);
  });
});
