import { act, createElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSecondsUntil } from './useClaimCue';

let root: { render(element: ReactElement): void; unmount(): void };
let latestValue: number | null = null;

function Probe({ deadlineMs }: { deadlineMs: number | null | undefined }) {
  latestValue = useSecondsUntil(deadlineMs);
  return null;
}

describe('useSecondsUntil — boundary-aligned 1 Hz countdown', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    latestValue = null;
    const dom = (await import('react-dom/client' as string)) as {
      createRoot(container: Element): typeof root;
    };
    root = dom.createRoot(document.createElement('div'));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('schedules at most 2 timer wakeups over 2 seconds and stays 1-second accurate', async () => {
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const deadlineMs = 15_000;

    await act(async () => root.render(createElement(Probe, { deadlineMs })));
    expect(latestValue).toBe(5);
    expect(setIntervalSpy).not.toHaveBeenCalled();

    // Advance 2000 ms (from t=10_000 to t=12_000): at most 2 boundary-aligned wakeups
    // (compare with 8 wakeups under the old 250 ms setInterval polling).
    const beforeCalls = setTimeoutSpy.mock.calls.length;
    await act(async () => {
      vi.advanceTimersByTime(2_000);
    });
    const wakeupsIn2s = setTimeoutSpy.mock.calls.length - beforeCalls;
    expect(wakeupsIn2s).toBeLessThanOrEqual(2);
    expect(latestValue).toBe(3);

    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(latestValue).toBe(2);

    await act(async () => {
      vi.advanceTimersByTime(2_000);
    });
    expect(latestValue).toBe(0);

    // Once expired at 0, no further timers remain scheduled.
    const callsAtZero = setTimeoutSpy.mock.calls.length;
    await act(async () => {
      vi.advanceTimersByTime(3_000);
    });
    expect(setTimeoutSpy.mock.calls.length).toBe(callsAtZero);
  });

  it('aligns fractional deadlines cleanly and stays inert when null/undefined', async () => {
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    await act(async () => root.render(createElement(Probe, { deadlineMs: null })));
    expect(latestValue).toBeNull();
    expect(setTimeoutSpy).not.toHaveBeenCalled();

    // 2.3 s remaining -> starts at ceil(2.3) = 3, wakes after 300 ms to report 2.
    await act(async () => root.render(createElement(Probe, { deadlineMs: 12_300 })));
    expect(latestValue).toBe(3);

    await act(async () => {
      vi.advanceTimersByTime(299);
    });
    expect(latestValue).toBe(3);

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(latestValue).toBe(2);
  });
});
