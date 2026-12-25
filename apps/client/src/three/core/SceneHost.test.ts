import { type ReactNode, act, createElement } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useGame } from '../../state/game';
import { type SceneContext, SceneHost } from './SceneHost';

vi.mock('three', async (importOriginal) => ({
  ...(await importOriginal<typeof import('three')>()),
  WebGLRenderer: class {
    shadowMap = {};
    info = { render: { calls: 1, triangles: 1 }, memory: {}, programs: [] };
    getContext = () => ({
      getExtension: () => null,
      getParameter: () => '',
      isContextLost: () => false,
      finish: () => {},
    });
    getSize = () => ({ x: 1, y: 1 });
    getPixelRatio = () => 1;
    setPixelRatio() {}
    setSize() {}
    setClearColor() {}
    render() {}
    dispose() {}
  },
}));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

let root: DomRoot;
let container: HTMLElement;
let now = 0;
let queue: FrameRequestCallback[] = [];

/** Run the next animation frame. */
async function frame(): Promise<void> {
  const callbacks = queue;
  queue = [];
  await act(async () => {
    for (const cb of callbacks) cb(now);
  });
}

beforeEach(async () => {
  now = 0;
  queue = [];
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => queue.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => {
    queue = [];
  });
  vi.spyOn(performance, 'now').mockImplementation(() => now);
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

test('a scene rebuilt after a lost context keeps the quality it was stepped down to', async () => {
  useGame.setState((s) => ({ settings: { ...s.settings, quality: 'high' } }));
  const builtAt: string[] = [];
  let frameMs = 1;
  const build = (ctx: SceneContext) => {
    builtAt.push(ctx.quality.tier);
    return {
      update: () => {
        now += frameMs;
        return true;
      },
      dispose: () => {},
    };
  };
  const initialCamera = { position: [0, 1, 1], target: [0, 0, 0], fov: 30 } as never;
  await act(async () => root.render(createElement(SceneHost, { build, initialCamera })));
  await frame();
  const canvas = container.querySelector('canvas')!;
  const veil = () => container.querySelector('[data-testid="scene-veil"]');
  expect(veil()).toBeNull();

  // Slow frames until the loop lowers the quality.
  frameMs = 40;
  const quality = () => globalThis.__MAHJONG_PERF__?.quality;
  for (let i = 0; i < 200 && quality() !== 'mid'; i++) await frame();
  expect(quality()).toBe('mid');
  frameMs = 1;

  await act(async () => canvas.dispatchEvent(new Event('webglcontextlost')));
  await act(async () => canvas.dispatchEvent(new Event('webglcontextrestored')));
  expect(builtAt).toEqual(['high', 'mid']);
  // The veil stays up until the rebuilt scene has been drawn.
  expect(veil()).not.toBeNull();
  await frame();
  expect(veil()).toBeNull();
});
