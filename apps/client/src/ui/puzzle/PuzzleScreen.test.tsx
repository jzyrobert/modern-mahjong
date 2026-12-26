import { type ReactNode, act } from 'react';
import { AppState } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePuzzleDate } from './PuzzleScreen';

vi.mock('react-native', () => vi.importActual('react-native-web' as string));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => children ?? null,
}));
vi.mock('react-native-svg', () => ({
  default: () => null,
  Path: () => null,
}));
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock('expo-clipboard', () => ({
  setStringAsync: vi.fn(),
}));

let root: { render(children: ReactNode): void; unmount(): void };
let host: HTMLElement;

function DateProbe() {
  const date = usePuzzleDate();
  return <span data-testid="puzzle-date">{date}</span>;
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (container: Element) => typeof root;
  };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('usePuzzleDate', () => {
  it('waits past midnight with a +1000ms buffer before rolling over', async () => {
    vi.setSystemTime(new Date(2026, 5, 15, 23, 59, 58, 0));

    await act(async () => {
      root.render(<DateProbe />);
    });
    expect(host.textContent).toBe('2026-06-15');

    // Exactly at midnight (2000ms later), the +1000ms buffer has not yet fired.
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(host.textContent).toBe('2026-06-15');

    // After the +1000ms buffer elapses (00:00:01.000), the date rolls over.
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(host.textContent).toBe('2026-06-16');
  });

  it('re-arms instead of stalling when the timer wakes up early before midnight', async () => {
    vi.setSystemTime(new Date(2026, 5, 15, 23, 59, 55, 0));

    const scheduled: Array<{ fn: () => void; delay: number }> = [];
    const realSetTimeout = globalThis.setTimeout;
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      handler: TimerHandler,
      timeout?: number,
      ...args: unknown[]
    ) => {
      if (typeof handler === 'function') {
        scheduled.push({ fn: handler as () => void, delay: Number(timeout ?? 0) });
      }
      return realSetTimeout(handler, timeout, ...args);
    }) as typeof setTimeout);

    await act(async () => {
      root.render(<DateProbe />);
    });
    expect(host.textContent).toBe('2026-06-15');
    expect(scheduled.length).toBe(1);
    expect(scheduled[0]!.delay).toBe(6000);

    // Simulate OS/JS timer jitter waking 1ms BEFORE midnight while todayDateKey() is still yesterday.
    vi.setSystemTime(new Date(2026, 5, 15, 23, 59, 59, 999));
    await act(async () => {
      scheduled[0]!.fn();
    });
    expect(host.textContent).toBe('2026-06-15');
    // Must have re-armed a follow-up timer (1ms until midnight + 1000ms buffer = 1001ms).
    expect(scheduled.length).toBe(2);
    expect(scheduled[1]!.delay).toBe(1001);

    // Advance past the re-armed timer to verify rollover succeeds.
    await act(async () => {
      vi.advanceTimersByTime(1001);
    });
    expect(host.textContent).toBe('2026-06-16');
    setTimeoutSpy.mockRestore();
  });

  it('refreshes on AppState active and re-arms safely if still on the same date', async () => {
    vi.setSystemTime(new Date(2026, 5, 15, 23, 59, 50, 0));

    let onChange: ((state: string) => void) | null = null;
    vi.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      onChange = handler as (state: string) => void;
      return { remove: vi.fn() };
    });

    await act(async () => {
      root.render(<DateProbe />);
    });
    expect(host.textContent).toBe('2026-06-15');

    // App foregrounds while still on 2026-06-15 -> stays on 2026-06-15 and keeps timer armed.
    await act(async () => {
      onChange?.('active');
    });
    expect(host.textContent).toBe('2026-06-15');

    // App foregrounds after midnight -> immediately updates to 2026-06-16.
    vi.setSystemTime(new Date(2026, 5, 16, 0, 5, 0, 0));
    await act(async () => {
      onChange?.('active');
    });
    expect(host.textContent).toBe('2026-06-16');
  });
});
