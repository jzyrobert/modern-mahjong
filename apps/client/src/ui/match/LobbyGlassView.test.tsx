// @vitest-environment jsdom
import { DEFAULT_RULES } from '@mahjong/game-logic';
import type { PublicPlayer } from '@mahjong/protocol';
import { act, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type LobbyState, useGame } from '../../state/game';
import { useTutorial } from '../../state/tutorial';
import { LobbyGlassView } from './LobbyGlassView';

const viewport = vi.hoisted(() => ({ width: 375, height: 667, scale: 2, fontScale: 1 }));

vi.mock('react-native', async () => {
  const rnw = (await vi.importActual('react-native-web' as string)) as Record<string, unknown>;
  return {
    ...rnw,
    useWindowDimensions: () => viewport,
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
vi.mock('../useStableViewportHeight', () => ({ useStableViewportHeight: () => viewport.height }));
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

describe('LobbyGlassView in portrait 3D', () => {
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
        const hasBots = this.querySelector('[data-testid="lobby-portrait-bots"]') !== null;
        if (hasExpandedRules && hasBots) return 640;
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

  const renderView = async (
    lobby: LobbyState | null,
    props: Partial<ComponentProps<typeof LobbyGlassView>> = {},
  ) => {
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
          {...props}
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

  const byTestId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const buttonNames = () =>
    Array.from(host.querySelectorAll('button')).map((b) => b.textContent?.trim() ?? '');
  const allSeated = (): LobbyState => {
    const lobby = makeLobby(true);
    return {
      ...lobby,
      players: lobby.players.map((p) => (p.seat === 0 ? p : { ...p, isBot: true })),
    };
  };

  it.each([
    { name: 'the host', props: {} },
    { name: 'a guest', props: { isHost: false } },
  ])('gives $name of a Quick Match one way out and nothing to start', async ({ props }) => {
    const onLeave = vi.fn();
    await renderView(makeLobby(true), { ...props, onLeave });
    expect(host.querySelector('h1')?.textContent).toBe('Quick Match');
    expect(host.textContent).toContain('Bots will fill any open seats');
    expect(host.textContent).not.toMatch(
      /Start when everyone|Fill every seat|Waiting for the host/,
    );
    expect(buttonNames()).not.toContain('Start match');
    expect(buttonNames()).not.toContain('Leave');

    // Out of the scrolling panel, so it stays in view.
    expect(byTestId('lobby-portrait-scroll')?.contains(byTestId('quick-match-banner'))).toBe(false);
    expect(byTestId('quick-match-countdown')?.getAttribute('role')).toBe('timer');
    expect(byTestId('quick-match-banner')?.closest('[aria-live]')).toBeNull();
    expect(byTestId('quick-match-humans')?.textContent).toBe('1/4 players');

    await act(async () => byTestId('quick-match-cancel')?.click());
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('lets only the host start early, once every seat is taken', async () => {
    const onAction = vi.fn();
    await renderView(allSeated(), { onAction, isHost: false });
    expect(buttonNames()).not.toContain('Start match');

    await renderView(allSeated(), { onAction });
    expect(host.textContent).not.toContain('Bots will fill any open seats');
    const start = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === 'Start match',
    );
    await act(async () => start?.click());
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ t: 'startHand' }));
  });

  const setSide = (thumbSide: 'off' | 'left' | 'right') =>
    act(async () => useGame.getState().setSettings({ thumbSide }));

  it('puts Start, or Cancel in a Quick Match, nearest the chosen thumb', async () => {
    const row = (id: string) => byTestId(id)?.style;
    try {
      for (const [side, start, cancel] of [
        ['left', 'row', 'row-reverse'],
        ['right', 'row-reverse', 'row'],
      ] as const) {
        await setSide(side);
        await renderView(makeLobby(false));
        expect(row('lobby-start-leave')?.flexDirection).toBe(start);
        expect(row('lobby-start-leave')?.width).toBe('236px');
        await renderView(makeLobby(true));
        expect(row('quick-match-banner')?.flexDirection).toBe(cancel);
        expect(row('quick-match-banner')?.justifyContent).toBe('flex-end');
      }
      await setSide('off');
      await renderView(makeLobby(true));
      expect(row('quick-match-banner')?.flexDirection).toBe('');
      await renderView(makeLobby(false));
      expect(row('lobby-start-leave')?.width).toBe('');
    } finally {
      await setSide('off');
    }
  });

  it('keeps the usual buttons on a small tablet and in a lesson', async () => {
    const width = () => byTestId('lobby-start-leave')?.style.width;
    // A new room each time, as its size and the lesson are set from outside.
    const show = async () => {
      await act(async () => root.render(null));
      await renderView(makeLobby(false));
    };
    try {
      await setSide('left');
      for (const [w, h, expected] of [
        [480, 900, '236px'],
        [481, 900, ''],
        [600, 900, ''],
      ] as const) {
        Object.assign(viewport, { width: w, height: h });
        await show();
        expect(width()).toBe(expected);
      }

      Object.assign(viewport, { width: 375, height: 667 });
      await act(async () => useTutorial.getState().begin('claims'));
      await show();
      expect(width()).toBe('');
    } finally {
      await act(async () => root.render(null));
      Object.assign(viewport, { width: 375, height: 667 });
      await act(async () => useTutorial.getState().dismiss());
      await setSide('off');
    }
  });

  it('keeps the usual title, Start and Leave in a room without a countdown', async () => {
    await renderView(makeLobby(false));
    expect(host.querySelector('h1')?.textContent).toBe('Lobby');
    expect(byTestId('quick-match-banner')).toBeNull();
    expect(buttonNames()).toEqual(expect.arrayContaining(['Start match', 'Leave']));
    expect(host.textContent).toContain('Fill every seat');
  });
});
