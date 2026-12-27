import {
  createReplayAnalysisContext,
  type Event as EngineEvent,
  type GameState,
  hasMeaningfulClaim,
  type ReplayAnalysisContext,
  SEATS,
  type Seat,
  shownSeatsByFrame,
} from '@mahjong/game-logic';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useI18n } from '../i18n';
import { deriveBookmarks } from './bookmarks';
import { samePosition } from './samePosition';
import type { ReplayBookmark, ReplayFrame, ReplayHeader, ReplayRecord } from './types';

/**
 * Replay playback state — owns the cursor, autoplay, speed, and POV
 * toggle. The playback layer is purely view-side: stepping the cursor
 * just picks a different recorded frame from the record's `frames`
 * list. No engine re-execution.
 *
 * Autoplay uses real wall-clock pacing derived from the per-frame
 * `ts`s, but caps inter-frame gaps so the player isn't stuck waiting
 * through a 90-second think time. The cap halves at 2×, quarters at
 * 4×.
 *
 * "Visible" frames: the on-wire frame list contains a lot of
 * uninteresting state ticks (a `claimsOpened` immediately followed
 * by an `All passed` resolve where nobody could legally call, or a
 * recorder waiting-state stall between hands). We compute a filtered
 * `visibleFrames` projection so the cursor, scrubber, and bookmarks
 * all operate on the noise-trimmed sequence. The full `record.frames`
 * is still walked so each visible frame's `events` list reflects every
 * concrete event the engine emitted; we only suppress the
 * `claimsOpened`/`All passed` lines themselves when nobody at the
 * table had a meaningful action against the discard.
 */

export type PlaybackPov = Seat | 'all';

interface PlaybackContextValue {
  header: ReplayHeader;
  bookmarks: readonly ReplayBookmark[];
  /** Full recorded frame sequence (for decision / trajectory analysis). */
  rawFrames: readonly ReplayFrame[];
  /** Single shared single-pass analysis context cached for the lifetime of `record.frames`. */
  analysisContext: ReplayAnalysisContext;
  /** Mapping from visible cursor index -> raw frame index. */
  visibleSeqs: readonly number[];
  totalFrames: number;
  cursor: number;
  state: GameState;
  /** Seats whose real hand `state` holds; an online recording hides the others in play. */
  shownSeats: readonly Seat[];
  events: readonly EngineEvent[];
  isPlaying: boolean;
  speed: 0.5 | 1 | 2 | 4;
  pov: PlaybackPov;
  goto: (idx: number) => void;
  step: (delta: number) => void;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  setSpeed: (rate: 0.5 | 1 | 2 | 4) => void;
  setPov: (pov: PlaybackPov) => void;
  /** Jump to the previous bookmark (or frame 0). */
  jumpPrevBookmark: () => void;
  /** Jump to the next bookmark (or last frame). */
  jumpNextBookmark: () => void;
}

const PlaybackContext = createContext<PlaybackContextValue | null>(null);

const MAX_FRAME_GAP_MS = 800;

interface PlaybackProviderProps {
  record: ReplayRecord;
  children: ReactNode;
  /**
   * Visible-frame index to open on (clamped; `Infinity` for the last
   * frame). The `/replays/[id]?frame=` deep link feeds this so a
   * screenshot recipe can land mid-hand without stepping.
   */
  initialCursor?: number | undefined;
}

/**
 * Whether any non-discarder seat had something to do against the
 * tile the engine just put on the discard pool. If false, the entire
 * `claimsOpened` → `All passed` round-trip is dead air the user has
 * no business watching.
 */
function anyMeaningfulClaimInState(state: GameState): boolean {
  if (state.phase !== 'awaitingClaims' || !state.lastDiscard) return false;
  const tile = state.lastDiscard.tile;
  for (const seat of SEATS) {
    if (seat === state.lastDiscard.from) continue;
    if (hasMeaningfulClaim(state, seat, tile)) return true;
  }
  return false;
}

/**
 * Project the raw frame list onto the indices a viewer should actually
 * see. Always keep frame 0. Otherwise keep a frame if any of its
 * events describe a tangible action (draw / discard / gang / win /
 * hand-start / rules / drawn game), a contested claim window, or a
 * claim that landed on a non-pass, or if play moved on unrecorded
 * during a disconnect. Drop other empty/`waiting`-only frames and dead
 * claim windows.
 */
export function computeVisibleSeqs(frames: readonly ReplayFrame[]): readonly number[] {
  if (frames.length === 0) return [];
  const out: number[] = [0];
  for (let i = 1; i < frames.length; i++) {
    const f = frames[i]!;
    if (isVisibleFrame(f, frames[i - 1])) out.push(i);
  }
  return out;
}

