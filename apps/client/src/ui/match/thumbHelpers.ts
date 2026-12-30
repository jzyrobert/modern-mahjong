/** The bottom corner the one-thumb controls sit in. */
export type ThumbSide = 'left' | 'right';

/** One-thumb controls are for playing a hand on an upright phone. A lesson places its own cards there. */
export function activeThumbSide(
  setting: ThumbSide | 'off' | undefined,
  at: { portraitPhone: boolean; inLesson: boolean; handOver: boolean },
): ThumbSide | null {
  if (setting !== 'left' && setting !== 'right') return null;
  return at.portraitPhone && !at.inLesson && !at.handOver ? setting : null;
}

/**
 * The tile an arrow goes to, round past either end. With none chosen yet it is
 * the drawn tile, or else the end that the arrow comes from.
 */
export function stepTile(
  ids: readonly number[],
  chosen: number | null,
  drawn: number | null,
  step: 1 | -1,
): number | null {
  if (ids.length === 0) return null;
  const at = chosen === null ? -1 : ids.indexOf(chosen);
  if (at >= 0) return ids[(at + step + ids.length) % ids.length]!;
  if (drawn !== null && ids.includes(drawn)) return drawn;
  return (step === 1 ? ids[0] : ids[ids.length - 1])!;
}

/** Px of sideways slide that move the choice by one tile. */
export const SLIDE_STEP_PX = 22;

/** The tile a slide has reached. It stops at the ends of the hand. */
export function slideTile(ids: readonly number[], from: number, dx: number): number | null {
  const at = ids.indexOf(from);
  if (at < 0) return null;
  const to = at + Math.trunc(dx / SLIDE_STEP_PX);
  return ids[Math.max(0, Math.min(ids.length - 1, to))]!;
}
