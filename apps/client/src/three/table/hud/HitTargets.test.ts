import { type Tile, tileId } from '@mahjong/game-logic';
import { act, createElement, createRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DRAG_HOLD_MS } from '../dragReorder';
import {
  applyRect,
  HitTargets,
  type HitTargetsHandle,
  type HudRects,
  handHitInset,
} from './HitTargets';

vi.mock('../../../ui/tutorial/TargetRegistry', () => ({
  TutorialTarget: () => null,
}));

function makeTrackedElement() {
  const writes: string[] = [];
  const state = {
    display: 'none',
    transform: '',
    width: '',
    height: '',
  };
  const style = {
    get display() {
      return state.display;
    },
    set display(v: string) {
      writes.push(`display:${v}`);
      state.display = v;
    },
    get transform() {
      return state.transform;
    },
    set transform(v: string) {
      writes.push(`transform:${v}`);
      state.transform = v;
    },
    get width() {
      return state.width;
    },
    set width(v: string) {
      writes.push(`width:${v}`);
      state.width = v;
    },
    get height() {
      return state.height;
    },
    set height(v: string) {
      writes.push(`height:${v}`);
      state.height = v;
    },
  };
  return {
    el: { style } as unknown as HTMLElement,
    writes,
    state,
  };
}

test('hand targets split overlapping bevels between neighboring centers only in their own row', () => {
  const left = { left: 0, top: 100, width: 60, height: 75 };
  const right = { ...left, left: 52 };
  const otherRow = { ...left, left: 44, top: 0 };
  const row = [left, right, otherRow];
  expect(handHitInset(left, left, row)).toBe('0 4.0px 0 0.0px');
  expect(handHitInset(right, right, row)).toBe('0 0.0px 0 4.0px');
  expect(handHitInset(otherRow, otherRow, row)).toBe('');
  expect(handHitInset({ ...right, left: 120 }, right, row)).toBe('');
});

describe('HitTargets applyRect', () => {
  test('skips all style writes when the projected rect is unchanged', () => {
    const { el, writes } = makeTrackedElement();

    const first = applyRect(el, { left: 100, top: 200, width: 50, height: 70 }, 44, 44);
    expect(first).toEqual({ left: 100, top: 200, width: 50, height: 70 });
    expect(writes).toEqual([
      'display:block',
      'transform:translate(100.0px, 200.0px)',
      'width:50.0px',
      'height:70.0px',
    ]);

    writes.length = 0;
    // Identical rect (and sub-0.05 px jitter that rounds to the same 0.1 px) writes nothing.
    applyRect(el, { left: 100, top: 200, width: 50, height: 70 }, 44, 44);
    applyRect(el, { left: 100.02, top: 199.98, width: 50.01, height: 70.02 }, 44, 44);
    expect(writes).toEqual([]);
  });

  test('writes only transform when position changes with identical dimensions', () => {
    const { el, writes } = makeTrackedElement();

    applyRect(el, { left: 100, top: 200, width: 50, height: 70 }, 44, 44);
    writes.length = 0;

    applyRect(el, { left: 100, top: 192, width: 50, height: 70 }, 44, 44);
    expect(writes).toEqual(['transform:translate(100.0px, 192.0px)']);
  });

  test('skips repeated display:none writes when already hidden', () => {
    const { el, writes } = makeTrackedElement();

    // Initially display: 'none' -> hiding skips write.
    expect(applyRect(el, null)).toBeNull();
    expect(writes).toEqual([]);

    applyRect(el, { left: 10, top: 20, width: 48, height: 64 }, 44, 44);
    writes.length = 0;

    // Visible -> hidden writes display:none once, then skips subsequent hides.
    expect(applyRect(el, null)).toBeNull();
    expect(writes).toEqual(['display:none']);
    writes.length = 0;

    expect(applyRect(el, null)).toBeNull();
    expect(writes).toEqual([]);
  });
});

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

const EMPTY_HUD_RECTS: HudRects = {
  ownHand: null,
  wallDraw: null,
  river: null,
  discards: null,
  plateBottom: null,
  farRailTop: null,
  farRowTop: null,
  nearRailBottom: null,
  riverBlockBottom: null,
  feltNearRight: null,
  ownBadgeRight: null,
};

const HAND_4: Tile[] = [
  { kind: 'suit', suit: 'man', rank: 1, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 2, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 3, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 4, copy: 0 },
];

const EXTRA_TILE: Tile = { kind: 'suit', suit: 'pin', rank: 9, copy: 0 };

function pointerEvent(type: string, init: Record<string, unknown> = {}) {
  const Ev = typeof PointerEvent !== 'undefined' ? PointerEvent : MouseEvent;
  const ev = new Ev(type, { bubbles: true, cancelable: true, ...init });
  if (typeof PointerEvent === 'undefined') {
    if ('pointerId' in init) {
      Object.defineProperty(ev, 'pointerId', { value: init.pointerId, configurable: true });
    }
    if ('pointerType' in init) {
      Object.defineProperty(ev, 'pointerType', { value: init.pointerType, configurable: true });
    }
  }
  return ev;
}