function isVisibleFrame(frame: ReplayFrame, prev: ReplayFrame | undefined): boolean {
  if (frame.events.length === 0) {
    return (
      prev !== undefined &&
      frame.state.phase !== 'waiting' &&
      !samePosition(prev.state, frame.state)
    );
  }
  for (const e of frame.events) {
    switch (e.t) {
      case 'handStarted':
      case 'opened':
      case 'rulesChanged':
      case 'drew':
      case 'discarded':
      case 'gangDeclared':
      case 'won':
      case 'drawn-game':
        return true;
      case 'claimsOpened':
        if (anyMeaningfulClaimInState(frame.state)) return true;
        break;
      case 'claimsResolved':
        if (e.result.kind !== 'pass') return true;
        // An "all passed" resolve is only worth surfacing when at
        // least one seat *could* have called — i.e. when the prior
        // frame's state had a meaningful option. That prior frame is
        // the `claimsOpened` one; its state is `awaitingClaims`.
        if (prev && anyMeaningfulClaimInState(prev.state)) return true;
        break;
    }
  }
  return false;
}

/**
 * Map a raw bookmark.seq onto its visible-cursor index. If the
 * underlying frame got skipped, snap forward to the next visible
 * frame (or back to the last one for an end-of-list bookmark).
 */
function bookmarkVisibleIndex(seq: number, visibleSeqs: readonly number[]): number {
  if (visibleSeqs.length === 0) return 0;
  for (let i = 0; i < visibleSeqs.length; i++) {
    if (visibleSeqs[i]! >= seq) return i;
  }
  return visibleSeqs.length - 1;
}

export function PlaybackProvider({ record, children, initialCursor }: PlaybackProviderProps) {
  // Visible-frame projection: index into `record.frames`, in order.
  // `cursor` always indexes into this list (length === totalFrames).
  const visibleSeqs = useMemo(() => computeVisibleSeqs(record.frames), [record.frames]);
  const shownByFrame = useMemo(() => shownSeatsByFrame(record.frames), [record.frames]);
  const analysisContext = useMemo(
    () => createReplayAnalysisContext(record.frames),
    [record.frames],
  );
  const totalFrames = visibleSeqs.length;
  const [cursor, setCursor] = useState(() => clampCursor(initialCursor, totalFrames));
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2 | 4>(1);
  const [pov, setPov] = useState<PlaybackPov>('all');

  // Bookmarks remapped onto the visible space so the scrubber pips
  // line up with where the user will actually land when they tap.
  const { locale } = useI18n();
  const visibleBookmarks = useMemo<readonly ReplayBookmark[]>(() => {
    return deriveBookmarks(record.frames, record.header.players, locale).map((b) => ({
      ...b,
      seq: bookmarkVisibleIndex(b.seq, visibleSeqs),
    }));
  }, [record.frames, record.header.players, locale, visibleSeqs]);

  const goto = useCallback(
    (idx: number) => {
      const clamped = Math.max(0, Math.min(totalFrames - 1, idx));
      setCursor(clamped);
    },
    [totalFrames],
  );

  const step = useCallback(
    (delta: number) => {
      setCursor((c) => Math.max(0, Math.min(totalFrames - 1, c + delta)));
    },
    [totalFrames],
  );

  const play = useCallback(() => {
    if (totalFrames <= 1) return;
    setCursor((c) => (c >= totalFrames - 1 ? 0 : c));
    setIsPlaying(true);
  }, [totalFrames]);
  const pause = useCallback(() => setIsPlaying(false), []);
  const togglePlay = useCallback(() => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (totalFrames <= 1) return;
    setCursor((c) => (c >= totalFrames - 1 ? 0 : c));
    setIsPlaying(true);
  }, [isPlaying, totalFrames]);

  const jumpPrevBookmark = useCallback(() => {
    const cur = cursor;
    let target = 0;
    for (const b of visibleBookmarks) {
      if (b.seq < cur) target = b.seq;
      else break;
    }
    setCursor(target);
  }, [cursor, visibleBookmarks]);

  const jumpNextBookmark = useCallback(() => {
    const cur = cursor;
    for (const b of visibleBookmarks) {
      if (b.seq > cur) {
        setCursor(b.seq);
        return;
      }
    }
    setCursor(totalFrames - 1);
  }, [cursor, visibleBookmarks, totalFrames]);

  // Auto-pause when we reach the end.
  useEffect(() => {
    if (cursor >= totalFrames - 1) setIsPlaying(false);
  }, [cursor, totalFrames]);

  // Auto-advance loop. Uses the wall-clock gap between the two
  // *underlying* frames pointed at by adjacent visible cursors so
  // skipping a chunk of dead claim-window frames doesn't compress the
  // remaining draw/discard tempo.
  const frames = record.frames;
  useEffect(() => {
    if (!isPlaying) return;
    if (cursor >= totalFrames - 1) return;
    const curSeq = visibleSeqs[cursor];
    const nextSeq = visibleSeqs[cursor + 1];
    if (curSeq === undefined || nextSeq === undefined) return;
    const cur = frames[curSeq];
    const next = frames[nextSeq];
    if (!cur || !next) return;
    const realGap = Math.max(0, next.ts - cur.ts);
    const cappedGap = Math.min(realGap, MAX_FRAME_GAP_MS);
    const wait = Math.max(50, Math.round(cappedGap / speed));
    const timer = setTimeout(() => setCursor((c) => c + 1), wait);
    return () => clearTimeout(timer);
  }, [cursor, isPlaying, speed, totalFrames, frames, visibleSeqs]);

  // Clamp cursor if visible-frame count shrinks below it. Defensive —
  // `record.frames` is stable for the provider's lifetime today, but
  // future hot-reload / live-recording use cases shouldn't be able to
  // dangle the cursor past the end.
  useEffect(() => {
    if (cursor > totalFrames - 1) setCursor(Math.max(0, totalFrames - 1));
  }, [cursor, totalFrames]);

  const value = useMemo<PlaybackContextValue>(() => {
    const rawSeq = visibleSeqs[cursor] ?? 0;
    const frame = record.frames[rawSeq]!;
    return {
      header: record.header,
      bookmarks: visibleBookmarks,
      rawFrames: record.frames,
      analysisContext,
      visibleSeqs,
      totalFrames,
      cursor,
      state: frame.state,
      shownSeats: shownByFrame[rawSeq]!,
      events: filterEvents(frame.events, frame, record.frames[rawSeq - 1]),
      isPlaying,
      speed,
      pov,
      goto,
      step,
      play,
      pause,
      togglePlay,
      setSpeed,
      setPov,
      jumpPrevBookmark,
      jumpNextBookmark,
    };
  }, [
    record.frames,
    record.header,
    analysisContext,
    visibleBookmarks,
    visibleSeqs,
    shownByFrame,
    cursor,
    totalFrames,
    isPlaying,
    speed,
    pov,
    goto,
    step,
    play,
    pause,
    togglePlay,
    jumpPrevBookmark,
    jumpNextBookmark,
  ]);

  return <PlaybackContext.Provider value={value}>{children}</PlaybackContext.Provider>;
}

