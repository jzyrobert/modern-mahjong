// @vitest-environment jsdom
import { emptyState, type GameState, startHand } from '@mahjong/game-logic';
import { act, type ReactNode, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type LobbyState, useGame } from '../state/game';
import { useTutorial } from '../state/tutorial';
import { ResultPanel } from './ResultPanel';
import { DISMISS_MS } from './timing';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  send: vi.fn(),
  /** Whether the match is in front, or under another screen. */
  focused: true,
  setFocused: (_focused: boolean) => {},
}));

vi.mock('react-native', async () => {
  const rnw = (await vi.importActual('react-native-web' as string)) as Record<string, unknown>;
  return rnw;
});
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: mocks.push }),
  useFocusEffect: (effect: () => undefined | (() => void)) => {
    const [focused, setFocused] = useState(mocks.focused);
    mocks.setFocused = setFocused;
    useEffect(() => (focused ? effect() : undefined), [focused, effect]);
  },
}));
vi.mock('../net/transport-context', () => ({
  useTransport: () => ({ send: mocks.send }),
}));
vi.mock('./RulePanel', () => ({ RulePanel: () => null }));
vi.mock('./ScoringBreakdownModal', () => ({
  ScoringBreakdownModal: ({ open }: { open: boolean }) =>
    open ? <div data-testid="breakdown" /> : null,
}));
vi.mock('./match/MatchSummaryModal', () => ({
  MatchSummaryModal: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? <button type="button" data-testid="standings" onClick={onClose} /> : null,
}));
vi.mock('./Tile', () => ({ Tile: () => null }));
vi.mock('./match/MeldStrip', () => ({ MeldStrip: () => null }));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

function makeWinningState(): GameState {
  const base = startHand(emptyState(), 5, 0).state;
  const winTile = base.hands[0][0]!;
  return {
    ...base,
    phase: 'resolved',
    lastResult: {
      kind: 'win',
      winner: 0,
      from: 0,
      tile: winTile,
      selfDraw: true,
      faan: 3,
      breakdown: [{ name: '平和', english: 'All chows', faan: 1, tiles: [] }],
    },
  };
}

