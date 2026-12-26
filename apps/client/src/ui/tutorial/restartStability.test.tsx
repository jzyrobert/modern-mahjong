// @vitest-environment jsdom
import { type ReactNode, act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TargetRect } from './TargetRegistry';
import { bodyCap, chooseFrame, fitBody } from './bodyCap';
import { TARGET_ATTR } from './chromeRects';
import { type HaloRect, centredRoom, placeCaption } from './placement';
import { type TutorialSessionRef, nextTutorialSessionId } from './session';
import { SCANS_TRACKED, nextChromeScanCount, useChromeRects } from './useChromeRects';
import { useSettledRect } from './useTargetTracking';

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

async function mountRoot(container: Element): Promise<DomRoot> {
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (el: Element) => DomRoot;
  };
  return createRoot(container);
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
}));

describe('nextTutorialSessionId', () => {
  it('increments on lesson start and on every restart (including from step 0 or missed)', () => {
    const ref: TutorialSessionRef = { prev: null, id: 0 };
    const step0 = { lessonId: 'scoring-intro', stepIndex: 0 };
    expect(nextTutorialSessionId(ref, step0)).toBe(1);
    // Same active reference across normal re-renders never bumps the session.
    expect(nextTutorialSessionId(ref, step0)).toBe(1);

    // Advancing within the same lesson keeps the same session.
    const step1 = { lessonId: 'scoring-intro', stepIndex: 1 };
    expect(nextTutorialSessionId(ref, step1)).toBe(1);

    // Marking a claim as missed does not bump the session (even on step 0).
    const missed = { lessonId: 'scoring-intro', stepIndex: 0, missed: true };
    expect(nextTutorialSessionId(ref, missed)).toBe(1);

    // Restarting the same lesson writes a fresh step-0 object and bumps the session.
    const restarted = { lessonId: 'scoring-intro', stepIndex: 0 };
    expect(nextTutorialSessionId(ref, restarted)).toBe(2);

    // Restarting again while already on step 0 still bumps the session.
    const restartedAgain = { lessonId: 'scoring-intro', stepIndex: 0 };
    expect(nextTutorialSessionId(ref, restartedAgain)).toBe(3);

    // Dismissing does not bump; launching the next lesson does.
    expect(nextTutorialSessionId(ref, null)).toBe(3);
    expect(nextTutorialSessionId(ref, { lessonId: 'yaku-gallery', stepIndex: 0 })).toBe(4);
  });
});

describe('nextChromeScanCount', () => {
  it('holds at 0 while HUD entrance animations or hand flights are active and resets to 1 on motion', () => {
    expect(
      nextChromeScanCount({ prevCount: 2, moved: false, animating: true, handInPlace: true }),
    ).toBe(0);
    expect(
      nextChromeScanCount({ prevCount: 2, moved: false, animating: false, handInPlace: false }),
    ).toBe(0);
    expect(
      nextChromeScanCount({ prevCount: 2, moved: true, animating: false, handInPlace: true }),
    ).toBe(1);
    expect(
      nextChromeScanCount({ prevCount: 1, moved: false, animating: false, handInPlace: true }),
    ).toBe(2);
    expect(
      nextChromeScanCount({ prevCount: 2, moved: false, animating: false, handInPlace: true }),
    ).toBe(SCANS_TRACKED);
    expect(
      nextChromeScanCount({
        prevCount: SCANS_TRACKED,
        moved: false,
        animating: false,
        handInPlace: true,
      }),
    ).toBe(SCANS_TRACKED);
  });
});

describe('useSettledRect', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    host.remove();
  });

  it('snaps synchronously on Render 1 when stepKey changes so stale rects never leak across steps', async () => {
    const seenOnRender: Array<{ stepKey: string; rect: TargetRect | null }> = [];
    function Probe({ rect, stepKey }: { rect: TargetRect | null; stepKey: string }) {
      const settled = useSettledRect(rect, stepKey, 140);
      seenOnRender.push({ stepKey, rect: settled });
      return null;
    }

    const oldRect: TargetRect = { x: 10, y: 200, w: 340, h: 180 };
    const newRect: TargetRect = { x: 20, y: 420, w: 320, h: 120 };
    const root = await mountRoot(host);
    act(() => {
      root.render(<Probe rect={oldRect} stepKey="basics:step1:1" />);
    });
    seenOnRender.length = 0;

    act(() => {
      root.render(<Probe rect={newRect} stepKey="basics:step0:0" />);
    });
    // The very first render of the new stepKey must already observe `newRect`,
    // never `oldRect`.
    expect(seenOnRender[0]).toEqual({ stepKey: 'basics:step0:0', rect: newRect });

    act(() => {
      root.unmount();
    });
  });
});

