import { DEFAULT_RULES, type Tile, emptyState } from '@mahjong/game-logic';
import type { ServerMessage } from '@mahjong/protocol';
import { type ReactElement, act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRecorder } from '../replay/recorder';
import { useGame } from '../state/game';
import { useTutorial } from '../state/tutorial';
import { activeDvrFrame, createSpectatorDvr, stepBackward } from '../ui/match/spectatorDvr';
import type { JoinInfo } from './join-info';
import { clearAllReconnectTokens, getReconnectToken } from './reconnect-token';
import type { Transport } from './transport';
import { useWireRouter } from './use-wire-router';

interface ReactDomRoot {
  render(element: ReactElement): void;
  unmount(): void;
}

const {
  routerReplaceMock,
  playTileClickMock,
  playDiceRollMock,
  playWinFanfareMock,
  statsOnEventsMock,
  saveSoloSnapshotMock,
} = vi.hoisted(() => ({
  routerReplaceMock: vi.fn(),
  playTileClickMock: vi.fn(),
  playDiceRollMock: vi.fn(),
  playWinFanfareMock: vi.fn(),
  statsOnEventsMock: vi.fn(),
  saveSoloSnapshotMock: vi.fn(),
}));

vi.mock('expo-router', () => ({
  router: { replace: routerReplaceMock },
}));

vi.mock('../sound', () => ({
  playTileClick: playTileClickMock,
  playDiceRoll: playDiceRollMock,
  playWinFanfare: playWinFanfareMock,
}));

vi.mock('./stats', () => ({
  statsOnEvents: statsOnEventsMock,
}));

vi.mock('../state/solo-persist', () => ({
  saveSoloSnapshot: saveSoloSnapshotMock,
}));

const TILE_1M: Tile = { kind: 'suit', suit: 'man', rank: 1, copy: 0 };
const TILE_2M: Tile = { kind: 'suit', suit: 'man', rank: 2, copy: 0 };

