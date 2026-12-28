import { useEffect, useRef } from 'react';
import { BackHandler, Platform } from 'react-native';
import { hasMountedDialog } from './modalFocus';

/** Close handlers of the open dialogs, the one in front last. */
const layers: (() => void)[] = [];

/** Web: whether any dialog is open, so that keys belong to it and not to the page behind. */
export function isDialogOpen(): boolean {
  return layers.length > 0 || hasMountedDialog();
}

function onKeyDown(e: KeyboardEvent): void {
  // Escape during IME input cancels the composition, not the dialog.
  if (e.key !== 'Escape' || e.repeat || e.isComposing) return;
  e.preventDefault();
  layers.at(-1)?.();
}

/**
 * Let Escape (web) or hardware back (Android) close a dialog, one per press,
 * starting with the one in front.
 *
 * Every open dialog shares a single key listener. With one listener each, the
 * dialog in front would close before the next listener runs, and that one
 * would then find itself in front.
 *
 * Returns the `onRequestClose` for a React Native `Modal`. It is undefined on
 * web, where react-native-web would call it on keyup and spend a second close
 * on the same press.
 */
export function useDismissLayer(open: boolean, onClose: () => void): (() => void) | undefined {
  const latestOnClose = useRef(onClose);
  latestOnClose.current = onClose;
  useEffect(() => {
    if (!open) return;
    const close = () => latestOnClose.current();
    if (Platform.OS !== 'web') {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        close();
        return true;
      });
      return () => sub.remove();
    }
    // Capturing, because a react-native-web TextInput stops its key events
    // from bubbling to the window.
    if (layers.push(close) === 1) window.addEventListener('keydown', onKeyDown, true);
    return () => {
      layers.splice(layers.indexOf(close), 1);
      if (layers.length === 0) window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);
  return Platform.OS === 'web' ? undefined : onClose;
}
