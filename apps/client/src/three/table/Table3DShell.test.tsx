import { emptyState, type GameState, startHand, type Tile, tileId } from '@mahjong/game-logic';
import { act, createElement, type ReactNode, useEffect } from 'react';
import { Matrix4 } from 'three';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useGame } from '../../state/game';
import type { SceneContext, SceneHandle, SceneHostProps } from '../core/SceneHost';
import { FELT_HALF, type Layout } from './layout';
import type { ScreenRect } from './picking';
import { Table3DShell, type Table3DShellProps } from './Table3DShell';
import type { TableScene } from './TableScene';

const windowDims = { width: 1280, height: 720 };
const safeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 };

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  useWindowDimensions: () => windowDims,
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => safeAreaInsets,
}));

// The HUD buttons still mount. The glyphs themselves need the native SVG runtime.
vi.mock('../../ui/menu/icons', () => ({ MenuIcon: () => null, SettingsIcon: () => null }));
vi.mock('../../ui/TileGlyph', () => ({ TileGlyph: () => null }));
/** Whether the system has a Chinese font. */
const font = vi.hoisted(() => ({ chinese: true }));
vi.mock('../../ui/tileInkFont', async (importActual) => ({
  ...(await importActual<object>()),
  useFontDrawsTileInk: () => font.chinese,
}));
const readyBadge = vi.fn();
vi.mock('../../ui/match/ReadyHandBadge', () => ({
  ReadyHandBadge: (props: object) => {
    readyBadge(props);
    return null;
  },
}));
vi.mock('../../ui/match/GameStatusBar', () => ({ WALL_LOW_THRESHOLD: 20 }));
vi.mock('../../ui/ClaimBar', () => ({ ClaimBar: () => null, claimFooterPad: () => 5 }));
vi.mock('../../ui/match/ChatBubbles', () => ({ ChatBubbles: () => null }));
vi.mock('../../ui/match/ClaimAnnouncementToast', () => ({ ClaimAnnouncementToast: () => null }));
vi.mock('../../ui/match/ClaimMissedToast', () => ({ ClaimMissedToast: () => null }));
vi.mock('../../ui/match/CoachingHintBar', () => ({ CoachingHintBar: () => null }));
vi.mock('../../ui/match/ConnectionBanner', () => ({ ConnectionBanner: () => null }));
vi.mock('../../ui/match/MatchModals', () => ({ MatchModals: () => null }));
const thumbControls = vi.fn();
vi.mock('../../ui/match/ThumbControls', () => ({
  ThumbControls: (props: object) => {
    thumbControls(props);
    return createElement('div', { 'data-testid': 'thumb-controls' });
  },
}));
vi.mock('../../ui/tutorial/TargetRegistry', () => ({
  TutorialTarget: ({
    id,
    style,
    children,
  }: {
    id: string;
    style?: React.CSSProperties;
    children?: ReactNode;
  }) =>
    createElement(
      'div',
      {
        'data-tutorial-target': id,
        'data-left': style?.left,
        'data-top': style?.top,
        style,
      },
      children,
    ),
}));
vi.mock('./hud/ResultVeil', () => ({ ResultVeil: () => null }));
vi.mock('./hud/SeatPiles', () => ({ SeatPiles: () => null }));

interface MockSceneState {
  live: boolean;
  transformsDirty: boolean;
  offsetX: number;
  layout: Layout;
  nextDrawTileId: number | null;
}

const mockSceneState: MockSceneState = {
  live: false,
  transformsDirty: false,
  offsetX: 0,
  layout: [],
  nextDrawTileId: null,
};

let activeHandle: SceneHandle | null = null;
const camMatrix = new Matrix4();
const tileRectCalls = vi.fn();

const fakeScene = {
  sync: vi.fn((input: { state: GameState; me: 0 | 1 | 2 | 3 }) => {
    const hand = input.state.hands[input.me];
    const layout: Layout = new Array(136);
    hand.forEach((t, idx) => {
      const id = tileId(t);
      layout[id] = {
        id,
        zone: 'hand',
        seat: input.me,
        rel: 0,
        index: idx,
        x: idx,
        y: 0,
        z: 10,
        base: 'standing',
        yaw: 0,
        tilt: 0,
        back: false,
      };
    });
    mockSceneState.layout = layout;
  }),
  update: vi.fn(() => mockSceneState.live),
  settle: vi.fn(),
  get transformsDirty() {
    return mockSceneState.transformsDirty;
  },
  get layout() {
    return mockSceneState.layout;
  },
  get nextDrawTileId() {
    return mockSceneState.nextDrawTileId;
  },
  tileRect: vi.fn((id: number): ScreenRect => {
    tileRectCalls(id);
    return {
      left: 200 + (id % 14) * 50 + mockSceneState.offsetX,
      top: 600,
      width: 46,
      height: 64,
    };
  }),
  handSlotRects: vi.fn((id: number) => {
    const live = {
      left: 200 + (id % 14) * 50 + mockSceneState.offsetX,
      top: 600,
      width: 46,
      height: 64,
    };
    // During an ease-in the camera's destination is ahead of the visible row.
    return { live, goal: { ...live, left: live.left + 8 } };
  }),
  projectPoint: vi.fn((x: number, _y: number, z: number) => ({
    x: 640 + x * 20 + mockSceneState.offsetX,
    y: 360 + z * 20,
  })),
  setQuality: vi.fn(),
  setSkins: vi.fn(),
  setFaceAssist: vi.fn(),
  setHover: vi.fn(),
  setDraggedTile: vi.fn(),
  debugSnapshot: vi.fn(() => ({ now: 0, tiles: [], flights: 0, hint: null, chip: null })),
};

