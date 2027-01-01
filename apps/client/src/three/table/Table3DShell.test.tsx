import { emptyState, type GameState, startHand, type Tile, tileId } from '@mahjong/game-logic';
import { act, createElement, type ReactNode, useEffect } from 'react';
import { Matrix4 } from 'three';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useGame } from '../../state/game';
import { useTutorial } from '../../state/tutorial';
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
vi.mock('../../ui/Tile', () => ({ Tile: () => null }));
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
    for (const thrown of Object.values(input.state.discards).flat()) {
      const id = tileId(thrown);
      layout[id] = { ...layout[tileId(hand[0]!)]!, id, zone: 'discard', base: 'flatUp' };
    }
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
  /** The fake's tiles are always at rest. */
  settledRect: (id: number): ScreenRect => fakeScene.tileRect(id),
  tileRect: vi.fn((id: number): ScreenRect => {
    tileRectCalls(id);
    return {
      left: 200 + (id % 14) * 50 + mockSceneState.offsetX,
      top: 600,
      width: 46,
      height: 64,
    };
  }),
  tileFaceRect: vi.fn(
    (id: number): ScreenRect => ({
      left: 202 + (id % 14) * 50 + mockSceneState.offsetX,
      top: 603,
      width: 42,
      height: 56,
    }),
  ),
  tileCorners: vi.fn(() => null),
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

