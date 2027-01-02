import { emptyState } from '@mahjong/game-logic';
import type { ServerMessage } from '@mahjong/protocol';
import { router } from 'expo-router';
import { type MutableRefObject, useEffect, useRef } from 'react';
import { getMessages } from '../i18n';
import { useRecorder } from '../replay/recorder';
import { playDiceRoll, playTileClick, playWinFanfare } from '../sound';
import { useGame } from '../state/game';
import { saveSoloSnapshot } from '../state/solo-persist';
import { isLessonHand, useTutorial } from '../state/tutorial';
import { SPECTATOR_DVR_MAX_FRAMES } from '../ui/match/spectatorDvr';
import { detectAutoDiscardSeats, shouldClearDrawAnimationOnDiscard } from './auto-discard';
import { isSameJoin, type JoinInfo, matchCodeFor } from './join-info';
import { setReconnectToken } from './reconnect-token';
import { roomClosedNotice } from './refusal';
import { createServerClockTranslator } from './server-clock';
import type { SoloTransportControls } from './solo-transport';
import { statsOnEvents, statsOnTable } from './stats';
import type { Transport } from './transport';

interface UseWireRouterArgs {
  /** Live transport — the hook subscribes to its inbound stream on
   *  every change. `null` is a no-op (no subscription wired). */
  transport: Transport | null;
  /** Latest-value ref for the active join descriptor. The hook reads
   *  this on every inbound message to know whether the active match
   *  is solo (for the snapshot mirror) and to stamp the recorder
   *  header. Mirrors the state field of the same name. */
  reconnectInfoRef: MutableRefObject<JoinInfo | null>;
  /** Latest-value ref for the wall-clock timestamp of the most recent
   *  meaningful (non-pass) `declareClaim` action. Read by the `PHASE`
   *  error handler to decide whether to flash a "claim missed" toast
   *  — see the `send` callback in `transport-context.tsx`. */
  lastMeaningfulClaimRef: MutableRefObject<number>;
  /** Cutoff window beyond which a `PHASE` error is no longer treated
   *  as a claim-window race. Passed in so the constant stays
   *  co-located with the producer-side bookkeeping. */
  claimRaceWindowMs: number;
  /** Match teardown — invoked when the server closes the room or removes
   *  this player, so they bounce back to the lobby instead of stranding
   *  on the match route. */
  teardown: () => void;
  /** The server will not have this client in the room; `code` says why. */
  onRefused: (code: string) => void;
}

/**
 * Subscribes to the active transport's inbound `ServerMessage` stream
 * and fans each message out to the relevant zustand stores + side-
 * effects (recorder draft, sound cues, draw flash, claim-race state,
 * solo snapshot mirror, refused joins, route bounce when the room closes).
 *
 * Extracted from the inline `useEffect` in `TransportProvider` so the
 * routing logic is testable in isolation and so the provider itself
 * stays focused on connection lifecycle.
 */
