import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useGame } from '../../state/game';
import { type SceneContext, SceneHost } from './SceneHost';

const rendererSpies = {
  render: vi.fn(),
  setSize: vi.fn(),
  dispose: vi.fn(),
  loseContext: vi.fn(),
  isContextLost: false,
};

let resizeCallbacks: (() => void)[] = [];

vi.mock('three', async (importOriginal) => ({
  ...(await importOriginal<typeof import('three')>()),
  WebGLRenderer: class {
    shadowMap = {};
    info = { render: { calls: 1, triangles: 1 }, memory: {}, programs: [] };
    private dpr = 1;
    getContext = () => ({
      getExtension: (name: string) =>
        name === 'WEBGL_lose_context' ? { loseContext: rendererSpies.loseContext } : null,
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
    dispose() {
      rendererSpies.dispose();
    }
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
  resizeCallbacks = [];
  rendererSpies.render.mockClear();
  rendererSpies.setSize.mockClear();
  rendererSpies.dispose.mockClear();
  rendererSpies.loseContext.mockClear();
  rendererSpies.isContextLost = false;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private cb: () => void;
      constructor(cb: () => void) {
        this.cb = cb;
      }
      observe() {
        resizeCallbacks.push(this.cb);
      }
      disconnect() {
        resizeCallbacks = resizeCallbacks.filter((fn) => fn !== this.cb);
      }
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

test('a resize before the first rAF does not render synchronously, lift the veil, or fire onReady', async () => {
  useGame.setState((s) => ({ settings: { ...s.settings, quality: 'high' } }));
  const hostWidth = 412;
  let hostHeight = 700;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => hostWidth);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => hostHeight);

  const onReady = vi.fn();
  const resizeCalls: [number, number][] = [];
  const build = () => ({
    resize: (w: number, h: number) => {
      resizeCalls.push([w, h]);
    },
    dispose: () => {},
  });
  const initialCamera = { position: [0, 1, 1], target: [0, 0, 0], fov: 30 } as never;

  await act(async () => root.render(createElement(SceneHost, { build, initialCamera, onReady })));
  const veil = () => container.querySelector('[data-testid="scene-veil"]');
  expect(veil()).not.toBeNull();
  expect(rendererSpies.render).not.toHaveBeenCalled();
  expect(onReady).not.toHaveBeenCalled();

  // Trigger a resize BEFORE the first rAF has run.
  hostHeight = 800;
  await act(async () => {
    for (const cb of [...resizeCallbacks]) cb();
  });

  expect(rendererSpies.setSize).toHaveBeenLastCalledWith(412, 800, false);
  expect(resizeCalls).toEqual([
    [412, 700],
    [412, 800],
  ]);
  expect(rendererSpies.render).not.toHaveBeenCalled();
  expect(onReady).not.toHaveBeenCalled();
  expect(veil()).not.toBeNull();

  // The first animation frame presents the sized scene, lifts the veil, and fires onReady.
  await frame();
  expect(rendererSpies.render).toHaveBeenCalledTimes(1);
  expect(onReady).toHaveBeenCalledTimes(1);
  expect(veil()).toBeNull();

  // After the first frame, resizes redraw synchronously to prevent buffer flicker.
  hostHeight = 860;
  await act(async () => {
    for (const cb of [...resizeCallbacks]) cb();
  });
  expect(rendererSpies.render).toHaveBeenCalledTimes(2);
  expect(onReady).toHaveBeenCalledTimes(1);
});

test('runtime.build() throw cleans up canvas, pool entry, renderer/context, and invokes onFatal', async () => {
  useGame.setState((s) => ({ settings: { ...s.settings, quality: 'high' } }));
  const onFatal = vi.fn();
  const onDestroySpy = vi.fn();
  const initialCamera = { position: [0, 1, 1], target: [0, 0, 0], fov: 30 } as never;
  const poolKey = 'w46-build-throw-fresh';

  const throwingBuild = (ctx: SceneContext) => {
    ctx.onDestroy.add(onDestroySpy);
    throw new Error('shader boom');
  };

  await act(async () =>
    root.render(
      createElement(SceneHost, { build: throwingBuild, initialCamera, onFatal, poolKey }),
    ),
  );

  expect(onFatal).toHaveBeenCalledTimes(1);
  expect(onFatal.mock.calls[0]?.[0]).toContain('shader boom');
  expect(container.querySelector('canvas')).toBeNull();
  expect(onDestroySpy).toHaveBeenCalledTimes(1);
  expect(rendererSpies.dispose).toHaveBeenCalledTimes(1);
  expect(rendererSpies.loseContext).toHaveBeenCalledTimes(1);
  expect(rendererSpies.render).not.toHaveBeenCalled();
  expect(queue).toHaveLength(0);

  // Subsequent mount with the same poolKey must NOT see a stranded host !== null entry.
  let nextPooled: boolean | null = null;
  const healthyBuild = (ctx: SceneContext) => {
    nextPooled = ctx.pooled;
    return { dispose: () => {} };
  };
  await act(async () =>
    root.render(
      createElement(SceneHost, {
        build: healthyBuild,
        initialCamera,
        onFatal,
        poolKey,
        rebuildKey: 'recover',
      }),
    ),
  );
  expect(nextPooled).toBe(true);
  expect(container.querySelector('canvas')).not.toBeNull();
  await frame();
  expect(rendererSpies.render).toHaveBeenCalledTimes(1);
});

test('runtime.build() throw on a re-attached parked pooled runtime destroys it cleanly and clears the pool', async () => {
  useGame.setState((s) => ({ settings: { ...s.settings, quality: 'high' } }));
  const onFatal = vi.fn();
  const parkedDestroySpy = vi.fn();
  const initialCamera = { position: [0, 1, 1], target: [0, 0, 0], fov: 30 } as never;
  const poolKey = 'w46-build-throw-parked';

  // Mount and park a pooled runtime.
  await act(async () =>
    root.render(
      createElement(SceneHost, {
        build: (ctx) => {
          ctx.onDestroy.add(parkedDestroySpy);
          return { dispose: () => {} };
        },
        initialCamera,
        poolKey,
      }),
    ),
  );
  await frame();
  await act(async () => root.render(null));
  expect(parkedDestroySpy).not.toHaveBeenCalled();
  expect(rendererSpies.dispose).not.toHaveBeenCalled();

  // Re-attach the parked runtime with a build that throws.
  await act(async () =>
    root.render(
      createElement(SceneHost, {
        build: () => {
          throw new Error('reattach boom');
        },
        initialCamera,
        onFatal,
        poolKey,
      }),
    ),
  );

  expect(onFatal).toHaveBeenCalledTimes(1);
  expect(onFatal.mock.calls[0]?.[0]).toContain('reattach boom');
  expect(container.querySelector('canvas')).toBeNull();
  expect(parkedDestroySpy).toHaveBeenCalledTimes(1);
  expect(rendererSpies.dispose).toHaveBeenCalledTimes(1);
  expect(rendererSpies.loseContext).toHaveBeenCalledTimes(1);

  // Next mount gets a fresh pooled runtime.
  let recoveredPooled: boolean | null = null;
  await act(async () =>
    root.render(
      createElement(SceneHost, {
        build: (ctx) => {
          recoveredPooled = ctx.pooled;
          return { dispose: () => {} };
        },
        initialCamera,
        poolKey,
        rebuildKey: 'fresh',
      }),
    ),
  );
  expect(recoveredPooled).toBe(true);
  expect(container.querySelector('canvas')).not.toBeNull();
});

test('runtime.build() throw during webglcontextrestored cleans up once and invokes onFatal', async () => {
  useGame.setState((s) => ({ settings: { ...s.settings, quality: 'high' } }));
  const onFatal = vi.fn();
  const initialCamera = { position: [0, 1, 1], target: [0, 0, 0], fov: 30 } as never;
  let calls = 0;

  await act(async () =>
    root.render(
      createElement(SceneHost, {
        build: () => {
          calls++;
          if (calls > 1) throw new Error('restore boom');
          return { dispose: () => {} };
        },
        initialCamera,
        onFatal,
      }),
    ),
  );
  await frame();
  const canvas = container.querySelector('canvas')!;

  await act(async () => canvas.dispatchEvent(new Event('webglcontextlost')));
  await act(async () => canvas.dispatchEvent(new Event('webglcontextrestored')));

  expect(onFatal).toHaveBeenCalledTimes(1);
  expect(onFatal.mock.calls[0]?.[0]).toContain('restore boom');
  expect(container.querySelector('canvas')).toBeNull();
  expect(rendererSpies.dispose).toHaveBeenCalledTimes(1);
  expect(rendererSpies.loseContext).toHaveBeenCalledTimes(1);

  // Unmounting after the fatal restore must not double-dispose.
  await act(async () => root.render(null));
  expect(rendererSpies.dispose).toHaveBeenCalledTimes(1);
  expect(rendererSpies.loseContext).toHaveBeenCalledTimes(1);
});

test('a covered scene stops without resizing, and shows its last pose or the new size on return', async () => {
  let size = [800, 600];
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => size[0]!);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => size[1]!);
  const resize = vi.fn();
  const update = vi.fn(() => true);
  const covered = vi.fn();
  const build = vi.fn((_ctx: SceneContext) => ({ update, resize, covered, dispose: () => {} }));
  const initialCamera = { position: [0, 1, 1], target: [0, 0, 0], fov: 30 } as never;
  await act(async () => root.render(createElement(SceneHost, { build, initialCamera })));
  await frame();
  const { loop } = build.mock.calls[0]![0];
  const resizeTo = async (w: number, h: number) => {
    size = [w, h];
    await act(async () => {
      for (const cb of [...resizeCallbacks]) cb();
    });
  };
  resize.mockClear();
  update.mockClear();
  rendererSpies.setSize.mockClear();
  rendererSpies.render.mockClear();

  expect(covered).not.toHaveBeenCalled();
  await resizeTo(0, 0);
  await resizeTo(0, 0);
  expect(covered).toHaveBeenCalledTimes(1);
  loop.requestRender();
  expect(update).not.toHaveBeenCalled();
  expect(queue).toHaveLength(0);
  expect(rendererSpies.render).not.toHaveBeenCalled();

  await resizeTo(800, 600);
  expect(resize).not.toHaveBeenCalled();
  expect(rendererSpies.setSize).not.toHaveBeenCalled();
  expect(rendererSpies.render).toHaveBeenCalledTimes(1);
  expect(queue).toHaveLength(1);
  await frame();
  expect(update).toHaveBeenCalledTimes(1);

  // Rotated while covered.
  await resizeTo(0, 0);
  expect(covered).toHaveBeenCalledTimes(2);
  await resizeTo(600, 800);
  expect(resize.mock.calls).toEqual([[600, 800]]);
  expect(queue).toHaveLength(1);
  expect(build).toHaveBeenCalledTimes(1);
});
