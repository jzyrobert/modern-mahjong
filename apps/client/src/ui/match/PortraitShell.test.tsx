// @vitest-environment jsdom
import {
  buildWall,
  emptyState,
  type GameState,
  type Meld,
  type Seat,
  type Tile,
  tileId,
} from '@mahjong/game-logic';
import { act, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '../../i18n';
import { type LobbyState, useGame } from '../../state/game';
import { PortraitShell } from './PortraitShell';
import { FELT_SKINS } from './skins';

const screen = vi.hoisted(() => ({ width: 320, height: 568 }));
vi.mock('react-native', async () => {
  const rnw = (await vi.importActual('react-native-web' as string)) as Record<string, unknown>;
  return {
    ...rnw,
    useWindowDimensions: () => ({ ...screen, scale: 2, fontScale: 1 }),
  };
});
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('react-native-svg', () => {
  const nothing = () => null;
  return Object.fromEntries(
    [
      'default',
      'Circle',
      'Defs',
      'Ellipse',
      'G',
      'Line',
      'LinearGradient',
      'Path',
      'Rect',
      'Stop',
    ].map((name) => [name, nothing]),
  );
});
/** Whether the system has a Chinese font. */
const font = vi.hoisted(() => ({ chinese: true }));
vi.mock('../tileInkFont', async (importActual) => ({
  ...(await importActual<object>()),
  useFontDrawsTileInk: () => font.chinese,
}));
vi.mock('./TenpaiPreview', () => ({ TenpaiPreview: () => null }));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

const seatToPosition = { 0: 'bottom', 1: 'right', 2: 'top', 3: 'left' } as const;
const byPosition = {
  bottom: { position: 'bottom' as const, seat: 0 as Seat, seatWind: 'E' as const },
  right: { position: 'right' as const, seat: 1 as Seat, seatWind: 'S' as const },
  top: { position: 'top' as const, seat: 2 as Seat, seatWind: 'W' as const },
  left: { position: 'left' as const, seat: 3 as Seat, seatWind: 'N' as const },
};

function makeFourMeldState(): { state: GameState; lobby: LobbyState } {
  const base = emptyState();
  const wall = buildWall();
  const peng = (from: Seat): Meld => {
    const tiles = wall.splice(0, 4);
    wall.push(tiles.pop()!);
    return { kind: 'peng', tiles, from };
  };
  const fourSets = (from: Seat, concealed = false): Meld[] => [
    peng(from),
    peng(from),
    peng(from),
    concealed ? { kind: 'gang-concealed', tiles: wall.splice(0, 4) } : peng(from),
  ];
  const melds: Record<Seat, Meld[]> = {
    0: [peng(1)],
    1: fourSets(0),
    2: fourSets(1, true),
    3: fourSets(2),
  };
  const hands: Record<Seat, Tile[]> = {
    0: wall.splice(0, 11),
    1: wall.splice(0, 1),
    2: wall.splice(0, 1),
    3: wall.splice(0, 1),
  };
  const state: GameState = {
    ...base,
    phase: 'turn',
    turn: 1,
    hasDrawn: false,
    melds,
    hands,
    deadWall: wall.splice(0, 14),
    wall,
    turnDeadlineMs: Date.now() + 20_000,
    scoreboard: { 0: 120, 1: -40, 2: -40, 3: -40 },
  };
  const lobby: LobbyState = {
    players: [
      {
        playerId: 'p0',
        displayName: 'Wilhelmina Featherstonehaugh III',
        seat: 0,
        connected: true,
        isBot: false,
      },
      {
        playerId: 'p1',
        displayName: 'Alexandria Bartholomew-Chen',
        seat: 1,
        connected: true,
        isBot: true,
        botKind: 'heuristic',
      },
      {
        playerId: 'p2',
        displayName: 'Constantinople Longname Bot Two',
        seat: 2,
        connected: true,
        isBot: true,
        botKind: 'passive',
      },
      {
        playerId: 'p3',
        displayName: 'Maximilian Von Hammersmark IV',
        seat: 3,
        connected: true,
        isBot: true,
        botKind: 'simple',
      },
    ],
    host: 'p0',
    rules: state.rules,
  };
  return { state, lobby };
}

describe('PortraitShell 320x568 edge states (4 exposed melds, long names, locales)', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    font.chinese = true;
    Object.assign(screen, { width: 320, height: 568 });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    useGame.getState().reset();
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
    vi.unstubAllGlobals();
  });

  it.each(['en', 'zh-HK', 'zh-Hans'] as const)(
    'renders 3 horizontal opponent strips with 4 melds each, concealed gang backs, and long names (%s)',
    async (locale: Locale) => {
      const { state, lobby } = makeFourMeldState();
      useGame.setState({ state, lobby, you: 0 });
      useGame.getState().setSettings({ locale });
      await act(async () => {
        root.render(
          <PortraitShell
            state={state}
            seat={0}
            lobby={lobby}
            matchCode="SOLO"
            felt={FELT_SKINS.sage}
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
            turnCountdown={15}
            latestDiscardId={null}
            userName="Wilhelmina Featherstonehaugh III"
            userWindGlyph="東"
            userWindBg="#fff"
            userWindFg="#000"
            drawnTileId={null}
            hintTileId={null}
            dismissCoach={null}
            readyWaits={[]}
            sortMode="suit"
            onSortModeChange={vi.fn()}
            onAction={vi.fn()}
            onTileTap={vi.fn()}
            byPosition={byPosition}
            seatToPosition={seatToPosition}
            setPlayersOpen={vi.fn()}
            setMenuOpen={vi.fn()}
          />,
        );
      });

      const strips = host.querySelectorAll('[data-testid="opponent-strip"]');
      expect(strips).toHaveLength(3);
      // Seat 2's concealed gang stays face-down (4 tile backs) across all locales.
      expect(host.querySelectorAll('[data-testid="tile-back"]')).toHaveLength(4);
      // Each opponent strip holds all 4 meld groups.
      for (const strip of Array.from(strips)) {
        expect(strip.querySelectorAll('[data-tutorial-group]')).toHaveLength(4);
      }
      expect(host.querySelector('[data-testid="portrait-pool"]')).not.toBeNull();
    },
  );

  /** The shell of an English player at seat 0, for a test to change. */
  const openShell = () => {
    const { state, lobby } = makeFourMeldState();
    useGame.setState({ state, lobby, you: 0 });
    useGame.getState().setSettings({ locale: 'en' });
    const render = (change: Partial<ComponentProps<typeof PortraitShell>>) =>
      act(async () =>
        root.render(
          <PortraitShell
            state={state}
            seat={0}
            lobby={lobby}
            matchCode="SOLO"
            felt={FELT_SKINS.sage}
            myTurn={false}
            needsDraw={false}
            canTsumo={false}
            tsumoFaan={null}
            concealedGangTiles={[]}
            promotedGangTiles={[]}
            hasClaimOption
            nextDrawerSeat={null}
            aboutToDraw={false}
            drawCountdown={null}
            turnCountdown={null}
            latestDiscardId={null}
            userName="Player"
            userWindGlyph="東"
            userWindBg="#fff"
            userWindFg="#000"
            drawnTileId={null}
            hintTileId={null}
            dismissCoach={null}
            readyWaits={[]}
            // Tiles that can be moved are there to be found between turns too.
            sortMode="manual"
            onSortModeChange={vi.fn()}
            onAction={vi.fn()}
            onTileTap={vi.fn()}
            byPosition={byPosition}
            seatToPosition={seatToPosition}
            setPlayersOpen={vi.fn()}
            setMenuOpen={vi.fn()}
            {...change}
          />,
        ),
      );
    return { state, render };
  };

  it('puts the claim and the controls under the hand for one thumb, each of them once', async () => {
    const { render } = openShell();
    const all = (selector: string) => Array.from(host.querySelectorAll(selector));
    /** The parts from the top down. */
    const parts = () =>
      all(
        ['own-hand-tile', 'claim-bar', 'thumb-controls']
          .map((id) => `[data-testid="${id}"]`)
          .join(),
      )
        .map((el) => el.getAttribute('data-testid'))
        .filter((id, i, ids) => id !== ids[i - 1]);
    const menus = () => all('[aria-label="Open menu"]');

    await render({});
    expect(parts()).toEqual(['claim-bar', 'own-hand-tile']);
    expect(menus()).toHaveLength(1);

    await render({ thumbSide: 'right' });
    expect(parts()).toEqual(['own-hand-tile', 'claim-bar', 'thumb-controls']);
    expect(menus().map((el) => el.getAttribute('data-testid'))).toEqual(['thumb-menu']);

    const onAction = vi.fn();
    await render({
      thumbSide: 'right',
      hasClaimOption: false,
      myTurn: true,
      needsDraw: true,
      onAction,
    });
    await act(async () => host.querySelector<HTMLElement>('[data-testid="thumb-draw"]')!.click());
    expect(onAction.mock.calls).toEqual([[{ t: 'draw', seat: 0 }]]);

    // Low buttons under the hand, that name the tile in the player's language.
    const man = (rank: number) => ({ kind: 'suit', suit: 'man', rank, copy: 0 }) as Tile;
    for (const [locale, names, lines] of [
      [
        'en',
        ['Declare win (3 faan)', 'Declare gang (1m)', 'Promote gang (2m)'],
        ['Win\n3 faan', 'Gang\n1m', 'Promote\n2m'],
      ],
      [
        'zh-HK',
        ['自摸食糊（3 番）', '暗槓 一萬', '加槓 二萬'],
        ['自摸\n3 番', '暗槓\n一萬', '加槓\n二萬'],
      ],
      [
        'zh-Hans',
        ['自摸和牌（3 番）', '暗杠 一万', '加杠 二万'],
        ['自摸\n3 番', '暗杠\n一万', '加杠\n二万'],
      ],
    ] as const) {
      await act(async () => useGame.getState().setSettings({ locale }));
      await render({
        thumbSide: 'right',
        hasClaimOption: false,
        myTurn: true,
        canTsumo: true,
        tsumoFaan: 3,
        concealedGangTiles: [man(1)],
        promotedGangTiles: [man(2)],
      });
      const tray = host.querySelector('[data-testid="thumb-tray"]')!;
      const buttons = Array.from(tray.querySelectorAll('[role="button"], button'));
      expect(buttons.map((el) => el.getAttribute('aria-label'))).toEqual(names);
      expect(buttons.map((el) => el.textContent)).toEqual(lines);
    }
  });

  it.each([
    [null, true],
    [null, false],
    ['right', false],
  ] as const)(
    'names the waits that fit the screen and counts more (thumb: %s, claim window: %s)',
    async (thumbSide, hasClaimOption) => {
      const { state, render } = openShell();
      const badge = () => host.querySelector('[data-testid="ready-hand-badge"]')!;
      const tiles = () => badge().querySelectorAll('[role="img"]').length;
      await render({ thumbSide, hasClaimOption, readyWaits: state.wall.slice(0, 6) });
      expect(tiles()).toBe(6);
      await render({ thumbSide, hasClaimOption, readyWaits: state.wall.slice(0, 13) });
      expect(tiles()).toBe(0);
      expect(badge().textContent).toMatch(/13$/);
      expect(badge().getAttribute('aria-label')).toContain('13 tiles');
      expect(badge().getAttribute('aria-disabled')).not.toBe('true');
    },
  );

  it('draws from the turn badge only when it is given the draw', async () => {
    const { render } = openShell();
    const badge = () => host.querySelector<HTMLElement>('[data-testid="turn-badge-draw"]');
    const turn = { myTurn: true, needsDraw: true, hasClaimOption: false };
    const onDraw = vi.fn();
    await render(turn);
    expect(badge()).toBeNull();
    expect(host.textContent).toMatch(/your turn\s*draw/i);

    await render({ ...turn, onDraw });
    await act(async () => badge()!.click());
    expect(onDraw).toHaveBeenCalledTimes(1);
    // The tile to draw is the one stop for the keyboard.
    expect(badge()!.getAttribute('tabindex')).toBe('-1');
    expect(badge()!.getAttribute('role')).toBeNull();

    await render({ ...turn, needsDraw: false, onDraw });
    expect(badge()).toBeNull();
    await render({ ...turn, thumbSide: 'right', onDraw });
    expect(badge()).toBeNull();
  });

  it('has the ready badge in place of the sort control on a short screen only', async () => {
    const { state, render } = openShell();
    const count = (selector: string) => host.querySelectorAll(selector).length;
    const shown = () => [
      count('[data-testid="ready-hand-badge"]'),
      count('[aria-label="Sort by Suit"]'),
    ];
    const turn = { myTurn: true, needsDraw: true, hasClaimOption: false };
    await render({ ...turn, readyWaits: state.wall.slice(0, 13) });
    expect(shown()).toEqual([1, 0]);
    expect(host.textContent).toMatch(/your turn\s*draw/i);
    await render(turn);
    expect(shown()).toEqual([0, 1]);
    Object.assign(screen, { width: 412, height: 915 });
    await render({ ...turn, readyWaits: state.wall.slice(0, 13) });
    expect(shown()).toEqual([1, 1]);
  });

  it.each([
    [true, 3],
    [false, 2],
  ])(
    'names few waits beside the one-thumb menu (Chinese font: %s, up to %i)',
    async (chinese, most) => {
      font.chinese = chinese;
      const { state, render } = openShell();
      const tiles = () =>
        host.querySelectorAll('[data-testid="ready-hand-badge"] [role="img"]').length;
      const claim = { thumbSide: 'right', hasClaimOption: true } as const;
      await render({ ...claim, readyWaits: state.wall.slice(0, most) });
      expect(tiles()).toBe(most);
      await render({ ...claim, readyWaits: state.wall.slice(0, most + 1) });
      expect(tiles()).toBe(0);
    },
  );

  it('lets the arrows choose only once the drawn tile is in the hand', async () => {
    const { state, render } = openShell();
    const drawn = state.hands[0][4]!;
    const onSelectTile = vi.fn();
    const turn: Partial<ComponentProps<typeof PortraitShell>> = {
      state: { ...state, turn: 0, hasDrawn: true },
      thumbSide: 'right',
      hasClaimOption: false,
      myTurn: true,
      drawnTileId: tileId(drawn),
      sortMode: 'suit',
      onSelectTile,
    };
    const next = () => host.querySelector<HTMLElement>('[data-testid="thumb-next"]')!;
    await act(async () => useGame.getState().flashDrawAnimation(drawn));
    await render(turn);
    expect(next().getAttribute('aria-disabled')).toBe('true');
    await act(async () => next().click());
    expect(onSelectTile).not.toHaveBeenCalled();

    await act(async () => useGame.getState().setDrawAnimationPhase('fly'));
    expect(next().getAttribute('aria-disabled')).not.toBe('true');
    await act(async () => next().click());
    expect(onSelectTile.mock.calls).toEqual([[tileId(drawn)]]);

    // A kong with the drawn tile, declared while that was still on its way.
    const hands = { ...state.hands, 0: state.hands[0].filter((t) => t !== drawn) };
    await act(async () => useGame.getState().flashDrawAnimation(drawn));
    await render({ ...turn, state: { ...state, turn: 0, hasDrawn: true, hands } });
    expect(next().getAttribute('aria-disabled')).not.toBe('true');
    await act(async () => next().click());
    expect(onSelectTile).toHaveBeenCalledTimes(2);
    expect(hands[0].map(tileId)).toContain(onSelectTile.mock.lastCall![0]);
  });
});
