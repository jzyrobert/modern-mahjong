import {
  emptyState,
  type GameState,
  type Meld,
  type Seat,
  startHand,
  tileId,
} from '@mahjong/game-logic';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import type { CameraPreset } from '../core/camera';
import { TILE_D, TILE_H, TILE_W } from '../tiles/geometry';
import {
  cameraFor,
  fitZoomBlockToShelf,
  growZoomBlock,
  heldHandFrameFor,
  heldHandTopPx,
  PORTRAIT_APRON_MIN,
  PORTRAIT_RIVER_SCALE,
  projectPreset,
  riverZoomBlock,
  riverZoomFrameFor,
  rowOverhangFeltFor,
  sideSeamFeltFor,
  TABLE_CAMERA,
  ZOOM_HEADER_BOTTOM,
  zoomBlockForHand,
} from './cameraPresets';
import { slotQuaternion } from './choreography';
import {
  CHIP_FRONT_GAP,
  CHIP_HEEL_OVERLAP,
  CHIP_RAIL_SPOT,
  computeLayout,
  DEAD_WALL_OFFSET,
  DRAWN_GAP,
  dealerChipLocal,
  FAR_SEAT_OUT,
  FELT_HALF,
  FLAT_Y,
  fullWallLayout,
  HAND_PITCH,
  HAND_TILT,
  HAND_Z,
  HELD_ROW_UNITS,
  heldHandSlots,
  heldRowSplit,
  KONG_TOP_STEP_HELD,
  type LayoutOptions,
  layoutMeld,
  layoutMeldStanding,
  MELD_GAP,
  MELD_Z,
  meldsRowWidth,
  OPP_TILT,
  OWN_HAND_Z,
  OWN_MELD_RIGHT,
  OWN_MELD_SCALE_HELD,
  OWN_MELD_Z_HELD,
  OWN_ROW_OVERHANG_FELT,
  OWN_ROW_OVERHANG_GAP,
  orderOwnHand,
  ownChipOnRail,
  quatFromBasis,
  RAIL_MELD_Z,
  RAIL_TOP,
  RAIL_WIDTH,
  RIVER_COLS,
  RIVER_LAST_ROW_MAX,
  RIVER_NEAR_EDGE,
  RIVER_ROWS,
  ROW_END_LIMIT,
  ROW_OVERHANG_FELT,
  ROW_OVERHANG_GAP,
  type RowTuning,
  relOf,
  riverLastRowFit,
  riverMetrics,
  riverZ0,
  rowLeftLimit,
  rowTuningFor,
  SHELF_GAP,
  SHELF_MARGIN,
  SHELF_MIN_SCALE,
  SIDE_MELD_GAP_BEHIND,
  SIDE_MELD_RACK_FELT,
  SIDE_MELD_SCALE_PORTRAIT,
  SIDE_SEAT_OUT_DESKTOP,
  SIDE_SEAT_OUT_LOW,
  SIDE_SEAT_OUT_PORTRAIT,
  SIDE_WALL_IN_LOW,
  STACKS_PER_WALL,
  STAND_Y,
  sideMeldGapFor,
  type TileSlot,
  tileSheetLayout,
  toLocal,
  toWorld,
  WALL_ACROSS_HALF,
  WALL_ALONG_HALF,
  WALL_D,
  WALL_END,
  WALL_OVERHANG_INNER,
  WALL_OVERHANG_OUTER,
  WALL_PITCH,
  WALL_STAGGER,
  WALL_YAW,
  WALL_YAW_LIFT,
  wallInnerFaceAt,
  wallRunPoint,
  wallSlotPosition,
  wallSlotRefs,
  yawOf,
  ZOOM_BLOCK_PAD,
  zoomMeldShelf,
} from './layout';
import { RAIL_CHAMFER } from './rail';

function dealt(seed = 5, dealer: Seat = 0): GameState {
  return startHand(emptyState(), seed, dealer).state;
}

const OPTS = { sortMode: 'suit' as const, manualOrder: [], drawnTileId: null, reveal: false };
/** Held-hand frame (phone portrait) shared by the tests below. */
const FRAME = {
  origin: [0, 40, 25] as [number, number, number],
  right: [1, 0, 0] as [number, number, number],
  up: [0, 0.3, -0.954] as [number, number, number],
  forward: [0, 0.954, 0.3] as [number, number, number],
  lean: 0.2,
  pxPerUnit: 48,
  rowPitch: TILE_H + 0.34,
};

type Poly = [number, number][];
/**
 * Felt footprint (four corners, world x / z) of a tile centred at
 * (cx, cz) with half-extents `hx` along its local x and `hz` along its
 * local z, turned by the slot's world yaw — the same
 * `setFromAxisAngle(Y, yaw)` the scene applies, which maps local +x to
 * (cos yaw, −sin yaw).
 */
function footprint(cx: number, cz: number, hx: number, hz: number, yaw: number): Poly {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const corners: Poly = [
    [-hx, -hz],
    [hx, -hz],
    [hx, hz],
    [-hx, hz],
  ];
  return corners.map(([a, b]) => [cx + a * c + b * s, cz - a * s + b * c]);
}
/** Footprint of a laid-out tile (flat tiles by W × H, standing ones by W × D at the base). */
function slotFootprint(sl: TileSlot): Poly {
  const k = sl.scale ?? 1;
  const hz = sl.base === 'standing' ? TILE_D / 2 : (TILE_H / 2) * k;
  return footprint(sl.x, sl.z, (TILE_W / 2) * k, hz, sl.yaw);
}
/** Footprint of a wall stack (level 0) from `wallSlotPosition`. */
function stackFootprint(p: { x: number; z: number; yaw: number }): Poly {
  return footprint(p.x, p.z, TILE_W / 2, TILE_H / 2, p.yaw);
}
/**
 * Separating-axis gap between two convex footprints: the widest gap
 * along any edge normal of either (negative → they overlap). A lower
 * bound on the true distance, exact whenever an edge separates them.
 */
function separation(a: Poly, b: Poly): number {
  let best = Number.NEGATIVE_INFINITY;
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      const len = Math.hypot(q[1] - p[1], q[0] - p[0]);
      const ux = (q[1] - p[1]) / len;
      const uz = -(q[0] - p[0]) / len;
      const proj = (P: Poly) => P.map(([x, z]) => x * ux + z * uz);
      const pa = proj(a);
      const pb = proj(b);
      best = Math.max(best, Math.min(...pb) - Math.max(...pa), Math.min(...pa) - Math.max(...pb));
    }
  }
  return best;
}
/** Every stack of a full ring (17 × 4, bottom level) from seat `me`. */
function fullRing(me: Seat): { x: number; z: number; yaw: number; rel: number }[] {
  const out: { x: number; z: number; yaw: number; rel: number }[] = [];
  for (const wallSeat of [0, 1, 2, 3] as Seat[])
    for (let stack = 0; stack < STACKS_PER_WALL; stack++)
      out.push(wallSlotPosition({ wallSeat, stack, level: 0, dead: false }, me));
  return out;
}
const TIP_DX = ((STACKS_PER_WALL - 1) / 2) * WALL_PITCH;

describe('toWorld / relOf', () => {
  test('rotates seat-local coordinates counter-clockwise per seat', () => {
    expect(toWorld(0, 1, 2)).toEqual([1, 2]);
    // The right seat's "toward me" (+z local) points +x in the world.
    expect(toWorld(1, 0, 5)).toEqual([5, -0]);
    expect(toWorld(2, 1, 2)).toEqual([-1, -2]);
    expect(toWorld(3, 0, 5)).toEqual([-5, 0]);
  });
  test('relOf mirrors seatPlacement order (next seat sits to the right)', () => {
    expect(relOf(1, 0)).toBe(1);
    expect(relOf(2, 0)).toBe(2);
    expect(relOf(3, 0)).toBe(3);
    expect(relOf(0, 3)).toBe(1);
  });
});

describe('wallSlotRefs', () => {
  test('live k=0 is the stack left of the break, top tile first', () => {
    const { live } = wallSlotRefs(0, 7, 122, 14);
    // break wall = (0 + 6) % 4 = 2, break stack = 17 - 7 = 10 → live starts at 9.
    expect(live[0]).toEqual({ wallSeat: 2, stack: 9, level: 1, dead: false });
    expect(live[1]).toEqual({ wallSeat: 2, stack: 9, level: 0, dead: false });
    expect(live[2]).toEqual({ wallSeat: 2, stack: 8, level: 1, dead: false });
  });
  test('dead wall is the 7 stacks right of the break; index 0 is the break end', () => {
    const { dead } = wallSlotRefs(0, 7, 122, 14);
    expect(dead).toHaveLength(14);
    expect(dead.every((d) => d.dead)).toBe(true);
    // Break end: stack 10 on the break wall (seat 2), right across the
    // gap from live k = 0 (stack 9); the far end is stack 16.
    expect(dead[0]).toEqual({ wallSeat: 2, stack: 10, level: 1, dead: true });
    expect(dead[1]).toEqual({ wallSeat: 2, stack: 10, level: 0, dead: true });
    expect(dead[13]).toEqual({ wallSeat: 2, stack: 16, level: 0, dead: true });
  });
  test('deadWall[0] is deck-adjacent to the first live draw (engine order → break end)', () => {
    // Engine: `deadWall = wall.splice(len − 14, 14)`, `wall.pop()` draws
    // — so deadWall[0] and the first drawn tile were neighbours in the
    // deck. Physically they must be neighbours across the break gap.
    for (const dealer of [0, 1, 2, 3] as const) {
      for (let n = 2; n <= 12; n++) {
        const { live, dead } = wallSlotRefs(dealer, n, 122, 14);
        const l0 = live[0]!;
        const d0 = dead[0]!;
        expect(d0.level).toBe(1);
        const adjacent =
          (d0.wallSeat === l0.wallSeat && d0.stack === l0.stack + 1) ||
          (d0.stack === 0 && l0.stack === 16 && d0.wallSeat !== l0.wallSeat);
        expect(adjacent).toBe(true);
      }
    }
  });
  test('wraps onto the next seat when the dead wall overruns the corner', () => {
    const { dead } = wallSlotRefs(0, 3, 122, 14);
    // break stack 14 → dead stacks 14,15,16 on seat 2 then 0..3 on seat 3.
    const seats = new Set(dead.map((d) => d.wallSeat));
    expect(seats).toEqual(new Set([2, 3]));
    expect(dead[0]!.wallSeat).toBe(2);
    expect(dead[0]!.stack).toBe(14);
    expect(dead[13]!.wallSeat).toBe(3);
    expect(dead[13]!.stack).toBe(3);
  });
  test('live wall wraps onto the previous seat and never overlaps the dead wall', () => {
    const { live, dead } = wallSlotRefs(1, 12, 122, 14);
    const key = (r: { wallSeat: number; stack: number; level: number }) =>
      `${r.wallSeat}:${r.stack}:${r.level}`;
    const all = new Set([...live, ...dead].map(key));
    expect(all.size).toBe(136);
    expect(live.filter((r) => r.stack === 0).length).toBeGreaterThan(0);
  });
  test('covers all 136 physical slots exactly once for every break', () => {
    for (let n = 2; n <= 12; n++) {
      for (const dealer of [0, 1, 2, 3] as Seat[]) {
        const { live, dead } = wallSlotRefs(dealer, n, 122, 14);
        const all = new Set([...live, ...dead].map((r) => `${r.wallSeat}:${r.stack}:${r.level}`));
        expect(all.size).toBe(136);
        expect(live.length + dead.length).toBe(136);
      }
    }
  });
  test('falls back to a default break when the roll is missing', () => {
    const a = wallSlotRefs(0, undefined, 100, 14);
    const b = wallSlotRefs(0, 7, 100, 14);
    expect(a).toEqual(b);
  });
});

describe('wallSlotPosition', () => {
  test('stacks sit two-high on the near wall for the viewer', () => {
    const bottom = wallSlotPosition({ wallSeat: 0, stack: 8, level: 0, dead: false }, 0);
    const top = wallSlotPosition({ wallSeat: 0, stack: 8, level: 1, dead: false }, 0);
    expect(bottom.z).toBeGreaterThan(8);
    expect(top.y - bottom.y).toBeCloseTo(TILE_D);
    expect(bottom.rel).toBe(0);
  });
  test('dead stacks keep their slot along the row and step toward the rail', () => {
    const live = wallSlotPosition({ wallSeat: 0, stack: 8, level: 0, dead: false }, 0);
    const dead = wallSlotPosition({ wallSeat: 0, stack: 8, level: 0, dead: true }, 0);
    expect(dead.x - live.x).toBeCloseTo(0);
    expect(dead.z - live.z).toBeCloseTo(DEAD_WALL_OFFSET);
    expect(DEAD_WALL_OFFSET).toBe(0);
    // The step is along the owner's outward axis on every wall.
    const right = wallSlotPosition({ wallSeat: 1, stack: 3, level: 0, dead: true }, 0);
    const rightLive = wallSlotPosition({ wallSeat: 1, stack: 3, level: 0, dead: false }, 0);
    expect(right.x - rightLive.x).toBeCloseTo(DEAD_WALL_OFFSET);
    expect(right.z).toBeCloseTo(rightLive.z);
  });
  test('the dead wall wraps onto the next seat when the break is near the right end', () => {
    // Dealer 0, roll 4: break wall 3, dead = left wall 13..16 + near wall 0..2.
    const { dead } = wallSlotRefs(0, 4, 122, 14);
    expect(dead.filter((d) => d.wallSeat === 3)).toHaveLength(8);
    expect(dead.filter((d) => d.wallSeat === 0)).toHaveLength(6);
  });
  test('no two wall stacks intersect for any dealer + break position', () => {
    for (const dealer of [0, 1, 2, 3] as const) {
      for (let n = 2; n <= 12; n++) {
        const { live, dead } = wallSlotRefs(dealer, n, 122, 14);
        const polys = [...live, ...dead]
          .filter((r) => r.level === 0)
          .map((r) => stackFootprint(wallSlotPosition(r, 0)));
        for (let i = 0; i < polys.length; i++) {
          for (let j = i + 1; j < polys.length; j++) {
            expect(
              separation(polys[i]!, polys[j]!),
              `dealer ${dealer} roll ${n}: stacks ${i} and ${j} intersect`,
            ).toBeGreaterThanOrEqual(-1e-9);
          }
        }
      }
    }
  });
  test('the four walls form a pinwheel: the near wall overhangs on the user’s right', () => {
    // Near wall's right end vs. right wall's near end.
    const nearEnd = wallSlotPosition(
      { wallSeat: 0, stack: STACKS_PER_WALL - 1, level: 0, dead: true },
      0,
    );
    const rightNear = wallSlotPosition({ wallSeat: 1, stack: 0, level: 0, dead: false }, 0);
    // Right wall tiles occupy z ≤ rightNear.z + TILE_W/2; near wall tiles
    // occupy z ≥ nearEnd.z − TILE_H/2 — a clear gap, not a graze.
    expect(nearEnd.z - TILE_H / 2 - (rightNear.z + TILE_W / 2)).toBeGreaterThan(1);
    // The overhanging end passes the right wall's inner face by the
    // stagger and stays well inside the felt (`WALL_END`).
    expect(nearEnd.x + WALL_ALONG_HALF).toBeCloseTo(WALL_END, 9);
    expect(WALL_END).toBeGreaterThan(WALL_D - TILE_H / 2 + WALL_STAGGER);
    expect(WALL_END).toBeLessThan(FELT_HALF - TILE_H / 2);
    // The retreated (left) end stops short of the left wall's inner face.
    const nearLeft = wallSlotPosition({ wallSeat: 0, stack: 0, level: 0, dead: false }, 0);
    expect(nearLeft.x - WALL_ALONG_HALF).toBeGreaterThan(-(WALL_D - TILE_H / 2) + 1);
    // The automatic-table look: about two stacks of stagger.
    expect(WALL_STAGGER).toBeGreaterThanOrEqual(1.5);
    expect(WALL_STAGGER).toBeLessThanOrEqual(2.5);
  });
  test('the pinwheel is rotationally symmetric: every wall is the near wall turned 90°·rel', () => {
    for (const me of [0, 1, 2, 3] as Seat[]) {
      for (const wallSeat of [0, 1, 2, 3] as Seat[]) {
        const rel = relOf(wallSeat, me);
        for (const stack of [0, 8, STACKS_PER_WALL - 1]) {
          const p = wallSlotPosition({ wallSeat, stack, level: 0, dead: false }, me);
          const near = wallSlotPosition({ wallSeat: me, stack, level: 0, dead: false }, me);
          const [x, z] = toWorld(rel, near.x, near.z);
          expect(p.x).toBeCloseTo(x, 9);
          expect(p.z).toBeCloseTo(z, 9);
          expect(p.rel).toBe(rel);
          // In its owner's frame every wall is the same staggered, yawed run.
          const [lx, lz] = toLocal(rel, p.x, p.z);
          const [rx, rz] = wallRunPoint((stack - 8) * WALL_PITCH);
          expect(lx).toBeCloseTo(rx, 9);
          expect(lz).toBeCloseTo(rz, 9);
          expect(p.yaw).toBeCloseTo(yawOf(rel) - WALL_YAW, 9);
        }
      }
    }
  });
  test('no stack ever reaches a perpendicular wall, for every dealer / break, from every seat', () => {
    // Stacks on different walls clear each other by a whole tile: the
    // overhanging end passes in *front* of the neighbour's retreated
    // end (its yaw swinging it further out), never through it, and the
    // retreated end stops short of the wall it runs toward.
    const inner = WALL_D - TILE_H / 2;
    const outer = WALL_D + TILE_H / 2;
    let minGap = Number.POSITIVE_INFINITY;
    for (const me of [0, 1, 2, 3] as Seat[]) {
      for (const dealer of [0, 1, 2, 3] as Seat[]) {
        for (let n = 2; n <= 12; n++) {
          const { live, dead } = wallSlotRefs(dealer, n, 122, 14);
          const stacks = [...live, ...dead].filter((r) => r.level === 0);
          const placed = stacks.map((r) => wallSlotPosition(r, me));
          for (const [i, ref] of stacks.entries()) {
            const p = placed[i]!;
            const [lx] = toLocal(p.rel, p.x, p.z);
            // Retreated end: a whole tile short of the left neighbour's inner face.
            expect(lx - WALL_ALONG_HALF).toBeGreaterThan(-inner + 1);
            // Overhanging end: the last stack is entirely past the right
            // neighbour's outer face, never sitting on its footprint.
            if (ref.stack === STACKS_PER_WALL - 1)
              expect(lx - WALL_ALONG_HALF).toBeGreaterThan(outer);
            expect(lx + WALL_ALONG_HALF).toBeLessThanOrEqual(WALL_END + 1e-9);
          }
          // Pairwise clearance from one seat only: the other seats' rings
          // are pure rotations (the symmetry test above).
          if (me !== 0) continue;
          const polys = placed.map(stackFootprint);
          for (let i = 0; i < polys.length; i++) {
            for (let j = i + 1; j < polys.length; j++) {
              if (placed[i]!.rel === placed[j]!.rel) continue;
              const gap = separation(polys[i]!, polys[j]!);
              minGap = Math.min(minGap, gap);
              expect(
                gap,
                `me ${me} dealer ${dealer} roll ${n}: walls ${placed[i]!.rel}/${placed[j]!.rel} touch`,
              ).toBeGreaterThan(1);
            }
          }
        }
      }
    }
    // Yawed pinwheel: a wall's tip swings out (toward its owner) while
    // the neighbour's retreated end swings in, so the corner gap grows
    // — 1.38 straight, ≈ 1.69 yawed.
    expect(minGap).toBeGreaterThan(1.6);
    expect(minGap).toBeLessThan(1.8);
  });
  test('every wall stack stays on the felt with a rail margin (overhang included)', () => {
    for (const me of [0, 1, 2, 3] as Seat[]) {
      const { live, dead } = wallSlotRefs(0, 7, 122, 14);
      for (const ref of [...live, ...dead]) {
        for (const [x, z] of stackFootprint(wallSlotPosition(ref, me))) {
          expect(Math.abs(x)).toBeLessThan(FELT_HALF - 0.5);
          expect(Math.abs(z)).toBeLessThan(FELT_HALF - 0.5);
        }
      }
    }
  });
  test('the live wall drains leftward from the break and enters each new wall at its overhanging end', () => {
    for (const dealer of [0, 1, 2, 3] as Seat[]) {
      for (let n = 2; n <= 12; n++) {
        const { live } = wallSlotRefs(dealer, n, 122, 14);
        for (let k = 1; k < live.length; k++) {
          const a = live[k - 1]!;
          const b = live[k]!;
          if (a.wallSeat === b.wallSeat) expect(b.stack).toBeLessThanOrEqual(a.stack);
          // A wrap lands on the previous seat's rightmost (overhanging) stack.
          else expect(b.stack).toBe(STACKS_PER_WALL - 1);
        }
      }
    }
  });
});

