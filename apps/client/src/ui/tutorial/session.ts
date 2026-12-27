export interface TutorialSessionRef {
  prev: { lessonId: string; stepIndex: number; missed?: boolean } | null;
  id: number;
}

/**
 * Advance a monotonic session id whenever a lesson starts or restarts
 * (`useTutorial.begin` writes a fresh `active` object with `stepIndex === 0`
 * and `!missed`). Keying `useCameraSettled` and `<ActiveStep>` on this
 * session id ensures restarting the same lesson re-runs the 3D settle gate
 * and discards all per-lesson/per-step measurement state and refs.
 */
export function nextTutorialSessionId(
  ref: TutorialSessionRef,
  active: { lessonId: string; stepIndex: number; missed?: boolean } | null,
): number {
  if (active !== ref.prev) {
    ref.prev = active;
    if (active !== null && active.stepIndex === 0 && !active.missed) {
      ref.id += 1;
    }
  }
  return ref.id;
}
