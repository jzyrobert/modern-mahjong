import { type Tile as MTile, tileId } from '@mahjong/game-logic';
import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
} from 'react';
import { useI18n } from '../../../i18n';
import { tileName } from '../../../i18n/tiles';
import type { SortMode } from '../../../ui/match/SortPicker';
import { TutorialTarget } from '../../../ui/tutorial/TargetRegistry';
import type { DiscardBrowser } from '../browseDiscards';
import {
  DRAG_HOLD_MS,
  exceedsDragThreshold,
  keyboardMoveIndex,
  moveIndex,
  nearestSlotIndex,
  type Pt,
  slotsFromRects,
} from '../dragReorder';
import type { ScreenRect } from '../picking';

/**
 * Transparent DOM hit-targets projected from world space. The
 * buttons carry the same `data-testid`s / accessible names the classic
 * shells use (`own-hand-tile`, `hand-tile-recommended`,
 * `wall-draw-next`) so Playwright and screen readers keep working;
 * their rects are written imperatively from the render loop through
 * the `HitTargetsHandle` so React never re-renders per frame.
 *
 * The `TutorialTarget` wrappers (`own-hand`, `wall-draw`,
 * `shared-discards`) take their rects from React state instead —
 * the registry measures RN Views, so those need real layout.
 */
export interface HudRects {
  ownHand: ScreenRect | null;
  wallDraw: ScreenRect | null;
  river: ScreenRect | null;
  /** Where a press reads a discard or zooms, if that is more than `river` (portrait). */
  riverTap?: ScreenRect | null;
  /** Union of every river's tiles. */
  discards: ScreenRect | null;
  /** Screen y of the centre plate's near edge (band floor while rivers are empty). */
  plateBottom: number | null;
  /** Screen y of the far rail's top edge (portrait toasts overlap it). */
  farRailTop: number | null;
  /** Screen y of the far seat's rack top edge (portrait toasts stop above it). */
  farRowTop: number | null;
  /** Screen y of the near rail's bottom edge (portrait floor shadow). */
  nearRailBottom: number | null;
  /** Screen y of the near river's last row's far edge at the portrait river scale — the block's bottom while zoomed (toast slot). */
  riverBlockBottom: number | null;
  /** Screen x of the felt's near-right corner (the rail's inner mitre) — the desktop sort control stops left of it. */
  feltNearRight: number | null;
  /** Screen x where the user's desktop badge ends, or 0 when it stands above the footer. */
  ownBadgeRight: number | null;
}

export interface HitTargetsHandle {
  /**
   * Write a tile button's rect (CSS px). `null` hides it. `settled` is
   * the rect of the tile's slot (its flight / spring destination) —
   * drag-to-reorder resolves the pointer against these so the slots
   * stay put while the tiles are still re-flowing.
   */
  setTileRect(
    id: number,
    rect: ScreenRect | null,
    settled?: ScreenRect | null,
    slots?: readonly ScreenRect[],
  ): void;
  /** Keyboard draw transfers focus once the new tile has a visible target. */
  focusNextDraw(): void;
  setWallRect(rect: ScreenRect | null): void;
}

