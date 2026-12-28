import { emptyState, reduce, type Seat } from '@mahjong/game-logic';
import type { PublicPlayer } from '@mahjong/protocol';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type LobbyState, useGame } from '../state/game';
import { DiceCeremony } from './DiceCeremony';
import { DISMISS_MS } from './timing';

const mocks = vi.hoisted(() => ({
  renderer: '3d' as 'classic' | '3d',
  insetsTop: 59,
  bandShortCalls: [] as Array<[number, number, number | undefined]>,
  fadeOutCalls: [] as Array<(() => void) | undefined>,
  registrySet: vi.fn(),
  registryRoot: { current: null as unknown },
}));

vi.mock('../sound', () => ({ startShuffle: () => () => {} }));
vi.mock('../three/renderer', () => ({ useRenderer: () => mocks.renderer }));
vi.mock('../three/entry', () => ({
  portraitDiceBandShort: (vw: number, vh: number, topInset?: number) => {
    mocks.bandShortCalls.push([vw, vh, topInset]);
    return false;
  },
  portraitDiceLessonTop: () => null,
  portraitHeldHandTop: () => null,
  portraitStripBottom: () => null,
}));
vi.mock('./animations', () => ({
  useFadeInOut: () => ({
    fade: 1,
    fadeOut: (onComplete?: () => void) => {
      mocks.fadeOutCalls.push(onComplete);
      onComplete?.();
    },
  }),
}));
vi.mock('./tutorial/useReducedMotion', () => ({ useReducedMotion: () => false }));
vi.mock('./tutorial/TargetRegistry', () => ({
  useTargetRegistry: () => ({
    set: mocks.registrySet,
    rootRef: mocks.registryRoot,
  }),
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: mocks.insetsTop, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('react-native', () => {
  const View = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const Text = ({ children }: { children?: ReactNode }) => <span>{children}</span>;
  const Pressable = ({
    children,
    onPress,
    testID,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    testID?: string;
  }) => (
    <button type="button" data-testid={testID} onClick={onPress}>
      {children}
    </button>
  );
  const still = () => ({ start: () => {} });
  class Value {
    setValue() {}
    interpolate() {
      return 0;
    }
  }
  return {
    Animated: { View, Value, sequence: still, delay: still, spring: still, timing: still },
    Easing: { out: () => 0, in: () => 0 },
    Platform: { OS: 'web' },
    Pressable,
    Text,
    View,
    useWindowDimensions: () => ({ width: 412, height: 915 }),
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

describe('DiceCeremony lifecycle and layout', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.renderer = '3d';
    mocks.insetsTop = 59;
    mocks.bandShortCalls = [];
    mocks.fadeOutCalls = [];
    mocks.registrySet.mockReset();
    mocks.registryRoot.current = null;
    useGame.getState().reset();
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

  it('passes insets.top to portraitDiceBandShort in glass mode', async () => {
    const { state } = reduce(emptyState(), { t: 'startHand', seed: 101 });
    useGame.setState({ state, lobby });

    await act(async () => {
      root.render(<DiceCeremony />);
    });

    expect(mocks.bandShortCalls.length).toBeGreaterThan(0);
    expect(mocks.bandShortCalls[mocks.bandShortCalls.length - 1]).toEqual([412, 915, 59]);
  });

  it('clears dice-ceremony target from TargetRegistry when hidden', async () => {
    const { state } = reduce(emptyState(), { t: 'startHand', seed: 102 });
    useGame.setState({ state, lobby });

    await act(async () => {
      root.render(<DiceCeremony />);
    });
    expect(host.querySelector('[data-testid="dice-ceremony"]')).not.toBeNull();
    mocks.registrySet.mockClear();

    await act(async () => {
      useGame.setState({ state: { ...state, openingRolls: undefined } });
    });
    expect(host.querySelector('[data-testid="dice-ceremony"]')).toBeNull();
    expect(mocks.registrySet).toHaveBeenCalledWith('dice-ceremony', null);
  });

  it('cancels the auto-dismiss timer when manually tapped and clears the target rect', async () => {
    const { state } = reduce(emptyState(), { t: 'startHand', seed: 103 });
    useGame.setState({ state, lobby });

    await act(async () => {
      root.render(<DiceCeremony />);
    });
    const backdrop = host.querySelector(
      '[data-testid="dice-ceremony"]',
    ) as HTMLButtonElement | null;
    expect(backdrop).not.toBeNull();
    mocks.registrySet.mockClear();

    await act(async () => {
      backdrop?.click();
    });
    expect(host.querySelector('[data-testid="dice-ceremony"]')).toBeNull();
    expect(mocks.fadeOutCalls).toHaveLength(1);
    expect(mocks.registrySet).toHaveBeenCalledWith('dice-ceremony', null);

    await act(async () => {
      vi.advanceTimersByTime(DISMISS_MS * 2);
    });
    expect(mocks.fadeOutCalls).toHaveLength(1);
  });
});
