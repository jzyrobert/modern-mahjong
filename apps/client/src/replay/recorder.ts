import {
  type Event as EngineEvent,
  emptyState,
  type GameState,
  type Seat,
} from '@mahjong/game-logic';
import { isMatchComplete } from '@mahjong/match-session';
import type { ServerMessage } from '@mahjong/protocol';
import { create } from 'zustand';
import { getDisplayName, newRandomId } from '../identity';
import { safeStorage } from '../safeStorage';
import { deriveBookmarks } from './bookmarks';
import { ENGINE_VERSION } from './engineVersion';
import { samePosition } from './samePosition';
import { listHeaders, loadRecord, restoreReserve, saveRecord } from './storage';
import type {
  ReplayFrame,
  ReplayHeader,
  ReplayJoinKind,
  ReplayPlayerMeta,
  ReplayRecord,
} from './types';
import { announceUnsavedReplay } from './unsavedNotice';

/**
 * Recording layer. Lives as a zustand store so React components can
 * cheaply subscribe to "is there a draft?" and "has the user saved
 * this match?" — the recorder logic itself is imperative (called by
 * the transport layer's message handler tee) but the UI flag changes
 * need to drive re-renders.
 *
 * Persistence model:
 *
 *  - `saveExplicit()` writes the match so far at the moment of press.
 *  - `saveHand()` (auto-record OR savedThisMatch) writes it again at the
 *    end of each hand, so closing the app costs at most the hand in play.
 *  - `finalizeMatch()` (same condition) writes one last time on
 *    tear-down.
 *
 * We deliberately don't rewrite the on-disk record on every delta:
 * each write encodes the whole match again. After 16 hands that takes some
 * 0.1 s in a desktop browser, and up to ten times as long where JavaScript
 * is not compiled, as in the Android app.
 *
 * If no trigger fires, the draft is discarded on tear-down — no
 * disk usage from a session the user didn't ask to keep.
 */

/** Id of the saved recording whose match has not ended, for a reload to go on with. */
const OPEN_KEY = 'mj.replay.v1.open';

let pendingSaveTimer: ReturnType<typeof setTimeout> | null = null;

function cancelPendingSave(): void {
  if (pendingSaveTimer !== null) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
}

interface ActiveDraft {
  header: ReplayHeader;
  frames: ReplayFrame[];
  /** Wall-clock at frame[0]; `frame.ts` is offset from this. */
  startWallClock: number;
  /** How many of the frames the library holds. */
  savedFrames: number;
}

interface MatchInit {
  state: GameState;
  you: Seat | 'spectator';
  matchCode: string;
  joinKind: ReplayJoinKind;
  rules: GameState['rules'];
  /** Who sits where, if no lobby message is going to tell. */
  players?: ReplayHeader['players'];
}

interface RecorderStore {
  draft: ActiveDraft | null;
  /** True after the user pressed "Save replay" in this match. */
  savedThisMatch: boolean;
  /** Most recent attempted write failed. The draft can still be retried. */
  saveFailed: boolean;

  /** Begin a draft from the first `state` message of a match, or go on with the
   *  recording of that match which a closed or reloaded page left in the library. */
  startMatch: (init: MatchInit) => void;

  /** Append a delta frame. Called for every inbound `'delta'` message. */
  onDelta: (events: EngineEvent[], state: GameState) => void;

  /** Take in a `'state'` message of a match already being recorded, as sent on
   *  a reconnect. Appends a frame only if play went on in the meantime. */
  onState: (state: GameState) => void;

  /** Call before adding `next`: if that starts a rematch, close the recording of
   *  the finished match and begin one for the new match. */
  splitAtRematch: (next: GameState, autoRecord: boolean, quota: number) => void;

  /** Refresh the per-seat player meta from a lobby message. */
  onLobby: (lobby: ServerMessage & { t: 'lobby' }) => void;

  /** User hit "Save replay" — persist the current draft and mark saved. */
  saveExplicit: (quota: number) => boolean;

  /** Persist the draft if the last frame ended a hand and autoRecord OR explicit
   *  save asks for it, once the result of the hand is rendered. Report any failure
   *  now and retry on the next hand or at match teardown. */
  saveHand: (autoRecord: boolean, quota: number) => void;

  /** Stop appending to a manual recording. The library copy stays. */
  discardThisMatch: () => void;

