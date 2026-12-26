import { type ReactNode, act, createElement } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useGame } from '../../state/game';
import { type SceneContext, SceneHost } from './SceneHost';

const rendererSpies = {
  render: vi.fn(),
  setSize: vi.fn(),
  isContextLost: false,
};

vi.mock('three', async (importOriginal) => ({
  ...(await importOriginal<typeof import('three')>()),
  WebGLRenderer: class {
    shadowMap = {};
    info = { render: { calls: 1, triangles: 1 }, memory: {}, programs: [] };
    private dpr = 1;
    getContext = () => ({
      getExtension: () => null,
      getParameter: () => '',
      isContextLost: () => rendererSpies.isContextLost,
      finish: () => {},
    });
    getSize = () => ({ x: 1, y: 1 });
    getPixelRatio = () => this.dpr;
    setPixelRatio(dpr: number) {
      this.dpr = dpr;
    }
    setSize(w: number, h: number, updateStyle?: boolean) {
      rendererSpies.setSize(w, h, updateStyle);
    }
    setClearColor() {}
    render(...args: unknown[]) {
      rendererSpies.render(...args);
    }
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
  rendererSpies.render.mockClear();
  rendererSpies.setSize.mockClear();
  rendererSpies.isContextLost = false;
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

test('webglcontextlost stops the loop and webglcontextrestored presizes, rebuilds, applies size, and resumes', async () => {
  useGame.setState((s) => ({ settings: { ...s.settings, quality: 'high' } }));
  let hostWidth = 800;
  let hostHeight = 600;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => hostWidth);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => hostHeight);

  const events: string[] = [];
  const buildSizes: { width: number; height: number; aspect: number }[] = [];
  const resizeCalls: [number, number][] = [];
  let lastCtx: SceneContext | null = null;
  let updateTicks = 0;

  const build = (ctx: SceneContext) => {
    lastCtx = ctx;
    events.push('build');
    buildSizes.push({
      width: ctx.size.width,
      height: ctx.size.height,
      aspect: ctx.rig.camera.aspect,
    });
    return {
      update: () => {
        updateTicks++;
        now += 40;
        return true;
      },
      resize: (w: number, h: number) => {
        events.push(`resize:${w}x${h}`);
        resizeCalls.push([w, h]);
      },
      dispose: () => {
        events.push('dispose');
      },
    };
  };

  const initialCamera = { position: [0, 1, 1], target: [0, 0, 0], fov: 30 } as never;
  await act(async () => root.render(createElement(SceneHost, { build, initialCamera })));
  expect(events).toEqual(['build', 'resize:800x600']);
  await frame();
  expect(rendererSpies.render).toHaveBeenCalledTimes(1);

  const canvas = container.querySelector('canvas')!;
  const veil = () => container.querySelector('[data-testid="scene-veil"]');
  expect(veil()).toBeNull();

  // Context loss must stop the loop so no rAF ticks, renders, or quality downgrades happen.
  rendererSpies.isContextLost = true;
  const lostEvent = new Event('webglcontextlost', { cancelable: true });
  await act(async () => {
    canvas.dispatchEvent(lostEvent);
  });
  expect(lostEvent.defaultPrevented).toBe(true);
  expect(queue).toHaveLength(0);
  expect(veil()).not.toBeNull();

  const rendersBefore = rendererSpies.render.mock.calls.length;
  const ticksBefore = updateTicks;
  lastCtx!.loop.requestRender();
  expect(queue).toHaveLength(0);
  await frame();
  expect(rendererSpies.render).toHaveBeenCalledTimes(rendersBefore);
  expect(updateTicks).toBe(ticksBefore);
  expect(globalThis.__MAHJONG_PERF__?.quality).toBe('high');

  // Resize host while context is lost, then restore: presize -> build -> applySize -> start + requestRender.
  hostWidth = 1024;
  hostHeight = 768;
  events.length = 0;
  rendererSpies.setSize.mockClear();
  rendererSpies.isContextLost = false;

  await act(async () => {
    canvas.dispatchEvent(new Event('webglcontextrestored'));
  });

  expect(events).toEqual(['dispose', 'build', 'resize:1024x768']);
  expect(buildSizes[1]).toEqual({ width: 1024, height: 768, aspect: 1024 / 768 });
  expect(rendererSpies.setSize).toHaveBeenCalledWith(1024, 768, false);
  expect(resizeCalls.at(-1)).toEqual([1024, 768]);
  // Still veiled until the resumed loop renders the first restored frame.
  expect(rendererSpies.render).toHaveBeenCalledTimes(rendersBefore);
  expect(veil()).not.toBeNull();
  expect(queue.length).toBeGreaterThan(0);

  await frame();
  expect(rendererSpies.render).toHaveBeenCalledTimes(rendersBefore + 1);
  expect(veil()).toBeNull();
});

test('changing maxDpr/minDpr updates pixel ratio in place without tearing down or rebuilding the scene', async () => {
  useGame.setState((s) => ({ settings: { ...s.settings, quality: 'low' } }));
  const hostWidth = 390;
  const hostHeight = 844;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => hostWidth);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => hostHeight);
  vi.stubGlobal('devicePixelRatio', 3);

  let builds = 0;
  let disposes = 0;
  let lastCtx: SceneContext | null = null;
  const resizeCalls: [number, number][] = [];

  const build = (ctx: SceneContext) => {
    builds++;
    lastCtx = ctx;
    return {
      resize: (w: number, h: number) => {
        resizeCalls.push([w, h]);
      },
      dispose: () => {
        disposes++;
      },
    };
  };

  const initialCamera = { position: [0, 1, 1], target: [0, 0, 0], fov: 30 } as never;
  await act(async () => root.render(createElement(SceneHost, { build, initialCamera, maxDpr: 2 })));
  expect(builds).toBe(1);
  expect(disposes).toBe(0);
  expect(lastCtx!.renderer.getPixelRatio()).toBe(2);

  await frame();
  rendererSpies.setSize.mockClear();
  rendererSpies.render.mockClear();
  resizeCalls.length = 0;

  // Simulate rotating portrait -> landscape: maxDpr drops from 2 to undefined (low tier cap = 1.5).
  await act(async () => root.render(createElement(SceneHost, { build, initialCamera })));

  expect(builds).toBe(1);
  expect(disposes).toBe(0);
  expect(lastCtx!.renderer.getPixelRatio()).toBe(1.5);
  expect(rendererSpies.setSize).toHaveBeenCalledWith(hostWidth, hostHeight, false);
  expect(resizeCalls).toEqual([[hostWidth, hostHeight]]);
  expect(rendererSpies.render).toHaveBeenCalledTimes(1);

  // Changing minDpr also updates in place without rebuilding.
  rendererSpies.setSize.mockClear();
  await act(async () =>
    root.render(createElement(SceneHost, { build, initialCamera, minDpr: 2, maxDpr: 2 })),
  );
  expect(builds).toBe(1);
  expect(disposes).toBe(0);
  expect(lastCtx!.renderer.getPixelRatio()).toBe(2);
  expect(rendererSpies.setSize).toHaveBeenCalledWith(hostWidth, hostHeight, false);
});
