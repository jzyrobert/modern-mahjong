import { OVERLAY_ATTR } from './tutorial/chromeRects';

const IN_DIALOG = '[aria-modal="true"]';

/**
 * Where focus goes when the control that opened a dialog is gone by the time
 * the dialog closes, as a menu row is: the last control outside every dialog
 * that opened one.
 */
let fallback: HTMLElement | null = null;

/** The control with keyboard focus, or null when the page itself has it. */
function focusedControl(): HTMLElement | null {
  const el = document.activeElement;
  return el instanceof HTMLElement && el !== document.body ? el : null;
}

const stop = (e: Event) => e.stopImmediatePropagation();

/** Focus `el` without scrolling to it. False if it is gone or cannot take focus. */
function takeFocus(el: HTMLElement | null): boolean {
  if (!el) return false;
  // An open react-native-web dialog listens for `focus` to pull it back inside,
  // even while the dialog is closing. React listens for `focusin`.
  window.addEventListener('focus', stop, true);
  el.focus({ preventScroll: true });
  window.removeEventListener('focus', stop, true);
  return document.activeElement === el;
}

/**
 * Move focus to the first control of a dialog that has just appeared. Returns
 * the function that hands it back, to call once the dialog has left the page.
 */
export function enterDialog(dialog: HTMLElement): () => void {
  const opener = focusedControl();
  if (!opener?.closest(IN_DIALOG)) fallback = opener;
  const preferred = dialog.querySelector<HTMLElement>('[data-autofocus="true"]');
  if (!(preferred && takeFocus(preferred))) {
    takeFocus(
      preferred?.querySelector<HTMLElement>('[tabindex="0"]') ??
        dialog.querySelector<HTMLElement>('[tabindex="0"]'),
    );
  }
  return () => {
    // A dialog opened from this one has it, or is moving it from one control to the next.
    const openerIsOpen = opener?.isConnected && opener.closest(IN_DIALOG);
    if (focusedControl() || (document.querySelector(IN_DIALOG) && !openerIsOpen)) return;
    if (!takeFocus(opener)) takeFocus(fallback);
  };
}

/**
 * Move focus to a panel that has just covered the table. An open dialog keeps
 * it until it closes. In a lesson it stays put: the next thing to press is on
 * the lesson's card, which is in front of the panel.
 */
export function focusPanel(panel: HTMLElement): void {
  if (focusedControl()?.closest(IN_DIALOG)) fallback = panel;
  else if (!document.querySelector(`[${OVERLAY_ATTR}]`)) takeFocus(panel);
}
