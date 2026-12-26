import { type GameState, type Tile, emptyState, startHand, tileId } from '@mahjong/game-logic';
import { type ReactNode, act, createElement, useEffect } from 'react';
import { Matrix4 } from 'three';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useGame } from '../../state/game';
import type { SceneContext, SceneHandle, SceneHostProps } from '../core/SceneHost';
import { Table3DShell, type Table3DShellProps } from './Table3DShell';
import type { TableScene } from './TableScene';
import type { Layout } from './layout';
import type { ScreenRect } from './picking';

const windowDims = { width: 1280, height: 720 };

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  useWindowDimensions: () => windowDims,
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

// Stub heavy classic HUD modals/overlays and SVG glyph wrappers not under test.
vi.mock('../../ui/TileGlyph', () => ({ TileGlyph: () => null }));
vi.mock('../../ui/match/ReadyHandBadge', () => ({ ReadyHandBadge: () => null }));
vi.mock('../../ui/match/GameStatusBar', () => ({ WALL_LOW_THRESHOLD: 20 }));
vi.mock('../../ui/ClaimBar', () => ({ ClaimBar: () => null }));
vi.mock('../../ui/match/ChatBubbles', () => ({ ChatBubbles: () => null }));
vi.mock('../../ui/match/ClaimAnnouncementToast', () => ({ ClaimAnnouncementToast: () => null }));
vi.mock('../../ui/match/ClaimMissedToast', () => ({ ClaimMissedToast: () => null }));
vi.mock('../../ui/match/CoachingHintBar', () => ({ CoachingHintBar: () => null }));
vi.mock('../../ui/match/ConnectionBanner', () => ({ ConnectionBanner: () => null }));
vi.mock('../../ui/match/MatchModals', () => ({ MatchModals: () => null }));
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
  settledTileRect: vi.fn(
    (id: number): ScreenRect => ({
      left: 200 + (id % 14) * 50 + mockSceneState.offsetX,
      top: 600,
      width: 46,
      height: 64,
    }),
  ),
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
  mockSceneState.live = false;
  mockSceneState.transformsDirty = false;
  mockSceneState.offsetX = 0;
  mockSceneState.layout = [];
  mockSceneState.nextDrawTileId = null;
  activeHandle = null;
  camMatrix.identity();
  tileRectCalls.mockClear();
  fakeScene.sync.mockClear();
  fakeScene.update.mockClear();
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
  useGame.getState().setSettings({ animations: true });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Table3DShell reproject throttle and post-kong ownHand ordering', () => {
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
});
