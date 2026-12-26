import { emptyState } from '@mahjong/game-logic';
import { type ReactNode, act, createElement, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useGame } from '../../state/game';
import type { SceneContext, SceneHandle, SceneHostProps } from '../core/SceneHost';
import type { TableScene } from '../table/TableScene';
import { ReplayTable3D } from './ReplayTable3D';

const windowDims = { width: 1280, height: 720 };

vi.mock('react-native', () => ({
  useWindowDimensions: () => windowDims,
}));

const hostLog: {
  rebuildKeys: (string | undefined)[];
  maxDprs: (number | undefined)[];
  builds: number;
} = {
  rebuildKeys: [],
  maxDprs: [],
  builds: 0,
};

const fakeScene = {
  sync: vi.fn(),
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
      const ctx = {
        size: { width: 1280, height: 720 },
        reducedMotion: true,
        rig: {
          snap: vi.fn(),
          setPreset: vi.fn(),
          setPointer: vi.fn(),
          halfLife: 0.24,
          parallaxStrength: 0,
          parallaxHalfLife: 0,
        },
        loop: { requestRender: vi.fn() },
      } as unknown as SceneContext;
      const handle: SceneHandle = props.build(ctx);
      return () => handle.dispose();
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
});
