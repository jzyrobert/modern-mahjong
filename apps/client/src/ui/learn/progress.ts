import { create } from 'zustand';

const STORAGE_KEY = 'mj.learn.progress.v1';
const STORAGE_VERSION = 1;

interface PersistedProgress {
  version: number;
  completed: readonly string[];
  current: number;
}

export interface CourseProgressState {
  readonly completed: readonly string[];
  readonly current: number;
  complete: (id: string) => void;
  visit: (index: number) => void;
  reset: () => void;
}

interface Snapshot {
  completed: readonly string[];
  current: number;
}

const DEFAULT_SNAPSHOT: Snapshot = { completed: [], current: 0 };

function isValidStepIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function sanitizeCompleted(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function readPersistedProgress(): Snapshot {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_SNAPSHOT };
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SNAPSHOT };
    const parsed = JSON.parse(raw) as Partial<PersistedProgress> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_SNAPSHOT };
    }
    if (parsed.version !== STORAGE_VERSION) {
      return { ...DEFAULT_SNAPSHOT };
    }
    return {
      completed: sanitizeCompleted(parsed.completed),
      current: isValidStepIndex(parsed.current) ? parsed.current : 0,
    };
  } catch {
    return { ...DEFAULT_SNAPSHOT };
  }
}

function writePersistedProgress(snapshot: Snapshot): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const payload: PersistedProgress = {
      version: STORAGE_VERSION,
      completed: snapshot.completed,
      current: snapshot.current,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Storage full or disabled (private mode / SSR) — fall back to in-memory state.
  }
}

function clearPersistedProgress(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore unavailable storage.
  }
}

const initial = readPersistedProgress();

/**
 * Shared progress store for `/learn` and the lobby card. Persists
 * versioned step completion IDs and current step index in `localStorage`
 * (backed by `expo-sqlite/localStorage/install` on native) without
 * touching `mj.settings.v1`.
 */
export const useCourseProgress = create<CourseProgressState>((set, get) => ({
  completed: initial.completed,
  current: initial.current,
  complete: (id) => {
    if (typeof id !== 'string' || id.length === 0) return;
    const { completed, current } = get();
    if (completed.includes(id)) return;
    const nextCompleted = [...completed, id];
    writePersistedProgress({ completed: nextCompleted, current });
    set({ completed: nextCompleted });
  },
  visit: (index) => {
    if (!isValidStepIndex(index)) return;
    const { completed, current } = get();
    if (current === index) return;
    writePersistedProgress({ completed, current: index });
    set({ current: index });
  },
  reset: () => {
    clearPersistedProgress();
    set({ completed: [], current: 0 });
  },
}));
