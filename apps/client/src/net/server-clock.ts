import type { GameState } from '@mahjong/game-logic';
import type { ServerMessage } from '@mahjong/protocol';

export interface ClientClocks {
  /** The clock the UI counts down with (`Date.now`). It may be wrong, or be corrected mid-game. */
  wall: () => number;
  /** A clock that nobody can set, so it only ever measures elapsed time. */
  monotonic: () => number;
}

const DEVICE_CLOCKS: ClientClocks = {
  wall: () => Date.now(),
  monotonic: () => globalThis.performance?.now?.() ?? Date.now(),
};

/** Smaller differences between the two device clocks are rounding, not a clock change. */
const CLOCK_STEP_MS = 50;

/**
 * Copies one connection's messages with their deadlines moved from the server's
 * clock to this device's, so the UI can compare them with `Date.now()`. Without
 * it a phone whose clock is 20 s fast shows no time left on a 20 s countdown.
 *
 * Every stamped message gives a sample of `arrival - serverNow`: the clock
 * difference plus the time in transit. Transit only ever adds, so the smallest
 * sample is the best one, and a message that arrives late doesn't stretch its
 * countdown. Samples use the monotonic clock so that setting the device's
 * clock mid-game doesn't invalidate the earlier ones.
 *
 * `serverNow` is left out of the copy, so a second pass changes nothing. The
 * original is untouched: replays are recorded from it, on the server's clock.
 * Messages from servers that send no `serverNow` are passed through as they are.
 */
export function createServerClockTranslator(
  clocks: ClientClocks = DEVICE_CLOCKS,
): <M extends ServerMessage>(msg: M) => M {
  let serverToMonotonic = Number.POSITIVE_INFINITY;
  let monotonicToWall: number | null = null;

  return <M extends ServerMessage>(original: M): M => {
    const msg: ServerMessage = original;
    if (msg.t !== 'state' && msg.t !== 'delta' && msg.t !== 'lobby') return original;
    if (typeof msg.serverNow !== 'number' || !Number.isFinite(msg.serverNow)) return original;

    const monotonic = clocks.monotonic();
    const wallGap = clocks.wall() - monotonic;
    serverToMonotonic = Math.min(serverToMonotonic, monotonic - msg.serverNow);
    if (monotonicToWall === null || Math.abs(wallGap - monotonicToWall) >= CLOCK_STEP_MS) {
      monotonicToWall = wallGap;
    }
    return shiftDeadlines(msg, Math.round(serverToMonotonic + monotonicToWall)) as M;
  };
}

type TimedMessage = Extract<ServerMessage, { t: 'state' | 'delta' | 'lobby' }>;

function shiftDeadlines(msg: TimedMessage, offsetMs: number): ServerMessage {
  switch (msg.t) {
    case 'lobby': {
      const { serverNow: _, ...rest } = msg;
      if (!rest.matchmaking) return rest;
      const { matchmaking } = rest;
      return {
        ...rest,
        matchmaking: { ...matchmaking, deadlineMs: matchmaking.deadlineMs + offsetMs },
      };
    }
    case 'delta': {
      const { serverNow: _, ...rest } = msg;
      return {
        ...rest,
        events: rest.events.map((e) =>
          e.t === 'claimsOpened' ? { ...e, deadlineMs: e.deadlineMs + offsetMs } : e,
        ),
        state: shiftState(rest.state, offsetMs),
      };
    }
    case 'state': {
      const { serverNow: _, ...rest } = msg;
      return {
        ...rest,
        state: shiftState(rest.state, offsetMs),
        ...(rest.recentFrames
          ? {
              recentFrames: rest.recentFrames.map((f) => ({
                ...f,
                state: shiftState(f.state, offsetMs),
              })),
            }
          : {}),
      };
    }
  }
}

function shiftState(state: GameState, offsetMs: number): GameState {
  const { pendingClaims: claims, turnDeadlineMs } = state;
  if (!claims && turnDeadlineMs === undefined) return state;
  return {
    ...state,
    ...(turnDeadlineMs !== undefined ? { turnDeadlineMs: turnDeadlineMs + offsetMs } : {}),
    ...(claims
      ? {
          pendingClaims: {
            ...claims,
            deadlineMs: claims.deadlineMs + offsetMs,
            ...(claims.softExpiryMs !== undefined
              ? { softExpiryMs: claims.softExpiryMs + offsetMs }
              : {}),
            ...(claims.hardDeadlineMs !== undefined
              ? { hardDeadlineMs: claims.hardDeadlineMs + offsetMs }
              : {}),
          },
        }
      : {}),
  };
}