/**
 * Drop the `claimsOpened` / `All passed` lines from a frame's event
 * log whenever the underlying claim window had nothing to offer. The
 * frame itself may still be visible (it usually pairs with an
 * adjacent draw/discard) — we just don't want to clutter the event
 * strip with the dead-air narration.
 */
function filterEvents(
  events: readonly EngineEvent[],
  frame: ReplayFrame,
  prev: ReplayFrame | undefined,
): readonly EngineEvent[] {
  if (events.length === 0) return events;
  return events.filter((e) => {
    if (e.t === 'claimsOpened') return anyMeaningfulClaimInState(frame.state);
    if (e.t === 'claimsResolved' && e.result.kind === 'pass') {
      return prev ? anyMeaningfulClaimInState(prev.state) : false;
    }
    return true;
  });
}

/** The 2D event rail shows a short, seekable history of the current hand.
 * Use the same filtered frames as the timeline. Never read beyond the cursor. */
export function recentReplayEvents(
  frames: readonly ReplayFrame[],
  visibleSeqs: readonly number[],
  cursor: number,
  handStart: number,
) {
  const entries: { cursor: number; index: number; event: EngineEvent }[] = [];
  for (let i = cursor; i >= Math.max(0, handStart) && entries.length < 16; i--) {
    const seq = visibleSeqs[i];
    if (seq === undefined) continue;
    const frame = frames[seq];
    if (!frame) continue;
    const events = filterEvents(frame.events, frame, frames[seq - 1]);
    for (let j = events.length - 1; j >= 0 && entries.length < 16; j--) {
      entries.push({ cursor: i, index: j, event: events[j]! });
    }
  }
  return entries;
}

/** Clamp a requested opening cursor to the visible-frame range. */
export function clampCursor(requested: number | undefined, totalFrames: number): number {
  if (requested === undefined || Number.isNaN(requested)) return 0;
  const last = Math.max(0, totalFrames - 1);
  return Math.max(0, Math.min(last, Math.floor(requested)));
}

export function usePlayback(): PlaybackContextValue {
  const ctx = useContext(PlaybackContext);
  if (!ctx) {
    throw new Error('usePlayback must be used inside <PlaybackProvider>');
  }
  return ctx;
}