vi.mock('../core/SceneHost', () => ({
  SceneHost: (props: SceneHostProps) => {
    // biome-ignore lint/correctness/useExhaustiveDependencies: test double
    useEffect(() => {
      const ctx = {
        size: { width: windowDims.width, height: windowDims.height },
        reducedMotion: false,
        rig: {
          camera: {
            matrixWorld: camMatrix,
            updateMatrixWorld: vi.fn(),
          },
          goalCamera: vi.fn(),
          goalPreset: { position: [0, 14, 24], target: [0, 0, 1], fov: 40 },
          snap: vi.fn(),
          setPreset: vi.fn(),
          setPointer: vi.fn(),
          halfLife: 0.24,
          parallaxStrength: 0,
          parallaxHalfLife: 0,
        },
        loop: { requestRender: vi.fn() },
      } as unknown as SceneContext;
      activeHandle = props.build(ctx);
      return () => {
        activeHandle?.dispose();
        activeHandle = null;
      };
    }, [props.rebuildKey]);
    return null;
  },
}));

vi.mock('./TableScene', () => ({
  TABLE_POOL_KEY: 'table',
  acquireTableScene: () => fakeScene as unknown as TableScene,
  releaseTableScene: vi.fn(),
}));

/**
 * The table where Chromium puts it on a wide desktop: centred, its near corner
 * 0.666 screen heights from the middle, and the player's badge 224 px wide.
 * jsdom gives every element no size. `afterEach` restores the mocks.
 */
function measureLikeADesktop() {
  const { width, height } = windowDims;
  const scale = (0.666 * height) / FELT_HALF;
  fakeScene.projectPoint.mockImplementation((x, _y, z) => ({
    x: width / 2 + x * scale,
    y: 360 + z * 20,
  }));
  const sizeBadges = (side: 'offsetWidth' | 'offsetHeight', px: number) =>
    vi.spyOn(HTMLElement.prototype, side, 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelector('[data-seat-badge]') ? px : 0;
    });
  sizeBadges('offsetWidth', 224);
  sizeBadges('offsetHeight', 44);
}

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

let root: DomRoot;
let container: HTMLElement;

function makeShellProps(overrides: Partial<Table3DShellProps> = {}): Table3DShellProps {
  const state = startHand(emptyState(), 123, 0).state;
  return {
    state,
    seat: 0,
    lobby: null,
    matchCode: 'SOLO',
    isHost: true,
    myTurn: true,
    needsDraw: false,
    canTsumo: false,
    tsumoFaan: null,
    concealedGangTiles: [],
    promotedGangTiles: [],
    hasClaimOption: false,
    nextDrawerSeat: null,
    aboutToDraw: false,
    drawCountdown: null,
    turnCountdown: null,
    latestDiscardId: null,
    userName: 'Player',
    userWindGlyph: '東',
    drawnTileId: null,
    hintTileId: null,
    dismissCoach: null,
    readyWaits: [],
    onAction: vi.fn(),
    onLeave: vi.fn(),
    onSendChat: vi.fn(),
    onTileTap: vi.fn(),
    settingsOpen: false,
    setSettingsOpen: vi.fn(),
    logOpen: false,
    setLogOpen: vi.fn(),
    referenceOpen: false,
    setReferenceOpen: vi.fn(),
    scoringOpen: false,
    setScoringOpen: vi.fn(),
    playersOpen: false,
    setPlayersOpen: vi.fn(),
    menuOpen: false,
    setMenuOpen: vi.fn(),
    onFatal: vi.fn(),
    ...overrides,
  };
}

