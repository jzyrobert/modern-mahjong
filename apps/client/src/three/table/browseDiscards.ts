import { type Tile as MTile, type Seat, tileId } from '@mahjong/game-logic';
import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';
import { isDialogOpen } from '../../ui/useDismissLayer';
import type { ScreenRect } from './picking';

/** A finger that rests this long reads the discard under it. A shorter touch is a tap. */
export const BROWSE_HOLD_MS = 400;
/** Moving farther than this, CSS px, reads at once. A tap may drift by less. */
export const BROWSE_SLOP_PX = 12;
/** How far a finger may be from a discard and still read it. */
export const BROWSE_REACH_PX = 24;
/** A neighbour takes over once the finger is this far off the discard shown. */
const BROWSE_STICK_PX = 2;
/** Sliding up from the tray's tile goes back one discard for each of these. */
export const BROWSE_STEP_PX = 14;
/** The slide's far end stays this far from the top of the screen. */
const BROWSE_TOP_PX = 48;

/** The step from a finger with `room` px over it: shorter if the oldest is out of reach. */
export function browseStep(room: number, count: number): number {
  return Math.min(BROWSE_STEP_PX, Math.max(1, (room - BROWSE_TOP_PX) / Math.max(1, count)));
}

/** A discard's printed face on the screen. */
export interface DiscardBox {
  id: number;
  rect: ScreenRect;
}

function distanceTo(r: ScreenRect, x: number, y: number): number {
  const dx = Math.max(r.left - x, 0, x - r.left - r.width);
  const dy = Math.max(r.top - y, 0, y - r.top - r.height);
  return Math.hypot(dx, dy);
}

/**
 * The discard at a point: the nearest one in reach, by its middle where two
 * overlap. The one shown now stays while the point is at its edge, and while no
 * other is in reach.
 */
export function discardAt(
  boxes: readonly DiscardBox[],
  x: number,
  y: number,
  shown: number | null,
): number | null {
  let best: number | null = shown;
  let bestDistance = Number.POSITIVE_INFINITY;
  let bestMiddle = Number.POSITIVE_INFINITY;
  for (const { id, rect } of boxes) {
    const distance = distanceTo(rect, x, y);
    if (id === shown && distance <= BROWSE_STICK_PX) return id;
    if (distance > BROWSE_REACH_PX) continue;
    const middle = Math.hypot(rect.left + rect.width / 2 - x, rect.top + rect.height / 2 - y);
    if (distance < bestDistance || (distance === bestDistance && middle < bestMiddle)) {
      best = id;
      bestDistance = distance;
      bestMiddle = middle;
    }
  }
  return best;
}

/** The discard a key leads to, from index `at` (-1: none chosen, so the newest is showing). */
export function discardForKey(key: string, at: number, count: number): number | null {
  const last = count - 1;
  if (last < 0) return null;
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowUp':
      return Math.max(0, (at < 0 ? last : at) - 1);
    case 'ArrowRight':
    case 'ArrowDown':
      return Math.min(last, (at < 0 ? last : at) + 1);
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}

type Discard = { tile: MTile; from: Seat };
type Source = 'river' | 'tray';

interface Press {
  source: Source;
  pointerId: number;
  /** Down at, page px and event time. */
  x: number;
  y: number;
  at: number;
  /** The surface's corner on the page, read once a press. */
  left: number;
  top: number;
  lastX: number;
  lastY: number;
  timer: ReturnType<typeof setTimeout>;
  phase: 'waiting' | 'reading' | 'over';
  moved: boolean;
}

export interface BrowsePointerHandlers {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp: (e: PointerEvent<HTMLElement>) => void;
  onPointerCancel: (e: PointerEvent<HTMLElement>) => void;
  onLostPointerCapture: (e: PointerEvent<HTMLElement>) => void;
  onContextMenu: (e: { preventDefault(): void }) => void;
}

export interface DiscardBrowser {
  /** The discard being read, or null while the newest is on show. */
  discard: Discard | null;
  /** It was reached with the keyboard: say it. */
  spoken: boolean;
  river: BrowsePointerHandlers & {
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
    onBlur: () => void;
  };
  tray: BrowsePointerHandlers;
  /** Whether a click is only the end of a hold or a slide. Asking uses it up. */
  swallowClick: (e: { detail: number }) => boolean;
}

/**
 * Reading any unclaimed discard in the tray: hold and slide over the rivers,
 * slide up from the tray's own tile, or use the arrow keys on the river button.
 * It lasts as long as the press, the button's focus and `discardsKey` do.
 */
