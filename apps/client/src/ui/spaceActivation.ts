import { useEffect } from 'react';
import { Platform } from 'react-native';

/** Roles that respond to Space like a button, but that React Native Web only presses on Enter. */
const SPACE_ROLES: ReadonlySet<string> = new Set(['radio', 'switch', 'checkbox', 'tab']);

function onSpace(e: KeyboardEvent): void {
  const el = e.target;
  if (e.key !== ' ' || !(el instanceof HTMLElement) || el instanceof HTMLInputElement) return;
  if (!SPACE_ROLES.has(el.getAttribute('role') ?? '')) return;
  // Space would otherwise scroll the page or reach a page-wide shortcut.
  e.preventDefault();
  e.stopPropagation();
  if (!e.repeat) el.click();
}

/** Web: let Space press the focused radio, switch, checkbox or tab. Mounted once, at the root. */
export function useSpaceActivation(): void {
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    document.addEventListener('keydown', onSpace, true);
    return () => document.removeEventListener('keydown', onSpace, true);
  }, []);
}
