import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Loop } from './loop';
import type { PerfMonitor } from './perf';

/**
 * Drive the loop by hand: `requestAnimationFrame` queues callbacks that
 * `frame(now)` flushes one at a time, so a test controls exactly which
 * ticks happen and when.
 */
let queue: FrameRequestCallback[] = [];
function frame(now: number): void {
  const cbs = queue;
  queue = [];
  for (const cb of cbs) cb(now);
}

function fakePerf() {
  const frames: number[] = [];
  const publishes: boolean[] = [];
  const perf = {
    recordFrame: (cost: number) => frames.push(cost),
    maybePublish: (_now: number, force?: boolean) => publishes.push(force === true),
    p95: () => 0,
  } as unknown as PerfMonitor;
  return { perf, frames, publishes };
}

describe('Loop.renderNow', () => {
  beforeEach(() => {
    queue = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      queue.push(cb);
      return queue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('renders synchronously, without running updaters or counting a perf frame', () => {
    const render = vi.fn();
    const updater = vi.fn(() => false);
    const { perf, frames } = fakePerf();
    const loop = new Loop({ renderer: {} as never, render, perf });
    loop.add(updater);
    loop.renderNow();
    expect(render).toHaveBeenCalledTimes(1);
    expect(updater).not.toHaveBeenCalled();
    expect(frames).toEqual([]);
  });

  test('clears the pending request: a quiet tick afterwards does not render again', () => {
    const render = vi.fn();
    const { perf } = fakePerf();
    const loop = new Loop({ renderer: {} as never, render, perf });
    loop.add(() => false);
    loop.start();
    frame(16); // the first tick renders (the loop starts dirty)
    expect(render).toHaveBeenCalledTimes(1);
    loop.requestRender();
    loop.renderNow();
    expect(render).toHaveBeenCalledTimes(2);
    frame(32);
    expect(render).toHaveBeenCalledTimes(2);
    loop.stop();
  });

  test('`requestRender` keeps its meaning: the next tick renders once and records the frame', () => {
    const render = vi.fn();
    const { perf, frames } = fakePerf();
    const loop = new Loop({ renderer: {} as never, render, perf });
    loop.start();
    frame(16);
    loop.requestRender();
    frame(32);
    expect(render).toHaveBeenCalledTimes(2);
    expect(frames).toHaveLength(2);
    frame(48);
    expect(render).toHaveBeenCalledTimes(2);
    loop.stop();
  });

  test('a live updater still renders every tick after a renderNow', () => {
    const render = vi.fn();
    const { perf } = fakePerf();
    const loop = new Loop({ renderer: {} as never, render, perf });
    loop.add(() => true);
    loop.start();
    loop.renderNow();
    frame(16);
    frame(32);
    expect(render).toHaveBeenCalledTimes(3);
    loop.stop();
  });

  test('pauses requestAnimationFrame when idle and wakes on requestRender / add', () => {
    const render = vi.fn();
    const { perf } = fakePerf();
    const loop = new Loop({ renderer: {} as never, render, perf });
    loop.add(() => false);
    loop.start();
    expect(queue).toHaveLength(1);
    frame(16); // initial dirty frame renders, then enters idle
    expect(render).toHaveBeenCalledTimes(1);
    expect(queue).toHaveLength(0); // no rAF scheduled while idle

    loop.requestRender();
    expect(queue).toHaveLength(1); // wakes rAF immediately
    frame(32);
    expect(render).toHaveBeenCalledTimes(2);
    expect(queue).toHaveLength(0); // returns to idle

    loop.add(() => false);
    expect(queue).toHaveLength(1); // adding an updater wakes rAF
    frame(48);
    expect(render).toHaveBeenCalledTimes(3);
    expect(queue).toHaveLength(0);
    loop.stop();
  });

  test('re-entrant requestRender inside an updater never duplicates rAF callbacks', () => {
    const render = vi.fn();
    const { perf } = fakePerf();
    const loop = new Loop({ renderer: {} as never, render, perf });
    let remaining = 4;
    loop.add(() => {
      if (remaining > 0) {
        remaining--;
        loop.requestRender();
        return true;
      }
      return false;
    });
    loop.start();
    expect(queue).toHaveLength(1);
    for (let i = 1; i <= 4; i++) {
      frame(i * 16);
      expect(render).toHaveBeenCalledTimes(i);
      expect(queue).toHaveLength(1);
    }
    frame(80); // remaining === 0 → updater returns false, loop idles
    expect(queue).toHaveLength(0);
    loop.stop();
  });
});

describe('Loop pace', () => {
  beforeEach(() => {
    queue = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      queue.push(cb);
      return queue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.spyOn(performance, 'now').mockReturnValue(0);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function paced(motion: () => boolean | 'calm') {
    const render = vi.fn();
    const onInterval = vi.fn();
    const loop = new Loop({ renderer: {} as never, render, perf: fakePerf().perf, onInterval });
    loop.add(motion);
    loop.start();
    return { loop, render, onInterval };
  }

  test('a glow on its own draws every other refresh, and wakes at once for a request', () => {
    const { loop, render } = paced(() => 'calm');
    for (let i = 1; i <= 21; i++) frame(i * 16.7);
    expect(render).toHaveBeenCalledTimes(11);
    loop.requestRender();
    frame(22 * 16.7);
    expect(render).toHaveBeenCalledTimes(12);
    loop.stop();
  });

  test('a move draws on every refresh, also next to a glow', () => {
    const { loop, render } = paced(() => true);
    loop.add(() => 'calm');
    for (let i = 1; i <= 20; i++) frame(i * 16.7);
    expect(render).toHaveBeenCalledTimes(20);
    loop.stop();
  });

  test('only the time between two frames of one move is reported', () => {
    let motion: boolean | 'calm' = true;
    const { loop, onInterval } = paced(() => motion);
    frame(10);
    expect(onInterval).not.toHaveBeenCalled();
    frame(30);
    expect(onInterval.mock.calls).toEqual([[20]]);
    motion = 'calm';
    frame(50);
    frame(90);
    motion = true;
    frame(130);
    expect(onInterval).toHaveBeenCalledTimes(1);
    frame(147);
    expect(onInterval).toHaveBeenLastCalledWith(17);
    loop.stop();
  });
});