  /** Match teardown — persist if autoRecord OR explicit save, then clear. A match
   *  that never left the waiting room is not worth keeping. */
  finalizeMatch: (autoRecord: boolean, quota: number) => void;
}

function emptyHeader(init: MatchInit): ReplayHeader {
  const now = Date.now();
  return {
    id: newRandomId(),
    matchCode: init.matchCode,
    joinKind: init.joinKind,
    startedAt: now,
    endedAt: now,
    durationMs: 0,
    localSeat: init.you,
    localDisplayName: getDisplayName(),
    players: init.players ?? { 0: null, 1: null, 2: null, 3: null },
    finalScoreboard: { ...init.state.scoreboard },
    handsPlayed: 0,
    engineVersion: ENGINE_VERSION,
    rules: init.rules,
  };
}

/** What `state` tells about the play since `prev` that this client didn't receive. */
function missedEvents(prev: GameState, state: GameState): EngineEvent[] {
  if (state.phase === 'waiting') return [];
  const events: EngineEvent[] = [];
  if (state.seed !== prev.seed) events.push({ t: 'handStarted', seed: state.seed });
  if (state.phase === 'resolved' && state.lastResult) {
    if (state.lastResult.kind === 'win') {
      const { kind, winner, ...win } = state.lastResult;
      events.push({ t: 'won', seat: winner, ...win });
    } else {
      events.push({ t: 'drawn-game', reason: state.lastResult.reason });
    }
  }
  return events;
}

/** Nothing but a rematch follows a finished match. */
function isRematch(prev: GameState, next: GameState): boolean {
  return isMatchComplete(prev) && !samePosition(prev, next);
}

/** Drop the link to the recording of a match that nobody is going back to. */
export function forgetOpenRecording(): void {
  safeStorage.removeItem(OPEN_KEY);
}

/** The recording in the library that `init` goes on with, or null. */
function openRecording(init: MatchInit): ReplayRecord | null {
  const id = safeStorage.getItem(OPEN_KEY);
  if (id === null || init.state.phase === 'waiting') return null;
  const record = loadRecord(id);
  const last = record?.frames.at(-1);
  if (!record || !last || isRematch(last.state, init.state)) return null;
  const { matchCode, joinKind, localSeat } = record.header;
  const sameSeat =
    matchCode === init.matchCode && joinKind === init.joinKind && localSeat === init.you;
  return sameSeat ? record : null;
}

function finalize(draft: ActiveDraft): ReplayRecord {
  const frames = draft.frames.slice();
  const handsPlayed = frames.reduce(
    (n, f) => n + f.events.filter((e) => e.t === 'handStarted').length,
    0,
  );
  const lastState = frames[frames.length - 1]?.state ?? null;
  const now = Date.now();
  const header: ReplayHeader = {
    ...draft.header,
    players: { ...draft.header.players },
    rules: { ...draft.header.rules },
    endedAt: now,
    durationMs: now - draft.startWallClock,
    handsPlayed,
    finalScoreboard: lastState ? { ...lastState.scoreboard } : { ...draft.header.finalScoreboard },
  };
  return {
    header,
    frames,
    bookmarks: deriveBookmarks(frames, header.players),
  };
}

function write(draft: ActiveDraft, quota: number): boolean {
  if (!saveRecord(finalize(draft), quota)) return false;
  draft.savedFrames = draft.frames.length;
  safeStorage.setItem(OPEN_KEY, draft.header.id);
  return true;
}

