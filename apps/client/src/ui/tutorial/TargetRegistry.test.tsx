// @vitest-environment jsdom
import { act, forwardRef, type ReactNode, StrictMode, useCallback, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTutorial } from '../../state/tutorial';
import {
  type TargetRect,
  type TargetRegistryApi,
  TargetRegistryProvider,
  TutorialTarget,
  useTargetRegistry,
} from './TargetRegistry';
import type { TutorialTargetId } from './types';

const native = vi.hoisted(() => ({
  Platform: { OS: 'web' as 'web' | 'android' },
  rectsByNode: new WeakMap<object, { left: number; top: number; width: number; height: number }>(),
  pendingWindowMeasures: [] as Array<() => void>,
}));

vi.mock('react-native', () => {
  const View = forwardRef<HTMLDivElement, { children?: ReactNode; onLayout?: () => void }>(
    ({ children, onLayout: _onLayout }, ref) => {
      const latestRef = useRef(ref);
      latestRef.current = ref;
      const attach = useCallback((el: HTMLDivElement | null) => {
        if (el) {
          const mockEl = el as HTMLDivElement & {
            measureInWindow?: (
              cb: (x: number, y: number, width: number, height: number) => void,
            ) => void;
          };
          mockEl.getBoundingClientRect = () => {
            const box = native.rectsByNode.get(el) ?? {
              left: 0,
              top: 0,
              width: 0,
              height: 0,
            };
            return {
              ...box,
              x: box.left,
              y: box.top,
              right: box.left + box.width,
              bottom: box.top + box.height,
              toJSON: () => box,
            } as DOMRect;
          };
          mockEl.measureInWindow = (cb) => {
            const run = () => {
              const box = native.rectsByNode.get(el) ?? {
                left: 0,
                top: 0,
                width: 0,
                height: 0,
              };
              cb(box.left, box.top, box.width, box.height);
            };
            native.pendingWindowMeasures.push(run);
          };
        }
        const target = latestRef.current;
        if (typeof target === 'function') target(el);
        else if (target) target.current = el;
      }, []);
      return <div ref={attach}>{children}</div>;
    },
  );
  View.displayName = 'MockView';
  return {
    Platform: native.Platform,
    View,
  };
});

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

async function mountRoot(container: Element): Promise<DomRoot> {
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (el: Element) => DomRoot;
  };
  return createRoot(container);
}

function setNodeBox(
  el: Element,
  box: { left: number; top: number; width: number; height: number },
) {
  native.rectsByNode.set(el, box);
}

