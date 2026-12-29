import { DEFAULT_RULES, emptyState, type GameState } from '@mahjong/game-logic';
import type { ServerMessage } from '@mahjong/protocol';
import { describe, expect, it } from 'vitest';
import { createServerClockTranslator } from './server-clock';

const SERVER_START = 1_800_000_000_000;

/** A device whose clock is off by `skewMs`, on the same timeline as the server. */
function device(skewMs: number) {
  let elapsed = 0;
  let skew = skewMs;
  const wall = () => SERVER_START + elapsed + skew;
  return {
    wall,
    serverNow: () => SERVER_START + elapsed,
    advance: (ms: number) => {
      elapsed += ms;
    },
    setSkew: (ms: number) => {
      skew = ms;
    },
    connect: () => createServerClockTranslator({ wall, monotonic: () => 5_000 + elapsed }),
  };
}

function lobby(deadlineMs: number, serverNow?: number): ServerMessage {
  return {
    t: 'lobby',
    players: [],
    host: null,
    rules: DEFAULT_RULES,
    matchmaking: { deadlineMs, totalMs: 20_000 },
    ...(serverNow !== undefined ? { serverNow } : {}),
  };
}

function lobbyDeadline(msg: ServerMessage): number {
  if (msg.t !== 'lobby' || !msg.matchmaking) throw new Error('expected a countdown');
  return msg.matchmaking.deadlineMs;
}

function timedState(base: number): GameState {
  return {
    ...emptyState(DEFAULT_RULES),
    turnDeadlineMs: base + 1,
    pendingClaims: {
      discard: { from: 0, tile: { kind: 'suit', suit: 'man', rank: 1, copy: 0 } },
      deadlineMs: base + 2,
      softExpiryMs: base + 3,
      hardDeadlineMs: base + 4,
      submitted: {},
    },
  };
}

describe('createServerClockTranslator', () => {
  it.each([
    ['right', 0],
    ['20 s fast', 20_000],
    ['30 s slow', -30_000],
    ['a day fast', 86_400_000],
  ])('leaves the true time remaining when the device clock is %s', (_name, skew) => {
    const d = device(skew);
    const translate = d.connect();
    const deadline = SERVER_START + 20_000;
    expect(lobbyDeadline(translate(lobby(deadline, d.serverNow()))) - d.wall()).toBe(20_000);

    // Seen again later (a second player joins): same deadline, less time left.
    d.advance(12_000);
    expect(lobbyDeadline(translate(lobby(deadline, d.serverNow()))) - d.wall()).toBe(8_000);
  });

  it('moves every deadline of a state, its recent frames and a delta by the same amount', () => {
    const d = device(20_000);
    const translate = d.connect();
    const serverNow = d.serverNow();
    const state = timedState(serverNow);
    const expected = timedState(serverNow + 20_000);

    expect(
      translate({
        t: 'state',
        state,
        you: 'spectator',
        recentFrames: [{ seq: 3, state }],
        serverNow,
      }),
    ).toEqual({
      t: 'state',
      state: expected,
      you: 'spectator',
      recentFrames: [{ seq: 3, state: expected }],
    });
    expect(
      translate({
        t: 'delta',
        state,
        events: [
          { t: 'claimsOpened', deadlineMs: serverNow + 2 },
          { t: 'handStarted', seed: 9 },
        ],
        serverNow,
      }),
    ).toEqual({
      t: 'delta',
      state: expected,
      events: [
        { t: 'claimsOpened', deadlineMs: serverNow + 20_002 },
        { t: 'handStarted', seed: 9 },
      ],
    });
    // The message itself is left alone.
    expect(state).toEqual(timedState(serverNow));
  });

  it('adds no deadlines to a state that has none', () => {
    const d = device(20_000);
    const state = emptyState(DEFAULT_RULES);
    const out = d.connect()({ t: 'state', state, you: 0, serverNow: d.serverNow() });
    expect(out.t === 'state' && out.state).toBe(state);
  });

  it('does not stretch the countdown of a message that arrives late', () => {
    const d = device(-30_000);
    const translate = d.connect();
    translate(lobby(SERVER_START + 20_000, d.serverNow()));

    const sentAt = d.serverNow();
    d.advance(5_000);
    const late = translate(lobby(sentAt + 20_000, sentAt));
    expect(lobbyDeadline(late) - d.wall()).toBe(15_000);
  });

  it('improves on a late first message as soon as a quicker one arrives', () => {
    const d = device(0);
    const translate = d.connect();
    const sentAt = d.serverNow();
    d.advance(3_000);
    expect(lobbyDeadline(translate(lobby(sentAt + 20_000, sentAt)))).toBe(sentAt + 23_000);
    expect(lobbyDeadline(translate(lobby(sentAt + 20_000, d.serverNow())))).toBe(sentAt + 20_000);
  });

  it.each([20_000, -20_000])(
    'follows a device clock that is changed by %i ms mid-game',
    (change) => {
      const d = device(0);
      const translate = d.connect();
      translate(lobby(SERVER_START + 20_000, d.serverNow()));
      d.setSkew(change);
      d.advance(1_000);
      const out = translate(lobby(SERVER_START + 20_000, d.serverNow()));
      expect(lobbyDeadline(out) - d.wall()).toBe(19_000);
    },
  );

  it('ignores millisecond jitter between the device clocks', () => {
    const d = device(100);
    const translate = d.connect();
    const first = lobbyDeadline(translate(lobby(SERVER_START + 20_000, d.serverNow())));
    d.setSkew(102);
    expect(lobbyDeadline(translate(lobby(SERVER_START + 20_000, d.serverNow())))).toBe(first);
  });

  it('starts afresh on a new connection', () => {
    const d = device(20_000);
    d.connect()(lobby(SERVER_START + 20_000, d.serverNow()));
    d.advance(4_000);
    const out = d.connect()(lobby(SERVER_START + 20_000, d.serverNow()));
    expect(lobbyDeadline(out) - d.wall()).toBe(16_000);
  });

  it('passes through messages without a usable timestamp, so nothing is converted twice', () => {
    const d = device(20_000);
    const translate = d.connect();
    const legacy = lobby(SERVER_START + 20_000);
    expect(translate(legacy)).toBe(legacy);
    const invalid = lobby(SERVER_START + 20_000, Number.NaN);
    expect(translate(invalid)).toBe(invalid);
    const pong: ServerMessage = { t: 'pong' };
    expect(translate(pong)).toBe(pong);

    const once = translate(lobby(SERVER_START + 20_000, d.serverNow()));
    expect(translate(once)).toBe(once);
  });
});