export const useRecorder = create<RecorderStore>((set, get) => ({
  draft: null,
  savedThisMatch: false,
  saveFailed: false,

  startMatch: (init) => {
    cancelPendingSave();
    restoreReserve();
    const open = openRecording(init);
    if (open) {
      const { header, frames } = open;
      // Time spent away from the match is not part of its length.
      const startWallClock = Date.now() - frames.at(-1)!.ts;
      set({
        draft: { header, frames, startWallClock, savedFrames: frames.length },
        savedThisMatch: true,
        saveFailed: false,
      });
      get().onState(init.state);
      return;
    }
    forgetOpenRecording();
    const startWallClock = Date.now();
    const header = emptyHeader(init);
    const frame0: ReplayFrame = {
      seq: 0,
      ts: 0,
      state: init.state,
      events: [],
    };
    set({
      draft: { header, frames: [frame0], startWallClock, savedFrames: 0 },
      savedThisMatch: false,
      saveFailed: false,
    });
  },

  onDelta: (events, state) => {
    const cur = get().draft;
    if (!cur) return;
    const seq = cur.frames.length;
    const frame: ReplayFrame = {
      seq,
      ts: Date.now() - cur.startWallClock,
      state,
      events,
    };
    // O(1) amortized append into the draft's frame buffer (O(N) total across a
    // match instead of O(N²) array cloning on every WebSocket delta). UI
    // subscribers only observe `draft !== null` and `savedThisMatch`; `finalize()`
    // slices a fresh immutable snapshot whenever a replay is exported or saved.
    cur.frames.push(frame);
  },

  onState: (state) => {
    const last = get().draft?.frames.at(-1);
    if (!last || samePosition(last.state, state)) return;
    get().onDelta(missedEvents(last.state, state), state);
  },

  splitAtRematch: (next, autoRecord, quota) => {
    const cur = get().draft;
    const last = cur?.frames.at(-1);
    if (!cur || !last || !isRematch(last.state, next)) return;
    const { localSeat: you, matchCode, joinKind, players } = cur.header;
    get().finalizeMatch(autoRecord, quota);
    const { rules } = next;
    get().startMatch({ state: emptyState(rules), you, matchCode, joinKind, rules, players });
  },

  onLobby: (lobby) => {
    const cur = get().draft;
    if (!cur) return;
    const seats: Record<Seat, ReplayPlayerMeta | null> = { 0: null, 1: null, 2: null, 3: null };
    for (const p of lobby.players) {
      if (p.seat === null) continue;
      seats[p.seat] = {
        displayName: p.displayName,
        isBot: p.isBot,
      };
    }
    cur.header = { ...cur.header, players: seats };
  },

  saveExplicit: (quota) => {
    const cur = get().draft;
    if (!cur) return false;
    const ok = write(cur, quota);
    if (ok) cancelPendingSave();
    set({ savedThisMatch: ok, saveFailed: !ok });
    return ok;
  },

  saveHand: (autoRecord, quota) => {
    const cur = get().draft;
    if (!cur || !(autoRecord || get().savedThisMatch)) return;
    const handEnded = cur.frames.at(-1)?.events.some((e) => e.t === 'won' || e.t === 'drawn-game');
    if (!handEnded) return;
    cancelPendingSave();
    pendingSaveTimer = setTimeout(() => {
      pendingSaveTimer = null;
      if (
        get().draft === cur &&
        (autoRecord || get().savedThisMatch) &&
        cur.frames.length > cur.savedFrames
      ) {
        const saveFailed = !write(cur, quota);
        if (get().saveFailed !== saveFailed) set({ saveFailed });
      }
    }, 0);
  },

  discardThisMatch: () => {
    // The on-disk record stays in the library — the user can still
    // reach it from /replays. "Discard" just flips the in-match flag
    // so nothing more of it is written.
    cancelPendingSave();
    forgetOpenRecording();
    set({ savedThisMatch: false, saveFailed: false });
  },

  finalizeMatch: (autoRecord, quota) => {
    cancelPendingSave();
    const cur = get().draft;
    const played = cur !== null && cur.frames.at(-1)?.state.phase !== 'waiting';
    if (played && (autoRecord || get().savedThisMatch) && cur.frames.length > cur.savedFrames) {
      if (!write(cur, quota)) {
        announceUnsavedReplay(listHeaders().some((h) => h.id === cur.header.id));
      }
    }
    forgetOpenRecording();
    set({ draft: null, savedThisMatch: false, saveFailed: false });
  },
}));

// Test hook: expose the recorder store on globalThis so e2e specs can
// drive `savedThisMatch` / `draft` directly. Mirrors the
// `__MAHJONG_TEST_BOT_SCRIPTS__` pattern in `solo-transport.ts` — an
// out-of-band escape hatch that lets screenshot / scenario specs set
// up post-hand UI states without playing a full match to a win.
declare global {
  var __MAHJONG_TEST_RECORDER__: typeof useRecorder | undefined;
}
if (typeof globalThis !== 'undefined') {
  globalThis.__MAHJONG_TEST_RECORDER__ = useRecorder;
}
