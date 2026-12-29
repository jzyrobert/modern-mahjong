import type { WebGLRenderer } from 'three';
import type { PerfMonitor } from './perf';

/**
 * The single requestAnimationFrame loop. Render-on-demand: each
 * registered updater returns `true` while it still has motion; when
 * every updater is quiet and nobody called `requestRender()`, the loop
 * stops scheduling `requestAnimationFrame` entirely (zero 60–120 Hz JS
 * wakeups while idle) and wakes back up on `requestRender()` / `add()`.
 * While idle, a lightweight 1 Hz timer keeps `__MAHJONG_PERF__` fresh
 * so idle state + sample counters stay observable. Tab hidden → both
 * rAF and idle timer pause.
 */
export type Updater = (dt: number, now: number) => boolean;

export interface LoopOptions {
  renderer: WebGLRenderer;
  render: () => void;
  perf: PerfMonitor;
  /** Called when p95 frame time stays over budget — see quality.ts. */
  onOverBudget?: (() => void) | undefined;
  overBudgetMs?: number | undefined;
  overBudgetWindowMs?: number | undefined;
}

const IDLE_PUBLISH_MS = 1020;

export class Loop {
  private updaters = new Set<Updater>();
  private raf = 0;
  private idleTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private inTick = false;
  private last = 0;
  private dirty = true;
  private overSince = 0;
  private idlePublishes = 0;
  private visibilityHandler = () => {
    if (document.visibilityState === 'hidden') this.pause();
    else if (this.running) this.resume();
  };

  constructor(private readonly opts: LoopOptions) {}

  private isVisible(): boolean {
    return typeof document === 'undefined' || document.visibilityState !== 'hidden';
  }

  add(u: Updater): () => void {
    this.updaters.add(u);
    this.dirty = true;
    this.idlePublishes = 0;
    if (this.running && !this.raf && !this.inTick && this.isVisible()) this.resume();
    return () => {
      this.updaters.delete(u);
    };
  }

  requestRender(): void {
    this.dirty = true;
    this.idlePublishes = 0;
    if (this.running && !this.raf && !this.inTick && this.isVisible()) this.resume();
  }

  /**
   * Render right now, outside the rAF, and clear the pending request.
   * For a canvas whose drawing buffer has just been re-allocated
   * (`renderer.setSize`): the buffer comes back cleared, and if the
   * next `renderer.render` waits for the following animation frame the
   * compositor presents the empty canvas in between — a one-frame blink
   * of everything the scene draws (Android Chrome fires that resize
   * from the URL bar retracting *during* a scroll). Updaters do not run
   * here — this is the current frame at the new size, not a step — and
   * the perf ring is not touched, so a frame is never counted twice.
   * A cost-neutral no-op for the perf budget; `requestRender` keeps its
   * meaning for callers that can wait for the loop.
   */
  renderNow(): void {
    this.dirty = false;
    this.opts.render();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    document.addEventListener('visibilitychange', this.visibilityHandler);
    if (this.isVisible()) this.resume();
  }

  stop(): void {
    this.running = false;
    document.removeEventListener('visibilitychange', this.visibilityHandler);
    this.pause();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private enterIdle(): void {
    this.raf = 0;
    if (!this.running || !this.isVisible() || this.idleTimer !== null) return;
    this.idlePublishes = 0;
    this.idleTimer = setInterval(() => {
      if (!this.running || this.raf !== 0 || !this.isVisible()) {
        this.clearIdleTimer();
        return;
      }
      const prevSample = this.opts.perf.latest?.sample;
      this.opts.perf.maybePublish(performance.now());
      const latest = this.opts.perf.latest;
      if (latest) {
        if (latest.sample !== prevSample) {
          this.idlePublishes = latest.idle ? this.idlePublishes + 1 : 0;
        }
        // Keep the 1 Hz idle heartbeat only until two consecutive idle
        // snapshots are visible (and sample >= 4 so reduced-motion tests
        // waiting past sample >= 2 -> idle1 -> settled never starve), then
        // clear the interval so steady-state idle uses zero wakeups.
        if (this.idlePublishes >= 2 && latest.sample >= 4) {
          this.clearIdleTimer();
        }
      } else {
        this.idlePublishes++;
        if (this.idlePublishes >= 2) {
          this.clearIdleTimer();
        }
      }
    }, IDLE_PUBLISH_MS);
  }

  private pause(): void {
    this.clearIdleTimer();
    this.idlePublishes = 0;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private resume(): void {
    this.clearIdleTimer();
    this.idlePublishes = 0;
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    this.raf = 0;
    this.inTick = true;
    let live = false;
    try {
      // Clamp dt so a background tab returning doesn't teleport tweens.
      const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
      this.last = now;
      const t0 = performance.now();
      for (const u of this.updaters) {
        if (u(dt, now)) live = true;
      }
      let rendered = false;
      if (live || this.dirty) {
        this.dirty = false;
        rendered = true;
        this.opts.render();
        const cost = performance.now() - t0;
        this.opts.perf.recordFrame(cost, now);
        const budget = this.opts.overBudgetMs ?? 12;
        const win = this.opts.overBudgetWindowMs ?? 2000;
        if (this.opts.onOverBudget && this.opts.perf.p95() > budget) {
          if (this.overSince === 0) this.overSince = now;
          else if (now - this.overSince > win) {
            this.overSince = 0;
            this.opts.onOverBudget();
          }
        } else {
          this.overSince = 0;
        }
      }
      // A render with no live updater is the render → idle transition
      // (first frame on a still scene, a resize, a one-shot re-tint).
      // Publish right away so the last frame's numbers are never lost to
      // the once-a-second window — otherwise a scene that idles after one
      // frame can leave `__MAHJONG_PERF__` frozen at "renders: 0".
      this.opts.perf.maybePublish(now, rendered && !live);
    } finally {
      this.inTick = false;
    }
    if (this.running && this.isVisible()) {
      if (live || this.dirty) {
        if (!this.raf) this.raf = requestAnimationFrame(this.tick);
      } else {
        this.enterIdle();
      }
    }
  };
}
