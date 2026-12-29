import type { Seat } from '@mahjong/game-logic';
import { emptyState, soloRulesFrom, startHand } from '@mahjong/game-logic';
import {
  isValidMatchCode,
  type ListLobbiesResponse,
  type RuleConfig,
  type SessionBotKind,
  type WireAction,
} from '@mahjong/protocol';
import { router } from 'expo-router';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import { getDisplayName, getPlayerId } from '../identity';
import { forgetOpenRecording, useRecorder } from '../replay/recorder';
import { useGame } from '../state/game';
import { resolvedHandKey, usePersonalStats } from '../state/personal-stats';
import { clearSoloSnapshot, type SoloSnapshot } from '../state/solo-persist';
import { isLessonHand, LESSONS, useTutorial } from '../state/tutorial';
import { preload3DScenes } from '../three/entry';
import { resolveRenderer } from '../three/renderer';
import { buildKickSeatMessage, buildTransferHostMessage } from './host-controls';
import { isSameJoin, type JoinInfo } from './join-info';
import { getActiveLanHostBridge, stopLanHosting } from './lan-host-bridge';
import type { LobbyListFilters } from './lobby-filters';
import { normalizeLanHostUrl } from './match-route';
import { type QuickMatchResult, requestQuickMatch } from './quick-match';
import { computeBackoffMs, shouldRetry } from './reconnect-backoff';
import { clearReconnectToken, getReconnectToken } from './reconnect-token';
import { resolveServerHost } from './server-host';
import {
  applyTestWallDepth,
  createSoloTransport,
  type SoloTransportControls,
} from './solo-transport';
import { reportTutorial, reportVisit, statsLeaveMatch } from './stats';
import {
  createLanTransport,
  createOnlineTransport,
  type FetchLobbyListOptions,
  FIRST_STATE_TIMEOUT_MS,
  fetchLobbyList,
  type Transport,
  type TransportStatus,
} from './transport';
import { useReconnectOnForeground } from './use-reconnect';
import { useWireRouter } from './use-wire-router';

/**
 * How far an online join has come before the server delivers the match:
 * `'finding'` while Quick Match looks for a table (also when it looks again
 * because the first one filled up), `'connecting'` from dialing a table until
 * its first `state`. Null otherwise, also while a match reconnects.
 */
export type JoinPhase = 'finding' | 'connecting' | null;

interface TransportContextValue {
  matchCode: string | null;
  /** The online join under way, or null. `leave()` cancels it in either phase. */
  joinPhase: JoinPhase;
  hasTransport: boolean;
  /** 'idle' before any join, otherwise the underlying transport's status. */
  status: 'idle' | TransportStatus;
  /** Current automatic reconnect attempt (0 when connected or idle). */
  reconnectAttempt: number;
  /** True once automatic reconnect retries have been exhausted. */
  reconnectExhausted: boolean;
  /** Error code with which the server turned this client away, or null.
   *  Nothing reconnects on its own then; see `useRefusal` for the UI side. */
  refusal: string | null;
  /** Immediately reset backoff and attempt to reconnect the current online/LAN match.
   *  A Quick Match that never got a seat looks for a table again. */
  reconnectNow: () => void;
  /** Resolved server host string for the most recent online join, for diagnostics. */
  resolvedHost: string;
  /** Last successful join descriptor — null before any join + after `leave`. */
  joinInfo: JoinInfo | null;
  /**
   * Join an online match. Pass `{ asSpectator: true }` to force the
   * server into spectator mode even when seats are open — drives the
   * lobby-browser "Watch" path.
   */
  joinOnline: (code: string, opts?: { asSpectator?: boolean; quickMatch?: boolean }) => void;
  /** Request an open matching room (or create one) via `POST /quick-match` and join immediately.
   *  Resolves once it dials the table; `joinPhase` and `refusal` tell how that goes. */
  quickMatch: (faanMin?: RuleConfig['faanMin']) => Promise<QuickMatchResult>;
  joinLan: (hostUrl: string, code: string) => void;
  joinSolo: () => void;
  /** Tutorial entry point. Forces all bots to `passive`, seeds the
   *  engine to a deterministic wall via `lesson.seed` + `lesson.dealer`,
   *  and kicks the lesson controller into step 0 so the welcome
   *  overlay surfaces as soon as `<Match>` mounts. */
  joinSoloTutorial: (lessonId: string) => void;
  /** End the lesson, finished or not, but stay in its hand: the user's own bots
   *  take over from the lesson's, which never call or win on a discard. */
  playOnAfterLesson: () => void;
  /** Reload-survival entry point: seed a fresh solo transport with the
   *  persisted engine snapshot read from `mj.activeMatch.solo.v1`.
   *  See `apps/client/app/match.tsx` and the lobby's "Resume match". */
  joinSoloResume: (snap: SoloSnapshot) => void;
  leave: () => void;
  send: (action: WireAction) => void;
  sendChat: (text: string) => void;
  /** Solo: live-update + persist `settings.botSkills`. Online/LAN: send to host. */
  seatBot: (seat: Seat, kind: SessionBotKind) => void;
  /** No-op for solo (the user always holds seat 0). Online/LAN: send to host. */
  unseatBot: (seat: Seat) => void;
  /** Host-only (online/LAN): transfer room host privileges to another connected human seat. */
  transferHost: (seat: Seat) => void;
  /** Host-only (online/LAN waiting room): kick a guest or bot from a seat. */
  kickSeat: (seat: Seat) => void;
  /** Fetch the public lobby list from the configured online server.
   *  Returns null on any error (offline, server doesn't support it,
   *  parse failure). The lobby-browser modal calls this on open + on
   *  manual refresh. */
  fetchOpenLobbies: (
    filters?: LobbyListFilters,
    options?: FetchLobbyListOptions,
  ) => Promise<ListLobbiesResponse | null>;
}