describe('layoutMeld', () => {
  const t = (rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9, copy: 0 | 1 | 2 | 3 = 0) =>
    ({ kind: 'suit', suit: 'pin', rank, copy }) as const;
  test('peng from the next seat rotates the right-hand tile', () => {
    const m = layoutMeld({ kind: 'peng', tiles: [t(5), t(5, 1), t(5, 2)], from: 1 }, 0);
    expect(m.tiles.map((x) => x.rotated)).toEqual([false, false, true]);
    expect(m.width).toBeCloseTo(TILE_W * 2 + TILE_H + 2 * 0.03);
  });
  test('chi from the previous seat rotates the left-hand tile', () => {
    const m = layoutMeld({ kind: 'chi', tiles: [t(3), t(4), t(5)], from: 3 }, 0);
    expect(m.tiles.map((x) => x.rotated)).toEqual([true, false, false]);
  });
  test('across-seat claim rotates the middle tile', () => {
    const m = layoutMeld({ kind: 'peng', tiles: [t(3), t(3, 1), t(3, 2)], from: 2 }, 0);
    expect(m.tiles.map((x) => x.rotated)).toEqual([false, true, false]);
  });
  test('gang stacks the 4th tile on the claimed tile', () => {
    const m = layoutMeld(
      { kind: 'gang-exposed', tiles: [t(7), t(7, 1), t(7, 2), t(7, 3)], from: 2 },
      0,
    );
    expect(m.tiles).toHaveLength(4);
    const stacked = m.tiles[3]!;
    expect(stacked.stacked).toBe(true);
    expect(stacked.dx).toBeCloseTo(m.tiles[1]!.dx);
    expect(stacked.rotated).toBe(true);
  });
  test('concealed gang lies face down with the 4th on the middle', () => {
    const m = layoutMeld({ kind: 'gang-concealed', tiles: [t(1), t(1, 1), t(1, 2), t(1, 3)] }, 0);
    expect(m.tiles.every((x) => x.faceDown)).toBe(true);
    expect(m.tiles[3]!.dx).toBeCloseTo(m.tiles[1]!.dx);
    expect(m.tiles.some((x) => x.rotated)).toBe(false);
  });
});

describe('orderOwnHand', () => {
  test('keeps the drawn tile at the right end regardless of sort', () => {
    const st = dealt();
    const hand = st.hands[0];
    const drawn = hand[3]!;
    const ordered = orderOwnHand(hand, {
      sortMode: 'suit',
      manualOrder: [],
      drawnTileId: tileId(drawn),
    });
    expect(ordered).toHaveLength(hand.length);
    expect(tileId(ordered[ordered.length - 1]!)).toBe(tileId(drawn));
  });
  test('manual mode honours the stored order', () => {
    const st = dealt();
    const hand = st.hands[0];
    const rev = [...hand].reverse().map(tileId);
    const ordered = orderOwnHand(hand, { sortMode: 'manual', manualOrder: rev, drawnTileId: null });
    expect(ordered.map(tileId)).toEqual(rev);
  });
});

describe('computeLayout', () => {
  test('places every tile in the state exactly once', () => {
    const st = dealt();
    const layout = computeLayout(st, 0, OPTS);
    const placed = layout.filter((s) => s !== null);
    const total =
      st.wall.length +
      st.deadWall.length +
      [0, 1, 2, 3].reduce(
        (acc, s) =>
          acc +
          st.hands[s as Seat].length +
          st.discards[s as Seat].length +
          st.melds[s as Seat].reduce((a, m) => a + m.tiles.length, 0),
        0,
      );
    expect(placed).toHaveLength(total);
    expect(total).toBe(136);
    // Every entry sits at its own id.
    layout.forEach((s, i) => {
      if (s) expect(s.id).toBe(i);
    });
  });
  test('mid-game: every tile placed once; visible wall stacks = live + dead wall', () => {
    // Hands, melds, rivers, a drawn-down live wall and a gang-shortened
    // dead wall — the shape the "tile count" complaint was about: what
    // stands in the walls must be exactly `wall.length + deadWall.length`,
    // no tile placed twice, none dropped.
    const s = dealt();
    const wall = s.wall.slice(0, -30);
    const drawn = s.wall.slice(-30);
    const deadTaken = s.deadWall[0]!;
    const st: GameState = {
      ...s,
      wall,
      deadWall: s.deadWall.slice(1),
      hands: {
        0: [...s.hands[0].slice(4), deadTaken],
        1: s.hands[1].slice(3),
        2: s.hands[2].slice(0, 11),
        3: s.hands[3],
      },
      melds: {
        0: [{ kind: 'gang-promoted', tiles: s.hands[0].slice(0, 4), from: 1 }],
        1: [{ kind: 'chi', tiles: s.hands[1].slice(0, 3), from: 0 }],
        2: [],
        3: [],
      },
      discards: {
        0: drawn.slice(0, 8),
        1: drawn.slice(8, 16),
        2: [...drawn.slice(16, 23), ...s.hands[2].slice(11)],
        3: drawn.slice(23, 30),
      },
    } as GameState;
    for (const opts of [OPTS, { ...OPTS, ownMeldsStanding: true }]) {
      const layout = computeLayout(st, 0, opts);
      const placed = layout.filter((sl) => sl !== null);
      expect(placed).toHaveLength(136);
      expect(new Set(placed.map((sl) => sl!.id)).size).toBe(136);
      const walls = placed.filter((sl) => sl!.zone === 'wall' || sl!.zone === 'deadWall');
      expect(walls).toHaveLength(st.wall.length + st.deadWall.length);
      expect(placed.filter((sl) => sl!.zone === 'deadWall')).toHaveLength(st.deadWall.length);
      expect(placed.filter((sl) => sl!.zone === 'wall')).toHaveLength(st.wall.length);
      expect(placed.filter((sl) => sl!.zone === 'meld')).toHaveLength(7);
      expect(placed.filter((sl) => sl!.zone === 'discard')).toHaveLength(32);
    }
  });
  test("ownMeldsStanding stands the user's melds in the hand row as aligned rows", () => {
    const s = dealt();
    const st: GameState = {
      ...s,
      hands: { ...s.hands, 0: s.hands[0].slice(7) },
      melds: {
        ...s.melds,
        // Peng from the seat across (claimed tile in the middle) and a
        // concealed gang (backs, no claimed tile). The layout keys on
        // tile ids, so any four distinct tiles stand in for the gang.
        0: [
          { kind: 'peng', tiles: s.hands[0].slice(0, 3), from: 2 },
          { kind: 'gang-concealed', tiles: s.hands[0].slice(3, 7) },
        ],
      },
    } as GameState;
    const flat = computeLayout(st, 0, OPTS).filter((sl) => sl?.zone === 'meld' && sl.seat === 0);
    const up = computeLayout(st, 0, { ...OPTS, ownMeldsStanding: true }).filter(
      (sl) => sl?.zone === 'meld' && sl.seat === 0,
    );
    expect(flat.some((sl) => sl!.base === 'flatUp')).toBe(true);
    expect(up.length).toBeGreaterThan(0);
    const hand = computeLayout(st, 0, { ...OPTS, ownMeldsStanding: true }).filter(
      (sl) => sl?.zone === 'hand',
    );
    const handRight = Math.max(...hand.map((sl) => sl!.x));
    for (const sl of up) {
      expect(sl!.base).toBe('standing');
      expect(sl!.y).toBeCloseTo(STAND_Y, 6);
      expect(sl!.tilt).toBeCloseTo(HAND_TILT, 6);
      // Same yaw as the hand: no tile turned sideways.
      expect(sl!.yaw).toBeCloseTo(0, 6);
      // To the right of the hand, on the hand's own line: no tile — the
      // claimed one included — steps out of the row (round-4: under the
      // desktop camera a stepped tile read as misplaced).
      expect(sl!.x).toBeGreaterThan(handRight + TILE_W / 2);
      expect(sl!.z).toBeCloseTo(OWN_HAND_Z, 6);
    }
    // Each meld is one row at HAND_PITCH, in the meld's own tile order.
    const peng = up.filter((sl) => sl!.index < 4).sort((a, b) => a!.index - b!.index);
    expect(peng.map((sl) => sl!.id)).toEqual(s.hands[0].slice(0, 3).map((t) => tileId(t)));
    for (let i = 1; i < peng.length; i++)
      expect(peng[i]!.x - peng[i - 1]!.x).toBeCloseTo(HAND_PITCH, 6);
    // The concealed gang shows its owner the tile between two backs.
    const gang = up.filter((sl) => sl!.index >= 4).sort((a, b) => a!.index - b!.index);
    expect(gang.map((sl) => sl!.back)).toEqual([true, false, false, true]);
    // Row stays inside the felt.
    for (const sl of [...hand, ...up]) expect(Math.abs(sl!.x) + TILE_W / 2).toBeLessThan(FELT_HALF);
    // The flat layout is what the held (portrait) hand still gets.
    const held = computeLayout(st, 0, {
      ...OPTS,
      ownMeldsStanding: true,
      heldHand: FRAME,
    }).filter((sl) => sl?.zone === 'meld' && sl.seat === 0);
    expect(held.every((sl) => sl!.base === 'flatUp' || sl!.base === 'flatDown')).toBe(true);
  });
  test('layoutMeldStanding: one tile per pitch in meld order, whichever seat fed it', () => {
    const s = dealt();
    const tiles = s.hands[0].slice(0, 4);
    const fromPrev = layoutMeldStanding({ kind: 'gang-exposed', tiles, from: 3 });
    expect(fromPrev.width).toBeCloseTo(4 * HAND_PITCH - (HAND_PITCH - TILE_W), 6);
    expect(fromPrev.tiles.map((t) => t.tile)).toEqual(tiles);
    for (let i = 1; i < 4; i++)
      expect(fromPrev.tiles[i]!.dx - fromPrev.tiles[i - 1]!.dx).toBeCloseTo(HAND_PITCH, 6);
    // A chi from the seat before (the only chi source) lays out exactly
    // like a peng from the seat after: the feeder leaves no mark.
    const chi = layoutMeldStanding({ kind: 'chi', tiles: tiles.slice(0, 3), from: 3 });
    const peng = layoutMeldStanding({ kind: 'peng', tiles: tiles.slice(0, 3), from: 1 });
    expect(chi.tiles.map((t) => t.dx)).toEqual(peng.tiles.map((t) => t.dx));
    expect(chi.tiles.every((t) => !t.faceDown)).toBe(true);
    const own = layoutMeldStanding({ kind: 'gang-concealed', tiles });
    expect(own.tiles.every((t) => t.faceDown)).toBe(true);
  });
  test('a concealed gang stays hidden from everyone but its owner until the hand is over', () => {
    const s = dealt();
    const st = {
      ...s,
      hands: Object.fromEntries(
        ([0, 1, 2, 3] as Seat[]).map((seat) => [seat, s.hands[seat].slice(4)]),
      ),
      melds: Object.fromEntries(
        ([0, 1, 2, 3] as Seat[]).map((seat) => [
          seat,
          [{ kind: 'gang-concealed', tiles: s.hands[seat].slice(0, 4) }],
        ]),
      ),
    } as unknown as GameState;
    /** Which of each seat's four gang tiles show their faces, in meld order. */
    const facesShown = (me: Seat, opts: Partial<LayoutOptions>) => {
      const layout = computeLayout(st, me, { ...OPTS, ...opts });
      return ([0, 1, 2, 3] as Seat[]).map((seat) =>
        st.melds[seat][0]!.tiles.map((t) => {
          const slot = layout[tileId(t)]!;
          expect(slot.zone).toBe('meld');
          expect(slot.base === 'flatDown').toBe(slot.back && slot.base !== 'standing');
          return !slot.back;
        }),
      );
    };
    const none = [false, false, false, false];
    const all = [true, true, true, true];
    const top = [false, false, false, true];
    const middle = [false, true, true, false];
    for (const [table, own] of [
      [{}, top],
      [{ heldHand: FRAME }, top],
      [{ heldHand: FRAME, heldMeldsShelf: true }, top],
      [{ ownMeldsStanding: true }, middle],
      [{ ownMeldsStanding: true, farMeldsOnRail: true, sideMeldsNear: true }, middle],
    ] as const) {
      expect(facesShown(0, table)).toEqual([own, none, none, none]);
      expect(facesShown(2, table)).toEqual([none, none, own, none]);
      expect(facesShown(0, { ...table, concealOwn: true })).toEqual([none, none, none, none]);
      expect(facesShown(0, { ...table, reveal: true })).toEqual([all, all, all, all]);
    }
  });
  test("the user's hand stands in a centred row at the near edge", () => {
    const st = dealt();
    const layout = computeLayout(st, 0, OPTS);
    const hand = layout.filter((s) => s?.zone === 'hand');
    expect(hand).toHaveLength(st.hands[0].length);
    for (const s of hand) {
      expect(s!.base).toBe('standing');
      expect(s!.z).toBeCloseTo(OWN_HAND_Z);
      expect(s!.back).toBe(false);
    }
    const xs = hand.map((s) => s!.x).sort((a, b) => a - b);
    expect(xs[0]! + xs[xs.length - 1]!).toBeCloseTo(0, 5);
    expect(xs[1]! - xs[0]!).toBeCloseTo(TILE_W + 0.06);
  });
  test('a concealed own hand shows its backs, standing or held', () => {
    const st = dealt();
    for (const heldHand of [null, FRAME]) {
      const layout = computeLayout(st, 0, { ...OPTS, heldHand, concealOwn: true });
      const hand = layout.filter((s) => s?.zone === 'hand');
      expect(hand).toHaveLength(st.hands[0].length);
      expect(hand.every((s) => s!.back)).toBe(true);
    }
  });
  test('opponent hands stand face-away (back shown) at their edges', () => {
    const st = dealt();
    const layout = computeLayout(st, 0, OPTS);
    const right = layout.filter((s) => s?.zone === 'oppHand' && s.seat === 1);
    expect(right.length).toBe(st.hands[1].length);
    for (const s of right) {
      expect(s!.base).toBe('standing');
      expect(s!.back).toBe(true);
      expect(s!.x).toBeCloseTo(HAND_Z);
      expect(s!.yaw).toBeCloseTo(Math.PI / 2);
    }
  });
  test('reveal lays opponents flat face up', () => {
    const st = { ...dealt(), phase: 'resolved' as const };
    const layout = computeLayout(st, 0, { ...OPTS, reveal: true });
    const opp = layout.filter((s) => s?.zone === 'oppHand');
    for (const s of opp) {
      expect(s!.base).toBe('flatUp');
      expect(s!.back).toBe(false);
    }
  });
  test('discards flow 6 per row toward the owner', () => {
    const st = dealt();
    const hand = st.hands[0];
    const discards = hand.slice(0, 8);
    const withRiver: GameState = {
      ...st,
      hands: { ...st.hands, 0: hand.slice(8) },
      discards: { ...st.discards, 0: discards },
    };
    const layout = computeLayout(withRiver, 0, OPTS);
    const river = layout.filter((s) => s?.zone === 'discard');
    expect(river).toHaveLength(8);
    const rows = new Set(river.map((s) => s!.z.toFixed(3)));
    expect(rows.size).toBe(2);
    const first = river.find((s) => s!.index === 0)!;
    const seventh = river.find((s) => s!.index === 6)!;
    expect(seventh.z).toBeGreaterThan(first.z);
    expect(seventh.x).toBeCloseTo(first.x);
  });
  /** Flat-tile footprint: the long axis runs along the owner's z (world z for rel 0 / 2, world x for the side seats). */
  function footprint(s: { x: number; z: number; rel: number; scale?: number }) {
    const k = s.scale ?? 1;
    const side = s.rel === 1 || s.rel === 3;
    const hx = ((side ? TILE_H : TILE_W) / 2) * k;
    const hz = ((side ? TILE_W : TILE_H) / 2) * k;
    return { x0: s.x - hx, x1: s.x + hx, z0: s.z - hz, z1: s.z + hz };
  }
  /** Four full rivers (18 each) so every corner of the pinwheel is loaded. */
  function fullRivers(scale: number) {
    const st = dealt();
    const pool = [...st.wall, ...st.deadWall];
    const discards = { ...st.discards };
    for (const seat of [0, 1, 2, 3] as Seat[])
      discards[seat] = pool.splice(0, RIVER_COLS * RIVER_ROWS);
    const state: GameState = { ...st, wall: pool, deadWall: [], discards };
    const layout = computeLayout(state, 0, { ...OPTS, riverScale: scale });
    return layout.filter((s) => s?.zone === 'discard').map((s) => s!);
  }
  test('the four rivers form a pinwheel that never collides at the corners', () => {
    for (const scale of [1, 1.1, 1.28, 1.36]) {
      const river = fullRivers(scale);
      expect(river).toHaveLength(4 * RIVER_COLS * RIVER_ROWS);
      for (let i = 0; i < river.length; i++) {
        for (let j = i + 1; j < river.length; j++) {
          const a = footprint(river[i]!);
          const b = footprint(river[j]!);
          const overlap =
            a.x0 < b.x1 - 1e-6 && b.x0 < a.x1 - 1e-6 && a.z0 < b.z1 - 1e-6 && b.z0 < a.z1 - 1e-6;
          expect(overlap, `tiles ${river[i]!.id} / ${river[j]!.id} overlap at scale ${scale}`).toBe(
            false,
          );
        }
      }
      // Every river stays inside the walls' inner faces and off the plate
      // (the first row's near edge is pinned a fifth of a tile off it).
      const m = riverMetrics(scale);
      expect(m.farEdge).toBeLessThan(WALL_D - TILE_H / 2);
      expect(m.nearEdge).toBeGreaterThan(1.9);
      expect(m.nearEdge).toBeCloseTo(RIVER_NEAR_EDGE, 6);
      // A 19th discard (col 6 of the last row) stays inside the wall too.
      expect(m.shift + 3.5 * m.pitchX + (TILE_W / 2) * scale).toBeLessThan(WALL_D - TILE_H / 2);
      for (const s of river) {
        expect(Math.max(Math.abs(s.x), Math.abs(s.z))).toBeLessThan(WALL_D - TILE_H / 2);
      }
    }
  });
  test('a 19th discard extends the last row instead of starting a fourth on the wall', () => {
    const st = dealt();
    const pool = [...st.wall];
    const state: GameState = {
      ...st,
      wall: pool.slice(20),
      discards: { ...st.discards, 0: pool.slice(0, 20) },
    };
    const river = computeLayout(state, 0, OPTS).filter((s) => s?.zone === 'discard');
    const rows = new Set(river.map((s) => s!.z.toFixed(3)));
    expect(rows.size).toBe(RIVER_ROWS);
    const last = river.find((s) => s!.index === 19)!;
    const lastRegular = river.find((s) => s!.index === RIVER_COLS * RIVER_ROWS - 1)!;
    expect(last.z).toBeCloseTo(lastRegular.z, 6);
    expect(last.x).toBeGreaterThan(lastRegular.x + 1.5);
  });
  test('the dealer chip pocket clears every river and the wall', () => {
    for (const scale of [1, 1.36]) {
      const [cx, cz] = dealerChipLocal(scale, 0.56);
      const r = 0.56;
      for (const s of fullRivers(scale)) {
        const f = footprint(s);
        const hit = cx + r > f.x0 && cx - r < f.x1 && cz + r > f.z0 && cz - r < f.z1;
        expect(hit, `chip overlaps discard ${s.id} at scale ${scale}`).toBe(false);
      }
      // Inside the yawed left wall's inner face at the chip's z (its
      // along-axis is our z), and either under the near wall's line with
      // felt to its inner face (wide presets) or in front of the wall,
      // past its heel's outer face (portrait).
      expect(Math.abs(cx) + r).toBeLessThan(wallInnerFaceAt(cz) - 0.15);
      const heelOuter = wallRunPoint(-TIP_DX)[1] + WALL_ACROSS_HALF;
      if (cz + r < wallInnerFaceAt(cx)) expect(cz + r).toBeLessThan(wallInnerFaceAt(cx) - 0.15);
      else expect(cz - r).toBeGreaterThan(heelOuter + 0.5);
    }
    // Wide presets keep the chip's near edge above the near wall's top
    // from a 30° camera: edge z ≤ 6.35 (see TableScene CHIP_RADIUS note).
    expect(dealerChipLocal(1, 0.62)[1] + 0.62).toBeLessThan(6.35);
  });
  test('the drawn tile is offset from the rest of the hand', () => {
    const st = dealt();
    const hand = st.hands[0];
    const drawn = hand[0]!;
    const layout = computeLayout(st, 0, { ...OPTS, drawnTileId: tileId(drawn) });
    const slots = layout
      .filter((s) => s?.zone === 'hand')
      .sort((a, b) => a!.x - b!.x)
      .map((s) => s!);
    const last = slots[slots.length - 1]!;
    expect(last.id).toBe(tileId(drawn));
    const gapLast = last.x - slots[slots.length - 2]!.x;
    const gapNormal = slots[1]!.x - slots[0]!.x;
    expect(gapLast).toBeGreaterThan(gapNormal + 0.3);
  });
  test('everything stays inside the felt', () => {
    const st = dealt(9, 2);
    const layout = computeLayout(st, 1, OPTS);
    for (const s of layout) {
      if (!s) continue;
      expect(Math.abs(s.x)).toBeLessThan(FELT_HALF);
      expect(Math.abs(s.z)).toBeLessThan(FELT_HALF);
    }
  });
  test('the next tile to draw is live index 0', () => {
    const st = dealt();
    const layout = computeLayout(st, 0, OPTS);
    const next = st.wall[st.wall.length - 1]!;
    const slot = layout[tileId(next)]!;
    expect(slot.zone).toBe('wall');
    expect(slot.index).toBe(0);
  });
  test('drawing a tile leaves the rest of the wall in place (gap grows from the break)', () => {
    const st = dealt();
    const before = computeLayout(st, 0, OPTS);
    const drawnTile = st.wall[st.wall.length - 1]!;
    const after = computeLayout(
      { ...st, wall: st.wall.slice(0, -1), hands: { ...st.hands, 0: [...st.hands[0], drawnTile] } },
      0,
      OPTS,
    );
    for (const t of st.wall.slice(0, -1)) {
      const a = before[tileId(t)]!;
      const b = after[tileId(t)]!;
      expect([b.x, b.y, b.z]).toEqual([a.x, a.y, a.z]);
    }
    // The dealt tiles' former slots (next to the break) stay empty.
    const drawnSlot = before[tileId(drawnTile)]!;
    const occupied = after.some(
      (s) =>
        s && s.zone === 'wall' && s.x === drawnSlot.x && s.z === drawnSlot.z && s.y === drawnSlot.y,
    );
    expect(occupied).toBe(false);
  });
  test('gang replacements shrink the dead wall from its break end; the rest stays put', () => {
    const st = dealt();
    const before = computeLayout(st, 0, OPTS);
    const taken = st.deadWall[0]!;
    const after = computeLayout(
      { ...st, deadWall: st.deadWall.slice(1), hands: { ...st.hands, 0: [...st.hands[0], taken] } },
      0,
      OPTS,
    );
    for (const t of st.deadWall.slice(1)) {
      const a = before[tileId(t)]!;
      const b = after[tileId(t)]!;
      expect([b.x, b.y, b.z]).toEqual([a.x, a.y, a.z]);
    }
  });
  test('standing tiles lean back away from their owner', () => {
    const st = dealt();
    const layout = computeLayout(st, 0, OPTS);
    const mine = layout.find((s) => s?.zone === 'hand')!;
    const opp = layout.find((s) => s?.zone === 'oppHand')!;
    expect(mine.tilt).toBeGreaterThan(0.3);
    expect(opp.tilt).toBeGreaterThan(0);
    expect(opp.tilt).toBeLessThan(mine.tilt);
  });
});