export function useWireRouter({
  transport,
  reconnectInfoRef,
  lastMeaningfulClaimRef,
  claimRaceWindowMs,
  teardown,
  onRefused,
}: UseWireRouterArgs): void {
  /** The transport that has delivered the match, i.e. whose `hello` was accepted. */
  const joinedRef = useRef<Transport | null>(null);
  /** Where that was, so a reconnect to the match on screen is not taken for a new join. */
  const joinedAsRef = useRef<JoinInfo | null>(null);
  const setState = useGame((s) => s.setState);
  const setLobby = useGame((s) => s.setLobby);
  const appendEvents = useGame((s) => s.appendEvents);
  const pushChat = useGame((s) => s.pushChat);
  const flashClaimMissed = useGame((s) => s.flashClaimMissed);
  const flashClaimAnnouncement = useGame((s) => s.flashClaimAnnouncement);
  const flashDrawAnimation = useGame((s) => s.flashDrawAnimation);
  const clearDrawAnimation = useGame((s) => s.clearDrawAnimation);
  const recorderStartMatch = useRecorder((s) => s.startMatch);
  const recorderOnDelta = useRecorder((s) => s.onDelta);
  const recorderOnState = useRecorder((s) => s.onState);
  const recorderOnLobby = useRecorder((s) => s.onLobby);
  const recorderSplitAtRematch = useRecorder((s) => s.splitAtRematch);
  const recorderSaveHand = useRecorder((s) => s.saveHand);

  useEffect(() => {
    if (!transport) return;
    // Track whether the recorder draft has been started for this transport
    // session. The first `state` message begins the draft; subsequent
    // `state` messages (reconnect) only add what was missed in between.
    //
    // Seed from the existing draft so a transport swap mid-match (e.g.,
    // AppState foreground rejoin re-establishing the socket) keeps
    // appending to the same draft rather than wiping it with a fresh
    // `startMatch` — that bug left online recordings starting from the
    // reconnect point with all pre-background frames gone. We only treat
    // the draft as continuing this transport when it's for the same
    // match; an explicit join to a different code falls through to
    // `startMatch`, which replaces the stale draft.
    const draftAtMount = useRecorder.getState().draft;
    const joinAtMount = reconnectInfoRef.current;
    const localSeatAtMount = useGame.getState().you;
    const spectateMatchesAtMount =
      joinAtMount?.kind !== 'online' ||
      (joinAtMount.spectate === true
        ? draftAtMount?.header.localSeat === 'spectator'
        : draftAtMount?.header.localSeat !== 'spectator' || localSeatAtMount === 'spectator');
    let recorderStarted =
      draftAtMount !== null &&
      joinAtMount !== null &&
      draftAtMount.header.matchCode === matchCodeFor(joinAtMount) &&
      draftAtMount.header.joinKind === joinAtMount.kind &&
      spectateMatchesAtMount &&
      (localSeatAtMount === null || draftAtMount.header.localSeat === localSeatAtMount);
    // The UI counts down with this device's clock, so the store gets deadlines
    // moved onto it. Replays keep the message as the server sent it.
    const toDeviceClock = createServerClockTranslator();
    /** False only for a new Quick Match whose table has not arrived yet. */
    const isJoined = () => {
      const join = reconnectInfoRef.current;
      if (joinedRef.current === transport || join?.kind !== 'online' || !join.quickMatch) {
        return true;
      }
      return useGame.getState().state !== null && isSameJoin(joinedAsRef.current, join);
    };
    return transport.onMessage((m: ServerMessage) => {
      // The server broadcasts to every open socket, so a Quick Match player can
      // hear about the players before them until their own `hello` arrives. Its
      // answer is a `state`, always followed by the lobby, or a refusal.
      if ((m.t === 'lobby' || (m.t === 'error' && m.code === 'HOST_LEFT')) && !isJoined()) return;
      // Any inbound that mutates engine / lobby state needs to flow back
      // into the solo snapshot so a reload of `/match?solo=1` rebuilds
      // from up-to-date data. Online + LAN are no-ops in
      // `persistSoloIfActive` (it gates on `kind === 'solo'`).
      const isStateUpdate = m.t === 'state' || m.t === 'delta' || m.t === 'lobby';
      switch (m.t) {
        case 'state': {
          joinedRef.current = transport;
          joinedAsRef.current = reconnectInfoRef.current;
          const shown = toDeviceClock(m);
          setState(shown.state, m.you, m.matchSummary);
          if (shown.recentFrames && shown.recentFrames.length > 0) {
            useGame
              .getState()
              .setSpectatorRecentFrames(shown.recentFrames.slice(-SPECTATOR_DVR_MAX_FRAMES));
          } else if (m.you !== 'spectator' || m.state.phase === 'waiting') {
            useGame.getState().setSpectatorRecentFrames(null);
          }
          const join = reconnectInfoRef.current;
          if (m.state.phase === 'waiting') statsOnTable(join, m.you);
          if (m.reconnectToken && join && join.kind !== 'solo') {
            setReconnectToken(join, m.reconnectToken);
          }
          // Tutorial sessions don't tee into the replay library —
          // saving them would pollute the user's saved-matches list
          // with throwaway lesson runs. Auto-record stays honoured
          // for ordinary solo matches.
          if (useTutorial.getState().active !== null) break;
          const activeDraft = useRecorder.getState().draft;
          const draftSeatMatches = activeDraft !== null && activeDraft.header.localSeat === m.you;
          if (join && (!recorderStarted || !draftSeatMatches)) {
            recorderStartMatch({
              state: m.state,
              you: m.you,
              matchCode: matchCodeFor(join),
              joinKind: join.kind,
              rules: m.state.rules,
            });
            recorderStarted = true;
          } else if (recorderStarted) {
            const { autoRecordReplays, replayQuota } = useGame.getState().settings;
            recorderSplitAtRematch(m.state, autoRecordReplays, replayQuota);
            recorderOnState(m.state);
          }
          break;
        }
        case 'delta': {
          const shown = toDeviceClock(m);
          setState(shown.state);
          appendEvents(shown.events);
          const { you, lobby, settings } = useGame.getState();
          const join = reconnectInfoRef.current;
          if (!isLessonHand(m.state)) {
            statsOnEvents(join, m.events, m.state, you, lobby?.players ?? []);
            // The next hand after a lesson is the player's own.
            if (join?.kind === 'solo' && join.lesson) reconnectInfoRef.current = { kind: 'solo' };
          }
          const activeJoin = reconnectInfoRef.current;
          if (
            !recorderStarted &&
            activeJoin &&
            you !== null &&
            !isLessonHand(m.state) &&
            useTutorial.getState().active === null
          ) {
            recorderStartMatch({
              state: emptyState(m.state.rules),
              you,
              matchCode: matchCodeFor(activeJoin),
              joinKind: activeJoin.kind,
              rules: m.state.rules,
            });
            if (lobby) recorderOnLobby({ t: 'lobby', ...lobby });
            recorderStarted = true;
          }
          recorderSplitAtRematch(m.state, settings.autoRecordReplays, settings.replayQuota);
          recorderOnDelta(m.events, m.state);
          // Suppress the draw popup for any seat whose `drew` is
          // immediately followed by their own `discarded` in the same
          // batch — that's the auto-discard signature
          // (`solo-transport.ts` and `MatchSession.forceTurnAutoDiscard`
          // both produce it). Without this guard the popup would fire
          // for a tile that never reached `HandTile`, so
          // `measureInWindow` couldn't capture a `slotRect` and the
          // overlay would fly into fallback geometry over an empty
          // slot. See `auto-discard.ts` for the detection contract.
          const autoDiscardSeats = detectAutoDiscardSeats(m.events);
          for (const event of m.events) {
            if (event.t === 'discarded') {
              playTileClick();
              const { you: localSeat, drawAnimation } = useGame.getState();
              if (shouldClearDrawAnimationOnDiscard(drawAnimation?.tile, localSeat, event)) {
                clearDrawAnimation();
              }
            } else if (event.t === 'opened') playDiceRoll();
            else if (event.t === 'drew') {
              // Trigger the local user's draw popup + flip animation
              // (DrawTileOverlay reads `useGame.drawAnimation`). Skip
              // for spectators (no own seat), for bot draws (no
              // face-down popup the user doesn't see the tile of),
              // and for auto-discarded draws (see autoDiscardSeats
              // above).
              const you = useGame.getState().you;
              if (
                typeof you === 'number' &&
                event.seat === you &&
                !autoDiscardSeats.has(event.seat)
              ) {
                flashDrawAnimation(event.tile);
              }
            } else if (event.t === 'claimsResolved' && event.result.kind === 'win') {
              // Only the meld-completing claims (chi/peng/gang) clack
              // a tile face-up. `hu` is handled separately if/when a
              // win-sting cue gets added.
              const kind = event.result.claim.kind;
              if (kind === 'chi' || kind === 'peng' || kind === 'gang') {
                playTileClick();
                flashClaimAnnouncement({ seat: event.result.seat, kind });
              }
            } else if (event.t === 'gangDeclared' && event.kind !== 'exposed') {
              // Concealed / promoted gangs aren't won in `claimsResolved`
              // but still flip tiles into a meld. An exposed one always
              // follows its winning claim, which has made the clack.
              playTileClick();
            } else if (event.t === 'won') {
              playWinFanfare();
            }
          }
          break;
        }
        case 'lobby': {
          const matchmaking = toDeviceClock(m).matchmaking ?? null;
          setLobby({
            players: m.players,
            host: m.host,
            rules: m.rules,
            ...(m.viewers !== undefined ? { viewers: m.viewers } : {}),
            matchmaking,
          });
          recorderOnLobby(m);
          break;
        }
        case 'error': {
          console.warn('server error:', m.code, m.detail);
          // Flash a "claim missed" toast when a `PHASE` error follows
          // a recent meaningful claim — that's the hard-fallback race
          // case (server resolved the round before our action arrived).
          // Other PHASE errors are out-of-turn discards / malformed
          // input; the cooldown ref keeps those silent.
          if (m.code === 'PHASE') {
            const elapsed = Date.now() - lastMeaningfulClaimRef.current;
            if (lastMeaningfulClaimRef.current > 0 && elapsed < claimRaceWindowMs) {
              flashClaimMissed();
              lastMeaningfulClaimRef.current = 0;
            }
          }
          const join = reconnectInfoRef.current;
          const { settings, setRoomNotice } = useGame.getState();
          const closedNotice = roomClosedNotice(m.code, getMessages(settings.locale));
          if (closedNotice !== null) {
            transport.close();
            teardown();
            setRoomNotice(closedNotice);
            router.dismissTo('/');
          } else if (
            join !== null &&
            join.kind !== 'solo' &&
            // An error in place of the match is the answer to our `hello`.
            (joinedRef.current !== transport || m.code === 'SUPERSEDED')
          ) {
            onRefused(m.code);
            transport.close();
          }
          return;
        }
        case 'pong':
          return;
        case 'chat':
          pushChat({ from: m.from, text: m.text, ts: m.ts });
          return;
      }
      if (isStateUpdate) {
        persistSoloIfActive(reconnectInfoRef.current, transport);
        if (m.t === 'delta' || m.t === 'state') {
          const { autoRecordReplays, replayQuota } = useGame.getState().settings;
          recorderSaveHand(autoRecordReplays, replayQuota);
        }
      }
    });
  }, [
    transport,
    setState,
    setLobby,
    appendEvents,
    pushChat,
    flashClaimMissed,
    flashClaimAnnouncement,
    flashDrawAnimation,
    clearDrawAnimation,
    teardown,
    onRefused,
    recorderStartMatch,
    recorderOnState,
    recorderOnDelta,
    recorderOnLobby,
    recorderSplitAtRematch,
    recorderSaveHand,
    reconnectInfoRef,
    lastMeaningfulClaimRef,
    claimRaceWindowMs,
  ]);
}

/** Mirror the live solo engine to localStorage so a reload of
 *  `/match?solo=1` can rebuild the bot loop from the persisted
 *  snapshot — see `apps/client/src/state/solo-persist.ts` and
 *  `apps/client/app/match.tsx`. Online + LAN have their own
 *  server-side rebind, so they skip this entirely, and the hand of a
 *  lesson is no match to come back to. */
function persistSoloIfActive(
  join: JoinInfo | null,
  transport: Transport & Partial<SoloTransportControls>,
): void {
  if (join?.kind !== 'solo' || join.lesson) return;
  const { state, lobby, you } = useGame.getState();
  if (state === null || lobby === null || you === null) return;
  saveSoloSnapshot({ state, lobby, you, matchStats: transport.matchStats?.() });
}
