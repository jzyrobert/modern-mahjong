import {
  type Action,
  buildWall,
  type Claim,
  DEFAULT_RULES,
  type Event,
  emptyState,
  type GameState,
  reduce,
  type Tile,
} from '@mahjong/game-logic';
import { emptyMatchStats } from '@mahjong/match-session';
import type { PublicPlayer, ServerMessage } from '@mahjong/protocol';
import { act, createElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '../i18n';
import { useRecorder } from '../replay/recorder';
import { listHeaders } from '../replay/storage';
import { useGame } from '../state/game';
import { useTutorial } from '../state/tutorial';
import { activeDvrFrame, createSpectatorDvr, stepBackward } from '../ui/match/spectatorDvr';
import type { JoinInfo } from './join-info';
import { clearAllReconnectTokens, getReconnectToken } from './reconnect-token';
import { roomClosedNotice } from './refusal';
import type { Transport } from './transport';
import { useWireRouter } from './use-wire-router';

interface ReactDomRoot {
  render(element: ReactElement): void;
  unmount(): void;
}

const {
  routerDismissToMock,
  playTileClickMock,
  playDiceRollMock,
  playWinFanfareMock,
  statsOnEventsMock,
  saveSoloSnapshotMock,
} = vi.hoisted(() => ({
  routerDismissToMock: vi.fn(),
  playTileClickMock: vi.fn(),
  playDiceRollMock: vi.fn(),
  playWinFanfareMock: vi.fn(),
  statsOnEventsMock: vi.fn(),
  saveSoloSnapshotMock: vi.fn(),
}));

vi.mock('expo-router', () => ({
  router: { dismissTo: routerDismissToMock },
}));

vi.mock('../sound', () => ({
  playTileClick: playTileClickMock,
  playDiceRoll: playDiceRollMock,
  playWinFanfare: playWinFanfareMock,
}));

vi.mock('./stats', () => ({
  statsOnEvents: statsOnEventsMock,
  statsOnTable: vi.fn(),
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
  onRefused?: (code: string) => void;
}

function Harness({ onRefused = () => {}, ...props }: HarnessProps) {
  useWireRouter({ ...props, onRefused });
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
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    useGame.getState().reset();
    useGame.setState((s) => ({
      // Outlives `reset()`, so that the lobby can say why a room closed.
      roomNotice: null,
      settings: { ...s.settings, locale: 'en', autoRecordReplays: false },
    }));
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
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function mount(props: HarnessProps) {
    await act(async () => {
      root.render(createElement(Harness, props));
    });
  }

  it('routes state updates, stores reconnectToken for online rooms, and skips tokens for solo', async () => {
    const { transport, emit } = createMockTransport();
    const join = { kind: 'online', host: 'https://server.test', code: 'ABCDE' } as const;
    const reconnectInfoRef: { current: JoinInfo | null } = { current: join };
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
    expect(getReconnectToken(join)).toBe('tok-secret-1');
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
    expect(Object.values({ ...sessionStorage })).toEqual(['tok-secret-1']);
  });

  it('saves the hand results of a solo match along with its state', async () => {
    const { transport, emit } = createMockTransport();
    const matchStats = { ...emptyMatchStats(), totalHands: 3, draws: 1 };

    await mount({
      transport: Object.assign(transport, { matchStats: () => matchStats }),
      reconnectInfoRef: { current: { kind: 'solo' } },
      lastMeaningfulClaimRef: { current: 0 },
      claimRaceWindowMs: 4_000,
      teardown: vi.fn(),
    });
    await act(async () => {
      emit({ t: 'state', state: emptyState(DEFAULT_RULES), you: 0 });
      emit({ t: 'lobby', players: [], host: null, rules: DEFAULT_RULES });
    });

    expect(saveSoloSnapshotMock).toHaveBeenCalledWith(expect.objectContaining({ matchStats }));
  });

  it('leaves the hand of a lesson out of the saved match, and saves the hands played after it', async () => {
    const { transport, emit } = createMockTransport();
    const reconnectInfoRef = { current: { kind: 'solo', lesson: true } as JoinInfo | null };
    await mount({
      transport,
      reconnectInfoRef,
      lastMeaningfulClaimRef: { current: 0 },
      claimRaceWindowMs: 4_000,
      teardown: vi.fn(),
    });
    useTutorial.getState().begin('basics');
    const seed = useTutorial.getState().lessonSeed!;
    const state: GameState = { ...emptyState(DEFAULT_RULES), phase: 'turn', seed };

    await act(async () => {
      emit({ t: 'state', state, you: 0 });
      emit({ t: 'lobby', players: [], host: null, rules: DEFAULT_RULES });
      emit({ t: 'delta', state, events: [{ t: 'drew', seat: 0, tile: TILE_1M }] });
    });
    useTutorial.getState().dismiss();
    await act(async () =>
      emit({ t: 'delta', state, events: [{ t: 'discarded', seat: 0, tile: TILE_1M }] }),
    );
    expect(saveSoloSnapshotMock).not.toHaveBeenCalled();

    const next = { ...state, seed: seed + 1 };
    await act(async () =>
      emit({ t: 'delta', state: next, events: [{ t: 'handStarted', seed: next.seed }] }),
    );
    expect(saveSoloSnapshotMock).toHaveBeenCalledTimes(1);
  });

  it('records each hand as it ends, and a rematch as a match of its own', async () => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    useGame.setState((s) => ({ settings: { ...s.settings, autoRecordReplays: true } }));
    const { transport, emit } = createMockTransport();
    await mount({
      transport,
      reconnectInfoRef: { current: { kind: 'online', host: 'https://server.test', code: 'ABCDE' } },
      lastMeaningfulClaimRef: { current: 0 },
      claimRaceWindowMs: 4_000,
      teardown: vi.fn(),
    });
    const table = (over: Partial<GameState>): GameState => ({
      ...emptyState({ ...DEFAULT_RULES, matchLength: 'east' }),
      phase: 'turn',
      dealer: 3,
      roundStartDealer: 0,
      ...over,
    });
    const win = { tile: TILE_1M, selfDraw: false, faan: 3, breakdown: [] };
    const alice: PublicPlayer = {
      playerId: 'p0',
      displayName: 'Alice',
      seat: 0,
      connected: true,
      isBot: false,
    };
    const saved = () => listHeaders().map((h) => [h.finalScoreboard[0], h.players[0]?.displayName]);

    await act(async () => {
      emit({ t: 'state', state: table({ seed: 1 }), you: 0 });
      emit({ t: 'lobby', players: [alice], host: 'p0', rules: DEFAULT_RULES });
      emit({
        t: 'delta',
        state: table({
          seed: 1,
          phase: 'resolved',
          lastResult: { kind: 'win', winner: 0, from: 3, ...win },
          scoreboard: { 0: 8, 1: 0, 2: 0, 3: -8 },
        }),
        events: [{ t: 'won', seat: 0, from: 3, ...win }],
      });
    });
    vi.advanceTimersByTime(0);
    // Nobody left: this is what is there if the app is closed now.
    expect(saved()).toEqual([[8, 'Alice']]);

    const rematch = table({ seed: 2, dealer: 0 });
    await act(async () => {
      emit({ t: 'delta', state: rematch, events: [{ t: 'handStarted', seed: 2 }] });
      emit({
        t: 'delta',
        state: {
          ...rematch,
          phase: 'resolved',
          lastResult: { kind: 'win', winner: 3, from: 0, ...win },
          scoreboard: { 0: -4, 1: 0, 2: 0, 3: 4 },
        },
        events: [{ t: 'won', seat: 3, from: 0, ...win }],
      });
    });
    vi.advanceTimersByTime(0);
    expect(saved()).toEqual([
      [-4, 'Alice'],
      [8, 'Alice'],
    ]);
    expect(listHeaders().map((h) => h.handsPlayed)).toEqual([1, 0]);
  });

  it('starts a new recording when the rematch began while this client was away', async () => {
    const { transport, emit } = createMockTransport();
    await mount({
      transport,
      reconnectInfoRef: { current: { kind: 'online', host: 'https://server.test', code: 'ABCDE' } },
      lastMeaningfulClaimRef: { current: 0 },
      claimRaceWindowMs: 4_000,
      teardown: vi.fn(),
    });
    const over: GameState = {
      ...emptyState({ ...DEFAULT_RULES, matchLength: 'east' }),
      phase: 'resolved',
      seed: 1,
      dealer: 3,
      roundStartDealer: 0,
      lastResult: {
        kind: 'win',
        winner: 1,
        from: 3,
        tile: TILE_1M,
        selfDraw: false,
        faan: 3,
        breakdown: [],
      },
    };
    await act(async () => emit({ t: 'state', state: over, you: 0 }));
    const finished = useRecorder.getState().draft?.header.id;
    const next: GameState = { ...emptyState(over.rules), phase: 'turn', seed: 2 };
    await act(async () => emit({ t: 'state', state: next, you: 0 }));

    const { header, frames } = useRecorder.getState().draft!;
    expect(header.id).not.toBe(finished);
    expect(frames.map((f) => f.events)).toEqual([[], [{ t: 'handStarted', seed: 2 }]]);
  });

  it('triggers sound cues, draw animation, auto-discard suppression, and claim announcements on delta', async () => {
    const { transport, emit } = createMockTransport();
    const reconnectInfoRef: { current: JoinInfo | null } = {
      current: { kind: 'online', host: 'https://server.test', code: 'ROOM1' },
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

  it('clacks once for each gang, whichever way it is made', async () => {
    const { transport, emit } = createMockTransport();
    await mount({
      transport,
      reconnectInfoRef: { current: { kind: 'online', host: 'https://server.test', code: 'ROOM1' } },
      lastMeaningfulClaimRef: { current: 0 },
      claimRaceWindowMs: 4_000,
      teardown: vi.fn(),
    });
    const wall = buildWall();
    const ones = wall.filter((t) => t.kind === 'suit' && t.suit === 'man' && t.rank === 1);
    const rest = wall.filter((t) => !ones.includes(t));
    let state: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      hasDrawn: true,
      hands: {
        0: [ones[3]!, ...rest.splice(0, 13)],
        1: [...ones.slice(0, 3), ...rest.splice(0, 10)],
        2: rest.splice(0, 13),
        3: rest.splice(0, 13),
      },
      deadWall: rest.splice(0, 14),
      wall: rest,
    };
    const now = 1_000;
    const play = (action: Action): Event[] => {
      const result = reduce(state, action, now);
      state = result.state;
      return result.events;
    };
    play({ t: 'discard', seat: 0, tile: ones[3]! });
    // The engine reports a claimed gang as two events, in one delta.
    const exposed = [
      ...play({ t: 'declareClaim', seat: 1, claim: { kind: 'gang' } }),
      ...play({ t: 'resolveClaims', nowMs: now }),
    ];
    expect(exposed).toEqual([
      { t: 'claimsResolved', result: { kind: 'win', seat: 1, claim: { kind: 'gang' } } },
      { t: 'gangDeclared', seat: 1, kind: 'exposed' },
    ]);
    await act(async () => emit({ t: 'state', state, you: 0 }));
    const expectOneClack = async (...events: Event[]) => {
      playTileClickMock.mockClear();
      await act(async () => emit({ t: 'delta', state, events }));
      expect(playTileClickMock, JSON.stringify(events)).toHaveBeenCalledTimes(1);
    };

    await expectOneClack(...exposed);
    const announcement = useGame.getState().claimAnnouncement;
    expect(announcement).toMatchObject({ seat: 1, kind: 'gang', seq: 1 });

    await expectOneClack({ t: 'gangDeclared', seat: 1, kind: 'concealed' });
    await expectOneClack({ t: 'gangDeclared', seat: 1, kind: 'promoted' });
    // One that could have been robbed, but wasn't.
    await expectOneClack(
      { t: 'claimsResolved', result: { kind: 'pass' } },
      { t: 'gangDeclared', seat: 1, kind: 'promoted' },
    );
    expect(useGame.getState().claimAnnouncement).toBe(announcement);

    const melds: Exclude<Claim, { kind: 'pass' }>[] = [
      { kind: 'chi', with: [TILE_1M, TILE_2M] },
      { kind: 'peng' },
    ];
    for (const claim of melds) {
      await expectOneClack({ t: 'claimsResolved', result: { kind: 'win', seat: 2, claim } });
      expect(useGame.getState().claimAnnouncement).toMatchObject({ seat: 2, kind: claim.kind });
    }
  });

  it('handles pong no-op, chat routing, PHASE claim-missed race, and HOST_LEFT teardown', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { transport, emit } = createMockTransport();
    const reconnectInfoRef: { current: JoinInfo | null } = {
      current: { kind: 'online', host: 'https://server.test', code: 'ROOM2' },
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
      emit({ t: 'state', state: emptyState(DEFAULT_RULES), you: 1 });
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
    expect(routerDismissToMock).toHaveBeenCalledWith('/');
    expect(useGame.getState().roomNotice).toBe('The host left, so the match has ended.');
    expect(warnSpy).toHaveBeenCalled();
  });

  it.each(['HOST_LEFT', 'KICKED', 'ROOM_EXPIRED'])(
    'handles %s by tearing down, returning to the lobby and saying why',
    async (code) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      useGame.setState((s) => ({ settings: { ...s.settings, locale: 'zh-HK' } }));
      const { transport, emit } = createMockTransport();
      const teardown = vi.fn();

      await mount({
        transport,
        reconnectInfoRef: {
          current: { kind: 'online', host: 'https://server.test', code: 'ROOM3' },
        },
        lastMeaningfulClaimRef: { current: 0 },
        claimRaceWindowMs: 5_000,
        teardown,
      });
      await act(async () => {
        emit({ t: 'error', code, detail: 'in English' });
      });

      expect(transport.close).toHaveBeenCalledTimes(1);
      expect(teardown).toHaveBeenCalledTimes(1);
      expect(routerDismissToMock).toHaveBeenCalledWith('/');
      expect(useGame.getState().roomNotice).toBe(roomClosedNotice(code, getMessages('zh-HK')));
    },
  );

  it('treats an error as a refused join only while the server has not sent the match', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onRefused = vi.fn();
    const online = { kind: 'online', host: 'https://server.test', code: 'ROOM4' } as const;
    const join = async (kind: 'online' | 'solo') => {
      const { transport, emit } = createMockTransport();
      await mount({
        transport,
        reconnectInfoRef: { current: kind === 'solo' ? { kind } : online },
        lastMeaningfulClaimRef: { current: 0 },
        claimRaceWindowMs: 5_000,
        teardown: vi.fn(),
        onRefused,
      });
      return { transport, emit: (m: ServerMessage) => act(async () => emit(m)) };
    };
    const state = { t: 'state', state: emptyState(DEFAULT_RULES), you: 0 } as const;

    const refused = await join('online');
    await refused.emit({ t: 'error', code: 'SEAT_TAKEN' });
    expect(onRefused.mock.calls).toEqual([['SEAT_TAKEN']]);
    expect(refused.transport.close).toHaveBeenCalledTimes(1);

    const joined = await join('online');
    await joined.emit(state);
    await joined.emit({ t: 'error', code: 'RATE_LIMIT' });
    const solo = await join('solo');
    await solo.emit({ t: 'error', code: 'MATCH_COMPLETE' });
    expect(onRefused).toHaveBeenCalledTimes(1);
    expect(joined.transport.close).not.toHaveBeenCalled();
    expect(solo.transport.close).not.toHaveBeenCalled();
  });

  describe('messages for the room that arrive before the first state', () => {
    const quick = {
      kind: 'online',
      host: 'https://server.test',
      code: 'QUICK',
      quickMatch: true,
    } as const;
    const lobby: ServerMessage = {
      t: 'lobby',
      players: [{ playerId: 'p0', displayName: 'Ann', seat: 0, connected: true, isBot: false }],
      host: 'p0',
      rules: DEFAULT_RULES,
    };
    const state = { t: 'state', state: emptyState(DEFAULT_RULES), you: 0 } as const;
    const hostLeft = { t: 'error', code: 'HOST_LEFT' } as const;
    const teardown = vi.fn();
    const onRefused = vi.fn();

    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    const connect = async (join: JoinInfo) => {
      const { transport, emit } = createMockTransport();
      await mount({
        transport,
        reconnectInfoRef: { current: join },
        lastMeaningfulClaimRef: { current: 0 },
        claimRaceWindowMs: 5_000,
        teardown,
        onRefused,
      });
      return { transport, emit: (m: ServerMessage) => act(async () => emit(m)) };
    };

    it('keeps a new Quick Match going when the player before them cancels', async () => {
      const { transport, emit } = await connect(quick);
      await emit(lobby);
      expect(useGame.getState().lobby).toBeNull();
      await emit(hostLeft);
      expect(transport.close).not.toHaveBeenCalled();
      expect(teardown).not.toHaveBeenCalled();
      expect(onRefused).not.toHaveBeenCalled();
      expect(useGame.getState().roomNotice).toBeNull();

      await emit(state);
      await emit(lobby);
      expect(useGame.getState().you).toBe(0);
      expect(useGame.getState().lobby?.host).toBe('p0');

      // From here on the host is theirs.
      await emit(hostLeft);
      expect(transport.close).toHaveBeenCalledTimes(1);
      expect(teardown).toHaveBeenCalledTimes(1);
    });

    it('ignores them too with the table of an earlier match still in the store', async () => {
      const earlier = await connect({ ...quick, code: 'OLDER' });
      await earlier.emit(state);
      const { transport, emit } = await connect(quick);
      await emit(hostLeft);
      expect(transport.close).not.toHaveBeenCalled();
      expect(teardown).not.toHaveBeenCalled();
    });

    it('still refuses or removes a new Quick Match player', async () => {
      const full = await connect(quick);
      await full.emit(lobby);
      await full.emit({ t: 'error', code: 'ROOM_FULL' });
      expect(onRefused.mock.calls).toEqual([['ROOM_FULL']]);
      expect(useGame.getState().lobby).toBeNull();

      const kicked = await connect(quick);
      await kicked.emit({ t: 'error', code: 'KICKED' });
      expect(kicked.transport.close).toHaveBeenCalledTimes(1);
      expect(teardown).toHaveBeenCalledTimes(1);
    });

    it('still ends a Quick Match in play that closes during a reconnect', async () => {
      const first = await connect(quick);
      await first.emit(state);
      const again = await connect({ ...quick });
      await again.emit(lobby);
      expect(useGame.getState().lobby?.host).toBe('p0');
      await again.emit(hostLeft);
      expect(again.transport.close).toHaveBeenCalledTimes(1);
      expect(teardown).toHaveBeenCalledTimes(1);
    });

    it('leaves other joins as they were', async () => {
      const { transport, emit } = await connect({
        kind: 'online',
        host: 'https://server.test',
        code: 'ROOM5',
      });
      await emit(lobby);
      expect(useGame.getState().lobby?.host).toBe('p0');
      await emit(hostLeft);
      expect(transport.close).toHaveBeenCalledTimes(1);
      expect(teardown).toHaveBeenCalledTimes(1);
    });
  });

  it('stores typed recentFrames on mid-hand spectator join and immediately seeds Spectator DVR', async () => {
    const { transport, emit } = createMockTransport();
    const reconnectInfoRef: { current: JoinInfo | null } = {
      current: { kind: 'online', host: 'https://server.test', code: 'SPEC1' },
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

  it('gates recorderSaveHand to delta and state messages, never calling it on lobby messages', async () => {
    const origSaveHand = useRecorder.getState().saveHand;
    const saveHandSpy = vi.fn(origSaveHand);
    useRecorder.setState({ saveHand: saveHandSpy });
    try {
      useGame.setState((s) => ({ settings: { ...s.settings, autoRecordReplays: true } }));
      const { transport, emit } = createMockTransport();
      await mount({
        transport,
        reconnectInfoRef: {
          current: { kind: 'online', host: 'https://server.test', code: 'LOBBY' },
        },
        lastMeaningfulClaimRef: { current: 0 },
        claimRaceWindowMs: 4_000,
        teardown: vi.fn(),
      });

      const base = emptyState(DEFAULT_RULES);
      await act(async () => {
        emit({ t: 'state', state: base, you: 0 });
      });
      expect(saveHandSpy).toHaveBeenCalledTimes(1);

      saveHandSpy.mockClear();
      await act(async () => {
        emit({
          t: 'lobby',
          players: [
            { playerId: 'p0', displayName: 'Alice', seat: 0, connected: true, isBot: false },
          ],
          host: 'p0',
          rules: DEFAULT_RULES,
        });
      });
      expect(saveHandSpy).not.toHaveBeenCalled();

      await act(async () => {
        emit({
          t: 'delta',
          state: { ...base, phase: 'turn' },
          events: [{ t: 'handStarted', seed: 1 }],
        });
      });
      expect(saveHandSpy).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => {
        useRecorder.setState({ saveHand: origSaveHand });
      });
    }
  });

  it('verifies localSeat and spectate mode before reusing an existing replay draft on the same code', async () => {
    const first = createMockTransport();
    const playerJoin = { kind: 'online', host: 'https://server.test', code: 'SAME1' } as const;
    const reconnectInfoRef: { current: JoinInfo | null } = { current: playerJoin };
    const baseState: GameState = { ...emptyState(DEFAULT_RULES), phase: 'turn', seed: 11 };

    await mount({
      transport: first.transport,
      reconnectInfoRef,
      lastMeaningfulClaimRef: { current: 0 },
      claimRaceWindowMs: 4_000,
      teardown: vi.fn(),
    });

    await act(async () => {
      first.emit({ t: 'state', state: baseState, you: 0 });
      first.emit({
        t: 'delta',
        state: baseState,
        events: [{ t: 'drew', seat: 0, tile: TILE_1M }],
      });
    });
    const playerDraftId = useRecorder.getState().draft?.header.id;
    expect(useRecorder.getState().draft?.header.localSeat).toBe(0);
    expect(useRecorder.getState().draft?.frames).toHaveLength(2);

    // Same-seat reconnect preserves the existing draft.
    const reconnectSameSeat = createMockTransport();
    await mount({
      transport: reconnectSameSeat.transport,
      reconnectInfoRef,
      lastMeaningfulClaimRef: { current: 0 },
      claimRaceWindowMs: 4_000,
      teardown: vi.fn(),
    });
    await act(async () => {
      reconnectSameSeat.emit({ t: 'state', state: baseState, you: 0 });
    });
    expect(useRecorder.getState().draft?.header.id).toBe(playerDraftId);
    expect(useRecorder.getState().draft?.frames).toHaveLength(2);

    // Switching the same code to spectate=1 must NOT reuse the seated player's draft.
    const spectateTransport = createMockTransport();
    reconnectInfoRef.current = { ...playerJoin, spectate: true };
    await mount({
      transport: spectateTransport.transport,
      reconnectInfoRef,
      lastMeaningfulClaimRef: { current: 0 },
      claimRaceWindowMs: 4_000,
      teardown: vi.fn(),
    });
    await act(async () => {
      spectateTransport.emit({ t: 'state', state: baseState, you: 'spectator' });
    });
    const spectatorDraftId = useRecorder.getState().draft?.header.id;
    expect(spectatorDraftId).not.toBe(playerDraftId);
    expect(useRecorder.getState().draft?.header.localSeat).toBe('spectator');
    expect(useRecorder.getState().draft?.frames).toHaveLength(1);

    // Auto-spectator (spectate flag absent, still spectator) reconnect preserves spectator draft.
    const autoSpectateReconnect = createMockTransport();
    reconnectInfoRef.current = playerJoin;
    await mount({
      transport: autoSpectateReconnect.transport,
      reconnectInfoRef,
      lastMeaningfulClaimRef: { current: 0 },
      claimRaceWindowMs: 4_000,
      teardown: vi.fn(),
    });
    await act(async () => {
      autoSpectateReconnect.emit({ t: 'state', state: baseState, you: 'spectator' });
    });
    expect(useRecorder.getState().draft?.header.id).toBe(spectatorDraftId);

    // Upgrading from spectator to seated player on the same code starts a new seated draft.
    const seatedAgain = createMockTransport();
    await mount({
      transport: seatedAgain.transport,
      reconnectInfoRef,
      lastMeaningfulClaimRef: { current: 0 },
      claimRaceWindowMs: 4_000,
      teardown: vi.fn(),
    });
    await act(async () => {
      seatedAgain.emit({ t: 'state', state: baseState, you: 2 });
    });
    expect(useRecorder.getState().draft?.header.id).not.toBe(spectatorDraftId);
    expect(useRecorder.getState().draft?.header.localSeat).toBe(2);
    expect(useRecorder.getState().draft?.frames).toHaveLength(1);
  });

  it('starts recording on delta for Hand 2+ after a tutorial lesson ends', async () => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    useGame.setState((s) => ({ settings: { ...s.settings, autoRecordReplays: true } }));
    const { transport, emit } = createMockTransport();
    const reconnectInfoRef: { current: JoinInfo | null } = {
      current: { kind: 'solo', lesson: true },
    };

    await mount({
      transport,
      reconnectInfoRef,
      lastMeaningfulClaimRef: { current: 0 },
      claimRaceWindowMs: 4_000,
      teardown: vi.fn(),
    });

    useTutorial.getState().begin('basics');
    const lessonSeed = useTutorial.getState().lessonSeed!;
    const lessonState: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      seed: lessonSeed,
    };
    const players: PublicPlayer[] = [
      { playerId: 'p0', displayName: 'Alice', seat: 0, connected: true, isBot: false },
      { playerId: 'bot-1', displayName: 'Bot A', seat: 1, connected: true, isBot: true },
    ];

    await act(async () => {
      emit({ t: 'state', state: lessonState, you: 0 });
      emit({ t: 'lobby', players, host: 'p0', rules: DEFAULT_RULES });
      emit({ t: 'delta', state: lessonState, events: [{ t: 'drew', seat: 0, tile: TILE_1M }] });
    });
    expect(useRecorder.getState().draft).toBeNull();

    // User finishes/dismisses tutorial; lesson hand delta still stays unrecorded.
    useTutorial.getState().dismiss();
    await act(async () => {
      emit({
        t: 'delta',
        state: lessonState,
        events: [{ t: 'discarded', seat: 0, tile: TILE_1M }],
      });
    });
    expect(useRecorder.getState().draft).toBeNull();

    // Hand 2 starts on the same transport: recorder must start on delta and record normally.
    const hand2Start: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      seed: lessonSeed + 1,
    };
    const hand2Won: GameState = {
      ...hand2Start,
      phase: 'resolved',
      scoreboard: { 0: 8, 1: -8, 2: 0, 3: 0 },
      lastResult: {
        kind: 'win',
        winner: 0,
        from: 1,
        tile: TILE_1M,
        selfDraw: false,
        faan: 3,
        breakdown: [],
      },
    };
    await act(async () => {
      emit({
        t: 'delta',
        state: hand2Start,
        events: [{ t: 'handStarted', seed: hand2Start.seed }],
      });
      emit({
        t: 'delta',
        state: hand2Won,
        events: [
          {
            t: 'won',
            seat: 0,
            from: 1,
            tile: TILE_1M,
            selfDraw: false,
            faan: 3,
            breakdown: [],
          },
        ],
      });
    });
    vi.advanceTimersByTime(0);

    const draft = useRecorder.getState().draft;
    expect(draft).not.toBeNull();
    expect(draft?.header.matchCode).toBe('SOLO');
    expect(draft?.header.players[0]?.displayName).toBe('Alice');
    expect(draft?.header.players[1]?.displayName).toBe('Bot A');
    expect(listHeaders()).toHaveLength(1);
    expect(listHeaders()[0]).toMatchObject({
      matchCode: 'SOLO',
      handsPlayed: 1,
      finalScoreboard: { 0: 8, 1: -8, 2: 0, 3: 0 },
    });
  });

  it('clears orphaned drawAnimation on separate-delta local auto-discard without clearing unrelated discards', async () => {
    const { transport, emit } = createMockTransport();
    await mount({
      transport,
      reconnectInfoRef: { current: { kind: 'solo' } },
      lastMeaningfulClaimRef: { current: 0 },
      claimRaceWindowMs: 4_000,
      teardown: vi.fn(),
    });

    const state = emptyState(DEFAULT_RULES);
    await act(async () => {
      emit({ t: 'state', state, you: 0 });
      // Separate-delta timeout auto-discard: [drew] arrives in delta 1.
      emit({ t: 'delta', state, events: [{ t: 'drew', seat: 0, tile: TILE_1M }] });
    });
    expect(useGame.getState().drawAnimation?.tile).toEqual(TILE_1M);

    // Another seat discarding or discarding a different tile keeps drawAnimation alive.
    await act(async () => {
      emit({ t: 'delta', state, events: [{ t: 'discarded', seat: 1, tile: TILE_1M }] });
      emit({ t: 'delta', state, events: [{ t: 'discarded', seat: 0, tile: TILE_2M }] });
    });
    expect(useGame.getState().drawAnimation?.tile).toEqual(TILE_1M);

    // Local seat discarding the drawn tile in delta 2 clears the orphaned drawAnimation.
    await act(async () => {
      emit({ t: 'delta', state, events: [{ t: 'discarded', seat: 0, tile: TILE_1M }] });
    });
    expect(useGame.getState().drawAnimation).toBeNull();
  });

  it.each([20_000, -30_000])(
    'shows deadlines on a device clock that is %i ms off and records them on the server clock',
    async (skewMs) => {
      const { transport, emit } = createMockTransport();
      await mount({
        transport,
        reconnectInfoRef: {
          current: { kind: 'online', host: 'https://server.test', code: 'ROOM9' },
        },
        lastMeaningfulClaimRef: { current: 0 },
        claimRaceWindowMs: 4_000,
        teardown: vi.fn(),
      });
      vi.useFakeTimers();
      vi.setSystemTime(1_800_000_000_000);
      const now = Date.now();
      const serverNow = now - skewMs;
      const waiting = emptyState(DEFAULT_RULES);
      const turn: GameState = { ...waiting, phase: 'turn', turnDeadlineMs: serverNow + 15_000 };
      const claims: GameState = {
        ...waiting,
        phase: 'awaitingClaims',
        pendingClaims: {
          discard: { from: 1, tile: TILE_1M },
          deadlineMs: serverNow + 1_000,
          softExpiryMs: serverNow + 5_000,
          hardDeadlineMs: serverNow + 10_000,
          submitted: {},
        },
      };

      await act(async () => {
        emit({ t: 'state', state: waiting, you: 0, serverNow });
        emit({
          t: 'lobby',
          players: [],
          host: null,
          rules: DEFAULT_RULES,
          matchmaking: { deadlineMs: serverNow + 20_000, totalMs: 20_000 },
          serverNow,
        });
      });
      expect(useGame.getState().lobby?.matchmaking).toEqual({
        deadlineMs: now + 20_000,
        totalMs: 20_000,
      });

      await act(async () => emit({ t: 'delta', state: turn, events: [], serverNow }));
      expect(useGame.getState().state?.turnDeadlineMs).toBe(now + 15_000);
      expect(useRecorder.getState().draft?.frames.at(-1)?.state).toEqual(turn);

      const opened = { t: 'claimsOpened', deadlineMs: serverNow + 1_000 } as const;
      await act(async () => emit({ t: 'delta', state: claims, events: [opened], serverNow }));
      expect(useGame.getState().state?.pendingClaims).toMatchObject({
        deadlineMs: now + 1_000,
        softExpiryMs: now + 5_000,
        hardDeadlineMs: now + 10_000,
      });
      const frame = useRecorder.getState().draft?.frames.at(-1);
      expect(frame?.state).toEqual(claims);
      expect(frame?.events).toEqual([opened]);

      // An older server sends no timestamp: its deadlines are used as they are.
      await act(async () => emit({ t: 'delta', state: turn, events: [] }));
      expect(useGame.getState().state?.turnDeadlineMs).toBe(serverNow + 15_000);
    },
  );
});
