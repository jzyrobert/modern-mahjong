import { emptyState, type GameState, type Tile } from '@mahjong/game-logic';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { LandscapeShell } from './LandscapeShell';
import { FELT_SKINS } from './skins';

vi.mock('react-native', () => vi.importActual('react-native-web' as string));
vi.mock('react-native-svg', () => ({
  default: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Defs: () => null,
  LinearGradient: () => null,
  Stop: () => null,
  Rect: () => null,
  Circle: () => null,
  Path: () => null,
  Line: () => null,
  G: () => null,
  Text: () => null,
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('../Hand', () => ({ Hand: () => <div data-testid="mock-hand" /> }));
vi.mock('../useOrientation', () => ({ useIsLandscape: () => true }));
vi.mock('./SharedDiscardPool', () => ({
  SharedDiscardPool: () => <div data-testid="mock-discard-pool" />,
}));
vi.mock('../ClaimBar', () => ({ ClaimBar: () => <div data-testid="mock-claim-bar" /> }));
vi.mock('./CoachingHintBar', () => ({ CoachingHintBar: () => null }));
vi.mock('./MeldStrip', () => ({ MeldStrip: () => null }));
vi.mock('./SelfDrawActions', () => ({ SelfDrawActions: () => null }));
vi.mock('./TenpaiPreview', () => ({
  TenpaiPreview: ({ open }: { open: boolean }) =>
    open ? <div data-testid="tenpai-preview-modal" /> : null,
}));

const suit = (
  s: 'man' | 'pin' | 'sou',
  rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
  copy: 0 | 1 | 2 | 3 = 0,
): Tile => ({ kind: 'suit', suit: s, rank, copy });

const seatToPosition = { 0: 'bottom', 1: 'right', 2: 'top', 3: 'left' } as const;

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('LandscapeShell tenpai badge', () => {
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
    useGame.getState().reset();
    useGame.getState().setSettings({ locale: 'en' });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    useGame.getState().reset();
    vi.unstubAllGlobals();
  });

  const makeState = (): GameState => {
    const base = emptyState();
    return {
      ...base,
      phase: 'turn',
      turn: 1,
      hasDrawn: true,
      hands: {
        ...base.hands,
        0: [
          suit('man', 1, 0),
          suit('man', 2, 0),
          suit('man', 3, 0),
          suit('pin', 1, 0),
          suit('pin', 2, 0),
          suit('pin', 3, 0),
          suit('sou', 1, 0),
          suit('sou', 2, 0),
          suit('sou', 3, 0),
          suit('man', 5, 0),
          suit('man', 5, 1),
          suit('sou', 7, 0),
          suit('sou', 8, 0),
        ],
      },
    };
  };

  const renderShell = async ({
    myTurn,
    readyWaits,
  }: {
    myTurn: boolean;
    readyWaits: readonly Tile[];
  }) => {
    const state = makeState();
    useGame.setState({ state, you: 0 });
    await act(async () => {
      root.render(
        <LandscapeShell
          state={state}
          seat={0}
          lobby={null}
          matchCode="SOLO"
          felt={FELT_SKINS.sage}
          myTurn={myTurn}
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
          drawnTileId={null}
          hintTileId={null}
          dismissCoach={null}
          readyWaits={readyWaits}
          sortMode="suit"
          onSortModeChange={() => {}}
          onAction={() => {}}
          onTileTap={() => {}}
          byPosition={null}
          seatToPosition={seatToPosition}
          setPlayersOpen={() => {}}
          setMenuOpen={() => {}}
        />,
      );
    });
  };

  it('renders ReadyHandBadge and opens TenpaiPreview when !myTurn and readyWaits is non-empty', async () => {
    await renderShell({
      myTurn: false,
      readyWaits: [suit('sou', 6, 0), suit('sou', 9, 0)],
    });

    const badge = host.querySelector<HTMLElement>('[data-testid="ready-hand-badge"]');
    expect(badge).not.toBeNull();
    expect(host.querySelector('[data-testid="tenpai-preview-modal"]')).toBeNull();

    await act(async () => {
      badge?.click();
    });
    expect(host.querySelector('[data-testid="tenpai-preview-modal"]')).not.toBeNull();
  });

  it('omits ReadyHandBadge when readyWaits is empty', async () => {
    await renderShell({ myTurn: true, readyWaits: [] });
    expect(host.querySelector('[data-testid="ready-hand-badge"]')).toBeNull();
  });
});