/** jsdom has no `PointerEvent`: a mouse event with the fields the handlers read. */
function pointerEvent(type: string, init: PointerEventInit): Event {
  const { pointerId, pointerType, isPrimary, ...mouse } = init;
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...mouse });
  for (const [key, value] of Object.entries({ pointerId, pointerType, isPrimary }))
    Object.defineProperty(event, key, { value });
  return event;
}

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

  test.each([true, false])(
    'the header and the tray keep a ground until the far rail has cleared them (animations: %s)',
    async (animations) => {
      useGame.getState().setSettings({ animations });
      windowDims.width = 390;
      windowDims.height = 844;
      let farRail = 123;
      fakeScene.projectPoint.mockImplementation((x, _y, z) => ({
        x: 195 + x * 15,
        y: farRail + (z + 13) * 15,
      }));
      let now = 100;
      const railAt = (y: number) =>
        act(async () => {
          farRail = y;
          mockSceneState.transformsDirty = true;
          now += 16;
          activeHandle!.update!(0.016, now);
        });
      const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      const grounds = () => [find('header-ground') !== null, find('tray-ground') !== null];
      const tap = () =>
        act(async () =>
          container
            .querySelector<HTMLElement>(
              '[data-testid="river-zoom-exit"], [aria-label="Zoom into the discards"]',
            )!
            .click(),
        );
      const props = makeShellProps();
      const first = props.state.wall[0]!;
      props.state = {
        ...props.state,
        discards: { ...props.state.discards, 0: [first] },
        discardOrder: [{ tile: first, from: 0 }],
      };
      await act(async () => root.render(createElement(Table3DShell, props)));
      await railAt(123);
      expect(grounds()).toEqual([false, false]);

      // Covered from the tap on, before the camera has moved.
      await tap();
      expect(grounds()).toEqual([true, true]);
      expect(find('header-ground')!.style.height).toBe('84px');
      for (const id of ['header-ground', 'tray-ground']) {
        expect(find(id)!.style.pointerEvents).toBe('none');
        expect(find(id)!.getAttribute('aria-hidden')).toBe('true');
      }
      await railAt(40);
      await railAt(-26);

      // On the way back, also when the player turns round half-way.
      await tap();
      const header = find('header-ground');
      expect(grounds()).toEqual([true, true]);
      await railAt(30);
      await tap();
      await railAt(10);
      await tap();
      await railAt(79);
      expect(grounds()).toEqual([true, true]);
      expect(find('header-ground')).toBe(header);
      await railAt(81);
      expect(grounds()).toEqual([false, false]);
      // A camera that drifts at rest does not bring it back.
      await railAt(78);
      expect(grounds()).toEqual([false, false]);
    },
  );

  describe('reading a discard', () => {
    const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const label = () => find('table-chip')?.getAttribute('aria-label');
    const key = (name: string) =>
      act(async () => {
        find('shared-discards-region')!.dispatchEvent(
          new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
        );
      });
    /** Three discards. Their columns in the mocked projection are all different. */
    const played = (overrides: Partial<Table3DShellProps> = {}) => {
      const props = makeShellProps(overrides);
      const thrown: Tile[] = [];
      for (const tile of props.state.wall) {
        if (thrown.length === 3) break;
        if (!thrown.some((t) => tileId(t) % 14 === tileId(tile) % 14)) thrown.push(tile);
      }
      const from = [1, 2, 3] as const;
      props.state = {
        ...props.state,
        discards: { 0: [], 1: [thrown[0]!], 2: [thrown[1]!], 3: [thrown[2]!] },
        discardOrder: thrown.map((tile, i) => ({ tile, from: from[i]! })),
      };
      return { props, ids: thrown.map(tileId) };
    };
    const render = (props: Table3DShellProps) =>
      act(async () => root.render(createElement(Table3DShell, props)));

    beforeEach(() => {
      windowDims.width = 390;
      windowDims.height = 844;
      fakeScene.tileFaceRect.mockClear();
    });

    test('shows it in the tray and frames its face until the discards change', async () => {
      const { props, ids } = played();
      await render(props);
      const newest = label();
      expect(find('browse-frame')).toBeNull();
      expect(fakeScene.tileFaceRect).not.toHaveBeenCalled();

      await key('ArrowLeft');
      const frame = find('browse-frame')!;
      expect(frame.dataset.tileId).toBe(String(ids[1]));
      expect(frame.style.display).toBe('block');
      expect(frame.style.transform).toBe(`translate(${202 + (ids[1]! % 14) * 50}.0px, 603.0px)`);
      expect([frame.style.width, frame.style.height]).toEqual(['42px', '56px']);
      expect(label()).not.toBe(newest);
      expect(find('browse-live')!.textContent).toBe(label());

      // It follows a camera that moves, and asks for nothing when none does.
      fakeScene.tileFaceRect.mockClear();
      mockSceneState.offsetX = 30;
      mockSceneState.transformsDirty = true;
      await act(async () => {
        activeHandle!.update!(0.016, 1000);
      });
      expect(frame.style.transform).toBe(`translate(${232 + (ids[1]! % 14) * 50}.0px, 603.0px)`);
      expect(fakeScene.tileFaceRect).toHaveBeenCalledTimes(1);

      // A bot draws: a new state and a new array with the same discards.
      const { state } = props;
      const read = label();
      await render({
        ...props,
        state: { ...state, wall: state.wall.slice(0, -1), discardOrder: [...state.discardOrder] },
      });
      expect(find('browse-frame')).toBe(frame);
      expect(label()).toBe(read);

      // A claim takes one away.
      await render({ ...props, state: { ...state, discardOrder: state.discardOrder.slice(1) } });
      expect(find('browse-frame')).toBeNull();
      expect(label()).toBe(newest);
      expect(find('browse-live')!.textContent).toBe('');
    });

    test('a long river past the walls can be pressed too, and the lesson target stays', async () => {
      const { props, ids } = played();
      await render(props);
      const region = find('shared-discards-region')!;
      const anchor = container.querySelector<HTMLElement>(
        '[data-tutorial-target="shared-discards"]',
      )!;
      const size = () => [anchor.dataset.left, anchor.dataset.top, anchor.style.height];
      const before = size();
      const top = () =>
        Number.parseFloat(anchor.dataset.top!) + Number.parseFloat(region.style.top);
      expect(top()).toBe(360 - 7.6 * 20);

      // The layout has the tile's place as soon as it is thrown.
      const layout = [...mockSceneState.layout];
      layout[ids[0]!] = { ...layout[ids[0]!]!, x: 0, z: -9 };
      mockSceneState.layout = layout;
      mockSceneState.transformsDirty = true;
      const now = performance.now() + 1000;
      await act(async () => {
        activeHandle!.update!(0.016, now);
      });
      expect(top()).toBeLessThanOrEqual(360 - 9.5 * 20);
      expect(size()).toEqual(before);
      // Not over the hand.
      expect(top() + Number.parseFloat(region.style.height)).toBeLessThanOrEqual(600);

      // Nothing is projected once the table is still.
      mockSceneState.transformsDirty = false;
      for (let i = 0; i < 4; i++)
        await act(async () => {
          activeHandle!.update!(0.016, now + 200 + i * 16);
        });
      fakeScene.projectPoint.mockClear();
      await act(async () => {
        activeHandle!.update!(0.016, now + 400);
      });
      expect(fakeScene.projectPoint).not.toHaveBeenCalled();
    });

    test('the wall tile’s tap area makes way for a discard beside it, but not in a lesson', async () => {
      const { props, ids } = played();
      const wallId = tileId(props.state.wall.at(-1)!);
      const boxes = new Map([
        [wallId, { left: 175, top: 200, width: 10, height: 12 }],
        [ids[0]!, { left: 160, top: 214, width: 13, height: 11 }],
      ]);
      const away = { left: 20, top: 400, width: 13, height: 11 };
      const tileRect = fakeScene.tileRect.getMockImplementation()!;
      const tileFaceRect = fakeScene.tileFaceRect.getMockImplementation()!;
      fakeScene.tileRect.mockImplementation((id: number) => boxes.get(id) ?? away);
      fakeScene.tileFaceRect.mockImplementation((id: number) => boxes.get(id) ?? away);
      mockSceneState.nextDrawTileId = wallId;
      const target = () => {
        const { transform, width, height } = find('wall-draw-next')!.style;
        const [x, y] = transform.match(/-?[\d.]+/g)!.map(Number);
        return { x: x!, y: y!, w: Number.parseFloat(width), h: Number.parseFloat(height) };
      };
      const onDiscard = () => {
        const { x, y, w, h } = target();
        return 166.5 > x && 166.5 < x + w && 219.5 > y && 219.5 < y + h;
      };
      try {
        await render({ ...props, needsDraw: true });
        expect(onDiscard()).toBe(false);
        expect([target().w, target().h]).toEqual([44, 44]);
        // Only the discard near the wall tile was looked at.
        expect(new Set(fakeScene.tileFaceRect.mock.calls.map(([id]) => id))).toEqual(
          new Set([ids[0]]),
        );

        fakeScene.tileFaceRect.mockClear();
        await act(async () =>
          useTutorial.setState({ active: { lessonId: '_stub', stepIndex: 0 } }),
        );
        mockSceneState.transformsDirty = true;
        await act(async () => {
          activeHandle!.update!(0.016, 1000);
        });
        expect(target()).toEqual({ x: 158, y: 184, w: 44, h: 44 });
        expect(fakeScene.tileFaceRect).not.toHaveBeenCalled();
      } finally {
        await act(async () => useTutorial.setState({ active: null }));
        fakeScene.tileRect.mockImplementation(tileRect);
        fakeScene.tileFaceRect.mockImplementation(tileFaceRect);
      }
    });

    test('a finger picks from the projected discards, and does not zoom', async () => {
      const { props, ids } = played();
      await render(props);
      const region = find('shared-discards-region')!;
      const at = (type: string, id: number) =>
        act(async () => {
          region.dispatchEvent(
            pointerEvent(type, {
              isPrimary: true,
              pointerId: 5,
              pointerType: 'touch',
              buttons: type === 'pointerup' ? 0 : 1,
              clientX: 220 + (id % 14) * 50,
              clientY: 630,
            }),
          );
        });
      const zoom = () => find('table-3d')!.dataset.riverZoom;
      const click = () =>
        act(async () => {
          region.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        });
      for (const zoomed of ['false', 'true']) {
        await at('pointerdown', ids[2]!);
        await at('pointermove', ids[0]!);
        expect(find('browse-frame')!.dataset.tileId).toBe(String(ids[0]));
        // Only a keyboard reader is told in words.
        expect(find('browse-live')!.textContent).toBe('');
        await at('pointerup', ids[0]!);
        await click();
        expect(find('browse-frame')).toBeNull();
        expect(zoom()).toBe(zoomed);
        await click();
        expect(zoom()).toBe(zoomed === 'false' ? 'true' : 'false');
      }
    });

    test('projects the faces once a press, and again only after the table moves', async () => {
      const { props, ids } = played();
      await render(props);
      const region = find('shared-discards-region')!;
      const send = (type: string, id: number, dy = 0, dx = 0) =>
        act(async () => {
          region.dispatchEvent(
            pointerEvent(type, {
              isPrimary: true,
              pointerId: 5,
              pointerType: 'touch',
              buttons: 1,
              clientX: 220 + (id % 14) * 50 + dx,
              clientY: 630 + dy,
            }),
          );
        });
      const shown = () => find('browse-frame')!.dataset.tileId;
      const { tileFaceRect } = fakeScene;
      const calls = () => {
        const count = tileFaceRect.mock.calls.length;
        tileFaceRect.mockClear();
        return count;
      };
      await send('pointerdown', ids[2]!);
      expect(calls()).toBe(0);
      await send('pointermove', ids[0]!);
      expect(shown()).toBe(String(ids[0]));
      expect(calls()).toBe(3 + 1); // every discard, and the frame
      await send('pointermove', ids[0]!, 4);
      expect(calls()).toBe(0);
      await send('pointermove', ids[1]!);
      expect(shown()).toBe(String(ids[1]));
      expect(calls()).toBe(1);

      // The table moves away under a finger that rests, then the finger follows.
      mockSceneState.offsetX = 700;
      mockSceneState.transformsDirty = true;
      await act(async () => {
        activeHandle!.update!(0.016, 1000);
      });
      expect(calls()).toBe(1);
      await send('pointermove', ids[0]!, 0, mockSceneState.offsetX);
      expect(shown()).toBe(String(ids[0]));
      expect(calls()).toBe(3 + 1);
    });

    test('is off while the tray shows something else, and on wide screens', async () => {
      const { props } = played();
      const last = { ...props.state, lastResult: { winner: null } } as unknown as GameState;
      for (const off of [
        { hasClaimOption: true },
        { canTsumo: true },
        { dismissCoach: vi.fn() },
        { state: last },
      ]) {
        await render({ ...props, ...off });
        const region = find('shared-discards-region')!;
        expect(region.getAttribute('aria-describedby')).toBeNull();
        await key('ArrowLeft');
        expect(find('browse-frame')).toBeNull();
      }
      await render(props);
      const region = find('shared-discards-region')!;
      const hint = region.getAttribute('aria-describedby')!;
      expect(document.getElementById(hint)!.textContent).toContain('arrow keys');
      for (const [width, height] of [
        [844, 390],
        [1280, 720],
      ] as const) {
        windowDims.width = width;
        windowDims.height = height;
        await render({ ...props });
        await key('ArrowLeft');
        expect(find('browse-frame')).toBeNull();
        expect(find('browse-live')).toBeNull();
      }
    });
  });

  test('only an upright phone has the plain chrome row', async () => {
    for (const [width, height, plain] of [
      [390, 844, true],
      [844, 390, false],
      [1280, 720, false],
    ] as const) {
      windowDims.width = width;
      windowDims.height = height;
      await act(async () => root.render(createElement(Table3DShell, makeShellProps())));
      const settings = container.querySelector<HTMLElement>('[data-testid="open-settings"]')!;
      expect(settings.classList.contains('mj-quiet-btn')).toBe(plain);
      // The class fills the button when it is touched; an inline ground would hide that.
      expect(settings.style.background === '').toBe(plain);
      expect(container.querySelector('[data-testid="seat-strip"]') !== null).toBe(plain);
    }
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
    [[320, 568], true, 4, false],
    [[320, 568], true, 5, true],
    [[320, 568], false, 4, false],
    [[320, 568], false, 5, true],
    [[390, 844], true, 7, false],
    [[390, 844], true, 13, true],
    [[430, 932], true, 7, false],
    [[430, 932], true, 8, true],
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

  test.each([null, 'right', 'left'] as const)(
    "the player's time is in portrait's tray and the score stays by the name (thumb: %s)",
    async (thumbSide) => {
      windowDims.width = 320;
      windowDims.height = 568;
      const props = makeShellProps({ turnCountdown: 12, thumbSide });
      const own = () => container.querySelector('[data-seat-badge="you"]')!.textContent;
      // One-thumb controls take the footer; their badge is in the chrome row.
      for (const needsDraw of [true, false]) {
        await act(async () => root.render(createElement(Table3DShell, { ...props, needsDraw })));
        expect(container.querySelector('[data-testid="turn-chip"]')?.textContent).toMatch(/12/);
        expect(own()).toMatch(/0 pt/);
        expect(own()).not.toMatch(/12/);
      }
    },
  );

  test('the badge has the time where nothing else shows it', async () => {
    windowDims.width = 390;
    windowDims.height = 844;
    const kong = startHand(emptyState(), 1, 0).state.wall.slice(0, 1);
    const own = async (overrides: Partial<Table3DShellProps>) => {
      const props = makeShellProps({ turnCountdown: 12, ...overrides });
      await act(async () => root.render(createElement(Table3DShell, props)));
      return container.querySelector('[data-seat-badge="you"]')!.textContent;
    };
    // The larger coach has its own clock; the line beside a kong has none.
    expect(await own({ dismissCoach: vi.fn() })).toMatch(/0 pt/);
    expect(await own({ dismissCoach: vi.fn(), concealedGangTiles: kong })).toMatch(/12s left/);
    expect(await own({ canTsumo: true })).toMatch(/12s left/);

    // Landscape keeps it.
    windowDims.width = 844;
    windowDims.height = 390;
    expect(await own({})).toMatch(/12s left/);
  });

  test.each([null, 'right', 'left'] as const)(
    "portrait's tray has the last discard and the turn on one line (thumb: %s)",
    async (thumbSide) => {
      windowDims.width = 390;
      windowDims.height = 844;
      const { wall } = startHand(emptyState(), 1, 0).state;
      const props = makeShellProps({ needsDraw: true, thumbSide, readyWaits: wall.slice(0, 13) });
      const cells = () =>
        Array.from(container.querySelector('[data-testid="tray-row"]')!.children, (cell) =>
          Array.from(cell.querySelectorAll('[data-testid]'), (el) => el.getAttribute('data-testid'))
            .filter((id) => id === 'table-chip' || id === 'turn-chip')
            .join(),
        );
      const order = ['table-chip', 'turn-chip'];
      if (thumbSide === 'left') order.reverse();
      await act(async () => root.render(createElement(Table3DShell, props)));
      expect(cells()).toEqual(order);
      const tray = container.querySelector<HTMLElement>('[data-testid="action-tray"]')!;
      expect(tray.style.height).toBe('84px');
      // One-handed, Ready is over the turn; it hides neither cell. If not, it is in the footer.
      const ready = '[data-tutorial-target="ready-hand-badge"]';
      expect(tray.querySelectorAll(ready)).toHaveLength(thumbSide ? 1 : 0);
      expect(container.querySelectorAll(ready)).toHaveLength(1);
      expect(readyBadge.mock.lastCall![0]).toMatchObject({ quiet: true });

      // Whose move it is changes the words and not the cells.
      await act(async () =>
        root.render(createElement(Table3DShell, { ...props, myTurn: false, needsDraw: false })),
      );
      expect(cells()).toEqual(order);
    },
  );

  test.each([
    ['zh-HK', true, 3],
    ['en', true, 2],
    ['en', false, 2],
  ] as const)(
    'the %s ready badge beside the one-thumb menu (Chinese font: %s) names up to %i waits',
    async (locale, chinese, most) => {
      font.chinese = chinese;
      useGame.getState().setSettings({ locale });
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
    // The rack's lip runs 6 px under the hand's baseline, and stops short of the tray.
    expect(topWithInset + heightWithInset).toBeLessThan(trayTopY);
    expect(trayTopY - (topWithInset + heightWithInset - 6)).toBe(8);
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
