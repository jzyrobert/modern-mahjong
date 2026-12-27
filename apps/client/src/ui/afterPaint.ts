/** Upper bound on the wait for an idle slot. */
const IDLE_TIMEOUT_MS = 1200;
/** Upper bound on the wait for first contentful paint to be reported
 *  (a hidden tab never paints; Safari has no FCP entry). */
const FCP_TIMEOUT_MS = 3000;

const FCP = 'first-contentful-paint';

/**
 * Run `cb` once the browser has reported first contentful paint, or
 * after `FCP_TIMEOUT_MS`. Two animation frames after the lobby commits
 * are *usually* past FCP, but on a slow main thread the frames can
 * fire while the first paint is still pending — and whatever `cb`
 * fetches then competes with it. The paint entry is the ground truth.
 */
function afterFirstContentfulPaint(cb: () => void): () => void {
  const perf = globalThis.performance as Performance | undefined;
  if (perf?.getEntriesByType?.('paint').some((e) => e.name === FCP)) {
    cb();
    return () => {};
  }
  let done = false;
  let observer: PerformanceObserver | undefined;
  const timer = setTimeout(() => fire(), FCP_TIMEOUT_MS);
  const fire = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    observer?.disconnect();
    cb();
  };
  try {
    observer = new PerformanceObserver((list) => {
      if (list.getEntries().some((e) => e.name === FCP)) fire();
    });
    observer.observe({ type: 'paint', buffered: true });
  } catch {
    // No paint timing here — the timeout is the gate.
  }
  return () => {
    done = true;
    clearTimeout(timer);
    observer?.disconnect();
  };
}

/**
 * Run `cb` after the next paint, after first contentful paint has been
 * reported (`afterFirstContentfulPaint`) *and* once the main thread is
 * idle (`requestIdleCallback`, capped at `IDLE_TIMEOUT_MS`; a plain
 * timeout where rIC is missing — Safari). Returns a canceller.
 */
export function afterPaintWhenIdle(cb: () => void): () => void {
  let raf = 0;
  let idle = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancelFcp: (() => void) | undefined;
  const w = window as Window & {
    requestIdleCallback?: (fn: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  // Two frames: the first fires before the pending commit paints.
  raf = requestAnimationFrame(() => {
    raf = requestAnimationFrame(() => {
      cancelFcp = afterFirstContentfulPaint(() => {
        if (w.requestIdleCallback) idle = w.requestIdleCallback(cb, { timeout: IDLE_TIMEOUT_MS });
        else timer = setTimeout(cb, IDLE_TIMEOUT_MS);
      });
    });
  });
  return () => {
    cancelAnimationFrame(raf);
    cancelFcp?.();
    if (idle) w.cancelIdleCallback?.(idle);
    if (timer) clearTimeout(timer);
  };
}
