import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MenuSidePanel } from './MenuSidePanel';

const panelMock = vi.hoisted(() => ({
  insets: { top: 0, right: 0, bottom: 0, left: 0 },
  dimensions: { width: 1280, height: 800 },
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => panelMock.insets,
}));

vi.mock('./MenuSheet', () => ({
  MenuRowsList: () => <div data-testid="menu-rows" />,
  useConfirmTutorial: () => ({
    confirming: false,
    requestConfirm: () => {},
    stay: () => {},
    confirm: () => {},
  }),
}));

vi.mock('../menu/ConfirmLeaveMatchModal', () => ({
  ConfirmLeaveMatchModal: () => null,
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
    }
    interpolate() {
      return 0;
    }
  }
  const noopAnim = {
    start: (cb?: (result: { finished: boolean }) => void) => {
      cb?.({ finished: true });
    },
    stop: () => {},
  };
  return {
    Animated: {
      Value: FakeValue,
      View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
      parallel: () => noopAnim,
      timing: () => noopAnim,
    },
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    Easing: {
      bezier: () => (t: number) => t,
      ease: (t: number) => t,
      out: (fn: (t: number) => number) => fn,
    },
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? <dialog open>{children}</dialog> : null,
    Platform: { OS: 'web' },
    Pressable: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    View: forwardRef<HTMLDivElement, { children?: ReactNode; style?: unknown; testID?: string }>(
      ({ children, style, testID }, ref) => (
        <div ref={ref} data-testid={testID} data-style={style ? JSON.stringify(style) : undefined}>
          {children}
        </div>
      ),
    ),
    useWindowDimensions: () => panelMock.dimensions,
  };
});

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

function readStyle(el: Element | null | undefined): Record<string, unknown> {
  const raw = el?.getAttribute('data-style');
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

describe('MenuSidePanel safe-area insets', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    panelMock.insets = { top: 0, right: 0, bottom: 0, left: 0 };
    panelMock.dimensions = { width: 1280, height: 800 };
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
    vi.unstubAllGlobals();
  });

  const renderPanel = (theme: 'paper' | 'glass' = 'paper') =>
    act(async () => {
      root.render(
        <MenuSidePanel
          open
          onClose={() => {}}
          onOpenSettings={() => {}}
          onOpenLog={() => {}}
          onOpenReference={() => {}}
          onOpenScoring={() => {}}
          onLeave={() => {}}
          theme={theme}
        />,
      );
    });

  it('keeps zero padding when safe-area insets are 0', async () => {
    await renderPanel('glass');
    const card = host.querySelector('dialog > div > div > div');
    expect(readStyle(card)).toMatchObject({
      paddingTop: 0,
      paddingBottom: 0,
      paddingLeft: 0,
      paddingRight: 0,
    });
  });

  it('applies top, bottom, and right insets on wide viewports and left inset when narrow', async () => {
    panelMock.insets = { top: 44, right: 48, bottom: 21, left: 32 };
    await renderPanel('paper');
    let card = host.querySelector('dialog > div > div > div');
    expect(readStyle(card)).toMatchObject({
      paddingTop: 44,
      paddingBottom: 21,
      paddingLeft: 0,
      paddingRight: 48,
    });

    panelMock.dimensions = { width: 400, height: 800 };
    await renderPanel('glass');
    card = host.querySelector('dialog > div > div > div');
    expect(readStyle(card)).toMatchObject({
      paddingTop: 44,
      paddingBottom: 21,
      paddingLeft: 32,
      paddingRight: 48,
    });
  });
});
