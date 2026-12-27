import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectionBanner } from './ConnectionBanner';

const safeAreaMock = vi.hoisted(() => ({
  insets: { top: 0, right: 0, bottom: 0, left: 0 },
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => safeAreaMock.insets,
}));

vi.mock('../useRefusal', () => ({
  useRefusal: () => null,
}));

vi.mock('react-native', async () => {
  const { forwardRef } = await import('react');
  return {
    Pressable: ({
      children,
      accessibilityLabel,
    }: {
      children?: ReactNode;
      accessibilityLabel?: string;
    }) => (
      <button type="button" aria-label={accessibilityLabel}>
        {children}
      </button>
    ),
    Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    View: forwardRef<HTMLDivElement, { children?: ReactNode; style?: unknown; testID?: string }>(
      ({ children, style, testID }, ref) => (
        <div ref={ref} data-testid={testID} data-style={style ? JSON.stringify(style) : undefined}>
          {children}
        </div>
      ),
    ),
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

describe('ConnectionBanner safe-area insets', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    safeAreaMock.insets = { top: 0, right: 0, bottom: 0, left: 0 };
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

  it('keeps baseline top/left/right offsets when insets are 0', async () => {
    await act(async () => {
      root.render(
        <ConnectionBanner
          status="closed"
          isSolo={false}
          onReconnect={() => {}}
          onLeave={() => {}}
        />,
      );
    });
    expect(readStyle(host.firstElementChild)).toMatchObject({
      top: 10,
      left: 12,
      right: 12,
    });
  });

  it('adds top, left, and right safe-area insets when non-zero', async () => {
    safeAreaMock.insets = { top: 44, right: 48, bottom: 21, left: 32 };
    await act(async () => {
      root.render(
        <ConnectionBanner
          status="connecting"
          isSolo={false}
          reconnectAttempt={2}
          onReconnect={() => {}}
          onLeave={() => {}}
          theme="glass"
        />,
      );
    });
    expect(readStyle(host.firstElementChild)).toMatchObject({
      top: 54,
      left: 44,
      right: 60,
    });
  });

  it('renders nothing for solo or idle matches', async () => {
    await act(async () => {
      root.render(<ConnectionBanner status="closed" isSolo onLeave={() => {}} />);
    });
    expect(host.firstElementChild).toBeNull();
  });
});
