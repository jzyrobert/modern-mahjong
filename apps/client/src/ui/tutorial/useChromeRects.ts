import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import {
  chromeSignature,
  collectChromeRects,
  collectKeepOutRects,
  collectSeatBadgeRects,
  handTilesInPlace,
  hasRunningChromeAnimation,
} from './chromeRects';
import type { HaloRect } from './placement';
import type { TargetRect } from './TargetRegistry';
import type { TutorialTargetId } from './types';

/** How often the DOM is re-read for chrome while a step is active. A
 *  few hundred `getBoundingClientRect` calls every 400 ms is far below
 *  a frame's budget, and the signature check means the overlay only
 *  re-renders when something actually moved. */
const RESCAN_MS = 400;

const EMPTY: HaloRect[] = [];
/** Scans counted before the counter stops (only "at least three" matters). */
export const SCANS_TRACKED = 3;

/**
 * Advance the per-step settled-scan counter. Running finite CSS entrance
 * animations (e.g. `.mj-hud-fade` after a lesson restart) or hand tiles
 * still in flight reset the count to 0; any change in chrome/keep-out/badge
 * geometry resets the count to 1 so the overlay requires consecutive
 * stable scans before revealing the card.
 */
export function nextChromeScanCount({
  prevCount,
  moved,
  animating,
  handInPlace,
}: {
  prevCount: number;
  moved: boolean;
  animating: boolean;
  handInPlace: boolean;
}): number {
  if (animating || !handInPlace) return 0;
  if (moved) return 1;
  return prevCount < SCANS_TRACKED ? prevCount + 1 : prevCount;
}

interface Options {
  active: boolean;
  targetId: TutorialTargetId | null;
  /** Re-scan immediately when the step changes. */
  stepKey: string;
  viewport: { width: number; height: number };
  /** Re-scan when the target settles somewhere new. */
  settledRect: TargetRect | null;
  /** Focused band of the target (see `collectChromeRects.focusBand`);
   *  `null` when the whole target is spotlit. */
  focusBand?: HaloRect | null;
  /** DOM node the overlay is positioned in (its client rect is the origin). */
  originNode: () => { getBoundingClientRect(): { left: number; top: number } } | null;
}

export interface ChromeScan {
  /** Chrome rects for `placeCaption`'s `avoid` list. */
  chrome: HaloRect[];
  /** Page elements a centred card keeps off (see `collectKeepOutRects`). */
  keepOuts: HaloRect[];
  /** The opponents' seat badges (see `collectSeatBadgeRects`). */
  badges: HaloRect[];
  /** Consecutive stable scans completed for the current step. A card
   *  that waits for `SCANS_TRACKED` has seen the page hold still after
   *  any mount-time or post-restart churn and HUD entrance animations. */
  scans: number;
  /** The last scan found every hand tile inside the hand row (see
   *  `handTilesInPlace`); `true` off web. */
  handInPlace: boolean;
}

/**
 * Chrome rects for `placeCaption`'s `avoid` list, plus the page's
 * keep-out elements. Web only — native shells return empty lists (the
 * registry's other targets still feed the avoid list there via
 * `TargetRegistryApi.readAll`).
 */