describe('fullWallLayout / tileSheetLayout', () => {
  test('full wall places all 136 tiles face down in the walls', () => {
    const st = dealt();
    const layout = fullWallLayout(st, 0);
    const placed = layout.filter((s) => s !== null);
    expect(placed).toHaveLength(136);
    expect(placed.every((s) => s!.base === 'flatDown')).toBe(true);
    // Every physical slot is used exactly once.
    const keys = new Set(
      placed.map((s) => `${s!.x.toFixed(3)}:${s!.y.toFixed(3)}:${s!.z.toFixed(3)}`),
    );
    expect(keys.size).toBe(136);
  });
  test("the dealer's first tiles fly out of the slots next to the break", () => {
    const st = dealt(5, 1);
    const full = fullWallLayout(st, 0);
    const live = computeLayout(st, 0, OPTS);
    // Remaining wall tiles keep their live positions in the full layout.
    for (const t of st.wall) {
      const a = live[tileId(t)]!;
      const b = full[tileId(t)]!;
      expect([b.x, b.z]).toEqual([a.x, a.z]);
    }
    // The dealer's first dealt tile occupies live slot 0.
    const first = full[tileId(st.hands[1][0]!)]!;
    expect(first.zone).toBe('wall');
    expect(first.index).toBe(0);
  });
  test('tile sheet shows every distinct face once', () => {
    const layout = tileSheetLayout();
    const placed = layout.filter((s) => s !== null);
    expect(placed).toHaveLength(34);
    expect(new Set(placed.map((s) => s!.id >> 2)).size).toBe(34);
  });
});

describe('held hand (phone portrait)', () => {
  test('heldRowSplit reserves the drawn slot: one row up to 6 + drawn, halves above', () => {
    expect(heldRowSplit(0, false)).toEqual([]);
    expect(heldRowSplit(6, false)).toEqual([6]);
    expect(heldRowSplit(7, true)).toEqual([7]);
    // Two melds out: 7 concealed tiles split even before the draw, so
    // the drawn tile joins the front row instead of overflowing one row.
    expect(heldRowSplit(7, false)).toEqual([4, 3]);
    expect(heldRowSplit(8, true)).toEqual([4, 4]);
    // 8 without a drawn tile (the discard right after a claim) also splits.
    expect(heldRowSplit(8, false)).toEqual([4, 4]);
    expect(heldRowSplit(13, false)).toEqual([7, 6]);
    expect(heldRowSplit(14, true)).toEqual([7, 7]);
    expect(heldRowSplit(14, false)).toEqual([7, 7]);
    expect(heldRowSplit(11, true)).toEqual([5, 6]);
    expect(heldRowSplit(10, false)).toEqual([5, 5]);
  });
  test('held rows never exceed the frame and keep their back row across a draw', () => {
    const rowWidth = (len: number, drawn: boolean) =>
      len * HAND_PITCH - (HAND_PITCH - TILE_W) + (drawn ? DRAWN_GAP : 0);
    // A concealed base hand is at most 13 tiles (14 is 13 + the drawn one).
    for (let base = 4; base <= 13; base++) {
      const before = heldRowSplit(base, false);
      const after = heldRowSplit(base + 1, true);
      expect(before.reduce((a, b) => a + b, 0)).toBe(base);
      expect(after.reduce((a, b) => a + b, 0)).toBe(base + 1);
      // Every row fits the frame's row capacity (`HELD_ROW_UNITS`); the
      // drawn tile — last in display order — always lands on the front row.
      for (const len of before)
        expect(rowWidth(len, false)).toBeLessThanOrEqual(HELD_ROW_UNITS + 1e-9);
      for (const [r, len] of after.entries())
        expect(rowWidth(len, r === after.length - 1)).toBeLessThanOrEqual(HELD_ROW_UNITS + 1e-9);
      // Same row count and same back row before and after the draw: the
      // hand does not re-flow between one and two rows every turn.
      expect(after.length).toBe(before.length);
      if (before.length === 2) expect(after[0]).toBe(before[0]);
    }
    // The 7-tile hand (two melds out) is the case round-4 reported.
    const slots = heldHandSlots(dealt().hands[0].slice(0, 8), 7, FRAME, 0);
    const rows = new Map<number, number[]>();
    for (const sl of slots) {
      const k = Math.round(sl.y * 100);
      rows.set(k, [...(rows.get(k) ?? []), sl.x]);
    }
    expect(rows.size).toBe(2);
    for (const xs of rows.values()) {
      const span = Math.max(...xs) - Math.min(...xs) + TILE_W;
      expect(span).toBeLessThanOrEqual(HELD_ROW_UNITS + 1e-9);
    }
  });
  test('quatFromBasis round-trips the identity and a 90° yaw', () => {
    expect(quatFromBasis([1, 0, 0], [0, 1, 0], [0, 0, 1])).toEqual([0, 0, 0, 1]);
    // Rotating +90° about Y maps +Z (forward) onto +X.
    const q = quatFromBasis([0, 0, -1], [0, 1, 0], [1, 0, 0]);
    expect(q[1]).toBeCloseTo(Math.SQRT1_2, 5);
    expect(q[3]).toBeCloseTo(Math.SQRT1_2, 5);
  });
  test('the hand leaves the table into the frame; melds lie flat right-aligned', () => {
    const s = dealt();
    const layout = computeLayout(s, 0, { ...OPTS, heldHand: FRAME });
    const hand = layout.filter((sl) => sl?.zone === 'hand');
    expect(hand).toHaveLength(s.hands[0].length);
    for (const sl of hand) {
      expect(sl!.quat).toBeDefined();
      expect(sl!.y).toBeGreaterThan(30);
      expect(Math.abs(sl!.x)).toBeLessThan(5);
    }
    // 14 tiles → 7 + 7: two distinct rows, drawn tile (last) on the front row.
    const ys = new Set(hand.map((sl) => Math.round(sl!.y * 10)));
    expect(ys.size).toBe(2);
    // The rest of the table is untouched.
    const wall = layout.filter((sl) => sl?.zone === 'wall');
    expect(wall.length).toBe(s.wall.length);
  });
  test('front row carries the drawn tile with its gap', () => {
    const s = dealt();
    const hand = s.hands[0];
    const drawn = tileId(hand[hand.length - 1]!);
    const slots = heldHandSlots(hand, hand.length - 1, FRAME, 0);
    const front = slots.filter((sl) => sl.index >= 7);
    expect(front).toHaveLength(7);
    const drawnSlot = slots.find((sl) => sl.id === drawn)!;
    const prev = front[front.length - 2]!;
    // Gap between the last regular tile and the drawn tile exceeds the pitch.
    expect(drawnSlot.x - prev.x).toBeGreaterThan(HAND_PITCH + 0.3);
  });
  test('own melds sit on the felt row at the right when the hand is held', () => {
    const s = dealt();
    const withMeld: GameState = {
      ...s,
      hands: { ...s.hands, 0: s.hands[0].slice(3) },
      melds: {
        ...s.melds,
        0: [{ kind: 'peng', tiles: s.hands[0].slice(0, 3), from: 1 }],
      },
    } as GameState;
    const layout = computeLayout(withMeld, 0, { ...OPTS, heldHand: FRAME });
    const melds = layout.filter((sl) => sl?.zone === 'meld' && sl.seat === 0);
    expect(melds).toHaveLength(3);
    for (const m of melds) {
      expect(m!.z).toBeCloseTo(OWN_MELD_Z_HELD, 5);
      expect(m!.x).toBeLessThanOrEqual(OWN_MELD_RIGHT + 0.01);
      expect(m!.x).toBeGreaterThan(5);
      // Portrait: 1.3× so a meld tile reads at ~39 px, not ~30.
      expect(m!.scale).toBeCloseTo(OWN_MELD_SCALE_HELD, 5);
      // Resting on the near rail, not sunk into it or floating over it.
      expect(m!.y - (TILE_D / 2) * OWN_MELD_SCALE_HELD).toBeCloseTo(RAIL_TOP, 5);
    }
    // The group's right edge stays at its bound.
    const rightmost = melds.reduce((a, b) => (a!.x > b!.x ? a : b))!;
    expect(rightmost.x + (TILE_W / 2) * OWN_MELD_SCALE_HELD).toBeLessThanOrEqual(
      OWN_MELD_RIGHT + 0.01,
    );
  });
  test('the held melds rest on the near rail and clear the wall, the hand and the screen edge', () => {
    const sizes: [number, number][] = [
      [320, 568],
      [360, 640],
      [375, 667],
      [412, 700],
      [360, 780],
      [412, 915],
      [430, 932],
      [480, 800],
      [599, 960],
    ];
    const hands: Record<string, Meld['kind'][]> = {
      peng: ['peng'],
      'peng and two kongs': ['peng', 'gang-exposed', 'gang-concealed'],
      'four pengs': ['peng', 'peng', 'peng', 'peng'],
      'four kongs': ['gang-exposed', 'gang-promoted', 'gang-exposed', 'gang-concealed'],
    };
    const s = dealt();
    const pool = [...s.hands[0], ...s.hands[1], ...s.hands[2]];
    for (const [name, kinds] of Object.entries(hands)) {
      let used = 0;
      const melds = kinds.map((kind): Meld => {
        const tiles = pool.slice(used, used + (kind === 'peng' ? 3 : 4));
        used += tiles.length;
        return kind === 'gang-concealed' ? { kind, tiles } : { kind, tiles, from: 1 };
      });
      const state: GameState = {
        ...s,
        hands: { 0: pool.slice(used, used + 13 - 3 * melds.length), 1: [], 2: [], 3: s.hands[3] },
        melds: { ...s.melds, 0: melds },
      };
      for (const [w, h] of sizes) {
        const label = `${name} at ${w}×${h}`;
        const cam = cameraFor(w, h);
        const px = (x: number, y: number, z: number) => projectPreset(cam, w, h, [x, y, z]);
        // The near wall's foot, run on past both its ends.
        const foot = (x: number) =>
          px(x, 0, Math.min(WALL_OVERHANG_OUTER, wallInnerFaceAt(x) + 2 * WALL_ACROSS_HALF));
        /** Its screen y in column `sx`. */
        const footY = (sx: number) => {
          let lo = -16;
          let hi = 16;
          for (let i = 0; i < 40; i++) {
            const mid = (lo + hi) / 2;
            if (foot(mid).x < sx) lo = mid;
            else hi = mid;
          }
          return foot(lo).y;
        };
        const slots = computeLayout(state, 0, {
          ...OPTS,
          heldHand: heldHandFrameFor(cam, w, h),
        }).filter((sl): sl is TileSlot => sl?.zone === 'meld' && sl.seat === 0);
        expect(slots, label).toHaveLength(used);
        for (const sl of slots) {
          const scale = sl.scale ?? 1;
          expect(scale, label).toBeCloseTo(OWN_MELD_SCALE_HELD, 9);
          const turned = Math.abs(Math.sin(sl.yaw)) > 0.5;
          const halfX = ((turned ? TILE_H : TILE_W) / 2) * scale;
          const halfZ = ((turned ? TILE_W : TILE_H) / 2) * scale;
          const bottom = sl.y - (TILE_D / 2) * scale;
          const top = sl.y + (TILE_D / 2) * scale;
          // On the rail, or on the kong's tile that is.
          const stacked = bottom > RAIL_TOP + 0.01;
          expect(bottom, label).toBeCloseTo(RAIL_TOP + (stacked ? TILE_D * scale : 0), 9);
          // What it rests on: the wood, or the tile below.
          let [from, to] = [FELT_HALF, FELT_HALF + RAIL_WIDTH];
          let balance = sl.z;
          if (stacked) {
            const below = slots.find((o) => o !== sl && Math.abs(o.x - sl.x) < 1e-9)!;
            const long = Math.abs(Math.sin(below.yaw)) < 0.5;
            const half = ((long ? TILE_H : TILE_W) / 2) * scale;
            [from, to] = [below.z - half, below.z + half];
            expect(sl.z, label).toBeGreaterThan(below.z);
            expect(sl.z, label).toBeLessThan(to);
            balance = (sl.z + below.z) / 2;
          }
          const resting = Math.min(sl.z + halfZ, to) - Math.max(sl.z - halfZ, from);
          expect(resting / (2 * halfZ), label).toBeGreaterThan(0.6);
          // The tile, or the kong's pair together, balances on the rail's flat top.
          expect(balance, label).toBeGreaterThan(FELT_HALF + RAIL_CHAMFER);
          expect(balance, label).toBeLessThan(FELT_HALF + RAIL_WIDTH - RAIL_CHAMFER);
          for (const x of [sl.x - halfX, sl.x + halfX]) {
            const far = px(x, top, sl.z - halfZ);
            // Felt at the wall's foot.
            expect(far.y - footY(far.x), label).toBeGreaterThan(stacked ? 2.5 : 3);
            for (const y of [bottom, top]) {
              const near = px(x, y, sl.z + halfZ);
              expect(heldHandTopPx(w, h) - near.y, label).toBeGreaterThan(PORTRAIT_APRON_MIN);
              expect(near.x, label).toBeGreaterThan(6);
              expect(near.x, label).toBeLessThan(w - 6);
            }
          }
        }
      }
    }
  });
  test("only the rail steps a kong's fourth tile; the zoom shelf and other seats keep it square", () => {
    const s = dealt();
    for (const kind of ['gang-exposed', 'gang-concealed'] as const) {
      const kong = (seat: Seat): Meld => {
        const tiles = s.hands[seat].slice(0, 4);
        return kind === 'gang-concealed'
          ? { kind, tiles }
          : { kind, tiles, from: ((seat + 1) % 4) as Seat };
      };
      const state: GameState = {
        ...s,
        hands: { ...s.hands, 0: s.hands[0].slice(4), 1: s.hands[1].slice(4) },
        melds: { ...s.melds, 0: [kong(0)], 1: [kong(1)] },
      };
      const pair = (seat: Seat, opts: Partial<LayoutOptions>) => {
        const slots = computeLayout(state, 0, { ...OPTS, heldHand: FRAME, ...opts }).filter(
          (sl): sl is TileSlot => sl?.zone === 'meld' && sl.seat === seat,
        );
        const top = slots.reduce((a, b) => (b.y > a.y ? b : a));
        const below = slots.find(
          (sl) => sl !== top && Math.hypot(sl.x - top.x, sl.z - top.z) < TILE_W / 2,
        )!;
        return { top, below };
      };
      const rail = pair(0, {});
      expect(rail.top.z - rail.below.z).toBeCloseTo(KONG_TOP_STEP_HELD * OWN_MELD_SCALE_HELD, 9);
      expect(Math.abs(Math.sin(rail.top.yaw))).toBeCloseTo(1, 9);
      for (const { top, below } of [pair(0, { heldMeldsShelf: true }), pair(1, {})]) {
        expect(top.x).toBeCloseTo(below.x, 9);
        expect(top.z).toBeCloseTo(below.z, 9);
        expect(top.yaw).toBeCloseTo(below.yaw, 9);
      }
    }
  });
  test('zoomMeldShelf: a row past the river at 1.3×, shrunk to fit four melds, no depth without melds', () => {
    // Round-FB5: in the plan-view zoom the near rail (`OWN_MELD_Z_HELD`)
    // lies under the held hand on screen; the shelf sits just past the
    // near river's last row, inside the zoom block's side edge.
    const scale = 1.36;
    const m = riverMetrics(scale);
    const peng = layoutMeld({ kind: 'peng', tiles: dealt().hands[0].slice(0, 3), from: 1 }, 0);
    const empty = zoomMeldShelf(scale, 0);
    expect(empty.depth).toBe(0);
    expect(empty.scale).toBeCloseTo(OWN_MELD_SCALE_HELD, 9);
    expect(empty.right).toBeCloseTo(m.farEdge + ZOOM_BLOCK_PAD - SHELF_MARGIN, 9);
    // One or two melds: the held hand's 1.3×, one gap of felt past the river.
    for (const n of [1, 2, 3]) {
      const width = meldsRowWidth(
        Array(n).fill({ kind: 'peng', tiles: peng.tiles.map((t) => t.tile), from: 1 }),
        0,
      );
      const shelf = zoomMeldShelf(scale, width);
      expect(shelf.scale).toBeCloseTo(OWN_MELD_SCALE_HELD, 9);
      expect(shelf.z - (TILE_H / 2) * shelf.scale).toBeCloseTo(m.farEdge + SHELF_GAP, 9);
      expect(shelf.depth).toBeCloseTo(SHELF_GAP + TILE_H * shelf.scale, 9);
      // The row fits between the block's margins.
      expect(width * shelf.scale).toBeLessThanOrEqual(2 * shelf.right + 1e-9);
    }
    // Four turned-tile melds are wider than the block at 1.3×: the scale
    // shrinks so the row exactly spans the block minus its margins, and
    // the shelf gets shallower with it.
    const four = meldsRowWidth(
      Array(4).fill({ kind: 'peng', tiles: peng.tiles.map((t) => t.tile), from: 1 }),
      0,
    );
    const wide = zoomMeldShelf(scale, four);
    expect(wide.scale).toBeLessThan(OWN_MELD_SCALE_HELD);
    expect(wide.scale).toBeGreaterThan(1);
    expect(four * wide.scale).toBeCloseTo(2 * wide.right, 9);
    expect(wide.depth).toBeCloseTo(SHELF_GAP + TILE_H * wide.scale, 9);
    // Nothing on the shelf reaches the left seat's river arm (which ends
    // at its `rightEdge` along our z) or the rail.
    expect(wide.z - (TILE_H / 2) * wide.scale).toBeGreaterThan(m.rightEdge + 1);
    expect(wide.z + (TILE_H / 2) * wide.scale).toBeLessThan(FELT_HALF - 1);
    // A fitted block (round-5: the shelf on the reserved line read as part
    // of the hand early in the hand): the shelf lies past the block's near
    // edge and right-aligns inside its half-width; the four-meld row now
    // shrinks to that narrower block.
    const block = { xHalf: 6.6, near: 5.9 };
    const fitted = zoomMeldShelf(scale, four, block);
    expect(fitted.z - (TILE_H / 2) * fitted.scale).toBeCloseTo(block.near + SHELF_GAP, 9);
    expect(fitted.right).toBeCloseTo(block.xHalf - SHELF_MARGIN, 9);
    expect(four * fitted.scale).toBeCloseTo(2 * fitted.right, 9);
    expect(fitted.scale).toBeLessThan(wide.scale);
    const twoFitted = zoomMeldShelf(scale, 2 * 3.42 + 0.3, block);
    expect(twoFitted.scale).toBeCloseTo(OWN_MELD_SCALE_HELD, 9);
    expect(twoFitted.depth).toBeCloseTo(SHELF_GAP + TILE_H * OWN_MELD_SCALE_HELD, 9);
    // The layout option carries the block through to the slots.
    const s = dealt();
    const withMelds: GameState = {
      ...s,
      hands: { ...s.hands, 0: s.hands[0].slice(3) },
      melds: { ...s.melds, 0: [{ kind: 'peng', tiles: s.hands[0].slice(0, 3), from: 1 }] },
    } as GameState;
    const slots = computeLayout(withMelds, 0, {
      ...OPTS,
      heldHand: FRAME,
      riverScale: scale,
      heldMeldsShelf: true,
      hideWalls: true,
      zoomBlock: block,
    }).filter((sl) => sl?.zone === 'meld' && sl.seat === 0);
    expect(slots).toHaveLength(3);
    for (const sl of slots) expect(sl!.z).toBeCloseTo(zoomMeldShelf(scale, 3.42, block).z, 5);
  });
  test("heldMeldsShelf lays the held hand's melds on the shelf past the river, right-aligned", () => {
    const s = dealt();
    const withMelds: GameState = {
      ...s,
      hands: { ...s.hands, 0: s.hands[0].slice(6) },
      melds: {
        ...s.melds,
        0: [
          { kind: 'peng', tiles: s.hands[0].slice(0, 3), from: 1 },
          { kind: 'chi', tiles: s.hands[0].slice(3, 6), from: 3 },
        ],
      },
    } as GameState;
    const scale = 1.36;
    const opts = { ...OPTS, heldHand: FRAME, riverScale: scale };
    const shelf = zoomMeldShelf(scale, meldsRowWidth(withMelds.melds[0], 0));
    // Half-extent along x of a flat meld tile (a turned claimed tile is TILE_H wide).
    const halfX = (sl: TileSlot) => (Math.abs(Math.sin(sl.yaw)) > 0.5 ? TILE_H / 2 : TILE_W / 2);
    const zoomed = computeLayout(withMelds, 0, { ...opts, heldMeldsShelf: true, hideWalls: true });
    const melds = zoomed.filter((sl) => sl?.zone === 'meld' && sl.seat === 0);
    expect(melds).toHaveLength(6);
    const farEdge = riverMetrics(scale).farEdge;
    for (const m of melds) {
      expect(m!.z).toBeCloseTo(shelf.z, 5);
      expect(m!.scale).toBeCloseTo(shelf.scale, 5);
      // Past the river's last row, never on it.
      expect(m!.z - (TILE_H / 2) * shelf.scale).toBeGreaterThanOrEqual(farEdge + SHELF_GAP - 1e-9);
      expect(m!.x + halfX(m!) * shelf.scale).toBeLessThanOrEqual(shelf.right + 1e-9);
    }
    // Right-aligned: the group's right edge is the shelf's.
    const rightmost = melds.reduce((a, b) => (a!.x > b!.x ? a : b))!;
    expect(rightmost.x + halfX(rightmost) * shelf.scale).toBeCloseTo(shelf.right, 5);
    // The hand and the river are where the plain held layout puts them.
    const plain = computeLayout(withMelds, 0, { ...opts, hideWalls: true });
    for (const zone of ['hand', 'discard'] as const) {
      const a = zoomed.filter((sl) => sl?.zone === zone).map((sl) => [sl!.x, sl!.y, sl!.z]);
      const b = plain.filter((sl) => sl?.zone === zone).map((sl) => [sl!.x, sl!.y, sl!.z]);
      expect(a).toEqual(b);
    }
    // Without the flag the melds stay on the near rail.
    for (const m of plain.filter((sl) => sl?.zone === 'meld' && sl.seat === 0))
      expect(m!.z).toBeCloseTo(OWN_MELD_Z_HELD, 5);
  });
  test('tile sheet rows are each centred on the sheet axis', () => {
    const layout = tileSheetLayout();
    const honours = layout.filter((sl) => sl && sl.zone === 'sheet' && sl.id >= 27 * 4);
    const xs = honours.map((sl) => sl!.x);
    expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(0, 5);
  });
});

