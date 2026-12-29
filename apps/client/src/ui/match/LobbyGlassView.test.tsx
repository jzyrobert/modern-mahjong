// @vitest-environment jsdom
import { DEFAULT_RULES } from '@mahjong/game-logic';
import type { PublicPlayer } from '@mahjong/protocol';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type LobbyState, useGame } from '../../state/game';
import { LobbyGlassView } from './LobbyGlassView';

vi.mock('react-native', async () => {
  const rnw = (await vi.importActual('react-native-web' as string)) as Record<string, unknown>;
  return {
    ...rnw,
    useWindowDimensions: () => ({ width: 375, height: 667, scale: 2, fontScale: 1 }),
  };
});
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('../../net/invite-url', () => ({
  buildInviteUrl: () => 'https://example.test/?join=QM123',
  buildLanInviteUrl: () => '',
}));
vi.mock('./LobbyCopy', () => ({
  useLobbyCopy: () => ({ copiedText: null, copy: vi.fn() }),
}));
vi.mock('../FullscreenPrompt', () => ({ FullscreenPrompt: () => null }));
vi.mock('../useStableViewportHeight', () => ({ useStableViewportHeight: () => 667 }));
vi.mock('../tutorial/useReducedMotion', () => ({ useReducedMotion: () => true }));
vi.mock('../RulePanel', () => ({
  RulePanel: ({ collapsible }: { collapsible?: boolean }) => (
    <div data-testid={collapsible ? 'rules-collapsed' : 'rules-expanded'} />
  ),
}));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

function makeLobby(withMatchmaking: boolean): LobbyState {
  const players: PublicPlayer[] = [
    { playerId: 'seat-0', displayName: 'You', seat: 0, connected: true, isBot: false },
    { playerId: 'bot-1', displayName: 'Seat 2', seat: 1, connected: false, isBot: false },
    { playerId: 'bot-2', displayName: 'Seat 3', seat: 2, connected: false, isBot: false },
    { playerId: 'bot-3', displayName: 'Seat 4', seat: 3, connected: false, isBot: false },
  ];
  return {
    players,
    host: 'seat-0',
    rules: DEFAULT_RULES,
    matchmaking: withMatchmaking ? { deadlineMs: Date.now() + 20_000, totalMs: 20_000 } : null,
  };
}

describe('LobbyGlassView portrait 3D rules auto-collapse', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    useGame.getState().reset();
    host = document.createElement('div');
    document.body.append(host);
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    root = createRoot(host);

    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.dataset?.testid === 'lobby-portrait-scroll') return 380;
      return 0;
    });
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.dataset?.testid === 'lobby-portrait-scroll') {
        const hasExpandedRules = this.querySelector('[data-testid="rules-expanded"]') !== null;
        const hasBanner = this.querySelector('[data-testid="quick-match-banner"]') !== null;
        const hasBots = this.querySelector('[data-testid="lobby-portrait-bots"]') !== null;
        if (hasExpandedRules && (hasBanner || hasBots)) return 640;
        return 300;
      }
      return 0;
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    useGame.getState().reset();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const renderView = async (lobby: LobbyState | null) => {
    await act(async () => {
      root.render(
        <LobbyGlassView
          rules={DEFAULT_RULES}
          lobby={lobby}
          seat={0}
          isHost
          matchCode="QM123"
          joinInfo={{
            kind: 'online',
            host: 'http://127.0.0.1:8787',
            code: 'QM123',
            quickMatch: true,
          }}
          onAction={vi.fn()}
          onLeave={vi.fn()}
          onSeatBot={vi.fn()}
          onUnseatBot={vi.fn()}
          backdrop={() => <div data-testid="mock-3d" />}
          feltBands={{ landscape: 40, portrait: 80 }}
        />,
      );
    });
  };

  it('collapses rules into lobby-portrait-rules when lobby is already populated on mount', async () => {
    await renderView(makeLobby(true));
    expect(host.querySelector('[data-testid="quick-match-banner"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="lobby-portrait-rules"]')).not.toBeNull();
  });

  it('re-evaluates portrait rules collapse when lobby arrives after initial state frame', async () => {
    // Frame 1: `state` arrives before `lobby` (lobby === null).
    await renderView(null);
    expect(host.querySelector('[data-testid="lobby-portrait-scroll"]')).not.toBeNull();

    // Frame 2: `lobby` arrives with quick-match banner + 3 open-seat bot controls.
    await renderView(makeLobby(true));
    expect(host.querySelector('[data-testid="quick-match-banner"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="lobby-portrait-rules"]')).not.toBeNull();
  });
});