export function useChromeRects({
  active,
  targetId,
  stepKey,
  viewport,
  settledRect,
  focusBand = null,
  originNode,
}: Options): ChromeScan {
  const [rects, setRects] = useState<HaloRect[]>(EMPTY);
  const [keepOuts, setKeepOuts] = useState<HaloRect[]>(EMPTY);
  const [badges, setBadges] = useState<HaloRect[]>(EMPTY);
  // Keyed on `stepKey` so Render 1 of a new step or restarted lesson
  // synchronously reports `scans = 0` before effects run.
  const [scanState, setScanState] = useState<{ key: string; count: number }>({
    key: stepKey,
    count: 0,
  });
  const scans = scanState.key === stepKey ? scanState.count : 0;
  const [handInPlace, setHandInPlace] = useState(true);
  const sigRef = useRef('');
  const keepSigRef = useRef('');
  const badgeSigRef = useRef('');
  const stableCountRef = useRef<{ key: string; count: number }>({ key: stepKey, count: 0 });
  const originRef = useRef(originNode);
  originRef.current = originNode;
  const bandRef = useRef(focusBand);
  bandRef.current = focusBand;
  // Latest scan closure, so a settle / focusBand change can force an
  // immediate re-read without tearing down the interval.
  const scanRef = useRef<(...reason: unknown[]) => void>(() => {});

  useEffect(() => {
    const canScan = Platform.OS === 'web' && typeof document !== 'undefined';
    if (!active || !canScan) {
      scanRef.current = () => {};
      if (sigRef.current !== '') {
        sigRef.current = '';
        setRects(EMPTY);
      }
      if (keepSigRef.current !== '') {
        keepSigRef.current = '';
        setKeepOuts(EMPTY);
      }
      if (badgeSigRef.current !== '') {
        badgeSigRef.current = '';
        setBadges(EMPTY);
      }
      return;
    }
    let disposed = false;
    let raf = 0;
    let id: ReturnType<typeof setInterval> | null = null;
    let soon: ReturnType<typeof setTimeout> | null = null;
    let afterHud: ReturnType<typeof setTimeout> | null = null;
    const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
    stableCountRef.current = { key: stepKey, count: 0 };
    setScanState((prev) =>
      prev.key === stepKey && prev.count === 0 ? prev : { key: stepKey, count: 0 },
    );
    const clearPolling = () => {
      if (id !== null) {
        clearInterval(id);
        id = null;
      }
    };
    const clearOneShots = () => {
      if (soon !== null) {
        clearTimeout(soon);
        soon = null;
      }
      if (afterHud !== null) {
        clearTimeout(afterHud);
        afterHud = null;
      }
    };
    const ensurePolling = () => {
      if (disposed || isHidden() || id !== null) return;
      id = setInterval(() => {
        if (!isHidden()) scan();
      }, RESCAN_MS);
    };
    const scheduleFrame = () => {
      if (disposed || raf !== 0 || isHidden()) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!disposed && !isHidden()) scan();
      });
    };
    const scan = () => {
      if (disposed || isHidden()) return;
      const o = originRef.current()?.getBoundingClientRect();
      const next = collectChromeRects({
        doc: document,
        origin: { x: o?.left ?? 0, y: o?.top ?? 0 },
        viewport,
        activeTargetId: targetId,
        focusBand: bandRef.current,
      });
      const sig = chromeSignature(next);
      const chromeMoved = sig !== sigRef.current;
      if (chromeMoved) {
        sigRef.current = sig;
        setRects(next);
      }
      const keep = collectKeepOutRects(document, { x: o?.left ?? 0, y: o?.top ?? 0 });
      const keepSig = chromeSignature(keep);
      const keepMoved = keepSig !== keepSigRef.current;
      if (keepMoved) {
        keepSigRef.current = keepSig;
        setKeepOuts(keep);
      }
      const seats = collectSeatBadgeRects(document, { x: o?.left ?? 0, y: o?.top ?? 0 });
      const seatSig = chromeSignature(seats);
      const seatsMoved = seatSig !== badgeSigRef.current;
      if (seatsMoved) {
        badgeSigRef.current = seatSig;
        setBadges(seats);
      }
      const inPlace = handTilesInPlace(document);
      setHandInPlace(inPlace);
      const animating = hasRunningChromeAnimation(document);
      const prevCount = stableCountRef.current.key === stepKey ? stableCountRef.current.count : 0;
      const nextCount = nextChromeScanCount({
        prevCount,
        moved: chromeMoved || keepMoved || seatsMoved,
        animating,
        handInPlace: inPlace,
      });
      stableCountRef.current = { key: stepKey, count: nextCount };
      setScanState((prev) =>
        prev.key === stepKey && prev.count === nextCount
          ? prev
          : { key: stepKey, count: nextCount },
      );
      if (inPlace && nextCount >= SCANS_TRACKED) {
        clearPolling();
      } else {
        ensurePolling();
        if (nextCount < SCANS_TRACKED) scheduleFrame();
      }
    };
    scanRef.current = scan;
    const armOneShots = () => {
      if (disposed || isHidden()) return;
      if (soon === null) {
        soon = setTimeout(() => {
          soon = null;
          scan();
        }, 120);
      }
      if (afterHud === null) {
        afterHud = setTimeout(() => {
          afterHud = null;
          scan();
        }, 240);
      }
    };
    const onVisibilityChange = () => {
      if (isHidden()) {
        if (raf !== 0) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
        clearOneShots();
        clearPolling();
      } else {
        scan();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    if (!isHidden()) {
      scan();
      // Follow-up scans past the 200 ms `.mj-hud-fade` window ensure any
      // late-starting entrance animation or route/hand transition is picked
      // up promptly rather than waiting for `RESCAN_MS`.
      armOneShots();
    }
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (raf !== 0) cancelAnimationFrame(raf);
      clearOneShots();
      clearPolling();
    };
  }, [active, targetId, stepKey, viewport]);

  useEffect(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    scanRef.current(settledRect, focusBand);
  }, [settledRect, focusBand]);

  return useMemo(
    () => ({ chrome: rects, keepOuts, badges, scans, handInPlace }),
    [rects, keepOuts, badges, scans, handInPlace],
  );
}