/** Seed 5 (or `seed`) with a peng laid out for `seat`, claimed from the next seat. */
function withMeldFor(seat: Seat, seed = 5): GameState {
  const s = dealt(seed);
  return {
    ...s,
    hands: { ...s.hands, [seat]: s.hands[seat].slice(3) },
    melds: {
      ...s.melds,
      [seat]: [{ kind: 'peng', tiles: s.hands[seat].slice(0, 3), from: (seat + 1) % 4 }],
    },
  } as GameState;
}

describe('low-camera side seats (phone landscape)', () => {
  test('sideSeatOut moves the side racks and their melds out together; far and own rows stay', () => {
    for (const seat of [1, 3] as Seat[]) {
      const st = withMeldFor(seat);
      const base = computeLayout(st, 0, OPTS);
      const out = computeLayout(st, 0, { ...OPTS, sideSeatOut: SIDE_SEAT_OUT_LOW });
      const rel = relOf(seat, 0);
      const sign = rel === 1 ? 1 : -1;
      for (const zone of ['oppHand', 'meld'] as const) {
        const a = base.filter((sl) => sl?.zone === zone && sl.seat === seat);
        const b = out.filter((sl) => sl?.zone === zone && sl.seat === seat);
        expect(a.length).toBeGreaterThan(0);
        expect(b).toHaveLength(a.length);
        for (const sl of b) {
          const src = a.find((x) => x!.id === sl!.id)!;
          expect(sl!.x - src.x).toBeCloseTo(sign * SIDE_SEAT_OUT_LOW, 6);
          expect(sl!.z).toBeCloseTo(src.z, 6);
        }
        // Still on the felt, clear of the rail.
        for (const sl of b) expect(Math.abs(sl!.x) + TILE_H / 2).toBeLessThan(FELT_HALF);
      }
      // The far seat and the user's row are untouched.
      for (const other of [0, 2] as Seat[]) {
        const a = base.filter((sl) => sl && sl.seat === other && sl.zone !== 'wall');
        const b = out.filter((sl) => sl && sl.seat === other && sl.zone !== 'wall');
        expect(b.map((sl) => [sl!.x, sl!.z])).toEqual(a.map((sl) => [sl!.x, sl!.z]));
      }
    }
  });
  test('sideMeldsNear puts both side seats’ melds at their left end: right seat near (+z), left seat far (−z)', () => {
    const st = withMeldFor(1);
    const base = computeLayout(st, 0, OPTS);
    const near = computeLayout(st, 0, { ...OPTS, sideMeldsNear: true });
    const meldZ = (l: typeof base) =>
      l.filter((sl) => sl?.zone === 'meld' && sl.seat === 1).map((sl) => sl!.z);
    const rackZ = (l: typeof base) =>
      l.filter((sl) => sl?.zone === 'oppHand' && sl.seat === 1).map((sl) => sl!.z);
    // Default: melds beyond the rack's far end (−z). Near: beyond its near end (+z).
    expect(Math.max(...meldZ(base))).toBeLessThan(Math.min(...rackZ(base)));
    expect(Math.min(...meldZ(near))).toBeGreaterThan(Math.max(...rackZ(near)));
    // The row keeps its overall footprint (a rotated claimed tile is
    // TILE_H long along the row) and the meld's internal order.
    const extent = (l: typeof base) => {
      const row = l.filter(
        (sl) => (sl?.zone === 'meld' || sl?.zone === 'oppHand') && sl.seat === 1,
      );
      const edges = row.flatMap((sl) => {
        const half = Math.abs(Math.cos(sl!.yaw - Math.PI / 2)) > 0.5 ? TILE_W / 2 : TILE_H / 2;
        return [sl!.z - half, sl!.z + half];
      });
      return Math.max(...edges) - Math.min(...edges);
    };
    expect(extent(near)).toBeCloseTo(extent(base), 6);
    const order = (l: typeof base) =>
      l
        .filter((sl) => sl?.zone === 'meld' && sl.seat === 1)
        .sort((a, b) => a!.index - b!.index)
        .map((sl) => sl!.z);
    const dNear = order(near);
    const dBase = order(base);
    for (let i = 1; i < dNear.length; i++) {
      expect(Math.sign(dNear[i]! - dNear[i - 1]!)).toBe(Math.sign(dBase[i]! - dBase[i - 1]!));
    }
    // The left seat's melds move from the near end (beside its wall's
    // out-swinging tip half) to the far end (beside the in-swinging heel).
    const st3 = withMeldFor(3);
    const a = computeLayout(st3, 0, OPTS);
    const b = computeLayout(st3, 0, { ...OPTS, sideMeldsNear: true });
    const meldZ3 = (l: typeof a) =>
      l.filter((sl) => sl?.zone === 'meld' && sl.seat === 3).map((sl) => sl!.z);
    const rackZ3 = (l: typeof a) =>
      l.filter((sl) => sl?.zone === 'oppHand' && sl.seat === 3).map((sl) => sl!.z);
    expect(Math.min(...meldZ3(a))).toBeGreaterThan(Math.max(...rackZ3(a)));
    expect(Math.max(...meldZ3(b))).toBeLessThan(Math.min(...rackZ3(b)));
    // Both side seats' melds then lie beside their own wall's heel half,
    // whose outer face (yawed inward) leaves ≥ 0.5 of felt to a 1.15×
    // meld's inner edge at every preset — the tip half leaves ≤ 0.1.
    for (const [name, preset] of Object.entries(PRESETS)) {
      if (preset.farMeldsOnRail) continue; // landscape: see the low-camera tests
      for (const seat of [1, 3] as Seat[]) {
        const lay = computeLayout(withMeldFor(seat), 0, preset);
        const rel = seat === 1 ? 1 : 3;
        let minFelt = Number.POSITIVE_INFINITY;
        for (const sl of lay) {
          if (!sl || sl.zone !== 'meld' || sl.seat !== seat) continue;
          const [lx, lz] = toLocal(rel, sl.x, sl.z);
          const inner = lz - (TILE_H / 2) * (sl.scale ?? 1);
          const outerFace = wallInnerFaceAt(lx) + 2 * WALL_ACROSS_HALF;
          minFelt = Math.min(minFelt, inner - outerFace);
        }
        expect(minFelt, `${name} seat ${seat}`).toBeGreaterThan(0.5);
      }
    }
  });
});

describe('side-seat meld scale + far melds on the rail', () => {
  test('sideMeldScale grows the side seats’ melds about the rack line and keeps them off the wall', () => {
    for (const seat of [1, 3] as Seat[]) {
      const st = withMeldFor(seat);
      const base = computeLayout(st, 0, OPTS).filter((sl) => sl?.zone === 'meld');
      const big = computeLayout(st, 0, { ...OPTS, sideMeldScale: SIDE_MELD_SCALE_PORTRAIT }).filter(
        (sl) => sl?.zone === 'meld',
      );
      expect(big).toHaveLength(base.length);
      for (const sl of big) {
        expect(sl!.scale).toBeCloseTo(SIDE_MELD_SCALE_PORTRAIT, 6);
        // Still centred on the rack line; inner edge clear of the wall's
        // outer edge, outer edge inside the portrait frame.
        expect(Math.abs(sl!.x)).toBeCloseTo(MELD_Z, 6);
        const halfAcross = (TILE_H / 2) * SIDE_MELD_SCALE_PORTRAIT;
        expect(Math.abs(sl!.x) - halfAcross).toBeGreaterThan(WALL_D + TILE_H / 2 + 0.2);
        expect(Math.abs(sl!.x) + halfAcross).toBeLessThan(11.6);
      }
      // The pitch along the row scales too (no overlap inside the group).
      const zs = big.map((sl) => sl!.z).sort((a, b) => a - b);
      for (let i = 1; i < zs.length; i++)
        expect(zs[i]! - zs[i - 1]!).toBeGreaterThanOrEqual(
          TILE_W * SIDE_MELD_SCALE_PORTRAIT - 1e-6,
        );
      // Far and own seats are untouched.
      const other = computeLayout(st, 0, { ...OPTS, sideMeldScale: SIDE_MELD_SCALE_PORTRAIT })
        .filter((sl) => sl && sl.seat !== seat && sl.zone !== 'wall')
        .map((sl) => sl!.scale ?? 1);
      expect(other.every((k) => k === 1)).toBe(true);
    }
  });
  test('farMeldsOnRail stands the far seat’s melds on the rail facing the centre; rack stays centred', () => {
    const st = withMeldFor(2);
    const base = computeLayout(st, 0, OPTS);
    const rail = computeLayout(st, 0, { ...OPTS, farMeldsOnRail: true });
    const melds = rail.filter((sl) => sl?.zone === 'meld' && sl.seat === 2);
    expect(melds.length).toBeGreaterThan(0);
    for (const sl of melds) {
      expect(sl!.base).toBe('standing');
      expect(sl!.z).toBeCloseTo(-RAIL_MELD_Z, 6);
      expect(sl!.y).toBeCloseTo(RAIL_TOP + STAND_Y, 6);
      // On the rail's top, within its width.
      expect(Math.abs(sl!.z) - TILE_D / 2).toBeGreaterThan(FELT_HALF);
      expect(Math.abs(sl!.z) + TILE_D / 2).toBeLessThan(FELT_HALF + RAIL_WIDTH);
      // Half a turn from the rack's yaw (π for the far seat): the face
      // looks toward the centre.
      expect(Math.cos(sl!.yaw - Math.PI - Math.PI)).toBeCloseTo(1, 6);
      expect(sl!.tilt).toBeGreaterThan(0);
    }
    // The rack is centred on its own (melds no longer share the row) and
    // the melds run from its right end (the owner's right = world −x).
    const rack = rail.filter((sl) => sl?.zone === 'oppHand' && sl.seat === 2).map((sl) => sl!.x);
    expect((Math.min(...rack) + Math.max(...rack)) / 2).toBeCloseTo(0, 6);
    expect(Math.max(...melds.map((sl) => sl!.x))).toBeLessThan(Math.min(...rack) - TILE_W / 2);
    // Other seats' melds keep their flat pose.
    for (const seat of [1, 3] as Seat[]) {
      const a = computeLayout(withMeldFor(seat), 0, OPTS).filter((sl) => sl?.zone === 'meld');
      const b = computeLayout(withMeldFor(seat), 0, { ...OPTS, farMeldsOnRail: true }).filter(
        (sl) => sl?.zone === 'meld',
      );
      expect(b.map((sl) => [sl!.x, sl!.y, sl!.z, sl!.base])).toEqual(
        a.map((sl) => [sl!.x, sl!.y, sl!.z, sl!.base]),
      );
    }
    // Without the option the far melds lie flat in the rack line.
    for (const sl of base.filter((x) => x?.zone === 'meld' && x.seat === 2)) {
      expect(sl!.base).toBe('flatUp');
      expect(sl!.z).toBeCloseTo(-MELD_Z, 6);
    }
  });
  test('sideMeldsNear also applies with the portrait meld scale', () => {
    const st = withMeldFor(1);
    const near = computeLayout(st, 0, {
      ...OPTS,
      sideMeldsNear: true,
      sideMeldScale: SIDE_MELD_SCALE_PORTRAIT,
    });
    const meldZ = near.filter((sl) => sl?.zone === 'meld' && sl.seat === 1).map((sl) => sl!.z);
    const rackZ = near.filter((sl) => sl?.zone === 'oppHand' && sl.seat === 1).map((sl) => sl!.z);
    expect(Math.min(...meldZ)).toBeGreaterThan(Math.max(...rackZ));
    // Inside the felt at the near end.
    expect(Math.max(...meldZ) + (TILE_W / 2) * SIDE_MELD_SCALE_PORTRAIT).toBeLessThan(FELT_HALF);
  });
});

describe('waiting-table walls', () => {
  test('whole stacks only, four centred runs as even as the count allows, odd tile hidden', () => {
    const s = dealt();
    // 3 racks of 13 → 97 tiles left: 48 stacks (12 per wall) and one hidden tile.
    const st: GameState = {
      ...s,
      hands: { 0: s.hands[0].slice(0, 13), 1: s.hands[1], 2: s.hands[2], 3: [] },
      wall: [...s.wall, ...s.hands[3], s.hands[0][13]!],
    } as GameState;
    const layout = computeLayout(st, 0, { ...OPTS, waitingWalls: true });
    const walls = layout.filter((sl) => sl?.zone === 'wall' || sl?.zone === 'deadWall');
    expect(walls).toHaveLength(96);
    expect(layout.filter((sl) => sl?.zone === 'deadWall')).toHaveLength(0);
    for (const seat of [0, 1, 2, 3] as Seat[]) {
      const mine = walls.filter((sl) => sl!.seat === seat);
      expect(mine).toHaveLength(24);
      // Every position holds exactly two tiles (a full stack).
      const byPos = new Map<string, number>();
      for (const sl of mine) {
        const k = `${sl!.x.toFixed(3)}:${sl!.z.toFixed(3)}`;
        byPos.set(k, (byPos.get(k) ?? 0) + 1);
      }
      expect([...byPos.values()].every((n) => n === 2)).toBe(true);
      // Centred on the wall's shifted midline: the run's centre is within
      // half a pitch of the 17-stack row's centre.
      const rel = relOf(seat, 0);
      const along = mine.map((sl) =>
        rel === 0 ? sl!.x : rel === 1 ? -sl!.z : rel === 2 ? -sl!.x : sl!.z,
      );
      const mid = (Math.min(...along) + Math.max(...along)) / 2;
      const rowMid = wallSlotPosition({ wallSeat: seat, stack: 8, level: 0, dead: false }, 0);
      const rowMidAlong =
        rel === 0 ? rowMid.x : rel === 1 ? -rowMid.z : rel === 2 ? -rowMid.x : rowMid.z;
      expect(Math.abs(mid - rowMidAlong)).toBeLessThanOrEqual(0.6);
    }
    // Racks are laid out as usual.
    expect(layout.filter((sl) => sl?.zone === 'oppHand')).toHaveLength(26);
    expect(layout.filter((sl) => sl?.zone === 'hand')).toHaveLength(13);
  });
  test('full walls with no racks stay 17 stacks a side', () => {
    const full = dealt();
    const ring: GameState = {
      ...full,
      hands: { 0: [], 1: [], 2: [], 3: [] },
      wall: [...full.wall, ...full.hands[0], ...full.hands[1], ...full.hands[2], ...full.hands[3]],
    } as GameState;
    const layout = computeLayout(ring, 0, { ...OPTS, waitingWalls: true });
    const walls = layout.filter((sl) => sl?.zone === 'wall');
    expect(walls).toHaveLength(136);
    for (const seat of [0, 1, 2, 3] as Seat[]) {
      expect(walls.filter((sl) => sl!.seat === seat)).toHaveLength(2 * STACKS_PER_WALL);
    }
  });
});

describe('tile sheet', () => {
  test('tile sheet rows are each centred on the sheet axis (dup guard)', () => {
    const layout = tileSheetLayout();
    const honours = layout.filter((sl) => sl && sl.zone === 'sheet' && sl.id >= 27 * 4);
    const xs = honours.map((sl) => sl!.x);
    expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(0, 5);
  });
});

describe('toLocal', () => {
  test('inverts toWorld for every seat rotation', () => {
    for (const rel of [0, 1, 2, 3] as const) {
      for (const [x, z] of [
        [3.2, -7.5],
        [-1, 4],
        [0, 0],
        [8.8, 8.8],
      ] as const) {
        const [wx, wz] = toWorld(rel, x, z);
        const [lx, lz] = toLocal(rel, wx, wz);
        expect(lx).toBeCloseTo(x, 9);
        expect(lz).toBeCloseTo(z, 9);
      }
    }
  });
});