interface HitTargetsProps {
  /** The table is covered: nothing on it can take focus. */
  inert: boolean;
  hand: readonly MTile[];
  /** Current hand seed: cancels any in-flight drag on a new hand even if tile IDs overlap. */
  handSeed?: number | undefined;
  hintTileId: number | null;
  drawnTileId: number | null;
  /** Engine `tileId` selected for two-tap confirm-discard (raised in 3D). */
  selectedTileId?: number | null | undefined;
  canDiscard: boolean;
  onTileTap: (t: MTile) => void;
  onHover: (id: number | null) => void;
  /**
   * Drag-to-reorder. `onReorder` receives the full display order (every
   * hand tile id) — the classic `Hand.onReorder` → `setManualOrder`
   * contract. In SUIT / NUMBER mode the first tile that changes places
   * flips the segment to MANUAL through `onSortModeChange`.
   * `onDrag` mirrors the carried tile into the scene (canvas CSS px;
   * `null` ends the drag).
   */
  sortMode: SortMode;
  onSortModeChange: (m: SortMode) => void;
  onReorder: (ids: readonly number[]) => void;
  onDrag: (id: number | null, x: number, y: number) => void;
  nextDrawTile: MTile | null;
  needsDraw: boolean;
  /**
   * Register the `wall-draw` tutorial anchor on the next wall tile even
   * when it is not the user's draw (a lesson step about the wall while
   * the bots drain it). The draw button itself stays gated on `needsDraw`.
   */
  wallAnchor?: boolean | undefined;
  onDraw: React.MouseEventHandler<HTMLElement>;
  rects: HudRects;
  /**
   * Portrait: tapping the river region toggles the camera between the
   * full table and a river-block zoom. Undefined = region is inert.
   */
  onRiverTap?: (() => void) | undefined;
  riverZoomed?: boolean | undefined;
  /** Portrait: holding or the arrow keys read one discard at a time in the tray. */
  browser?: Pick<DiscardBrowser, 'river' | 'swallowClick'> | undefined;
  /** The tray can show them now. */
  browsable?: boolean | undefined;
  /**
   * Skip the projected draw target (and its tutorial anchor): the river
   * zoom hosts the draw control in the landscape hand rail / the
   * portrait tray (`DrawPill`) under the same `wall-draw-next` id.
   */
  wallHidden?: boolean | undefined;
  /** A landscape river zoom uses HandRail instead of the off-screen projected hand. */
  handHidden?: boolean | undefined;
}

const MIN_TOUCH = 44;
/** Read out, not shown. */
export const HIDDEN_TEXT: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
};
/** iOS selects text or opens a callout under a finger that rests. */
export const NO_LONG_PRESS_MENU: React.CSSProperties = {
  userSelect: 'none',
  WebkitUserSelect: 'none',
  WebkitTouchCallout: 'none',
};

/**
 * In perspective the beveled edges of neighboring tiles project onto one
 * another. Split those pixels at the midpoint between the tile centers.
 * Leave the full button in place for focus, measurement and drag sorting.
 * The slots are stable through hover lifts. Tiles in flight keep their own
 * bounds until they approach the destination row.
 */
export function handHitInset(
  box: ScreenRect,
  slot: ScreenRect,
  slots: readonly ScreenRect[],
): string {
  const x = slot.left + slot.width / 2;
  const y = slot.top + slot.height / 2;
  if (
    Math.abs(box.left + box.width / 2 - x) > slot.width / 4 ||
    Math.abs(box.top - slot.top) > slot.height / 2
  )
    return '';
  let left = 0;
  let right = 0;
  for (const other of slots) {
    if (Math.abs(other.top + other.height / 2 - y) > Math.min(slot.height, other.height) / 2)
      continue;
    const otherX = other.left + other.width / 2;
    const edge = (x + otherX) / 2;
    if (otherX < x) left = Math.max(left, edge - box.left);
    if (otherX > x) right = Math.max(right, box.left + box.width - edge);
  }
  if (left === 0 && right === 0) return '';
  return `0 ${right.toFixed(1)}px 0 ${left.toFixed(1)}px`;
}

interface AppliedRectStyle {
  display: 'none' | 'block';
  transform: string;
  width: string;
  height: string;
}

const appliedRectStyles = new WeakMap<HTMLElement, AppliedRectStyle>();

export function applyRect(
  el: HTMLElement | null,
  rect: ScreenRect | null,
  minH = MIN_TOUCH,
  minW = 0,
): ScreenRect | null {
  if (!el) return null;
  const prev = appliedRectStyles.get(el);
  if (!rect) {
    if (prev?.display !== 'none') {
      if (el.style.display !== 'none') el.style.display = 'none';
      appliedRectStyles.set(el, {
        display: 'none',
        transform: prev?.transform ?? '',
        width: prev?.width ?? '',
        height: prev?.height ?? '',
      });
    }
    return null;
  }
  const h = Math.max(minH, rect.height);
  const w = Math.max(minW, rect.width);
  const top = rect.top + rect.height - h;
  const left = rect.left - (w - rect.width) / 2;
  const transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
  const width = `${w.toFixed(1)}px`;
  const height = `${h.toFixed(1)}px`;
  if (
    prev &&
    prev.display === 'block' &&
    prev.transform === transform &&
    prev.width === width &&
    prev.height === height
  ) {
    return { left, top, width: w, height: h };
  }
  if (prev?.display !== 'block') {
    if (el.style.display !== 'block') el.style.display = 'block';
  }
  if (!prev || prev.transform !== transform) el.style.transform = transform;
  if (!prev || prev.width !== width) el.style.width = width;
  if (!prev || prev.height !== height) el.style.height = height;
  appliedRectStyles.set(el, { display: 'block', transform, width, height });
  return { left, top, width: w, height: h };
}

