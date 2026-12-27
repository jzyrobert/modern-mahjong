import { emptyState, type Meld, type Seat, startHand } from '@mahjong/game-logic';
import { act, createElement, type ReactNode, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useGame } from '../../state/game';
import type { CameraPreset } from '../core/camera';
import type { SceneContext, SceneHandle, SceneHostProps } from '../core/SceneHost';
import { matchRowFor } from '../table/cameraPresets';
import { SIDE_MELD_GAP_BEHIND, SIDE_WALL_IN_LOW } from '../table/layout';
import type { SyncInput, TableScene } from '../table/TableScene';
import { replayCameraFor, replaySyncTuning } from './layout';
import { ReplayTable3D } from './ReplayTable3D';

const windowDims = { width: 1280, height: 720 };

vi.mock('react-native', () => ({
  useWindowDimensions: () => windowDims,
}));

const hostLog: {
  rebuildKeys: (string | undefined)[];
  maxDprs: (number | undefined)[];
  builds: number;
  lastHandle: SceneHandle | null;
  lastCtx: SceneContext | null;
  snaps: CameraPreset[];
  presets: CameraPreset[];
} = {
  rebuildKeys: [],
  maxDprs: [],
  builds: 0,
  lastHandle: null,
  lastCtx: null,
  snaps: [],
  presets: [],
};

const fakeScene = {
  sync: vi.fn((_input: SyncInput, _now: number) => {}),
  update: vi.fn(() => false),
  setQuality: vi.fn(),
  setSkins: vi.fn(),
  setFaceAssist: vi.fn(),
  debugSnapshot: vi.fn(() => ({ now: 0, tiles: [], flights: 0, hint: null, chip: null })),
};

const acquireSpy = vi.fn((..._args: unknown[]) => fakeScene as unknown as TableScene);
const releaseSpy = vi.fn((..._args: unknown[]) => {});

vi.mock('../core/SceneHost', () => ({
  SceneHost: (props: SceneHostProps) => {
    hostLog.rebuildKeys.push(props.rebuildKey);
    hostLog.maxDprs.push(props.maxDpr);
    // Mimic SceneHost's rebuildKey dependency contract (maxDpr does not rebuild).
    // biome-ignore lint/correctness/useExhaustiveDependencies: test double
    useEffect(() => {
      hostLog.builds++;
      let goal: CameraPreset = props.initialCamera;
      const ctx = {
        size: { width: windowDims.width, height: windowDims.height },
        reducedMotion: true,
        rig: {
          get goalPreset() {
            return goal;
          },
          snap: vi.fn((p: CameraPreset) => {
            goal = p;
            hostLog.snaps.push(p);
          }),
          setPreset: vi.fn((p: CameraPreset) => {
            goal = p;
            hostLog.presets.push(p);
          }),
          setPointer: vi.fn(),
          halfLife: 0.24,
          parallaxStrength: 0,
          parallaxHalfLife: 0,
        },
        loop: { requestRender: vi.fn() },
      } as unknown as SceneContext;
      const handle: SceneHandle = props.build(ctx);
      hostLog.lastCtx = ctx;
      hostLog.lastHandle = handle;
      return () => {
        hostLog.lastCtx = null;
        hostLog.lastHandle = null;
        handle.dispose();
      };
    }, [props.rebuildKey]);
    return null;
  },
}));

vi.mock('../table/TableScene', () => ({
  TABLE_POOL_KEY: 'table',
  acquireTableScene: (...args: unknown[]) => acquireSpy(...args),
  releaseTableScene: (...args: unknown[]) => releaseSpy(...args),
}));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

let root: DomRoot;
let container: HTMLElement;