describe('landscape zoom: hideSideSeats', () => {
  test('drops the side seats’ racks and melds, keeps their rivers, the far row and the own hand', () => {
    const st = {
      ...withMeldFor(1),
      discards: {
        ...withMeldFor(1).discards,
        1: dealt().wall.slice(0, 4),
        3: dealt().wall.slice(4, 6),
      },
    } as GameState;
    const full = computeLayout(st, 0, { ...OPTS, sideMeldsNear: true });
    const zoom = computeLayout(st, 0, { ...OPTS, sideMeldsNear: true, hideSideSeats: true });
    const zones = (layout: ReturnType<typeof computeLayout>, rel: number, zone: string) =>
      layout.filter((sl) => sl && sl.rel === rel && sl.zone === zone).length;
    expect(zones(full, 1, 'oppHand')).toBe(10);
    expect(zones(full, 1, 'meld')).toBe(3);
    expect(zones(zoom, 1, 'oppHand')).toBe(0);
    expect(zones(zoom, 1, 'meld')).toBe(0);
    expect(zones(zoom, 3, 'oppHand')).toBe(0);
    expect(zones(zoom, 1, 'discard')).toBe(4);
    expect(zones(zoom, 3, 'discard')).toBe(2);
    expect(zones(zoom, 2, 'oppHand')).toBe(13);
    expect(zones(zoom, 0, 'hand')).toBe(14);
    // Every slot the zoom keeps is where the full layout had it.
    for (const sl of zoom) if (sl) expect(full[sl.id]).toMatchObject({ x: sl.x, z: sl.z });
  });
});

describe('desktop side-seat offset', () => {
  test('SIDE_SEAT_OUT_DESKTOP clears the wall’s top-face overhang and keeps the rack inside the rail', () => {
    const st = withMeldFor(1);
    const out = computeLayout(st, 0, {
      ...OPTS,
      sideMeldsNear: true,
      sideSeatOut: SIDE_SEAT_OUT_DESKTOP,
    });
    const melds = out.filter((sl) => sl && sl.rel === 1 && sl.zone === 'meld');
    const racks = out.filter((sl) => sl && sl.rel === 1 && sl.zone === 'oppHand');
    expect(melds.length).toBe(3);
    // Flat meld's inner edge (x − TILE_H/2 in world, rel 1) ≥ 0.4 past the wall's outer edge + a 0.27 overhang.
    for (const sl of melds)
      expect(sl!.x - TILE_H / 2).toBeGreaterThanOrEqual(WALL_D + TILE_H / 2 + 0.27 + 0.4);
    for (const sl of racks) expect(sl!.x).toBeCloseTo(HAND_Z + SIDE_SEAT_OUT_DESKTOP, 6);
    for (const sl of racks) expect(sl!.x + 0.35).toBeLessThan(FELT_HALF);
  });
});

/**
 * Seed 5 with `k` pengs laid out for `seat` (each claimed from the next
 * seat, so its right-hand tile is turned and the group is 3.42 wide),
 * the hand shortened to match, plus one drawn tile from the wall when
 * `drawn` (the user's row shows it behind `DRAWN_GAP`).
 */
function withRow(
  seat: Seat,
  k: number,
  drawn: boolean,
): { state: GameState; drawnId: number | null } {
  const s = dealt();
  // The dealer (seat 0) is dealt 14; every row here starts from 13.
  const hand = s.hands[seat].slice(0, 13);
  const melds = Array.from({ length: k }, (_, i) => ({
    kind: 'peng' as const,
    tiles: hand.slice(i * 3, i * 3 + 3),
    from: ((seat + 1) % 4) as Seat,
  }));
  const rest = hand.slice(k * 3);
  const [t, ...wall] = s.wall;
  const state = {
    ...s,
    wall: drawn ? wall : s.wall,
    hands: { ...s.hands, [seat]: drawn ? [...rest, t] : rest },
    melds: { ...s.melds, [seat]: melds },
  } as GameState;
  return { state, drawnId: drawn && t ? tileId(t) : null };
}

/** The three shells' `LayoutOptions` (`Table3DShell.sync` / `replaySyncTuning`). */
const PRESETS: Record<'portrait' | 'desktop' | 'landscape', LayoutOptions> = {
  portrait: {
    ...OPTS,
    heldHand: FRAME,
    riverScale: 1.36,
    sideSeatOut: SIDE_SEAT_OUT_PORTRAIT,
    sideMeldScale: SIDE_MELD_SCALE_PORTRAIT,
    farSeatOut: FAR_SEAT_OUT,
    sideMeldsNear: true,
    ownMeldsStanding: true,
  },
  desktop: {
    ...OPTS,
    sideSeatOut: SIDE_SEAT_OUT_DESKTOP,
    farSeatOut: FAR_SEAT_OUT,
    sideMeldsNear: true,
    ownMeldsStanding: true,
  },
  landscape: {
    ...OPTS,
    sideSeatOut: SIDE_SEAT_OUT_LOW,
    farSeatOut: FAR_SEAT_OUT,
    farMeldsOnRail: true,
    sideMeldsNear: true,
    ownMeldsStanding: true,
  },
};

describe('wall yaw', () => {
  test('every run is turned 2.5°–4° about its centre, overhanging end outward, all in one sense', () => {
    expect((WALL_YAW * 180) / Math.PI).toBeGreaterThanOrEqual(2.5);
    expect((WALL_YAW * 180) / Math.PI).toBeLessThanOrEqual(4);
    // The overhanging (right) end sits further from the centre than the
    // retreated (left) end: the tip swings toward its owner's rail.
    const [, tipZ] = wallRunPoint(TIP_DX);
    const [, heelZ] = wallRunPoint(-TIP_DX);
    expect(tipZ).toBeGreaterThan(WALL_D + 0.3);
    expect(heelZ).toBeLessThan(WALL_D - 0.3);
    expect(tipZ - heelZ).toBeCloseTo(2 * TIP_DX * Math.sin(WALL_YAW), 9);
    // The stacks' along-axis follows the run: stack 16 − stack 8 is the
    // pitch times (cos, sin), and the slot's yaw turns the tile with it.
    const a = wallSlotPosition({ wallSeat: 0, stack: 8, level: 0, dead: false }, 0);
    const b = wallSlotPosition({ wallSeat: 0, stack: 16, level: 0, dead: false }, 0);
    expect(Math.atan2(b.z - a.z, b.x - a.x)).toBeCloseTo(WALL_YAW, 9);
    expect(a.yaw).toBeCloseTo(-WALL_YAW, 9);
    // `setFromAxisAngle(Y, yaw)` maps local +x to (cos, −sin): the tile's
    // own along-axis matches the run's direction.
    expect([Math.cos(a.yaw), -Math.sin(a.yaw)]).toEqual([
      expect.closeTo(Math.cos(WALL_YAW), 9),
      expect.closeTo(Math.sin(WALL_YAW), 9),
    ]);
    // Same rotational sense on every wall (the symmetry test covers
    // positions; here the yaw): each wall's slot yaw is its seat's turn
    // less the same WALL_YAW.
    for (const me of [0, 1, 2, 3] as Seat[])
      for (const wallSeat of [0, 1, 2, 3] as Seat[]) {
        const p = wallSlotPosition({ wallSeat, stack: 3, level: 0, dead: false }, me);
        expect(p.yaw).toBeCloseTo(yawOf(relOf(wallSeat, me)) - WALL_YAW, 9);
      }
    // The lift is a shade, not a re-tune of the wall line.
    expect(WALL_YAW_LIFT).toBeGreaterThanOrEqual(0);
    expect(WALL_YAW_LIFT).toBeLessThanOrEqual(0.05);
  });
  test('overhang faces, reach and the continuous inner-face helper agree with the stacks', () => {
    const tip = wallSlotPosition({ wallSeat: 0, stack: 16, level: 0, dead: false }, 0);
    const poly = stackFootprint(tip);
    expect(Math.min(...poly.map(([, z]) => z))).toBeCloseTo(WALL_OVERHANG_INNER, 9);
    expect(Math.max(...poly.map(([, z]) => z))).toBeCloseTo(WALL_OVERHANG_OUTER, 9);
    expect(Math.max(...poly.map(([x]) => x))).toBeCloseTo(WALL_END, 9);
    for (const stack of [0, 4, 8, 12, 16]) {
      const p = wallSlotPosition({ wallSeat: 0, stack, level: 0, dead: false }, 0);
      expect(wallInnerFaceAt(p.x)).toBeCloseTo(p.z - WALL_ACROSS_HALF, 9);
    }
    // Numbers the docs quote.
    expect(WALL_END).toBeCloseTo(10.76, 2);
    expect(WALL_OVERHANG_INNER).toBeCloseTo(8.48, 2);
    expect(WALL_OVERHANG_OUTER).toBeCloseTo(9.88, 2);
  });
  test('no wall stack reaches any river block at the presets’ scales (1, 1.15, 1.36)', () => {
    let minGap = Number.POSITIVE_INFINITY;
    for (const scale of [1, 1.15, 1.36]) {
      const m = riverMetrics(scale);
      const z0 = riverZ0(scale);
      const rivers: Poly[] = [];
      for (const rel of [0, 1, 2, 3] as const)
        for (let row = 0; row < RIVER_ROWS; row++)
          for (let col = 0; col < RIVER_COLS; col++) {
            const lx = (col - (RIVER_COLS - 1) / 2) * m.pitchX + m.shift;
            const [x, z] = toWorld(rel, lx, z0 + row * m.pitchZ);
            rivers.push(footprint(x, z, (TILE_W / 2) * scale, (TILE_H / 2) * scale, yawOf(rel)));
          }
      for (const st of fullRing(0)) {
        const sp = stackFootprint(st);
        for (const r of rivers) {
          const gap = separation(sp, r);
          minGap = Math.min(minGap, gap);
          expect(gap, `scale ${scale}`).toBeGreaterThan(0.02);
        }
      }
    }
    // The in-swinging half's inner face vs the 1.36 river's third row —
    // the tightest clearance the yaw leaves (`WALL_YAW_LIFT` buys it).
    expect(minGap).toBeLessThan(0.06);
  });
  test('every stack keeps ≥ 1.0 from opponents’ racks + melds and ≥ 0.6 from the user’s row, every preset', () => {
    // Full ring (all 68 stacks): a superset of every dealer / break.
    const ring = fullRing(0).map((p) => ({ poly: stackFootprint(p), rel: p.rel }));
    const perp = { own: Number.POSITIVE_INFINITY, opp: Number.POSITIVE_INFINITY };
    let same = Number.POSITIVE_INFINITY;
    for (const [name, preset] of Object.entries(PRESETS)) {
      for (const seat of [0, 1, 2, 3] as Seat[]) {
        for (let k = 0; k <= 3; k++) {
          for (const drawn of [false, true]) {
            for (const sortMode of ['suit', 'num'] as const) {
              if (sortMode === 'num' && seat !== 0) continue;
              const { state, drawnId } = withRow(seat, k, drawn);
              const layout = computeLayout(state, 0, {
                ...preset,
                sortMode,
                drawnTileId: seat === 0 ? drawnId : null,
              });
              for (const sl of layout) {
                if (!sl || sl.seat !== seat) continue;
                if (sl.zone !== 'hand' && sl.zone !== 'oppHand' && sl.zone !== 'meld') continue;
                if (sl.y > 5) continue; // held hand: off the table
                const poly = slotFootprint(sl);
                for (const st of ring) {
                  const gap = separation(poly, st.poly);
                  const label = `${name} seat ${seat} melds ${k} drawn ${drawn} ${sl.zone} vs wall rel ${st.rel}`;
                  if (st.rel === sl.rel) {
                    // The row behind its own wall: never touching.
                    same = Math.min(same, gap);
                    expect(gap, label).toBeGreaterThan(0.35);
                  } else if (seat === 0) {
                    perp.own = Math.min(perp.own, gap);
                    expect(gap, label).toBeGreaterThanOrEqual(OWN_ROW_OVERHANG_GAP);
                  } else {
                    perp.opp = Math.min(perp.opp, gap);
                    expect(gap, label).toBeGreaterThanOrEqual(ROW_OVERHANG_GAP - 1e-9);
                  }
                }
              }
            }
          }
        }
      }
    }
    // The contacts round-4's critic measured: the user's 14-tile row vs
    // the left wall's tip (0.52 straight → 0.88 yawed) and the right
    // seat's near-end melds vs the near wall's tip (0.56 → 1.0, the row
    // sliding right when it must).
    expect(perp.own).toBeGreaterThanOrEqual(OWN_ROW_OVERHANG_GAP);
    expect(perp.opp).toBeCloseTo(ROW_OVERHANG_GAP, 1);
    // The tightest row behind its own wall. The held melds had only 0.19 here
    // before they moved onto the near rail.
    expect(same).toBeCloseTo(0.37, 2);
  });
  test('an opponent’s row slides right when its left end would reach the overhang; a 14-tile rack stays centred', () => {
    const along = (sl: TileSlot) => toLocal(sl.rel, sl.x, sl.z)[0];
    // Right seat, portrait: two 1.15× melds first put the row's left end
    // at −8.06 centred; it stops at `rowLeftLimit` (−7.48) instead.
    const wide = computeLayout(withRow(1, 2, false).state, 0, PRESETS.portrait);
    const row = wide.filter(
      (sl) => sl && sl.seat === 1 && (sl.zone === 'oppHand' || sl.zone === 'meld'),
    );
    const left = Math.min(...row.map((sl) => along(sl!) - (TILE_W / 2) * (sl!.scale ?? 1)));
    const right = Math.max(...row.map((sl) => along(sl!) + (TILE_W / 2) * (sl!.scale ?? 1)));
    expect(left).toBeGreaterThanOrEqual(rowLeftLimit() - 1e-6);
    expect(left).toBeCloseTo(rowLeftLimit(), 1);
    expect(right).toBeGreaterThan(-left + 0.4);
    expect(rowLeftLimit()).toBeCloseTo(-WALL_OVERHANG_INNER + ROW_OVERHANG_GAP, 9);
    // The row's right end stays on the felt.
    expect(right).toBeLessThan(FELT_HALF - 1);
    // A 14-tile rack (7.39 half-width) is inside the limit: still centred.
    const rack = computeLayout(withRow(2, 0, true).state, 0, PRESETS.desktop);
    const tiles = rack.filter((sl) => sl && sl.seat === 2 && sl.zone === 'oppHand');
    expect(tiles).toHaveLength(14);
    const xs = tiles.map((sl) => along(sl!));
    expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(0, 6);
    expect(Math.min(...xs) - TILE_W / 2).toBeGreaterThan(rowLeftLimit());
  });
  test('the user’s row keeps 0.6: 14 tiles + drawn gap stay centred, wide meld rows slide ≤ 0.25', () => {
    const limit = rowLeftLimit(true);
    expect(limit).toBeCloseTo(-WALL_OVERHANG_INNER + OWN_ROW_OVERHANG_GAP, 9);
    for (const k of [0, 1, 2, 3]) {
      const { state, drawnId } = withRow(0, k, true);
      const layout = computeLayout(state, 0, { ...PRESETS.desktop, drawnTileId: drawnId });
      const row = layout.filter(
        (sl) => sl && sl.seat === 0 && (sl.zone === 'hand' || sl.zone === 'meld'),
      );
      const xs = row.map((sl) => sl!.x);
      const left = Math.min(...xs) - TILE_W / 2;
      expect(left).toBeGreaterThanOrEqual(limit - 1e-9);
      const offCentre = (Math.min(...xs) + Math.max(...xs)) / 2;
      if (k <= 1) expect(offCentre).toBeCloseTo(0, 6);
      // Two standing melds slide the row 0.09, three 0.21.
      expect(offCentre).toBeLessThan(0.25);
    }
    // The plain 14-tile hand: 0.88 to the left wall's tip.
    const plain = computeLayout(withRow(0, 0, true).state, 0, {
      ...PRESETS.desktop,
      drawnTileId: withRow(0, 0, true).drawnId,
    });
    const hand = plain.filter((sl) => sl?.zone === 'hand');
    expect(hand).toHaveLength(14);
    expect(Math.min(...hand.map((sl) => sl!.x)) - TILE_W / 2 + WALL_OVERHANG_INNER).toBeCloseTo(
      0.88,
      2,
    );
  });
  test('the portrait side / far steps are what the yaw needs and stay in frame', () => {
    // Left seat's 1.15× melds (its near end = the out-swinging half).
    const meldInner = MELD_Z + SIDE_SEAT_OUT_PORTRAIT - (TILE_H / 2) * SIDE_MELD_SCALE_PORTRAIT;
    expect(meldInner - WALL_OVERHANG_OUTER).toBeGreaterThan(0.08);
    expect(MELD_Z + SIDE_SEAT_OUT_PORTRAIT + (TILE_H / 2) * SIDE_MELD_SCALE_PORTRAIT).toBeLessThan(
      11.6,
    );
    expect(HAND_Z + SIDE_SEAT_OUT_PORTRAIT + TILE_D / 2).toBeLessThan(FELT_HALF - 0.7);
    // Far seat's flat melds.
    expect(MELD_Z + FAR_SEAT_OUT - TILE_H / 2 - WALL_OVERHANG_OUTER).toBeGreaterThan(0.2);
    expect(HAND_Z + FAR_SEAT_OUT + TILE_D / 2).toBeLessThan(FELT_HALF - 0.7);
    // Racks' leaning tops (OPP_TILT) clear the out-swinging stacks' top edge.
    const rackFaceAtStackTop = HAND_Z - TILE_D / 2 - 2 * TILE_D * Math.tan(0.14);
    expect(rackFaceAtStackTop - WALL_OVERHANG_OUTER).toBeGreaterThan(0.15);
  });
});

