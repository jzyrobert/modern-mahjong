import type { WebGLRenderer } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Loop } from './loop';
import { PerfMonitor, resetPerfMonitorsForTests } from './perf';

function createMockRenderer(): WebGLRenderer {
  return {
    info: {
      render: { calls: 10, triangles: 5000 },
      memory: { textures: 4, geometries: 3 },
      programs: [{}, {}],
    },
    getSize(target: { set(x: number, y: number): unknown }) {
      target.set(412, 700);
      return target;
    },
    getPixelRatio() {
      return 2;
    },
  } as unknown as WebGLRenderer;
}

describe('Loop — steady-state idle battery behavior', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'performance',
        'Date',
      ],
    });
    vi.setSystemTime(10_000);
    resetPerfMonitorsForTests();
  });

  afterEach(() => {
    resetPerfMonitorsForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('stops idleTimer after settling into consecutive idle snapshots and wakes cleanly on requestRender()', () => {
    const renderer = createMockRenderer();
    const perf = new PerfMonitor(renderer);
    const render = vi.fn();
    const rafSpy = vi.spyOn(globalThis, 'requestAnimationFrame');

    const loop = new Loop({ renderer, render, perf });
    loop.start();

    // First rAF renders the initial dirty frame and transitions into idle.
    vi.advanceTimersByTime(50);
    expect(render).toHaveBeenCalledTimes(1);

    // Advance enough time for the 1020 ms idle heartbeat to publish consecutive
    // idle snapshots past sample >= 4 and then stop itself.
    vi.advanceTimersByTime(4_500);
    expect(globalThis.__MAHJONG_PERF__?.idle).toBe(true);
    expect(globalThis.__MAHJONG_PERF__?.sample).toBeGreaterThanOrEqual(4);
    expect(vi.getTimerCount()).toBe(0);

    // Steady-state idle over an additional 5 seconds: 0 renders, 0 rAF calls, 0 timers.
    const rendersAtIdle = render.mock.calls.length;
    const rafsAtIdle = rafSpy.mock.calls.length;
    const sampleAtIdle = globalThis.__MAHJONG_PERF__?.sample;
    vi.advanceTimersByTime(5_000);

    expect(render).toHaveBeenCalledTimes(rendersAtIdle);
    expect(rafSpy).toHaveBeenCalledTimes(rafsAtIdle);
    expect(globalThis.__MAHJONG_PERF__?.sample).toBe(sampleAtIdle);

    // Calling requestRender() wakes the loop for one frame, then returns to 0 timers.
    loop.requestRender();
    vi.advanceTimersByTime(50);
    expect(render).toHaveBeenCalledTimes(rendersAtIdle + 1);

    vi.advanceTimersByTime(5_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(render).toHaveBeenCalledTimes(rendersAtIdle + 1);

    loop.stop();
  });
});