const TransportContext = createContext<TransportContextValue | null>(null);

const CLAIM_RACE_WINDOW_MS = 5_000;

/** Let every bot choose its own moves again. */
function clearLessonBotRules(): void {
  globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ = undefined;
  globalThis.__MAHJONG_TUTORIAL_FORCE_PASS__ = undefined;
}

function statsScopeFor(join: JoinInfo | null): string | undefined {
  if (!join) return undefined;
  if (join.kind === 'solo') return 'solo';
  if (join.kind === 'lan') return `lan:${join.hostUrl}:${join.code}`;
  return `online:${join.host}:${join.code}`;
}

/**
 * Single source of truth for the live transport. Owns the WebSocket /
 * solo-bot loop and exposes join / leave / send / sendChat actions to
 * the rest of the app via `useTransport()`. Inbound `ServerMessage`
 * routing lives in `useWireRouter` (`./use-wire-router.ts`); the
 * AppState foreground-rejoin listener lives in
 * `useReconnectOnForeground` (`./use-reconnect.ts`).
 *
 * Mounted once in `app/_layout.tsx`. The lobby and match routes consume
 * it via `useTransport()`.
 *
 * **Background lifecycle:** iOS suspends WebSockets within ~30s of the
 * app being backgrounded. We don't proactively close on background —
 * short screen locks should leave the socket alive — but a `closed`
 * status flip from a long-suspended socket nulls the transport, and
 * the AppState foreground handler then re-creates it. `MatchSession.
 * snapshot()/restore()` round-trips the engine state so the user lands
 * back where they were.
 */