describe('dealer chip pocket', () => {
  const chipR = 0.56;
  /** Clearance between a disc and a convex footprint (negative → overlap). */
  const discGap = ([cx, cz]: readonly [number, number], r: number, poly: Poly): number => {
    let inside = true;
    let minEdge = Number.POSITIVE_INFINITY;
    for (let i = 0; i < poly.length; i++) {
      const [ax, az] = poly[i]!;
      const [bx, bz] = poly[(i + 1) % poly.length]!;
      const cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
      if (cross > 0) inside = false;
      const len2 = (bx - ax) ** 2 + (bz - az) ** 2;
      const t = Math.max(0, Math.min(1, ((cx - ax) * (bx - ax) + (cz - az) * (bz - az)) / len2));
      minEdge = Math.min(minEdge, Math.hypot(cx - (ax + t * (bx - ax)), cz - (az + t * (bz - az))));
    }
    return (inside ? -minEdge : minEdge) - r;
  };
  /** The left neighbour's river block (rel 3 from the dealer at seat 0), as footprints. */
  const arm = (scale: number): Poly[] => {
    const m = riverMetrics(scale);
    const z0 = riverZ0(scale);
    const out: Poly[] = [];
    for (let row = 0; row < RIVER_ROWS; row++)
      for (let col = 0; col < RIVER_COLS; col++) {
        const [x, z] = toWorld(
          3,
          (col - (RIVER_COLS - 1) / 2) * m.pitchX + m.shift,
          z0 + row * m.pitchZ,
        );
        out.push(footprint(x, z, (TILE_W / 2) * scale, (TILE_H / 2) * scale, yawOf(3)));
      }
    return out;
  };
  const ring = fullRing(0).map(stackFootprint);
  test('wide presets: beside the arm’s end, a tile of felt under the near wall’s yawed face', () => {
    const [x, z] = dealerChipLocal(1, chipR);
    expect(x).toBe(-5.2);
    expect(wallInnerFaceAt(x) - (z + chipR)).toBeGreaterThanOrEqual(1);
    for (const poly of ring) expect(discGap([x, z], chipR, poly)).toBeGreaterThan(1);
    for (const poly of arm(1)) expect(discGap([x, z], chipR, poly)).toBeGreaterThan(0.15);
    // Full wall or not, the chip never sits under a stack: no nudge to decide.
    const full = fullWallLayout(dealt(5, 0), 0);
    for (const sl of full)
      if (sl && (sl.zone === 'wall' || sl.zone === 'deadWall') && sl.y < TILE_D)
        expect(discGap([x, z], chipR, slotFootprint(sl))).toBeGreaterThan(1);
  });
  test('portrait: in front of the near wall’s heel, its right edge under the heel’s left edge', () => {
    const [x, z] = dealerChipLocal(1.36, chipR);
    // At x −5.2 the chip's far edge (7.93) would pass the yawed face (7.80).
    const armSpotZ = riverMetrics(1.36).rightEdge + chipR + 0.2;
    expect(wallInnerFaceAt(-5.2) - (armSpotZ + chipR)).toBeLessThan(0);
    const [heelX, heelZ] = wallRunPoint(-TIP_DX);
    const heelEdge = heelX - WALL_ALONG_HALF;
    const heelOuter = heelZ + WALL_ACROSS_HALF;
    expect(x).toBeCloseTo(heelEdge - CHIP_HEEL_OVERLAP, 9);
    expect(z).toBeCloseTo(heelOuter + CHIP_FRONT_GAP + chipR, 9);
    // In front of the wall (nearer the camera than every stack), so no
    // stack's top face can project onto it; ≥ 0.6 of felt to the left
    // wall's tip and ≥ 1.0 to the near rail.
    expect(z - chipR - heelOuter).toBeCloseTo(CHIP_FRONT_GAP, 9);
    expect(x - chipR + WALL_OVERHANG_INNER).toBeGreaterThanOrEqual(0.6);
    expect(FELT_HALF - (z + chipR)).toBeGreaterThanOrEqual(1);
    let minStack = Number.POSITIVE_INFINITY;
    for (const poly of ring) minStack = Math.min(minStack, discGap([x, z], chipR, poly));
    expect(minStack).toBeGreaterThanOrEqual(0.55);
    // Never over a river (its own or the arm's) …
    for (const poly of arm(1.36)) expect(discGap([x, z], chipR, poly)).toBeGreaterThan(1);
    const m = riverMetrics(1.36);
    expect(z - chipR).toBeGreaterThan(m.farEdge);
    // … nor under the held hand’s melds, which lie on the rail.
    expect(OWN_MELD_Z_HELD - (TILE_H / 2) * OWN_MELD_SCALE_HELD - (z + chipR)).toBeGreaterThan(0.5);
  });
  test('a fourth own meld moves the chip onto the near rail, clear of the melds, the wall and the hand', () => {
    const s = dealt();
    const pool = [...s.hands[0], ...s.hands[1]];
    /** `count` melds of the user's, each claimed from the left: the widest. */
    const withMelds = (kind: 'peng' | 'gang-exposed', count: number): GameState => {
      const size = kind === 'peng' ? 3 : 4;
      const melds = Array.from({ length: count }, (_, i): Meld => {
        return { kind, tiles: pool.slice(i * size, (i + 1) * size), from: 3 };
      });
      const hands = { ...s.hands, 0: pool.slice(-2), 1: [] };
      return { ...s, hands, melds: { ...s.melds, 0: melds } };
    };
    const four = withMelds('peng', 4);
    expect(ownChipOnRail(four, 0, true)).toBe(true);
    // Not for fewer melds, another view, another seat or another dealer.
    expect(ownChipOnRail(withMelds('peng', 3), 0, true)).toBe(false);
    expect(ownChipOnRail(four, 0, false)).toBe(false);
    expect(ownChipOnRail(four, 1, true)).toBe(false);
    expect(ownChipOnRail({ ...four, dealer: 1 }, 0, true)).toBe(false);

    const meldEdge = (state: GameState, frame: LayoutOptions['heldHand']) =>
      computeLayout(state, 0, { ...OPTS, heldHand: frame })
        .filter((sl): sl is TileSlot => sl?.zone === 'meld' && sl.seat === 0)
        .map((sl) => {
          const turned = Math.abs(Math.sin(sl.yaw)) > 0.5;
          return { sl, left: sl.x - ((turned ? TILE_H : TILE_W) / 2) * (sl.scale ?? 1) };
        });
    // Three melds stay well right of the chip's spot on the felt.
    const felt = dealerChipLocal(1.36, chipR)[0] + chipR;
    for (const { left } of meldEdge(withMelds('gang-exposed', 3), FRAME))
      expect(left - felt).toBeGreaterThan(2);

    const [x, z] = CHIP_RAIL_SPOT;
    // Its middle and most of its width on the rail's flat top.
    expect(z - chipR).toBeGreaterThan(FELT_HALF - 0.05);
    expect(z + chipR).toBeLessThan(FELT_HALF + RAIL_WIDTH + 0.05);
    const top = RAIL_TOP + 0.22;
    for (const [w, h] of [
      [320, 568],
      [360, 640],
      [412, 700],
      [360, 780],
      [412, 915],
      [430, 932],
      [599, 960],
    ] as const) {
      const cam = cameraFor(w, h);
      const px = (p: [number, number, number]) => projectPreset(cam, w, h, p);
      const rim = [RAIL_TOP, top].flatMap((y) =>
        Array.from({ length: 24 }, (_, i) => {
          const a = (i / 24) * Math.PI * 2;
          return px([x + Math.cos(a) * chipR, y, z + Math.sin(a) * chipR]);
        }),
      );
      const right = Math.max(...rim.map((p) => p.x));
      const above = Math.min(...rim.map((p) => p.y));
      const below = Math.max(...rim.map((p) => p.y));
      expect(Math.min(...rim.map((p) => p.x)), `${w}×${h}`).toBeGreaterThan(6);
      expect(heldHandTopPx(w, h) - below, `${w}×${h}`).toBeGreaterThan(PORTRAIT_APRON_MIN);
      // Under the foot of the left wall's near tip.
      for (const poly of ring)
        for (const [wx, wz] of poly)
          if (wx < -8) expect(above - px([wx, 0, wz]).y, `${w}×${h}`).toBeGreaterThan(2);
      for (const kind of ['peng', 'gang-exposed'] as const)
        for (const { sl, left } of meldEdge(withMelds(kind, 4), heldHandFrameFor(cam, w, h))) {
          const scale = sl.scale ?? 1;
          for (const dy of [-1, 1])
            for (const dz of [-1, 1]) {
              const half = (Math.abs(Math.sin(sl.yaw)) > 0.5 ? TILE_W : TILE_H) / 2;
              const corner = px([left, sl.y + (dy * TILE_D * scale) / 2, sl.z + dz * half * scale]);
              expect(corner.x - right, `${kind} ${w}×${h}`).toBeGreaterThan(2);
            }
        }
    }
  });
  test('every preset scale leaves the chip clear of walls and rivers', () => {
    for (const scale of [1, 1.15, 1.36]) {
      const c = dealerChipLocal(scale, chipR);
      for (const poly of ring)
        expect(discGap(c, chipR, poly), `scale ${scale}`).toBeGreaterThan(0.15);
      for (const poly of arm(scale))
        expect(discGap(c, chipR, poly), `scale ${scale}`).toBeGreaterThan(0.15);
    }
  });
});

describe('camera-sized row gaps (RowTuning)', () => {
  const CAMS = {
    phone: { cam: cameraFor(412, 700), w: 412, h: 700 },
    'phone-small': { cam: cameraFor(360, 640), w: 360, h: 640 },
    'phone-tall': { cam: cameraFor(412, 915), w: 412, h: 915 },
    landscape: { cam: TABLE_CAMERA['phone-landscape'], w: 915, h: 412 },
    desktop: { cam: TABLE_CAMERA.desktop, w: 1440, h: 900 },
  } as const;
  const tuning = (k: keyof typeof CAMS): RowTuning => rowTuningFor(CAMS[k].cam.position);
  test('the opponent gap is the near tip’s top-face shadow plus visible felt, floored at 1.0', () => {
    expect(tuning('phone-tall').overhangGap).toBe(ROW_OVERHANG_GAP);
    expect(tuning('phone').overhangGap).toBeCloseTo(1.15, 1);
    expect(tuning('phone-small').overhangGap).toBeCloseTo(1.31, 1);
    // Landscape: 2.45 from the 27° preset (2.27 at round 3's 31°).
    expect(tuning('landscape').overhangGap).toBeCloseTo(2.45, 1);
    expect(tuning('desktop').overhangGap).toBeCloseTo(1.39, 1);
    // Lower camera → deeper shadow → wider gap.
    expect(tuning('phone-small').overhangGap).toBeGreaterThan(tuning('phone').overhangGap);
    for (const [name, { cam, w, h }] of Object.entries(CAMS)) {
      const gap = rowTuningFor(cam.position).overhangGap;
      expect(gap, name).toBeGreaterThanOrEqual(ROW_OVERHANG_GAP);
      // On screen the tip stack's top inner corner sits *below* the right
      // seat's near-end base edge (felt shows between them), by ≥ 3 px.
      const corner = projectPreset(cam, w, h, [WALL_END, 2 * TILE_D, WALL_OVERHANG_INNER]);
      const rowEnd = projectPreset(cam, w, h, [WALL_END, 0, WALL_OVERHANG_INNER - gap]);
      expect(corner.y - rowEnd.y, name).toBeGreaterThanOrEqual(3);
      // … whereas the 1.0 floor alone brings the corner nearer to the edge
      // than the 5 px asked for on every camera but the tall phone.
      const floorEnd = projectPreset(cam, w, h, [
        WALL_END,
        0,
        WALL_OVERHANG_INNER - ROW_OVERHANG_GAP,
      ]);
      if (name !== 'phone-tall') expect(corner.y - floorEnd.y, name).toBeLessThan(4);
    }
  });
  test('the right seat’s row starts at the camera gap: its near end clears the tip on the phone', () => {
    const rows = tuning('phone');
    const along = (sl: TileSlot) => toLocal(sl.rel, sl.x, sl.z)[0];
    const lay = computeLayout(withRow(1, 2, false).state, 0, { ...PRESETS.portrait, rows });
    const row = lay.filter(
      (sl) => sl && sl.seat === 1 && (sl.zone === 'oppHand' || sl.zone === 'meld'),
    );
    const left = Math.min(...row.map((sl) => along(sl!) - (TILE_W / 2) * (sl!.scale ?? 1)));
    expect(left).toBeCloseTo(rowLeftLimit(false, rows.overhangGap), 6);
    expect(left).toBeCloseTo(-WALL_OVERHANG_INNER + rows.overhangGap, 6);
    // The row's right end stays on the felt at every preset and meld count.
    for (const [name, preset] of Object.entries(PRESETS)) {
      const camKey =
        name === 'portrait' ? 'phone-small' : name === 'landscape' ? 'landscape' : 'desktop';
      for (let k = 1; k <= 3; k++) {
        const l = computeLayout(withRow(1, k, false).state, 0, { ...preset, rows: tuning(camKey) });
        const r = l.filter(
          (sl) => sl && sl.seat === 1 && (sl.zone === 'oppHand' || sl.zone === 'meld'),
        );
        const right = Math.max(...r.map((sl) => along(sl!) + (TILE_W / 2) * (sl!.scale ?? 1)));
        expect(right, `${name} melds ${k}`).toBeLessThan(FELT_HALF - 0.4);
      }
    }
  });
  test('the own gap slides the landscape 14-tile hand off the left wall’s inner face; desktop stays centred', () => {
    // Desktop (44°): 0.74 — inside the centred 14-tile hand's 0.88, so
    // nothing slides; the near-overhead portrait cameras sit on the floor.
    expect(tuning('desktop').ownOverhangGap).toBeCloseTo(0.74, 2);
    expect(tuning('desktop').ownOverhangGap).toBeLessThan(0.88);
    expect(tuning('phone-tall').ownOverhangGap).toBe(OWN_ROW_OVERHANG_GAP);
    const ls = tuning('landscape');
    expect(ls.ownOverhangGap).toBeGreaterThan(1.4);
    expect(ls.ownOverhangGap).toBeLessThan(1.7);
    const cam = CAMS.landscape.cam.position;
    const shadowX = (x: number, y: number) => x * (cam[1] / (cam[1] - y));
    const topY =
      TILE_H / 2 + (TILE_H / 2) * Math.cos(HAND_TILT) + (TILE_D / 2) * Math.sin(HAND_TILT);
    const edge = (drawn: boolean) => {
      const { state, drawnId } = withRow(0, 0, drawn);
      const lay = computeLayout(state, 0, { ...PRESETS.landscape, rows: ls, drawnTileId: drawnId });
      const hand = lay.filter((sl) => sl?.zone === 'hand');
      expect(hand).toHaveLength(drawn ? 14 : 13);
      return Math.min(...hand.map((sl) => sl!.x)) - TILE_W / 2;
    };
    // 14 tiles + drawn gap: the left end sits at the limit, and the raised
    // top-left corner's felt shadow keeps OWN_ROW_OVERHANG_FELT inside the
    // wall's inner face (it landed 0.54 under the stacks when centred).
    const left14 = edge(true);
    expect(left14).toBeCloseTo(rowLeftLimit(true, ls.ownOverhangGap), 6);
    expect(shadowX(left14, topY) + WALL_OVERHANG_INNER).toBeCloseTo(OWN_ROW_OVERHANG_FELT, 6);
    expect(shadowX(-7.6, topY) + WALL_OVERHANG_INNER).toBeLessThan(-0.5);
    // A 13-tile hand (half-width 6.86) stays centred 0.12 inside the
    // limit, so the draw moves the row's left end 0.12 (0.74 centred).
    expect(edge(false)).toBeCloseTo(-6.86, 6);
    expect(edge(false) - left14).toBeLessThan(0.15);
    // Desktop: the 14-tile hand stays centred (its corner's shadow is clear).
    const { state, drawnId } = withRow(0, 0, true);
    const desk = computeLayout(state, 0, {
      ...PRESETS.desktop,
      rows: tuning('desktop'),
      drawnTileId: drawnId,
    });
    const xs = desk.filter((sl) => sl?.zone === 'hand').map((sl) => sl!.x);
    expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(0, 6);
    expect(Math.min(...xs) - TILE_W / 2).toBeCloseTo(-7.6, 6);
    const deskCam = CAMS.desktop.cam.position;
    expect((-7.6 * deskCam[1]) / (deskCam[1] - topY) + WALL_OVERHANG_INNER).toBeGreaterThan(
      OWN_ROW_OVERHANG_FELT,
    );
  });
});

