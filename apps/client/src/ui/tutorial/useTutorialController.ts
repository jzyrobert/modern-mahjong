import { useEffect, useRef } from 'react';
import { useGame } from '../../state/game';
import { LESSONS, useTutorial } from '../../state/tutorial';

/**
 * Hooks the tutorial step controller into engine state.
 *
 * Subscribes to `useGame.state` and hands it to `tutorial.follow()`, which
 * moves on when the active step's `completedWhen(state)` fires. Steps
 * without `completedWhen` are advanced manually by the overlay's
 * "Got it" / "Next" button — those don't read engine state at all.
 *
 * The check runs on every state change rather than on a particular
 * event because lesson predicates can target any engine field
 * (discards growing, phase flipping, a specific seat winning, etc.).
 * `completedWhen` is expected to be a cheap pure function.
 *
 * Mount once, near the top of the shell (the `TutorialOverlay`
 * already mounts under both shells, so we plug this hook in there
 * for now — there's no other consumer that needs it independently).
 */
export function useTutorialController(): void {
  const active = useTutorial((s) => s.active);
  const follow = useTutorial((s) => s.follow);
  const state = useGame((s) => s.state);

  // Previous discard count for seat 0 — used to detect the 0→1
  // transition that fires `setupAfterFirstDiscard`. A monotonic
  // ref rather than a "has-fired" flag so a lesson restart (which
  // resets engine state to a fresh hand) naturally re-arms the
  // hook without needing to know the lesson session boundary.
  const prevSelfDiscardsRef = useRef(0);

  useEffect(() => {
    if (!active || !state) return;
    follow(state);
    const setup = LESSONS[active.lessonId]?.setupAfterFirstDiscard;
    const cur = state.discards[0]?.length ?? 0;
    if (setup && prevSelfDiscardsRef.current === 0 && cur >= 1) {
      setup(state);
    }
    prevSelfDiscardsRef.current = cur;
  }, [active, state, follow]);
}