export function useDiscardBrowser(input: {
  enabled: boolean;
  /** Oldest first. A claimed discard has left it. */
  order: readonly Discard[];
  /** Names the hand and its discards. A new value ends the reading. */
  discardsKey: string;
  /** The element that `boxes` are measured from. */
  surface: RefObject<HTMLElement | null>;
  /** The faces as they are now. Asked for only while a finger reads the rivers. */
  boxes: () => readonly DiscardBox[];
}): DiscardBrowser {
  const { enabled, order, discardsKey } = input;
  const [chosen, setChosen] = useState<{ id: number; spoken: boolean; key: string } | null>(null);
  // Compared here as well as cleared below, so no render shows a stale one.
  const current = enabled && chosen?.key === discardsKey ? chosen : null;
  const discard = current ? (order.find((d) => tileId(d.tile) === current.id) ?? null) : null;
  const id = discard ? tileId(discard.tile) : null;
  const live = useRef({ ...input, id });
  live.current = { ...input, id };
  const press = useRef<Press | null>(null);
  const swallow = useRef(false);

  const show = (next: number, spoken: boolean) => {
    if (live.current.id === next) return;
    live.current.id = next;
    setChosen({ id: next, spoken, key: live.current.discardsKey });
  };
  const stop = () => {
    live.current.id = null;
    setChosen(null);
  };
  const drop = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: other discards or a covered tray end it
  useEffect(() => {
    setChosen(null);
    // A hold that has not read yet goes on to read the new discards.
    const p = press.current;
    if (p && (p.phase === 'reading' || !enabled)) p.phase = 'over';
  }, [enabled, discardsKey]);
  useEffect(
    () => () => {
      if (press.current) clearTimeout(press.current.timer);
      press.current = null;
    },
    [],
  );

  const track = (p: Press) => {
    const { boxes, order: discards, id: now } = live.current;
    if (p.source === 'river') {
      const next = discardAt(boxes(), p.lastX - p.left, p.lastY - p.top, now);
      if (next !== null) show(next, false);
    } else {
      const step = browseStep(p.y - p.top, discards.length);
      const back = Math.max(0, Math.trunc((p.y - p.lastY) / step));
      const next = discards[Math.max(0, discards.length - 1 - back)];
      if (next) show(tileId(next.tile), false);
    }
  };
  const read = (p: Press) => {
    if (press.current !== p || p.phase !== 'waiting' || !live.current.enabled) return;
    p.phase = 'reading';
    track(p);
  };
  const lost = (e: PointerEvent<HTMLElement>) => {
    if (press.current?.pointerId !== e.pointerId) return;
    swallow.current = true;
    drop();
    stop();
  };

  const pointer = (source: Source): BrowsePointerHandlers => ({
    onPointerDown: (e) => {
      const before = press.current;
      drop();
      if (before?.phase === 'reading') stop();
      // A second finger is a pinch.
      swallow.current = !e.isPrimary && before !== null;
      if (!e.isPrimary || e.button !== 0 || !live.current.enabled) return;
      try {
        // From the start, so that a release outside is heard. A finger on a child
        // would otherwise be captured by the child.
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // The pointer has gone already.
      }
      const corner = live.current.surface.current?.getBoundingClientRect();
      const p: Press = {
        source,
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        at: e.timeStamp,
        left: corner?.left ?? 0,
        top: corner?.top ?? 0,
        lastX: e.clientX,
        lastY: e.clientY,
        timer: setTimeout(() => read(p), BROWSE_HOLD_MS),
        phase: 'waiting',
        moved: false,
      };
      press.current = p;
    },
    onPointerMove: (e) => {
      const p = press.current;
      if (p?.pointerId !== e.pointerId) return;
      // Its release was never heard.
      if (e.pointerType === 'mouse' && e.buttons === 0) return lost(e);
      p.lastX = e.clientX;
      p.lastY = e.clientY;
      p.moved ||= Math.hypot(e.clientX - p.x, e.clientY - p.y) > BROWSE_SLOP_PX;
      if (p.phase === 'reading') track(p);
      else if (p.moved) read(p);
    },
    onPointerUp: (e) => {
      const p = press.current;
      if (p?.pointerId !== e.pointerId) return;
      // On a busy page the timer can run before a quick tap's end is handled.
      const drift = Math.hypot(e.clientX - p.x, e.clientY - p.y);
      swallow.current = p.moved || drift > BROWSE_SLOP_PX || e.timeStamp - p.at >= BROWSE_HOLD_MS;
      drop();
      stop();
    },
    onPointerCancel: lost,
    // It bubbles: a child's loss to this element is not the end of the press.
    onLostPointerCapture: (e) => {
      if (e.target === e.currentTarget) lost(e);
    },
    // Android opens a menu on a long press.
    onContextMenu: (e) => {
      if (press.current) e.preventDefault();
    },
  });

  return {
    discard,
    spoken: current?.spoken === true,
    river: {
      ...pointer('river'),
      onKeyDown: (e) => {
        const { enabled: on, order: discards, id: now } = live.current;
        if (!on || press.current?.phase === 'reading') return;
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        if (e.key === 'Escape') {
          if (now === null || isDialogOpen()) return;
          stop();
        } else {
          const at = discards.findIndex((d) => tileId(d.tile) === now);
          const next = discardForKey(e.key, at, discards.length);
          if (next === null) return;
          show(tileId(discards[next]!.tile), true);
        }
        e.preventDefault();
        e.stopPropagation();
      },
      onBlur: () => {
        if (press.current?.phase === 'reading') press.current.phase = 'over';
        if (live.current.id !== null) stop();
      },
    },
    tray: pointer('tray'),
    // A key or a screen reader clicks with a `detail` of 0.
    swallowClick: (e) => {
      const only = swallow.current && e.detail !== 0;
      swallow.current = false;
      return only;
    },
  };
}