describe('useChromeRects post-restart stability', () => {
  let host: HTMLDivElement;
  let rafQueue: FrameRequestCallback[];
  let nextRafId: number;

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
    rafQueue = [];
    nextRafId = 1;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return nextRafId++;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  function flushRaf() {
    const batch = rafQueue.splice(0, rafQueue.length);
    for (const cb of batch) cb(performance.now());
  }

  function makeBox(
    el: HTMLElement,
    rect: { left: number; top: number; width: number; height: number },
  ) {
    el.getBoundingClientRect = () =>
      ({
        ...rect,
        x: rect.left,
        y: rect.top,
        right: rect.left + rect.width,
        bottom: rect.top + rect.height,
      }) as DOMRect;
  }

  it('holds reveal until post-restart .mj-hud-fade badge settles, eliminating post-reveal card shift', async () => {
    // Reproduces the exact 360x640 yaku-gallery / scoring-intro restart geometry:
    // after Restart flips resolved -> turn, SeatBadge remounts with `.mj-hud-fade`
    // (200 ms `translateY(8px) -> 0`), initially reporting top=72 before settling at top=64.
    const viewport = { width: 360, height: 640 };
    const handRect = { left: 9, top: 344, width: 341, height: 146 };

    const seatStrip = document.createElement('div');
    seatStrip.setAttribute('data-testid', 'seat-strip');
    makeBox(seatStrip, { left: 12, top: 64, width: 336, height: 31 });

    const badge = document.createElement('div');
    badge.className = 'mj-hud-fade';
    badge.setAttribute('data-seat-badge', 'opponent');
    badge.setAttribute('aria-label', 'North seat');
    // Mid-animation position: 8 px lower than settled layout.
    makeBox(badge, { left: 12, top: 72, width: 84, height: 31 });
    let badgeAnimating = true;
    Object.defineProperty(badge, 'getAnimations', {
      configurable: true,
      value: () =>
        badgeAnimating
          ? [
              {
                playState: 'running',
                animationName: 'mjFade',
                effect: { getTiming: () => ({ iterations: 1 }) },
              },
            ]
          : [],
    });
    seatStrip.appendChild(badge);

    const hand = document.createElement('div');
    hand.setAttribute(TARGET_ATTR, 'own-hand');
    makeBox(hand, handRect);
    document.body.append(seatStrip, hand);

    const snapshots: Array<{ stepKey: string; scans: number; chromeTop: number | null }> = [];
    let latestScan: ReturnType<typeof useChromeRects> | null = null;

    function Probe({ stepKey }: { stepKey: string }) {
      const scan = useChromeRects({
        active: true,
        targetId: null,
        stepKey,
        viewport,
        settledRect: null,
        originNode: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0 }) }),
      });
      latestScan = scan;
      snapshots.push({
        stepKey,
        scans: scan.scans,
        chromeTop: scan.chrome[0]?.top ?? null,
      });
      return null;
    }

    const root = await mountRoot(host);
    act(() => {
      root.render(<Probe stepKey="yaku-gallery:intro:0" />);
    });

    // While `.mj-hud-fade` is running at y=72, even across multiple frames,
    // `scans` must remain 0 so the card does NOT reveal prematurely with room=217.
    for (let i = 0; i < 4; i++) {
      act(() => {
        flushRaf();
      });
    }
    expect(latestScan!.scans).toBe(0);

    // Animation finishes and badge lands at its final y=64 layout position.
    badgeAnimating = false;
    makeBox(badge, { left: 12, top: 64, width: 84, height: 31 });

    // First scan after settle sees the move (y=72 -> y=64) -> count = 1.
    act(() => {
      flushRaf();
    });
    expect(latestScan!.scans).toBe(1);
    expect(latestScan!.chrome[0]?.top).toBe(64);

    // Two consecutive stable scans bring `scans` to SCANS_TRACKED (3).
    act(() => {
      flushRaf();
    });
    expect(latestScan!.scans).toBe(2);
    act(() => {
      flushRaf();
    });
    expect(latestScan!.scans).toBe(SCANS_TRACKED);

    // Verify placement computed at reveal matches final settled geometry with 0 px shift,
    // whereas premature reveal at y=72 would have shifted height & top by 21 px!
    const computeCard = (avoid: readonly HaloRect[]) => {
      const room = centredRoom(handRect, [...avoid, handRect], viewport, 336, 12);
      const frame = chooseFrame({
        room,
        chrome: 113,
        current: 'dense',
        width: 336,
        contentHeight: 168,
      });
      const cap = bodyCap(room, 113, 21);
      const fit = fitBody(168, cap, 21);
      const cardHeight = 113 + fit.height + (fit.overflow ? 12 : 0);
      const placement = placeCaption({
        viewport,
        halo: null,
        cardHeight,
        avoid: [...avoid, handRect],
        keepOut: [handRect, { left: 12, top: 64, width: 336, height: 31 }],
      });
      return { room, frame, cardHeight, top: placement.top };
    };

    const atReveal = computeCard(latestScan!.chrome);
    // Advance past the 400 ms RESCAN_MS interval and re-check placement.
    act(() => {
      vi.advanceTimersByTime(500);
    });
    const afterRescan = computeCard(latestScan!.chrome);
    expect(afterRescan).toEqual(atReveal);

    // Confirm synchronous reset to scans=0 on Render 1 of a subsequent stepKey change.
    snapshots.length = 0;
    act(() => {
      root.render(<Probe stepKey="yaku-gallery:example-1:1" />);
    });
    expect(snapshots[0]?.scans).toBe(0);

    act(() => {
      root.unmount();
    });
  });
});
