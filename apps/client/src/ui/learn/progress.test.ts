import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PROGRESS_KEY = 'mj.learn.progress.v1';
const SETTINGS_KEY = 'mj.settings.v1';

async function loadProgressModule() {
  vi.resetModules();
  return import('./progress');
}

describe('learn progress store', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('starts empty when storage has no entry and never touches game settings', async () => {
    const { useCourseProgress } = await loadProgressModule();
    const state = useCourseProgress.getState();

    expect(state.completed).toEqual([]);
    expect(state.current).toBe(0);
    expect(localStorage.getItem(SETTINGS_KEY)).toBeNull();
  });

  it('completes steps incrementally without duplicates and persists across reloads', async () => {
    const mod1 = await loadProgressModule();
    mod1.useCourseProgress.getState().complete('suits-1');
    mod1.useCourseProgress.getState().complete('suits-1');
    mod1.useCourseProgress.getState().complete('');
    mod1.useCourseProgress.getState().complete('winds-1');
    mod1.useCourseProgress.getState().visit(3);

    expect(mod1.useCourseProgress.getState().completed).toEqual(['suits-1', 'winds-1']);
    expect(mod1.useCourseProgress.getState().current).toBe(3);
    expect(localStorage.getItem(SETTINGS_KEY)).toBeNull();

    const mod2 = await loadProgressModule();
    expect(mod2.useCourseProgress.getState().completed).toEqual(['suits-1', 'winds-1']);
    expect(mod2.useCourseProgress.getState().current).toBe(3);
  });

  it('supports visiting earlier steps for replay and ignores invalid step indices', async () => {
    const { useCourseProgress } = await loadProgressModule();
    useCourseProgress.getState().visit(4);
    expect(useCourseProgress.getState().current).toBe(4);

    // Replay earlier step
    useCourseProgress.getState().visit(1);
    expect(useCourseProgress.getState().current).toBe(1);

    // Invalid indices are ignored
    useCourseProgress.getState().visit(-1);
    useCourseProgress.getState().visit(1.5);
    useCourseProgress.getState().visit(Number.NaN);
    expect(useCourseProgress.getState().current).toBe(1);
  });

  it('resets completed steps and current index and clears persisted state', async () => {
    const { useCourseProgress } = await loadProgressModule();
    useCourseProgress.getState().complete('step-a');
    useCourseProgress.getState().visit(2);
    useCourseProgress.getState().reset();

    expect(useCourseProgress.getState().completed).toEqual([]);
    expect(useCourseProgress.getState().current).toBe(0);
    expect(localStorage.getItem(PROGRESS_KEY)).toBeNull();
  });

  it('ignores corrupt, unversioned, or malformed persisted progress', async () => {
    localStorage.setItem(PROGRESS_KEY, '{not-json');
    let mod = await loadProgressModule();
    expect(mod.useCourseProgress.getState().completed).toEqual([]);
    expect(mod.useCourseProgress.getState().current).toBe(0);

    localStorage.setItem(
      PROGRESS_KEY,
      JSON.stringify({ version: 99, completed: ['a'], current: 5 }),
    );
    mod = await loadProgressModule();
    expect(mod.useCourseProgress.getState().completed).toEqual([]);
    expect(mod.useCourseProgress.getState().current).toBe(0);

    localStorage.setItem(
      PROGRESS_KEY,
      JSON.stringify({
        version: 1,
        completed: ['valid-1', 42, '', null, 'valid-1', 'valid-2'],
        current: -3,
      }),
    );
    mod = await loadProgressModule();
    expect(mod.useCourseProgress.getState().completed).toEqual(['valid-1', 'valid-2']);
    expect(mod.useCourseProgress.getState().current).toBe(0);
  });

  it('falls back gracefully to in-memory state when localStorage is unavailable or throws', async () => {
    vi.stubGlobal('localStorage', undefined);
    const modNoStorage = await loadProgressModule();
    modNoStorage.useCourseProgress.getState().complete('offline-step');
    modNoStorage.useCourseProgress.getState().visit(2);
    expect(modNoStorage.useCourseProgress.getState().completed).toEqual(['offline-step']);
    expect(modNoStorage.useCourseProgress.getState().current).toBe(2);
    modNoStorage.useCourseProgress.getState().reset();
    expect(modNoStorage.useCourseProgress.getState().completed).toEqual([]);
    expect(modNoStorage.useCourseProgress.getState().current).toBe(0);

    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    });
    const modThrowing = await loadProgressModule();
    expect(modThrowing.useCourseProgress.getState().completed).toEqual([]);
    modThrowing.useCourseProgress.getState().complete('mem-only');
    modThrowing.useCourseProgress.getState().visit(1);
    expect(modThrowing.useCourseProgress.getState().completed).toEqual(['mem-only']);
    expect(modThrowing.useCourseProgress.getState().current).toBe(1);

    // Accessing global localStorage itself throws SecurityError (denied browser storage)
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Access denied', 'SecurityError');
      },
    });
    try {
      const modDenied = await loadProgressModule();
      expect(modDenied.useCourseProgress.getState().completed).toEqual([]);
      modDenied.useCourseProgress.getState().complete('denied-mem');
      modDenied.useCourseProgress.getState().visit(2);
      modDenied.useCourseProgress.getState().reset();
      expect(modDenied.useCourseProgress.getState().completed).toEqual([]);
      expect(modDenied.useCourseProgress.getState().current).toBe(0);
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
      }
    }
  });
});