describe('landscape side-wall inset (sideWallIn)', () => {
  const CAM = TABLE_CAMERA['phone-landscape'];
  const W = 915;
  const H = 412;
  const IN = SIDE_WALL_IN_LOW;
  const LS: LayoutOptions = {
    ...PRESETS.landscape,
    sideWallIn: IN,
    leftMeldGap: SIDE_MELD_GAP_BEHIND,
    rows: rowTuningFor(CAM.position, ROW_OVERHANG_FELT, IN),
  };
  /** The eight box corners of a slot, world + screen. */
  function corners(cam: CameraPreset, sl: TileSlot) {
    const q = slotQuaternion(sl, new Quaternion());
    const k = sl.scale ?? 1;
    const m = new Matrix4().compose(new Vector3(sl.x, sl.y, sl.z), q, new Vector3(k, k, k));
    const out: { x: number; y: number; z: number; sx: number; sy: number }[] = [];
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1]) {
          const c = new Vector3((sx * TILE_W) / 2, (sy * TILE_H) / 2, (sz * TILE_D) / 2);
          c.applyMatrix4(m);
          const p = projectPreset(cam, W, H, [c.x, c.y, c.z]);
          out.push({ x: c.x, y: c.y, z: c.z, sx: p.x, sy: p.y });
        }
    return out;
  }
  const along = (sl: TileSlot) => toLocal(sl.rel, sl.x, sl.z)[0];
  /** Along-row extents of a seat's slots in `zones`, from the box corners (a claimed tile lies turned). */
  function rowExtent(lay: (TileSlot | null)[], seat: Seat, zones: readonly string[]) {
    const xs = lay
      .filter((sl) => sl && sl.seat === seat && zones.includes(sl.zone))
      .flatMap((sl) => corners(CAM, sl!).map((c) => toLocal(sl!.rel, c.x, c.z)[0]));
    return { min: Math.min(...xs), max: Math.max(...xs) };
  }
  /**
   * Screen-space clearance (CSS px) between a side seat's melds and its
   * wall's silhouette — the two-high stacks' top outer edge, read at the
   * meld corner's own screen row — for the meld's inner *bottom* corners
   * (on the felt) and inner *top* corners. Negative: the wall hides them.
   */
  function sideMeldClearance(seat: Seat, seed: number, opts: LayoutOptions) {
    const lay = computeLayout(withMeldFor(seat, seed), 0, opts).filter(
      (sl): sl is TileSlot => !!sl,
    );
    const rel = relOf(seat, 0);
    const melds = lay.filter((sl) => sl.zone === 'meld' && sl.seat === seat);
    const wall = lay.filter(
      (sl) => (sl.zone === 'wall' || sl.zone === 'deadWall') && sl.rel === rel,
    );
    expect(melds.length).toBeGreaterThanOrEqual(3);
    expect(wall.length).toBeGreaterThan(20);
    const sil: { sx: number; sy: number }[] = [];
    for (const w of wall) {
      if (w.y < TILE_D) continue; // level 1 only: its top edge is the silhouette
      const top = corners(CAM, w)
        .filter((c) => c.y > w.y)
        .sort((a, b) => Math.abs(b.x) - Math.abs(a.x))
        .slice(0, 2);
      sil.push(...top);
    }
    sil.sort((a, b) => a.sy - b.sy);
    const silX = (sy: number): number | null => {
      for (let i = 0; i + 1 < sil.length; i++) {
        const a = sil[i]!;
        const b = sil[i + 1]!;
        if (sy >= a.sy && sy <= b.sy)
          return b.sy === a.sy ? a.sx : a.sx + ((sy - a.sy) / (b.sy - a.sy)) * (b.sx - a.sx);
      }
      return null;
    };
    let bottom = Number.POSITIVE_INFINITY;
    let top = Number.POSITIVE_INFINITY;
    for (const m of melds) {
      const inner = corners(CAM, m)
        .sort((a, b) => Math.abs(a.x) - Math.abs(b.x))
        .slice(0, 4);
      for (const c of inner) {
        const wx = silX(c.sy);
        if (wx === null) continue;
        const gap = rel === 1 ? c.sx - wx : wx - c.sx;
        if (c.y > TILE_D * 0.9) top = Math.min(top, gap);
        else bottom = Math.min(bottom, gap);
      }
    }
    expect(Number.isFinite(bottom)).toBe(true);
    return { bottom, top };
  }
  test('only the side runs move, toward the centre, stagger and yaw kept', () => {
    for (const wallSeat of [0, 1, 2, 3] as Seat[])
      for (const stack of [0, 8, 16])
        for (const level of [0, 1] as const) {
          const ref = { wallSeat, stack, level, dead: false };
          const a = wallSlotPosition(ref, 0);
          const b = wallSlotPosition(ref, 0, IN);
          expect(b.yaw).toBe(a.yaw);
          expect(b.y).toBe(a.y);
          expect(b.rel).toBe(a.rel);
          if (a.rel === 1 || a.rel === 3) {
            expect(b.x - a.x).toBeCloseTo(a.rel === 1 ? -IN : IN, 9);
            expect(b.z).toBeCloseTo(a.z, 9);
          } else {
            expect(b.x).toBeCloseTo(a.x, 9);
            expect(b.z).toBeCloseTo(a.z, 9);
          }
        }
    // `computeLayout` applies it to every stack of both side walls.
    const st = dealt(9);
    const plain = computeLayout(st, 0, PRESETS.landscape);
    const inset = computeLayout(st, 0, LS);
    let n = 0;
    for (let id = 0; id < 136; id++) {
      const a = plain[id];
      const b = inset[id];
      if (!a || !b || (a.zone !== 'wall' && a.zone !== 'deadWall')) continue;
      const sign = a.rel === 1 ? -1 : a.rel === 3 ? 1 : 0;
      expect(b.x - a.x).toBeCloseTo(sign * IN, 9);
      expect(b.z).toBeCloseTo(a.z, 9);
      if (sign !== 0) n++;
    }
    expect(n).toBeGreaterThan(30);
  });
  test('the inset ring keeps its corners apart and its inner faces off the side rivers', () => {
    const ring: { poly: Poly; rel: number }[] = [];
    for (const wallSeat of [0, 1, 2, 3] as Seat[])
      for (let stack = 0; stack < STACKS_PER_WALL; stack++) {
        const p = wallSlotPosition({ wallSeat, stack, level: 0, dead: false }, 0, IN);
        ring.push({ poly: stackFootprint(p), rel: p.rel });
      }
    let corner = Number.POSITIVE_INFINITY;
    for (const a of ring)
      for (const b of ring) {
        if (a.rel === b.rel) continue;
        corner = Math.min(corner, separation(a.poly, b.poly));
      }
    // The side walls' tips (in the user's / far seat's corridors) now stand
    // 0.6 nearer the near / far walls' heel ends: 1.1 apart, from 1.7.
    expect(corner).toBeGreaterThan(0.75);
    expect(corner).toBeLessThan(1.3);
    // A side wall's inner face (least across the yawed run: its heel
    // stack, swung in) stays ≥ 0.7 off the side rivers' third row.
    const heelInner = wallRunPoint(-TIP_DX)[1] - WALL_ACROSS_HALF - IN;
    expect(heelInner).toBeGreaterThan(riverMetrics(1).farEdge + 0.7);
    expect(heelInner).toBeLessThan(WALL_D - TILE_H / 2);
  });
  test('the rows follow the inset tips: the hand slides off the left tip, far and left rows stay centred', () => {
    const rows = LS.rows!;
    // The user's row: `rowLeftLimit` reads the inset tip, and the raised
    // top-left corner's felt shadow still keeps OWN_ROW_OVERHANG_FELT
    // inside the (inset) inner face.
    const tipInner = WALL_OVERHANG_INNER - IN;
    expect(rowLeftLimit(true, rows.ownOverhangGap, IN)).toBeCloseTo(
      -tipInner + rows.ownOverhangGap,
      9,
    );
    expect(rowLeftLimit(false, undefined, IN)).toBeCloseTo(-tipInner + ROW_OVERHANG_GAP, 9);
    const { state, drawnId } = withRow(0, 0, true);
    const hand = computeLayout(state, 0, { ...LS, drawnTileId: drawnId }).filter(
      (sl) => sl?.zone === 'hand',
    );
    expect(hand).toHaveLength(14);
    const left14 = Math.min(...hand.map((sl) => sl!.x)) - TILE_W / 2;
    expect(left14).toBeCloseTo(rowLeftLimit(true, rows.ownOverhangGap, IN), 6);
    expect(left14).toBeGreaterThan(-6.6);
    expect(left14).toBeLessThan(-6.3);
    const topY =
      TILE_H / 2 + (TILE_H / 2) * Math.cos(HAND_TILT) + (TILE_D / 2) * Math.sin(HAND_TILT);
    const shadowX = (left14 * CAM.position[1]) / (CAM.position[1] - topY);
    expect(shadowX + tipInner).toBeCloseTo(OWN_ROW_OVERHANG_FELT, 6);
    // Only the right seat's near end stands behind the near wall's tip
    // from the camera: the far rack (13 tiles, ±6.68) keeps the 1.0 floor
    // and stays centred — the camera gap (2.45) used to slide it 0.47 —
    // and the left seat's row (a meld, `SIDE_MELD_GAP_BEHIND`, 10 tiles:
    // 15.5 wide) sits on the floor limit at the far wall's (unmoved) tip.
    const far = computeLayout(withRow(2, 0, false).state, 0, LS)
      .filter((sl) => sl && sl.seat === 2 && sl.zone === 'oppHand')
      .map((sl) => along(sl!));
    expect(Math.min(...far) + Math.max(...far)).toBeCloseTo(0, 6);
    expect(Math.min(...far) - TILE_W / 2).toBeGreaterThan(rowLeftLimit(false, undefined, IN));
    const leftRow = rowExtent(computeLayout(withRow(3, 1, false).state, 0, LS), 3, [
      'oppHand',
      'meld',
    ]);
    expect(leftRow.min).toBeCloseTo(rowLeftLimit(false), 6);
    expect(rowLeftLimit(false)).toBeCloseTo(-WALL_OVERHANG_INNER + ROW_OVERHANG_GAP, 9);
    // The right seat keeps the camera gap from the (unmoved) near wall's tip.
    const right = computeLayout(withRow(1, 1, false).state, 0, LS).filter(
      (sl) => sl && sl.seat === 1 && (sl.zone === 'oppHand' || sl.zone === 'meld'),
    );
    const rightLeft = Math.min(...right.map((sl) => along(sl!) - TILE_W / 2));
    expect(rightLeft).toBeCloseTo(rowLeftLimit(false, rows.overhangGap), 6);
  });
  test('both side seats’ melds clear their wall’s silhouette by ≥ 4 px from the 27° camera; not without the inset', () => {
    // Seed 9: the right seat's wall stands whole; seed 49: the left's.
    // (Dealer 0 in these fixtures, as the shot recipes / e2e specs use.)
    for (const [seat, seed] of [
      [1, 9],
      [3, 49],
    ] as [Seat, number][]) {
      const inset = sideMeldClearance(seat, seed, LS);
      expect(inset.bottom, `seat ${seat} inset`).toBeGreaterThanOrEqual(4);
      expect(inset.top, `seat ${seat} inset`).toBeGreaterThanOrEqual(4);
      // The round-6 residual: with the walls at WALL_D the two-high heel
      // half hid the meld's inner edge (0.1–0.3 world) on both sides.
      const plain = sideMeldClearance(seat, seed, {
        ...PRESETS.landscape,
        rows: rowTuningFor(CAM.position),
      });
      expect(plain.bottom, `seat ${seat} plain`).toBeLessThan(0);
      expect(plain.top, `seat ${seat} plain`).toBeGreaterThan(0);
    }
    // The melds themselves did not move for it: still `MELD_Z + SIDE_SEAT_OUT_LOW`,
    // their outer edge on the felt.
    for (const sl of computeLayout(withMeldFor(1, 9), 0, LS)) {
      if (!sl || sl.zone !== 'meld' || sl.seat !== 1) continue;
      expect(sl.x).toBeCloseTo(MELD_Z + SIDE_SEAT_OUT_LOW, 6);
      expect(sl.x + TILE_H / 2).toBeLessThan(FELT_HALF);
    }
  });
  test('the left seat’s far-end melds keep SIDE_MELD_GAP_BEHIND from its rack, whose end tile then clears them on screen', () => {
    const edges = (lay: (TileSlot | null)[], seat: Seat, zone: 'meld' | 'oppHand') =>
      rowExtent(lay, seat, [zone]);
    // Left seat (rel 3): melds first, then the gap, then the rack; the right
    // seat keeps MELD_GAP; portrait / desktop (no option) keep MELD_GAP too.
    const left = computeLayout(withMeldFor(3, 49), 0, LS);
    const gapL = edges(left, 3, 'oppHand').min - edges(left, 3, 'meld').max;
    expect(gapL).toBeCloseTo(SIDE_MELD_GAP_BEHIND, 6);
    const right = computeLayout(withMeldFor(1, 9), 0, LS);
    const gapR = edges(right, 1, 'oppHand').min - edges(right, 1, 'meld').max;
    expect(gapR).toBeCloseTo(MELD_GAP, 6);
    const plain = computeLayout(withMeldFor(3, 49), 0, PRESETS.portrait);
    expect(edges(plain, 3, 'oppHand').min - edges(plain, 3, 'meld').max).toBeCloseTo(MELD_GAP, 6);
    // Four melds + one tile still fit: the row slides off the far wall's
    // tip toward the near end and stays on the felt.
    const four = rowExtent(computeLayout(withRow(3, 4, false).state, 0, LS), 3, [
      'oppHand',
      'meld',
    ]);
    expect(four.min).toBeCloseTo(rowLeftLimit(false), 6);
    expect(four.max).toBeLessThan(FELT_HALF - 1.5);
    // By projection from the landscape camera: no corner of the meld's end
    // face (toward the rack) lies inside the rack's end tile's outline —
    // at MELD_GAP two of the four did.
    const hull = (pts: { x: number; y: number }[]) => {
      const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
      const cross = (
        o: { x: number; y: number },
        a: { x: number; y: number },
        b: { x: number; y: number },
      ) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
      const half = (src: typeof p) => {
        const out: typeof p = [];
        for (const q of src) {
          while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, q) <= 0)
            out.pop();
          out.push(q);
        }
        return out.slice(0, -1);
      };
      return [...half(p), ...half([...p].reverse())];
    };
    const inside = (h: { x: number; y: number }[], q: { x: number; y: number }) => {
      let s = 0;
      for (let i = 0; i < h.length; i++) {
        const a = h[i]!;
        const b = h[(i + 1) % h.length]!;
        const c = (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x);
        if (c === 0) continue;
        if (s === 0) s = Math.sign(c);
        else if (Math.sign(c) !== s) return false;
      }
      return true;
    };
    const hiddenCorners = (opts: LayoutOptions) => {
      const lay = computeLayout(withMeldFor(3, 49), 0, opts).filter((sl): sl is TileSlot => !!sl);
      const melds = lay.filter((sl) => sl.zone === 'meld' && sl.seat === 3);
      const rack = lay.filter((sl) => sl.zone === 'oppHand' && sl.seat === 3);
      // The adjacent pair: the meld tile nearest the rack (largest world
      // z, the row runs toward the camera) and the rack's end tile.
      const m = melds.reduce((a, b) => (b.z > a.z ? b : a));
      const r = rack.reduce((a, b) => (b.z < a.z ? b : a));
      const outline = hull(corners(CAM, r).map((c) => ({ x: c.sx, y: c.sy })));
      const endFace = [...corners(CAM, m)].sort((a, b) => b.z - a.z).slice(0, 4);
      return endFace.filter((c) => inside(outline, { x: c.sx, y: c.sy })).length;
    };
    expect(hiddenCorners(LS)).toBe(0);
    expect(hiddenCorners({ ...LS, leftMeldGap: undefined })).toBeGreaterThanOrEqual(2);
  });
});

describe('camera-sized felt at the near tip (rowOverhangFeltFor)', () => {
  const CAMS = {
    phone: { cam: cameraFor(412, 700), w: 412, h: 700 },
    'phone-small': { cam: cameraFor(360, 640), w: 360, h: 640 },
    'phone-tall': { cam: cameraFor(412, 915), w: 412, h: 915 },
    landscape: { cam: TABLE_CAMERA['phone-landscape'], w: 915, h: 412 },
    desktop: { cam: TABLE_CAMERA.desktop, w: 1440, h: 900 },
  } as const;
  test('the 360×640 phone lifts the felt to ≈ 0.47; the other cameras sit on (or a hair over) the 0.4 floor', () => {
    expect(rowOverhangFeltFor(CAMS['phone-small'].cam, 360, 640)).toBeCloseTo(0.47, 1);
    expect(rowOverhangFeltFor(CAMS['phone-small'].cam, 360, 640)).toBeGreaterThan(
      ROW_OVERHANG_FELT + 0.05,
    );
    // A 412×700 phone's 0.4 is already 5 px of depth.
    expect(rowOverhangFeltFor(CAMS.phone.cam, 412, 700)).toBeGreaterThanOrEqual(ROW_OVERHANG_FELT);
    expect(rowOverhangFeltFor(CAMS.phone.cam, 412, 700)).toBeLessThan(ROW_OVERHANG_FELT + 0.05);
    for (const k of ['phone-tall', 'landscape', 'desktop'] as const) {
      const { cam, w, h } = CAMS[k];
      expect(rowOverhangFeltFor(cam, w, h), k).toBe(ROW_OVERHANG_FELT);
    }
  });
  test('with it the right seat’s near end shows ≥ 5 px of felt under the tip’s top edge on every camera', () => {
    for (const [name, { cam, w, h }] of Object.entries(CAMS)) {
      const felt = rowOverhangFeltFor(cam, w, h);
      const gap = rowTuningFor(cam.position, felt).overhangGap;
      expect(gap, name).toBeGreaterThanOrEqual(rowTuningFor(cam.position).overhangGap);
      const corner = projectPreset(cam, w, h, [WALL_END, 2 * TILE_D, WALL_OVERHANG_INNER]);
      const rowEnd = projectPreset(cam, w, h, [WALL_END, 0, WALL_OVERHANG_INNER - gap]);
      // The tall phone sits on the 1.0 world floor with more than that.
      expect(corner.y - rowEnd.y, name).toBeGreaterThanOrEqual(5 - 0.05);
    }
    // 360×640: ~4 px of projected depth with the world felt (the critic's
    // column scans read 4.7), 5 with the px floor.
    const { cam, w, h } = CAMS['phone-small'];
    const px = (gap: number) =>
      projectPreset(cam, w, h, [WALL_END, 2 * TILE_D, WALL_OVERHANG_INNER]).y -
      projectPreset(cam, w, h, [WALL_END, 0, WALL_OVERHANG_INNER - gap]).y;
    expect(px(rowTuningFor(cam.position).overhangGap)).toBeLessThan(4.5);
    expect(px(rowTuningFor(cam.position, rowOverhangFeltFor(cam, w, h)).overhangGap)).toBeCloseTo(
      5,
      0,
    );
  });
});

describe('side-seat meld → rack seam (sideMeldGapFor)', () => {
  const CAMS = {
    phone: { cam: cameraFor(412, 700), w: 412, h: 700 },
    'phone-small': { cam: cameraFor(360, 640), w: 360, h: 640 },
    'phone-tall': { cam: cameraFor(412, 915), w: 412, h: 915 },
  } as const;
  const along = (sl: TileSlot) => toLocal(sl.rel, sl.x, sl.z)[0];
  const halfAlong = (sl: TileSlot) =>
    (Math.abs(Math.sin(sl.yaw)) > 0.5 ? TILE_W / 2 : TILE_H / 2) * (sl.scale ?? 1);
  const topY = TILE_H / 2 + (TILE_H / 2) * Math.cos(OPP_TILT) + (TILE_D / 2) * Math.sin(OPP_TILT);
  test('the gap leaves `felt` between the shadows and the meld’s edge, never under MELD_GAP', () => {
    for (const [name, { cam }] of Object.entries(CAMS)) {
      const [, cy, cz] = cam.position;
      const kR = topY / (cy - topY);
      const kM = TILE_D / (cy - TILE_D);
      for (const seam of [-5, -2, 1, 4]) {
        const left = sideMeldGapFor(cam.position, 3, seam);
        const right = sideMeldGapFor(cam.position, 1, seam);
        expect(left, name).toBeGreaterThan(MELD_GAP);
        expect(right, name).toBeGreaterThan(MELD_GAP);
        // Left seat (melds at the far end): the rack's top corner casts
        // from `gap` nearer the camera than the meld's edge; the felt
        // between its shadow and the meld's near (bottom) edge is `felt`.
        const rackShadow = seam + left - kR * (cz - seam - left);
        expect(rackShadow - seam, name).toBeCloseTo(SIDE_MELD_RACK_FELT, 9);
        // Right seat (melds at the near end): only the meld's top casts onto the gap.
        const zM = -seam;
        expect(right - kM * (cz - zM), name).toBeCloseTo(SIDE_MELD_RACK_FELT, 9);
        // The felt argument scales the gap; a taller flat meld casts further.
        expect(sideMeldGapFor(cam.position, 3, seam, 1, 0.6)).toBeGreaterThan(left);
        expect(sideMeldGapFor(cam.position, 1, seam, 1.15)).toBeGreaterThan(right);
      }
    }
    // The steeper the view, the less the rack's top casts along the row
    // (412×700: 1.1 from a seam 3 units far).
    const near = (v: number, want: number) => expect(Math.abs(v - want)).toBeLessThan(0.1);
    near(sideMeldGapFor(CAMS.phone.cam.position, 3, -3), 1.54);
    near(sideMeldGapFor(CAMS['phone-small'].cam.position, 3, -3), 1.71);
    near(sideMeldGapFor(CAMS['phone-tall'].cam.position, 3, -3), 1.03);
    near(sideMeldGapFor(CAMS.phone.cam.position, 1, -3), 0.84);
    // A camera far above (plan view) asks for nothing beyond the world gap.
    expect(sideMeldGapFor([0, 1e6, 0], 3, -5)).toBeCloseTo(MELD_GAP, 3);
    expect(sideMeldGapFor([0, 1e6, 0], 1, -5)).toBeCloseTo(MELD_GAP, 3);
  });
  test('the px-sized felt is 4 px of depth at the far seam: ≈ 0.47 on the 360×640 phone, the 0.4 floor on larger ones', () => {
    const felt = (k: keyof typeof CAMS) => sideSeamFeltFor(CAMS[k].cam, CAMS[k].w, CAMS[k].h);
    expect(felt('phone')).toBeGreaterThanOrEqual(SIDE_MELD_RACK_FELT);
    expect(felt('phone')).toBeLessThan(0.43);
    expect(felt('phone-small')).toBeGreaterThan(0.44);
    expect(felt('phone-small')).toBeLessThan(0.5);
    expect(felt('phone-tall')).toBe(SIDE_MELD_RACK_FELT);
  });
  test('the layout opens the seam by the camera gap and both seats show ≥ 4 px of felt at it', () => {
    for (const [name, { cam, w, h }] of Object.entries(CAMS)) {
      const felt = sideSeamFeltFor(cam, w, h);
      for (const seat of [1, 3] as const) {
        for (const k of [1, 2, 3]) {
          const { state } = withRow(seat, k, false);
          const plain = computeLayout(state, 0, { ...PRESETS.portrait });
          const sized = computeLayout(state, 0, {
            ...PRESETS.portrait,
            sideSeamCamera: cam.position,
            sideSeamFelt: felt,
          });
          const row = (lay: typeof plain, zone: string) =>
            lay.filter((sl) => sl && sl.seat === seat && sl.zone === zone) as TileSlot[];
          const seamOf = (lay: typeof plain) => {
            const meldRight = Math.max(...row(lay, 'meld').map((sl) => along(sl) + halfAlong(sl)));
            const rackLeft = Math.min(...row(lay, 'oppHand').map((sl) => along(sl) - TILE_W / 2));
            return { meldRight, rackLeft, gap: rackLeft - meldRight };
          };
          const before = seamOf(plain);
          const after = seamOf(sized);
          const label = `${name} seat ${seat} melds ${k}`;
          expect(before.gap, label).toBeCloseTo(MELD_GAP, 6);
          expect(after.gap, label).toBeCloseTo(
            sideMeldGapFor(cam.position, seat, after.meldRight, SIDE_MELD_SCALE_PORTRAIT, felt),
            6,
          );
          expect(after.gap).toBeGreaterThan(MELD_GAP + 0.05);
          // Rack + melds still one row (same rack line), the row still on the felt.
          const zs = new Set(row(sized, 'oppHand').map((sl) => toLocal(sl.rel, sl.x, sl.z)[1]));
          expect(zs.size).toBe(1);
          const ends = [...row(sized, 'oppHand'), ...row(sized, 'meld')].map(
            (sl) => along(sl) + halfAlong(sl),
          );
          expect(Math.max(...ends), label).toBeLessThanOrEqual(ROW_END_LIMIT + 1e-6);
          // On screen: ≥ 4 CSS px of felt between the rack's silhouette and
          // the meld's edge (0–3, or an overlap, with the world gap).
          const rel = seat as 1 | 3;
          const meldZ = MELD_Z + SIDE_SEAT_OUT_PORTRAIT;
          const feltPx = (seam: ReturnType<typeof seamOf>) => {
            const [mx, mz] = toWorld(rel, seam.meldRight, meldZ);
            const [rx, rz] = toWorld(rel, seam.rackLeft, HAND_Z + SIDE_SEAT_OUT_PORTRAIT);
            if (rel === 3) {
              // Far end: the rack (nearer) draws over the meld; its top corner
              // must land below the meld's near bottom edge on screen.
              const rackTop = projectPreset(cam, w, h, [rx, topY, rz]);
              const meldFoot = projectPreset(cam, w, h, [mx, 0, mz]);
              return rackTop.y - meldFoot.y;
            }
            // Near end: the meld (nearer) draws over the rack's foot.
            const meldEdge = projectPreset(cam, w, h, [mx, TILE_D * SIDE_MELD_SCALE_PORTRAIT, mz]);
            const rackFoot = projectPreset(cam, w, h, [rx, 0, rz]);
            return meldEdge.y - rackFoot.y;
          };
          if (name !== 'phone-tall') expect(feltPx(before), `${label} before`).toBeLessThan(3.5);
          expect(feltPx(after), label).toBeGreaterThanOrEqual(4 - 0.05);
        }
      }
    }
  });
  test('a row that would run off the felt gives the seam back', () => {
    // Four melds and a one-tile rack: the seam shrinks toward MELD_GAP
    // until the rack's near end stops at ROW_END_LIMIT.
    const { cam, w, h } = CAMS['phone-small'];
    const { state } = withRow(3, 4, false);
    const lay = computeLayout(state, 0, {
      ...PRESETS.portrait,
      sideSeamCamera: cam.position,
      sideSeamFelt: sideSeamFeltFor(cam, w, h),
    });
    const row = lay.filter((sl) => sl && sl.seat === 3) as TileSlot[];
    const ends = row
      .filter((sl) => sl.zone === 'oppHand' || sl.zone === 'meld')
      .map((sl) => along(sl) + halfAlong(sl));
    expect(Math.max(...ends)).toBeLessThanOrEqual(ROW_END_LIMIT + 1e-6);
    const rackLeft = Math.min(
      ...row.filter((sl) => sl.zone === 'oppHand').map((sl) => along(sl) - TILE_W / 2),
    );
    const meldRight = Math.max(
      ...row.filter((sl) => sl.zone === 'meld').map((sl) => along(sl) + halfAlong(sl)),
    );
    expect(rackLeft - meldRight).toBeGreaterThanOrEqual(MELD_GAP - 1e-6);
    expect(rackLeft - meldRight).toBeLessThan(sideMeldGapFor(cam.position, 3, meldRight, 1.15));
  });
});