describe('HitTargets drag and keyboard reorder', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function renderHitTargets(overrides: Partial<Parameters<typeof HitTargets>[0]> = {}) {
    const ref = createRef<HitTargetsHandle>();
    const onTileTap = vi.fn();
    const onHover = vi.fn();
    const onSortModeChange = vi.fn();
    const onReorder = vi.fn();
    const onDrag = vi.fn();
    const props = {
      inert: false,
      hand: HAND_4,
      handSeed: 1,
      hintTileId: null,
      drawnTileId: tileId(HAND_4[3]!),
      canDiscard: true,
      onTileTap,
      onHover,
      sortMode: 'suit' as const,
      onSortModeChange,
      onReorder,
      onDrag,
      nextDrawTile: null,
      needsDraw: false,
      onDraw: vi.fn(),
      rects: EMPTY_HUD_RECTS,
      ...overrides,
    };
    const renderWith = async (nextOverrides: Partial<typeof props> = {}) => {
      await act(async () => {
        root.render(createElement(HitTargets, { ...props, ...nextOverrides, ref }));
      });
    };
    const seedRects = (hand: readonly Tile[]) => {
      hand.forEach((t, idx) => {
        // Place drawn tile slightly past a gap, mirroring 3D layout.
        const gap = idx === hand.length - 1 ? 20 : 0;
        ref.current?.setTileRect(tileId(t), {
          left: idx * 60 + gap,
          top: 500,
          width: 48,
          height: 64,
        });
      });
    };
    return {
      ref,
      props,
      renderWith,
      seedRects,
      onTileTap,
      onHover,
      onSortModeChange,
      onReorder,
      onDrag,
    };
  }

  test('excludes drawnTileId from keyboard and drag reorder slots', async () => {
    const h = renderHitTargets();
    await h.renderWith();
    h.seedRects(HAND_4);

    const buttons = () =>
      Array.from(host.querySelectorAll<HTMLButtonElement>('[data-testid="own-hand-tile"]'));

    // Shift+ArrowRight on the last non-drawn tile (index 2) must be a no-op:
    // never silently switch sortMode to 'manual' or reorder past drawnTileId.
    await act(async () => {
      buttons()[2]!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }),
      );
    });
    expect(h.onSortModeChange).not.toHaveBeenCalled();
    expect(h.onReorder).not.toHaveBeenCalled();

    // Shift+ArrowLeft on index 2 moves it left within the 3 movable slots only.
    await act(async () => {
      buttons()[2]!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }),
      );
    });
    expect(h.onSortModeChange).toHaveBeenCalledWith('manual');
    expect(h.onReorder).toHaveBeenCalledWith([
      tileId(HAND_4[0]!),
      tileId(HAND_4[2]!),
      tileId(HAND_4[1]!),
    ]);

    // Dragging tile 0 past the drawn tile's x-coordinate clamps at the last movable slot (index 2)
    // and dragging back to slot 1 stays in sync without desyncing d.order.
    h.onReorder.mockClear();
    await act(async () => {
      buttons()[0]!.dispatchEvent(
        pointerEvent('pointerdown', {
          pointerId: 1,
          pointerType: 'mouse',
          button: 0,
          clientX: 24,
          clientY: 530,
        }),
      );
      window.dispatchEvent(
        pointerEvent('pointermove', {
          pointerId: 1,
          pointerType: 'mouse',
          clientX: 240, // over drawn tile (slot 3)
          clientY: 530,
        }),
      );
    });
    expect(h.onReorder).toHaveBeenLastCalledWith([
      tileId(HAND_4[1]!),
      tileId(HAND_4[2]!),
      tileId(HAND_4[0]!),
    ]);

    await act(async () => {
      window.dispatchEvent(
        pointerEvent('pointermove', {
          pointerId: 1,
          pointerType: 'mouse',
          clientX: 84, // slot 1 centre
          clientY: 530,
        }),
      );
      window.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, pointerType: 'mouse' }));
    });
    expect(h.onReorder).toHaveBeenLastCalledWith([
      tileId(HAND_4[1]!),
      tileId(HAND_4[0]!),
      tileId(HAND_4[2]!),
    ]);
  });

  test('cancels active drags when inert turns true or hand composition/seed changes, but not on self-reorder', async () => {
    const h = renderHitTargets();
    await h.renderWith();
    h.seedRects(HAND_4);

    const startDragTile0 = async (pointerId: number) => {
      const btn = host.querySelector<HTMLButtonElement>('[data-testid="own-hand-tile"]')!;
      await act(async () => {
        btn.dispatchEvent(
          pointerEvent('pointerdown', {
            pointerId,
            pointerType: 'mouse',
            button: 0,
            clientX: 24,
            clientY: 530,
          }),
        );
        window.dispatchEvent(
          pointerEvent('pointermove', {
            pointerId,
            pointerType: 'mouse',
            clientX: 84,
            clientY: 530,
          }),
        );
      });
    };

    // 1. Self-reorder (same tile set, different order) keeps the drag alive.
    await startDragTile0(1);
    h.onDrag.mockClear();
    await h.renderWith({ hand: [HAND_4[1]!, HAND_4[0]!, HAND_4[2]!, HAND_4[3]!] });
    expect(h.onDrag).not.toHaveBeenCalledWith(null, 0, 0);

    // 2. inert=true cancels the active drag and detaches move listeners.
    await h.renderWith({ inert: true });
    expect(h.onDrag).toHaveBeenCalledWith(null, 0, 0);
    h.onDrag.mockClear();
    await act(async () => {
      window.dispatchEvent(
        pointerEvent('pointermove', {
          pointerId: 1,
          pointerType: 'mouse',
          clientX: 144,
          clientY: 530,
        }),
      );
    });
    expect(h.onDrag).not.toHaveBeenCalled();

    // 3. Hand composition change (a different tile enters while dragged tile stays) cancels the drag.
    await h.renderWith({ inert: false, hand: HAND_4, handSeed: 1 });
    h.seedRects(HAND_4);
    await startDragTile0(2);
    h.onDrag.mockClear();
    await h.renderWith({
      inert: false,
      hand: [HAND_4[0]!, HAND_4[1]!, EXTRA_TILE, HAND_4[3]!],
      handSeed: 1,
    });
    expect(h.onDrag).toHaveBeenCalledWith(null, 0, 0);

    // 4. Hand seed change cancels an active drag even if the hand tiles are identical.
    await h.renderWith({ inert: false, hand: HAND_4, handSeed: 1 });
    h.seedRects(HAND_4);
    await startDragTile0(3);
    h.onDrag.mockClear();
    await h.renderWith({ inert: false, hand: HAND_4, handSeed: 2 });
    expect(h.onDrag).toHaveBeenCalledWith(null, 0, 0);
  });

  test('gates suppressClick on pointer clicks only so off-button release or long-press never swallows keyboard Enter/Space', async () => {
    const h = renderHitTargets();
    await h.renderWith();
    h.seedRects(HAND_4);

    const firstBtn = () => host.querySelector<HTMLButtonElement>('[data-testid="own-hand-tile"]')!;

    // 1. Drag + release off-button (no pointer click fires), then keyboard Enter (detail === 0).
    await act(async () => {
      firstBtn().dispatchEvent(
        pointerEvent('pointerdown', {
          pointerId: 10,
          pointerType: 'mouse',
          button: 0,
          clientX: 24,
          clientY: 530,
        }),
      );
      window.dispatchEvent(
        pointerEvent('pointermove', {
          pointerId: 10,
          pointerType: 'mouse',
          clientX: 84,
          clientY: 530,
        }),
      );
      window.dispatchEvent(pointerEvent('pointerup', { pointerId: 10, pointerType: 'mouse' }));
    });
    await act(async () => {
      firstBtn().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      firstBtn().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    });
    expect(h.onTileTap).toHaveBeenCalledTimes(1);

    // 2. Drag + pointer click (detail === 1) MUST still be swallowed.
    h.onTileTap.mockClear();
    await act(async () => {
      firstBtn().dispatchEvent(
        pointerEvent('pointerdown', {
          pointerId: 11,
          pointerType: 'mouse',
          button: 0,
          clientX: 24,
          clientY: 530,
        }),
      );
      window.dispatchEvent(
        pointerEvent('pointermove', {
          pointerId: 11,
          pointerType: 'mouse',
          clientX: 84,
          clientY: 530,
        }),
      );
      window.dispatchEvent(pointerEvent('pointerup', { pointerId: 11, pointerType: 'mouse' }));
      firstBtn().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    expect(h.onTileTap).not.toHaveBeenCalled();

    // 3. Touch long-press release taps once and leaves suppressClick armed; a subsequent
    // keyboard click (detail === 0) without keydown must STILL not be swallowed.
    vi.useFakeTimers();
    h.onTileTap.mockClear();
    await act(async () => {
      firstBtn().dispatchEvent(
        pointerEvent('pointerdown', {
          pointerId: 12,
          pointerType: 'touch',
          clientX: 24,
          clientY: 530,
        }),
      );
      vi.advanceTimersByTime(DRAG_HOLD_MS + 10);
      window.dispatchEvent(pointerEvent('pointerup', { pointerId: 12, pointerType: 'touch' }));
    });
    expect(h.onTileTap).toHaveBeenCalledTimes(1);

    await act(async () => {
      firstBtn().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    });
    expect(h.onTileTap).toHaveBeenCalledTimes(2);
  });
});