function rectStyle(r: ScreenRect | null) {
  return r
    ? { position: 'absolute' as const, left: r.left, top: r.top, width: r.width, height: r.height }
    : { position: 'absolute' as const, left: 0, top: 0, width: 0, height: 0 };
}

/**
 * One press on a hand tile. Armed on pointerdown; `active` once the
 * pointer has travelled `DRAG_START_PX`, from which point the click that
 * follows the release is swallowed so a drag never discards. `held` once a
 * finger has rested for `DRAG_HOLD_MS`: the tile lifts, and a release
 * without travel still taps it. `order` / `centres` are the
 * slots as they stood when the drag started — the set of slot positions
 * does not change while a tile is carried (same tile count), so the
 * pointer is resolved against a stable grid while the tiles re-flow.
 *
 * The move / up listeners live on `window`, not the button: every
 * reorder re-keys the buttons into the new display order, and moving a
 * node in the DOM releases its pointer capture (and would end a drag
 * after the first slot).
 */
interface DragState {
  id: number;
  pointerId: number;
  startX: number;
  startY: number;
  active: boolean;
  held: boolean;
  order: readonly number[];
  centres: Pt[];
  holdTimer: ReturnType<typeof setTimeout> | null;
  el: HTMLButtonElement;
  /** Detach the window listeners the press installed. */
  detach: () => void;
}

