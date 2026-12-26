import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { GlassSheet } from './GlassSheet';

const safeAreaMock = vi.hoisted(() => ({
  insets: { top: 0, right: 0, bottom: 0, left: 0 },
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => safeAreaMock.insets,
}));

vi.mock('react-native', async () => {
  const { forwardRef } = await import('react');
  return {
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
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
  };
});

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('GlassSheet reduced motion', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    safeAreaMock.insets = { top: 0, right: 0, bottom: 0, left: 0 };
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

  it('uses fade/slide when animations are enabled and none when reduced motion is active', async () => {
    await act(async () => {
      root.render(
        <GlassSheet open title="Menu" onClose={() => {}} placement="center">
          <span>Body</span>
        </GlassSheet>,
      );
    });
    expect(host.querySelector('dialog')?.getAttribute('data-animation-type')).toBe('fade');

    await act(async () => {
      root.render(
        <GlassSheet open title="Menu" onClose={() => {}} placement="bottom">
          <span>Body</span>
        </GlassSheet>,
      );
    });
    expect(host.querySelector('dialog')?.getAttribute('data-animation-type')).toBe('slide');

    await act(async () => {
      useGame.getState().setSettings({ animations: false });
    });
    expect(host.querySelector('dialog')?.getAttribute('data-animation-type')).toBe('none');

    await act(async () => {
      root.render(
        <GlassSheet open title="Menu" onClose={() => {}} placement="center">
          <span>Body</span>
        </GlassSheet>,
      );
    });
    expect(host.querySelector('dialog')?.getAttribute('data-animation-type')).toBe('none');
  });

  it('keeps baseline offsets at zero insets and applies safe-area insets on center and bottom', async () => {
    const readStyle = (el: Element | null | undefined): Record<string, unknown> => {
      const raw = el?.getAttribute('data-style');
      return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    };

    await act(async () => {
      root.render(
        <GlassSheet open title="Menu" onClose={() => {}} placement="center">
          <span>Body</span>
        </GlassSheet>,
      );
    });
    expect(readStyle(host.querySelector('dialog > div'))).toMatchObject({
      paddingTop: 20,
      paddingRight: 20,
      paddingBottom: 20,
      paddingLeft: 20,
    });

    await act(async () => {
      root.render(
        <GlassSheet open title="Menu" onClose={() => {}} placement="bottom">
          <span>Body</span>
        </GlassSheet>,
      );
    });
    expect(readStyle(host.querySelector('dialog > div'))).toMatchObject({
      paddingTop: 0,
      paddingRight: 0,
      paddingBottom: 0,
      paddingLeft: 0,
    });

    safeAreaMock.insets = { top: 44, right: 48, bottom: 34, left: 32 };
    await act(async () => {
      root.render(
        <GlassSheet open title="Menu" onClose={() => {}} placement="center">
          <span>Body</span>
        </GlassSheet>,
      );
    });
    expect(readStyle(host.querySelector('dialog > div'))).toMatchObject({
      paddingTop: 44,
      paddingRight: 48,
      paddingBottom: 34,
      paddingLeft: 32,
    });

    await act(async () => {
      root.render(
        <GlassSheet open title="Menu" onClose={() => {}} placement="bottom">
          <span>Body</span>
        </GlassSheet>,
      );
    });
    const bottomScrim = host.querySelector('dialog > div');
    const bottomCard = bottomScrim?.firstElementChild;
    expect(readStyle(bottomScrim)).toMatchObject({
      paddingTop: 44,
      paddingRight: 48,
      paddingBottom: 0,
      paddingLeft: 32,
    });
    expect(readStyle(bottomCard?.lastElementChild)).toMatchObject({ height: 34 });
  });
});
