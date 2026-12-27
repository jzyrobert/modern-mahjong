import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { WallEdge } from './WallEdge';
import type { WallSlot } from './wallLayout';

interface TimingCall {
  toValue: number;
  duration: number;
  useNativeDriver: boolean;
}

const animMock = vi.hoisted(() => ({
  timings: [] as TimingCall[],
  setValueCalls: [] as number[],
  stopAnimationCalls: 0,
}));

vi.mock('../Tile', () => ({ Tile: () => null }));
vi.mock('../tutorial/TargetRegistry', () => ({
  TutorialTarget: ({ children }: { children?: ReactNode }) => <>{children}</>,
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
      cubic: (t: number) => t,
      out: (fn: (t: number) => number) => fn,
    },
    Platform: { OS: 'web' },
    Pressable: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  };
});

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('WallEdge reduced motion', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    animMock.timings = [];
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
    useGame.getState().setSettings({ animations: true });
    vi.unstubAllGlobals();
  });

  const makeSlots = (tiles: 1 | 2): WallSlot[] => [{ tiles, isNextDraw: false }];

  it('animates the wall shrink with a 280ms JS-driver timing when animations are enabled', async () => {
    await act(async () => {
      root.render(<WallEdge slots={makeSlots(2)} orient="row" innerEdge="end" seatKey={0} />);
    });
    animMock.timings = [];

    await act(async () => {
      root.render(<WallEdge slots={makeSlots(1)} orient="row" innerEdge="end" seatKey={0} />);
    });
    expect(animMock.timings).toEqual([{ toValue: 1, duration: 280, useNativeDriver: false }]);
  });

  it('snaps wall stack height immediately without a 280ms animation under reduced motion', async () => {
    useGame.getState().setSettings({ animations: false });
    await act(async () => {
      root.render(<WallEdge slots={makeSlots(2)} orient="row" innerEdge="end" seatKey={0} />);
    });
    animMock.timings = [];
    animMock.setValueCalls = [];
    animMock.stopAnimationCalls = 0;

    await act(async () => {
      root.render(<WallEdge slots={makeSlots(1)} orient="row" innerEdge="end" seatKey={0} />);
    });
    expect(animMock.timings).toHaveLength(0);
    expect(animMock.stopAnimationCalls).toBe(1);
    expect(animMock.setValueCalls).toEqual([1]);
  });
});
