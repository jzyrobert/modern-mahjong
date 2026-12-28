import { useEffect } from 'react';
import { Platform } from 'react-native';
import { isEditableEventTarget } from './match/keyboardShortcuts';

const SPACE_ROLES = '[role="radio"], [role="switch"], [role="checkbox"], [role="tab"]';
const DISABLED = ':disabled, [aria-disabled="true"], [inert], [hidden]';
const NAV_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

/**
 * React Native Web presses these roles on Enter only. Space activates them,
 * and single-choice groups have one Tab stop with automatic arrow selection.
 * Leave native radio inputs and text editing to the browser.
 */
export function onControlKeyDown(event: KeyboardEvent): void {
  const { target, key } = event;
  if (key !== ' ' && !NAV_KEYS.has(key)) return;
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing)
    return;
  if (!(target instanceof Element) || isEditableEventTarget(target)) return;
  const control = target.closest<HTMLElement>(SPACE_ROLES);
  if (!control || control.closest(DISABLED)) return;

  if (key === ' ') {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) control.click();
    return;
  }

  const role = control.getAttribute('role');
  if (role !== 'radio' && role !== 'tab') return;
  // Up and Down scroll past the horizontal library tabs.
  if (role === 'tab' && (key === 'ArrowUp' || key === 'ArrowDown')) return;
  const groupRole = role === 'tab' ? '[role="tablist"]' : '[role="radiogroup"]';
  const group = control.closest(groupRole);
  if (!group) return;
  const options = Array.from(group.querySelectorAll<HTMLElement>(`[role="${role}"]`)).filter(
    (option) => option.closest(groupRole) === group && !option.closest(DISABLED),
  );
  const index = options.indexOf(control);
  if (index === -1) return;

  // Consume even a no-op Home/End so the replay timeline does not also seek.
  event.preventDefault();
  event.stopPropagation();
  const step = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
  const next =
    key === 'Home'
      ? options[0]
      : key === 'End'
        ? options.at(-1)
        : options[(index + step + options.length) % options.length];
  if (!next) return;
  // Custom rules can leave the preset group with no checked option.
  if (next === control && next.matches('[aria-checked="true"], [aria-selected="true"]')) return;
  next.focus();
  next.click();
}

/** One listener also covers modal portals. */
export function useControlKeys(): void {
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    document.addEventListener('keydown', onControlKeyDown, true);
    return () => document.removeEventListener('keydown', onControlKeyDown, true);
  }, []);
}