export function TransportProvider({ children }: { children: ReactNode }) {
  const [transport, setTransport] = useState<Transport | null>(null);
  const transportRef = useRef<Transport | null>(null);
  const [matchCode, setMatchCode] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | TransportStatus>('idle');
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [reconnectExhausted, setReconnectExhausted] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [resolvedHost, setResolvedHost] = useState<string>('');
  /** Re-create info captured the last time we joined, exposed via the
   *  context so route components can rebuild the URL on reload. The
   *  parallel ref mirrors the same value for callbacks that need the
   *  latest value without the extra re-render churn of treating it as
   *  a useCallback dep (AppState foreground listener, status close
   *  handler). */
  const [joinInfo, setJoinInfo] = useState<JoinInfo | null>(null);
  const reconnectInfoRef = useRef<JoinInfo | null>(null);
  const refusalRef = useRef<string | null>(null);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [joinPhase, setJoinPhase] = useState<JoinPhase>(null);
  /** The server has delivered the match of `reconnectInfoRef`, so a lost connection is retried. */
  const establishedRef = useRef(false);
  /** An online connection that asked for a new seat and has heard nothing back yet. */
  const awaitingSeatRef = useRef<Transport | null>(null);
  /** The Quick Match behind the current join, and whether it already looked for a second table. */
  const quickMatchRef = useRef<{ faanMin: RuleConfig['faanMin']; requeued: boolean } | null>(null);
  const joinSeqRef = useRef(0);
  const quickMatchAbortRef = useRef<AbortController | null>(null);
  const hostedLanRef = useRef<{ bridge: object; hostUrl: string; code: string } | null>(null);

  const stopLeakedLanHost = useCallback((nextLan?: { hostUrl: string; code: string }) => {
    const activeBridge = getActiveLanHostBridge();
    if (activeBridge === null) {
      hostedLanRef.current = null;
      return;
    }
    if (!nextLan) {
      hostedLanRef.current = null;
      void stopLanHosting();
      return;
    }
    const prev = hostedLanRef.current;
    if (prev === null || prev.bridge !== activeBridge) {
      // Fresh bridge created by `useLanHost` right before calling `joinLan`.
      hostedLanRef.current = { bridge: activeBridge, hostUrl: nextLan.hostUrl, code: nextLan.code };
      return;
    }
    const sameHostedTarget =
      prev.code === nextLan.code &&
      normalizeLanHostUrl(prev.hostUrl) === normalizeLanHostUrl(nextLan.hostUrl);
    if (!sameHostedTarget) {
      hostedLanRef.current = null;
      void stopLanHosting();
    }
  }, []);

  const cancelPendingQuickMatch = useCallback(() => {
    joinSeqRef.current += 1;
    const controller = quickMatchAbortRef.current;
    quickMatchAbortRef.current = null;
    controller?.abort();
  }, []);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const resetReconnectState = useCallback(() => {
    clearReconnectTimer();
    reconnectAttemptRef.current = 0;
    setReconnectAttempt(0);
    setReconnectExhausted(false);
  }, [clearReconnectTimer]);

  useEffect(
    () => () => {
      clearReconnectTimer();
      cancelPendingQuickMatch();
      const current = transportRef.current;
      transportRef.current = null;
      current?.close();
    },
    [clearReconnectTimer, cancelPendingQuickMatch],
  );

  const reset = useGame((s) => s.reset);
  const recorderFinalizeMatch = useRecorder((s) => s.finalizeMatch);

  // Tracks the wall-clock timestamp of the user's most recent
  // non-pass `declareClaim` action. Used by the wire router's error
  // handler to recognise a server `PHASE` bounce that's racing with a
  // hard-fallback resolution — when it fires within
  // `CLAIM_RACE_WINDOW_MS` of a meaningful claim attempt, the router
  // surfaces a "claim missed" toast so the user knows their click
  // landed too late.
  const lastMeaningfulClaimRef = useRef<number>(0);

  /**
   * Close a connection. If it asked for a new seat and was never answered, give
   * that seat up, or the server would keep it with a stand-in. A player who may
   * already hold a seat (joined before, or sent its token) keeps it.
   */
  const hangUp = useCallback((old: Transport | null) => {
    if (old !== null && old === awaitingSeatRef.current) {
      awaitingSeatRef.current = null;
      // Does nothing unless the socket is open.
      old.send({ t: 'leave' });
    }
    old?.close();
  }, []);

  /** Put `next` on the wire; null stands for a connection that never started. */
  const swap = useCallback(
    (next: Transport | null, code: string | null) => {
      cancelPendingQuickMatch();
      if (resolveRenderer(useGame.getState().settings.renderer) === '3d') {
        preload3DScenes();
      }
      const prev = transportRef.current;
      transportRef.current = next;
      if (prev !== next) hangUp(prev);
      setTransport(next);
      setMatchCode(code);
      setStatus(next?.status() ?? 'closed');
    },
    [cancelPendingQuickMatch, hangUp],
  );

  const recordRefusal = useCallback((code: string | null) => {
    refusalRef.current = code;
    setRefusal(code);
  }, []);

  // Mirror the join descriptor into the React state (for URL
  // reconstruction on reload) and the parallel ref (for callbacks that
  // need the latest value without a useCallback dep churn).
  const recordJoin = useCallback(
    (info: JoinInfo) => {
      establishedRef.current &&= isSameJoin(reconnectInfoRef.current, info);
      quickMatchRef.current = null;
      reconnectInfoRef.current = info;
      setJoinInfo(info);
      setJoinPhase(info.kind === 'online' && !establishedRef.current ? 'connecting' : null);
      recordRefusal(null);
      useGame.getState().setRoomNotice(null);
    },
    [recordRefusal],
  );

  /** Forget a join that never got a seat, along with its room code. */
  const dropUnseatedJoin = useCallback(() => {
    const prev = transportRef.current;
    transportRef.current = null;
    hangUp(prev);
    resetReconnectState();
    setTransport(null);
    setMatchCode(null);
    setStatus('idle');
    reconnectInfoRef.current = null;
    setJoinInfo(null);
    setJoinPhase(null);
    recordRefusal(null);
  }, [hangUp, resetReconnectState, recordRefusal]);

  const openOnline = useCallback(
    (
      code: string,
      opts: {
        asSpectator?: boolean;
        quickMatch?: boolean;
        faanMin?: RuleConfig['faanMin'];
        resetBackoff?: boolean;
      } = {},
    ) => {
      stopLeakedLanHost();
      const spectate = opts.asSpectator === true;
      const prev = reconnectInfoRef.current;
      const quickMatch =
        !spectate &&
        (opts.quickMatch ??
          (prev?.kind === 'online' && prev.code === code && !prev.spectate
            ? prev.quickMatch
            : undefined)) === true;
      const faanMin = quickMatch ? opts.faanMin : undefined;
      if (opts.resetBackoff !== false) resetReconnectState();
      else clearReconnectTimer();
      const host = resolveServerHost();
      const join: JoinInfo = {
        kind: 'online',
        host,
        code,
        ...(spectate ? { spectate: true } : {}),
        ...(quickMatch ? { quickMatch: true } : {}),
      };
      recordJoin(join);
      // Switching transports invalidates any prior solo snapshot — the
      // engine state about to arrive belongs to a different match.
      clearSoloSnapshot();
      setResolvedHost(host);
      const reconnectToken = spectate ? undefined : getReconnectToken(join);
      swap(
        createOnlineTransport({
          host,
          matchCode: code,
          playerId: getPlayerId(),
          displayName: getDisplayName(),
          ...(spectate ? { spectate: true } : {}),
          ...(quickMatch
            ? {
                quickMatch: true,
                ...(faanMin !== undefined ? { faanMin } : {}),
              }
            : {}),
          ...(reconnectToken ? { reconnectToken } : {}),
        }),
        code,
      );
      awaitingSeatRef.current =
        reconnectToken || establishedRef.current ? null : transportRef.current;
    },
    [swap, recordJoin, resetReconnectState, clearReconnectTimer, stopLeakedLanHost],
  );

  const joinOnline = useCallback(
    (code: string, opts?: { asSpectator?: boolean; quickMatch?: boolean }) => {
      openOnline(code, { ...opts, resetBackoff: true });
    },
    [openOnline],
  );

  const findTable = useCallback(
    async (
      preferredFaanMin: RuleConfig['faanMin'],
      requeued: boolean,
    ): Promise<QuickMatchResult> => {
      cancelPendingQuickMatch();
      // A join still waiting for its seat must not take over when it answers late.
      if (reconnectInfoRef.current?.kind !== 'solo' && !establishedRef.current) dropUnseatedJoin();
      const search = { faanMin: preferredFaanMin, requeued };
      quickMatchRef.current = search;
      setJoinPhase('finding');
      const seq = joinSeqRef.current;
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      quickMatchAbortRef.current = controller;
      const host = resolveServerHost();
      setResolvedHost(host);
      try {
        const result = await requestQuickMatch(host, {
          faanMin: preferredFaanMin,
          ...(controller ? { signal: controller.signal } : {}),
        });
        if (joinSeqRef.current !== seq) {
          return { ok: false, errorCode: 'aborted' };
        }
        if (result.ok) {
          establishedRef.current = false;
          openOnline(result.matchCode, {
            quickMatch: true,
            faanMin: preferredFaanMin,
            resetBackoff: true,
          });
          quickMatchRef.current = search;
        } else {
          setJoinPhase(null);
        }
        return result;
      } finally {
        if (quickMatchAbortRef.current === controller) {
          quickMatchAbortRef.current = null;
        }
      }
    },
    [cancelPendingQuickMatch, dropUnseatedJoin, openOnline],
  );

  const quickMatch = useCallback(
    (faanMin?: RuleConfig['faanMin']) =>
      findTable(faanMin ?? useGame.getState().settings.lobbyRulePrefs.faanMin, false),
    [findTable],
  );

  const openLan = useCallback(
    (hostUrl: string, code: string, resetBackoff = true) => {
      stopLeakedLanHost({ hostUrl, code });
      if (resetBackoff) resetReconnectState();
      else clearReconnectTimer();
      const join = { kind: 'lan', hostUrl, code } as const;
      recordJoin(join);
      clearSoloSnapshot();
      // Mirror `joinOnline`: tell the lobby's connection-status line
      // which host we're trying so a failed connection surfaces the
      // actual URL ("Tried http://192.168.1.42:7777") instead of the
      // useless "Tried (no host)" fallback.
      setResolvedHost(hostUrl);
      const reconnectToken = getReconnectToken(join);
      let next: Transport | null = null;
      try {
        next = createLanTransport({
          hostUrl,
          matchCode: code,
          playerId: getPlayerId(),
          displayName: getDisplayName(),
          ...(reconnectToken ? { reconnectToken } : {}),
        });
      } catch (err) {
        // What was typed is no address, or an https page asked for a plain
        // `ws://` socket, which browsers forbid.
        console.warn('joinLan: could not open a socket', err);
      }
      swap(next, code);
    },
    [swap, recordJoin, resetReconnectState, clearReconnectTimer, stopLeakedLanHost],
  );

  const joinLan = useCallback(
    (hostUrl: string, code: string) => {
      openLan(hostUrl, code, true);
    },
    [openLan],
  );

  const reconnectNow = useCallback(() => {
    const search = quickMatchRef.current;
    if (search && !establishedRef.current) {
      void findTable(search.faanMin, false).then((result) => {
        // Nobody else hears about this search.
        if (!result.ok && result.errorCode !== 'aborted') setStatus('closed');
      });
      return;
    }
    const info = reconnectInfoRef.current;
    if (!info || info.kind === 'solo') return;
    if (info.kind === 'online') {
      openOnline(info.code, {
        ...(info.spectate ? { asSpectator: true } : {}),
        ...(info.quickMatch ? { quickMatch: true } : {}),
        resetBackoff: true,
      });
    } else if (info.kind === 'lan') {
      openLan(info.hostUrl, info.code, true);
    }
  }, [findTable, openOnline, openLan]);

  // Tear down all local transport / match state. Used by both an
  // explicit `leave()` and room-closing server messages (HOST_LEFT,
  // KICKED, ROOM_EXPIRED — handled inside `useWireRouter`), which all
  // need to reset the same fields, stop any active LAN host bridge,
  // and reset the engine store.
  const teardown = useCallback(() => {
    cancelPendingQuickMatch();
    statsLeaveMatch();
    // Persist the in-memory replay draft (auto or explicit) before the
    // store gets cleared. Reads the live settings off the zustand
    // store so teardowns triggered by HOST_LEFT respect the user's
    // current toggles even if they flipped them mid-match.
    const settings = useGame.getState().settings;
    recorderFinalizeMatch(settings.autoRecordReplays, settings.replayQuota);
    // Tear down any in-flight tutorial too — leaving the match
    // mid-lesson should drop the lesson, same as the Skip button.
    useTutorial.getState().dismiss();
    // Clear any lesson-installed bot scripts unconditionally on
    // match teardown, so a follow-up regular solo match doesn't
    // inherit them (e.g. bot 3 stuck pre-discarding a specific
    // tile). Existing e2e specs that set scripts via page.evaluate
    // do so per-test and never trigger teardown mid-test, so this
    // is safe to wipe.
    clearLessonBotRules();
    // The `drawn-game` lesson pins the wall to a small depth via this
    // global; clear unconditionally on teardown so a follow-up regular
    // solo match doesn't inherit the tiny wall and end after a couple
    // of turns. Mirrors the bot-scripts cleanup just above.
    globalThis.__MAHJONG_TEST_WALL_DEPTH__ = undefined;
    resetReconnectState();
    const activeJoin = reconnectInfoRef.current;
    if (activeJoin && activeJoin.kind !== 'solo') {
      clearReconnectToken(activeJoin);
    }
    const prev = transportRef.current;
    transportRef.current = null;
    prev?.close();
    // Only the LAN host has a bridge. Leaving or losing the room (e.g.
    // ROOM_EXPIRED) ends the match for every guest because the server lives
    // in this app: tell them, then free the port, mDNS advertisement, and
    // keep-awake lock for the next `Host LAN match` (which waits for this).
    hostedLanRef.current = null;
    if (getActiveLanHostBridge() !== null) void stopLanHosting();
    setTransport(null);
    setMatchCode(null);
    setStatus('idle');
    reconnectInfoRef.current = null;
    establishedRef.current = false;
    quickMatchRef.current = null;
    setJoinInfo(null);
    setJoinPhase(null);
    recordRefusal(null);
    reset();
  }, [cancelPendingQuickMatch, reset, recorderFinalizeMatch, resetReconnectState, recordRefusal]);

  const leave = useCallback(() => {
    cancelPendingQuickMatch();
    const current = transportRef.current;
    current?.send({ t: 'leave' });
    transportRef.current = null;
    current?.close();
    clearSoloSnapshot();
    teardown();
  }, [cancelPendingQuickMatch, teardown]);

  const joinSolo = useCallback(() => {
    stopLeakedLanHost();
    recordJoin({ kind: 'solo' });
    // Fresh solo launch wipes any stale snapshot from a previous run —
    // the new transport will overwrite it on its first `setState` /
    // `setLobby`, but clearing first guarantees a hard reload between
    // `joinSolo()` and the first emit lands on the lobby, not the
    // previous match's mid-hand state.
    clearSoloSnapshot();
    const skills = useGame.getState().settings.botSkills;
    swap(
      createSoloTransport({
        playerId: getPlayerId(),
        displayName: getDisplayName(),
        botSkills: skills,
      }),
      'SOLO',
    );
  }, [swap, recordJoin, stopLeakedLanHost]);

  const joinSoloTutorial = useCallback(
    (lessonId: string) => {
      const lesson = LESSONS[lessonId];
      if (!lesson) {
        console.warn(`joinSoloTutorial: unknown lesson "${lessonId}"`);
        return;
      }
      // Pre-build the engine state at the lesson's deterministic seed
      // so the wall is identical every run. `seedState` lands the
      // transport straight in `phase: 'turn'`, skipping the dice
      // ceremony + lobby waiting room — without it the user would
      // have to tap "Start match" themselves before the welcome
      // overlay made any sense. `soloRulesFrom()` strips the claim
      // fairness windows so user discards don't park awaiting a
      // soft floor that no other human is waiting on. We additionally
      // zero `turnTimeoutMs` for the lesson — a confused new player
      // shouldn't get yanked off their tile pick after 20 s while
      // they read the caption.
      // Tutorials run with `faanMin: 0` so basic winning shapes
      // qualify — lessons are pedagogical, not balanced ruleset
      // play. The default rule (3 faan) would reject most simple
      // winning hands the lesson scripts can produce.
      const tutorialRules = {
        ...soloRulesFrom(),
        turnTimeoutMs: 0,
        faanMin: 0 as const,
      };
      // Tutorials can override the per-lesson faanMin via the
      // optional Lesson.faanMin field — the rob-the-kong lesson
      // raises it so the user's intermediate ron on the peng
      // discard falls below the floor and the engine pre-passes
      // them (their concealed-hand ron is 1 faan, faanMin: 2 gates
      // it out; the rob, with its +1 搶槓 faan, clears).
      const rulesWithLessonFaan =
        typeof lesson.faanMin === 'number'
          ? { ...tutorialRules, faanMin: lesson.faanMin }
          : tutorialRules;
      const baseState = startHand(
        emptyState(rulesWithLessonFaan),
        lesson.seed,
        lesson.dealer,
      ).state;
      const preparedState = lesson.prepareState ? lesson.prepareState(baseState) : baseState;
      // Optional wall-depth truncation via the `__MAHJONG_TEST_WALL_DEPTH__`
      // global. The `drawn-game` lesson uses this so the wall exhausts
      // in a handful of turns instead of the ~17 minutes a natural drain
      // would take. Applied AFTER prepareState so a lesson hook still
      // owns the rest of the engine-state mutation; see
      // `applyTestWallDepth` for the slice contract.
      const tutorialState = applyTestWallDepth(preparedState);
      const { active, justCompleted } = useTutorial.getState();
      const inMatch =
        useGame.getState().state !== null && active === null && justCompleted === null;
      if (inMatch) {
        // The lesson replaces a real match, so end that one properly: close
        // its recording and tell the others at the table. The next state
        // goes in at once, or the table on screen would unmount in between.
        leave();
        useGame.getState().setState(tutorialState, 0);
        // The route stays too, with the address of the match just left.
        router.setParams({ solo: '1', code: undefined, host: undefined, spectate: undefined });
      } else {
        stopLeakedLanHost();
      }
      recordJoin({ kind: 'solo', lesson: true });
      clearSoloSnapshot();
      forgetOpenRecording();
      // Force every bot to `passive` for the duration of the lesson —
      // a heuristic bot might claim or self-draw mid-walkthrough,
      // which would invalidate the script's predicates. The user's
      // `settings.botSkills` is left untouched so leaving the tutorial
      // returns them to their preferred mix.
      //
      // Layer per-seat scripted moves on top via the existing
      // `__MAHJONG_TEST_BOT_SCRIPTS__` global, which `solo-transport`
      // already consumes inside `withTestScript`. Lessons define
      // these to engineer specific scenarios (e.g. bot 3 discards
      // a specific face so the user gets a chi opportunity); empty
      // scripts make the global a no-op. The teardown path clears
      // the global so a regular post-lesson solo match doesn't
      // inherit the tutorial's scripts.
      const w = globalThis as {
        __MAHJONG_TEST_BOT_SCRIPTS__?: unknown;
        __MAHJONG_TUTORIAL_FORCE_PASS__?: boolean;
      };
      // A copy, because the bots use their script up.
      w.__MAHJONG_TEST_BOT_SCRIPTS__ = structuredClone(lesson.botScripts);
      // Force every bot to pass on unscripted claim windows for the
      // duration of the lesson — without this, `passiveBot.pickClaim`
      // flips a coin and will peng/gang/hu if it can. A passive bot
      // holding a pair matching the user's nudged discard (e.g. an
      // honour pair the peng lesson nudges the user to discard) would
      // opportunistically peng mid-walkthrough and silently break the
      // lesson's predicates. Cleared on tutorial teardown below.
      w.__MAHJONG_TUTORIAL_FORCE_PASS__ = true;
      swap(
        createSoloTransport({
          playerId: getPlayerId(),
          displayName: getDisplayName(),
          botSkills: ['passive', 'passive', 'passive'],
          seedState: tutorialState,
        }),
        'SOLO',
      );
      useTutorial.getState().begin(lessonId);
      reportTutorial(lessonId);
    },
    [swap, recordJoin, leave, stopLeakedLanHost],
  );

  const playOnAfterLesson = useCallback(() => {
    const { lessonSeed, dismiss, setDismissedTutorialSeed } = useTutorial.getState();
    dismiss();
    // The lesson chose the dealer, not the dice, so their card stays closed.
    if (lessonSeed !== null) setDismissedTutorialSeed(lessonSeed);
    clearLessonBotRules();
    recordJoin({ kind: 'solo' });
    const solo = transport as (Transport & Partial<SoloTransportControls>) | null;
    const [first, second, third] = useGame.getState().settings.botSkills;
    solo?.setBotSkill?.(1, first);
    solo?.setBotSkill?.(2, second);
    solo?.setBotSkill?.(3, third);
    // Some lessons end on an example that exists only on screen.
    if (solo?.state) useGame.getState().setState(solo.state());
  }, [transport, recordJoin]);

  const joinSoloResume = useCallback(
    (snap: SoloSnapshot) => {
      stopLeakedLanHost();
      recordJoin({ kind: 'solo' });
      const { rules, phase, turnDeadlineMs } = snap.state;
      // A turn in progress starts over: its deadline may be long gone, and the
      // player should see the hand before a tile is thrown for them.
      const state =
        phase === 'turn' && turnDeadlineMs !== undefined
          ? { ...snap.state, turnDeadlineMs: Date.now() + rules.turnTimeoutMs }
          : snap.state;
      // Hydrate the zustand store BEFORE creating the transport so the
      // first render after route mount already has the engine + lobby
      // wired up. Without this, the brief gap between transport creation
      // and the deferred `setTimeout(() => emit(state), 0)` flashes the
      // "stranded" recovery screen.
      useGame.getState().setState(state, snap.you);
      useGame.getState().setLobby(snap.lobby);
      const skills = useGame.getState().settings.botSkills;
      swap(
        createSoloTransport({
          playerId: getPlayerId(),
          displayName: getDisplayName(),
          botSkills: skills,
          seedState: state,
          matchStats: snap.matchStats,
          botNames: Object.fromEntries(
            snap.lobby.players.flatMap((p) => (p.isBot ? [[p.seat, p.displayName]] : [])),
          ),
        }),
        'SOLO',
      );
    },
    [swap, recordJoin, stopLeakedLanHost],
  );

  const seatBot = useCallback(
    (seat: Seat, kind: SessionBotKind) => {
      if (reconnectInfoRef.current?.kind === 'solo' && seat >= 1 && seat <= 3) {
        const solo = transport as (Transport & Partial<SoloTransportControls>) | null;
        solo?.setBotSkill?.(seat as 1 | 2 | 3, kind);
        const cur = useGame.getState().settings.botSkills;
        const next: [SessionBotKind, SessionBotKind, SessionBotKind] = [...cur];
        next[seat - 1] = kind;
        useGame.getState().setSettings({ botSkills: next });
        return;
      }
      transport?.send({ t: 'seatBot', seat, kind });
    },
    [transport],
  );

  const unseatBot = useCallback(
    (seat: Seat) => {
      if (reconnectInfoRef.current?.kind === 'solo') return;
      transport?.send({ t: 'unseatBot', seat });
    },
    [transport],
  );

  const transferHost = useCallback(
    (seat: Seat) => {
      if (reconnectInfoRef.current?.kind === 'solo') return;
      transport?.send(buildTransferHostMessage(seat));
    },
    [transport],
  );

  const kickSeat = useCallback(
    (seat: Seat) => {
      if (reconnectInfoRef.current?.kind === 'solo') return;
      transport?.send(buildKickSeatMessage(seat));
    },
    [transport],
  );

  const fetchOpenLobbies = useCallback(
    (filters?: LobbyListFilters, options?: FetchLobbyListOptions) =>
      fetchLobbyList(resolveServerHost(), filters, options),
    [],
  );

  const send = useCallback(
    (action: WireAction) => {
      if (action.t === 'declareClaim' && action.claim.kind !== 'pass') {
        lastMeaningfulClaimRef.current = Date.now();
      }
      transport?.send({ t: 'action', action });
    },
    [transport],
  );

  const sendChat = useCallback(
    (text: string) => {
      transport?.send({ t: 'chat', text });
    },
    [transport],
  );

  // Drive bounded exponential-backoff reconnection during an active
  // online/LAN match. On a lost connection while foregrounded with
  // an established match, schedule a jittered backoff retry up to
  // `BACKOFF_MAX_RETRIES`, then surface a manual Reconnect CTA instead
  // of spinning in a tight loop. Initial lobby joins that fail before
  // any state arrives stay `'closed'` immediately so the user sees the
  // error line without waiting on retries. A refused join waits for the
  // player: the server would only turn it down again.
  const onConnectionLost = useCallback(
    (lost: Transport) => {
      const info = reconnectInfoRef.current;
      if (!info || info.kind === 'solo') return;
      transportRef.current = null;
      setTransport((cur) => (cur === lost ? null : cur));
      if (refusalRef.current !== null) return;
      // A guest on the same network goes on trying while a table is on screen.
      const retries =
        info.kind === 'lan' ? useGame.getState().state !== null : establishedRef.current;
      if (!retries) {
        setJoinPhase(null);
        if (quickMatchRef.current) {
          dropUnseatedJoin();
          setStatus('closed');
        }
        // The table still on screen belongs to the match before this join.
        if (useGame.getState().state !== null) setReconnectExhausted(true);
        // The server turns down a malformed code before the socket opens.
        if (info.kind === 'online' && !isValidMatchCode(info.code)) recordRefusal('MATCH_CODE');
        return;
      }
      if (AppState.currentState !== 'active') return;
      const attempt = reconnectAttemptRef.current;
      if (!shouldRetry(attempt)) {
        setReconnectExhausted(true);
        return;
      }
      const delayMs = computeBackoffMs(attempt);
      reconnectAttemptRef.current = attempt + 1;
      setReconnectAttempt(attempt + 1);
      clearReconnectTimer();
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        if (transportRef.current !== null) return;
        const latest = reconnectInfoRef.current;
        if (!latest || latest.kind === 'solo') return;
        if (refusalRef.current !== null) return;
        if (AppState.currentState !== 'active') return;
        if (latest.kind === 'online') {
          openOnline(latest.code, {
            ...(latest.spectate ? { asSpectator: true } : {}),
            ...(latest.quickMatch ? { quickMatch: true } : {}),
            resetBackoff: false,
          });
        } else if (latest.kind === 'lan') {
          openLan(latest.hostUrl, latest.code, false);
        }
      }, delayMs);
    },
    [openOnline, openLan, recordRefusal, clearReconnectTimer, dropUnseatedJoin],
  );

  // Surface "Connecting…" / "Couldn't reach server" feedback to the lobby.
  useEffect(() => {
    if (!transport) return;
    return transport.onStatus((s) => {
      if (transportRef.current !== transport) return;
      setStatus(s);
      if (s === 'closed') onConnectionLost(transport);
    });
  }, [transport, onConnectionLost]);

  const onRefused = useCallback(
    (code: string) => {
      // Turned away, so there is no seat to give up.
      awaitingSeatRef.current = null;
      const join = reconnectInfoRef.current;
      // Asking again with the seat token the server just rejected can't work.
      if (code === 'AUTH' && join && join.kind !== 'solo') clearReconnectToken(join);
      clearReconnectTimer();
      const search = establishedRef.current ? null : quickMatchRef.current;
      if (search) {
        dropUnseatedJoin();
        if (code === 'ROOM_FULL' && !search.requeued) {
          void findTable(search.faanMin, true).then((result) => {
            if (result.ok || result.errorCode === 'aborted') return;
            recordRefusal(code);
            setStatus('closed');
          });
          return;
        }
      }
      recordRefusal(code);
      transportRef.current = null;
      setTransport(null);
      setStatus('closed');
      setJoinPhase(null);
    },
    [recordRefusal, clearReconnectTimer, dropUnseatedJoin, findTable],
  );

  useWireRouter({
    transport,
    reconnectInfoRef,
    lastMeaningfulClaimRef,
    claimRaceWindowMs: CLAIM_RACE_WINDOW_MS,
    teardown,
    onRefused,
  });

  // Side-channel listener on the live transport for:
  //   1. `state` → the server took us in, so the connection works. An open
  //      socket alone doesn't show that: it may close again right away. Also
  //      recovers resolved hand endings missed while briefly disconnected
  //      (deduped against `delta` recordings by hand identity).
  //   2. `delta` hand endings, except for a lesson's hand → update local personal stats.
  // An online server that never gets as far as `state` counts as a lost connection.
  useEffect(() => {
    if (!transport) return;
    const firstStateTimer =
      reconnectInfoRef.current?.kind === 'online'
        ? setTimeout(() => {
            if (transportRef.current !== transport) return;
            // Behind a room code may be the player's own live game, joined by
            // player id without a token. Only a table that Quick Match just
            // found is sure to hold nothing worth keeping.
            if (quickMatchRef.current === null) awaitingSeatRef.current = null;
            hangUp(transport);
            setStatus('closed');
            onConnectionLost(transport);
          }, FIRST_STATE_TIMEOUT_MS)
        : undefined;
    const stopListening = transport.onMessage((m) => {
      if (m.t === 'state') {
        clearTimeout(firstStateTimer);
        establishedRef.current = true;
        awaitingSeatRef.current = null;
        setJoinPhase(null);
        resetReconnectState();
        if (!isLessonHand(m.state)) {
          usePersonalStats
            .getState()
            .recordResolvedState(m.state, m.you, statsScopeFor(reconnectInfoRef.current));
        }
      }
      if (m.t === 'delta' && !isLessonHand(m.state)) {
        const handKey = resolvedHandKey(m.state, statsScopeFor(reconnectInfoRef.current));
        usePersonalStats.getState().recordEvents(m.events, useGame.getState().you, handKey);
      }
    });
    return () => {
      clearTimeout(firstStateTimer);
      stopListening();
    };
  }, [transport, hangUp, resetReconnectState, onConnectionLost]);

  useReconnectOnForeground({ reconnectInfoRef, refusalRef, transportRef, joinOnline, joinLan });

  // Daily-active beacon (deduped per UTC day inside `reportVisit`).
  useEffect(() => {
    reportVisit();
  }, []);

  // Test / verifier hook: lets `scripts/shot.mjs` and the `three-*`
  // Playwright specs launch a lesson without scripting the lobby UI.
  // Mirrors the `__MAHJONG_TEST_GET_STATE__` hook in `state/game.ts`.
  useEffect(() => {
    const g = globalThis as {
      __MAHJONG_TEST_START_TUTORIAL__?: ((id: string) => void) | undefined;
    };
    g.__MAHJONG_TEST_START_TUTORIAL__ = joinSoloTutorial;
    return () => {
      g.__MAHJONG_TEST_START_TUTORIAL__ = undefined;
    };
  }, [joinSoloTutorial]);

  const value = useMemo<TransportContextValue>(
    () => ({
      matchCode,
      joinPhase,
      hasTransport: transport !== null,
      status,
      reconnectAttempt,
      reconnectExhausted,
      refusal,
      reconnectNow,
      resolvedHost,
      joinInfo,
      joinOnline,
      quickMatch,
      joinLan,
      joinSolo,
      joinSoloTutorial,
      playOnAfterLesson,
      joinSoloResume,
      leave,
      send,
      sendChat,
      seatBot,
      unseatBot,
      transferHost,
      kickSeat,
      fetchOpenLobbies,
    }),
    [
      matchCode,
      joinPhase,
      transport,
      status,
      reconnectAttempt,
      reconnectExhausted,
      refusal,
      reconnectNow,
      resolvedHost,
      joinInfo,
      joinOnline,
      quickMatch,
      joinLan,
      joinSolo,
      joinSoloTutorial,
      playOnAfterLesson,
      joinSoloResume,
      leave,
      send,
      sendChat,
      seatBot,
      unseatBot,
      transferHost,
      kickSeat,
      fetchOpenLobbies,
    ],
  );

  return <TransportContext.Provider value={value}>{children}</TransportContext.Provider>;
}

/** Read-only access to the transport callbacks + matchCode. Throws if used outside `TransportProvider`. */
export function useTransport(): TransportContextValue {
  const ctx = useContext(TransportContext);
  if (!ctx) {
    throw new Error('useTransport must be used inside <TransportProvider>');
  }
  return ctx;
}
