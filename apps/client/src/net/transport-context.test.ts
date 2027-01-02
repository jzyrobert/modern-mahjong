import { DEFAULT_RULES, emptyState, type GameState } from '@mahjong/game-logic';
import { emptyMatchStats } from '@mahjong/match-session';
import type { ClientMessage, ServerMessage } from '@mahjong/protocol';
import { router } from 'expo-router';
import { act, createElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MatchRoute from '../../app/match';
import { useRecorder } from '../replay/recorder';
import { listHeaders } from '../replay/storage';
import { useGame } from '../state/game';
import { usePersonalStats } from '../state/personal-stats';
import { readSoloSnapshot, readUnfinishedSolo } from '../state/solo-persist';
import { LESSONS, useTutorial } from '../state/tutorial';
import { BACKOFF_MAX_RETRIES } from './reconnect-backoff';
import { clearAllReconnectTokens } from './reconnect-token';
import { statsOnEvents } from './stats';
import { TransportProvider, useTransport } from './transport-context';

const { appState, route, leaveModal, lanHost } = vi.hoisted(() => ({
  appState: { currentState: 'active', onChange: (_next: string) => {} },
  route: { params: {} as Record<string, string> },
  leaveModal: { open: false, onStay: () => {}, onConfirm: () => {} },
  lanHost: {
    active: null as object | null,
    stopLanHosting: vi.fn(() => Promise.resolve()),
  },
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  AppState: {
    get currentState() {
      return appState.currentState;
    },
    addEventListener: (_type: string, cb: (next: string) => void) => {
      appState.onChange = cb;
      return { remove: () => {} };
    },
  },
}));
vi.mock('expo-router', () => ({
  router: { replace: vi.fn(), setParams: vi.fn(), dismissTo: vi.fn() },
  useLocalSearchParams: () => route.params,
}));
vi.mock('../ui/Match', () => ({ Match: () => null }));
vi.mock('../ui/Main', () => ({ Main: ({ children }: { children: ReactNode }) => children }));
vi.mock('../ui/match/TableAnnouncer', () => ({ TableAnnouncer: () => null }));
vi.mock('../ui/menu/ConfirmLeaveMatchModal', () => ({
  ConfirmLeaveMatchModal: (props: { open: boolean; onStay: () => void; onConfirm: () => void }) => {
    leaveModal.open = props.open;
    leaveModal.onStay = props.onStay;
    leaveModal.onConfirm = props.onConfirm;
    return null;
  },
}));
vi.mock('./lan-host-bridge', () => ({
  getActiveLanHostBridge: () => lanHost.active,
  stopLanHosting: () => lanHost.stopLanHosting(),
}));
vi.mock('../sound', () => ({
  playTileClick: vi.fn(),
  playDiceRoll: vi.fn(),
  playWinFanfare: vi.fn(),
}));
vi.mock('./stats', () => ({
  reportTutorial: vi.fn(),
  reportVisit: vi.fn(),
  statsLeaveMatch: vi.fn(),
  statsOnEvents: vi.fn(),
  statsOnTable: vi.fn(),
}));
vi.mock('./server-host', () => ({ resolveServerHost: () => 'http://server.test' }));

/** Stands in for the browser's WebSocket; the test plays the server. */
class FakeSocket {
  static all: FakeSocket[] = [];
  static get last(): FakeSocket {
    return FakeSocket.all.at(-1)!;
  }
  readonly sent: ClientMessage[] = [];
  closed = false;
  closeCalls = 0;
  private readonly listeners: Record<string, ((ev: { data?: string }) => void)[]> = {};

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  addEventListener(type: string, cb: (ev: { data?: string }) => void): void {
    this.listeners[type] = [...(this.listeners[type] ?? []), cb];
  }
  send(raw: string): void {
    this.sent.push(JSON.parse(raw));
  }
  close(): void {
    this.closeCalls += 1;
    if (this.closed) return;
    this.closed = true;
    setTimeout(() => this.fire('close'), 0);
  }
  open(): void {
    this.fire('open');
  }
  /** The server closes the connection. */
  closeFromServer(): void {
    this.closed = true;
    this.fire('close');
  }
  receive(...messages: ServerMessage[]): void {
    for (const m of messages) this.fire('message', { data: JSON.stringify(m) });
  }
  private fire(type: string, ev: { data?: string } = {}): void {
    for (const cb of this.listeners[type] ?? []) cb(ev);
  }
}

interface ReactDomRoot {
  render(element: ReactElement): void;
  unmount(): void;
}

describe('TransportProvider', () => {
  let net: ReturnType<typeof useTransport>;
  let root: ReactDomRoot;

  const Probe = () => {
    net = useTransport();
    return null;
  };
  const mount = (screen?: ReactElement) =>
    root.render(createElement(TransportProvider, null, createElement(Probe), screen));

  /** Run `fn`, let React settle, then let `ms` pass. */
  const step = async (fn: () => void, ms = 0) => {
    await act(async () => fn());
    await act(async () => {
      vi.advanceTimersByTime(ms);
    });
  };
  const wait = (ms: number) => step(() => {}, ms);
  const refuse = (code: string) => step(() => FakeSocket.last.receive({ t: 'error', code }));
  const inPlay = (): GameState => ({ ...emptyState(DEFAULT_RULES), phase: 'turn' });
  const accept = () =>
    step(() => {
      FakeSocket.last.open();
      FakeSocket.last.receive({ t: 'state', state: inPlay(), you: 1, reconnectToken: 'token-1' });
    });
  const comeBackToTheApp = () =>
    step(() => {
      appState.onChange('background');
      appState.onChange('active');
    }, 60_000);

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.__MAHJONG_TEST_RENDERER__ = 'classic';
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    FakeSocket.all = [];
    route.params = {};
    leaveModal.open = false;
    lanHost.active = null;
    lanHost.stopLanHosting.mockClear();
    vi.mocked(router.dismissTo).mockClear();
    localStorage.clear();
    clearAllReconnectTokens();
    useGame.getState().reset();
    usePersonalStats.getState().resetStats();
    useRecorder.getState().finalizeMatch(false, 50);
    useTutorial.getState().dismiss();

    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (el: Element) => ReactDomRoot;
    };
    root = createRoot(document.createElement('div'));
    await act(async () => mount());
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('reconnecting', () => {
    it('gives up after the retry limit when every new socket opens and then closes', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await accept();
      await step(() => FakeSocket.last.close());

      for (let retry = 1; retry <= BACKOFF_MAX_RETRIES; retry++) {
        await wait(60_000);
        expect(FakeSocket.all).toHaveLength(1 + retry);
        expect(net.reconnectAttempt).toBe(retry);
        await step(() => FakeSocket.last.open());
        await step(() => FakeSocket.last.close());
      }
      expect(net.reconnectExhausted).toBe(true);

      await wait(600_000);
      expect(FakeSocket.all).toHaveLength(1 + BACKOFF_MAX_RETRIES);
    });

    it('starts counting again once a new socket has delivered the match', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await accept();
      await step(() => FakeSocket.last.close());
      await wait(60_000);
      expect(net.reconnectAttempt).toBe(1);

      await accept();
      expect(net.reconnectAttempt).toBe(0);
    });
  });

  describe('a refused join', () => {
    it('reports the reason, hangs up, and only tries again when asked', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await step(() => FakeSocket.last.open());
      await refuse('SEAT_TAKEN');
      expect(net.refusal).toBe('SEAT_TAKEN');
      expect(FakeSocket.last.closed).toBe(true);

      await comeBackToTheApp();
      expect(FakeSocket.all).toHaveLength(1);

      await step(() => net.reconnectNow());
      expect(net.refusal).toBeNull();
      await accept();
      expect(useGame.getState().you).toBe(1);
    });

    it('stops the automatic retries of a match in play', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await accept();
      await step(() => FakeSocket.last.close());
      await wait(60_000);
      await step(() => FakeSocket.last.open());
      await refuse('ROOM_FULL');

      await comeBackToTheApp();
      expect(net.refusal).toBe('ROOM_FULL');
      expect(FakeSocket.all).toHaveLength(2);
      expect(useGame.getState().state).not.toBeNull();
    });

    it('keeps a seat taken over in another window until the player wants it back', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await accept();
      await refuse('SUPERSEDED');
      expect(net.refusal).toBe('SUPERSEDED');

      await comeBackToTheApp();
      expect(FakeSocket.all).toHaveLength(1);

      await step(() => net.reconnectNow());
      await step(() => FakeSocket.last.open());
      expect(FakeSocket.last.sent[0]).toMatchObject({ t: 'hello', reconnectToken: 'token-1' });
    });

    it('does not present a rejected seat token a second time', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await accept();
      await step(() => FakeSocket.last.close());
      await wait(60_000);
      await step(() => FakeSocket.last.open());
      expect(FakeSocket.last.sent[0]).toMatchObject({ reconnectToken: 'token-1' });
      await refuse('AUTH');

      await step(() => net.reconnectNow());
      await step(() => FakeSocket.last.open());
      expect(FakeSocket.last.sent[0]).not.toHaveProperty('reconnectToken');
    });

    it('blames the room code when the server turns it down before the socket opens', async () => {
      await step(() => net.joinOnline('O0O0O'));
      await step(() => FakeSocket.last.close());
      expect(net.refusal).toBe('MATCH_CODE');

      await step(() => net.joinOnline('ABCDE'));
      await step(() => FakeSocket.last.close());
      expect(net.refusal).toBeNull();
      expect(net.status).toBe('closed');
    });
  });

  it('joins a LAN host whose address was typed without http://', async () => {
    await step(() => net.joinLan('192.168.1.42:7777', 'ABCDE'));
    expect(FakeSocket.last.url).toContain('ws://192.168.1.42:7777/ws?');
  });

  it('goes on trying a LAN host while the last table is on screen', async () => {
    await step(() => net.joinOnline('ABCDE'));
    await accept();
    await step(() => net.joinLan('http://192.168.1.42:7777', 'WXYZ9'));
    await step(() => FakeSocket.last.close());
    await wait(2_000);
    expect(FakeSocket.all).toHaveLength(3);
    expect(FakeSocket.last.url).toContain('192.168.1.42');
    expect(net.reconnectExhausted).toBe(false);
  });

  it('shows the token of an online seat to no LAN host that a link names', async () => {
    await step(() => net.joinOnline('ABCDE'));
    await accept();

    await step(() => net.joinLan('https://evil.test', 'ABCDE'));
    await step(() => FakeSocket.last.open());
    expect(FakeSocket.last.url).toContain('evil.test');
    expect(FakeSocket.last.sent[0]).not.toHaveProperty('reconnectToken');

    await step(() => net.joinOnline('ABCDE'));
    await step(() => FakeSocket.last.open());
    expect(FakeSocket.last.sent[0]).toMatchObject({ reconnectToken: 'token-1' });
  });

  describe('a match link opened while the match screen is showing', () => {
    const lanHost = 'http://192.168.1.42:7777';
    /** The router keeps the screen and swaps its params. */
    const open = (params: Record<string, string>) =>
      step(() => {
        route.params = params;
        mount(createElement(MatchRoute));
      });

    it('leaves a solo match for the LAN match of the link', async () => {
      await step(() => net.joinSolo());
      await open({ solo: '1' });
      expect(net.matchCode).toBe('SOLO');
      expect(useGame.getState().state).not.toBeNull();

      await open({ code: 'ABCDE', host: lanHost });
      expect(FakeSocket.all.map((s) => s.url)).toEqual([
        'ws://192.168.1.42:7777/ws?matchCode=ABCDE',
      ]);
      expect(net.joinInfo).toEqual({ kind: 'lan', hostUrl: lanHost, code: 'ABCDE' });
      expect(useGame.getState().state).toBeNull();
      await accept();
      expect(useGame.getState().you).toBe(1);
    });

    it('confirms before leaving an active match (live or lost) for another link', async () => {
      await open({ code: 'ABCDE', host: lanHost });
      await accept();
      const first = FakeSocket.last;
      await open({ code: 'WXYZ9', host: lanHost });
      await act(async () => {
        await vi.dynamicImportSettled();
      });
      expect(leaveModal.open).toBe(true);
      expect(first.closed).toBe(false);
      expect(net.matchCode).toBe('ABCDE');

      await step(() => leaveModal.onStay());
      leaveModal.open = false;
      expect(first.closed).toBe(false);
      expect(net.matchCode).toBe('ABCDE');
      expect(vi.mocked(router.setParams).mock.lastCall?.[0]).toStrictEqual({
        code: 'ABCDE',
        host: lanHost,
        spectate: undefined,
        solo: undefined,
      });
      // Real expo-router updates useLocalSearchParams when setParams runs.
      await open({ code: 'ABCDE', host: lanHost });

      await open({ code: 'WXYZ9', host: lanHost });
      expect(leaveModal.open).toBe(true);
      await step(() => leaveModal.onConfirm());
      leaveModal.open = false;
      expect(first.sent.at(-1)).toEqual({ t: 'leave' });
      expect(first.closed).toBe(true);
      expect(net.matchCode).toBe('WXYZ9');

      await accept();
      await step(() => FakeSocket.last.close());
      expect(net.hasTransport).toBe(false);
      await open({ code: 'HKMNP', host: lanHost });
      expect(leaveModal.open).toBe(true);
      await step(() => leaveModal.onConfirm());
      expect(FakeSocket.all).toHaveLength(3);
      expect(FakeSocket.last.url).toContain('matchCode=HKMNP');
    });

    it('changes nothing when it leads to the table already on screen', async () => {
      await step(() => net.joinLan('192.168.1.42:7777', 'ABCDE'));
      await accept();
      await open({ code: 'ABCDE', host: '192.168.1.42:7777' });
      await open({ code: 'ABCDE', host: lanHost });
      expect(FakeSocket.all).toHaveLength(1);
      expect(FakeSocket.last.sent).not.toContainEqual({ t: 'leave' });
    });

    it('confirms and leaves when switching between playing and spectating the same online room', async () => {
      await open({ code: 'ABCDE' });
      await accept();
      expect(FakeSocket.all).toHaveLength(1);
      expect(net.joinInfo).toEqual({
        kind: 'online',
        host: 'http://server.test',
        code: 'ABCDE',
      });

      await open({ code: 'ABCDE', spectate: '0' });
      expect(FakeSocket.all).toHaveLength(1);
      expect(leaveModal.open).toBe(false);

      await open({ code: 'ABCDE', spectate: '1' });
      await act(async () => {
        await vi.dynamicImportSettled();
      });
      expect(leaveModal.open).toBe(true);
      expect(FakeSocket.all).toHaveLength(1);
      expect(FakeSocket.all[0]!.closed).toBe(false);

      // Staying restores the playing route params without disconnecting.
      await step(() => leaveModal.onStay());
      leaveModal.open = false;
      expect(vi.mocked(router.setParams).mock.lastCall?.[0]).toStrictEqual({
        code: 'ABCDE',
        host: undefined,
        spectate: undefined,
        solo: undefined,
      });
      await open({ code: 'ABCDE' });

      // Confirming leaves the seated match cleanly and reconnects as spectator.
      await open({ code: 'ABCDE', spectate: '1' });
      expect(leaveModal.open).toBe(true);
      await step(() => leaveModal.onConfirm());
      leaveModal.open = false;
      expect(FakeSocket.all).toHaveLength(2);
      expect(FakeSocket.all[0]!.sent.at(-1)).toEqual({ t: 'leave' });
      expect(FakeSocket.all[0]!.closed).toBe(true);
      expect(net.joinInfo).toEqual({
        kind: 'online',
        host: 'http://server.test',
        code: 'ABCDE',
        spectate: true,
      });
      await step(() => FakeSocket.last.open());
      expect(FakeSocket.last.sent[0]).toMatchObject({ t: 'hello', spectate: true });
      expect(FakeSocket.last.sent[0]).not.toHaveProperty('reconnectToken');
      await step(() => FakeSocket.last.receive({ t: 'state', state: inPlay(), you: 'spectator' }));

      // Switching back from active spectate to playing also confirms and leaves cleanly.
      await open({ code: 'ABCDE' });
      expect(leaveModal.open).toBe(true);
      await step(() => leaveModal.onConfirm());
      leaveModal.open = false;
      expect(FakeSocket.all).toHaveLength(3);
      expect(FakeSocket.all[1]!.sent.at(-1)).toEqual({ t: 'leave' });
      expect(FakeSocket.all[1]!.closed).toBe(true);
      expect(net.joinInfo).toEqual({
        kind: 'online',
        host: 'http://server.test',
        code: 'ABCDE',
      });
      await step(() => FakeSocket.last.open());
      expect(FakeSocket.last.sent[0]).toMatchObject({ t: 'hello', matchCode: 'ABCDE' });
      expect(FakeSocket.last.sent[0]).not.toHaveProperty('spectate');
    });

    it('confirms and leaves on same-code LAN <-> online and LAN host A <-> B route switches', async () => {
      const lanHostB = 'http://192.168.1.99:7777';
      await open({ code: 'ABCDE' });
      await accept();
      const onlineSock = FakeSocket.last;

      // Same code, online -> LAN host A: prompts confirmation and leaves online match first.
      await open({ code: 'ABCDE', host: lanHost });
      await act(async () => {
        await vi.dynamicImportSettled();
      });
      expect(leaveModal.open).toBe(true);
      expect(onlineSock.closed).toBe(false);

      await step(() => leaveModal.onConfirm());
      leaveModal.open = false;
      expect(onlineSock.sent.at(-1)).toEqual({ t: 'leave' });
      expect(onlineSock.closed).toBe(true);
      expect(net.joinInfo).toEqual({ kind: 'lan', hostUrl: lanHost, code: 'ABCDE' });
      await accept();
      const lanSockA = FakeSocket.last;

      // Same code, LAN host A -> LAN host B: prompts confirmation and leaves host A first.
      await open({ code: 'ABCDE', host: lanHostB });
      expect(leaveModal.open).toBe(true);
      expect(lanSockA.closed).toBe(false);

      await step(() => leaveModal.onConfirm());
      leaveModal.open = false;
      expect(lanSockA.sent.at(-1)).toEqual({ t: 'leave' });
      expect(lanSockA.closed).toBe(true);
      expect(net.joinInfo).toEqual({ kind: 'lan', hostUrl: lanHostB, code: 'ABCDE' });
      expect(FakeSocket.last.url).toContain('192.168.1.99:7777');
    });

    it('preserves spectate=1 when staying in a spectated match', async () => {
      await open({ code: 'ABCDE', spectate: '1' });
      await accept();
      await open({ code: 'WXYZ9' });
      await act(async () => {
        await vi.dynamicImportSettled();
      });
      expect(leaveModal.open).toBe(true);

      await step(() => leaveModal.onStay());
      leaveModal.open = false;
      expect(vi.mocked(router.setParams).mock.lastCall?.[0]).toStrictEqual({
        code: 'ABCDE',
        host: undefined,
        spectate: '1',
        solo: undefined,
      });

      await open({ code: 'ABCDE', spectate: '1' });
      expect(FakeSocket.all).toHaveLength(1);
      expect(FakeSocket.last.closed).toBe(false);
    });

    it('is not followed again after the player leaves or starts a lesson', async () => {
      await open({ code: 'ABCDE', host: lanHost });
      await accept();
      await step(() => net.joinSoloTutorial('basics'));
      await open({ solo: '1' });
      expect(net.matchCode).toBe('SOLO');
      await step(() => net.leave());
      expect(net.hasTransport).toBe(false);

      await open({ code: 'ABCDE', host: lanHost });
      await accept();
      await step(() => net.leave());
      expect(net.hasTransport).toBe(false);
      expect(FakeSocket.all).toHaveLength(2);
    });
  });

  it('reports a failed connection when the browser will not even open the socket', async () => {
    class Forbidden extends FakeSocket {
      constructor(url: string) {
        super(url);
        // Gives in after a few, so a page that keeps asking fails here instead of hanging.
        if (FakeSocket.all.length > 5) return;
        throw new DOMException('The operation is insecure.', 'SecurityError');
      }
    }
    vi.stubGlobal('WebSocket', Forbidden);
    // Opened from the link the host shares, which joins without being asked.
    route.params = { code: 'ABCDE', host: 'http://192.168.1.42:7777' };
    await step(() => mount(createElement(MatchRoute)));
    expect(FakeSocket.all).toHaveLength(1);
    expect(net.status).toBe('closed');
    expect(net.hasTransport).toBe(false);

    await step(() => net.reconnectNow());
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('clears the notice about the last room when another match starts', async () => {
    await step(() => useGame.getState().setRoomNotice('The host left.'));
    await step(() => net.joinSolo());
    expect(useGame.getState().roomNotice).toBeNull();
  });

  it('leaves the match in play, and closes its recording, before a lesson starts', async () => {
    useGame.getState().setSettings({ autoRecordReplays: true });
    await step(() => net.joinOnline('ABCDE'));
    await accept();
    await step(() => FakeSocket.last.receive({ t: 'chat', from: 2, text: 'hi', ts: 1 }));

    let table: GameState | null = null;
    await step(() => {
      net.joinSoloTutorial('basics');
      table = useGame.getState().state;
    });
    // The lesson is on the table at once: an empty one would tear the shell down.
    expect(table).toMatchObject({ phase: 'turn', seed: LESSONS.basics!.seed });
    expect(useTutorial.getState().active?.lessonId).toBe('basics');
    expect(useGame.getState()).toMatchObject({ you: 0, chats: [] });

    expect(FakeSocket.last.sent.at(-1)).toEqual({ t: 'leave' });
    expect(FakeSocket.last.closed).toBe(true);
    // A reload must not walk back into the match just left.
    expect(vi.mocked(router.setParams).mock.lastCall?.[0]).toStrictEqual({
      solo: '1',
      code: undefined,
      host: undefined,
      spectate: undefined,
    });
    expect(listHeaders().map((h) => h.matchCode)).toEqual(['ABCDE']);
    expect(useRecorder.getState().draft).toBeNull();
  });

  describe('a solo match whose page was closed', () => {
    const botNames = () =>
      useGame
        .getState()
        .lobby?.players.slice(1)
        .map((p) => p.displayName);

    /** Start a match against bots, deal, and close the page. */
    const playAndClose = async (rules: Partial<GameState['rules']> = {}) => {
      await step(() => net.joinSolo());
      await step(() => net.send({ t: 'setRules', rules }));
      await step(() => net.send({ t: 'startHand', seed: 5, dealer: 0 }));
      const { state, lobby } = useGame.getState();
      await act(async () => root.unmount());
      useGame.getState().reset();
      useRecorder.setState({ draft: null, savedThisMatch: false });
      const { createRoot } = (await import('react-dom/client' as string)) as {
        createRoot: (el: Element) => ReactDomRoot;
      };
      root = createRoot(document.createElement('div'));
      await act(async () => mount());
      return { state: state!, lobby: lobby! };
    };

    it('goes on with the same opponents', async () => {
      const { lobby } = await playAndClose();
      await step(() => net.joinSoloResume(readUnfinishedSolo()!));
      expect(botNames()).toEqual(lobby.players.slice(1).map((p) => p.displayName));
      expect(readSoloSnapshot()?.lobby.players).toEqual(lobby.players);
    });

    it('gives the player a full turn before it plays for them', async () => {
      const { state } = await playAndClose({ turnTimeoutMs: 30_000 });
      expect(state).toMatchObject({ phase: 'turn', turn: 0 });
      await wait(3_600_000);
      await step(() => net.joinSoloResume(readUnfinishedSolo()!));

      expect(useGame.getState().state?.turnDeadlineMs).toBe(Date.now() + 30_000);
      await wait(29_000);
      expect(useGame.getState().state?.discardOrder).toEqual([]);
      await wait(2_000);
      expect(useGame.getState().state?.discardOrder).not.toEqual([]);
    });

    it('leaves a recording that hands played after a lesson do not continue', async () => {
      const match = {
        state: inPlay(),
        you: 0 as const,
        matchCode: 'SOLO',
        joinKind: 'solo' as const,
        rules: DEFAULT_RULES,
      };
      useRecorder.getState().startMatch(match);
      useRecorder.getState().saveExplicit(50);
      await step(() => net.joinSoloTutorial('basics'));
      useRecorder.getState().startMatch({ ...match, state: { ...inPlay(), seed: 2 } });
      expect(useRecorder.getState().draft?.frames).toHaveLength(1);
    });

    it('is not a lesson', async () => {
      await step(() => net.joinSoloTutorial('basics'), 60_000);
      expect(useGame.getState().state?.phase).toBe('turn');
      expect(readSoloSnapshot()).toBeNull();
      await step(() => useTutorial.getState().dismiss());
      await step(
        () => net.send({ t: 'discard', seat: 0, tile: useGame.getState().state!.hands[0][0]! }),
        60_000,
      );
      expect(useGame.getState().state?.discardOrder).not.toEqual([]);
      expect(readSoloSnapshot()).toBeNull();
    });
  });

  it('gives the hand to the user’s own bots when they play on after a lesson', async () => {
    useGame.getState().setSettings({ botSkills: ['strong', 'heuristic', 'simple'] });
    await step(() => net.joinSoloTutorial('win'), 1_000);
    const bots = () => useGame.getState().lobby?.players.flatMap((p) => p.botKind ?? []);
    expect(bots()).toEqual(['passive', 'passive', 'passive']);

    await step(() => net.playOnAfterLesson());
    expect(bots()).toEqual(['strong', 'heuristic', 'simple']);
    expect(globalThis.__MAHJONG_TUTORIAL_FORCE_PASS__).toBeUndefined();
    expect(globalThis.__MAHJONG_TEST_BOT_SCRIPTS__).toBeUndefined();
    // Seat 1 rolled highest but the lesson lets the user deal: no dice card.
    expect(useTutorial.getState()).toMatchObject({
      active: null,
      dismissedTutorialSeed: useGame.getState().state!.seed,
    });
  });

  it('puts the real hand back on the table after a lesson’s examples', async () => {
    await step(() => net.joinSoloTutorial('scoring-intro'), 1_000);
    const table = () => useGame.getState().state!;
    const dealt = table();
    while (useTutorial.getState().active) await step(() => useTutorial.getState().advance());
    expect(table().phase).toBe('resolved');

    await step(() => net.playOnAfterLesson());
    expect(table()).toEqual(dealt);
    await step(() => net.send({ t: 'discard', seat: 0, tile: dealt.hands[0][0]! }));
    expect(table().discards[0]).toHaveLength(1);
  });

  it('counts a player’s hands from the first one after a lesson', async () => {
    // With one tile in the wall, the hand is over at the second draw.
    globalThis.__MAHJONG_TEST_WALL_DEPTH__ = 1;
    await step(() => net.joinSoloTutorial('basics'), 1_000);
    await step(() => net.playOnAfterLesson());
    const table = () => useGame.getState().state!;
    for (let i = 0; i < 10 && table().phase !== 'resolved'; i++) {
      const { phase, turn, hasDrawn, hands } = table();
      await step(() => {
        if (phase === 'awaitingClaims') {
          net.send({ t: 'declareClaim', seat: 0, claim: { kind: 'pass' } });
        } else if (turn === 0) {
          net.send(
            hasDrawn ? { t: 'discard', seat: 0, tile: hands[0][0]! } : { t: 'draw', seat: 0 },
          );
        }
      }, 10_000);
    }
    expect(table().phase).toBe('resolved');
    expect(usePersonalStats.getState().stats.handsPlayed).toBe(0);
    expect(statsOnEvents).not.toHaveBeenCalled();

    await step(() => net.send({ t: 'startHand', seed: 77 }));
    expect(statsOnEvents).toHaveBeenCalled();
  });

  it('transitions joinInfo cleanly on playOnAfterLesson and records Hand 2+ replays', async () => {
    useGame.getState().setSettings({ autoRecordReplays: true });
    globalThis.__MAHJONG_TEST_WALL_DEPTH__ = 1;
    await step(() => net.joinSoloTutorial('basics'), 1_000);
    expect(net.joinInfo).toEqual({ kind: 'solo', lesson: true });
    expect(useRecorder.getState().draft).toBeNull();

    await step(() => net.playOnAfterLesson());
    expect(net.joinInfo).toEqual({ kind: 'solo' });
    expect(useRecorder.getState().draft).toBeNull();

    const table = () => useGame.getState().state!;
    for (let i = 0; i < 10 && table().phase !== 'resolved'; i++) {
      const { phase, turn, hasDrawn, hands } = table();
      await step(() => {
        if (phase === 'awaitingClaims') {
          net.send({ t: 'declareClaim', seat: 0, claim: { kind: 'pass' } });
        } else if (turn === 0) {
          net.send(
            hasDrawn ? { t: 'discard', seat: 0, tile: hands[0][0]! } : { t: 'draw', seat: 0 },
          );
        }
      }, 10_000);
    }
    expect(table().phase).toBe('resolved');
    expect(useRecorder.getState().draft).toBeNull();
    expect(listHeaders()).toEqual([]);

    // Hand 2 begins after the lesson hand and records into the replay draft.
    await step(() => net.send({ t: 'startHand', seed: 88, dealer: 0 }), 0);
    expect(useRecorder.getState().draft).not.toBeNull();
    expect(useRecorder.getState().draft?.header.matchCode).toBe('SOLO');
    expect(useRecorder.getState().draft?.header.players[0]).not.toBeNull();
    await step(() => net.leave());
    expect(listHeaders().map((h) => [h.matchCode, h.handsPlayed])).toEqual([['SOLO', 1]]);
  });

  it('shows a finished solo match its standings again after a reload', async () => {
    const state: GameState = {
      ...emptyState({ ...DEFAULT_RULES, matchLength: 'east' }),
      phase: 'resolved',
      dealer: 3,
      roundStartDealer: 0,
      lastResult: {
        kind: 'win',
        winner: 1,
        from: 3,
        tile: { kind: 'suit', suit: 'man', rank: 1, copy: 0 },
        selfDraw: false,
        faan: 3,
        breakdown: [],
      },
    };
    const lobby = { players: [], host: null, rules: state.rules };
    const matchStats = { ...emptyMatchStats(), totalHands: 5, draws: 2 };
    await step(() => net.joinSoloResume({ version: 1, state, lobby, you: 0, matchStats }));
    expect(useGame.getState().matchSummary).toMatchObject({ totalHands: 5, draws: 2 });
  });

  describe('transport swap close races', () => {
    it('keeps the replacement socket active on foreground rejoin with zero orphaned sockets or backoff retries', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await accept();
      const first = FakeSocket.last;

      // Foreground edge swaps in a fresh socket while `first` closes asynchronously.
      await act(async () => {
        appState.onChange('background');
        appState.onChange('active');
      });
      expect(FakeSocket.all).toHaveLength(2);
      const second = FakeSocket.last;
      expect(first.closed).toBe(true);
      expect(second.closed).toBe(false);

      // Flush `first`'s async close event BEFORE `second` opens: must not null
      // `second` or schedule a duplicate backoff retry storm.
      await wait(0);
      expect(net.hasTransport).toBe(true);
      expect(net.status).toBe('connecting');
      expect(net.reconnectAttempt).toBe(0);

      await accept();
      expect(net.hasTransport).toBe(true);
      expect(net.status).toBe('open');
      expect(net.reconnectAttempt).toBe(0);

      // Advance past the initial backoff window (1 s) and the first heartbeat
      // probe (25 s): `first` must emit no leaked pings and no backoff retry
      // socket may open. Answer `second`'s ping so its liveness probe succeeds.
      const firstSentCount = first.sent.length;
      await wait(25_000);
      expect(FakeSocket.all).toHaveLength(2);
      expect(first.sent).toHaveLength(firstSentCount);
      expect(second.sent.at(-1)).toEqual({ t: 'ping' });
      await step(() => second.receive({ t: 'pong' }));
      await wait(15_000);
      expect(FakeSocket.all).toHaveLength(2);
      expect(first.sent).toHaveLength(firstSentCount);
      expect(net.hasTransport).toBe(true);
      expect(net.reconnectAttempt).toBe(0);
    });

    it('suppresses a late open on a connecting socket closed by foreground rejoin', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await accept();
      await step(() => net.reconnectNow());
      const connecting = FakeSocket.last;
      expect(net.status).toBe('connecting');

      // Rejoin before `connecting` ever opened.
      await step(() => {
        appState.onChange('background');
        appState.onChange('active');
      });
      expect(FakeSocket.all).toHaveLength(3);
      const replacement = FakeSocket.last;
      expect(connecting.closed).toBe(true);
      const closeCallsBeforeLateOpen = connecting.closeCalls;

      // Late `open` arrives on `connecting`: must immediately re-close without
      // sending `hello` or leaking a 5 s heartbeat interval.
      await step(() => connecting.open());
      expect(connecting.closeCalls).toBe(closeCallsBeforeLateOpen + 1);
      expect(connecting.sent).toEqual([]);
      expect(net.hasTransport).toBe(true);
      expect(net.status).toBe('connecting');

      await accept();
      expect(replacement.sent[0]).toMatchObject({ t: 'hello', matchCode: 'ABCDE' });
      await wait(25_000);
      expect(connecting.sent).toEqual([]);
      expect(FakeSocket.all).toHaveLength(3);
      await step(() => replacement.receive({ t: 'pong' }));
      await wait(15_000);
      expect(connecting.sent).toEqual([]);
      expect(FakeSocket.all).toHaveLength(3);
    });

    it('does not phantom re-dial an unestablished or failed join on foreground', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await step(() => FakeSocket.last.close());
      expect(useGame.getState().state).toBeNull();
      expect(FakeSocket.all).toHaveLength(1);

      await comeBackToTheApp();
      expect(FakeSocket.all).toHaveLength(1);
    });

    it('keeps the online transport active on a direct solo -> online swap with no backoff timers', async () => {
      await step(() => net.joinSolo());
      await step(() => net.send({ t: 'startHand', seed: 5, dealer: 0 }));
      expect(useGame.getState().state).not.toBeNull();

      // Swap directly from an active solo match into an online match.
      await step(() => net.joinOnline('ABCDE'));
      expect(FakeSocket.all).toHaveLength(1);
      expect(net.hasTransport).toBe(true);
      expect(net.status).toBe('connecting');
      expect(net.reconnectAttempt).toBe(0);

      // Even before `open` arrives, no stale solo close event scheduled retries.
      await wait(5_000);
      expect(FakeSocket.all).toHaveLength(1);
      expect(net.hasTransport).toBe(true);
      expect(net.reconnectAttempt).toBe(0);

      await accept();
      expect(net.hasTransport).toBe(true);
      expect(net.status).toBe('open');
      expect(net.matchCode).toBe('ABCDE');
    });

    it('keeps the LAN transport active on a direct solo -> LAN swap with no backoff timers', async () => {
      await step(() => net.joinSolo());
      await step(() => net.send({ t: 'startHand', seed: 5, dealer: 0 }));
      expect(useGame.getState().state).not.toBeNull();

      await step(() => net.joinLan('http://192.168.1.42:7777', 'WXYZ9'));
      expect(FakeSocket.all).toHaveLength(1);
      expect(net.hasTransport).toBe(true);
      expect(net.status).toBe('connecting');
      expect(net.reconnectAttempt).toBe(0);

      await wait(60_000);
      expect(FakeSocket.all).toHaveLength(1);
      expect(net.hasTransport).toBe(true);

      await accept();
      expect(net.hasTransport).toBe(true);
      expect(net.status).toBe('open');
      expect(net.matchCode).toBe('WXYZ9');
    });
  });

  describe('ROOM_EXPIRED LAN host teardown', () => {
    it('invokes stopLanHosting() and tears down local match state on ROOM_EXPIRED when hosting LAN', async () => {
      lanHost.active = {};
      await step(() => net.joinLan('http://192.168.1.42:7777', 'ABCDE'));
      await accept();
      const socket = FakeSocket.last;

      await step(() => socket.receive({ t: 'error', code: 'ROOM_EXPIRED' }));

      expect(lanHost.stopLanHosting).toHaveBeenCalledTimes(1);
      expect(socket.closed).toBe(true);
      expect(net.hasTransport).toBe(false);
      expect(net.status).toBe('idle');
      expect(net.matchCode).toBeNull();
      expect(useGame.getState().state).toBeNull();
      expect(useGame.getState().roomNotice).not.toBeNull();
      expect(vi.mocked(router.dismissTo)).toHaveBeenCalledWith('/');
    });

    it('does not invoke stopLanHosting() on ROOM_EXPIRED when not hosting LAN', async () => {
      lanHost.active = null;
      await step(() => net.joinOnline('ABCDE'));
      await accept();

      await step(() => FakeSocket.last.receive({ t: 'error', code: 'ROOM_EXPIRED' }));

      expect(lanHost.stopLanHosting).not.toHaveBeenCalled();
      expect(net.hasTransport).toBe(false);
      expect(net.status).toBe('idle');
    });

    it('still invokes stopLanHosting() when the LAN host explicitly leaves', async () => {
      lanHost.active = {};
      await step(() => net.joinLan('http://192.168.1.42:7777', 'ABCDE'));
      await accept();

      await step(() => net.leave());

      expect(lanHost.stopLanHosting).toHaveBeenCalledTimes(1);
      expect(net.hasTransport).toBe(false);
      expect(net.status).toBe('idle');
    });

    it('stops a leaked LAN host bridge when joinSolo, joinOnline, or another joinLan replaces an unestablished host join', async () => {
      // Unestablished LAN host join -> joinSolo stops LAN hosting.
      lanHost.active = {};
      await step(() => net.joinLan('http://192.168.1.42:7777', 'ABCDE'));
      expect(lanHost.stopLanHosting).not.toHaveBeenCalled();

      await step(() => net.joinSolo());
      expect(lanHost.stopLanHosting).toHaveBeenCalledTimes(1);

      // Unestablished LAN host join -> joinOnline stops LAN hosting.
      lanHost.stopLanHosting.mockClear();
      lanHost.active = {};
      await step(() => net.joinLan('http://192.168.1.42:7777', 'ABCDE'));
      expect(lanHost.stopLanHosting).not.toHaveBeenCalled();

      await step(() => net.joinOnline('WXYZ9'));
      expect(lanHost.stopLanHosting).toHaveBeenCalledTimes(1);

      // Unestablished LAN host join -> reconnecting same hosted LAN target keeps hosting alive.
      lanHost.stopLanHosting.mockClear();
      lanHost.active = {};
      await step(() => net.joinLan('http://192.168.1.42:7777', 'ABCDE'));
      await step(() => net.joinLan('192.168.1.42:7777', 'ABCDE'));
      await step(() => net.reconnectNow());
      expect(lanHost.stopLanHosting).not.toHaveBeenCalled();

      // Switching to a different LAN host or different code stops the old LAN host.
      await step(() => net.joinLan('http://192.168.1.99:7777', 'ABCDE'));
      expect(lanHost.stopLanHosting).toHaveBeenCalledTimes(1);
    });
  });

  describe('quickMatch concurrency and abort safety', () => {
    it('aborts and ignores a stale in-flight quickMatch after joinSolo()', async () => {
      let resolveFetch!: (res: Response) => void;
      let capturedSignal: AbortSignal | null | undefined;
      vi.stubGlobal(
        'fetch',
        vi.fn((_url: string | URL | Request, init?: RequestInit) => {
          capturedSignal = init?.signal;
          return new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          });
        }),
      );

      let pending!: ReturnType<typeof net.quickMatch>;
      await act(async () => {
        pending = net.quickMatch(3);
      });
      expect(capturedSignal?.aborted).toBe(false);

      // User changes their mind and starts a solo match while POST /quick-match is still in flight.
      await step(() => net.joinSolo());
      expect(capturedSignal?.aborted).toBe(true);
      expect(net.matchCode).toBe('SOLO');
      expect(net.joinInfo).toEqual({ kind: 'solo' });

      // Even if the late HTTP response still resolves with a valid room code, it must NOT hijack solo.
      let result!: Awaited<ReturnType<typeof net.quickMatch>>;
      await act(async () => {
        resolveFetch(
          new Response(JSON.stringify({ matchCode: 'HKMNP', created: true }), { status: 200 }),
        );
        result = await pending;
      });
      expect(result).toEqual({ ok: false, errorCode: 'aborted' });
      expect(net.matchCode).toBe('SOLO');
      expect(net.joinInfo).toEqual({ kind: 'solo' });
      expect(FakeSocket.all).toHaveLength(0);
    });

    it('aborts an in-flight quickMatch when joinOnline() or leave() runs', async () => {
      const signals: Array<AbortSignal | null | undefined> = [];
      const resolvers: Array<(res: Response) => void> = [];
      vi.stubGlobal(
        'fetch',
        vi.fn((_url: string | URL | Request, init?: RequestInit) => {
          signals.push(init?.signal);
          return new Promise<Response>((resolve) => {
            resolvers.push(resolve);
          });
        }),
      );

      let first!: ReturnType<typeof net.quickMatch>;
      await act(async () => {
        first = net.quickMatch();
      });
      await step(() => net.joinOnline('ABCDE'));
      expect(signals[0]?.aborted).toBe(true);
      let firstRes!: Awaited<ReturnType<typeof net.quickMatch>>;
      await act(async () => {
        resolvers[0]!(
          new Response(JSON.stringify({ matchCode: 'WXYZ9', created: false }), { status: 200 }),
        );
        firstRes = await first;
      });
      expect(firstRes).toEqual({ ok: false, errorCode: 'aborted' });
      expect(net.matchCode).toBe('ABCDE');
      expect(FakeSocket.all).toHaveLength(1);

      let second!: ReturnType<typeof net.quickMatch>;
      await act(async () => {
        second = net.quickMatch();
      });
      await step(() => net.leave());
      expect(signals[1]?.aborted).toBe(true);
      let secondRes!: Awaited<ReturnType<typeof net.quickMatch>>;
      await act(async () => {
        resolvers[1]!(
          new Response(JSON.stringify({ matchCode: 'HKMNP', created: true }), { status: 200 }),
        );
        secondRes = await second;
      });
      expect(secondRes).toEqual({ ok: false, errorCode: 'aborted' });
      expect(net.hasTransport).toBe(false);
      expect(FakeSocket.all).toHaveLength(1);
    });

    it('aborts the earlier request when two quickMatch() calls overlap', async () => {
      const signals: Array<AbortSignal | null | undefined> = [];
      const resolvers: Array<(res: Response) => void> = [];
      vi.stubGlobal(
        'fetch',
        vi.fn((_url: string | URL | Request, init?: RequestInit) => {
          signals.push(init?.signal);
          return new Promise<Response>((resolve) => {
            resolvers.push(resolve);
          });
        }),
      );

      let first!: ReturnType<typeof net.quickMatch>;
      let second!: ReturnType<typeof net.quickMatch>;
      await act(async () => {
        first = net.quickMatch(0);
        second = net.quickMatch(3);
      });
      expect(signals[0]?.aborted).toBe(true);
      expect(signals[1]?.aborted).toBe(false);

      let firstRes!: Awaited<ReturnType<typeof net.quickMatch>>;
      let secondRes!: Awaited<ReturnType<typeof net.quickMatch>>;
      await act(async () => {
        resolvers[1]!(
          new Response(JSON.stringify({ matchCode: 'HKMNP', created: false }), { status: 200 }),
        );
        secondRes = await second;
        resolvers[0]!(
          new Response(JSON.stringify({ matchCode: 'WXYZ9', created: true }), { status: 200 }),
        );
        firstRes = await first;
      });
      expect(secondRes).toEqual({ ok: true, matchCode: 'HKMNP', created: false });
      expect(firstRes).toEqual({ ok: false, errorCode: 'aborted' });
      expect(net.matchCode).toBe('HKMNP');
      expect(FakeSocket.all).toHaveLength(1);
    });
  });

  describe('a quick match whose table fills up first', () => {
    let searches: {
      body: unknown;
      signal: AbortSignal | null | undefined;
      answer: (res: Response) => void;
    }[];

    beforeEach(() => {
      searches = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(
          (_url: string, init?: RequestInit) =>
            new Promise<Response>((answer) => {
              searches.push({ body: JSON.parse(String(init?.body)), signal: init?.signal, answer });
            }),
        ),
      );
    });

    /** Answer a search, then let the provider work through its promises. */
    const findTable = async (search: number, matchCode: string) => {
      const res = { ok: true, status: 200, json: async () => ({ matchCode, created: false }) };
      await act(async () => {
        searches[search]!.answer(res as unknown as Response);
        for (let i = 0; i < 20; i++) await Promise.resolve();
      });
    };
    const refuseFull = async () => {
      await step(() => FakeSocket.last.open());
      await refuse('ROOM_FULL');
    };
    const joinTable = async () => {
      await step(() => void net.quickMatch(3));
      await findTable(0, 'HKMNP');
    };

    it('looks once more at the same minimum and sits down at the new table', async () => {
      await step(() => void net.quickMatch(3));
      expect(net.joinPhase).toBe('finding');
      await findTable(0, 'HKMNP');
      expect(net.joinPhase).toBe('connecting');
      await refuseFull();
      expect(searches.map((s) => s.body)).toEqual([{ faanMin: 3 }, { faanMin: 3 }]);
      expect(net.joinPhase).toBe('finding');
      expect(net.refusal).toBeNull();
      expect(net.matchCode).toBeNull();

      await findTable(1, 'WXYZ9');
      expect(FakeSocket.all).toHaveLength(2);
      await accept();
      expect(net.joinPhase).toBeNull();
      expect(FakeSocket.last.sent[0]).toMatchObject({
        t: 'hello',
        matchCode: 'WXYZ9',
        quickMatch: true,
        faanMin: 3,
      });
      expect(FakeSocket.last.sent[0]).not.toHaveProperty('spectate');
      expect(net.joinInfo).toMatchObject({ code: 'WXYZ9', quickMatch: true });
      expect(useGame.getState().you).toBe(1);
    });

    it('reports a second full table instead of searching on', async () => {
      await joinTable();
      await refuseFull();
      await findTable(1, 'WXYZ9');
      await refuseFull();
      await wait(60_000);
      expect(net.refusal).toBe('ROOM_FULL');
      expect(net.joinPhase).toBeNull();
      expect(net.matchCode).toBeNull();
      expect(searches).toHaveLength(2);
      expect(FakeSocket.all).toHaveLength(2);

      // "Try again" is a new request, so it may look twice as well.
      await step(() => net.reconnectNow());
      expect(net.refusal).toBeNull();
      expect(searches).toHaveLength(3);
      await findTable(2, 'ABCDE');
      await refuseFull();
      expect(searches).toHaveLength(4);
    });

    it('says the table was full when the second search fails', async () => {
      await joinTable();
      await refuseFull();
      await act(async () => {
        searches[1]!.answer({ ok: false, status: 500 } as Response);
        for (let i = 0; i < 20; i++) await Promise.resolve();
      });
      expect(net.refusal).toBe('ROOM_FULL');
      expect(net.joinPhase).toBeNull();
      expect(FakeSocket.all).toHaveLength(1);
    });

    it.each([
      { name: 'cancelling', act: () => net.leave(), code: null },
      { name: 'joining a room', act: () => net.joinOnline('ABCDE'), code: 'ABCDE' },
      { name: 'starting a solo match', act: () => net.joinSolo(), code: 'SOLO' },
    ])('drops the second search on $name', async ({ act: choose, code }) => {
      await joinTable();
      await refuseFull();
      expect(searches).toHaveLength(2);

      await step(choose);
      expect(searches[1]!.signal?.aborted).toBe(true);
      const sockets = FakeSocket.all.length;
      await findTable(1, 'WXYZ9');
      expect(net.matchCode).toBe(code);
      expect(FakeSocket.all).toHaveLength(sockets);
    });

    it('never moves a player who already had a seat', async () => {
      await joinTable();
      await accept();
      await step(() => FakeSocket.last.close());
      await wait(5_000);
      expect(FakeSocket.all).toHaveLength(2);
      await refuseFull();
      expect(net.refusal).toBe('ROOM_FULL');

      await step(() => net.reconnectNow());
      await refuseFull();
      expect(net.refusal).toBe('ROOM_FULL');
      expect(net.matchCode).toBe('HKMNP');
      expect(searches).toHaveLength(1);
    });

    it('does not search for a player who asked for one room', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await refuseFull();
      expect(net.refusal).toBe('ROOM_FULL');
      expect(net.matchCode).toBe('ABCDE');
      expect(searches).toHaveLength(0);
    });
  });

  // Each answer comes in the same `act` as the join, so before the effects that listen.
  describe('a server that answers before the app listens', () => {
    const PAST_FIRST_STATE_TIMEOUT = 15_500;

    it('reports a full room whose server hangs up straight away', async () => {
      await step(() => {
        net.joinOnline('HKMNP');
        FakeSocket.last.open();
        FakeSocket.last.receive({ t: 'error', code: 'ROOM_FULL' });
        FakeSocket.last.closeFromServer();
      });
      expect(net.refusal).toBe('ROOM_FULL');
      expect(net.status).toBe('closed');
      expect(net.joinPhase).toBeNull();
      expect(FakeSocket.all).toHaveLength(1);
    });

    it('sits down at once and stays past the first-state timeout', async () => {
      await step(() => {
        net.joinOnline('HKMNP');
        FakeSocket.last.open();
        FakeSocket.last.receive({
          t: 'state',
          state: inPlay(),
          you: 1,
          reconnectToken: 'token-1',
        });
      });
      expect(useGame.getState().you).toBe(1);
      expect(net.joinPhase).toBeNull();

      await wait(PAST_FIRST_STATE_TIMEOUT);
      expect(net.status).toBe('open');
      expect(net.hasTransport).toBe(true);
      expect(FakeSocket.all).toHaveLength(1);
      expect(FakeSocket.last.closed).toBe(false);
    });

    it('goes back once, with its token, to a seat whose connection closed straight away', async () => {
      await step(() => {
        net.joinOnline('HKMNP');
        FakeSocket.last.open();
        FakeSocket.last.receive({
          t: 'state',
          state: inPlay(),
          you: 1,
          reconnectToken: 'token-1',
        });
        FakeSocket.last.closeFromServer();
      });
      const first = FakeSocket.last;
      expect(useGame.getState().you).toBe(1);
      expect(net.status).toBe('closed');
      expect(net.joinPhase).toBeNull();
      expect(net.reconnectAttempt).toBe(1);
      expect(FakeSocket.all).toHaveLength(1);

      await wait(2_000);
      expect(FakeSocket.all).toHaveLength(2);
      await accept();
      expect(FakeSocket.last.sent[0]).toMatchObject({
        t: 'hello',
        matchCode: 'HKMNP',
        reconnectToken: 'token-1',
      });
      expect(net.reconnectAttempt).toBe(0);

      // Neither connection's first-state timeout is still running.
      await wait(PAST_FIRST_STATE_TIMEOUT);
      expect(FakeSocket.all).toHaveLength(2);
      expect(net.status).toBe('open');
      expect(net.reconnectExhausted).toBe(false);
      expect(first.sent.map((m) => m.t)).toEqual(['hello']);
    });

    it('ignores the answer when the player cancels first', async () => {
      await step(() => {
        net.joinOnline('HKMNP');
        FakeSocket.last.open();
        FakeSocket.last.receive(
          { t: 'state', state: inPlay(), you: 1, reconnectToken: 'token-1' },
          { t: 'error', code: 'ROOM_FULL' },
        );
        net.leave();
      });
      await wait(PAST_FIRST_STATE_TIMEOUT);
      expect(useGame.getState().state).toBeNull();
      expect(net.refusal).toBeNull();
      expect(net.status).toBe('idle');
      expect(net.joinPhase).toBeNull();
      expect(net.matchCode).toBeNull();
      expect(FakeSocket.all).toHaveLength(1);
      expect(FakeSocket.last.closed).toBe(true);
    });
  });

  describe('a first online connection that gets no answer', () => {
    // Any limit from 10 to 15 s passes. The heartbeat only starts at 25 s.
    const TOO_SOON = 9_000;
    const TOO_LONG = 15_500;

    it.each([
      { name: 'never opens', opens: false },
      { name: 'opens but never sends the match', opens: true },
    ])('gives up when the socket $name, and can be retried', async ({ opens }) => {
      await step(() => net.joinOnline('ABCDE'));
      if (opens) await step(() => FakeSocket.last.open());
      await wait(TOO_SOON);
      expect(net.hasTransport).toBe(true);

      await wait(TOO_LONG - TOO_SOON);
      expect(net.hasTransport).toBe(false);
      expect(net.status).toBe('closed');
      expect(net.refusal).toBeNull();
      expect(FakeSocket.last.closed).toBe(true);
      // The room may hold this player's live game, so its seat is not given up.
      expect(FakeSocket.last.sent.map((m) => m.t)).toEqual(opens ? ['hello'] : []);
      await wait(60_000);
      expect(FakeSocket.all).toHaveLength(1);

      await step(() => net.reconnectNow());
      expect(FakeSocket.all).toHaveLength(2);
      await accept();
      await wait(TOO_LONG);
      expect(net.status).toBe('open');
    });

    it('gives up the seat of a Quick Match that never answers', async () => {
      const json = async () => ({ matchCode: 'HKMNP', created: false });
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({ ok: true, status: 200, json })),
      );
      await act(async () => {
        await net.quickMatch(3);
      });
      const socket = FakeSocket.last;
      await step(() => socket.open());
      expect(socket.sent[0]).toMatchObject({ t: 'hello', matchCode: 'HKMNP', quickMatch: true });
      expect(socket.sent[0]).not.toHaveProperty('reconnectToken');
      await wait(TOO_LONG);
      expect(socket.sent.map((m) => m.t)).toEqual(['hello', 'leave']);
      expect(socket.closed).toBe(true);
      expect(net.status).toBe('closed');
    });

    it('leaves a match in play alone', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await wait(TOO_SOON);
      await accept();
      await wait(TOO_LONG);
      expect(net.status).toBe('open');
      expect(FakeSocket.last.closed).toBe(false);
    });

    it('goes on retrying a match in play when a new connection stalls', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await accept();
      await step(() => FakeSocket.last.close());
      await wait(2_000);
      expect(FakeSocket.all).toHaveLength(2);

      await step(() => FakeSocket.last.open());
      await wait(TOO_LONG);
      expect(FakeSocket.all[1]!.closed).toBe(true);
      expect(FakeSocket.all[1]!.sent).not.toContainEqual({ t: 'leave' });
      expect(net.reconnectAttempt).toBe(2);
      expect(FakeSocket.all).toHaveLength(3);
      await accept();
      expect(net.reconnectAttempt).toBe(0);
    });

    it('stops waiting when the player leaves for a solo match', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await wait(TOO_SOON);
      await step(() => net.leave());
      await wait(TOO_LONG);
      expect(net.status).toBe('idle');

      await step(() => net.joinOnline('ABCDE'));
      await step(() => net.joinSolo());
      await wait(TOO_LONG);
      expect(net.matchCode).toBe('SOLO');
      expect(net.hasTransport).toBe(true);
    });

    it('keeps the seat of a reloaded match when its server stalls', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await accept();
      // A reload starts a new provider; the seat token outlives it.
      await act(async () => root.render(createElement('div')));
      await act(async () => mount());
      await step(() => net.joinOnline('ABCDE'));
      await step(() => FakeSocket.last.open());
      expect(FakeSocket.last.sent[0]).toMatchObject({ reconnectToken: 'token-1' });
      await wait(TOO_LONG);
      expect(FakeSocket.last.closed).toBe(true);
      expect(FakeSocket.last.sent).not.toContainEqual({ t: 'leave' });
    });

    it('gives up the seat it asked for when the player picks another room first', async () => {
      await step(() => net.joinOnline('ABCDE'));
      const first = FakeSocket.last;
      await step(() => first.open());
      await step(() => net.joinOnline('WXYZ9'));
      expect(first.sent.map((m) => m.t)).toEqual(['hello', 'leave']);
      expect(first.closed).toBe(true);
    });

    it('has no seat to give up after a refusal', async () => {
      await step(() => net.joinOnline('ABCDE'));
      const first = FakeSocket.last;
      await step(() => first.open());
      await refuse('ROOM_FULL');
      await step(() => net.joinOnline('WXYZ9'));
      expect(first.sent.map((m) => m.t)).toEqual(['hello']);
    });

    it('gives the next room its own full wait', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await wait(TOO_SOON);
      await step(() => net.joinOnline('WXYZ9'));
      await wait(TOO_SOON);
      expect(net.hasTransport).toBe(true);
      expect(net.matchCode).toBe('WXYZ9');
    });
  });

  describe('PersonalStats reconnect recovery', () => {
    const winTile = { kind: 'suit', suit: 'man', rank: 1, copy: 0 } as const;
    const resolvedWin = (seed: number, winner: 0 | 1 | 2 | 3 = 1, faan = 3): GameState => ({
      ...emptyState(DEFAULT_RULES),
      phase: 'resolved',
      seed,
      prevailingWind: 'E',
      dealer: 0,
      scoreboard:
        winner === 1 ? { 0: -faan, 1: faan, 2: 0, 3: 0 } : { 0: faan, 1: -faan, 2: 0, 3: 0 },
      lastResult: {
        kind: 'win',
        winner,
        from: winner === 1 ? 0 : 1,
        tile: winTile,
        selfDraw: false,
        faan,
        breakdown: [{ name: '混一色', english: 'Half flush', faan, tiles: [] }],
      },
    });
    const resolvedDraw = (seed: number): GameState => ({
      ...emptyState(DEFAULT_RULES),
      phase: 'resolved',
      seed,
      lastResult: { kind: 'draw', reason: 'wall-empty' },
    });

    it('recovers a resolved win missed during disconnect and dedupes repeated state snapshots', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await accept();
      await step(() => FakeSocket.last.close());

      // Hand 1 resolves while disconnected; reconnect delivers `state` directly in `resolved`.
      await wait(60_000);
      const hand1 = resolvedWin(101, 1, 5);
      await step(() => {
        FakeSocket.last.open();
        FakeSocket.last.receive({ t: 'state', state: hand1, you: 1, reconnectToken: 'token-1' });
      });
      expect(usePersonalStats.getState().stats).toMatchObject({
        handsPlayed: 1,
        wins: 1,
        losses: 0,
        totalFaan: 5,
        highestFaan: 5,
        currentStreak: 1,
      });

      // Another disconnect/reconnect on the same resolved hand must NOT double-count.
      await step(() => FakeSocket.last.close());
      await wait(60_000);
      await step(() => {
        FakeSocket.last.open();
        FakeSocket.last.receive({ t: 'state', state: hand1, you: 1, reconnectToken: 'token-1' });
      });
      expect(usePersonalStats.getState().stats.handsPlayed).toBe(1);
      expect(usePersonalStats.getState().stats.wins).toBe(1);

      // A later hand missed across another reconnect IS recorded.
      await step(() => FakeSocket.last.close());
      await wait(60_000);
      await step(() => {
        FakeSocket.last.open();
        FakeSocket.last.receive({
          t: 'state',
          state: resolvedDraw(102),
          you: 1,
          reconnectToken: 'token-1',
        });
      });
      expect(usePersonalStats.getState().stats).toMatchObject({
        handsPlayed: 2,
        wins: 1,
        draws: 1,
        currentStreak: 1,
      });
    });

    it('does not double-count a hand already recorded via delta when reconnect sends state', async () => {
      await step(() => net.joinOnline('ABCDE'));
      await accept();
      const hand = resolvedWin(201, 1, 4);
      await step(() => {
        FakeSocket.last.receive({
          t: 'delta',
          events: [
            {
              t: 'won',
              seat: 1,
              from: 0,
              tile: winTile,
              selfDraw: false,
              faan: 4,
              breakdown: [{ name: '混一色', english: 'Half flush', faan: 4, tiles: [] }],
            },
          ],
          state: hand,
        });
      });
      expect(usePersonalStats.getState().stats).toMatchObject({
        handsPlayed: 1,
        wins: 1,
        totalFaan: 4,
      });

      // Reconnect sends the exact same resolved state snapshot.
      await step(() => FakeSocket.last.close());
      await wait(60_000);
      await step(() => {
        FakeSocket.last.open();
        FakeSocket.last.receive({ t: 'state', state: hand, you: 1, reconnectToken: 'token-1' });
      });
      expect(usePersonalStats.getState().stats).toMatchObject({
        handsPlayed: 1,
        wins: 1,
        totalFaan: 4,
      });
    });

    it('skips spectator and lesson resolved states without suppressing real seated hands', async () => {
      await step(() => net.joinOnline('ABCDE', { asSpectator: true }));
      const hand = resolvedWin(301, 1, 3);
      await step(() => {
        FakeSocket.last.open();
        FakeSocket.last.receive({ t: 'state', state: hand, you: 'spectator' });
      });
      expect(usePersonalStats.getState().stats.handsPlayed).toBe(0);

      // Rejoining the same room as a seated player still counts the hand.
      await step(() => net.joinOnline('ABCDE'));
      await step(() => {
        FakeSocket.last.open();
        FakeSocket.last.receive({ t: 'state', state: hand, you: 1, reconnectToken: 'token-1' });
      });
      expect(usePersonalStats.getState().stats.handsPlayed).toBe(1);

      // A resolved lesson state must not be counted.
      await step(() => net.leave());
      await step(() => net.joinSoloTutorial('scoring-intro'), 1_000);
      while (useTutorial.getState().active) await step(() => useTutorial.getState().advance());
      expect(useGame.getState().state?.phase).toBe('resolved');
      expect(usePersonalStats.getState().stats.handsPlayed).toBe(1);
    });

    it('does not double-count a resolved solo hand resumed after page reload', async () => {
      await step(() => net.joinSolo());
      const hand = resolvedWin(401, 0, 6);
      const lobby = { players: [], host: null, rules: hand.rules };
      usePersonalStats.getState().recordEvents(
        [
          {
            t: 'won',
            seat: 0,
            from: 1,
            tile: winTile,
            selfDraw: false,
            faan: 6,
            breakdown: [],
          },
        ],
        0,
        JSON.stringify([
          'solo',
          hand.seed,
          hand.prevailingWind,
          hand.dealer,
          null,
          hand.discardOrder.length,
          hand.scoreboard[0],
          hand.scoreboard[1],
          hand.scoreboard[2],
          hand.scoreboard[3],
          ['win', 0, 1, 0, 6, 0],
        ]),
      );
      expect(usePersonalStats.getState().stats.handsPlayed).toBe(1);

      // Reload emits initial `state` for the same resolved solo hand.
      await step(() => net.joinSoloResume({ version: 1, state: hand, lobby, you: 0 }), 10);
      expect(usePersonalStats.getState().stats.handsPlayed).toBe(1);
    });
  });
});
