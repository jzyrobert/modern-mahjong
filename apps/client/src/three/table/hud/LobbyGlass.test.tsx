import { DEFAULT_RULES } from '@mahjong/game-logic';
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18nFor } from '../../../i18n';
import { useGame } from '../../../state/game';
import { LobbyGlass } from './LobbyGlass';

vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn(() => Promise.resolve()) }));
vi.mock('react-native-svg', () => ({
  default: 'svg',
  Circle: 'circle',
  Line: 'line',
  Path: 'path',
  Rect: 'rect',
}));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('react-native-web')),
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
vi.mock('../../../ui/useOrientation', () => ({ useIsLandscape: () => true }));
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
    useGame.getState().setSettings({ animations: true, locale: 'en' });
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

  it('renders server bot-* open-seat placeholders as localized open seats, while keeping real disconnected humans disconnected', async () => {
    const lobby = {
      players: [
        {
          playerId: 'host-1',
          seat: 0 as const,
          displayName: 'Alice',
          connected: true,
          isBot: false,
        },
        {
          playerId: 'bot-1',
          seat: 1 as const,
          displayName: 'Seat 2',
          connected: false,
          isBot: false,
        },
        {
          playerId: 'human-2',
          seat: 2 as const,
          displayName: 'Bob',
          connected: false,
          isBot: false,
        },
        {
          playerId: 'bot-3',
          seat: 3 as const,
          displayName: 'Seat 4',
          connected: false,
          isBot: false,
        },
      ],
      viewers: 0,
      host: 'host-1',
      rules: DEFAULT_RULES,
    };

    // English locale: open-seat placeholders show Open seat / Empty, never "Seat 2" / "Disconnected".
    await act(async () => {
      useGame.getState().setSettings({ locale: 'en' });
      root.render(
        <LobbyGlass
          rules={DEFAULT_RULES}
          lobby={lobby}
          seat={0}
          isHost
          matchCode="ABCD"
          joinInfo={null}
          onAction={() => {}}
          onLeave={() => {}}
          onSeatBot={() => {}}
          onUnseatBot={() => {}}
        />,
      );
    });

    const en = i18nFor('en', 'mandarin').m;
    const seatCardsEn = Array.from(host.querySelectorAll<HTMLElement>('[data-lobby-row]')).slice(
      0,
      4,
    );
    expect(seatCardsEn).toHaveLength(4);
    expect(seatCardsEn[0]!.textContent).toContain('Alice');
    expect(seatCardsEn[0]!.textContent).toContain(en.online);
    // Seat 1 & 3 are inert bot-* placeholders -> localized openSeat + empty (not "Seat 2" / "Disconnected").
    expect(seatCardsEn[1]!.textContent).toContain(en.openSeat);
    expect(seatCardsEn[1]!.textContent).toContain(en.empty);
    expect(seatCardsEn[1]!.textContent).not.toContain(en.disconnected);
    expect(seatCardsEn[3]!.textContent).toContain(en.openSeat);
    expect(seatCardsEn[3]!.textContent).toContain(en.empty);
    expect(seatCardsEn[3]!.textContent).not.toContain(en.disconnected);
    // Seat 2 is a genuine disconnected human -> keeps name + disconnected status.
    expect(seatCardsEn[2]!.textContent).toContain('Bob');
    expect(seatCardsEn[2]!.textContent).toContain(en.disconnected);

    // Traditional Chinese locale: open seats render localized Chinese labels, no English "Seat 2"/"Disconnected".
    await act(async () => {
      useGame.getState().setSettings({ locale: 'zh-HK' });
    });
    const zh = i18nFor('zh-HK', 'cantonese').m;
    const seatCardsZh = Array.from(host.querySelectorAll<HTMLElement>('[data-lobby-row]')).slice(
      0,
      4,
    );
    expect(seatCardsZh[1]!.textContent).toContain(zh.openSeat);
    expect(seatCardsZh[1]!.textContent).toContain(zh.empty);
    expect(seatCardsZh[1]!.textContent).not.toContain('Seat 2');
    expect(seatCardsZh[1]!.textContent).not.toContain(zh.disconnected);
    expect(seatCardsZh[2]!.textContent).toContain('Bob');
    expect(seatCardsZh[2]!.textContent).toContain(zh.disconnected);
  });
});