beforeEach(async () => {
  windowDims.width = 1280;
  windowDims.height = 720;
  hostLog.rebuildKeys = [];
  hostLog.maxDprs = [];
  hostLog.builds = 0;
  hostLog.lastHandle = null;
  hostLog.lastCtx = null;
  hostLog.snaps = [];
  hostLog.presets = [];
  acquireSpy.mockClear();
  releaseSpy.mockClear();
  fakeScene.setSkins.mockClear();
  fakeScene.setFaceAssist.mockClear();
  fakeScene.sync.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  useGame.setState((s) => ({
    settings: { ...s.settings, felt: 'sage', tileBack: 'cream', tileAssist: false },
  }));
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (container: Element) => DomRoot;
  };
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ReplayTable3D skin toggles', () => {
  test('keeps rebuildKey stable and calls setSkins() without rebuilding SceneHost', async () => {
    const props = {
      state: emptyState(),
      me: 0 as const,
      revealAll: false,
      concealOwn: false,
      drawnTileId: null,
      latestDiscardId: null,
      topInset: 0,
    };

    await act(async () => root.render(createElement(ReplayTable3D, props)));
    expect(hostLog.builds).toBe(1);
    expect(acquireSpy).toHaveBeenCalledTimes(1);
    expect(hostLog.rebuildKeys.at(-1)).toBe('replay');

    fakeScene.setSkins.mockClear();

    await act(async () => {
      useGame.setState((s) => ({
        settings: { ...s.settings, felt: 'ocean', tileBack: 'plum' },
      }));
    });

    expect(hostLog.builds).toBe(1);
    expect(acquireSpy).toHaveBeenCalledTimes(1);
    expect(releaseSpy).not.toHaveBeenCalled();
    expect(hostLog.rebuildKeys.every((k) => k === 'replay')).toBe(true);
    expect(fakeScene.setSkins).toHaveBeenCalledWith('ocean', 'plum');
  });

  test('derives maxDpr from useWindowDimensions and updates across rotation without rebuilding', async () => {
    windowDims.width = 390;
    windowDims.height = 844;
    const props = {
      state: emptyState(),
      me: 0 as const,
      revealAll: false,
      concealOwn: false,
      drawnTileId: null,
      latestDiscardId: null,
      topInset: 0,
    };

    await act(async () => root.render(createElement(ReplayTable3D, props)));
    expect(hostLog.builds).toBe(1);
    expect(hostLog.maxDprs.at(-1)).toBe(2);

    // Rotate to phone landscape: maxDpr clears while SceneHost keeps its build.
    windowDims.width = 844;
    windowDims.height = 390;
    await act(async () => root.render(createElement(ReplayTable3D, { ...props })));
    expect(hostLog.builds).toBe(1);
    expect(releaseSpy).not.toHaveBeenCalled();
    expect(hostLog.maxDprs.at(-1)).toBeUndefined();
  });

  test('forwards phone portrait and landscape wall/meld seam tuning and matchRowFor into sync and camera', async () => {
    const dealt = startHand(emptyState(), 5, 0).state;
    const melds: Meld[] = [{ kind: 'peng', tiles: dealt.hands[0].slice(0, 3), from: 1 as Seat }];
    const stateWithMeld = {
      ...dealt,
      hands: { ...dealt.hands, 0: dealt.hands[0].slice(3) },
      melds: { ...dealt.melds, 0: melds },
    };

    // Phone portrait: sideSeamCamera, sideSeamFelt, rows, sideWallIn: 0.
    windowDims.width = 412;
    windowDims.height = 700;
    const props = {
      state: stateWithMeld,
      me: 0 as const,
      revealAll: false,
      concealOwn: false,
      drawnTileId: null,
      latestDiscardId: null,
      topInset: 0,
    };

    await act(async () => root.render(createElement(ReplayTable3D, props)));
    const portraitPreset = replayCameraFor(412, 700, 0, {
      ...matchRowFor('phone-portrait', melds),
      insetLeft: 0,
      insetRight: 0,
    });
    const portraitSync = fakeScene.sync.mock.calls.at(-1)?.[0];
    expect(portraitSync).toMatchObject(
      replaySyncTuning('phone-portrait', true, {
        preset: portraitPreset,
        width: 412,
        height: 700,
      }),
    );
    expect(portraitSync?.sideSeamCamera).toEqual(portraitPreset.position);
    expect(portraitSync?.sideSeamFelt).toBeGreaterThan(0);
    expect(portraitSync?.sideWallIn).toBe(0);
    expect(portraitSync?.leftMeldGap).toBeUndefined();

    // Rotate to phone landscape via handle.resize: camera fits matchRowFor('phone-landscape', melds)
    // and sync forwards sideWallIn, leftMeldGap, and landscape rows while clearing portrait seam fields.
    fakeScene.sync.mockClear();
    hostLog.presets.length = 0;
    const ctx = hostLog.lastCtx!;
    ctx.size.width = 844;
    ctx.size.height = 390;
    await act(async () => {
      hostLog.lastHandle?.resize?.(844, 390);
    });

    const expectedLandscapePreset = replayCameraFor(844, 390, 0, {
      ...matchRowFor('phone-landscape', melds),
      insetLeft: 0,
      insetRight: 0,
    });
    expect(hostLog.presets.at(-1)).toEqual(expectedLandscapePreset);
    const landscapeSync = fakeScene.sync.mock.calls.at(-1)?.[0];
    expect(landscapeSync).toMatchObject(
      replaySyncTuning('phone-landscape', false, {
        preset: expectedLandscapePreset,
        width: 844,
        height: 390,
      }),
    );
    expect(landscapeSync?.sideWallIn).toBe(SIDE_WALL_IN_LOW);
    expect(landscapeSync?.leftMeldGap).toBe(SIDE_MELD_GAP_BEHIND);
    expect(landscapeSync?.sideSeamCamera).toBeUndefined();
    expect(landscapeSync?.sideSeamFelt).toBeUndefined();
    expect(landscapeSync?.rows).toBeDefined();
  });
});
