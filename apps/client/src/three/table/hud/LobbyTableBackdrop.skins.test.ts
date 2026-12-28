import { act, createElement, type ReactNode, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useGame } from '../../../state/game';
import type { SceneContext, SceneHandle, SceneHostProps } from '../../core/SceneHost';
import type { TableScene } from '../TableScene';
import { LobbyTableBackdrop } from './LobbyTableBackdrop';

// Use the browser platform for the renderer's WebGL failure handler.
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

const hostLog: { rebuildKeys: (string | undefined)[]; builds: number } = {
  rebuildKeys: [],
  builds: 0,
};

const fakeScene = {
  sync: vi.fn(),
  update: vi.fn(() => false),
  setQuality: vi.fn(),
  setSkins: vi.fn(),
};

const acquireSpy = vi.fn((..._args: unknown[]) => fakeScene as unknown as TableScene);
const releaseSpy = vi.fn((..._args: unknown[]) => {});

vi.mock('../../core/SceneHost', () => ({
  SceneHost: (props: SceneHostProps) => {
    hostLog.rebuildKeys.push(props.rebuildKey);
    // Mimic SceneHost's rebuildKey dependency contract.
    // biome-ignore lint/correctness/useExhaustiveDependencies: test double
    useEffect(() => {
      hostLog.builds++;
      const ctx = {
        size: { width: 1280, height: 720 },
        reducedMotion: true,
        rig: {
          snap: vi.fn(),
          setPreset: vi.fn(),
          halfLife: 0.22,
          parallaxStrength: 0,
        },
        loop: { requestRender: vi.fn() },
      } as unknown as SceneContext;
      const handle: SceneHandle = props.build(ctx);
      return () => handle.dispose();
    }, [props.rebuildKey]);
    return null;
  },
}));

vi.mock('../TableScene', () => ({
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
  hostLog.rebuildKeys = [];
  hostLog.builds = 0;
  acquireSpy.mockClear();
  releaseSpy.mockClear();
  fakeScene.setSkins.mockClear();
  fakeScene.sync.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('requestIdleCallback', (cb: () => void) => {
    cb();
    return 1;
  });
  vi.stubGlobal('cancelIdleCallback', () => {});
  useGame.setState((s) => ({
    settings: { ...s.settings, felt: 'sage', tileBack: 'cream' },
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

describe('LobbyTableBackdrop skin toggles', () => {
  test('keeps rebuildKey stable on skin toggle and calls setSkins() without rebuilding SceneHost', async () => {
    await act(async () => root.render(createElement(LobbyTableBackdrop, { side: true })));
    expect(hostLog.builds).toBe(1);
    expect(acquireSpy).toHaveBeenCalledTimes(1);
    expect(hostLog.rebuildKeys.at(-1)).toBe('true');

    fakeScene.setSkins.mockClear();

    await act(async () => {
      useGame.setState((s) => ({
        settings: { ...s.settings, felt: 'rose', tileBack: 'mint' },
      }));
    });

    expect(hostLog.builds).toBe(1);
    expect(acquireSpy).toHaveBeenCalledTimes(1);
    expect(releaseSpy).not.toHaveBeenCalled();
    expect(hostLog.rebuildKeys.every((k) => k === 'true')).toBe(true);
    expect(fakeScene.setSkins).toHaveBeenCalledWith('rose', 'mint');
  });

  test('updates rebuildKey when side layout prop changes', async () => {
    await act(async () => root.render(createElement(LobbyTableBackdrop, { side: false })));
    expect(hostLog.builds).toBe(1);
    expect(hostLog.rebuildKeys.at(-1)).toBe('false');

    await act(async () => root.render(createElement(LobbyTableBackdrop, { side: true })));
    expect(hostLog.builds).toBe(2);
    expect(hostLog.rebuildKeys.at(-1)).toBe('true');
  });
});
