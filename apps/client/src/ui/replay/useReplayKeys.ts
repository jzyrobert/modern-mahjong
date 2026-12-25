import { useEffect } from 'react';
import { Platform } from 'react-native';
import { usePlayback } from '../../replay/playback';
import { isEditableEventTarget } from '../match/keyboardShortcuts';
import { isDialogOpen } from '../useDismissLayer';
import type { Decisions } from './useDecisions';

/**
 * Web keyboard transport: Space (play / pause), Left / Right (one frame),
 * [ and ] (previous / next bookmark), comma and period (previous / next
 * mistake). Ignored while a dialog is open, while typing in a form field or
 * holding a modifier key. Space on a focused button presses that button.
 */
export function useReplayKeys({ previousMistake, nextMistake }: Decisions): void {
  const { togglePlay, step, jumpPrevBookmark, jumpNextBookmark } = usePlayback();
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const actions: Record<string, (() => void) | undefined> = {
      ' ': togglePlay,
      ArrowLeft: () => step(-1),
      ArrowRight: () => step(1),
      '[': jumpPrevBookmark,
      ']': jumpNextBookmark,
      ',': previousMistake,
      '.': nextMistake,
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isEditableEventTarget(e.target)) return;
      if (isDialogOpen() || (e.key === ' ' && isButton(e.target))) return;
      const action = actions[e.key];
      if (!action) return;
      e.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, step, jumpPrevBookmark, jumpNextBookmark, previousMistake, nextMistake]);
}

function isButton(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('button, [role="button"]') !== null;
}
