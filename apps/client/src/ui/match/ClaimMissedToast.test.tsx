import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { ClaimMissedToast } from './ClaimMissedToast';

interface FakeTimingRecord {
  toValue: number;
  duration: number;
  start: (cb?: (result?: { finished: boolean }) => void) => void;
  stop: () => void;
  finish: () => void;
  interrupt: () => void;
  forceFinish: (result?: { finished: boolean }) => void;
  stopped: boolean;
}

const animMock = vi.hoisted(() => ({
  timings: [] as FakeTimingRecord[],
  setValueCalls: [] as number[],
}));

vi.mock('react-native', () => {
  class FakeValue {
    value: number;
    constructor(initial: number) {
      this.value = initial;
    }
    setValue(v: number) {
      this.value = v;
      animMock.setValueCalls.push(v);
    }
    stopAnimation() {}
  }
  const Animated = {
    Value: FakeValue,
    View: ({ children }: { children?: ReactNode }) => (
      <div data-testid="missed-card">{children}</div>
    ),
    timing: (val: FakeValue, config: { toValue: number; duration: number }) => {
      let cb: ((result?: { finished: boolean }) => void) | undefined;
      const rec: FakeTimingRecord = {
        toValue: config.toValue,
        duration: config.duration,
        stopped: false,
        start: (callback) => {
          cb = callback;
        },
        stop: () => {
          rec.stopped = true;
        },
        finish: () => {
          if (rec.stopped) return;
          val.value = config.toValue;
          cb?.({ finished: true });
        },
        interrupt: () => {
          rec.stopped = true;
          cb?.({ finished: false });
        },
        forceFinish: (result) => {
          cb?.(result);
        },
      };
      animMock.timings.push(rec);
      return rec;
    },
  };
  return {
    AccessibilityInfo: {
      isReduceMotionEnabled: () => Promise.resolve(false),
      addEventListener: () => ({ remove: () => {} }),
    },
    Animated,
    Easing: {
      ease: (t: number) => t,
      in: (fn: (t: number) => number) => fn,
      out: (fn: (t: number) => number) => fn,
    },
    Platform: { OS: 'web' },
    Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  };
});

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('ClaimMissedToast reduced motion', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    animMock.timings = [];
    animMock.setValueCalls = [];
    useGame.setState((s) => ({
      ...s,
      claimMissedSeq: 0,
      settings: { ...s.settings, animations: true },
    }));
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    useGame.setState((s) => ({
      ...s,
      claimMissedSeq: 0,
      settings: { ...s.settings, animations: true },
    }));
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('tweens opacity in and out when animations are enabled', async () => {
    await act(async () => {
      root.render(<ClaimMissedToast />);
    });
    await act(async () => {
      useGame.setState({ claimMissedSeq: 1 });
    });
    expect(animMock.timings).toHaveLength(1);
    expect(animMock.timings[0]).toMatchObject({ toValue: 1, duration: 180 });
    await act(async () => animMock.timings[0]?.finish());

    await act(async () => {
      vi.advanceTimersByTime(3_500);
    });
    expect(animMock.timings).toHaveLength(2);
    expect(animMock.timings[1]).toMatchObject({ toValue: 0, duration: 220 });
    await act(async () => animMock.timings[1]?.finish());
    expect(host.querySelector('[data-testid="missed-card"]')).toBeNull();
  });

  it('sets opacity instantaneously without tweens under reduced motion and keeps auto-dismiss timer', async () => {
    useGame.getState().setSettings({ animations: false });
    const onVisibleChange = vi.fn();
    await act(async () => {
      root.render(<ClaimMissedToast onVisibleChange={onVisibleChange} />);
    });
    await act(async () => {
      useGame.setState({ claimMissedSeq: 2 });
    });
    expect(host.querySelector('[data-testid="missed-card"]')).not.toBeNull();
    expect(animMock.timings).toHaveLength(0);
    expect(animMock.setValueCalls).toEqual([1]);

    await act(async () => {
      vi.advanceTimersByTime(3_499);
    });
    expect(host.querySelector('[data-testid="missed-card"]')).not.toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(animMock.timings).toHaveLength(0);
    expect(animMock.setValueCalls).toEqual([1, 0]);
    expect(host.querySelector('[data-testid="missed-card"]')).toBeNull();
    expect(onVisibleChange).toHaveBeenLastCalledWith(false);
  });

  it('preserves auto-dismiss timer and snaps opacity when animations turn off mid-toast', async () => {
    await act(async () => {
      root.render(<ClaimMissedToast />);
    });
    await act(async () => {
      useGame.setState({ claimMissedSeq: 3 });
    });
    expect(animMock.timings).toHaveLength(1);
    expect(animMock.timings[0]?.stopped).toBe(false);

    await act(async () => {
      useGame.getState().setSettings({ animations: false });
    });
    expect(animMock.timings[0]?.stopped).toBe(true);
    expect(animMock.setValueCalls).toEqual([1]);

    await act(async () => {
      vi.advanceTimersByTime(3_500);
    });
    expect(animMock.setValueCalls).toEqual([1, 0]);
    expect(host.querySelector('[data-testid="missed-card"]')).toBeNull();
  });

  it('keeps the new toast visible on back-to-back triggers even if old fade-out callback fires', async () => {
    await act(async () => {
      root.render(<ClaimMissedToast />);
    });
    await act(async () => {
      useGame.setState({ claimMissedSeq: 10 });
    });
    await act(async () => animMock.timings[0]?.finish());
    await act(async () => {
      vi.advanceTimersByTime(3_500);
    });
    const oldFadeOut = animMock.timings[1];
    expect(oldFadeOut).toMatchObject({ toValue: 0, duration: 220 });

    // Back-to-back missed claim arrives mid fade-out.
    await act(async () => {
      useGame.setState({ claimMissedSeq: 11 });
    });
    expect(oldFadeOut?.stopped).toBe(true);
    expect(host.querySelector('[data-testid="missed-card"]')).not.toBeNull();

    // Neither interrupted nor stale finished callbacks from the prior fade-out hide the new toast.
    await act(async () => {
      oldFadeOut?.interrupt();
      oldFadeOut?.forceFinish({ finished: true });
    });
    expect(host.querySelector('[data-testid="missed-card"]')).not.toBeNull();

    await act(async () => animMock.timings[2]?.finish());
    await act(async () => {
      vi.advanceTimersByTime(3_500);
    });
    await act(async () => animMock.timings[3]?.forceFinish(undefined));
    expect(host.querySelector('[data-testid="missed-card"]')).toBeNull();
  });
});
