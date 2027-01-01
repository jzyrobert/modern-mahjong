import { emptyState, type GameState, startHand, tileId } from '@mahjong/game-logic';
import { Scene, Texture, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CameraRig } from '../core/camera';
import type { Loop } from '../core/loop';
import { QUALITY_PROFILES } from '../core/quality';
import type { SceneContext } from '../core/SceneHost';
import {
  getRiverInterior,
  getSoftKeepOuts,
  publishRiverInterior,
  publishSoftKeepOuts,
} from '../core/sceneRects';
import { setSpotlightTiles } from '../core/spotlight';
import { cameraFor, heldHandFrameFor, riverZoomCameraFor } from './cameraPresets';
import { CHIP_RAIL_SPOT, dealerChipLocal, RAIL_TOP } from './layout';
import type { ScreenRect } from './picking';
import {
  acquireTableScene,
  CHIP_H,
  CHIP_RADIUS,
  releaseTableScene,
  type SyncInput,
  TableScene,
} from './TableScene';

vi.mock('../tiles/faceAtlas', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../tiles/faceAtlas')>();
  return {
    ...actual,
    buildFaceAtlas: () => ({ texture: new Texture() }),
  };
});

function stubCanvas2d(): void {
  const gradient = { addColorStop: vi.fn() };
  const base: Record<string, unknown> = {
    createLinearGradient: vi.fn(() => gradient),
    createRadialGradient: vi.fn(() => gradient),
    createImageData: vi.fn((w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
      width: w,
      height: h,
    })),
    measureText: vi.fn(() => ({ width: 20 })),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
    globalAlpha: 1,
    shadowColor: '',
    shadowBlur: 0,
  };
  const ctx2d = new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      const fn = vi.fn();
      target[prop as string] = fn;
      return fn;
    },
  }) as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx2d);
}

function makeContext(opts: { pooled?: boolean; reducedMotion?: boolean } = {}): SceneContext {
  const canvas = document.createElement('canvas');
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: 1280,
    bottom: 720,
    width: 1280,
    height: 720,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  const renderer = {
    domElement: canvas,
    capabilities: { getMaxAnisotropy: () => 4 },
    shadowMap: { autoUpdate: false, needsUpdate: false, enabled: false, type: 0 },
  } as unknown as WebGLRenderer;
  const preset = cameraFor(1280, 720, 0);
  return {
    renderer,
    scene: new Scene(),
    rig: new CameraRig(preset, 1280 / 720),
    loop: {
      requestRender: vi.fn(),
      renderNow: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      add: vi.fn(() => () => {}),
    } as unknown as Loop,
    quality: QUALITY_PROFILES.low,
    reducedMotion: opts.reducedMotion ?? false,
    canvas,
    size: { width: 1280, height: 720 },
    pooled: opts.pooled ?? true,
    onDestroy: new Set(),
  };
}

function baseSync(overrides: Partial<SyncInput> = {}): SyncInput {
  const state = startHand(emptyState(), 42, 0).state;
  return {
    state,
    me: 0,
    sortMode: 'suit',
    manualOrder: [],
    drawnTileId: null,
    latestDiscardId: null,
    hintTileId: null,
    needsDraw: false,
    shuffling: false,
    snap: true,
    ...overrides,
  };
}

beforeEach(() => {
  stubCanvas2d();
  publishRiverInterior(null);
  publishSoftKeepOuts([]);
  setSpotlightTiles([]);
});

afterEach(() => {
  publishRiverInterior(null);
  publishSoftKeepOuts([]);
  setSpotlightTiles([]);
  vi.restoreAllMocks();
});

