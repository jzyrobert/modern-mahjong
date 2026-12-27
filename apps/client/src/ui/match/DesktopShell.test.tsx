import { type GameState, emptyState } from '@mahjong/game-logic';
import { type ReactNode, act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DesktopShell } from './DesktopShell';

vi.mock('react-native', () => vi.importActual('react-native-web' as string));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('../ClaimBar', () => ({ ClaimBar: () => null }));
vi.mock('../ResultPanel', () => ({
  ResultPanel: () => <div data-testid="mock-result-panel" />,
}));
vi.mock('../Scoreboard', () => ({ Scoreboard: () => null }));
vi.mock('./ChatBubbles', () => ({ ChatBubbles: () => null }));
vi.mock('./ClaimAnnouncementToast', () => ({ ClaimAnnouncementToast: () => null }));
vi.mock('./ClaimMissedToast', () => ({ ClaimMissedToast: () => null }));
vi.mock('./CoachingHintBar', () => ({ CoachingHintBar: () => null }));
vi.mock('./ConnectionBanner', () => ({
  ConnectionBanner: () => <div data-testid="mock-connection-banner" />,
}));
vi.mock('./DesktopTable', () => ({
  DesktopTable: () => <div data-testid="mock-desktop-table" />,
}));
vi.mock('./DrawTileOverlay', () => ({ DrawTileOverlay: () => null }));
vi.mock('./GameStatusBar', () => ({
  GameStatusBar: ({
    isMyTurn,
    turnCountdown,
  }: {
    isMyTurn: boolean;
    turnCountdown?: number | null;
  }) => (
    <div
      data-testid="mock-game-status-bar"
      data-my-turn={String(isMyTurn)}
      data-turn-countdown={
        turnCountdown === null || turnCountdown === undefined ? 'null' : String(turnCountdown)
      }
    />
  ),
}));
vi.mock('./MatchModals', () => ({ MatchModals: () => null }));
vi.mock('./SelfDrawActions', () => ({ SelfDrawActions: () => null }));
vi.mock('./TopBar', () => ({ TopBar: () => null }));

const seatToPosition = { 0: 'bottom', 1: 'right', 2: 'top', 3: 'left' } as const;

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('DesktopShell ResultPanel focus containment', () => {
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
    overrides: { myTurn?: boolean; turnCountdown?: number | null } = {},
  ) => {
    await act(async () => {
      root.render(
        <DesktopShell
          state={state}
          seat={0}
          lobby={null}
          matchCode="SOLO"
          isHost
          myTurn={overrides.myTurn ?? false}
          needsDraw={false}
          canTsumo={false}
          tsumoFaan={null}
          concealedGangTiles={[]}
          promotedGangTiles={[]}
          hasClaimOption={false}
          nextDrawerSeat={null}
          aboutToDraw={false}
          drawCountdown={null}
          turnCountdown={overrides.turnCountdown ?? null}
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
          seatToPosition={seatToPosition}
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

  it('leaves table backdrop interactive when lastResult is absent', async () => {
    await renderShell({ ...emptyState(), phase: 'turn' });
    const backdrop = host.querySelector<HTMLElement>('[data-testid="desktop-table-backdrop"]');
    expect(backdrop).not.toBeNull();
    expect(backdrop?.hasAttribute('inert')).toBe(false);
    expect(backdrop?.getAttribute('aria-hidden')).toBeNull();
    expect(host.querySelector('[data-testid="mock-result-panel"]')).toBeNull();
  });

  it('marks background table subtree inert and aria-hidden when lastResult is present', async () => {
    await renderShell({
      ...emptyState(),
      phase: 'resolved',
      lastResult: {
        kind: 'draw',
        reason: 'wall-empty',
      },
    });
    const backdrop = host.querySelector<HTMLElement>('[data-testid="desktop-table-backdrop"]');
    const result = host.querySelector<HTMLElement>('[data-testid="mock-result-panel"]');
    const banner = host.querySelector<HTMLElement>('[data-testid="mock-connection-banner"]');
    const table = host.querySelector<HTMLElement>('[data-testid="mock-desktop-table"]');
    expect(backdrop).not.toBeNull();
    expect(result).not.toBeNull();
    expect(banner).not.toBeNull();
    expect(table).not.toBeNull();
    expect(backdrop?.hasAttribute('inert')).toBe(true);
    expect(backdrop?.getAttribute('aria-hidden')).toBe('true');
    expect(backdrop?.contains(table)).toBe(true);
    expect(backdrop?.contains(result)).toBe(false);
    expect(backdrop?.contains(banner)).toBe(false);
  });

  it('passes turnCountdown to GameStatusBar only during the local player turn', async () => {
    const turnState = { ...emptyState(), phase: 'turn' as const };
    const statusBar = () => host.querySelector<HTMLElement>('[data-testid="mock-game-status-bar"]');

    await renderShell(turnState, { myTurn: true, turnCountdown: 12 });
    expect(statusBar()?.getAttribute('data-my-turn')).toBe('true');
    expect(statusBar()?.getAttribute('data-turn-countdown')).toBe('12');

    await renderShell(turnState, { myTurn: true, turnCountdown: 0 });
    expect(statusBar()?.getAttribute('data-turn-countdown')).toBe('0');

    await renderShell(turnState, { myTurn: true, turnCountdown: null });
    expect(statusBar()?.getAttribute('data-turn-countdown')).toBe('null');

    await renderShell(turnState, { myTurn: false, turnCountdown: 12 });
    expect(statusBar()?.getAttribute('data-my-turn')).toBe('false');
    expect(statusBar()?.getAttribute('data-turn-countdown')).toBe('null');
  });
});
