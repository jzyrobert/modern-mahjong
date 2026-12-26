import { emptyState, reduce } from '@mahjong/game-logic';
import { type ReactNode, act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../state/game';
import { ShuffleOverlay } from './ShuffleOverlay';

const startShuffleMock = vi.hoisted(() => vi.fn<() => () => void>());
const fadeOutVersion = vi.hoisted(() => ({ current: 0 }));

vi.mock('../sound', () => ({ startShuffle: startShuffleMock }));
vi.mock('../three/renderer', () => ({ resolveRenderer: () => '3d' }));
vi.mock('./animations', () => ({
  useFadeInOut: () => {
    const version = fadeOutVersion.current;
    // Recreate fadeOut when `version` bumps to mimic reduced-motion toggling.
    const fadeOut = (onComplete?: () => void) => {
      void version;
      setTimeout(() => onComplete?.(), 200);
    };
    return { fade: { interpolate: () => 1 }, fadeOut };
  },
  usePulse: () => ({ interpolate: () => 1 }),
}));
vi.mock('react-native', () => {
  const box = ({ children, testID }: { children?: ReactNode; testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  );
  const still = () => ({ start: () => {} });
  class Value {
    setValue() {}
    interpolate() {
      return 0;
    }
  }
  return {
    Platform: { OS: 'web' },
    Text: box,
    View: box,
    useWindowDimensions: () => ({ width: 1280, height: 720 }),
    Easing: { inOut: () => 0, ease: 0 },
    Animated: { View: box, Value, sequence: still, delay: still, timing: still },
  };
});

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

let root: DomRoot;
let host: HTMLElement;
let stopMocks: Array<ReturnType<typeof vi.fn<() => void>>>;

function startHand(seed: number) {
  return reduce(emptyState(), { t: 'startHand', seed }).state;
}

describe('ShuffleOverlay', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    fadeOutVersion.current = 0;
    stopMocks = [];
    startShuffleMock.mockReset();
    startShuffleMock.mockImplementation(() => {
      const stop = vi.fn<() => void>();
      stopMocks.push(stop);
      return stop;
    });
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    host = document.createElement('div');
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    useGame.getState().reset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('does not trigger on Hand 1 from waiting, and completes Hand 2 fade-out despite mid-shuffle phase changes', async () => {
    useGame.setState({ state: { ...emptyState(), phase: 'waiting', seed: 0 } });
    await act(async () => root.render(<ShuffleOverlay />));
    expect(host.querySelector('[data-testid="shuffle-pill"]')).toBeNull();
    expect(useGame.getState().shuffling).toBe(false);

    // Hand 1 starts (waiting -> turn) — must NOT trigger shuffle ceremony.
    const hand1 = startHand(101);
    await act(async () => useGame.setState({ state: hand1 }));
    expect(startShuffleMock).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="shuffle-pill"]')).toBeNull();

    // Hand 2 starts (seed 101 -> 202) — triggers shuffle overlay and store flag.
    const hand2 = startHand(202);
    await act(async () => useGame.setState({ state: hand2 }));
    expect(startShuffleMock).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="shuffle-pill"]')).not.toBeNull();
    expect(useGame.getState().shuffling).toBe(true);

    // Fast dealer discard within 1700 ms flips phase (`turn` -> `awaitingClaims`)
    // and fadeOut identity changes — neither must cancel or freeze the overlay.
    await act(async () => vi.advanceTimersByTime(400));
    fadeOutVersion.current += 1;
    await act(async () => useGame.setState({ state: { ...hand2, phase: 'awaitingClaims' } }));
    expect(stopMocks[0]).not.toHaveBeenCalled();
    expect(useGame.getState().shuffling).toBe(true);

    // Complete the remaining shuffle duration (1300 ms) + fade-out (200 ms).
    await act(async () => vi.advanceTimersByTime(1300));
    expect(useGame.getState().shuffling).toBe(true);
    await act(async () => vi.advanceTimersByTime(200));

    expect(host.querySelector('[data-testid="shuffle-pill"]')).toBeNull();
    expect(useGame.getState().shuffling).toBe(false);
    expect(stopMocks[0]).not.toHaveBeenCalled();
  });

  it('immediately clears active and shuffling when leaving a match mid-shuffle', async () => {
    await act(async () => root.render(<ShuffleOverlay />));
    await act(async () => useGame.setState({ state: startHand(101) }));
    await act(async () => useGame.setState({ state: startHand(202) }));

    expect(host.querySelector('[data-testid="shuffle-pill"]')).not.toBeNull();
    expect(useGame.getState().shuffling).toBe(true);

    await act(async () => vi.advanceTimersByTime(500));
    await act(async () => useGame.setState({ state: null }));

    expect(stopMocks[0]).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="shuffle-pill"]')).toBeNull();
    expect(useGame.getState().shuffling).toBe(false);

    // Rejoining a fresh match on Hand 1 must not trigger a shuffle.
    await act(async () => useGame.setState({ state: startHand(303) }));
    expect(startShuffleMock).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="shuffle-pill"]')).toBeNull();
  });

  it('immediately clears active and shuffling when resetting to waiting lobby mid-shuffle', async () => {
    await act(async () => root.render(<ShuffleOverlay />));
    await act(async () => useGame.setState({ state: startHand(101) }));
    await act(async () => useGame.setState({ state: startHand(202) }));

    expect(host.querySelector('[data-testid="shuffle-pill"]')).not.toBeNull();
    expect(useGame.getState().shuffling).toBe(true);

    await act(async () =>
      useGame.setState({ state: { ...emptyState(), phase: 'waiting', seed: 0 } }),
    );
    expect(stopMocks[0]).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="shuffle-pill"]')).toBeNull();
    expect(useGame.getState().shuffling).toBe(false);

    // Next match Hand 1 must not trip a shuffle.
    await act(async () => useGame.setState({ state: startHand(404) }));
    expect(startShuffleMock).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="shuffle-pill"]')).toBeNull();
  });

  it('ignores a stale fade-out completion when a newer seed supersedes it', async () => {
    await act(async () => root.render(<ShuffleOverlay />));
    await act(async () => useGame.setState({ state: startHand(101) }));
    await act(async () => useGame.setState({ state: startHand(202) }));

    // Reach t = 1750 ms (inside seed 202's 200 ms fade-out window).
    await act(async () => vi.advanceTimersByTime(1750));
    expect(useGame.getState().shuffling).toBe(true);

    // Seed 303 starts mid-fade-out of seed 202.
    await act(async () => useGame.setState({ state: startHand(303) }));
    expect(stopMocks[0]).toHaveBeenCalledTimes(1);
    expect(startShuffleMock).toHaveBeenCalledTimes(2);

    // Seed 202's fade-out callback fires at t = 1900 ms — must NOT hide seed 303.
    await act(async () => vi.advanceTimersByTime(200));
    expect(host.querySelector('[data-testid="shuffle-pill"]')).not.toBeNull();
    expect(useGame.getState().shuffling).toBe(true);

    // Seed 303 finishes cleanly at +1700 ms + 200 ms.
    await act(async () => vi.advanceTimersByTime(1700));
    expect(host.querySelector('[data-testid="shuffle-pill"]')).toBeNull();
    expect(useGame.getState().shuffling).toBe(false);
  });

  it('cleans up timers, sound, and shuffling flag on unmount mid-shuffle', async () => {
    await act(async () => root.render(<ShuffleOverlay />));
    await act(async () => useGame.setState({ state: startHand(101) }));
    await act(async () => useGame.setState({ state: startHand(202) }));

    expect(useGame.getState().shuffling).toBe(true);
    await act(async () => root.unmount());

    expect(stopMocks[0]).toHaveBeenCalledTimes(1);
    expect(useGame.getState().shuffling).toBe(false);

    // Re-create root so afterEach unmount stays clean.
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    root = createRoot(host);
  });
});
