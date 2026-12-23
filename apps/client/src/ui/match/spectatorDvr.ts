import type { GameState } from '@mahjong/game-logic';

export const SPECTATOR_DVR_MAX_FRAMES = 30;

export interface SpectatorDvrFrame {
  seq: number;
  state: GameState;
}

export interface SpectatorDvrState {
  handKey: string;
  frames: SpectatorDvrFrame[];
  /** `null` when following live; otherwise an index into `frames`. */
  cursor: number | null;
}

export interface ActiveDvrView {
  state: GameState;
  isLive: boolean;
  turnsBehind: number;
  canStepBack: boolean;
  canStepForward: boolean;
  totalFrames: number;
}

/**
 * Identity key for a single hand so the DVR ring buffer resets cleanly when
 * a new hand deals or the table returns to `'waiting'`.
 */
export function handKeyOf(state: GameState): string {
  return `${state.seed}:${state.dealer}:${state.prevailingWind}:${state.phase === 'waiting' ? 'w' : 'a'}`;
}

/**
 * Safely extract optional `recentFrames` from an inbound server `state`
 * message (sent by Wave 13 server when a spectator joins mid-hand) without
 * requiring a hard compile-time coupling if an older server omits the field.
 */
export function extractRecentFramesFromMessage(message: unknown): SpectatorDvrFrame[] | null {
  if (!message || typeof message !== 'object') return null;
  const raw = (message as { recentFrames?: unknown }).recentFrames;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: SpectatorDvrFrame[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as { seq?: unknown; state?: unknown };
    if (
      typeof entry.seq === 'number' &&
      Number.isFinite(entry.seq) &&
      entry.state &&
      typeof entry.state === 'object'
    ) {
      out.push({ seq: entry.seq, state: entry.state as GameState });
    }
  }
  return out.length > 0 ? out.slice(-SPECTATOR_DVR_MAX_FRAMES) : null;
}

/**
 * Initialize the spectator DVR buffer from the current live `state` plus any
 * server-supplied `recentFrames` from mid-hand join.
 */
export function createSpectatorDvr(
  initialState: GameState,
  recentFrames?: readonly SpectatorDvrFrame[] | null,
): SpectatorDvrState {
  const handKey = handKeyOf(initialState);
  if (initialState.phase === 'waiting' || !recentFrames || recentFrames.length === 0) {
    return {
      handKey,
      frames: [{ seq: 0, state: initialState }],
      cursor: null,
    };
  }

  const sameHand = recentFrames.filter((f) => handKeyOf(f.state) === handKey);
  if (sameHand.length === 0) {
    return {
      handKey,
      frames: [{ seq: 0, state: initialState }],
      cursor: null,
    };
  }

  const seeded = sameHand.slice(-SPECTATOR_DVR_MAX_FRAMES);
  const last = seeded[seeded.length - 1]!;
  // Append `initialState` if the server's `recentFrames` doesn't already end
  // at the same turn/discard/wall snapshot.
  const sameTail =
    last.state === initialState ||
    (last.state.wall.length === initialState.wall.length &&
      last.state.discardOrder.length === initialState.discardOrder.length &&
      last.state.phase === initialState.phase &&
      last.state.turn === initialState.turn);
  const combined = sameTail
    ? seeded
    : [...seeded, { seq: last.seq + 1, state: initialState }].slice(-SPECTATOR_DVR_MAX_FRAMES);

  return {
    handKey,
    frames: combined,
    cursor: null,
  };
}

/**
 * Append a new live frame to the spectator DVR ring buffer. Resets cleanly on
 * new hand / `'waiting'` phase, deduplicates identical state references, and
 * preserves the spectator's rewound cursor position while live continues.
 */
export function pushLiveFrame(dvr: SpectatorDvrState, nextState: GameState): SpectatorDvrState {
  const nextKey = handKeyOf(nextState);
  if (nextState.phase === 'waiting' || nextKey !== dvr.handKey) {
    return {
      handKey: nextKey,
      frames: [{ seq: 0, state: nextState }],
      cursor: null,
    };
  }

  const last = dvr.frames[dvr.frames.length - 1];
  if (last && last.state === nextState) return dvr;

  const nextSeq = last ? last.seq + 1 : 0;
  const appended = [...dvr.frames, { seq: nextSeq, state: nextState }];
  if (appended.length <= SPECTATOR_DVR_MAX_FRAMES) {
    return {
      handKey: dvr.handKey,
      frames: appended,
      cursor: dvr.cursor,
    };
  }

  const dropped = appended.length - SPECTATOR_DVR_MAX_FRAMES;
  const trimmed = appended.slice(dropped);
  const nextCursor = dvr.cursor === null ? null : Math.max(0, dvr.cursor - dropped);
  return {
    handKey: dvr.handKey,
    frames: trimmed,
    cursor: nextCursor,
  };
}

export function stepBackward(dvr: SpectatorDvrState): SpectatorDvrState {
  if (dvr.frames.length <= 1) return dvr;
  if (dvr.cursor === null) {
    return { ...dvr, cursor: dvr.frames.length - 2 };
  }
  if (dvr.cursor <= 0) return dvr;
  return { ...dvr, cursor: dvr.cursor - 1 };
}

export function stepForward(dvr: SpectatorDvrState): SpectatorDvrState {
  if (dvr.cursor === null) return dvr;
  const next = dvr.cursor + 1;
  if (next >= dvr.frames.length - 1) {
    return { ...dvr, cursor: null };
  }
  return { ...dvr, cursor: next };
}

export function jumpToLive(dvr: SpectatorDvrState): SpectatorDvrState {
  if (dvr.cursor === null) return dvr;
  return { ...dvr, cursor: null };
}

export function activeDvrFrame(dvr: SpectatorDvrState): ActiveDvrView {
  const totalFrames = dvr.frames.length;
  const lastIdx = Math.max(0, totalFrames - 1);
  const idx =
    dvr.cursor === null || dvr.cursor >= lastIdx
      ? lastIdx
      : Math.max(0, Math.min(dvr.cursor, lastIdx));
  const isLive = dvr.cursor === null || idx >= lastIdx;
  const frame = dvr.frames[idx]!;
  return {
    state: frame.state,
    isLive,
    turnsBehind: isLive ? 0 : lastIdx - idx,
    canStepBack: totalFrames > 1 && idx > 0,
    canStepForward: !isLive && idx < lastIdx,
    totalFrames,
  };
}