describe('TutorialTarget registration lifecycle', () => {
  let host: HTMLDivElement;
  let root: DomRoot;
  let registryApi: TargetRegistryApi | null;
  let rafQueue: FrameRequestCallback[];
  let nextRafId: number;

  function RegistrySpy() {
    registryApi = useTargetRegistry();
    return null;
  }

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    native.Platform.OS = 'web';
    native.pendingWindowMeasures.length = 0;
    rafQueue = [];
    nextRafId = 1;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return nextRafId++;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    // The rects are only kept up to date for a lesson.
    useTutorial.setState({ active: { lessonId: '_stub', stepIndex: 0 } });
    registryApi = null;
    host = document.createElement('div');
    document.body.append(host);
    root = await mountRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    useTutorial.setState({ active: null });
    vi.unstubAllGlobals();
  });

  const flushRaf = () => {
    const batch = rafQueue.splice(0, rafQueue.length);
    for (const cb of batch) cb(0);
  };

  const flushWindowMeasures = () => {
    const batch = native.pendingWindowMeasures.splice(0, native.pendingWindowMeasures.length);
    for (const run of batch) run();
  };

  const assignTargetBox = (
    box: { left: number; top: number; width: number; height: number },
    rootBox = { left: 10, top: 20, width: 400, height: 800 },
  ) => {
    const rootDiv = host.firstElementChild;
    const targetDiv = rootDiv?.firstElementChild;
    if (!rootDiv || !targetDiv) throw new Error('Expected root and target elements');
    setNodeBox(rootDiv, rootBox);
    setNodeBox(targetDiv, box);
  };

  it('registers spotlight rects cleanly under React <StrictMode> double-mount', async () => {
    const expected: TargetRect = { x: 40, y: 180, w: 300, h: 120 };

    await act(async () => {
      root.render(
        <StrictMode>
          <TargetRegistryProvider>
            <RegistrySpy />
            <TutorialTarget id="own-hand">
              <span>hand</span>
            </TutorialTarget>
          </TargetRegistryProvider>
        </StrictMode>,
      );
    });

    // Apply measured DOM geometry and re-render so the post-StrictMode effect
    // must still be unlatched (`cancelledRef.current === false`).
    assignTargetBox({ left: 50, top: 200, width: 300, height: 120 });

    await act(async () => {
      root.render(
        <StrictMode>
          <TargetRegistryProvider>
            <RegistrySpy />
            <TutorialTarget id="own-hand">
              <span>hand updated</span>
            </TutorialTarget>
          </TargetRegistryProvider>
        </StrictMode>,
      );
    });

    expect(registryApi?.read('own-hand')).toEqual(expected);

    // Move the target and confirm registration stays live on subsequent renders.
    assignTargetBox({ left: 70, top: 240, width: 310, height: 130 });
    await act(async () => {
      root.render(
        <StrictMode>
          <TargetRegistryProvider>
            <RegistrySpy />
            <TutorialTarget id="own-hand">
              <span>hand moved</span>
            </TutorialTarget>
          </TargetRegistryProvider>
        </StrictMode>,
      );
    });

    expect(registryApi?.read('own-hand')).toEqual({ x: 60, y: 220, w: 310, h: 130 });
  });

  it('re-registers spotlight rects when toggling enabled false -> true and true -> false -> true', async () => {
    const renderWith = async (enabled: boolean) => {
      await act(async () => {
        root.render(
          <TargetRegistryProvider>
            <RegistrySpy />
            <TutorialTarget id="own-hand" enabled={enabled}>
              <span>hand</span>
            </TutorialTarget>
          </TargetRegistryProvider>,
        );
      });
    };

    await renderWith(false);
    assignTargetBox({ left: 30, top: 120, width: 280, height: 100 });
    expect(registryApi?.read('own-hand')).toBeNull();

    // Flip false -> true: rect must register.
    await renderWith(true);
    expect(registryApi?.read('own-hand')).toEqual({ x: 20, y: 100, w: 280, h: 100 });

    // Flip true -> false: entry clears.
    await renderWith(false);
    expect(registryApi?.read('own-hand')).toBeNull();

    // Flip false -> true again: cancelledRef must not latch permanently.
    assignTargetBox({ left: 35, top: 140, width: 290, height: 110 });
    await renderWith(true);
    expect(registryApi?.read('own-hand')).toEqual({ x: 25, y: 120, w: 290, h: 110 });
  });

  it('clears the old id and registers the new id without latching on id swap', async () => {
    const renderWithId = async (id: TutorialTargetId) => {
      await act(async () => {
        root.render(
          <TargetRegistryProvider>
            <RegistrySpy />
            <TutorialTarget id={id}>
              <span>target</span>
            </TutorialTarget>
          </TargetRegistryProvider>,
        );
      });
    };

    await renderWithId('own-hand');
    assignTargetBox({ left: 20, top: 70, width: 200, height: 80 });
    await renderWithId('own-hand');
    expect(registryApi?.read('own-hand')).toEqual({ x: 10, y: 50, w: 200, h: 80 });

    await renderWithId('shared-discards');
    expect(registryApi?.read('own-hand')).toBeNull();
    expect(registryApi?.read('shared-discards')).toEqual({ x: 10, y: 50, w: 200, h: 80 });
  });

  it('ignores stale native measureInWindow callbacks queued before id change', async () => {
    native.Platform.OS = 'android';

    const renderWithId = async (id: TutorialTargetId) => {
      await act(async () => {
        root.render(
          <TargetRegistryProvider>
            <RegistrySpy />
            <TutorialTarget id={id}>
              <span>native target</span>
            </TutorialTarget>
          </TargetRegistryProvider>,
        );
      });
    };

    await renderWithId('own-hand');
    assignTargetBox({ left: 25, top: 90, width: 240, height: 96 });
    const staleBatch = rafQueue.splice(0, rafQueue.length);

    // Swap id before the old rAF executes; cleanup clears 'own-hand' and bumps
    // generationRef while setup resets cancelledRef = false for 'shared-discards'.
    await renderWithId('shared-discards');
    const freshBatch = rafQueue.splice(0, rafQueue.length);

    // Even after the new effect resets cancelledRef, the stale 'own-hand' rAF
    // must be ignored so it never resurrects a dead rect.
    await act(async () => {
      for (const cb of staleBatch) cb(0);
      flushWindowMeasures();
    });
    expect(registryApi?.read('own-hand')).toBeNull();

    // The fresh 'shared-discards' measurement still lands cleanly.
    await act(async () => {
      for (const cb of freshBatch) cb(0);
      flushWindowMeasures();
      flushWindowMeasures();
    });
    expect(registryApi?.read('shared-discards')).toEqual({ x: 15, y: 70, w: 240, h: 96 });

    // Unmount clears and discards any queued callbacks.
    const preUnmountCount = rafQueue.length;
    await act(async () => root.unmount());
    expect(registryApi?.read('shared-discards')).toBeNull();
    expect(rafQueue.length).toBe(preUnmountCount);
    root = await mountRoot(host);
  });

  it('registers native rects under React <StrictMode> double-mount', async () => {
    native.Platform.OS = 'android';

    await act(async () => {
      root.render(
        <StrictMode>
          <TargetRegistryProvider>
            <RegistrySpy />
            <TutorialTarget id="own-hand">
              <span>native hand</span>
            </TutorialTarget>
          </TargetRegistryProvider>
        </StrictMode>,
      );
    });

    assignTargetBox({ left: 40, top: 150, width: 320, height: 110 });

    await act(async () => {
      flushRaf();
      flushWindowMeasures();
      flushWindowMeasures();
    });

    expect(registryApi?.read('own-hand')).toEqual({ x: 30, y: 130, w: 320, h: 110 });
  });
});
