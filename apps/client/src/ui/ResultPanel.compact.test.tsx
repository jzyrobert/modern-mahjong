// @vitest-environment jsdom
import { emptyState, type GameState, startHand } from '@mahjong/game-logic';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../state/game';
import { useTutorial } from '../state/tutorial';
import { ResultPanel } from './ResultPanel';

vi.mock('react-native', async () => {
  const rnw = (await vi.importActual('react-native-web' as string)) as Record<string, unknown>;
  return {
    ...rnw,
    useWindowDimensions: () => ({ width: 375, height: 667, scale: 2, fontScale: 1 }),
  };
});
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useFocusEffect: () => {},
}));
vi.mock('../net/transport-context', () => ({ useTransport: () => ({ send: vi.fn() }) }));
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

describe('ResultPanel mobile touch targets', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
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

  it('keeps primary action buttons >= 44px minHeight on 375x667 mobile viewport', async () => {
    await act(async () => {
      root.render(<ResultPanel compact onAction={vi.fn()} mySeat={0} isHost onLeave={vi.fn()} />);
    });

    const buttons = Array.from(host.querySelectorAll<HTMLElement>('[role="button"]'));
    expect(buttons.length).toBeGreaterThanOrEqual(4);
    for (const btn of buttons) {
      const minH = Number.parseFloat(getComputedStyle(btn).minHeight || '0');
      expect(
        minH,
        `Button "${btn.textContent}" has minHeight=${minH} (< 44px touch target)`,
      ).toBeGreaterThanOrEqual(44);
    }
  });

  it.each([
    [null, 'row', 'wrap'],
    ['left', 'row', 'wrap-reverse'],
    ['right', 'row-reverse', 'wrap-reverse'],
  ] as const)('thumb on %s: lays out the actions for it', async (thumbSide, direction, wrap) => {
    const onAction = vi.fn();
    const onLeave = vi.fn();
    await act(async () => {
      root.render(
        <ResultPanel
          compact
          onAction={onAction}
          mySeat={0}
          isHost
          onLeave={onLeave}
          thumbSide={thumbSide}
        />,
      );
    });
    const actions = host.querySelector<HTMLElement>('[data-testid="result-actions"]')!;
    const style = getComputedStyle(actions);
    expect([style.flexDirection, style.flexWrap]).toEqual([direction, wrap]);
    expect(style.position === 'sticky').toBe(thumbSide !== null);
    // They end the panel, in the same order for the keyboard.
    expect(actions.nextElementSibling).toBeNull();
    const [next, leave] = Array.from(actions.querySelectorAll<HTMLElement>('[role="button"]'));
    expect([next?.textContent, leave?.textContent]).toEqual(['Start next hand', 'Leave match']);
    // The next hand has the lowest line to itself.
    expect(getComputedStyle(next!).flexBasis === '100%').toBe(thumbSide !== null);
    await act(async () => next!.click());
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ t: 'startHand' }));
    await act(async () => leave!.click());
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('has nothing under the pinned actions (card: %s)', async (card) => {
    await act(async () => {
      root.render(
        <ResultPanel
          compact
          card={card}
          onAction={vi.fn()}
          mySeat={0}
          isHost
          onLeave={vi.fn()}
          thumbSide="right"
        />,
      );
    });
    const actions = host.querySelector<HTMLElement>('[data-testid="result-actions"]')!;
    const panel = getComputedStyle(actions.parentElement!);
    expect(panel.paddingBottom).toBe('0px');
    if (card) expect(panel.borderBottomWidth).toBe('0px');
    expect(getComputedStyle(actions).bottom).toBe('0px');
  });

  it('leaves the next hand to the host in one-handed play too', async () => {
    const onAction = vi.fn();
    await act(async () => {
      root.render(
        <ResultPanel
          compact
          onAction={onAction}
          mySeat={0}
          isHost={false}
          onLeave={vi.fn()}
          thumbSide="left"
        />,
      );
    });
    const next = host.querySelector<HTMLElement>('[data-testid="result-actions"] [role="button"]')!;
    expect(next.getAttribute('aria-disabled')).toBe('true');
    await act(async () => next.click());
    expect(onAction).not.toHaveBeenCalled();
  });
});