describe('TableScene pooled hygiene, transformsDirty split, and soft keep-outs', () => {
  test('reset() clears portrait river-zoom felt scale, sunk rail, interior cache, and honors snap in sync()', () => {
    const ctx = makeContext({ pooled: true, reducedMotion: false });
    const scene = acquireTableScene(ctx, {
      felt: 'sage',
      tileBack: 'cream',
      reducedMotion: false,
    });

    // Snap into portrait river zoom (hideWalls: true): felt scales to 2x and rail hides below plane.
    scene.sync(baseSync({ hideWalls: true, snap: true }), 100);
    const felt = ctx.scene.getObjectByName('felt')!;
    const rail = ctx.scene.getObjectByName('rail')!;
    expect(felt.scale.x).toBeCloseTo(2, 4);
    expect(rail.visible).toBe(false);
    expect(rail.position.y).toBeLessThan(0);

    // First update publishes river interior & soft keep-outs.
    scene.update(0.016, 116);
    expect(getRiverInterior()).not.toBeNull();

    // Release (park) must clear published sceneRects so stale bounds never leak.
    releaseTableScene(ctx, scene);
    expect(getRiverInterior()).toBeNull();
    expect(getSoftKeepOuts()).toEqual([]);

    // Re-acquiring from the pool runs reset() — rail & felt must return to normal table state.
    const reacquired = acquireTableScene(ctx, {
      felt: 'jade',
      tileBack: 'blue',
      reducedMotion: false,
    });
    expect(reacquired).toBe(scene);
    expect(felt.scale.x).toBe(1);
    expect(rail.visible).toBe(true);
    expect(rail.position.y).toBe(0);

    // Even with the exact same camera matrix, reset() cleared interiorPublished / interiorCam
    // so the next update re-publishes river interior and soft keep-outs.
    reacquired.sync(baseSync({ hideWalls: false, snap: true }), 200);
    reacquired.update(0.016, 216);
    expect(getRiverInterior()).not.toBeNull();
    expect(getSoftKeepOuts().length).toBeGreaterThan(0);

    reacquired.dispose();
  });

  test('non-geometric discard glow, hint breathe, and tutorial spotlight keep transformsDirty false', () => {
    const ctx = makeContext({ pooled: false, reducedMotion: false });
    const scene = new TableScene(ctx, {
      felt: 'sage',
      tileBack: 'cream',
      reducedMotion: false,
    });
    const state = startHand(emptyState(), 7, 0).state;
    const handTile = state.hands[0][0]!;
    const discardTile = state.wall[0]!;
    // Give seat 0 a discard so latestDiscardId pulses.
    const nextState = {
      ...state,
      discards: [[discardTile], [], [], []] as typeof state.discards,
      wall: state.wall.slice(1),
    };

    scene.sync(
      baseSync({
        state: nextState,
        latestDiscardId: tileId(discardTile),
        hintTileId: tileId(handTile),
        snap: true,
      }),
      100,
    );

    // Run frames until hover/hint lift settles; hint frame & discard glow continue breathing.
    let t = 116;
    for (let i = 0; i < 60; i++) {
      scene.update(0.05, t);
      t += 50;
    }

    // Now trigger tutorial spotlight too (pure highlight pulse).
    setSpotlightTiles([tileId(handTile)]);
    const live = scene.update(0.016, t);
    expect(live).toBe('calm');
    expect(scene.transformsDirty).toBe(false);

    // Next frame of spotlight + discard pulse + hint breathe stays live without dirtying transforms.
    const live2 = scene.update(0.016, t + 16);
    expect(live2).toBe('calm');
    expect(scene.transformsDirty).toBe(false);

    // Actual geometric change (hovering a tile) sets transformsDirty true.
    scene.setHover(tileId(state.hands[0][1]!));
    scene.update(0.016, t + 32);
    expect(scene.transformsDirty).toBe(true);

    scene.dispose();
  });

  test('a move starts on its first frame, and a slide after a rest is not over at once', () => {
    const ctx = makeContext({ pooled: false, reducedMotion: false });
    const scene = new TableScene(ctx, { felt: 'sage', tileBack: 'cream', reducedMotion: false });
    const { state } = startHand(emptyState(), 7, 0);
    scene.sync(baseSync({ state, snap: true }), 100);
    for (let t = 116; t < 1116; t += 16) scene.update(0.016, t);
    expect(scene.update(0.016, 1116)).toBe(false);

    const discard = state.hands[0][0]!;
    const next = {
      ...state,
      hands: { ...state.hands, 0: state.hands[0].slice(1) },
      discards: { ...state.discards, 0: [discard] },
    };
    const at = (id: number) => {
      const tile = scene.debugSnapshot(0).tiles.find((t) => t.id === id)!;
      return [tile.x, tile.z];
    };
    const ids = [tileId(discard), ...next.hands[0].map(tileId)];
    const start = ids.map(at);
    // The table rested for seconds, and the page takes 60 ms to render the move.
    scene.sync(baseSync({ state: next, snap: false }), 9000);
    scene.update(0.016, 9060);
    expect(at(ids[0]!)).toEqual(start[0]);
    const moved = (i: number) => Math.hypot(...at(ids[i]!).map((v, k) => v - start[i]![k]!));
    const first = ids.slice(1).map((_, i) => moved(i + 1));
    for (let t = 9076; t < 11000; t += 16) scene.update(0.016, t);
    const last = ids.slice(1).map((_, i) => moved(i + 1));
    expect(Math.max(...last)).toBeGreaterThan(0.1);
    for (const [i, d] of first.entries()) expect(d).toBeLessThanOrEqual(last[i]! * 0.4 + 0.02);
    scene.dispose();
  });

  test('publishes updated soft keep-outs on stationary camera once tiles settle', () => {
    const ctx = makeContext({ pooled: false, reducedMotion: false });
    const scene = new TableScene(ctx, {
      felt: 'sage',
      tileBack: 'cream',
      reducedMotion: false,
    });
    const state = startHand(emptyState(), 99, 0).state;

    scene.sync(baseSync({ state, snap: true }), 100);
    scene.update(0.016, 116);
    const initialKeepOuts = getSoftKeepOuts();
    expect(initialKeepOuts.length).toBeGreaterThan(0);

    // Remove the walls without moving the camera (e.g. hideWalls: true, snap: true).
    // Previously `if (this.posesDirty || !this.interiorPublished)` was unreachable so
    // softKeepOuts stayed stuck at the old wall & dealer-chip bounds.
    scene.sync(baseSync({ state, hideWalls: true, snap: true }), 200);
    scene.update(0.016, 216);
    expect(getSoftKeepOuts()).toEqual([]);

    scene.dispose();
  });

  test('includes deadWall tiles and staggered near-wall overhang via slot.rel (seed 5 basics-4)', () => {
    const ctx = makeContext({ pooled: false, reducedMotion: false });
    const scene = new TableScene(ctx, {
      felt: 'sage',
      tileBack: 'cream',
      reducedMotion: false,
    });
    // Seed 5 / dealer 0 (the `basics` lesson): the near wall (rel 0) holds all 14
    // dead-wall tiles plus 4 staggered live overhang tiles, while the left wall (rel 3)
    // is empty and the next live draw comes off the far wall's (rel 2) left overhang.
    const { state } = startHand(emptyState(), 5, 0);
    const afterFirstBotDraw = {
      ...state,
      wall: state.wall.slice(0, -1),
    };

    scene.sync(baseSync({ state: afterFirstBotDraw, snap: true }), 100);
    scene.update(0.016, 116);
    const keepOuts = getSoftKeepOuts();
    // Near wall run (14 deadWall + 4 live overhang tiles) + dealer chip = 2 bounds.
    expect(keepOuts.length).toBe(2);
    // Near-wall run spans multiple tiles horizontally, not a single 24px far-wall tile.
    const nearWallRect = keepOuts[0]!;
    expect(nearWallRect.right - nearWallRect.left).toBeGreaterThan(100);

    scene.dispose();
  });

  test("the user's fourth meld lifts the dealer chip onto the rail, and the zoom sinks and returns it", () => {
    const ctx = makeContext({ pooled: true });
    const options = { felt: 'sage', tileBack: 'cream', reducedMotion: false } as const;
    const scene = acquireTableScene(ctx, options);
    const { state } = startHand(emptyState(), 42, 0);
    const pool = [...state.hands[0], ...state.hands[1]];
    const withMelds = (count: number): GameState => ({
      ...state,
      hands: { ...state.hands, 0: pool.slice(-2), 1: [] },
      melds: {
        ...state.melds,
        0: Array.from({ length: count }, (_, i) => ({
          kind: 'peng' as const,
          tiles: pool.slice(i * 3, i * 3 + 3),
          from: 3 as const,
        })),
      },
    });
    const held = {
      heldHand: heldHandFrameFor(cameraFor(412, 700), 412, 700),
      riverScale: 1.36,
    };
    const chip = ctx.scene.getObjectByName('dealer-marker')!;
    const [feltX, feltZ] = dealerChipLocal(1.36, CHIP_RADIUS);
    const expectAt = (x: number, base: number, z: number) => {
      expect(chip.visible).toBe(true);
      expect(chip.castShadow).toBe(true);
      expect(chip.position.x).toBeCloseTo(x, 6);
      expect(chip.position.y).toBeCloseTo(base + CHIP_H / 2, 6);
      expect(chip.position.z).toBeCloseTo(z, 6);
    };
    const onRail = [CHIP_RAIL_SPOT[0], RAIL_TOP, CHIP_RAIL_SPOT[1]] as const;

    scene.sync(baseSync({ ...held, state: withMelds(3) }), 100);
    expectAt(feltX, 0, feltZ);
    scene.sync(baseSync({ ...held, state: withMelds(4) }), 200);
    expectAt(...onRail);

    // Into the zoom frame by frame: only ever down, and never above the
    // wood by more than its own height; then under the felt and gone.
    const rail = ctx.scene.getObjectByName('rail')!;
    let now = 300;
    const settle = (direction: 1 | -1) => {
      for (let i = 0; i < 120; i++) {
        const before = chip.position.y;
        now += 16;
        scene.update(0.016, now);
        expect((chip.position.y - before) * direction).toBeGreaterThanOrEqual(0);
        const overWood = chip.position.y + CHIP_H / 2 - (RAIL_TOP + rail.position.y);
        expect(overWood).toBeLessThanOrEqual(CHIP_H + 1e-9);
      }
    };
    const zoomed = { ...held, state: withMelds(4), snap: false, heldMeldsShelf: true };
    scene.sync(baseSync({ ...zoomed, hideWalls: true }), now);
    settle(-1);
    expect(chip.visible).toBe(false);
    expect(chip.castShadow).toBe(false);
    expect(chip.position.y + CHIP_H / 2).toBeLessThan(0);

    // And back to the rail, not to the felt.
    scene.sync(baseSync({ ...held, state: withMelds(4), snap: false }), now);
    settle(1);
    expectAt(...onRail);

    // Other views keep the felt, and so does the next hand on a pooled scene.
    scene.sync(baseSync({ riverScale: 1.36, state: withMelds(4) }), now);
    expectAt(feltX, 0, feltZ);
    scene.sync(baseSync({ ...held, state: withMelds(4) }), now);
    releaseTableScene(ctx, scene);
    const again = acquireTableScene(ctx, options);
    again.sync(baseSync({ ...held, state: withMelds(0) }), 100);
    expectAt(feltX, 0, feltZ);
    again.dispose();
  });
});

