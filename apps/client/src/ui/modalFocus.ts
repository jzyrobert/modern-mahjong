export interface FocusableElementLike {
  isConnected?: boolean | undefined;
  focus: (options?: { preventScroll?: boolean }) => void;
}

/**
 * Capture the currently focused DOM element on web so a modal can return
 * keyboard focus to its trigger when closed.
 */
export function captureActiveFocus(): FocusableElementLike | null {
  if (typeof document === 'undefined') return null;
  const active = document.activeElement;
  if (active && typeof (active as Partial<FocusableElementLike>).focus === 'function') {
    return active as unknown as FocusableElementLike;
  }
  return null;
}

/**
 * Restore focus to a previously captured element if it is still mounted in
 * the document. Swallows browser focus errors cleanly.
 */
export function restoreFocusIfConnected(el: FocusableElementLike | null): boolean {
  if (!el) return false;
  if (el.isConnected === false) return false;
  try {
    el.focus({ preventScroll: true });
    return true;
  } catch {
    return false;
  }
}
