import { useEffect } from 'react';
import { Platform } from 'react-native';
import { usePlayback } from '../../replay/playback';
import { isEditableEventTarget } from '../match/keyboardShortcuts';

/**
 * Web keyboard transport: Space (play / pause), Left / Right (one frame),
 * [ and ] (previous / next bookmark). Ignored while typing in a form field or
 * holding a modifier key.
 */
export function useReplayKeys(): void {
  const { togglePlay, step, jumpPrevBookmark, jumpNextBookmark } = usePlayback();
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const actions: Record<string, () => void> = {
      ' ': togglePlay,
      ArrowLeft: () => step(-1),
      ArrowRight: () => step(1),
      '[': jumpPrevBookmark,
      ']': jumpNextBookmark,
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isEditableEventTarget(e.target)) return;
      const action = actions[e.key];
      if (!action) return;
      e.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, step, jumpPrevBookmark, jumpNextBookmark]);
}
