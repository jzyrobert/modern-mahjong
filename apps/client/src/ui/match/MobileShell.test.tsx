import { emptyState, type GameState } from '@mahjong/game-logic';
import { act, type ReactNode } from 'react';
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
  MobileDrawCue: () => <div data-testid="mock-draw-cue" />,
}));
vi.mock('./PortraitShell', () => ({
  PortraitShell: () => <div data-testid="mock-portrait-shell" />,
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

  const renderShell = async (state: GameState, isLandscape = false) => {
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
