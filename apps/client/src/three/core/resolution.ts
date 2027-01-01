/**
 * Lowers the drawing resolution while the graphics chip can't keep up.
 *
 * The loop can time its own JavaScript but not the chip, and a table full
 * of tiles costs the chip more than an empty one: moves that ran at 60
 * frames a second early in a hand fell to 30 near its end, with little
 * JavaScript in sight. What shows it is the time between frames, so that is
 * what this watches. Resolution is the cheapest thing to give up: nothing
 * is compiled again, and a step is hard to see on a dense screen.
 */

/** Share of the full resolution at each step. */
export const RESOLUTION_STEPS = [1, 0.86, 0.74, 0.64] as const;
/** Never draw at less than this many pixels per CSS px. */
export const MIN_DPR = 1.25;
/** A frame this late has missed a 60 Hz refresh. */
export const SLOW_FRAME_MS = 22;
/** Frames in one verdict, about a second of motion. */
const WINDOW = 60;
/** Late frames that make a window slow. One stall per move stays well below. */
const SLOW_SHARE = 0.25;
/** Slow windows in a row before the first step (a deal or a shader compile is over by then) … */
const PATIENCE = 3;
/** … and before each one after it. */
const PATIENCE_LOWER = 2;
/** All steps together must save this share of the time, or the chip isn't what is slow. */
const WORTH_IT = 0.08;

export class ResolutionGovernor {
  private step = 0;
  private frames = 0;
  private late = 0;
  private total = 0;
  private slowWindows = 0;
  /** Mean frame time before the first step. */
  private before = 0;
  private settled = false;

  /** Share of the full resolution to draw at. */
  get scale(): number {
    return RESOLUTION_STEPS[this.step]!;
  }

  /** Take in the time between two frames in a row of continuous motion.
   *  Returns true when `scale` has changed. */
  frame(intervalMs: number, fullDpr: number): boolean {
    if (this.settled) return false;
    this.frames++;
    this.total += intervalMs;
    if (intervalMs > SLOW_FRAME_MS) this.late++;
    if (this.frames < WINDOW) return false;
    const mean = this.total / this.frames;
    const slow = this.late >= this.frames * SLOW_SHARE;
    this.frames = 0;
    this.late = 0;
    this.total = 0;
    this.slowWindows = slow ? this.slowWindows + 1 : 0;
    if (this.slowWindows < (this.step === 0 ? PATIENCE : PATIENCE_LOWER)) return false;
    this.slowWindows = 0;
    if (this.step === 0) this.before = mean;
    const next = this.step + 1;
    if (next < RESOLUTION_STEPS.length && fullDpr * RESOLUTION_STEPS[next]! >= MIN_DPR) {
      this.step = next;
      return true;
    }
    // Nothing left to give up. If giving it up didn't help, the limit lies
    // elsewhere (a phone saving power draws 30 frames a second whatever
    // they cost): go back to the sharp picture and leave it there.
    this.settled = true;
    if (this.step === 0 || mean < this.before * (1 - WORTH_IT)) return false;
    this.step = 0;
    return true;
  }
}
