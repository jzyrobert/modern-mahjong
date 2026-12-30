import { buildWall, emptyState, type GameState } from '@mahjong/game-logic';
import { act, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { useTutorial } from '../../state/tutorial';
import { MobileShell } from './MobileShell';
import { FELT_SKINS } from './skins';

const viewport = vi.hoisted(() => ({ width: 412, height: 915, scale: 1, fontScale: 1 }));

vi.mock('react-native', async () => ({
  ...((await vi.importActual('react-native-web' as string)) as Record<string, unknown>),
  useWindowDimensions: () => viewport,
}));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('../ResultPanel', () => ({
  THUMB_ACTIONS_H: 112,
  ResultPanel: ({ thumbSide }: { thumbSide?: string | null }) => (
    <div data-testid="mock-result-panel" data-thumb={thumbSide ?? 'off'} />
  ),
}));
vi.mock('./ChatBubbles', () => ({ ChatBubbles: () => null }));
vi.mock('./ClaimAnnouncementToast', () => ({ ClaimAnnouncementToast: () => null }));
vi.mock('./ClaimMissedToast', () => ({ ClaimMissedToast: () => null }));
vi.mock('./ConnectionBanner', () => ({
  ConnectionBanner: () => <div data-testid="mock-connection-banner" />,
}));
vi.mock('./DrawTileOverlay', () => ({ DrawTileOverlay: () => null }));
vi.mock('./LandscapeShell', () => ({
  LandscapeShell: () => <div data-testid="mock-landscape-shell" />,
}));
vi.mock('./MatchModals', () => ({ MatchModals: () => null }));
vi.mock('./MobileDrawCue', () => ({
  MobileDrawCue: ({ onPress }: { onPress: () => void }) => (
    <button type="button" data-testid="mock-draw-cue" onClick={onPress} />
  ),
}));
vi.mock('./PortraitShell', () => ({
  PortraitShell: ({ onDraw }: { onDraw?: () => void }) => (
    <div data-testid="mock-portrait-shell">
      {onDraw ? <button type="button" data-testid="mock-badge-draw" onClick={onDraw} /> : null}
    </div>
  ),
}));

const seatToPosition = { 0: 'bottom', 1: 'right', 2: 'top', 3: 'left' } as const;

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('MobileShell ResultPanel focus containment', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const renderShell = async (
    state: GameState,
    isLandscape = false,
    change: Partial<ComponentProps<typeof MobileShell>> = {},
  ) => {
    await act(async () => {
      root.render(
        <MobileShell
          state={state}
          seat={0}
          lobby={null}
          matchCode="SOLO"
          felt={FELT_SKINS.sage}
          isHost
          myTurn={false}
          needsDraw={false}
          canTsumo={false}
          tsumoFaan={null}
          concealedGangTiles={[]}
          promotedGangTiles={[]}
          hasClaimOption={false}
          nextDrawerSeat={null}
          aboutToDraw={false}
          drawCountdown={null}
          turnCountdown={null}
          latestDiscardId={null}
          userName="You"
          userWindGlyph="東"
          userWindBg="#fff"
          userWindFg="#000"
          drawnTileId={null}
          hintTileId={null}
          dismissCoach={null}
          readyWaits={[]}
          sortMode="suit"
          onSortModeChange={() => {}}
          onAction={() => {}}
          onLeave={() => {}}
          onSendChat={() => {}}
          onTileTap={() => {}}
          byPosition={null}
          seatToPosition={seatToPosition}
          isLandscape={isLandscape}
          settingsOpen={false}
          setSettingsOpen={() => {}}
          logOpen={false}
          setLogOpen={() => {}}
          referenceOpen={false}
          setReferenceOpen={() => {}}
          scoringOpen={false}
          setScoringOpen={() => {}}
          playersOpen={false}
          setPlayersOpen={() => {}}
          menuOpen={false}
          setMenuOpen={() => {}}
          {...change}
        />,
      );
    });
  };

  it('leaves mobile table backdrop interactive when lastResult is absent', async () => {
    await renderShell({ ...emptyState(), phase: 'turn' });
    const backdrop = host.querySelector<HTMLElement>('[data-testid="mobile-table-backdrop"]');
    expect(backdrop).not.toBeNull();
    expect(backdrop?.hasAttribute('inert')).toBe(false);
    expect(backdrop?.getAttribute('aria-hidden')).toBeNull();
    expect(host.querySelector('[data-testid="mock-result-panel"]')).toBeNull();
  });

  it('marks background portrait/landscape subtree inert and aria-hidden when lastResult is present', async () => {
    const resolvedState: GameState = {
      ...emptyState(),
      phase: 'resolved',
      lastResult: { kind: 'draw', reason: 'wall-empty' },
    };

    for (const isLandscape of [false, true]) {
      await renderShell(resolvedState, isLandscape);
      const backdrop = host.querySelector<HTMLElement>('[data-testid="mobile-table-backdrop"]');
      const result = host.querySelector<HTMLElement>('[data-testid="mock-result-panel"]');
      const banner = host.querySelector<HTMLElement>('[data-testid="mock-connection-banner"]');
      const drawCue = host.querySelector<HTMLElement>('[data-testid="mock-draw-cue"]');
      const activeShell = host.querySelector<HTMLElement>(
        isLandscape
          ? '[data-testid="mock-landscape-shell"]'
          : '[data-testid="mock-portrait-shell"]',
      );
      expect(backdrop?.hasAttribute('inert')).toBe(true);
      expect(backdrop?.getAttribute('aria-hidden')).toBe('true');
      expect(backdrop?.contains(activeShell)).toBe(true);
      expect(backdrop?.contains(drawCue)).toBe(true);
      expect(backdrop?.contains(result)).toBe(false);
      expect(backdrop?.contains(banner)).toBe(false);
    }
  });

  describe('the draw', () => {
    const state: GameState = { ...emptyState(), phase: 'turn', wall: buildWall().slice(0, 20) };
    const control = (id: 'draw-cue' | 'badge-draw') =>
      host.querySelector<HTMLElement>(`[data-testid="mock-${id}"]`);
    const onAction = vi.fn();
    const turn = { myTurn: true, needsDraw: true, onAction };
    const drawAction = { t: 'draw', seat: 0 };

    beforeEach(() => onAction.mockClear());
    afterEach(async () => {
      vi.useRealTimers();
      await act(async () => {
        useTutorial.setState({ active: null });
        useGame.setState({ drawAnimation: null });
      });
    });

    it.each([
      ['draw-cue', 'badge-draw'],
      ['badge-draw', 'draw-cue'],
    ] as const)('is sent once for a tap on %s and then on %s', async (first, second) => {
      await renderShell(state, false, turn);
      await act(async () => {
        control(first)!.click();
        control(second)!.click();
      });
      // A late second tap, with the answer still on its way.
      await act(async () => control(second)!.click());
      expect(onAction.mock.calls).toEqual([[drawAction]]);

      // The next turn has a draw of its own.
      await renderShell(state, false, { ...turn, needsDraw: false });
      expect(control('badge-draw')).toBeNull();
      await renderShell(state, false, turn);
      await act(async () => control(second)!.click());
      expect(onAction).toHaveBeenCalledTimes(2);
    });

    it('can be tried again when no answer comes', async () => {
      vi.useFakeTimers();
      await renderShell(state, false, turn);
      await act(async () => control('badge-draw')!.click());
      await act(async () => vi.advanceTimersByTime(4900));
      await act(async () => control('draw-cue')!.click());
      expect(onAction).toHaveBeenCalledTimes(1);
      await act(async () => vi.advanceTimersByTime(200));
      await act(async () => control('draw-cue')!.click());
      expect(onAction).toHaveBeenCalledTimes(2);
    });

    it('has the badge only where the tile can be drawn, outside a lesson', async () => {
      await renderShell(state, false, turn);
      expect(control('badge-draw')).not.toBeNull();
      await renderShell({ ...state, wall: [] }, false, turn);
      expect(control('badge-draw')).toBeNull();
      await renderShell(state, false, { ...turn, thumbSide: 'left' });
      expect(control('badge-draw')).toBeNull();

      await renderShell(state, false, turn);
      await act(async () => useGame.getState().flashDrawAnimation(state.wall[0]!));
      expect(control('badge-draw')).toBeNull();
      await act(async () => useGame.setState({ drawAnimation: null }));
      await act(async () =>
        useTutorial.setState({ active: { lessonId: 'scoring-intro', stepIndex: 0 } }),
      );
      expect(control('badge-draw')).toBeNull();
      // The tile itself still draws in a lesson.
      await act(async () => control('draw-cue')!.click());
      expect(onAction.mock.calls).toEqual([[drawAction]]);
    });
  });

  describe('in one-handed play', () => {
    const resolved: GameState = {
      ...emptyState(),
      phase: 'resolved',
      lastResult: { kind: 'draw', reason: 'wall-empty' },
    };
    const resultSide = () =>
      host.querySelector<HTMLElement>('[data-testid="mock-result-panel"]')?.dataset.thumb;
    const setSide = (thumbSide: 'off' | 'left' | 'right') =>
      act(async () => useGame.getState().setSettings({ thumbSide }));

    // Runs before the outer cleanup, while the shell is still on the page.
    afterEach(async () => {
      await setSide('off');
      await act(async () => useTutorial.setState({ active: null }));
      Object.assign(viewport, { width: 412, height: 915 });
    });

    it.each(['off', 'left', 'right'] as const)('lays the result out for %s', async (side) => {
      await setSide(side);
      await renderShell({ ...emptyState(), phase: 'turn' });
      await renderShell(resolved);
      expect(resultSide()).toBe(side);
    });

    it('keeps the usual result in a lesson and sideways', async () => {
      await setSide('left');
      await act(async () =>
        useTutorial.setState({ active: { lessonId: 'scoring-intro', stepIndex: 0 } }),
      );
      await renderShell(resolved);
      expect(resultSide()).toBe('off');

      await act(async () => useTutorial.setState({ active: null }));
      await renderShell({ ...emptyState(), phase: 'turn' });
      Object.assign(viewport, { width: 915, height: 412 });
      await renderShell(resolved, true);
      expect(resultSide()).toBe('off');
    });
  });
});