export const HitTargets = forwardRef<HitTargetsHandle, HitTargetsProps>(function HitTargets(
  {
    inert,
    hand,
    handSeed,
    hintTileId,
    drawnTileId,
    selectedTileId = null,
    canDiscard,
    onTileTap,
    onHover,
    sortMode,
    onSortModeChange,
    onReorder,
    onDrag,
    nextDrawTile,
    needsDraw,
    wallAnchor = false,
    onDraw,
    rects,
    onRiverTap,
    riverZoomed = false,
    browser,
    browsable = false,
    wallHidden = false,
    handHidden = false,
  },
  ref,
) {
  const { m, locale } = useI18n();
  const browseHintId = useId();
  const rootEl = useRef<HTMLDivElement | null>(null);
  const tileEls = useRef(new Map<number, HTMLButtonElement>());
  const settledRects = useRef(new Map<number, ScreenRect>());
  const wallEl = useRef<HTMLButtonElement | null>(null);
  const focusDraw = useRef(false);
  const drag = useRef<DragState | null>(null);
  const suppressClick = useRef(false);
  // Latest props for the pointer handlers (bound once per render is
  // fine, but the drag reads them across many events).
  const live = useRef({
    hand,
    drawnTileId,
    onTileTap,
    sortMode,
    onSortModeChange,
    onReorder,
    onDrag,
    onHover,
  });
  live.current = {
    hand,
    drawnTileId,
    onTileTap,
    sortMode,
    onSortModeChange,
    onReorder,
    onDrag,
    onHover,
  };
  useImperativeHandle(
    ref,
    () => ({
      focusNextDraw() {
        focusDraw.current = true;
      },
      setTileRect(id, rect, settled, slots) {
        // Tiles project ≥ 44 px wide on every preset but the narrowest
        // phones' (`heldRowFit`), where the floor lets neighbours overlap
        // by a few px; `handHitInset` shares those out.
        // Keep the hit-target covering the settled bottom edge while
        // lifted vertically so hovering near the bottom edge cannot
        // bounce between lifted and settled rects in a hover loop.
        const stableRect =
          rect && settled && Math.abs(rect.left - settled.left) < 4 && settled.top >= rect.top
            ? {
                ...rect,
                height: Math.max(rect.height, settled.top + settled.height - rect.top),
              }
            : rect;
        const el = tileEls.current.get(id);
        const box = applyRect(el ?? null, stableRect, MIN_TOUCH, MIN_TOUCH);
        if (el && box) {
          // Only inset the pointer surface. A clip-path on the button would
          // cut off its focus ring at every shared edge.
          const inset = settled && slots ? handHitInset(box, settled, slots) : '';
          if (el.style.getPropertyValue('--mj-hit-inset') !== inset) {
            el.style.setProperty('--mj-hit-inset', inset);
          }
          if (focusDraw.current && id === live.current.drawnTileId) {
            focusDraw.current = false;
            // Don't steal focus if the player moved on while waiting for the server.
            if (document.activeElement === document.body) el.focus({ preventScroll: true });
          }
        }
        const s = settled ?? rect;
        if (s) settledRects.current.set(id, s);
        else settledRects.current.delete(id);
      },
      setWallRect(rect) {
        applyRect(wallEl.current, rect, 0);
      },
    }),
    [],
  );

  /** Pointer position in canvas CSS px (the space the rects live in). */
  const toLocal = useCallback((clientX: number, clientY: number): Pt => {
    const r = rootEl.current?.getBoundingClientRect();
    return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0) };
  }, []);

  /** Slots of the current hand from their settled rects, display order (excluding the fixed drawn tile). */
  const currentSlots = useCallback(() => {
    const entries: { id: number; rect: ScreenRect }[] = [];
    for (const t of live.current.hand) {
      const id = tileId(t);
      if (id === live.current.drawnTileId) continue;
      const rect = settledRects.current.get(id);
      if (rect) entries.push({ id, rect });
    }
    return slotsFromRects(entries);
  }, []);

  const endDrag = useCallback(() => {
    const d = drag.current;
    if (!d) return;
    if (d.holdTimer !== null) clearTimeout(d.holdTimer);
    drag.current = null;
    d.detach();
    d.el.style.cursor = '';
    try {
      if (d.el.hasPointerCapture(d.pointerId)) d.el.releasePointerCapture(d.pointerId);
    } catch {
      // Capture already gone (pointercancel / element detached).
    }
    if (d.active || d.held) live.current.onDrag(null, 0, 0);
  }, []);

  /** Turn the press into a drag. */
  const activate = useCallback(
    (d: DragState) => {
      d.active = true;
      suppressClick.current = true;
      if (d.holdTimer !== null) {
        clearTimeout(d.holdTimer);
        d.holdTimer = null;
      }
      const slots = currentSlots();
      d.order = slots.order;
      d.centres = slots.centres;
      d.el.style.cursor = 'grabbing';
    },
    [currentSlots],
  );

  const carry = useCallback((d: DragState, p: Pt) => {
    live.current.onDrag(d.id, p.x, p.y);
    const from = d.order.indexOf(d.id);
    const to = nearestSlotIndex(d.centres, p);
    if (from < 0 || to < 0 || to === from) return;
    const next = moveIndex(d.order, from, to);
    if (next !== d.order) {
      d.order = next;
      if (live.current.sortMode !== 'manual') live.current.onSortModeChange('manual');
      live.current.onReorder(next);
    }
  }, []);

  // Canonical hand composition (order-invariant so drag reorders don't cancel
  // themselves, while draws/discards/claims/gangs/new hands do).
  const handCompositionKey = useMemo(() => {
    const ids = hand.map((t) => tileId(t)).sort((a, b) => a - b);
    return `${drawnTileId ?? ''}:${ids.join(',')}`;
  }, [hand, drawnTileId]);

  // Cancel any active drag when the hand composition or hand seed changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: handCompositionKey and handSeed trigger drag cancellation on hand changes
  useEffect(() => {
    endDrag();
  }, [handCompositionKey, handSeed, endDrag]);
  useEffect(() => {
    if (inert) {
      endDrag();
      suppressClick.current = false;
      live.current.onHover(null);
    }
  }, [inert, endDrag]);
  useEffect(() => {
    if (!canDiscard) live.current.onHover(null);
  }, [canDiscard]);
  useEffect(() => endDrag, [endDrag]);
  useEffect(() => {
    if (inert || (!needsDraw && drawnTileId === null)) focusDraw.current = false;
  }, [inert, needsDraw, drawnTileId]);

  const onTilePointerDown = (e: React.PointerEvent<HTMLButtonElement>, t: MTile) => {
    if (inert) return;
    const id = tileId(t);
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    live.current.onHover(null);
    if (drag.current) endDrag();
    suppressClick.current = false;
    // The drawn tile has a fixed slot. A tap discards it, a drag cancels.
    const movable = live.current.hand.length > 1 && id !== live.current.drawnTileId;
    const el = e.currentTarget;
    const p = toLocal(e.clientX, e.clientY);
    const onMove = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d || ev.pointerId !== d.pointerId) return;
      const q = toLocal(ev.clientX, ev.clientY);
      if (!d.active) {
        if (!exceedsDragThreshold(q.x - d.startX, q.y - d.startY)) return;
        if (!movable) {
          suppressClick.current = true;
          endDrag();
          return;
        }
        activate(d);
      }
      carry(d, q);
    };
    const onEnd = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d || ev.pointerId !== d.pointerId) return;
      if (ev.type === 'pointercancel') live.current.onHover(null);
      endDrag();
      // A phone sends no click after a long press, so a finger that rested on
      // the tile taps it here; a click that does follow is dropped.
      if (ev.type === 'pointerup' && d.held && !d.active) {
        suppressClick.current = true;
        live.current.onTileTap(t);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    const d: DragState = {
      id,
      pointerId: e.pointerId,
      startX: p.x,
      startY: p.y,
      active: false,
      held: false,
      order: [],
      centres: [],
      holdTimer: null,
      el,
      detach: () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onEnd);
        window.removeEventListener('pointercancel', onEnd);
      },
    };
    drag.current = d;
    try {
      // Keeps a mouse drag alive past the window's edge; the drag itself
      // does not depend on it (see `DragState`).
      el.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic events carry no active pointer.
    }
    if (e.pointerType === 'touch') {
      d.holdTimer = setTimeout(() => {
        d.holdTimer = null;
        d.held = true;
        if (movable) live.current.onDrag(d.id, d.startX, d.startY);
      }, DRAG_HOLD_MS);
    }
  };
  const onTileClick = (e: React.MouseEvent<HTMLButtonElement>, t: MTile) => {
    live.current.onHover(null);
    if (suppressClick.current) {
      suppressClick.current = false;
      // Only swallow pointer-generated clicks (detail > 0); keyboard Enter/Space
      // activation has detail === 0 and must never be swallowed by a prior
      // off-button drag release or touch long-press.
      if (e.detail > 0) return;
    }
    onTileTap(t);
  };
  /** Keyboard fallback: Alt / Shift + Arrow moves the focused tile one slot. */
  const onTileKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, id: number) => {
    if (e.key === 'Enter' || e.key === ' ') {
      // Holding Enter to draw must not immediately discard the focused tile.
      if (e.repeat) e.preventDefault();
      suppressClick.current = false;
      return;
    }
    if (!(e.altKey || e.shiftKey)) return;
    const key = e.key;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'ArrowUp' && key !== 'ArrowDown')
      return;
    if (id === live.current.drawnTileId) return;
    const slots = currentSlots();
    const from = slots.order.indexOf(id);
    const to = keyboardMoveIndex(slots.centres, from, key);
    e.preventDefault();
    if (to === null) return;
    if (live.current.sortMode !== 'manual') live.current.onSortModeChange('manual');
    live.current.onReorder(moveIndex(slots.order, from, to));
  };

  const tap = rects.riverTap ?? rects.river;

  return (
    <div
      ref={rootEl}
      inert={inert}
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
    >
      {/* Tutorial anchors (measured by the registry). */}
      <TutorialTarget id="own-hand" style={rectStyle(rects.ownHand)}>
        <div style={{ width: '100%', height: '100%' }} />
      </TutorialTarget>
      {rects.river && tap ? (
        <TutorialTarget id="shared-discards" style={rectStyle(rects.river)}>
          {onRiverTap ? (
            <button
              type="button"
              data-testid="shared-discards-region"
              aria-label={riverZoomed ? m.showFullTable : m.zoomDiscards}
              aria-pressed={riverZoomed}
              aria-describedby={browsable ? browseHintId : undefined}
              aria-keyshortcuts={browsable ? 'ArrowLeft ArrowRight Home End' : undefined}
              {...browser?.river}
              onClick={(e) => {
                if (!browser?.swallowClick(e)) onRiverTap();
              }}
              className="mj-hit"
              style={{
                display: 'block',
                // The lesson target around it stays the square inside the walls.
                position: 'absolute',
                left: tap.left - rects.river.left,
                top: tap.top - rects.river.top,
                width: tap.width,
                height: tap.height,
                padding: 0,
                margin: 0,
                border: 0,
                background: 'transparent',
                cursor: 'zoom-in',
                pointerEvents: 'auto',
                // A slide reads the discards, two fingers still zoom the page.
                touchAction: browser ? 'pinch-zoom' : 'manipulation',
                WebkitTapHighlightColor: 'transparent',
                ...(browser ? NO_LONG_PRESS_MENU : null),
              }}
            />
          ) : (
            <div data-testid="shared-discards-region" style={{ width: '100%', height: '100%' }} />
          )}
          {onRiverTap && browsable ? (
            <span id={browseHintId} style={HIDDEN_TEXT}>
              {m.browseDiscards}
            </span>
          ) : null}
        </TutorialTarget>
      ) : null}
      {(needsDraw || wallAnchor) && nextDrawTile && !wallHidden ? (
        <TutorialTarget id="wall-draw" style={rectStyle(rects.wallDraw)}>
          <div style={{ width: '100%', height: '100%' }} />
        </TutorialTarget>
      ) : null}

      {hand.map((t) => {
        const id = tileId(t);
        const hinted = hintTileId === id;
        const selected = selectedTileId === id;
        return (
          <button
            key={id}
            type="button"
            ref={(el) => {
              if (el) tileEls.current.set(id, el);
              else tileEls.current.delete(id);
            }}
            data-testid="own-hand-tile"
            disabled={handHidden}
            data-tile-id={id}
            aria-pressed={selected || undefined}
            aria-label={m.handTile(tileName(t, locale), {
              drawn: id === drawnTileId,
              selected,
              canDiscard,
              canReorder: id !== drawnTileId,
            })}
            aria-keyshortcuts={id === drawnTileId ? undefined : 'Shift+ArrowLeft Shift+ArrowRight'}
            className="mj-hit mj-hand-hit"
            onClick={(e) => onTileClick(e, t)}
            onPointerDown={(e) => onTilePointerDown(e, t)}
            onContextMenu={(e) => {
              if (drag.current) e.preventDefault();
            }}
            onKeyDown={(e) => onTileKeyDown(e, id)}
            onPointerEnter={(e) => {
              if (e.pointerType !== 'touch' && !drag.current?.active && canDiscard) onHover(id);
            }}
            onPointerLeave={() => {
              if (!drag.current?.active) onHover(null);
            }}
            onPointerCancel={() => onHover(null)}
            onFocus={() => onHover(id)}
            onBlur={() => onHover(null)}
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              display: 'none',
              padding: 0,
              margin: 0,
              border: 0,
              background: 'transparent',
              // Preserve live projection for the return animation, while keeping
              // the offscreen buttons out of the tab order and accessibility tree.
              visibility: handHidden ? 'hidden' : undefined,
              cursor: canDiscard ? 'pointer' : 'default',
              pointerEvents: 'none',
              borderRadius: 6,
              // The table never scrolls under a hand tile: claim the
              // gesture outright so a touch drag reorders instead of
              // panning, and no long-press callout / text selection.
              touchAction: 'none',
              userSelect: 'none',
              WebkitUserSelect: 'none',
              WebkitTouchCallout: 'none',
              WebkitTapHighlightColor: 'transparent',
            }}
          >
            {hinted ? (
              // Zero-visual marker: the hint itself is scene geometry
              // (`TableScene.hintFrame`, aligned to the tile's pose by
              // construction); this span only keeps the shared testid
              // the classic shell's `HandTile` exposes.
              <span
                data-testid="hand-tile-recommended"
                aria-hidden="true"
                style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
              />
            ) : null}
          </button>
        );
      })}

      {needsDraw && nextDrawTile && !wallHidden ? (
        <button
          type="button"
          ref={wallEl}
          data-testid="wall-draw-next"
          aria-label={m.drawNextTile}
          className="mj-hit"
          onClick={onDraw}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            display: 'none',
            padding: 0,
            border: 0,
            background: 'transparent',
            cursor: 'pointer',
            pointerEvents: 'auto',
            borderRadius: 6,
          }}
        />
      ) : null}
    </div>
  );
});