describe('the held hand through the portrait river zoom', () => {
  const FRAME_MS = 1000 / 60;
  const options = {
    felt: 'sage' as const,
    tileBack: 'mint' as const,
    tileAssist: false,
  };

  /** A phone's table with the camera, the scene and the clock stepped as `SceneHost` does. */
  function phone(w: number, h: number, reducedMotion = false) {
    const ctx = makeContext({ reducedMotion });
    ctx.size.width = w;
    ctx.size.height = h;
    ctx.rig.setAspect(w / h);
    ctx.rig.snap(cameraFor(w, h));
    ctx.rig.halfLife = reducedMotion ? 0.04 : 0.24;
    ctx.rig.parallaxEnabled = false;
    const scene = new TableScene(ctx, { ...options, reducedMotion });
    let now = 1000;
    let zoomed = false;
    const lay = (over: Partial<SyncInput> = {}) => {
      const preset = zoomed ? riverZoomCameraFor(w, h) : cameraFor(w, h);
      ctx.rig.setPreset(preset);
      scene.sync(
        baseSync({
          snap: false,
          heldHand: heldHandFrameFor(preset, w, h),
          riverScale: 1.36,
          hideWalls: zoomed,
          heldMeldsShelf: zoomed,
          ...over,
        }),
        now,
      );
    };
    const step = () => {
      now += FRAME_MS;
      const rig = ctx.rig.update(FRAME_MS / 1000, now);
      return scene.update(FRAME_MS / 1000, now) || rig;
    };
    lay({ snap: true });
    step();
    return {
      ctx,
      scene,
      lay,
      step,
      now: () => now,
      settle: () => {
        for (let i = 0; i < 400; i++) step();
      },
      zoom: (on: boolean, over: Partial<SyncInput> = {}) => {
        zoomed = on;
        lay(over);
      },
      hand: () =>
        new Map(
          scene
            .debugSnapshot(now)
            .tiles.filter((t) => t.zone === 'hand')
            .map((t) => [t.id, { ...scene.tileRect(t.id)! }]),
        ),
    };
  }

  /** The furthest any edge of any tile lies from where it was, CSS px. */
  function drift(a: Map<number, ScreenRect>, b: Map<number, ScreenRect>): number {
    expect([...a.keys()].sort()).toEqual([...b.keys()].sort());
    let most = 0;
    for (const [id, p] of a) {
      const q = b.get(id)!;
      most = Math.max(
        most,
        Math.abs(p.left - q.left),
        Math.abs(p.top - q.top),
        Math.abs(p.left + p.width - q.left - q.width),
        Math.abs(p.top + p.height - q.top - q.height),
      );
    }
    return most;
  }

  const sizes = [
    [320, 568],
    [360, 640],
    [412, 700],
    [412, 915],
  ] as const;
  const cases = sizes.flatMap(([w, h]) => [false, true].map((reduced) => [w, h, reduced] as const));

  test.each(cases)(
    '%i×%i, reduced motion %s: every frame, both ways and reversed',
    (w, h, reduced) => {
      const p = phone(w, h, reduced);
      const rest = p.hand();
      expect(rest.size).toBeGreaterThanOrEqual(13);
      const ids = [...rest.keys()];
      const goals = () =>
        new Map(
          ids.map((id) => [id, { ...p.scene.handSlotRects(id, p.ctx.rig.goalCamera())!.goal! }]),
        );
      const restGoals = goals();
      const run = (on: boolean, frames: number) => {
        const before = p.scene.projectPoint(5, 0, 5);
        p.zoom(on);
        expect(drift(p.hand(), rest)).toBeLessThan(0.1);
        for (let i = 0; i < frames; i++) {
          p.step();
          expect(drift(p.hand(), rest)).toBeLessThan(0.1);
          // The tutorial's rect of the hand holds still as well.
          expect(drift(goals(), restGoals)).toBeLessThan(0.1);
        }
        const after = p.scene.projectPoint(5, 0, 5);
        // The table did move, or the hand's stillness would show nothing.
        expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(2);
      };
      run(true, 200);
      run(false, 200);
      const part = reduced ? 3 : 10;
      run(true, part);
      run(false, part - 1);
      run(true, part);
      run(false, 200);
      p.scene.dispose();
    },
  );

  test('a still table does no work for it', () => {
    const p = phone(412, 700);
    p.zoom(true);
    p.settle();
    const request = vi.mocked(p.ctx.loop.requestRender);
    request.mockClear();
    for (let i = 0; i < 5; i++) {
      expect(p.step()).toBe(false);
      expect(p.scene.transformsDirty).toBe(false);
    }
    expect(request).not.toHaveBeenCalled();
    p.scene.dispose();
  });

  test('a sort mid-zoom springs across the screen as it does at rest', () => {
    const still = phone(412, 700);
    const moving = phone(412, 700);
    const manualOrder = [...still.hand().keys()].reverse();
    moving.zoom(true);
    for (let i = 0; i < 8; i++) {
      still.step();
      moving.step();
    }
    const sorted = { sortMode: 'manual' as const, manualOrder };
    const from = still.hand();
    still.lay(sorted);
    moving.lay(sorted);
    still.step();
    moving.step();
    expect(drift(still.hand(), from)).toBeGreaterThan(5);
    for (let i = 0; i < 120; i++) {
      expect(drift(moving.hand(), still.hand())).toBeLessThan(0.1);
      still.step();
      moving.step();
    }
    still.scene.dispose();
    moving.scene.dispose();
  });

  test('a carried tile stays under a finger that rests, and goes home when let go', () => {
    const p = phone(412, 700);
    const rest = p.hand();
    const id = [...rest.keys()][3]!;
    const r = rest.get(id)!;
    p.scene.setDraggedTile(id, r.left + r.width / 2 + 30, r.top - 40);
    for (let i = 0; i < 60; i++) p.step();
    const carried = p.hand();
    expect(Math.abs(carried.get(id)!.top - r.top)).toBeGreaterThan(20);
    p.zoom(true);
    for (let i = 0; i < 12; i++) {
      p.step();
      expect(drift(p.hand(), carried)).toBeLessThan(0.1);
    }
    p.scene.setDraggedTile(null);
    p.settle();
    expect(drift(p.hand(), rest)).toBeLessThan(0.1);
    p.scene.dispose();
  });

  test.each([false, true])(
    'a win left part-way settles where it plays out, from zoom %s',
    (zoomed) => {
      const dealt = baseSync().state;
      const winning = dealt.hands[1][0]!;
      const discarded: GameState = {
        ...dealt,
        hands: { ...dealt.hands, 0: dealt.hands[0].slice(1), 1: dealt.hands[1].slice(1) },
        discards: { ...dealt.discards, 0: [dealt.hands[0][0]!], 1: [winning] },
      };
      const won: GameState = {
        ...discarded,
        phase: 'resolved',
        hands: { ...discarded.hands, 0: [...discarded.hands[0], winning] },
        discards: { ...discarded.discards, 1: [] },
      };
      const leave = () => {
        const p = phone(412, 700);
        p.zoom(zoomed, { state: discarded });
        p.settle();
        p.zoom(false, { state: won });
        for (let i = 0; i < 6; i++) p.step();
        return p;
      };
      const table = (p: ReturnType<typeof phone>) =>
        new Map(
          p.scene
            .debugSnapshot(p.now())
            .tiles.filter((t) => t.zone !== null)
            .map((t) => [t.id, { ...p.scene.tileRect(t.id)! }]),
        );
      const played = leave();
      played.settle();
      const rest = table(played);

      const left = leave();
      const id = tileId(winning);
      const only = (m: Map<number, ScreenRect>) => new Map([[id, m.get(id)!]]);
      expect(left.scene.debugSnapshot(left.now()).flights).toBeGreaterThan(20);
      expect(drift(only(table(left)), only(rest))).toBeGreaterThan(20);
      left.scene.settle(left.now());
      expect(left.scene.debugSnapshot(left.now()).flights).toBe(0);
      expect(drift(table(left), rest)).toBeLessThan(0.1);
      for (let i = 0; i < 5; i++) {
        expect(left.step()).toBe(false);
        expect(drift(table(left), rest)).toBeLessThan(0.1);
      }
      played.scene.dispose();
      left.scene.dispose();
    },
  );

  test('a discard and a draw mid-zoom land where they land at rest', () => {
    const dealt = baseSync().state;
    const thrown = dealt.hands[0][0]!;
    const drawn = dealt.wall[dealt.wall.length - 1]!;
    const afterDiscard: GameState = {
      ...dealt,
      hands: { ...dealt.hands, 0: dealt.hands[0].slice(1) },
      discards: { ...dealt.discards, 0: [thrown] },
    };
    const afterDraw: GameState = {
      ...afterDiscard,
      hands: { ...afterDiscard.hands, 0: [...afterDiscard.hands[0], drawn] },
      wall: dealt.wall.slice(0, -1),
    };
    const play = (zooming: boolean) => {
      const p = phone(412, 915);
      const lay = (over: Partial<SyncInput>) => (zooming ? p.zoom(false, over) : p.lay(over));
      if (zooming) {
        p.zoom(true);
        p.settle();
        p.zoom(false);
        for (let i = 0; i < 6; i++) p.step();
      }
      lay({ state: afterDiscard });
      for (let i = 0; i < 6; i++) p.step();
      expect(p.scene.debugSnapshot(p.now()).flights).toBeGreaterThan(0);
      lay({ state: afterDraw, drawnTileId: tileId(drawn) });
      for (let i = 0; i < 6; i++) p.step();
      p.settle();
      const river = p.scene.debugSnapshot(p.now()).tiles.find((t) => t.id === tileId(thrown))!;
      const hand = p.hand();
      p.scene.dispose();
      return { river, hand };
    };
    const still = play(false);
    const moving = play(true);
    expect(moving.river.zone).toBe('discard');
    expect([moving.river.x, moving.river.y, moving.river.z]).toEqual([
      still.river.x,
      still.river.y,
      still.river.z,
    ]);
    expect(moving.hand.has(tileId(drawn))).toBe(true);
    expect(drift(moving.hand, still.hand)).toBeLessThan(0.1);
  });
});
