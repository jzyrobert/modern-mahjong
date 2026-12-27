/**
 * `localStorage` for the rest of the app: the same data, but nothing here throws.
 *
 * With site data blocked, merely naming `localStorage` throws, and most of its
 * readers run while the app's modules load, so one bare read keeps the app from
 * starting. The global is looked up on every call: the static render in Node has
 * none, and on native it exists only once `polyfills.ts` has run.
 */

/** Values the browser would not store. They last until the page closes. */
const refused = new Map<string, string>();

export const safeStorage = {
  getItem(key: string): string | null {
    const kept = refused.get(key);
    if (kept !== undefined) return kept;
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },

  /** Returns false when the value will not outlive the page: storage is full or blocked. */
  setItem(key: string, value: string): boolean {
    try {
      localStorage.setItem(key, value);
      refused.delete(key);
      return true;
    } catch {
      refused.set(key, value);
      return false;
    }
  },

  removeItem(key: string): void {
    refused.delete(key);
    try {
      localStorage.removeItem(key);
    } catch {
      // Nothing is stored there.
    }
  },
};

/** False only in the static render, whose HTML must not carry anyone's own data. */
export function hasStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return true;
  }
}
