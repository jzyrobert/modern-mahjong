// @vitest-environment jsdom
import { emptyState, type GameState, startHand } from '@mahjong/game-logic';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../state/game';
import { useTutorial } from '../state/tutorial';
import { ResultPanel } from './ResultPanel';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  send: vi.fn(),
}));

vi.mock('react-native', async () => {
  const rnw = (await vi.importActual('react-native-web' as string)) as Record<string, unknown>;
  return rnw;
});
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock('../net/transport-context', () => ({
  useTransport: () => ({ send: mocks.send }),
}));
vi.mock('./RulePanel', () => ({ RulePanel: () => null }));
vi.mock('./ScoringBreakdownModal', () => ({ ScoringBreakdownModal: () => null }));
vi.mock('./match/MatchSummaryModal', () => ({ MatchSummaryModal: () => null }));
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

describe('ResultPanel calculator link during active tutorial', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    useGame.getState().reset();
    useGame.getState().setState(makeWinningState(), 0);
    useTutorial.setState({ active: null, justCompleted: null });

    host = document.createElement('div');
    document.body.append(host);
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    useGame.getState().reset();
    useTutorial.setState({ active: null, justCompleted: null });
    vi.unstubAllGlobals();
  });

  it.each(['paper', 'glass'] as const)(
    'hides open-in-calculator in %s theme while a tutorial is active and shows it outside tutorials',
    async (theme) => {
      await act(async () => {
        root.render(
          <ResultPanel onAction={vi.fn()} mySeat={0} isHost onLeave={vi.fn()} theme={theme} />,
        );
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
      expect(host.querySelector('[data-testid="view-breakdown"]')).not.toBeNull();
    },
  );
});
