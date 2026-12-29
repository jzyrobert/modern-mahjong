import { act, createElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../state/game';
import { useFadeInOut, usePulse } from './animations';

type FadeCallback = (result?: { finished: boolean }) => void;

const rn = vi.hoisted(() => ({
  os: 'android',
  osReducesMotion: false,
  loops: 0,
  /** The last loop: where each step goes, how long it takes, and how often it is run. */
  steps: [] as { toValue: number; duration: number }[],
  iterations: undefined as number | undefined,
  fades: 0,
  lastFadeCallback: undefined as FadeCallback | undefined,
}));

vi.mock('react-native', () => ({
  Animated: {
    Value: class {
      constructor(public current: number) {}
      setValue(next: number) {
        this.current = next;
      }
      stopAnimation() {}
    },
    timing: (_: unknown, { toValue, duration }: { toValue: number; duration: number }) => ({
      toValue,
      duration,
      start: (cb?: FadeCallback) => {
        rn.fades++;
        rn.lastFadeCallback = cb;
      },
    }),
    sequence: (steps: typeof rn.steps) => steps,
    loop: (steps: typeof rn.steps, { iterations }: { iterations: number }) => {
      rn.steps = steps.map(({ toValue, duration }) => ({ toValue, duration }));
      rn.iterations = iterations;
      return { start: () => rn.loops++, stop: () => rn.loops-- };
    },
  },
  Easing: { inOut: vi.fn() },
  Platform: {
    get OS() {
      return rn.os;
    },
  },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => rn.osReducesMotion,
    addEventListener: () => ({ remove: () => {} }),
  },
}));

let root: { render(element: ReactElement): void; unmount(): void };

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  rn.os = 'android';
  rn.osReducesMotion = false;
  rn.fades = 0;
  rn.lastFadeCallback = undefined;
  useGame.getState().setSettings({ animations: true });
  const dom = (await import('react-dom/client' as string)) as {
    createRoot(container: Element): typeof root;
  };
  root = dom.createRoot(document.createElement('div'));
});

afterEach(async () => {
  await act(async () => root.unmount());
  expect(rn.loops).toBe(0);
});

describe('usePulse on native', () => {
  let pulse: { current: number };
  function Cue({ enabled, settleAfter }: { enabled: boolean; settleAfter: number | undefined }) {
    pulse = usePulse({ enabled, settleAfter }) as unknown as { current: number };
    return null;
  }
  const show = (enabled = true, settleAfter?: number) =>
    act(async () => root.render(createElement(Cue, { enabled, settleAfter })));

  it('loops', async () => {
    await show();
    expect(rn.loops).toBe(1);
  });

  it('comes to rest halfway on web only, and only where asked to', async () => {
    await show(true, 2);
    expect(rn.iterations).toBe(-1);
    expect(rn.steps.map((s) => s.toValue)).toEqual([1, 0]);

    rn.os = 'web';
    await show();
    expect(rn.iterations).toBe(-1);
    // Asked for while it runs, it begins anew.
    await show(true, 2);
    expect(rn.loops).toBe(1);
    expect(rn.iterations).toBe(1);
    expect(rn.steps.map((s) => s.toValue)).toEqual([1, 0, 1, 0.5]);
    expect(rn.steps.reduce((ms, s) => ms + s.duration, 0)).toBe(2800);
  });

  it('holds still halfway when the system asks for reduced motion', async () => {
    rn.osReducesMotion = true;
    await show();
    expect(rn.loops).toBe(0);
    expect(pulse.current).toBe(0.5);
  });

  it('holds still halfway when animations are turned off mid-pulse', async () => {
    await show();
    await act(async () => useGame.getState().setSettings({ animations: false }));
    expect(rn.loops).toBe(0);
    expect(pulse.current).toBe(0.5);
  });

  it('stays at zero while disabled', async () => {
    useGame.getState().setSettings({ animations: false });
    await show(false);
    expect(pulse.current).toBe(0);
  });
});

describe('useFadeInOut on native', () => {
  let overlay: { fade: { current: number }; fadeOut: (onComplete: () => void) => void };
  function Overlay({ visible }: { visible: boolean }) {
    overlay = useFadeInOut({ visible }) as unknown as typeof overlay;
    return null;
  }
  const open = async () => {
    await act(async () => root.render(createElement(Overlay, { visible: false })));
    await act(async () => root.render(createElement(Overlay, { visible: true })));
  };

  it('fades', async () => {
    await open();
    expect(rn.fades).toBe(1);
  });

  it('snaps when the system asks for reduced motion', async () => {
    rn.osReducesMotion = true;
    await open();
    expect(overlay.fade.current).toBe(1);

    const closed = vi.fn();
    overlay.fadeOut(closed);
    expect(overlay.fade.current).toBe(0);
    expect(closed).toHaveBeenCalledOnce();
    expect(rn.fades).toBe(0);
  });

  it('does not call onComplete when fadeOut is interrupted', async () => {
    await open();
    const closed = vi.fn();
    overlay.fadeOut(closed);
    rn.lastFadeCallback?.({ finished: false });
    expect(closed).not.toHaveBeenCalled();
  });

  it('calls onComplete when fadeOut finishes or when a mock invokes start callback with no args', async () => {
    await open();
    const finished = vi.fn();
    overlay.fadeOut(finished);
    rn.lastFadeCallback?.({ finished: true });
    expect(finished).toHaveBeenCalledOnce();

    const noArg = vi.fn();
    overlay.fadeOut(noArg);
    rn.lastFadeCallback?.();
    expect(noArg).toHaveBeenCalledOnce();
  });

  it('does not call onComplete after unmount', async () => {
    await open();
    const closed = vi.fn();
    overlay.fadeOut(closed);
    const cb = rn.lastFadeCallback;
    await act(async () => root.unmount());
    cb?.({ finished: true });
    expect(closed).not.toHaveBeenCalled();
    // Re-create root so afterEach unmount stays balanced.
    const dom = (await import('react-dom/client' as string)) as {
      createRoot(container: Element): typeof root;
    };
    root = dom.createRoot(document.createElement('div'));
  });
});
