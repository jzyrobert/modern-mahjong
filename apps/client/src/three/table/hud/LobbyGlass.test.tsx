import { DEFAULT_RULES } from '@mahjong/game-logic';
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../../state/game';
import { LobbyGlass } from './LobbyGlass';

vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn(() => Promise.resolve()) }));
vi.mock('react-native', () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: () => Promise.resolve(false),
    addEventListener: () => ({ remove: () => {} }),
  },
  Platform: { OS: 'web' },
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('../../../ui/RulePanel', () => ({ RulePanel: () => null }));
vi.mock('./LobbyTableBackdrop', () => ({
  LOBBY_LANDSCAPE_FELT_BAND: 80,
  LOBBY_PORTRAIT_FELT_BAND: 80,
  LobbyTableBackdrop: () => null,
}));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('LobbyGlass reduced motion', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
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

  it('sets data-reduced-motion="true" on root when in-app animations are disabled', async () => {
    await act(async () => {
      root.render(
        <LobbyGlass
          rules={DEFAULT_RULES}
          lobby={null}
          seat={0}
          isHost
          matchCode="SOLO"
          joinInfo={null}
          onAction={() => {}}
          onLeave={() => {}}
          onSeatBot={() => {}}
          onUnseatBot={() => {}}
        />,
      );
    });
    const lobbyRoot = host.querySelector<HTMLElement>('[data-testid="lobby-3d"]');
    expect(lobbyRoot).not.toBeNull();
    expect(lobbyRoot?.getAttribute('data-reduced-motion')).toBeNull();

    await act(async () => {
      useGame.getState().setSettings({ animations: false });
    });
    expect(lobbyRoot?.getAttribute('data-reduced-motion')).toBe('true');

    await act(async () => {
      useGame.getState().setSettings({ animations: true });
    });
    expect(lobbyRoot?.getAttribute('data-reduced-motion')).toBeNull();
  });
});
