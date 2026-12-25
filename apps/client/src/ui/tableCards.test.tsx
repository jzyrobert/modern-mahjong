import { type Seat, emptyState, reduce } from '@mahjong/game-logic';
import type { PublicPlayer } from '@mahjong/protocol';
import { type ReactNode, act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { type LobbyState, useGame } from '../state/game';
import { DiceCeremony } from './DiceCeremony';
import { WinCelebration } from './WinCelebration';
import { ClaimAnnouncementToast } from './match/ClaimAnnouncementToast';

const renderer = vi.hoisted(() => ({ value: 'classic' }));
vi.mock('../three/renderer', () => ({ useRenderer: () => renderer.value }));
vi.mock('./animations', () => ({
  PULSE_TEMPO: {},
  useFadeInOut: () => ({ fade: 1, fadeOut: () => {} }),
  usePulse: () => ({ interpolate: () => 0 }),
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('react-native', () => {
  const box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const still = () => ({ start: () => {} });
  class Value {
    setValue() {}
    interpolate() {
      return 0;
    }
  }
  return {
    Platform: { OS: 'web' },
    Pressable: box,
    Text: box,
    View: box,
    useWindowDimensions: () => ({ width: 412, height: 915 }),
    Easing: { out: () => 0, in: () => 0 },
    Animated: { View: box, Value, sequence: still, delay: still, spring: still, timing: still },
  };
});

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

let root: DomRoot;
let host: HTMLElement;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (container: Element) => DomRoot;
  };
  host = document.createElement('div');
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  useGame.getState().reset();
  vi.unstubAllGlobals();
});

function player(seat: Seat, displayName: string): PublicPlayer {
  return { seat, playerId: `p${seat}`, displayName, isBot: false, connected: true };
}

const lobby = {
  players: [player(0, 'Ann'), player(1, 'Ben'), player(2, 'Cat'), player(3, 'Dan')],
} as LobbyState;

/** All the text a card shows. */
async function read(card: ReactNode): Promise<string> {
  await act(async () => root.render(card));
  return host.textContent ?? '';
}

test.each(['classic', '3d'])('the %s dice card shows this hand’s winds', async (value) => {
  renderer.value = value;
  // Seed 42: seat 2 rolls highest and deals.
  const { state } = reduce(emptyState(), { t: 'startHand', seed: 42 });
  expect(state.dealer).toBe(2);
  useGame.setState({ state, lobby });

  const text = await read(<DiceCeremony />);
  for (const label of ['東 Cat', '南 Dan', '西 Ann', '北 Ben']) expect(text).toContain(label);
  expect(text).toContain('Dealer 東 Cat');
});

test('the win card names the player who threw the winning tile', async () => {
  renderer.value = 'classic';
  const { state } = reduce(emptyState(), { t: 'startHand', seed: 42 });
  const wonOff = (from: Seat) =>
    useGame.setState({
      you: 1,
      lobby,
      state: {
        ...state,
        phase: 'resolved',
        lastResult: {
          kind: 'win',
          winner: 0,
          from,
          tile: state.hands[0][0]!,
          selfDraw: false,
          faan: 3,
          breakdown: [],
        },
      },
    });

  wonOff(3);
  expect(await read(<WinCelebration />)).toContain('Discarded by Dan');
  wonOff(1);
  expect(await read(<WinCelebration />)).toContain('Discarded by you');
});

test.each([
  ['mandarin', 'Peng'],
  ['cantonese', 'Pung'],
] as const)('the claim banner speaks %s claim terms', async (terminology, call) => {
  useGame.getState().setSettings({ terminology });
  useGame.setState({ lobby });
  await read(<ClaimAnnouncementToast />);
  await act(async () => useGame.getState().flashClaimAnnouncement({ seat: 2, kind: 'peng' }));
  expect(host.textContent?.toLowerCase()).toContain(call.toLowerCase());
  expect(host.textContent).toContain('Cat');
});