describe('ResultPanel', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  const initialSettings = useGame.getState().settings;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    useGame.getState().reset();
    useGame.getState().setState(makeWinningState(), 0);
    useTutorial.setState({ active: null, justCompleted: null });
    mocks.focused = true;

    host = document.createElement('div');
    document.body.append(host);
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    useGame.setState({ settings: initialSettings });
    host.remove();
    useGame.getState().reset();
    useTutorial.setState({ active: null, justCompleted: null });
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  describe('final standings', () => {
    const summary = () => ({
      matchLength: 'east' as const,
      totalHands: 4,
      draws: 0,
      windsCompleted: 1,
      standings: [],
    });
    const show = (key = 'a') =>
      act(async () =>
        root.render(
          <ResultPanel key={key} onAction={vi.fn()} mySeat={0} isHost onLeave={vi.fn()} />,
        ),
      );
    const focus = (focused: boolean) => act(async () => mocks.setFocused(focused));
    const wait = (ms = DISMISS_MS) => act(async () => vi.advanceTimersByTime(ms));
    const dialog = (id = 'standings') => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

    beforeEach(() => {
      vi.useFakeTimers();
      useGame.setState({ matchSummary: summary() });
    });

    it('open by themselves in front, once, however the panel is rebuilt', async () => {
      await show();
      await wait(DISMISS_MS - 1);
      expect(dialog()).toBeNull();
      await wait(1);
      await act(async () => dialog()!.click());
      expect(dialog()).toBeNull();
      await focus(false);
      await focus(true);
      await wait();
      await show('rebuilt');
      await wait();
      expect(dialog()).toBeNull();
      // The next match has its own.
      await act(async () => useGame.setState({ matchSummary: summary() }));
      await wait();
      expect(dialog()).not.toBeNull();
    });

    it.each([true, false])('wait for the match to be in front (it was before: %s)', async (was) => {
      mocks.focused = was;
      await show();
      await wait(1000);
      await focus(false);
      await wait();
      expect(dialog()).toBeNull();
      await focus(true);
      await wait();
      expect(dialog()).not.toBeNull();
    });

    it('and the score breakdown never cover another screen, and are still open after it', async () => {
      await show();
      await act(async () => dialog('view-breakdown')!.click());
      await wait();
      await focus(false);
      expect(dialog()).toBeNull();
      expect(dialog('breakdown')).toBeNull();
      await focus(true);
      expect(dialog()).not.toBeNull();
      expect(dialog('breakdown')).not.toBeNull();
    });
  });

  it('keeps one stamp next to the result when the server resends the hand', async () => {
    await act(async () =>
      root.render(<ResultPanel onAction={vi.fn()} mySeat={0} isHost onLeave={vi.fn()} />),
    );
    const stamp = host.querySelector('[data-testid="win-stamp"]');
    expect(stamp).not.toBeNull();
    expect(stamp?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('[data-testid="win-backdrop"]')).toBeNull();
    await act(async () => useGame.getState().setState(makeWinningState(), 0));
    expect(host.querySelector('[data-testid="win-stamp"]')).toBe(stamp);
    await act(async () =>
      useGame.setState({ settings: { ...initialSettings, animations: false } }),
    );
    expect(stamp?.classList.contains('mj-win-stamp')).toBe(false);
    const next = makeWinningState();
    const result = next.lastResult;
    if (result?.kind !== 'win') throw Error('expected win');
    await act(async () =>
      useGame.getState().setState({ ...next, lastResult: { ...result, faan: 4 } }, 0),
    );
    expect(host.querySelectorAll('[data-testid="win-stamp"]')).toHaveLength(1);
    expect(host.querySelector('[data-testid="win-stamp"]')).not.toBe(stamp);
  });

  it.each([0, 3] as const)(
    'identifies the discarder in the permanent result for seat %i',
    async (mySeat) => {
      const hand = makeWinningState();
      const win = hand.lastResult;
      if (win?.kind !== 'win') throw Error('expected win');
      const lobby = {
        players: ['Ann', 'Ben', 'Cat', 'Dan'].map((displayName, seat) => ({
          seat,
          playerId: `p${seat}`,
          displayName,
          isBot: false,
          connected: true,
        })),
      } as LobbyState;
      useGame.setState({
        lobby,
        state: { ...hand, lastResult: { ...win, selfDraw: false, from: 3 } },
      });
      await act(async () =>
        root.render(
          <ResultPanel onAction={vi.fn()} mySeat={mySeat} isHost onLeave={vi.fn()} card={false} />,
        ),
      );
      const label = mySeat === 3 ? 'Discarded by you' : 'Discarded by Dan';
      expect(host.textContent).toContain(label);
      expect(host.querySelector('[role="region"]')?.getAttribute('aria-label')).toContain(label);
      expect(host.querySelectorAll('[data-testid="win-stamp"]')).toHaveLength(1);
    },
  );

  it('hides open-in-calculator while a tutorial is active and shows it outside tutorials', async () => {
    await act(async () => {
      root.render(<ResultPanel onAction={vi.fn()} mySeat={0} isHost onLeave={vi.fn()} />);
    });

    // Outside a tutorial: calculator link is shown and pushes to /calculator.
    const calcBtn = host.querySelector<HTMLElement>('[data-testid="open-in-calculator"]');
    expect(calcBtn).not.toBeNull();
    expect(host.querySelector('[data-testid="view-breakdown"]')).not.toBeNull();
    await act(async () => {
      calcBtn!.click();
    });
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(String(mocks.push.mock.calls[0]?.[0])).toMatch(/^\/calculator\?/);

    // While a tutorial is active (e.g. Lessons 13–14): calculator link is hidden.
    await act(async () => {
      useTutorial.setState({
        active: { lessonId: 'scoring-intro', stepIndex: 1 },
        justCompleted: null,
      });
    });
    expect(host.querySelector('[data-testid="open-in-calculator"]')).toBeNull();
    expect(host.querySelector('[data-testid="win-stamp"]')).toBeNull();
    expect(host.querySelector('[data-testid="view-breakdown"]')).not.toBeNull();
  });
});
