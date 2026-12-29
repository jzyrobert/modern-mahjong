import { emptyState } from '@mahjong/game-logic';
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { DISMISS_MS } from '../timing';
import { YourHandActiveHalo, YourTurnBadge } from './MobileShellShared';

interface TimingCall {
  toValue: number;
  duration: number;
  useNativeDriver: boolean;
}

const animMock = vi.hoisted(() => ({
  timings: [] as TimingCall[],
  initialValues: [] as number[],
  setValueCalls: [] as number[],
  stopAnimationCalls: 0,
}));

vi.mock('./MeldStrip', () => ({ MeldStrip: () => null }));

vi.mock('react-native', () => {
  class FakeValue {
    value: number;
    constructor(initial: number) {
      this.value = initial;
      animMock.initialValues.push(initial);
    }
    setValue(v: number) {
      this.value = v;
      animMock.setValueCalls.push(v);
    }
    stopAnimation() {
      animMock.stopAnimationCalls++;
    }
    interpolate() {
      return 0;
    }
  }
  const Animated = {
    Value: FakeValue,
    View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    multiply: () => 0,
    sequence: () => ({}),
    loop: () => ({ start: () => {}, stop: () => {} }),
    timing: (val: FakeValue, config: TimingCall) => {
      animMock.timings.push({
        toValue: config.toValue,
        duration: config.duration,
        useNativeDriver: config.useNativeDriver,
      });
      return {
        start: (cb?: (result: { finished: boolean }) => void) => {
          val.value = config.toValue;
          cb?.({ finished: true });
        },
        stop: () => {},
      };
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
      inOut: (fn: (t: number) => number) => fn,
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

describe('YourHandActiveHalo reduced motion', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    animMock.timings = [];
    animMock.initialValues = [];
    animMock.setValueCalls = [];
    animMock.stopAnimationCalls = 0;
    useGame.getState().setSettings({ animations: true });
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
    useGame.setState({ state: null });
    useGame.getState().setSettings({ animations: true });
    vi.unstubAllGlobals();
  });

  it('runs the 1200ms fade-in when animations are enabled', async () => {
    await act(async () => {
      root.render(<YourHandActiveHalo />);
    });
    expect(animMock.timings.some((t) => t.duration === 1200 && t.toValue === 1)).toBe(true);
  });

  it('lets the badge rest once there is no draw to wait for', async () => {
    const goesTo = () => animMock.timings.map((t) => t.toValue);
    await act(async () => root.render(<YourTurnBadge needsDraw />));
    expect(goesTo()).toEqual([1, 0]);
    animMock.timings = [];
    await act(async () => root.render(<YourTurnBadge needsDraw={false} />));
    expect(goesTo()).toEqual([1, 0, 1, 0.5]);

    // The dealer's first turn lasts through the opening dice, and longer.
    animMock.timings = [];
    await act(async () => useGame.setState({ state: emptyState() }));
    const total = animMock.timings.reduce((ms, t) => ms + t.duration, 0);
    expect(total).toBeGreaterThanOrEqual(DISMISS_MS + 2800);
    expect(goesTo().at(-1)).toBe(0.5);
  });

  it('skips the 1200ms fade-in and sets opacity immediately when reduced motion is active', async () => {
    useGame.getState().setSettings({ animations: false });
    await act(async () => {
      root.render(<YourHandActiveHalo />);
    });
    expect(animMock.timings.some((t) => t.duration === 1200)).toBe(false);
    // Initial value for fadeIn should be 1, and setValue(1) is called to lock it at 1.
    expect(animMock.initialValues).toContain(1);
    expect(animMock.setValueCalls).toContain(1);
  });
});
