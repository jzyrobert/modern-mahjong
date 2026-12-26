import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../state/game';
import { Modal } from './Modal';

interface FakeTimingRecord {
  toValue: number;
  duration: number;
  start: (cb?: (result: { finished: boolean }) => void) => void;
  stop: () => void;
  finish: () => void;
  stopped: boolean;
}

const animMock = vi.hoisted(() => ({
  timings: [] as FakeTimingRecord[],
  setValueCalls: [] as number[],
  insets: { top: 0, right: 0, bottom: 0, left: 0 },
  dimensions: { width: 1280, height: 800 },
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => animMock.insets,
}));

vi.mock('react-native', async () => {
  const { forwardRef } = await import('react');
  class FakeValue {
    value: number;
    constructor(initial: number) {
      this.value = initial;
    }
    setValue(v: number) {
      this.value = v;
      animMock.setValueCalls.push(v);
    }
    interpolate() {
      return 0;
    }
  }
  const Animated = {
    Value: FakeValue,
    View: ({ children, testID }: { children?: ReactNode; testID?: string }) => (
      <div data-testid={testID}>{children}</div>
    ),
    timing: (val: FakeValue, config: { toValue: number; duration: number }) => {
      let callback: ((result: { finished: boolean }) => void) | undefined;
      const record: FakeTimingRecord = {
        toValue: config.toValue,
        duration: config.duration,
        stopped: false,
        start: (cb) => {
          callback = cb;
        },
        stop: () => {
          record.stopped = true;
        },
        finish: () => {
          if (record.stopped) return;
          val.value = config.toValue;
          callback?.({ finished: true });
        },
      };
      animMock.timings.push(record);
      return record;
    },
  };
  return {
    Animated,
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    Easing: {
      cubic: (t: number) => t,
      in: (fn: (t: number) => number) => fn,
      out: (fn: (t: number) => number) => fn,
    },
    Modal: ({
      visible,
      animationType,
      children,
    }: {
      visible?: boolean;
      animationType?: string;
      children?: ReactNode;
    }) =>
      visible ? (
        <dialog open data-animation-type={animationType}>
          {children}
        </dialog>
      ) : null,
    Platform: { OS: 'web' },
    Pressable: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    View: forwardRef<HTMLDivElement, { children?: ReactNode; style?: unknown; testID?: string }>(
      ({ children, style, testID }, ref) => (
        <div ref={ref} data-testid={testID} data-style={style ? JSON.stringify(style) : undefined}>
          {children}
        </div>
      ),
    ),
    useWindowDimensions: () => animMock.dimensions,
  };
});

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('Modal glass presence animation', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    animMock.timings = [];
    animMock.setValueCalls = [];
    animMock.insets = { top: 0, right: 0, bottom: 0, left: 0 };
    animMock.dimensions = { width: 1280, height: 800 };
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

  it('does not reset progress to 0 or replay when toggling animations while settled open', async () => {
    const onOpened = vi.fn();
    await act(async () => {
      root.render(
        <Modal open={false} title="Settings" onClose={() => {}} onOpened={onOpened} variant="glass">
          <span>Body</span>
        </Modal>,
      );
    });
    expect(animMock.timings).toHaveLength(0);

    await act(async () => {
      root.render(
        <Modal open title="Settings" onClose={() => {}} onOpened={onOpened} variant="glass">
          <span>Body</span>
        </Modal>,
      );
    });
    expect(animMock.setValueCalls).toEqual([0]);
    expect(animMock.timings).toHaveLength(1);
    expect(animMock.timings[0]?.toValue).toBe(1);

    await act(async () => {
      animMock.timings[0]?.finish();
    });
    expect(onOpened).toHaveBeenCalledTimes(1);

    // Toggle animations off while the modal is open — must not flash to 0 or re-fire onOpened.
    await act(async () => {
      useGame.getState().setSettings({ animations: false });
    });
    expect(animMock.setValueCalls).toEqual([0]);
    expect(animMock.timings).toHaveLength(1);
    expect(onOpened).toHaveBeenCalledTimes(1);

    // Toggle animations back on — still no replay.
    await act(async () => {
      useGame.getState().setSettings({ animations: true });
    });
    expect(animMock.setValueCalls).toEqual([0]);
    expect(animMock.timings).toHaveLength(1);
    expect(onOpened).toHaveBeenCalledTimes(1);
  });

  it('finishes an in-flight entrance without resetting to 0 when animations toggle mid-tween', async () => {
    const onOpened = vi.fn();
    await act(async () => {
      root.render(
        <Modal open title="Settings" onClose={() => {}} onOpened={onOpened} variant="glass">
          <span>Body</span>
        </Modal>,
      );
    });
    expect(animMock.setValueCalls).toEqual([0]);
    expect(animMock.timings).toHaveLength(1);

    await act(async () => {
      useGame.getState().setSettings({ animations: false });
    });
    // Must not reset progress back to 0 when restarting with the reduced duration.
    expect(animMock.setValueCalls).toEqual([0]);
    expect(animMock.timings).toHaveLength(2);
    expect(animMock.timings[1]?.toValue).toBe(1);

    await act(async () => {
      animMock.timings[1]?.finish();
    });
    expect(onOpened).toHaveBeenCalledTimes(1);
  });

  it('replays entrance when closed and reopened', async () => {
    const onOpened = vi.fn();
    await act(async () => {
      root.render(
        <Modal open title="Settings" onClose={() => {}} onOpened={onOpened} variant="glass">
          <span>Body</span>
        </Modal>,
      );
    });
    await act(async () => {
      animMock.timings[0]?.finish();
    });
    await act(async () => {
      root.render(
        <Modal open={false} title="Settings" onClose={() => {}} onOpened={onOpened} variant="glass">
          <span>Body</span>
        </Modal>,
      );
    });
    await act(async () => {
      animMock.timings[1]?.finish();
    });
    await act(async () => {
      root.render(
        <Modal open title="Settings" onClose={() => {}} onOpened={onOpened} variant="glass">
          <span>Body</span>
        </Modal>,
      );
    });
    expect(animMock.setValueCalls).toEqual([0, 0]);
    expect(animMock.timings).toHaveLength(3);
    await act(async () => {
      animMock.timings[2]?.finish();
    });
    expect(onOpened).toHaveBeenCalledTimes(2);
  });

  it('switches paper Modal animationType to none under reduced motion while preserving glass none', async () => {
    await act(async () => {
      root.render(
        <Modal open title="Log" onClose={() => {}} variant="paper" placement="center">
          <span>Body</span>
        </Modal>,
      );
    });
    expect(host.querySelector('dialog')?.getAttribute('data-animation-type')).toBe('fade');

    await act(async () => {
      root.render(
        <Modal open title="Log" onClose={() => {}} variant="paper" placement="bottom">
          <span>Body</span>
        </Modal>,
      );
    });
    expect(host.querySelector('dialog')?.getAttribute('data-animation-type')).toBe('slide');

    await act(async () => {
      useGame.getState().setSettings({ animations: false });
    });
    expect(host.querySelector('dialog')?.getAttribute('data-animation-type')).toBe('none');

    await act(async () => {
      root.render(
        <Modal open title="Log" onClose={() => {}} variant="paper" placement="center">
          <span>Body</span>
        </Modal>,
      );
    });
    expect(host.querySelector('dialog')?.getAttribute('data-animation-type')).toBe('none');

    await act(async () => {
      root.render(
        <Modal open title="Settings" onClose={() => {}} variant="glass" placement="bottom">
          <span>Body</span>
        </Modal>,
      );
    });
    expect(host.querySelector('dialog')?.getAttribute('data-animation-type')).toBe('none');
  });
});