describe('zoom meld shelf in the reserved row (ZoomShelfBlock.ownNear)', () => {
  test('the shelf lies SHELF_GAP past the own river’s last row present, its depth the overrun past the block', () => {
    const scale = 1.36;
    const m = riverMetrics(scale);
    const two = 2 * 3.42 + 0.3;
    // One row present, one reserved: the shelf takes the reserved row.
    const rowFar = riverZ0(scale) + (TILE_H / 2) * scale;
    const block = { xHalf: 7.2, near: rowFar + m.pitchZ, ownNear: rowFar };
    const shelf = zoomMeldShelf(scale, two, block);
    expect(shelf.z - (TILE_H / 2) * shelf.scale).toBeCloseTo(rowFar + SHELF_GAP, 9);
    const shelfNear = shelf.z + (TILE_H / 2) * shelf.scale;
    expect(shelf.depth).toBeCloseTo(Math.max(0, shelfNear - block.near), 9);
    expect(shelf.depth).toBeLessThan(0.1);
    // Without `ownNear` the shelf lies past the block's near edge, as before.
    const past = zoomMeldShelf(scale, two, { xHalf: 7.2, near: block.near });
    expect(past.z - (TILE_H / 2) * past.scale).toBeCloseTo(block.near + SHELF_GAP, 9);
    expect(past.depth).toBeCloseTo(SHELF_GAP + TILE_H * past.scale, 9);
    expect(shelf.z).toBeLessThan(past.z - 1.5);
    // Nothing on the shelf: no depth.
    expect(zoomMeldShelf(scale, 0, block).depth).toBe(0);
    // The slots follow.
    const s = dealt();
    const withMelds: GameState = {
      ...s,
      hands: { ...s.hands, 0: s.hands[0].slice(3) },
      melds: { ...s.melds, 0: [{ kind: 'peng', tiles: s.hands[0].slice(0, 3), from: 1 }] },
    } as GameState;
    const slots = computeLayout(withMelds, 0, {
      ...OPTS,
      heldHand: FRAME,
      riverScale: scale,
      heldMeldsShelf: true,
      hideWalls: true,
      zoomBlock: block,
    }).filter((sl) => sl?.zone === 'meld' && sl.seat === 0);
    expect(slots).toHaveLength(3);
    for (const sl of slots) expect(sl!.z).toBeCloseTo(zoomMeldShelf(scale, 3.42, block).z, 5);
    // …and clear of the own river's first row (one discard) and the side arms.
    const discards = computeLayout(
      {
        ...withMelds,
        discards: { ...withMelds.discards, 0: withMelds.wall.slice(0, 1) },
      } as GameState,
      0,
      {
        ...OPTS,
        heldHand: FRAME,
        riverScale: scale,
        heldMeldsShelf: true,
        hideWalls: true,
        zoomBlock: block,
      },
    ).filter((sl) => sl?.zone === 'discard');
    for (const d of discards)
      expect(d!.z + (TILE_H / 2) * scale).toBeLessThanOrEqual(rowFar + 1e-6);
  });
});

describe('zoom meld shelf beside the left seat’s river', () => {
  /** `counts` discards by relation to the user (own, right, far, left) and `k` melds, one of each kind. */
  function table(me: Seat, counts: readonly number[], k: number): GameState {
    const s = dealt();
    const pool = [...Object.values(s.hands).flat(), ...s.wall, ...s.deadWall];
    const at = (rel: number) => ((me + rel) % 4) as Seat;
    const melds: Meld[] = [
      { kind: 'peng', tiles: pool.splice(0, 3), from: at(3) },
      { kind: 'gang-concealed', tiles: pool.splice(0, 4) },
      { kind: 'chi', tiles: pool.splice(0, 3), from: at(3) },
      { kind: 'gang-exposed', tiles: pool.splice(0, 4), from: at(1) },
    ];
    const discards = { ...s.discards };
    counts.forEach((n, rel) => {
      discards[at(rel)] = pool.splice(0, n);
    });
    return {
      ...s,
      wall: [],
      deadWall: [],
      hands: { 0: [], 1: [], 2: [], 3: [], [me]: pool.splice(0, 13 - 3 * k) },
      melds: { 0: [], 1: [], 2: [], 3: [], [me]: melds.slice(0, k) },
      discards,
    } as GameState;
  }
  const MIXES = [
    [1, 1, 1, 5],
    [5, 5, 5, 5],
    [6, 6, 6, 6],
    [2, 12, 4, 7],
    [7, 3, 9, 6],
    [12, 6, 1, 18],
    [13, 12, 12, 12],
    [18, 18, 18, 18],
    [6, 1, 6, 19],
    [18, 6, 6, 20],
    [20, 6, 6, 6],
    [6, 20, 6, 6],
    [6, 6, 20, 6],
    [24, 22, 21, 24],
  ] as const;
  const PHONES = [
    [320, 568],
    [360, 640],
    [412, 700],
    [412, 915],
    [430, 932],
  ] as const;

  function check(
    me: Seat,
    counts: readonly number[],
    k: number,
    w: number,
    h: number,
    top = 0,
    foot = 0,
  ) {
    const label = `${w}×${h}, seat ${me}, discards ${counts}, ${k} melds`;
    const state = table(me, counts, k);
    const width = meldsRowWidth(state.melds[me], me);
    const block = fitZoomBlockToShelf(
      riverZoomBlock(
        ([0, 1, 2, 3] as Seat[]).map((seat) => state.discards[seat].length),
        me,
      ),
      width,
    );
    const shelf = zoomMeldShelf(PORTRAIT_RIVER_SCALE, width, block);
    expect(shelf.scale, label).toBeGreaterThanOrEqual(SHELF_MIN_SCALE - 1e-9);
    const { preset } = riverZoomFrameFor(w, h, top, shelf.depth, block, foot);
    const slots = computeLayout(state, me, {
      ...OPTS,
      heldHand: FRAME,
      riverScale: PORTRAIT_RIVER_SCALE,
      heldMeldsShelf: true,
      hideWalls: true,
      zoomBlock: block,
    }).filter((sl): sl is TileSlot => !!sl);
    /** Screen bounds of a tile: its top face, or its whole box. */
    const bounds = (sl: TileSlot, whole: boolean) => {
      const half = (TILE_D / 2) * (sl.scale ?? 1);
      const pts = slotFootprint(sl).flatMap(([x, z]) =>
        (whole ? [sl.y - half, sl.y + half] : [sl.y + half]).map((y) =>
          projectPreset(preset, w, h, [x, y, z]),
        ),
      );
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      return {
        left: Math.min(...xs),
        right: Math.max(...xs),
        top: Math.min(...ys),
        bottom: Math.max(...ys),
      };
    };
    type Bounds = ReturnType<typeof bounds>;
    const gap = (a: Bounds, b: Bounds) =>
      Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom);
    const own = slots.filter((sl) => sl.zone === 'meld' && sl.seat === me);
    const river = slots.filter((sl) => sl.zone === 'discard');
    expect(own, label).toHaveLength(state.melds[me].flatMap((m) => m.tiles).length);
    expect(river, label).toHaveLength(counts.reduce((a, b) => a + b, 0));
    const faces = river.map((sl) => bounds(sl, false));
    const boxes = river.map((sl) => bounds(sl, true));
    // Every discard is on screen, wholly between the header and the hand.
    for (const b of boxes) {
      expect(b.left, label).toBeGreaterThanOrEqual(2);
      expect(b.right, label).toBeLessThanOrEqual(w - 2);
      expect(b.top, label).toBeGreaterThanOrEqual(ZOOM_HEADER_BOTTOM + top + 3);
      expect(heldHandTopPx(w, h, foot) - b.bottom, label).toBeGreaterThanOrEqual(8);
    }
    const flatY = Math.min(...own.map((sl) => sl.y));
    let face = Number.POSITIVE_INFINITY;
    let box = Number.POSITIVE_INFINITY;
    for (const sl of own) {
      const b = bounds(sl, true);
      expect(b.left, label).toBeGreaterThanOrEqual(2);
      expect(b.right, label).toBeLessThanOrEqual(w - 2);
      expect(heldHandTopPx(w, h, foot) - b.bottom, label).toBeGreaterThanOrEqual(8);
      face = Math.min(face, ...faces.map((d) => gap(b, d)));
      // A kong's fourth tile stands high enough to lean over a discard's side, never its face.
      if (sl.y < flatY + 1e-6) box = Math.min(box, ...boxes.map((d) => gap(b, d)));
    }
    expect(face, `${label}: discard faces`).toBeGreaterThan(1);
    expect(box, `${label}: whole tiles`).toBeGreaterThan(0);
  }

  for (const [w, h] of PHONES) {
    test(`no meld covers a discard, leaves the screen or nears the hand at ${w}×${h}`, () => {
      for (const counts of MIXES) for (const k of [0, 1, 2, 3, 4]) check(0, counts, k, w, h);
    });
  }
  test('the same under a notch and above a home bar', () => {
    for (const [w, h, top, foot] of [
      [390, 844, 47, 34],
      [430, 932, 59, 34],
      [375, 667, 20, 0],
    ] as const)
      for (const counts of MIXES) for (const k of [0, 2, 4]) check(0, counts, k, w, h, top, foot);
  });
  test('the same from every seat', () => {
    for (const me of [1, 2, 3] as Seat[])
      for (const counts of MIXES) for (const k of [0, 2, 3, 4]) check(me, counts, k, 412, 700);
  });
  test('only the last row of a portrait river of 20 or more shrinks, to the width of seven tiles', () => {
    const S = PORTRAIT_RIVER_SCALE;
    const m = riverMetrics(S);
    const rivers = (n: number, riverScale: number) =>
      computeLayout(table(0, [n, n, n, n], 0), 0, {
        ...OPTS,
        heldHand: FRAME,
        riverScale,
        hideWalls: true,
      }).filter((sl): sl is TileSlot => sl?.zone === 'discard');
    const place = (sl: TileSlot) => {
      const [lx, lz] = toLocal(sl.rel, sl.x, sl.z);
      const half = (TILE_W / 2) * (sl.scale ?? 1);
      return { left: lx - half, right: lx + half, lx, lz, scale: sl.scale ?? 1 };
    };
    for (const n of [1, 6, 13, 18, 19, 20, 22, 24]) {
      const block = riverZoomBlock([n, n, n, n], 0);
      const slots = rivers(n, S);
      const fit = riverLastRowFit(n, S);
      if (n < 20) expect(fit).toBe(1);
      else expect(fit).toBeLessThan(1);
      for (const rel of [0, 1, 2, 3]) {
        const river = slots.filter((sl) => sl.rel === rel).sort((a, b) => a.index - b.index);
        expect(river).toHaveLength(n);
        const tiles = river.map(place);
        tiles.forEach((t, i) => {
          const row = Math.min(RIVER_ROWS - 1, Math.floor(i / RIVER_COLS));
          const col = i - row * RIVER_COLS;
          expect(t.lz).toBeCloseTo(riverZ0(S) + row * m.pitchZ, 9);
          expect(t.scale).toBeCloseTo(row === RIVER_ROWS - 1 ? S * fit : S, 9);
          if (row < RIVER_ROWS - 1 || n < 20)
            expect(t.lx).toBeCloseTo((col - (RIVER_COLS - 1) / 2) * m.pitchX + m.shift, 9);
          if (col > 0) {
            // In reading order, never touching.
            expect(t.left - tiles[i - 1]!.right).toBeGreaterThan(0.03);
          } else expect(t.left).toBeCloseTo(tiles[0]!.left, 9);
        });
        if (n >= 20)
          expect(tiles[n - 1]!.right).toBeCloseTo(
            tiles[0]!.left + (RIVER_LAST_ROW_MAX - 1) * m.pitchX + TILE_W * S,
            9,
          );
        // The block's `leftNear` is where the left river's rows really end.
        if (rel === 3)
          for (let row = 0; row < RIVER_ROWS; row++) {
            const last = tiles.filter((t) => Math.abs(t.lz - riverZ0(S) - row * m.pitchZ) < 0.1);
            expect(block.leftNear![row]).toBeCloseTo(last.at(-1)?.right ?? 0, 9);
          }
      }
    }
    // Desktop and landscape: full size, one pitch apart, however many.
    const one = riverMetrics(1);
    expect(riverLastRowFit(24, 1)).toBe(1);
    for (const sl of rivers(24, 1)) {
      const col = sl.index < 18 ? sl.index % RIVER_COLS : sl.index - 12;
      expect(sl.scale).toBeUndefined();
      expect(place(sl).lx).toBeCloseTo((col - (RIVER_COLS - 1) / 2) * one.pitchX + one.shift, 9);
    }
  });
  test('the shelf moves only when the left river reaches it and the melds do not fit beside it', () => {
    const S = PORTRAIT_RIVER_SCALE;
    const widths = [1, 2, 3, 4].map((k) => k * 3.42 + (k - 1) * 0.3);
    const shelves = (counts: readonly number[], k: number) => {
      const width = widths[k - 1]!;
      const block = fitZoomBlockToShelf(riverZoomBlock(counts, 0), width);
      return {
        now: zoomMeldShelf(S, width, block),
        alone: zoomMeldShelf(S, width, { ...block, leftNear: undefined }),
        block,
      };
    };
    // Room for the full row: a left river of four, or an own river past its end.
    for (const counts of [
      [4, 4, 4, 4],
      [7, 6, 6, 5],
      [13, 12, 12, 12],
    ])
      for (const k of [1, 2, 3, 4]) {
        const { now, alone } = shelves(counts, k);
        expect(now).toEqual(alone);
      }
    // The left river's fifth tile: one meld stays put, two shrink in the
    // same row, three and four move past the river's end at their own size.
    const five = [5, 5, 5, 5];
    const rowTop = (s: ReturnType<typeof zoomMeldShelf>) => s.z - (TILE_H / 2) * s.scale;
    expect(shelves(five, 1).now).toEqual(shelves(five, 1).alone);
    const two = shelves(five, 2);
    expect(two.now.scale).toBeLessThan(two.alone.scale);
    expect(rowTop(two.now)).toBeCloseTo(rowTop(two.alone), 9);
    for (const k of [3, 4]) {
      const { now, alone, block } = shelves(five, k);
      expect(now.scale).toBe(alone.scale);
      expect(rowTop(now)).toBeCloseTo(block.leftNear![0]! + SHELF_GAP, 9);
      expect(now.depth).toBeCloseTo(now.z + (TILE_H / 2) * now.scale - block.near, 9);
    }
  });

  describe('the held hand’s empty row', () => {
    const SCREENS = [
      [320, 568, 0, 0],
      [360, 640, 0, 0],
      [412, 700, 0, 0],
      [375, 667, 20, 0],
      [390, 844, 47, 34],
      [412, 915, 0, 0],
      [430, 932, 59, 34],
    ] as const;
    /** The zoom as the shell builds it, and as it was with two rows always reserved. */
    function zoom(
      state: GameState,
      w: number,
      h: number,
      top: number,
      foot: number,
      spare: boolean,
    ) {
      const width = meldsRowWidth(state.melds[0], 0);
      const fitted = fitZoomBlockToShelf(
        riverZoomBlock(
          ([0, 1, 2, 3] as Seat[]).map((seat) => state.discards[seat].length),
          0,
        ),
        width,
      );
      const block = spare ? zoomBlockForHand(fitted, state.melds[0].length) : fitted;
      const shelf = zoomMeldShelf(PORTRAIT_RIVER_SCALE, width, block);
      const frame = riverZoomFrameFor(w, h, top, shelf.depth, block, foot);
      return { ...frame, held: heldHandFrameFor(frame.preset, w, h, undefined, foot), block };
    }
    /** Screen bounds of every tile, turned as the scene turns it. */
    function onScreen(
      state: GameState,
      z: ReturnType<typeof zoom>,
      w: number,
      h: number,
      drawnTileId: number | null = null,
    ) {
      const tiles = computeLayout(state, 0, {
        ...OPTS,
        drawnTileId,
        heldHand: z.held,
        riverScale: PORTRAIT_RIVER_SCALE,
        heldMeldsShelf: true,
        hideWalls: true,
        hideSideSeats: true,
        zoomBlock: z.block,
      }).filter((sl): sl is TileSlot => !!sl);
      return tiles.map((sl) => {
        const q = slotQuaternion(sl, new Quaternion());
        const k = (sl.scale ?? 1) / 2;
        const pts = [-1, 1].flatMap((a) =>
          [-1, 1].flatMap((b) =>
            [-1, 1].map((c) => {
              const v = new Vector3(a * TILE_W * k, b * TILE_H * k, c * TILE_D * k)
                .applyQuaternion(q)
                .add(new Vector3(sl.x, sl.y, sl.z));
              return projectPreset(z.preset, w, h, [v.x, v.y, v.z]);
            }),
          ),
        );
        const xs = pts.map((p) => p.x);
        const ys = pts.map((p) => p.y);
        return {
          id: sl.id,
          zone: sl.zone,
          left: Math.min(...xs),
          right: Math.max(...xs),
          top: Math.min(...ys),
          bottom: Math.max(...ys),
        };
      });
    }

    test('three or more melds make the zoom larger on short phones, fewer change nothing', () => {
      for (const counts of MIXES)
        for (const [w, h, top, foot] of SCREENS)
          for (const k of [0, 1, 2, 3, 4]) {
            const label = `${w}×${h}, discards ${counts}, ${k} melds`;
            const state = table(0, counts, k);
            const before = zoom(state, w, h, top, foot, false);
            const now = zoom(state, w, h, top, foot, true);
            if (k < 3) {
              expect(now, label).toEqual(before);
              continue;
            }
            expect(now.xHalf, label).toBeLessThanOrEqual(before.xHalf + 1e-9);
            if (h <= 700) expect(before.xHalf / now.xHalf, label).toBeGreaterThan(1.08);
            else if (h === 915) expect(now.xHalf, label).toBeCloseTo(before.xHalf, 9);
          }
    });
    test('the larger zoom keeps its clearances, and the hand its place', () => {
      for (const counts of MIXES)
        for (const [w, h, top, foot] of SCREENS)
          for (const k of [3, 4]) {
            const label = `${w}×${h}, discards ${counts}, ${k} melds`;
            const state = table(0, counts, k);
            const now = zoom(state, w, h, top, foot, true);
            const tiles = onScreen(state, now, w, h);
            const hand = tiles.filter((t) => t.zone === 'hand');
            const board = tiles.filter((t) => t.zone === 'meld' || t.zone === 'discard');
            expect(hand, label).toHaveLength(13 - 3 * k);
            const handTop = Math.min(...hand.map((t) => t.top));
            for (const t of board) {
              expect(t.left, label).toBeGreaterThanOrEqual(2);
              expect(t.right, label).toBeLessThanOrEqual(w - 2);
              expect(t.top, label).toBeGreaterThanOrEqual(ZOOM_HEADER_BOTTOM + top + 3);
              expect(handTop - t.bottom, label).toBeGreaterThanOrEqual(8);
            }
            const before = onScreen(state, zoom(state, w, h, top, foot, false), w, h);
            for (const t of hand) {
              const was = before.find((b) => b.id === t.id)!;
              for (const edge of ['left', 'right', 'top', 'bottom'] as const)
                expect(Math.abs(t[edge] - was[edge]), label).toBeLessThan(0.1);
            }
          }
    });
    test('the zoom holds through draws, discards and claims, and moves once for the third meld', () => {
      const [w, h] = [412, 700];
      const at = (counts: readonly number[], k: number) => {
        const state = table(0, counts, k);
        return zoom(state, w, h, 0, 0, true).block;
      };
      // Drawing and discarding never bring the second row back.
      for (const k of [3, 4])
        for (const drawn of [false, true])
          expect(heldRowSplit(13 - 3 * k + (drawn ? 1 : 0), drawn)).toHaveLength(1);
      expect(heldRowSplit(13 - 3 * 2, false)).toHaveLength(2);
      const two = growZoomBlock(null, at([8, 8, 8, 8], 2));
      expect(two.oneHeldRow).toBeUndefined();
      const three = growZoomBlock(two, at([8, 8, 8, 7], 3));
      expect(three.oneHeldRow).toBe(true);
      // The same block, so the camera is not even set again.
      expect(growZoomBlock(three, at([8, 8, 8, 7], 3))).toBe(three);
      expect(growZoomBlock(three, at([8, 7, 8, 7], 3))).toBe(three);
      expect(growZoomBlock(three, at([8, 8, 8, 7], 4)).oneHeldRow).toBe(true);
    });
  });
});