beforeEach(async () => {
  windowDims.width = 1280;
  windowDims.height = 720;
  safeAreaInsets.top = 0;
  safeAreaInsets.right = 0;
  safeAreaInsets.bottom = 0;
  safeAreaInsets.left = 0;
  mockSceneState.live = false;
  mockSceneState.transformsDirty = false;
  mockSceneState.offsetX = 0;
  mockSceneState.layout = [];
  mockSceneState.nextDrawTileId = null;
  activeHandle = null;
  camMatrix.identity();
  tileRectCalls.mockClear();
  thumbControls.mockClear();
  readyBadge.mockClear();
  font.chinese = true;
  fakeScene.sync.mockClear();
  fakeScene.update.mockClear();
  fakeScene.settle.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  useGame.setState((s) => ({
    ...s,
    manualOrder: [],
    shuffling: false,
    drawAnimation: null,
    settings: { ...s.settings, animations: true },
  }));
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (container: Element) => DomRoot;
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  useGame.getState().setSettings({ animations: true, locale: 'en' });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Table3DShell reproject throttle and post-kong ownHand ordering', () => {
  test('projects the tutorial toward the camera goal but picks tiles at their live positions', async () => {
    const props = makeShellProps();
    await act(async () => root.render(createElement(Table3DShell, props)));
    await act(async () => {
      activeHandle!.update!(0.016, performance.now());
    });
    const tiles = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-testid="own-hand-tile"]'),
    );
    expect(tiles.length).toBeGreaterThan(1);
    const left = Math.min(...tiles.map((tile) => 200 + (Number(tile.dataset.tileId) % 14) * 50));
    const target = container.querySelector<HTMLElement>('[data-tutorial-target="own-hand"]');
    expect(Number(target?.dataset.left)).toBe(left + 8 - 6); // destination, padded by 6px
    // The live slots have a 4px gap. Mixing in the destination would shift
    // the shared edges by 8px and incorrectly shrink each tile on one side.
    for (const tile of tiles) expect(tile.style.getPropertyValue('--mj-hit-inset')).toBe('');
  });

  test('covering the table finishes the motion of a finished hand only', async () => {
    const props = makeShellProps();
    await act(async () => root.render(createElement(Table3DShell, props)));
    await act(async () => activeHandle!.covered!());
    expect(fakeScene.settle).not.toHaveBeenCalled();

    const state: GameState = { ...props.state, phase: 'resolved' };
    await act(async () => root.render(createElement(Table3DShell, { ...props, state })));
    await act(async () => activeHandle!.covered!());
    expect(fakeScene.settle).toHaveBeenCalledTimes(1);
  });

  test('skips reprojection during non-geometric glow pulses and throttles React hudRects to >140 ms during motion', async () => {
    let now = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const props = makeShellProps();
    await act(async () => root.render(createElement(Table3DShell, props)));
    expect(activeHandle).not.toBeNull();

    // Let settleFrames exceed 2 with stationary geometry.
    mockSceneState.live = false;
    mockSceneState.transformsDirty = false;
    await act(async () => {
      now = 116;
      activeHandle!.update!(0.016, now);
      now = 132;
      activeHandle!.update!(0.016, now);
      now = 148;
      activeHandle!.update!(0.016, now);
      now = 164;
      activeHandle!.update!(0.016, now);
    });

    // Pure glow/hint/spotlight breath: live=true, transformsDirty=false -> zero reproject work.
    tileRectCalls.mockClear();
    mockSceneState.live = true;
    mockSceneState.transformsDirty = false;
    await act(async () => {
      for (let i = 0; i < 10; i++) {
        now = 200 + i * 16;
        activeHandle!.update!(0.016, now);
      }
    });
    expect(tileRectCalls).not.toHaveBeenCalled();

    // Geometric motion: transformsDirty=true, offset shifts every 16 ms frame.
    // `own-hand` TutorialTarget must only update React state after >140 ms, not at 60 Hz.
    const ownHandTarget = () =>
      container.querySelector<HTMLElement>('[data-tutorial-target="own-hand"]');
    const initialLeft = ownHandTarget()?.getAttribute('data-left');

    mockSceneState.live = true;
    mockSceneState.transformsDirty = true;

    // Advance past 140 ms from mount push (t=100 -> t=1000) to land a throttled push.
    await act(async () => {
      now = 1000;
      mockSceneState.offsetX = 10;
      activeHandle!.update!(0.016, now);
    });
    const leftAt1000 = ownHandTarget()?.getAttribute('data-left');
    expect(leftAt1000).not.toBe(initialLeft);

    await act(async () => {
      for (let i = 1; i <= 5; i++) {
        now = 1000 + i * 16;
        mockSceneState.offsetX = 10 + i * 10;
        activeHandle!.update!(0.016, now);
      }
    });
    // Within 80 ms of the t=1000 push, React hudRects must stay throttled at the t=1000 value.
    expect(ownHandTarget()?.getAttribute('data-left')).toBe(leftAt1000);

    // Past 140 ms (t=1160), the throttled push lands.
    await act(async () => {
      now = 1160;
      mockSceneState.offsetX = 80;
      activeHandle!.update!(0.016, now);
    });
    const leftAt1160 = ownHandTarget()?.getAttribute('data-left');
    expect(leftAt1160).not.toBe(leftAt1000);

    // When motion stops at t=1176 (< 140 ms later) with a final shift, it flushes the settled rect.
    await act(async () => {
      now = 1176;
      mockSceneState.offsetX = 95;
      mockSceneState.transformsDirty = false;
      mockSceneState.live = false;
      activeHandle!.update!(0.016, now);
    });
    expect(ownHandTarget()?.getAttribute('data-left')).not.toBe(leftAt1160);
  });

  test('orders dead-wall kong replacement tile at the drawn slot in HitTargets ownHand', async () => {
    const base = startHand(emptyState(), 55, 0).state;
    // Construct a deterministic hand where a low-rank replacement tile (1-Man, id 0)
    // would sort FIRST if not treated as the effective drawnTileId.
    const handTiles: Tile[] = [
      { kind: 'suit', suit: 'man', rank: 5, copy: 0 },
      { kind: 'suit', suit: 'man', rank: 6, copy: 0 },
      { kind: 'suit', suit: 'man', rank: 7, copy: 0 },
      { kind: 'suit', suit: 'pin', rank: 2, copy: 0 },
      { kind: 'suit', suit: 'pin', rank: 3, copy: 0 },
      { kind: 'suit', suit: 'pin', rank: 4, copy: 0 },
      { kind: 'suit', suit: 'sou', rank: 8, copy: 0 },
      { kind: 'suit', suit: 'sou', rank: 9, copy: 0 },
    ];
    const kongTile: Tile = { kind: 'suit', suit: 'sou', rank: 7, copy: 0 };
    const replacementTile: Tile = { kind: 'suit', suit: 'man', rank: 1, copy: 0 };

    const preKongState: GameState = {
      ...base,
      turn: 0,
      hasDrawn: true,
      gangReplacementCount: 0,
      hands: [[...handTiles, kongTile], base.hands[1], base.hands[2], base.hands[3]],
    };

    const staleStoreDrawnId = tileId(kongTile);
    await act(async () =>
      root.render(
        createElement(
          Table3DShell,
          makeShellProps({
            state: preKongState,
            seat: 0,
            drawnTileId: staleStoreDrawnId,
            sortMode: 'suit',
          }),
        ),
      ),
    );

    // After kong: kongTile leaves hand, replacementTile (1-Wan) arrives from dead wall,
    // gangReplacementCount increments, while store's raw props.drawnTileId stays stale.
    const postKongState: GameState = {
      ...preKongState,
      gangReplacementCount: 1,
      hands: [[...handTiles, replacementTile], base.hands[1], base.hands[2], base.hands[3]],
    };

    await act(async () =>
      root.render(
        createElement(
          Table3DShell,
          makeShellProps({
            state: postKongState,
            seat: 0,
            drawnTileId: staleStoreDrawnId,
            sortMode: 'suit',
          }),
        ),
      ),
    );

    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-testid="own-hand-tile"]'),
    );
    const renderedIds = buttons.map((b) => Number(b.dataset.tileId));
    expect(renderedIds).toHaveLength(handTiles.length + 1);
    // Replacement tile (1-Wan) must sit at the LAST (drawn) slot, matching the 3D row.
    expect(renderedIds.at(-1)).toBe(tileId(replacementTile));
  });

  test('batches desktop badge dimension reads before DOM writes and reuses ResizeObserver cache', async () => {
    let roCallback: ResizeObserverCallback | null = null;
    const observed = new Set<Element>();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: ResizeObserverCallback) {
          roCallback = cb;
        }
        observe(el: Element) {
          observed.add(el);
        }
        unobserve(el: Element) {
          observed.delete(el);
        }
        disconnect() {
          observed.clear();
        }
      },
    );

    const events: string[] = [];
    const origOffsetW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    const origOffsetH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get() {
        events.push('read');
        return 120;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get() {
        events.push('read');
        return 40;
      },
    });

    try {
      const props = makeShellProps();
      await act(async () => root.render(createElement(Table3DShell, props)));

      // Spy on tileRect (runs immediately before hit-target DOM writes) vs offsetWidth/offsetHeight reads.
      events.length = 0;
      fakeScene.tileRect.mockImplementationOnce((id: number) => {
        events.push('write-phase');
        return {
          left: 200 + (id % 14) * 50 + mockSceneState.offsetX,
          top: 600,
          width: 46,
          height: 64,
        };
      });

      mockSceneState.live = true;
      mockSceneState.transformsDirty = true;
      mockSceneState.offsetX = 12;
      await act(async () => {
        activeHandle!.update!(0.016, 2000);
      });

      const firstWriteIdx = events.indexOf('write-phase');
      const lastReadIdx = events.lastIndexOf('read');
      expect(firstWriteIdx).toBeGreaterThan(-1);
      expect(lastReadIdx).toBeGreaterThan(-1);
      // Every fallback offsetWidth/offsetHeight read must happen BEFORE any DOM style write.
      expect(lastReadIdx).toBeLessThan(firstWriteIdx);

      // Once ResizeObserver populates the cache, subsequent reprojects perform ZERO offsetWidth/offsetHeight reads.
      expect(roCallback).not.toBeNull();
      const entries = Array.from(observed).map(
        (target) =>
          ({
            target,
            borderBoxSize: [{ inlineSize: 120, blockSize: 40 }],
            contentRect: { width: 120, height: 40 },
          }) as unknown as ResizeObserverEntry,
      );
      roCallback!(entries, {} as ResizeObserver);

      events.length = 0;
      mockSceneState.offsetX = 24;
      await act(async () => {
        activeHandle!.update!(0.016, 2200);
      });
      expect(events.filter((e) => e === 'read')).toHaveLength(0);
    } finally {
      if (origOffsetW) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', origOffsetW);
      if (origOffsetH) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetH);
    }
  });

  test('sets data-reduced-motion="true" on root when in-app animations are disabled', async () => {
    const props = makeShellProps();
    await act(async () => root.render(createElement(Table3DShell, props)));
    const shell = container.querySelector<HTMLElement>('[data-testid="table-3d"]');
    expect(shell).not.toBeNull();
    expect(shell?.getAttribute('data-reduced-motion')).toBeNull();

    await act(async () => {
      useGame.getState().setSettings({ animations: false });
    });
    expect(shell?.getAttribute('data-reduced-motion')).toBe('true');

    await act(async () => {
      useGame.getState().setSettings({ animations: true });
    });
    expect(shell?.getAttribute('data-reduced-motion')).toBeNull();
  });

  test('one-thumb controls take the menu and the footer over on an upright phone only', async () => {
    const has = (selector: string) => container.querySelector(selector) !== null;
    const menu = '[data-testid="open-settings"]';
    const badge = '[data-seat-badge="you"]';
    const props = makeShellProps({ needsDraw: true, thumbSide: 'left', onSelectTile: vi.fn() });
    windowDims.width = 390;
    windowDims.height = 844;
    await act(async () => root.render(createElement(Table3DShell, props)));
    expect(has('[data-testid="thumb-controls"]')).toBe(true);
    expect(has(menu)).toBe(false);
    expect(container.querySelectorAll(badge)).toHaveLength(1);
    // The turn is still told, but the button for it is with the controls.
    expect(container.querySelector('[data-testid="turn-chip"]')?.tagName).toBe('DIV');
    const given = thumbControls.mock.lastCall![0];
    expect(given).toMatchObject({ side: 'left', canDraw: true });
    given.onDraw();
    expect(vi.mocked(props.onAction).mock.calls).toEqual([[{ t: 'draw', seat: 0 }]]);

    // The arrows follow the hand in the order of its tiles on the table.
    await act(async () =>
      root.render(createElement(Table3DShell, { ...props, sortMode: 'num', needsDraw: false })),
    );
    const shown = Array.from(container.querySelectorAll('[data-testid="own-hand-tile"]'), (el) =>
      el.getAttribute('data-tile-id'),
    );
    const order = thumbControls.mock.lastCall![0].tiles.map((tile: Tile) => String(tileId(tile)));
    expect(order).toEqual(shown);

    for (const off of [
      { size: [390, 844], thumbSide: null },
      { size: [844, 390], thumbSide: 'left' as const },
      { size: [1280, 720], thumbSide: 'left' as const },
    ]) {
      [windowDims.width, windowDims.height] = off.size as [number, number];
      await act(async () =>
        root.render(createElement(Table3DShell, { ...props, thumbSide: off.thumbSide })),
      );
      expect(has('[data-testid="thumb-controls"]')).toBe(false);
      expect(has(menu)).toBe(true);
    }
  });

  test.each([
    // [screen, claim window, waits, only their number]
    [[320, 568], true, 6, false],
    [[320, 568], true, 7, true],
    [[320, 568], false, 6, false],
    [[320, 568], false, 7, true],
    [[390, 844], true, 9, false],
    [[390, 844], true, 13, true],
    [[430, 932], true, 9, false],
    [[430, 932], true, 10, true],
    [[932, 430], true, 9, false],
    [[932, 430], true, 13, true],
    [[932, 430], false, 13, false],
  ] as const)(
    'the ready badge on a %j screen (claim window: %s) with %i waits is only a number: %s',
    async ([width, height], hasClaimOption, count, countOnly) => {
      windowDims.width = width;
      windowDims.height = height;
      const readyWaits = startHand(emptyState(), 1, 0).state.wall.slice(0, count);
      const props = makeShellProps({ myTurn: false, hasClaimOption, readyWaits });
      await act(async () => root.render(createElement(Table3DShell, props)));
      expect(readyBadge.mock.lastCall![0]).toMatchObject({ waits: readyWaits, countOnly });
    },
  );

  test.each([
    // Thirteen tiles beside a claim ran into the player's badge at 1280 px.
    [[1280, 720], true, 13, true],
    [[1920, 1080], true, 13, false],
    [[960, 600], true, 13, true],
    [[960, 600], false, 13, true],
    [[960, 600], false, 2, false],
  ] as const)(
    'the ready badge on a %j desktop (claim window: %s) with %i waits is only a number: %s',
    async ([width, height], hasClaimOption, count, countOnly) => {
      windowDims.width = width;
      windowDims.height = height;
      measureLikeADesktop();
      const readyWaits = startHand(emptyState(), 1, 0).state.wall.slice(0, count);
      const props = makeShellProps({ myTurn: false, hasClaimOption, readyWaits });
      await act(async () => root.render(createElement(Table3DShell, props)));
      expect(readyBadge.mock.lastCall![0]).toMatchObject({ waits: readyWaits, countOnly });
    },
  );

  test.each([
    [[820, 650], false],
    [[960, 600], true],
    [[1280, 720], true],
  ] as const)(
    'a ready hand on a %j desktop keeps Draw, and Sort where there is room: %s',
    async ([width, height], sorts) => {
      windowDims.width = width;
      windowDims.height = height;
      measureLikeADesktop();
      const readyWaits = startHand(emptyState(), 1, 0).state.wall.slice(0, 13);
      const props = makeShellProps({ needsDraw: true, readyWaits });
      await act(async () => root.render(createElement(Table3DShell, props)));
      expect(readyBadge.mock.lastCall![0]).toMatchObject({ countOnly: true, dense: true });
      expect(container.querySelector('[data-testid="turn-chip"]')?.tagName).toBe('BUTTON');
      expect(container.querySelector('fieldset') !== null).toBe(sorts);
    },
  );

  test.each([
    // [language, screen, claim window, most waits shown as tiles]
    ['en', [320, 568], true, 4],
    ['en', [390, 844], true, 7],
    ['en', [932, 430], true, 7],
    ['en', [320, 568], false, 4],
    ['zh-HK', [320, 568], true, 6],
  ] as const)(
    'without a Chinese font the %s ready badge on a %j screen (claim window: %s) names up to %i waits',
    async (locale, [width, height], hasClaimOption, most) => {
      font.chinese = false;
      windowDims.width = width;
      windowDims.height = height;
      useGame.getState().setSettings({ locale });
      const { wall } = startHand(emptyState(), 1, 0).state;
      for (const [count, countOnly] of [
        [most, false],
        [most + 1, true],
      ] as const) {
        const readyWaits = wall.slice(0, count);
        const props = makeShellProps({ myTurn: false, hasClaimOption, readyWaits });
        await act(async () => root.render(createElement(Table3DShell, props)));
        expect(readyBadge.mock.lastCall![0]).toMatchObject({ waits: readyWaits, countOnly });
      }
    },
  );

  test.each([
    // [screen, one-handed side, whether the turn is itself the Draw button]
    [[320, 568], null, true],
    [[320, 568], 'left', false],
    [[320, 568], 'right', false],
    [[568, 320], null, true],
    [[1280, 720], null, true],
  ] as const)(
    'a ready hand leaves the turn, its timer and Draw in place (%j, thumb: %s)',
    async ([width, height], thumbSide, draws) => {
      windowDims.width = width;
      windowDims.height = height;
      const readyWaits = startHand(emptyState(), 1, 0).state.wall.slice(0, 13);
      const props = makeShellProps({ needsDraw: true, turnCountdown: 12, thumbSide, readyWaits });
      await act(async () => root.render(createElement(Table3DShell, props)));
      expect(container.querySelectorAll('[data-tutorial-target="ready-hand-badge"]')).toHaveLength(
        1,
      );
      const chips = container.querySelectorAll<HTMLElement>('[data-testid="turn-chip"]');
      expect(chips).toHaveLength(1);
      expect(chips[0]!.textContent).toMatch(/draw.*12/i);
      expect(container.querySelectorAll('[data-tutorial-target="turn-countdown"]')).toHaveLength(1);
      if (!draws) {
        expect(chips[0]!.tagName).toBe('DIV');
        // The dock has the Draw button, and nothing else in its place.
        expect(thumbControls.mock.lastCall![0]).toMatchObject({ canDraw: true, idle: null });
        return;
      }
      await act(async () => chips[0]!.click());
      expect(vi.mocked(props.onAction).mock.calls).toEqual([[{ t: 'draw', seat: 0 }]]);
    },
  );

  test.each([
    [true, 3],
    [false, 2],
  ])(
    'the ready badge beside the one-thumb menu (Chinese font: %s) names up to %i waits',
    async (chinese, most) => {
      font.chinese = chinese;
      windowDims.width = 320;
      windowDims.height = 568;
      const { wall } = startHand(emptyState(), 1, 0).state;
      for (const count of [most, most + 1]) {
        const readyWaits = wall.slice(0, count);
        const props = makeShellProps({
          myTurn: false,
          hasClaimOption: true,
          thumbSide: 'right',
          readyWaits,
        });
        await act(async () => root.render(createElement(Table3DShell, props)));
        const { idle } = thumbControls.mock.lastCall![0];
        expect(idle.props).toMatchObject({ waits: readyWaits, countOnly: count > most });
      }
    },
  );

  test.each([null, 'left', 'right'] as const)(
    'portrait: a win and three gangs are low buttons that fit a small phone (%s)',
    async (thumbSide) => {
      windowDims.width = 320;
      windowDims.height = 568;
      const man = (rank: number) => ({ kind: 'suit', suit: 'man', rank, copy: 0 }) as Tile;
      const props = makeShellProps({
        thumbSide,
        canTsumo: true,
        tsumoFaan: 13,
        concealedGangTiles: [man(1), man(2)],
        promotedGangTiles: [man(3)],
      });
      await act(async () => root.render(createElement(Table3DShell, props)));
      const tray = container.querySelector<HTMLElement>('[data-testid="claim-float"]')!;
      const buttons = Array.from(tray.querySelectorAll('button'));
      expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
        'Declare win (13 faan)',
        'Declare gang (1m)',
        'Declare gang (2m)',
        'Promote gang (3m)',
      ]);
      expect(
        buttons.map((b) => Array.from(b.querySelectorAll('span'), (line) => line.textContent)),
      ).toEqual([
        ['Win', '13 faan'],
        ['Gang', '1m'],
        ['Gang', '2m'],
        ['Promote', '3m'],
      ]);
      for (const b of buttons) expect(b.style.height).toBe('44px');
      expect(tray.style.alignItems).toBe(
        { none: 'center', left: 'flex-start', right: 'flex-end' }[thumbSide ?? 'none'],
      );
      for (const b of buttons) await act(async () => b.click());
      expect(vi.mocked(props.onAction).mock.calls.map(([action]) => action.t)).toEqual([
        'declareWin',
        'declareGangConcealed',
        'declareGangConcealed',
        'declareGangPromoted',
      ]);
    },
  );

  test('raises portrait walnutRack above action tray when bottom safe-area inset is non-zero', async () => {
    windowDims.width = 390;
    windowDims.height = 844;
    safeAreaInsets.top = 47;
    safeAreaInsets.bottom = 0;

    const props = makeShellProps();
    await act(async () => root.render(createElement(Table3DShell, props)));
    const rackNoInset = container.querySelector<HTMLElement>('[data-testid="mobile-walnut-rack"]');
    expect(rackNoInset).not.toBeNull();
    const topWithoutInset = Number.parseFloat(rackNoInset!.style.top);

    safeAreaInsets.bottom = 34;
    await act(async () => root.render(createElement(Table3DShell, { ...props })));
    const rackWithInset = container.querySelector<HTMLElement>(
      '[data-testid="mobile-walnut-rack"]',
    );
    const tray = container.querySelector<HTMLElement>('[data-testid="action-tray"]');
    expect(rackWithInset).not.toBeNull();
    expect(tray).not.toBeNull();

    const topWithInset = Number.parseFloat(rackWithInset!.style.top);
    const heightWithInset = Number.parseFloat(rackWithInset!.style.height);
    expect(topWithInset).toBe(topWithoutInset - 34);

    // Tray top edge in viewport coordinates: height - (bottom + trayHeight).
    const trayBottom = Number.parseFloat(tray!.style.bottom);
    const trayHeight = Number.parseFloat(tray!.style.height);
    const trayTopY = windowDims.height - (trayBottom + trayHeight);
    // Held hand baseline is 9 px above walnutRack bottom; baseline stays strictly above tray top.
    const handBaselineY = topWithInset + heightWithInset - 9;
    expect(handBaselineY).toBeLessThan(trayTopY);
  });

  test('clears stale imperative SeatBadge transforms on desktop -> phone-landscape resize and re-applies on desktop return', async () => {
    // Desktop: reproject writes imperative translate(...) transforms onto badge wrappers.
    windowDims.width = 1280;
    windowDims.height = 720;
    const props = makeShellProps();
    await act(async () => root.render(createElement(Table3DShell, props)));

    const badgeWrappers = () =>
      Array.from(container.querySelectorAll<HTMLElement>('[data-seat-badge="opponent"]')).map(
        (el) => ({
          label: el.getAttribute('aria-label') ?? '',
          wrapper: el.parentElement as HTMLElement,
        }),
      );

    const desktopBadges = badgeWrappers();
    expect(desktopBadges).toHaveLength(3);
    for (const b of desktopBadges) {
      expect(b.wrapper.style.transform).toMatch(/^translate\(/);
    }

    // Resize to phone-landscape (compact = true, portrait = false):
    // top keeps translateX(-50%), while left/right must clear stale desktop translate(...).
    windowDims.width = 667;
    windowDims.height = 375;
    await act(async () => root.render(createElement(Table3DShell, { ...props })));

    const landscapeBadges = badgeWrappers();
    expect(landscapeBadges).toHaveLength(3);
    const topBadge = landscapeBadges.find((b) => b.wrapper.style.left === '50%');
    const sideBadges = landscapeBadges.filter((b) => b.wrapper.style.left !== '50%');
    expect(topBadge).toBeDefined();
    expect(topBadge!.wrapper.style.transform).toBe('translateX(-50%)');
    expect(sideBadges).toHaveLength(2);
    for (const b of sideBadges) {
      expect(b.wrapper.style.transform).toBe('');
    }

    // Resize back to desktop (compact = false): cache was cleared so reproject writes fresh transforms.
    windowDims.width = 1280;
    windowDims.height = 720;
    await act(async () => root.render(createElement(Table3DShell, { ...props })));

    const returnedBadges = badgeWrappers();
    expect(returnedBadges).toHaveLength(3);
    for (const b of returnedBadges) {
      expect(b.wrapper.style.transform).toMatch(/^translate\(/);
    }
  });

  test('highlights dead-wall replacement tile over stale storeDrawnTileId after non-drawn concealed gang, then clears on discard and new hand', async () => {
    const base = startHand(emptyState(), 77, 0).state;
    const gangTiles: Tile[] = [
      { kind: 'suit', suit: 'pin', rank: 5, copy: 0 },
      { kind: 'suit', suit: 'pin', rank: 5, copy: 1 },
      { kind: 'suit', suit: 'pin', rank: 5, copy: 2 },
      { kind: 'suit', suit: 'pin', rank: 5, copy: 3 },
    ];
    const keepTiles: Tile[] = [
      { kind: 'suit', suit: 'man', rank: 6, copy: 0 },
      { kind: 'suit', suit: 'man', rank: 7, copy: 0 },
      { kind: 'suit', suit: 'sou', rank: 8, copy: 0 },
      { kind: 'suit', suit: 'sou', rank: 9, copy: 0 },
    ];
    // Previously drawn tile stays in hand when player gangs the four 5-Pin tiles.
    const oldDrawnTile: Tile = { kind: 'suit', suit: 'sou', rank: 3, copy: 0 };
    const replacementTile: Tile = { kind: 'suit', suit: 'man', rank: 1, copy: 0 };
    const nextTurnDraw: Tile = { kind: 'suit', suit: 'man', rank: 2, copy: 0 };

    const preGangState: GameState = {
      ...base,
      seed: 77,
      turn: 0,
      hasDrawn: true,
      gangReplacementCount: 0,
      hands: [
        [...keepTiles, ...gangTiles, oldDrawnTile],
        base.hands[1],
        base.hands[2],
        base.hands[3],
      ],
    };

    const staleStoreDrawnId = tileId(oldDrawnTile);
    await act(async () =>
      root.render(
        createElement(
          Table3DShell,
          makeShellProps({
            state: preGangState,
            seat: 0,
            drawnTileId: staleStoreDrawnId,
            sortMode: 'suit',
          }),
        ),
      ),
    );

    // Concealed gang declared with the four non-drawn 5-Pin tiles: oldDrawnTile is STILL in hand,
    // replacementTile (1-Man) arrives from the dead wall, storeDrawnTileId stays stale.
    const postGangState: GameState = {
      ...preGangState,
      gangReplacementCount: 1,
      hands: [
        [...keepTiles, oldDrawnTile, replacementTile],
        base.hands[1],
        base.hands[2],
        base.hands[3],
      ],
    };

    await act(async () =>
      root.render(
        createElement(
          Table3DShell,
          makeShellProps({
            state: postGangState,
            seat: 0,
            drawnTileId: staleStoreDrawnId,
            sortMode: 'suit',
          }),
        ),
      ),
    );

    const renderedIds = () =>
      Array.from(
        container.querySelectorAll<HTMLButtonElement>('[data-testid="own-hand-tile"]'),
      ).map((b) => Number(b.dataset.tileId));

    // Dead-wall replacement tile (1-Man) must win over the still-held oldDrawnTile!
    expect(renderedIds().at(-1)).toBe(tileId(replacementTile));
    expect(fakeScene.sync).toHaveBeenLastCalledWith(
      expect.objectContaining({ drawnTileId: tileId(replacementTile) }),
      expect.any(Number),
    );

    // Discard another tile (oldDrawnTile), keeping replacementTile in hand -> replacement clears.
    const afterDiscardState: GameState = {
      ...postGangState,
      turn: 1,
      hasDrawn: false,
      gangReplacementCount: 0,
      hands: [[...keepTiles, replacementTile], base.hands[1], base.hands[2], base.hands[3]],
    };
    await act(async () =>
      root.render(
        createElement(
          Table3DShell,
          makeShellProps({
            state: afterDiscardState,
            seat: 0,
            drawnTileId: null,
            sortMode: 'suit',
          }),
        ),
      ),
    );
    expect(fakeScene.sync).toHaveBeenLastCalledWith(
      expect.objectContaining({ drawnTileId: null }),
      expect.any(Number),
    );

    // Next turn normal draw: new drawn tile wins (replacementTile is no longer locked).
    const nextTurnState: GameState = {
      ...afterDiscardState,
      turn: 0,
      hasDrawn: true,
      gangReplacementCount: 0,
      hands: [
        [...keepTiles, replacementTile, nextTurnDraw],
        base.hands[1],
        base.hands[2],
        base.hands[3],
      ],
    };
    await act(async () =>
      root.render(
        createElement(
          Table3DShell,
          makeShellProps({
            state: nextTurnState,
            seat: 0,
            drawnTileId: tileId(nextTurnDraw),
            sortMode: 'suit',
          }),
        ),
      ),
    );
    expect(renderedIds().at(-1)).toBe(tileId(nextTurnDraw));
    expect(fakeScene.sync).toHaveBeenLastCalledWith(
      expect.objectContaining({ drawnTileId: tileId(nextTurnDraw) }),
      expect.any(Number),
    );
  });
});
