import { useEffect } from 'react';
import { Platform } from 'react-native';
import { usePlayback } from '../../replay/playback';
import { isEditableEventTarget } from '../match/keyboardShortcuts';
import { isDialogOpen } from '../useDismissLayer';
import type { Decisions } from './useDecisions';

/**
 * Web keyboard transport: Space (play / pause), Left / Right (one frame), Home / End (first / last frame),
 * [ and ] (previous / next bookmark), comma and period (previous / next
 * mistake). Ignored while a dialog is open, while typing in a form field or
 * holding a modifier key. Space on a focused control works that control.
 */
export function useReplayKeys({ previousMistake, nextMistake }: Decisions): void {
  const { togglePlay, step, goto, totalFrames, jumpPrevBookmark, jumpNextBookmark } = usePlayback();
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const actions: Record<string, (() => void) | undefined> = {
      ' ': togglePlay,
      Home: () => goto(0),
      End: () => goto(totalFrames - 1),
      ArrowLeft: () => step(-1),
      ArrowRight: () => step(1),
      '[': jumpPrevBookmark,
      ']': jumpNextBookmark,
      ',': previousMistake,
      '.': nextMistake,
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isEditableEventTarget(e.target)) return;
      if (isDialogOpen() || (e.key === ' ' && closest(e.target, 'button, [role="button"]'))) return;
      // react-native-web presses only buttons on Space.
      const choice = e.key === ' ' && closest(e.target, '[role="radio"], [role="switch"]');
      const action = choice ? () => choice.click() : actions[e.key];
      if (!action) return;
      e.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    togglePlay,
    step,
    goto,
    totalFrames,
    jumpPrevBookmark,
    jumpNextBookmark,
    previousMistake,
    nextMistake,
  ]);
}

function closest(target: EventTarget | null, selector: string): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>(selector) : null;
}