function createMockTransport() {
  const listeners = new Set<(m: ServerMessage) => void>();
  const transport: Transport = {
    status: () => 'open',
    send: vi.fn(),
    close: vi.fn(),
    onMessage: (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    onStatus: () => () => {},
  };
  const emit = (msg: ServerMessage) => {
    for (const cb of listeners) cb(msg);
  };
  return { transport, emit };
}

interface HarnessProps {
  transport: Transport | null;
  reconnectInfoRef: { current: JoinInfo | null };
  lastMeaningfulClaimRef: { current: number };
  claimRaceWindowMs: number;
  teardown: () => void;
}

function Harness(props: HarnessProps) {
  useWireRouter(props);
  return null;
}

async function createDomRoot(container: Element): Promise<ReactDomRoot> {
  const mod = (await import('react-dom/client' as string)) as {
    createRoot: (el: Element) => ReactDomRoot;
  };
  return mod.createRoot(container);
}

describe('useWireRouter', () => {
  let container: HTMLDivElement;
  let root: ReactDomRoot;

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    useGame.getState().reset();
    useRecorder.getState().finalizeMatch(false, 50);
    useTutorial.getState().dismiss();
    clearAllReconnectTokens();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = await createDomRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  async function mount(props: HarnessProps) {
    await act(async () => {
      root.render(createElement(Harness, props));
    });
  }

  it('routes state updates, stores reconnectToken for online rooms, and skips tokens for solo', async () => {
    const { transport, emit } = createMockTransport();
    const reconnectInfoRef: { current: JoinInfo | null } = {
      current: { kind: 'online', code: 'ABCDE' },
    };
    const lastMeaningfulClaimRef = { current: 0 };
    const teardown = vi.fn();

    await mount({
      transport,
      reconnectInfoRef,
      lastMeaningfulClaimRef,
      claimRaceWindowMs: 4_000,
      teardown,
    });

    const state = emptyState(DEFAULT_RULES);
    await act(async () => {
      emit({ t: 'state', state, you: 1, reconnectToken: 'tok-secret-1' });
    });

    expect(useGame.getState().you).toBe(1);
    expect(useGame.getState().state).toEqual(state);
    expect(getReconnectToken('ABCDE')).toBe('tok-secret-1');
    expect(useRecorder.getState().draft?.header.matchCode).toBe('ABCDE');
    expect(saveSoloSnapshotMock).not.toHaveBeenCalled();

    // Solo sessions persist solo snapshot on state updates and never stash a reconnectToken.
    reconnectInfoRef.current = { kind: 'solo' };
    await act(async () => {
      emit({
        t: 'lobby',
        players: [{ playerId: 'p0', displayName: 'You', seat: 0, connected: true, isBot: false }],
        host: 'p0',
        rules: DEFAULT_RULES,
      });
      emit({ t: 'state', state, you: 0, reconnectToken: 'ignored-solo-token' });
    });
    expect(saveSoloSnapshotMock).toHaveBeenCalled();
    expect(getReconnectToken('SOLO')).toBeUndefined();
  });

  it('triggers sound cues, draw animation, auto-discard suppression, and claim announcements on delta', async () => {
    const { transport, emit } = createMockTransport();
    const reconnectInfoRef: { current: JoinInfo | null } = {
      current: { kind: 'online', code: 'ROOM1' },
    };
    const lastMeaningfulClaimRef = { current: 0 };

    await mount({
      transport,
      reconnectInfoRef,
      lastMeaningfulClaimRef,
      claimRaceWindowMs: 4_000,
      teardown: vi.fn(),
    });

    const state = emptyState(DEFAULT_RULES);
    await act(async () => {
      emit({ t: 'state', state, you: 0 });
      emit({
        t: 'delta',
        state,
        events: [
          {
            t: 'opened',
            rolls: { dice: { 0: [3, 4] }, breakPosition: 7, fullRoll: true },
          },
          { t: 'drew', seat: 0, tile: TILE_1M },
          { t: 'discarded', seat: 1, tile: TILE_2M },
          {
            t: 'claimsResolved',
            result: { kind: 'win', seat: 2, claim: { kind: 'peng' } },
          },
          { t: 'gangDeclared', seat: 3, kind: 'concealed' },
          {
            t: 'won',
            seat: 0,
            from: 0,
            tile: TILE_1M,
            selfDraw: true,
            faan: 3,
            breakdown: [],
          },
        ],
      });
    });

    expect(playDiceRollMock).toHaveBeenCalledTimes(1);
    // discarded + peng claimsResolved + gangDeclared = 3 clacks
    expect(playTileClickMock).toHaveBeenCalledTimes(3);
    expect(playWinFanfareMock).toHaveBeenCalledTimes(1);
    expect(useGame.getState().drawAnimation?.tile).toEqual(TILE_1M);
    expect(useGame.getState().claimAnnouncement).toMatchObject({ seat: 2, kind: 'peng' });
    expect(statsOnEventsMock).toHaveBeenCalledTimes(1);

    // Auto-discard signature (`drew` followed immediately by own `discarded`) suppresses drawAnimation.
    useGame.getState().clearDrawAnimation();
    await act(async () => {
      emit({
        t: 'delta',
        state,
        events: [
          { t: 'drew', seat: 0, tile: TILE_2M },
          { t: 'discarded', seat: 0, tile: TILE_2M },
        ],
      });
    });
    expect(useGame.getState().drawAnimation).toBeNull();
  });

  it('handles pong no-op, chat routing, PHASE claim-missed race, and HOST_LEFT teardown', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { transport, emit } = createMockTransport();
    const reconnectInfoRef: { current: JoinInfo | null } = {
      current: { kind: 'online', code: 'ROOM2' },
    };
    const lastMeaningfulClaimRef = { current: Date.now() };
    const teardown = vi.fn();

    await mount({
      transport,
      reconnectInfoRef,
      lastMeaningfulClaimRef,
      claimRaceWindowMs: 5_000,
      teardown,
    });

    // Pong is a silent no-op and does not trigger solo snapshot persistence.
    await act(async () => {
      emit({ t: 'pong' });
      emit({ t: 'chat', from: 1, text: 'nice hand', ts: 1234 });
    });
    expect(useGame.getState().chats).toEqual([{ seq: 0, from: 1, text: 'nice hand', ts: 1234 }]);
    expect(saveSoloSnapshotMock).not.toHaveBeenCalled();

    // Recent PHASE error flashes claim-missed toast and resets ref to 0.
    const seqBefore = useGame.getState().claimMissedSeq;
    await act(async () => {
      emit({ t: 'error', code: 'PHASE', detail: 'claim closed' });
    });
    expect(useGame.getState().claimMissedSeq).toBe(seqBefore + 1);
    expect(lastMeaningfulClaimRef.current).toBe(0);

    // A second PHASE error with ref === 0 does not re-flash.
    await act(async () => {
      emit({ t: 'error', code: 'PHASE', detail: 'out of turn' });
    });
    expect(useGame.getState().claimMissedSeq).toBe(seqBefore + 1);

    // HOST_LEFT closes transport, tears down match, and navigates back to '/'.
    await act(async () => {
      emit({ t: 'error', code: 'HOST_LEFT', detail: 'host disconnected' });
    });
    expect(transport.close).toHaveBeenCalledTimes(1);
    expect(teardown).toHaveBeenCalledTimes(1);
    expect(routerReplaceMock).toHaveBeenCalledWith('/');
    expect(useGame.getState().roomNotice).toBe('The host left, so the match has ended.');
    expect(warnSpy).toHaveBeenCalled();
  });

  it('handles KICKED by closing transport, tearing down, storing roomNotice, and returning to lobby', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { transport, emit } = createMockTransport();
    const reconnectInfoRef: { current: JoinInfo | null } = {
      current: { kind: 'online', code: 'ROOM3' },
    };
    const lastMeaningfulClaimRef = { current: 0 };
    const teardown = vi.fn();

    await mount({
      transport,
      reconnectInfoRef,
      lastMeaningfulClaimRef,
      claimRaceWindowMs: 5_000,
      teardown,
    });

    await act(async () => {
      emit({ t: 'error', code: 'KICKED', detail: 'Removed by room host' });
    });

    expect(transport.close).toHaveBeenCalledTimes(1);
    expect(teardown).toHaveBeenCalledTimes(1);
    expect(routerReplaceMock).toHaveBeenCalledWith('/');
    expect(useGame.getState().roomNotice).toBe('Removed by room host');
  });

  it('stores typed recentFrames on mid-hand spectator join and immediately seeds Spectator DVR', async () => {
    const { transport, emit } = createMockTransport();
    const reconnectInfoRef: { current: JoinInfo | null } = {
      current: { kind: 'online', code: 'SPEC1' },
    };

    await mount({
      transport,
      reconnectInfoRef,
      lastMeaningfulClaimRef: { current: 0 },
      claimRaceWindowMs: 4_000,
      teardown: vi.fn(),
    });

    const f1 = { ...emptyState(DEFAULT_RULES), phase: 'turn' as const, seed: 77, turn: 0 as const };
    const f2 = { ...emptyState(DEFAULT_RULES), phase: 'turn' as const, seed: 77, turn: 1 as const };
    const f3 = { ...emptyState(DEFAULT_RULES), phase: 'turn' as const, seed: 77, turn: 2 as const };

    await act(async () => {
      emit({
        t: 'state',
        state: f3,
        you: 'spectator',
        recentFrames: [
          { seq: 1, state: f1 },
          { seq: 2, state: f2 },
        ],
      });
    });

    const stored = useGame.getState().spectatorRecentFrames;
    expect(stored).toHaveLength(2);
    expect(stored?.[0]?.seq).toBe(1);
    expect(stored?.[1]?.seq).toBe(2);

    // Verify Spectator DVR seeds immediately and rewinds to frame 2 cleanly.
    const dvr = createSpectatorDvr(useGame.getState().state!, stored);
    expect(activeDvrFrame(dvr).totalFrames).toBe(3);
    expect(activeDvrFrame(dvr).isLive).toBe(true);
    const rewound = stepBackward(dvr);
    expect(activeDvrFrame(rewound).state.turn).toBe(1);
    expect(activeDvrFrame(rewound).turnsBehind).toBe(1);
  });
});