function readStyle(el: Element | null | undefined): Record<string, unknown> {
  const raw = el?.getAttribute('data-style');
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

describe('Modal safe-area insets', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    animMock.timings = [];
    animMock.setValueCalls = [];
    animMock.insets = { top: 0, right: 0, bottom: 0, left: 0 };
    animMock.dimensions = { width: 1280, height: 800 };
    useGame.getState().setSettings({ animations: false });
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

  it('adds zero extra offset when insets are 0 across placements', async () => {
    await act(async () => {
      root.render(
        <Modal open title="Center" onClose={() => {}} variant="paper" placement="center">
          <span>Body</span>
        </Modal>,
      );
    });
    const centerScrim = readStyle(host.querySelector('[data-testid="dialog-card"]')?.parentElement);
    expect(centerScrim).toMatchObject({
      paddingTop: 20,
      paddingRight: 20,
      paddingBottom: 20,
      paddingLeft: 20,
    });

    await act(async () => {
      root.render(
        <Modal open title="Right" onClose={() => {}} variant="glass" placement="right">
          <span>Body</span>
        </Modal>,
      );
    });
    const rightCard = host.querySelector('[data-testid="dialog-card"] > div');
    const rightScrim = host.querySelector('[data-testid="dialog-card"]')?.parentElement;
    const rightHeader = rightCard?.firstElementChild;
    expect(readStyle(rightScrim)).toMatchObject({
      paddingTop: 0,
      paddingRight: 0,
      paddingBottom: 0,
      paddingLeft: 0,
    });
    expect(readStyle(rightCard)).toMatchObject({ paddingLeft: 0, paddingRight: 0 });
    expect(readStyle(rightHeader)).toMatchObject({ paddingTop: 12 });

    await act(async () => {
      root.render(
        <Modal open title="Bottom" onClose={() => {}} variant="paper" placement="bottom">
          <span>Body</span>
        </Modal>,
      );
    });
    const bottomCard = host.querySelector('[data-testid="dialog-card"] > div');
    const bottomScrim = host.querySelector('[data-testid="dialog-card"]')?.parentElement;
    expect(readStyle(bottomScrim)).toMatchObject({
      paddingTop: 0,
      paddingRight: 0,
      paddingBottom: 0,
      paddingLeft: 0,
    });
    expect(readStyle(bottomCard)).toMatchObject({ paddingLeft: 0, paddingRight: 0 });
  });

  it('insets center, right, and narrow bottom modals away from notches and cutouts', async () => {
    animMock.insets = { top: 44, right: 48, bottom: 34, left: 32 };

    await act(async () => {
      root.render(
        <Modal open title="Center" onClose={() => {}} variant="paper" placement="center">
          <span>Body</span>
        </Modal>,
      );
    });
    expect(
      readStyle(host.querySelector('[data-testid="dialog-card"]')?.parentElement),
    ).toMatchObject({
      paddingTop: 44,
      paddingRight: 48,
      paddingBottom: 34,
      paddingLeft: 32,
    });

    // Wide right sheet keeps left edge flush while clearing top/right/bottom insets.
    await act(async () => {
      root.render(
        <Modal open title="Settings" onClose={() => {}} variant="glass" placement="right">
          <span>Body</span>
        </Modal>,
      );
    });
    let rightCard = host.querySelector('[data-testid="dialog-card"] > div');
    expect(readStyle(rightCard)).toMatchObject({ paddingLeft: 0, paddingRight: 48 });
    expect(readStyle(rightCard?.firstElementChild)).toMatchObject({ paddingTop: 44 });
    expect(readStyle(rightCard?.lastElementChild)).toMatchObject({ height: 34 });

    // Paper right sheet also clears insets.top and insets.right.
    await act(async () => {
      root.render(
        <Modal open title="Settings" onClose={() => {}} variant="paper" placement="right">
          <span>Body</span>
        </Modal>,
      );
    });
    rightCard = host.querySelector('[data-testid="dialog-card"] > div');
    expect(readStyle(rightCard)).toMatchObject({ paddingLeft: 0, paddingRight: 48 });
    expect(readStyle(rightCard?.firstElementChild)).toMatchObject({ paddingTop: 44 });

    // Narrow right sheet also clears left cutout when width < maxWidth.
    animMock.dimensions = { width: 400, height: 800 };
    await act(async () => {
      root.render(
        <Modal open title="Settings" onClose={() => {}} variant="paper" placement="right">
          <span>Body</span>
        </Modal>,
      );
    });
    rightCard = host.querySelector('[data-testid="dialog-card"] > div');
    expect(readStyle(rightCard)).toMatchObject({ paddingLeft: 32, paddingRight: 48 });

    // Narrow bottom sheet clears top notch on scrim, side cutouts on card, and bottom bar spacer.
    animMock.dimensions = { width: 420, height: 800 };
    await act(async () => {
      root.render(
        <Modal open title="Sheet" onClose={() => {}} variant="paper" placement="bottom">
          <span>Body</span>
        </Modal>,
      );
    });
    const bottomScrim = host.querySelector('[data-testid="dialog-card"]')?.parentElement;
    const bottomCard = host.querySelector('[data-testid="dialog-card"] > div');
    expect(readStyle(bottomScrim)).toMatchObject({ paddingTop: 44, paddingBottom: 0 });
    expect(readStyle(bottomCard)).toMatchObject({ paddingLeft: 32, paddingRight: 48 });
    expect(readStyle(bottomCard?.lastElementChild)).toMatchObject({ height: 34 });
  });
});
