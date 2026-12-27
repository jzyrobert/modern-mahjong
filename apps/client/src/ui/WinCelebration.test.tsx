import { emptyState, reduce, type Seat } from '@mahjong/game-logic';
import type { PublicPlayer } from '@mahjong/protocol';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type LobbyState, useGame } from '../state/game';
import { DISMISS_MS } from './timing';
import { WinCelebration } from './WinCelebration';

const animState = vi.hoisted(() => ({
  fadeOutCalls: [] as Array<(() => void) | undefined>,
}));

vi.mock('../three/renderer', () => ({ useRenderer: () => 'classic' }));
vi.mock('./animations', async () => {
  const { useCallback } = await import('react');
  const { useReducedMotion } = await import('./tutorial/useReducedMotion');
  return {
    PULSE_TEMPO: { urgent: 450, state: 700, ambient: 1100 },
    usePulse: () => ({ interpolate: () => 0 }),
    useFadeInOut: () => {
      const reducedMotion = useReducedMotion();
      // Mirrors the real hook's identity change whenever reducedMotion toggles.
      const fadeOut = useCallback(
        (onComplete?: () => void) => {
          void reducedMotion;
          animState.fadeOutCalls.push(onComplete);
          onComplete?.();
        },
        [reducedMotion],
      );
      return { fade: 1, fadeOut };
    },
  };
});

vi.mock('react-native', () => {
  const View = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const Text = ({ children }: { children?: ReactNode }) => <span>{children}</span>;
  const Pressable = ({ children, onPress }: { children?: ReactNode; onPress?: () => void }) => (
    <button type="button" data-testid="win-backdrop" onClick={onPress}>
      {children}
    </button>
  );
  return {
    AccessibilityInfo: {
      isReduceMotionEnabled: () => Promise.resolve(false),
      addEventListener: () => ({ remove: () => {} }),
    },
    Animated: { View },
    Platform: { OS: 'web' },
    Pressable,
    Text,
    View,
  };
});

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

function player(seat: Seat, displayName: string): PublicPlayer {
  return { seat, playerId: `p${seat}`, displayName, isBot: false, connected: true };
}

const lobby = {
  players: [player(0, 'Ann'), player(1, 'Ben'), player(2, 'Cat'), player(3, 'Dan')],
} as LobbyState;

function makeWinState(seed: number, winner: Seat = 0, faan = 3) {
  const { state } = reduce(emptyState(), { t: 'startHand', seed });
  return {
    ...state,
    phase: 'resolved' as const,
    lastResult: {
      kind: 'win' as const,
      winner,
      from: winner,
      tile: state.hands[winner][0]!,
      selfDraw: true,
      faan,
      breakdown: [],
    },
  };
}

describe('WinCelebration lifecycle', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    animState.fadeOutCalls = [];
    useGame.getState().reset();
    useGame.setState({ lobby, you: 1 });
    useGame.getState().setSettings({ animations: true });
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    useGame.getState().reset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('does not re-open a dismissed celebration when reducedMotion toggles', async () => {
    useGame.setState({ state: makeWinState(42) });
    await act(async () => {
      root.render(<WinCelebration />);
    });
    expect(host.querySelector('[data-testid="win-backdrop"]')).not.toBeNull();

    // Auto-dismiss after DISMISS_MS.
    await act(async () => {
      vi.advanceTimersByTime(DISMISS_MS);
    });
    expect(host.querySelector('[data-testid="win-backdrop"]')).toBeNull();
    expect(animState.fadeOutCalls).toHaveLength(1);

    // Flipping animations toggles reducedMotion and gives fadeOut a new identity.
    await act(async () => {
      useGame.getState().setSettings({ animations: false });
    });
    expect(host.querySelector('[data-testid="win-backdrop"]')).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(DISMISS_MS);
    });
    expect(animState.fadeOutCalls).toHaveLength(1);

    // A genuinely new win still opens normally.
    await act(async () => {
      useGame.setState({ state: makeWinState(42, 1, 5) });
    });
    expect(host.querySelector('[data-testid="win-backdrop"]')).not.toBeNull();
  });

  it('clears the auto-dismiss timer when dismissed by tap', async () => {
    useGame.setState({ state: makeWinState(42) });
    await act(async () => {
      root.render(<WinCelebration />);
    });
    const backdrop = host.querySelector('[data-testid="win-backdrop"]') as HTMLButtonElement | null;
    expect(backdrop).not.toBeNull();

    await act(async () => {
      backdrop?.click();
    });
    expect(host.querySelector('[data-testid="win-backdrop"]')).toBeNull();
    expect(animState.fadeOutCalls).toHaveLength(1);

    // Advancing past DISMISS_MS must not invoke fadeOut a second time.
    await act(async () => {
      vi.advanceTimersByTime(DISMISS_MS * 2);
    });
    expect(animState.fadeOutCalls).toHaveLength(1);
  });
});
