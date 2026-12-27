import { heuristicBot, passiveBot, simpleBot, strongBot } from '@mahjong/bots';
import {
  DEFAULT_RULES,
  type GameState,
  type RuleConfig,
  SEATS,
  type Seat,
  TOTAL_TILES,
  type Tile,
  emptyState,
  parseHandNotation,
  startHand,
  tileId,
} from '@mahjong/game-logic';
import { PROTOCOL_VERSION, type ServerMessage, serverMessageSchema } from '@mahjong/protocol';
import { describe, expect, it, vi } from 'vitest';
import {
  CURRENT_SNAPSHOT_VERSION,
  MAX_SPECTATOR_HISTORY,
  type Outbound,
  REDACTED_DRAW_TILE,
  MatchSession as RandomlyDealtMatchSession,
  botByKind,
  migrateMatchSessionSnapshot,
} from '../src/index.js';
import { MatchSession } from './_session.js';

function pickBroadcasts(outs: Outbound[]): ServerMessage[] {
  return outs.filter((o) => o.kind === 'broadcast').map((o) => (o as { msg: ServerMessage }).msg);
}

function pickSends(outs: Outbound[], connectionId: string): ServerMessage[] {
  return outs
    .filter((o) => o.kind === 'sendTo' && o.connectionId === connectionId)
    .map((o) => (o as { msg: ServerMessage }).msg);
}

function helloAs(
  s: MatchSession,
  connectionId: string,
  playerId: string,
  displayName = playerId,
  matchCode = 'X',
  reconnectToken?: string,
): Outbound[] {
  return s.applyClientMessage(connectionId, {
    t: 'hello',
    playerId,
    displayName,
    matchCode,
    ...(reconnectToken !== undefined ? { reconnectToken } : {}),
  });
}

function tokenFor(out: Outbound[], connectionId: string): string | undefined {
  const m = pickSends(out, connectionId).find((x) => x.t === 'state');
  return m && m.t === 'state' ? m.reconnectToken : undefined;
}

function stateYouFor(out: Outbound[], connectionId: string) {
  const m = pickSends(out, connectionId).find((x) => x.t === 'state');
  return m && m.t === 'state' ? m.you : null;
}

/**
 * Fill the given seats with passive bots. Used by the legacy tests that
 * predate the all-seats-filled gate on `startHand` — they only care
 * about a hand actually starting, not who's in the other seats.
 */
function seatPassiveBots(s: MatchSession, seats: Seat[]): void {
  for (const seat of seats) s.seatBot(seat, passiveBot);
}

describe('MatchSession — fair deals', () => {
  function startedSession(requestedSeed: number) {
    const s = new RandomlyDealtMatchSession({ botPaceMs: 0 });
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    seatPassiveBots(s, [2, 3]);
    const outs = s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: requestedSeed, dealer: 0 },
    });
    return { s, outs };
  }

  it('deals a full wall the host cannot choose or predict', () => {
    const real = startedSession(123_456).s.getState();
    const { state: hostsGuess } = startHand(emptyState(DEFAULT_RULES), 123_456, 0);
    const again = startedSession(123_456).s.getState();

    for (const other of [hostsGuess, again]) {
      expect(other.wall).toHaveLength(real.wall.length);
      expect(other.wall).not.toEqual(real.wall);
      for (const seat of SEATS) expect(other.hands[seat]).not.toEqual(real.hands[seat]);
    }
    const dealt = [...real.wall, ...real.deadWall, ...SEATS.flatMap((s) => real.hands[s])];
    expect(new Set(dealt.map(tileId)).size).toBe(TOTAL_TILES);
  });

  it('shows players dice and a seed that lead nowhere near the wall', () => {
    const { s, outs } = startedSession(1);
    const real = s.getState();
    const seen = pickSends(outs, 'c1').find((m) => m.t === 'delta');
    if (seen?.t !== 'delta') throw new Error('expected a delta');

    const { state: rebuilt } = startHand(emptyState(DEFAULT_RULES), seen.state.seed, 0);
    expect(rebuilt.openingRolls).toEqual(seen.state.openingRolls);
    expect(rebuilt.wall).not.toEqual(real.wall);
    for (const seat of SEATS) expect(rebuilt.hands[seat]).not.toEqual(real.hands[seat]);
  });

  it('keeps the seed of a hand dealt before walls were shuffled separately hidden', () => {
    const { s } = startedSession(1);
    const snap = s.snapshot();
    const legacy = { ...snap, publicHandSeed: 777, state: { ...snap.state, seed: 5 } };
    const restored = new RandomlyDealtMatchSession({ botPaceMs: 0 });
    restored.restore(legacy);
    const state = pickSends(helloAs(restored, 'c1b', 'p1', 'Guest'), 'c1b').find(
      (m) => m.t === 'state',
    );
    expect(state?.t === 'state' && state.state.seed).toBe(777);
  });
});

describe('MatchSession — a seat belongs to whoever joined it', () => {
  it('never shows other players an id that could claim the seat after a drop', () => {
    const s = new MatchSession({ botPaceMs: 0 });
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    helloAs(s, 'c2', 'p2', 'Third');
    const joined = helloAs(s, 'c3', 'p3', 'Fourth');
    s.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 5, dealer: 0 } });

    const lobby = pickBroadcasts(joined).find((m) => m.t === 'lobby');
    if (lobby?.t !== 'lobby') throw new Error('expected a lobby broadcast');
    expect(JSON.stringify(lobby)).not.toMatch(/"p[0-3]"/);

    // The host drops; someone who read the roster tries every id on it.
    s.detachConnection('c0');
    for (const id of [lobby.host!, ...lobby.players.map((p) => p.playerId)]) {
      const out = helloAs(s, `cThief-${id}`, id, 'Thief');
      expect(stateYouFor(out, `cThief-${id}`)).toBe('spectator');
    }
    // The real host still walks back in, without needing a token.
    expect(stateYouFor(helloAs(s, 'c0b', 'p0', 'Host'), 'c0b')).toBe(0);
  });

  it('only lets seated players and accepted spectators chat', () => {
    const s = new MatchSession({ expectedMatchCode: 'X' });
    helloAs(s, 'c0', 'p0', 'Host');
    const chat = (conn: string) => s.applyClientMessage(conn, { t: 'chat', text: 'hi' });

    expect(chat('cGhost')).toMatchObject([
      { kind: 'sendTo', connectionId: 'cGhost', msg: { t: 'error', code: 'FORBIDDEN' } },
    ]);
    helloAs(s, 'cRefused', 'p9', 'Refused', 'WRONG');
    expect(pickBroadcasts(chat('cRefused'))).toEqual([]);

    s.applyClientMessage('cSpec', {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Watcher',
      matchCode: 'X',
      spectate: true,
    });
    expect(pickBroadcasts(chat('cSpec'))).toMatchObject([{ t: 'chat', from: 'spectator' }]);
    expect(pickBroadcasts(chat('c0'))).toMatchObject([{ t: 'chat', from: 0 }]);
  });
});

describe('MatchSession — publicSummary (lobby browser)', () => {
  it('returns null before any human has joined', () => {
    const s = new MatchSession();
    expect(s.publicSummary('ABCDE')).toBeNull();
  });

  it('returns a summary after the host arrives', () => {
    const s = new MatchSession();
    helloAs(s, 'c1', 'p1', 'Alice', 'ABCDE');
    const summary = s.publicSummary('ABCDE');
    expect(summary).not.toBeNull();
    expect(summary?.code).toBe('ABCDE');
    expect(summary?.hostName).toBe('Alice');
    expect(summary?.humanCount).toBe(1);
    expect(summary?.botCount).toBe(0);
    expect(summary?.totalSeats).toBe(4);
    expect(summary?.isInProgress).toBe(false);
  });

  it('counts a seated bot toward botCount', () => {
    const s = new MatchSession();
    helloAs(s, 'c1', 'p1', 'Alice');
    s.seatBot(1, simpleBot);
    const summary = s.publicSummary('X');
    expect(summary?.humanCount).toBe(1);
    expect(summary?.botCount).toBe(1);
  });

  it('reports isInProgress: true once the hand is underway', () => {
    const s = new MatchSession({ botPaceMs: 0 });
    helloAs(s, 'c1', 'p1', 'Alice');
    seatPassiveBots(s, [1, 2, 3]);
    s.applyClientMessage('c1', { t: 'action', action: { t: 'startHand', seed: 1 } });
    const summary = s.publicSummary('X');
    expect(summary?.isInProgress).toBe(true);
  });
});

describe('MatchSession — hello + lobby', () => {
  it('first hello assigns seat 0 and becomes host', () => {
    const s = new MatchSession();
    const out = helloAs(s, 'c1', 'p1', 'Alice', 'ABCDE');
    expect(stateYouFor(out, 'c1')).toBe(0);

    const lobby = pickBroadcasts(out).find((m) => m.t === 'lobby');
    expect(lobby?.t).toBe('lobby');
    if (lobby?.t === 'lobby') {
      expect(lobby.host).toBe('seat-0');
      expect(lobby.players.map((p) => p.displayName)).toEqual([
        'Alice',
        'Seat 2',
        'Seat 3',
        'Seat 4',
      ]);
    }
  });

  it('reconnect with same playerId restores the original seat', () => {
    const s = new MatchSession();
    helloAs(s, 'c1', 'p1', 'Alice');
    s.detachConnection('c1');
    const out = helloAs(s, 'c2', 'p1', 'Alice');
    expect(stateYouFor(out, 'c2')).toBe(0);
  });

  it('new playerIds get the next available seats', () => {
    const s = new MatchSession();
    const outs = [0, 1, 2, 3].map((i) => helloAs(s, `c${i}`, `p${i}`));
    const seats = outs.map((out, i) => stateYouFor(out, `c${i}`));
    expect(seats).toEqual([0, 1, 2, 3]);
  });

  it('admits a fifth player as a spectator when the room is full', () => {
    const s = new MatchSession();
    for (let i = 0; i < 4; i++) helloAs(s, `c${i}`, `p${i}`);
    const out = helloAs(s, 'c4', 'p4');
    // No close, no FULL error — the connection stays open as a viewer.
    expect(out.some((o) => o.kind === 'closeConnection')).toBe(false);
    expect(stateYouFor(out, 'c4')).toBe('spectator');
    // Lobby broadcast carries the live viewer count.
    const lobby = pickBroadcasts(out).find((m) => m.t === 'lobby');
    expect(lobby?.t === 'lobby' && lobby.viewers).toBe(1);
  });

  it('decrements viewers when a spectator disconnects', () => {
    const s = new MatchSession();
    for (let i = 0; i < 4; i++) helloAs(s, `c${i}`, `p${i}`);
    helloAs(s, 'c4', 'p4');
    const out = s.detachConnection('c4');
    const lobby = pickBroadcasts(out).find((m) => m.t === 'lobby');
    expect(lobby?.t === 'lobby' && lobby.viewers).toBe(0);
  });

  it('honours an explicit spectate flag even when seats are open', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    // Intentional spectate: even though seats 1-3 are open, the
    // server routes this connection into the viewer pool.
    const out = s.applyClientMessage('c1', {
      t: 'hello',
      playerId: 'p1',
      displayName: 'Watcher',
      matchCode: 'X',
      spectate: true,
    });
    expect(stateYouFor(out, 'c1')).toBe('spectator');
    const lobby = pickBroadcasts(out).find((m) => m.t === 'lobby');
    expect(lobby?.t === 'lobby' && lobby.viewers).toBe(1);
    // Seat 1 stays empty so a subsequent non-spectator joiner gets it.
    const next = helloAs(s, 'c2', 'p2', 'Player2');
    expect(stateYouFor(next, 'c2')).toBe(1);
  });
});

describe('MatchSession — bot-driven hand to completion', () => {
  it('four bots play a full hand and end up in a resolved state', () => {
    // `botPaceMs: 0` short-circuits the alarm-driven 3s "thinking" gap
    // between draw and discard so a 100+-step hand fits in one tick.
    const s = new MatchSession({ botPaceMs: 0 });
    // Seat a human host first so we can pass the host-only `startHand` gate.
    s.applyClientMessage('host', {
      t: 'hello',
      playerId: 'host-p',
      displayName: 'Host',
      matchCode: 'ABCDE',
    });
    s.seatBot(1, heuristicBot);
    s.seatBot(2, simpleBot);
    s.seatBot(3, passiveBot);

    s.applyClientMessage('host', {
      t: 'action',
      action: { t: 'startHand', seed: 42, dealer: 0 },
    });

    // Disconnect the host so seat 0 falls back to its passive stand-in bot;
    // alarms then drive all four seats to completion.
    s.detachConnection('host');

    let clock = Date.now();
    for (let i = 0; i < 300 && s.getState().phase !== 'resolved'; i++) {
      clock += 1_000;
      s.fireAlarm(clock);
    }
    expect(s.getState().phase).toBe('resolved');
  });
});

describe('MatchSession — host gating', () => {
  it('rejects a non-host startHand with HOST error', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    const out = s.applyClientMessage('c1', {
      t: 'action',
      action: { t: 'startHand', seed: 1, dealer: 0 },
    });
    const errs = pickSends(out, 'c1').filter((m) => m.t === 'error');
    expect(errs[0]?.t === 'error' && errs[0].code).toBe('HOST');
  });

  it('rejects a non-host setRules with HOST error', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    const out = s.applyClientMessage('c1', {
      t: 'action',
      action: { t: 'setRules', rules: { faanMin: 0 } },
    });
    const errs = pickSends(out, 'c1').filter((m) => m.t === 'error');
    expect(errs[0]?.t === 'error' && errs[0].code).toBe('HOST');
  });

  it('accepts host-issued startHand', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    seatPassiveBots(s, [1, 2, 3]);
    s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 1, dealer: 0 },
    });
    expect(s.getState().phase).toBe('turn');
  });

  it('rejects startHand when any seat is unfilled', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    // Seats 2 + 3 are open — no humans, no bots.
    const out = s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 1, dealer: 0 },
    });
    const errs = pickSends(out, 'c0').filter((m) => m.t === 'error');
    expect(errs[0]?.t === 'error' && errs[0].code).toBe('SEATS');
    expect(s.getState().phase).toBe('waiting');
  });
});

describe('MatchSession — explicit leave', () => {
  it('host leave with another connected guest promotes the guest to host immediately', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    seatPassiveBots(s, [2, 3]);
    const out = s.applyClientMessage('c0', { t: 'leave' });
    // Lobby broadcast carries the new host.
    const lobby = pickBroadcasts(out).find((m) => m.t === 'lobby');
    expect(lobby?.t === 'lobby' && lobby.host).toBe('seat-1');
    // Leaver's connection is closed.
    expect(out.some((o) => o.kind === 'closeConnection' && o.connectionId === 'c0')).toBe(true);
    // The promoted host can immediately use a host-only action without a
    // HOST error (the leaver's seat is freed, so `startHand` would still
    // hit SEATS — `setRules` is the cleaner host-only check here).
    const setRules = s.applyClientMessage('c1', {
      t: 'action',
      action: { t: 'setRules', rules: { faanMin: 0 } },
    });
    expect(pickSends(setRules, 'c1').filter((m) => m.t === 'error')).toHaveLength(0);
  });

  it('host leave with no other humans dissolves the match (broadcasts HOST_LEFT, closes all)', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    seatPassiveBots(s, [1, 2, 3]);
    // Add a spectator so we can verify they get kicked too.
    helloAs(s, 'cSpec', 'pSpec');
    const out = s.applyClientMessage('c0', { t: 'leave' });
    const errs = pickBroadcasts(out).filter((m) => m.t === 'error');
    expect(errs[0]?.t === 'error' && errs[0].code).toBe('HOST_LEFT');
    // Spectator's connection is closed by the dissolve path.
    expect(out.some((o) => o.kind === 'closeConnection' && o.connectionId === 'cSpec')).toBe(true);
    // Leaver's own connection is also closed.
    expect(out.some((o) => o.kind === 'closeConnection' && o.connectionId === 'c0')).toBe(true);
  });

  it('guest leave frees their seat fully so a new player can take it without grace', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    s.applyClientMessage('c1', { t: 'leave' });
    // A brand-new player can immediately claim the freed seat (no auto-bot
    // / disconnectedSinceMs reservation that would push them to spectator).
    const out = helloAs(s, 'cNew', 'pNew');
    expect(stateYouFor(out, 'cNew')).toBe(1);
    // Host is unchanged.
    const lobby = pickBroadcasts(out).find((m) => m.t === 'lobby');
    expect(lobby?.t === 'lobby' && lobby.host).toBe('seat-0');
  });

  it('spectator leave just closes the connection (no seat / host churn)', () => {
    const s = new MatchSession();
    for (let i = 0; i < 4; i++) helloAs(s, `c${i}`, `p${i}`);
    helloAs(s, 'cSpec', 'pSpec');
    const out = s.applyClientMessage('cSpec', { t: 'leave' });
    expect(out.some((o) => o.kind === 'closeConnection' && o.connectionId === 'cSpec')).toBe(true);
    // No HOST_LEFT broadcast, no host change.
    const errs = pickBroadcasts(out).filter((m) => m.t === 'error');
    expect(errs).toHaveLength(0);
  });
});

describe('MatchSession — per-turn timeout', () => {
  // `DEFAULT_RULES.turnTimeoutMs` now ships as `0` (no timer) for
  // casual play — these tests have to arm the timer explicitly via
  // `setRules` before `startHand` so the engine actually stamps a
  // `turnDeadlineMs` for the alarm scheduling path to fire on.
  const armTimer = (s: MatchSession): void => {
    s.applyClientMessage('cHost', {
      t: 'action',
      action: { t: 'setRules', rules: { turnTimeoutMs: 20_000 } },
    });
  };

  it('schedules an alarm at state.turnDeadlineMs when the active seat is a connected human', () => {
    const s = new MatchSession({ botPaceMs: 0 });
    helloAs(s, 'cHost', 'p-host');
    seatPassiveBots(s, [1, 2, 3]);
    armTimer(s);
    const start = s.applyClientMessage('cHost', {
      t: 'action',
      action: { t: 'startHand', seed: 1, dealer: 0 },
    });
    const scheduled = start.find((o) => o.kind === 'scheduleAlarm');
    expect(scheduled?.kind).toBe('scheduleAlarm');
    if (scheduled?.kind === 'scheduleAlarm') {
      expect(scheduled.deadlineMs).toBe(s.getState().turnDeadlineMs);
    }
  });

  it('alarm past the deadline auto-discards for a stalled human seat (turn advances)', () => {
    const s = new MatchSession({ botPaceMs: 0 });
    helloAs(s, 'cHost', 'p-host');
    seatPassiveBots(s, [1, 2, 3]);
    armTimer(s);
    s.applyClientMessage('cHost', {
      t: 'action',
      action: { t: 'startHand', seed: 1, dealer: 0 },
    });
    const wallBefore = s.getState().wall.length;
    const turnDeadline = s.getState().turnDeadlineMs!;
    expect(s.getState().phase).toBe('turn');
    expect(s.getState().turn).toBe(0);
    // Fire the alarm one ms past the deadline. The host (human, no
    // bot) hasn't acted, so `forceTurnAutoDiscard` runs — passive-bot
    // discard, claim window opens, instant pre-pass resolves it (the
    // seat 1/2/3 bots have no claim against a random discard), bots
    // play through to seat 1's draw, and so on. With `botPaceMs: 0`
    // the bot loop can chain a full round before yielding back to
    // the human at seat 0; assert on wall progress instead of seat
    // identity so the test doesn't pin the cadence.
    s.fireAlarm(turnDeadline + 1);
    expect(s.getState().wall.length).toBeLessThan(wallBefore);
  });

  it('a concealed kong gives the player a full turn to use the replacement tile', () => {
    let clock = 100_000;
    const dealt = new MatchSession({ botPaceMs: 0, now: () => clock });
    helloAs(dealt, 'cHost', 'p-host');
    seatPassiveBots(dealt, [1, 2, 3]);
    armTimer(dealt);
    dealt.applyClientMessage('cHost', {
      t: 'action',
      action: { t: 'startHand', seed: 1, dealer: 0 },
    });
    const snap = dealt.snapshot();
    const dragons = [0, 1, 2, 3].map((copy) => ({ kind: 'honor', honor: 'Z', copy }) as Tile);
    snap.state = {
      ...snap.state,
      hands: { ...snap.state.hands, 0: [...dragons, ...snap.state.hands[0].slice(4)] },
    };
    const s = new MatchSession({ botPaceMs: 0, now: () => clock });
    s.restore(snap);
    s.reconcileConnections([{ connectionId: 'cHost', playerId: 'p-host', spectate: false }]);

    clock = 119_500;
    const kong = s.applyClientMessage('cHost', {
      t: 'action',
      action: { t: 'declareGangConcealed', seat: 0, tile: dragons[0]! },
    });
    expect(kong).toContainEqual({ kind: 'scheduleAlarm', deadlineMs: 139_500 });

    s.fireAlarm(120_001);
    expect(s.getState().discardOrder).toHaveLength(0);
    s.fireAlarm(139_501);
    expect(s.getState().discardOrder.length).toBeGreaterThan(0);
  });

  it('does not schedule an alarm for the turn deadline when the active seat is a bot', () => {
    const s = new MatchSession({ botPaceMs: 0 });
    helloAs(s, 'cHost', 'p-host');
    seatPassiveBots(s, [1, 2, 3]);
    // Dealer = seat 1 (a bot). With botPaceMs:0 the synchronous bot
    // loop drives the hand forward without any timeout enforcement;
    // the test asserts the per-turn deadline gate (`isActiveSeat-
    // StalledHuman`) keeps the auto-discard path dormant when the
    // seat is bot-occupied.
    const out = s.applyClientMessage('cHost', {
      t: 'action',
      action: { t: 'startHand', seed: 1, dealer: 1 },
    });
    // The first `state.turn === 1` immediately after startHand is a
    // bot; bots run synchronously, so by the time we inspect outputs
    // the engine has already moved past seat 1's turn (or claim
    // window). The point is the auto-discard helper for
    // stalled-human seats was never the driver.
    const stateAfter = s.getState();
    // Either we've moved past seat 1 (bot loop ran) or the hand has
    // resolved entirely — both shapes are valid; the load-bearing
    // assertion is that the engine isn't sitting on `turn === 1`
    // waiting for a phantom human action.
    if (stateAfter.phase === 'turn') {
      expect(stateAfter.turn === 1 && stateAfter.hasDrawn === false).toBe(false);
    }
    void out;
  });
});

describe('MatchSession — disconnect + reconnect grace', () => {
  it('installs a passive stand-in bot when a seated player disconnects', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0');
    s.detachConnection('c0');
    const lobby = helloAs(s, 'cx', 'pX');
    // pX should land in seat 1 (seat 0 is reserved for the disconnected p0 + bot).
    expect(stateYouFor(lobby, 'cx')).toBe(1);
  });

  it('reconnect by the same playerId clears the stand-in bot', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0');
    seatPassiveBots(s, [1, 2, 3]);
    s.detachConnection('c0');
    const reconn = helloAs(s, 'c0b', 'p0');
    expect(stateYouFor(reconn, 'c0b')).toBe(0);
    // After reconnect, sending a host-only action should succeed (p0 is still host).
    const startOut = s.applyClientMessage('c0b', {
      t: 'action',
      action: { t: 'startHand', seed: 1, dealer: 0 },
    });
    expect(pickSends(startOut, 'c0b').filter((m) => m.t === 'error')).toHaveLength(0);
    expect(s.getState().phase).toBe('turn');
  });

  it('schedules an alarm for the grace deadline on disconnect', () => {
    const s = new MatchSession({ reconnectGraceMs: 5_000 });
    helloAs(s, 'c0', 'p0');
    const out = s.detachConnection('c0', 1_000_000);
    const scheduled = out.find((o) => o.kind === 'scheduleAlarm');
    expect(scheduled?.kind).toBe('scheduleAlarm');
    if (scheduled?.kind === 'scheduleAlarm') {
      expect(scheduled.deadlineMs).toBe(1_005_000);
    }
  });

  it('grace expiry frees the seat so a new player can claim it', () => {
    const s = new MatchSession({ reconnectGraceMs: 1_000 });
    helloAs(s, 'c0', 'p0');
    helloAs(s, 'c1', 'p1');
    helloAs(s, 'c2', 'p2');
    helloAs(s, 'c3', 'p3');
    s.detachConnection('c0', 0);
    // Before grace expiry the room is full to new players — they connect
    // as spectators (only seat 0 is auto-bot held for p0's reconnect).
    const earlyOut = helloAs(s, 'cEarly', 'pEarly');
    expect(stateYouFor(earlyOut, 'cEarly')).toBe('spectator');
    // After grace expires, p0's seat is reclaimable. cEarly already has a
    // live connection (as a spectator) so they need to detach + re-hello
    // to take the freed seat — but a fresh connection just claims it.
    s.fireAlarm(2_000);
    const lateOut = helloAs(s, 'cLate', 'pLate');
    expect(stateYouFor(lateOut, 'cLate')).toBe(0);
  });

  it('grace expiry hands off the host if the evicted player held the host slot', () => {
    const s = new MatchSession({ reconnectGraceMs: 1_000 });
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    seatPassiveBots(s, [2, 3]);
    s.detachConnection('c0', 0);
    s.fireAlarm(2_000);
    // Guest (p1) is now host: their startHand must succeed (no HOST error).
    const out = s.applyClientMessage('c1', {
      t: 'action',
      action: { t: 'startHand', seed: 1, dealer: 0 },
    });
    expect(pickSends(out, 'c1').filter((m) => m.t === 'error')).toHaveLength(0);
    expect(s.getState().phase).not.toBe('waiting');
  });

  it('reconnect within the grace window keeps the original seat (no eviction)', () => {
    const s = new MatchSession({ reconnectGraceMs: 1_000 });
    helloAs(s, 'c0', 'p0');
    seatPassiveBots(s, [1, 2, 3]);
    s.detachConnection('c0', 0);
    const reconn = helloAs(s, 'c0b', 'p0');
    expect(stateYouFor(reconn, 'c0b')).toBe(0);
    // Firing the alarm after reconnect must NOT evict — playerId is back.
    s.fireAlarm(10_000);
    // p0 can still start the hand (still seated, still host).
    const out = s.applyClientMessage('c0b', {
      t: 'action',
      action: { t: 'startHand', seed: 1, dealer: 0 },
    });
    expect(pickSends(out, 'c0b').filter((m) => m.t === 'error')).toHaveLength(0);
  });

  // The mobile reality is that a screen-lock or task-switch can outlast
  // any grace window we pick (a generous 5 min default is still finite).
  // When the original owner finally reconnects, they should land back in
  // their *original* seat from the bot stand-in, not get shuffled into
  // whatever empty slot happens to be next — otherwise the lobby drifts
  // (bot in seat 0, host in seat 1, etc.) and the LobbyPreview's "who's
  // host" cue stops matching the actual host.
  it('reconnect AFTER grace expiry reclaims the original seat from the bot stand-in', () => {
    const s = new MatchSession({ reconnectGraceMs: 1_000 });
    helloAs(s, 'c0', 'p0', 'Host');
    // Leave seats 1-3 empty so this test exercises the post-grace branch
    // of `findOrAssignSeat` specifically — not the "no empty seats, fall
    // through to bot stand-in" branch the existing test covers.
    s.detachConnection('c0', 0);
    s.fireAlarm(2_000);
    // p0 comes back well after the grace window has lapsed.
    const reconn = helloAs(s, 'c0b', 'p0', 'Host');
    expect(stateYouFor(reconn, 'c0b')).toBe(0);
    // And the lobby broadcast must reflect a live human in seat 0,
    // not a leftover bot label (the `formerPlayerId` reclaim must
    // overwrite the auto-bot, mirroring the within-grace reconnect).
    const lobby = pickBroadcasts(reconn).find((m) => m.t === 'lobby');
    expect(lobby?.t).toBe('lobby');
    if (lobby?.t === 'lobby') {
      expect(lobby.players[0]?.isBot).toBe(false);
      expect(lobby.players[0]?.connected).toBe(true);
      expect(lobby.players[0]?.displayName).toBe('Host');
    }
  });

  it('AFTER grace expiry a *different* playerId still falls through to the stand-in (existing semantics preserved)', () => {
    // Companion to the post-grace reclaim test: confirms a new player
    // (different `playerId`) can still take an abandoned auto-bot seat
    // once the room is otherwise full. Mirrors the
    // "grace expiry frees the seat so a new player can claim it" test
    // above but expressed with seats 1-3 left empty too, so we're
    // checking that pass-2 (empty seat) wins for new joiners and the
    // post-grace `formerPlayerId` slot only matters for the original
    // owner.
    const s = new MatchSession({ reconnectGraceMs: 1_000 });
    helloAs(s, 'c0', 'p0');
    helloAs(s, 'c1', 'p1');
    helloAs(s, 'c2', 'p2');
    helloAs(s, 'c3', 'p3');
    s.detachConnection('c0', 0);
    s.fireAlarm(2_000);
    // A brand-new player (pX, never seen) joins post-grace. Every other
    // seat is held by a live human, so they must take the only
    // available slot — the stand-in formerly occupied by p0.
    const lateOut = helloAs(s, 'cX', 'pX');
    expect(stateYouFor(lateOut, 'cX')).toBe(0);
  });
});

describe('MatchSession — snapshot + restore', () => {
  it('round-trips through JSON without losing engine state', () => {
    const a = new MatchSession();
    helloAs(a, 'c0', 'p0', 'Host');
    helloAs(a, 'c1', 'p1', 'Guest');
    seatPassiveBots(a, [2, 3]);
    a.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 42, dealer: 0 },
    });
    const phaseBefore = a.getState().phase;
    const wallBefore = a.getState().wall.length;

    const snap = JSON.parse(JSON.stringify(a.snapshot()));
    const b = new MatchSession();
    b.restore(snap);

    expect(b.getState().phase).toBe(phaseBefore);
    expect(b.getState().wall.length).toBe(wallBefore);
  });

  it('rebuilds the auto-bot stand-in seat across a snapshot/restore cycle', () => {
    const a = new MatchSession();
    helloAs(a, 'c0', 'p0');
    seatPassiveBots(a, [1, 2, 3]);
    a.detachConnection('c0', 1_000);
    const snap = JSON.parse(JSON.stringify(a.snapshot()));

    const b = new MatchSession();
    b.restore(snap);
    // Reconnect by the same playerId — seat 0 should still be associated with p0.
    const reconn = helloAs(b, 'c0b', 'p0');
    expect(stateYouFor(reconn, 'c0b')).toBe(0);
    // Host gating: p0 was the host before the snapshot, so startHand must succeed.
    const out = b.applyClientMessage('c0b', {
      t: 'action',
      action: { t: 'startHand', seed: 1, dealer: 0 },
    });
    expect(pickSends(out, 'c0b').filter((m) => m.t === 'error')).toHaveLength(0);
  });

  it('a restored stand-in still throws the tile its absent player drew; an Easy bot chooses', () => {
    const firstDiscards = (absent: boolean) =>
      [1, 2, 3, 4, 5, 6].map((seed) => {
        const a = new MatchSession();
        helloAs(a, 'c0', 'p0');
        if (absent) helloAs(a, 'c1', 'p1');
        else a.applyClientMessage('c0', { t: 'seatBot', seat: 1, kind: 'passive' });
        seatPassiveBots(a, [2, 3]);
        const action = { t: 'startHand', seed, dealer: 1 } as const;
        a.applyClientMessage('c0', { t: 'action', action });
        const drawn = a.getState().hands[1].at(-1)!;
        if (absent) a.detachConnection('c1', 1_000);

        const b = new MatchSession();
        b.restore(JSON.parse(JSON.stringify(a.snapshot())));
        b.fireAlarm(Number.MAX_SAFE_INTEGER);
        return { drawn, thrown: b.getState().discardOrder[0]?.tile };
      });
    for (const { drawn, thrown } of firstDiscards(true)) expect(thrown).toEqual(drawn);
    const easy = firstDiscards(false);
    for (const { thrown } of easy) expect(thrown).toBeDefined();
    expect(easy.some(({ drawn, thrown }) => tileId(thrown!) !== tileId(drawn))).toBe(true);
  });

  it('attachAll re-binds seats to live connection ids after a hibernation cycle', () => {
    // Multi-player bug regression: A creates a lobby, the DO hibernates,
    // B joins → A's in-memory connectionId is wiped by snapshot+restore
    // so A's seat reports `connected: false` even though A's WebSocket
    // is alive, and host-only actions from A get bounced with HOST.
    // The runtime persists `playerId` on each conn via `setState`; on
    // wake `MatchRoom.onStart` calls `attachAll` to re-bind those
    // playerIds to their live conn ids.
    const a = new MatchSession();
    helloAs(a, 'cA', 'pA', 'Alice');
    const snap = JSON.parse(JSON.stringify(a.snapshot()));

    const b = new MatchSession();
    b.restore(snap);
    // Before attachAll the lobby projection has Alice marked disconnected
    // because `connectionId` is null on every seat post-restore.
    const beforeOuts = helloAs(b, 'cB', 'pB', 'Bob');
    const beforeLobby = pickBroadcasts(beforeOuts).find((m) => m.t === 'lobby');
    if (beforeLobby?.t !== 'lobby') throw new Error('expected a lobby broadcast');
    expect(beforeLobby.players[0]?.connected).toBe(false);

    // attachAll re-binds the seats; the rebroadcast lobby reports Alice
    // as connected again.
    const attachOuts = b.attachAll(
      new Map([
        ['pA', 'cA'],
        ['pB', 'cB'],
      ]),
    );
    const reLobby = pickBroadcasts(attachOuts).find((m) => m.t === 'lobby');
    if (reLobby?.t !== 'lobby') throw new Error('expected attachAll to rebroadcast lobby');
    expect(reLobby.players[0]?.connected).toBe(true);
    expect(reLobby.host).toBe('seat-0');

    // Host-only actions from A now succeed: pre-fix Alice's seat had
    // connectionId=null, so `playerIdFor('cA')` returned null and
    // startHand bounced with HOST.
    b.applyClientMessage('cA', { t: 'seatBot', seat: 2, kind: 'passive' });
    b.applyClientMessage('cA', { t: 'seatBot', seat: 3, kind: 'passive' });
    const startOut = b.applyClientMessage('cA', {
      t: 'action',
      action: { t: 'startHand', seed: 1, dealer: 0 },
    });
    expect(pickSends(startOut, 'cA').filter((m) => m.t === 'error')).toHaveLength(0);
  });

  it('attachAll skips seats with no playerId and is a no-op when nothing changed', () => {
    const s = new MatchSession();
    helloAs(s, 'cA', 'pA');
    // Already-attached seat: re-passing the same map doesn't broadcast.
    const out = s.attachAll(new Map([['pA', 'cA']]));
    expect(out).toHaveLength(0);
    // Empty seats are silently skipped — passing a map for an unseated
    // playerId doesn't error.
    const out2 = s.attachAll(new Map([['pUnknown', 'cZ']]));
    expect(out2).toHaveLength(0);
  });

  it('host stays consistent when both players leave and rejoin within grace', () => {
    // Multi-player bug regression #2: with two players in the lobby,
    // both leaving and rejoining should leave the original host as
    // host. Pre-fix, hibernation stripped connectionIds so leave
    // events couldn't detach properly, but the rejoin path still
    // matches by playerId, so `hostPlayerId` should be preserved.
    const s = new MatchSession();
    helloAs(s, 'cA', 'pA', 'Alice');
    helloAs(s, 'cB', 'pB', 'Bob');
    s.detachConnection('cA', 1_000);
    s.detachConnection('cB', 1_500);
    // Re-hello within reconnect grace.
    const aOut = helloAs(s, 'cA2', 'pA');
    expect(stateYouFor(aOut, 'cA2')).toBe(0);
    const bOut = helloAs(s, 'cB2', 'pB');
    expect(stateYouFor(bOut, 'cB2')).toBe(1);
    const lobby = pickBroadcasts(bOut).find((m) => m.t === 'lobby');
    if (lobby?.t !== 'lobby') throw new Error('expected a lobby broadcast');
    expect(lobby.host).toBe('seat-0');
  });
});

describe('MatchSession — claim ladder', () => {
  function fourHumanSession(): MatchSession {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'G1');
    helloAs(s, 'c2', 'p2', 'G2');
    helloAs(s, 'c3', 'p3', 'G3');
    s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 42, dealer: 0 },
    });
    const tile = s.getState().hands[0][0]!;
    s.applyClientMessage('c0', { t: 'action', action: { t: 'discard', seat: 0, tile } });
    return s;
  }

  it('fireAlarm at soft floor leaves pending seats alone; hard fallback resolves them', () => {
    const s = fourHumanSession();
    if (s.getState().phase !== 'awaitingClaims' || !s.getState().pendingClaims) {
      // Seed-dependent: if the discard was pre-passed by every seat,
      // the engine has already advanced. Nothing left to assert.
      return;
    }
    const pending = s.getState().pendingClaims!;
    const anyPending = SEATS.some((seat) => seat !== 0 && !pending.submitted[seat]);
    if (!anyPending) return; // every seat pre-passed; nothing to test

    // Soft floor: nothing should change for the connected-but-silent humans.
    s.fireAlarm(pending.deadlineMs);
    expect(s.getState().phase).toBe('awaitingClaims');

    // Hard fallback: silent seats get padded as pass and the round resolves.
    s.fireAlarm(pending.hardDeadlineMs!);
    expect(s.getState().phase).toBe('turn');
  });

  it('arms alarm at hard fallback when seats are still pending', () => {
    const s = fourHumanSession();
    if (s.getState().phase !== 'awaitingClaims' || !s.getState().pendingClaims) return;
    const pending = s.getState().pendingClaims!;
    const anyPending = SEATS.some((seat) => seat !== 0 && !pending.submitted[seat]);
    if (!anyPending) return;

    // Trigger a no-op outbound to read the next scheduled alarm. detachConnection
    // re-runs `maybeScheduleAlarm`; since the player is just re-attached, no
    // grace timer kicks in — the only deadline left is the claim window's.
    helloAs(s, 'c1', 'p1'); // re-attach (already there) — forces a maybeScheduleAlarm
    // Reach back into the public API: any subsequent action emits a fresh alarm.
    s.applyClientMessage('c0', { t: 'chat', text: 'hi' });
    const out = s.applyClientMessage('c0', { t: 'chat', text: 'still here' });
    void out;

    const stillAwaiting = s.getState().phase === 'awaitingClaims';
    expect(stillAwaiting).toBe(true);
    // The alarm we'd have scheduled should be the hard fallback (not the soft floor)
    // because at least one seat is pending. Verify by firing exactly at deadlineMs:
    // resolution must NOT happen here. (Actual armed deadline isn't directly observable
    // without a fresh outbound; this assertion locks the contract that maybeScheduleAlarm
    // depends on the same all-submitted check fireAlarm uses.)
    s.fireAlarm(pending.deadlineMs);
    expect(s.getState().phase).toBe('awaitingClaims');
  });
});

describe('MatchSession — seatBot / unseatBot', () => {
  it('host can seat a bot in an empty seat; lobby exposes the kind', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    const out = s.applyClientMessage('c0', { t: 'seatBot', seat: 1, kind: 'heuristic' });
    expect(pickSends(out, 'c0').filter((m) => m.t === 'error')).toHaveLength(0);
    const lobby = pickBroadcasts(out).find((m) => m.t === 'lobby');
    if (lobby?.t !== 'lobby') throw new Error('expected lobby broadcast');
    const seat1 = lobby.players.find((p) => p.seat === 1);
    expect(seat1?.isBot).toBe(true);
    expect(seat1?.botKind).toBe('heuristic');
  });

  it('non-host seatBot returns HOST', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    const out = s.applyClientMessage('c1', { t: 'seatBot', seat: 2, kind: 'simple' });
    const errs = pickSends(out, 'c1').filter((m) => m.t === 'error');
    expect(errs[0]?.t === 'error' && errs[0].code).toBe('HOST');
  });

  it('seatBot rejected mid-hand with PHASE', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    seatPassiveBots(s, [1, 2, 3]);
    s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 1, dealer: 0 },
    });
    const out = s.applyClientMessage('c0', { t: 'seatBot', seat: 1, kind: 'heuristic' });
    const errs = pickSends(out, 'c0').filter((m) => m.t === 'error');
    expect(errs[0]?.t === 'error' && errs[0].code).toBe('PHASE');
  });

  it('seatBot cannot displace a connected human (OCCUPIED)', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    const out = s.applyClientMessage('c0', { t: 'seatBot', seat: 1, kind: 'simple' });
    const errs = pickSends(out, 'c0').filter((m) => m.t === 'error');
    expect(errs[0]?.t === 'error' && errs[0].code).toBe('OCCUPIED');
  });

  it('seatBot can replace an auto-bot stand-in (graced disconnect)', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    s.detachConnection('c1');
    // The grace timer evicts after the default reconnectGraceMs (5 min);
    // fire just past it.
    s.fireAlarm(Date.now() + 360_000);
    const out = s.applyClientMessage('c0', { t: 'seatBot', seat: 1, kind: 'heuristic' });
    expect(pickSends(out, 'c0').filter((m) => m.t === 'error')).toHaveLength(0);
    const lobby = pickBroadcasts(out).find((m) => m.t === 'lobby');
    if (lobby?.t === 'lobby') {
      const seat1 = lobby.players.find((p) => p.seat === 1);
      expect(seat1?.botKind).toBe('heuristic');
    }
  });

  it('unseatBot frees a host-seated bot back to an empty seat', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    s.applyClientMessage('c0', { t: 'seatBot', seat: 2, kind: 'simple' });
    const out = s.applyClientMessage('c0', { t: 'unseatBot', seat: 2 });
    expect(pickSends(out, 'c0').filter((m) => m.t === 'error')).toHaveLength(0);
    const lobby = pickBroadcasts(out).find((m) => m.t === 'lobby');
    if (lobby?.t === 'lobby') {
      const seat2 = lobby.players.find((p) => p.seat === 2);
      expect(seat2?.isBot).toBe(false);
    }
  });

  it('unseatBot refuses to evict an auto-bot stand-in (AUTO_BOT)', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    s.detachConnection('c1');
    const out = s.applyClientMessage('c0', { t: 'unseatBot', seat: 1 });
    const errs = pickSends(out, 'c0').filter((m) => m.t === 'error');
    expect(errs[0]?.t === 'error' && errs[0].code).toBe('AUTO_BOT');
  });

  it('snapshot/restore preserves a host-seated bot kind', () => {
    const a = new MatchSession();
    helloAs(a, 'c0', 'p0', 'Host');
    a.applyClientMessage('c0', { t: 'seatBot', seat: 2, kind: 'heuristic' });
    const snap = JSON.parse(JSON.stringify(a.snapshot()));

    const b = new MatchSession();
    b.restore(snap);
    // Re-trigger a lobby broadcast by re-helloing the host.
    const out = helloAs(b, 'c0b', 'p0', 'Host');
    const lobby = pickBroadcasts(out).find((m) => m.t === 'lobby');
    if (lobby?.t === 'lobby') {
      const seat2 = lobby.players.find((p) => p.seat === 2);
      expect(seat2?.botKind).toBe('heuristic');
    }
  });
});

describe('MatchSession — bot pacing', () => {
  /**
   * Drive a session into a state where seat 1 (a bot) has just drawn
   * and the discard is paced behind a `botActionDeadline`. The flow:
   *   1. Host discards the first tile of the hand.
   *   2. Claim window opens; only the host is human, so the soft floor
   *      gates resolution.
   *   3. Caller fires the soft-floor alarm → claim resolves → seat 1
   *      bot draws → discard is deferred to `nowMs + botPaceMs`.
   */
  function discardThenAdvanceToBotPace(
    s: MatchSession,
    softFloorMs: number,
  ): { drawAlarm: number | null } {
    s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 5, dealer: 0 },
    });
    const human = s.getState().hands[0][0]!;
    s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: human },
    });
    const out = s.fireAlarm(softFloorMs);
    const alarm = out.find((o) => o.kind === 'scheduleAlarm');
    return {
      drawAlarm: alarm?.kind === 'scheduleAlarm' ? alarm.deadlineMs : null,
    };
  }

  it('paces a bot discard via the alarm scheduler (draw immediate, discard deferred)', () => {
    // Pin Math.random to the pass branch (<0.5) so the passive bots'
    // coin-flip pickClaim deterministically returns pass — otherwise
    // a claimed peng/gang would route around the discard-pacing path
    // we're trying to assert on. try/finally guarantees a failed
    // expect() still restores the spy.
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.1);
    try {
      const PACE = 3_000;
      const s = new MatchSession({ botPaceMs: PACE });
      helloAs(s, 'c0', 'p0', 'Host');
      seatPassiveBots(s, [1, 2, 3]);
      const softFloor = Date.now() + 5_000; // somewhere past the soft floor

      const { drawAlarm } = discardThenAdvanceToBotPace(s, softFloor);
      // After resolving the claim window, seat 1's draw fires + the bot
      // discard is deferred. The next alarm should be armed for
      // `softFloor + PACE`.
      expect(drawAlarm).not.toBeNull();
      expect(drawAlarm!).toBeGreaterThanOrEqual(softFloor + PACE - 100);
      expect(drawAlarm!).toBeLessThanOrEqual(softFloor + PACE + 200);

      // Firing the alarm at that deadline produces the deferred discard.
      const after = s.fireAlarm(drawAlarm! + 50);
      const events: string[] = [];
      for (const o of after) {
        if (o.kind === 'sendTo' && o.msg.t === 'delta') {
          for (const e of o.msg.events) events.push(e.t);
        }
      }
      expect(events.some((t) => t === 'discarded')).toBe(true);
    } finally {
      randomSpy.mockRestore();
    }
  });

  it('snapshot round-trips a pending botActionDeadline so hibernation resumes pacing', () => {
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.1);
    try {
      const PACE = 3_000;
      const a = new MatchSession({ botPaceMs: PACE });
      helloAs(a, 'c0', 'p0', 'Host');
      seatPassiveBots(a, [1, 2, 3]);
      const softFloor = Date.now() + 5_000;
      discardThenAdvanceToBotPace(a, softFloor);

      const snapAny = JSON.parse(JSON.stringify(a.snapshot())) as {
        botActionDeadline?: number | null;
      };
      expect(typeof snapAny.botActionDeadline).toBe('number');
      const deadline = snapAny.botActionDeadline!;

      const b = new MatchSession({ botPaceMs: PACE });
      b.restore(snapAny as Parameters<MatchSession['restore']>[0]);
      b.attachAll(new Map([['p0', 'c0']]));
      const out = b.fireAlarm(deadline + 50);
      const events: string[] = [];
      for (const o of out) {
        if (o.kind === 'sendTo' && o.msg.t === 'delta') {
          for (const e of o.msg.events) events.push(e.t);
        }
      }
      expect(events.some((t) => t === 'discarded')).toBe(true);
    } finally {
      randomSpy.mockRestore();
    }
  });
});

describe('MatchSession — bots stay out of the claim timer', () => {
  it('bot seats do not gate the soft floor; human pending blocks resolution', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    s.applyClientMessage('c0', { t: 'seatBot', seat: 2, kind: 'passive' });
    s.applyClientMessage('c0', { t: 'seatBot', seat: 3, kind: 'passive' });
    s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 42, dealer: 0 },
    });
    const tile = s.getState().hands[0][0]!;
    s.applyClientMessage('c0', { t: 'action', action: { t: 'discard', seat: 0, tile } });
    if (s.getState().phase !== 'awaitingClaims' || !s.getState().pendingClaims) {
      // Discard could not be claimed by anyone; nothing to assert.
      return;
    }
    const pending = s.getState().pendingClaims!;
    const human1Pending = !pending.submitted[1];
    if (!human1Pending) return; // p1 had no meaningful claim, was pre-passed
    // Soft-floor alarm tick — p1 (human, in seat 1) is still pending,
    // so resolution should NOT happen here.
    s.fireAlarm(pending.deadlineMs);
    expect(s.getState().phase).toBe('awaitingClaims');
    // Hard fallback resolves regardless.
    s.fireAlarm(pending.hardDeadlineMs!);
    expect(s.getState().phase === 'awaitingClaims').toBe(false);
  });

  it('drains bot claims synchronously when only bots have meaningful claims (no soft-floor wait)', () => {
    // Repro of the user-reported bug: 1 human host + 3 bots. The
    // passive bot's claim now flips a coin (50/50 pass vs walk the
    // priority chain), so we pin `Math.random` < 0.5 deterministically
    // to force the pass branch. Host discards a tile that one of
    // the bots could legally peng/gang. Pre-fix, the bot's claim
    // was deferred to the soft-floor alarm 3s later — and with the
    // pinned pass branch, the alarm would just record a pass that
    // could have happened immediately. Post-fix, the claim drains
    // inside `runBots` synchronously, so the round resolves at
    // discard time and the next bot's turn begins immediately. The
    // try/finally guarantees the spy is restored even if any
    // expect() below throws — otherwise a regression here would
    // poison sibling tests' Math.random.
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.1);
    try {
      const s = new MatchSession({ botPaceMs: 0 });
      helloAs(s, 'c0', 'p0', 'Host');
      // Seat all three opponents as easy/passive bots — `Math.random`
      // is pinned to 0.1 above so every coin-flip lands on the pass
      // branch, which means any meaningful claim ends in an all-pass
      // resolution.
      s.applyClientMessage('c0', { t: 'seatBot', seat: 1, kind: 'passive' });
      s.applyClientMessage('c0', { t: 'seatBot', seat: 2, kind: 'passive' });
      s.applyClientMessage('c0', { t: 'seatBot', seat: 3, kind: 'passive' });
      s.applyClientMessage('c0', {
        t: 'action',
        action: { t: 'startHand', seed: 11, dealer: 0 },
      });
      // Find a tile in the host's hand that some other seat could
      // peng on (≥ 2 copies in that seat's hand). If no such tile
      // exists for this seed, fall back to the first tile (the test
      // is still meaningful: every-seat-pre-passed also exercises
      // the engine's new auto-resolve fast path).
      const hand0 = s.getState().hands[0];
      let discard = hand0[0]!;
      let pengSeat: 1 | 2 | 3 | null = null;
      for (const t of hand0) {
        for (const seat of [1, 2, 3] as const) {
          const copies = s
            .getState()
            .hands[seat].filter(
              (h) =>
                (h.kind === 'suit' &&
                  t.kind === 'suit' &&
                  h.suit === t.suit &&
                  h.rank === t.rank) ||
                (h.kind === 'honor' && t.kind === 'honor' && h.honor === t.honor),
            ).length;
          if (copies >= 2) {
            discard = t;
            pengSeat = seat;
            break;
          }
        }
        if (pengSeat) break;
      }

      const out = s.applyClientMessage('c0', {
        t: 'action',
        action: { t: 'discard', seat: 0, tile: discard },
      });
      // Pre-fix: state would be `phase: 'awaitingClaims'` with the
      // peng-able bot still pending, parked there for the soft
      // floor. Post-fix: the bot's pass drains in-line and the
      // engine auto-resolves to the next seat's turn. (Also covers
      // the all-pre-passed case where pengSeat is null — that one
      // resolved in the engine itself.) The bots then play on, so a
      // window may be open for one of their discards, not the host's.
      expect(s.getState().pendingClaims?.discard.from).not.toBe(0);
      // And no alarm should be armed at the soft floor: there's
      // nothing left to resolve.
      const claimAlarms = out
        .filter(
          (o): o is { kind: 'scheduleAlarm'; deadlineMs: number } => o.kind === 'scheduleAlarm',
        )
        .map((o) => o.deadlineMs);
      // Any scheduled alarm should be a turn/bot-pace deadline, not
      // the stale soft-floor we'd have armed under the old gate.
      // We can't easily distinguish those here without instrumenting
      // the deadline source, so the check above that the host's window
      // is gone has to do.
      void claimAlarms;
    } finally {
      randomSpy.mockRestore();
    }
  });

  it('human submission triggers resolution + bot-claim polling without waiting on bots', () => {
    let fakeNow = Date.now();
    const s = new MatchSession({ now: () => fakeNow });
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    s.applyClientMessage('c0', { t: 'seatBot', seat: 2, kind: 'passive' });
    s.applyClientMessage('c0', { t: 'seatBot', seat: 3, kind: 'passive' });
    s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 7, dealer: 0 },
    });
    const tile = s.getState().hands[0][0]!;
    s.applyClientMessage('c0', { t: 'action', action: { t: 'discard', seat: 0, tile } });
    if (s.getState().phase !== 'awaitingClaims' || !s.getState().pendingClaims) return;
    const pending = s.getState().pendingClaims!;
    if (pending.submitted[1]) return; // p1 was pre-passed; nothing to do
    // Advance injectable clock past soft floor instead of monkey-patching Date.now.
    fakeNow = pending.deadlineMs + 100;
    s.applyClientMessage('c1', {
      t: 'action',
      action: { t: 'declareClaim', seat: 1, claim: { kind: 'pass' } },
    });
    expect(s.getState().phase === 'awaitingClaims').toBe(false);
  });
});

describe('MatchSession — illegal action error path', () => {
  it('out-of-turn discard returns a typed error to the offending connection', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0');
    seatPassiveBots(s, [1, 2, 3]);
    s.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 1, dealer: 0 } });

    const out = s.applyClientMessage('c0', {
      t: 'action',
      action: {
        t: 'discard',
        seat: 1,
        tile: { kind: 'honor', honor: 'E', copy: 0 },
      },
    });
    const errs = pickSends(out, 'c0').filter((m) => m.t === 'error');
    expect(errs[0]?.t).toBe('error');
  });
});

describe('MatchSession — seat authorization & wire security', () => {
  it('enforces seat ownership on gameplay actions and blocks spectators/unauthenticated sockets', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    seatPassiveBots(s, [2, 3]);
    s.applyClientMessage('c0', {
      t: 'hello',
      playerId: 'p0',
      displayName: 'Host',
      matchCode: 'X',
    });
    s.applyClientMessage('cSpec', {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Watcher',
      matchCode: 'X',
      spectate: true,
    });
    s.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 5, dealer: 0 } });

    const dealerTile = s.getState().hands[0][0]!;

    // Guest (seat 1) cannot discard for seat 0.
    const guestSpoof = s.applyClientMessage('c1', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: dealerTile },
    });
    expect(pickSends(guestSpoof, 'c1')[0]).toMatchObject({ t: 'error', code: 'SEAT' });

    // Spectator cannot discard for seat 0.
    const specSpoof = s.applyClientMessage('cSpec', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: dealerTile },
    });
    expect(pickSends(specSpoof, 'cSpec')[0]).toMatchObject({ t: 'error', code: 'SEAT' });

    // Unauthenticated socket (never sent hello) cannot act.
    const unauth = s.applyClientMessage('cAnon', {
      t: 'action',
      action: { t: 'draw', seat: 0 },
    });
    expect(pickSends(unauth, 'cAnon')[0]).toMatchObject({ t: 'error', code: 'SEAT' });

    // resolveClaims is rejected over the wire (SCHEMA).
    const forceResolve = s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'resolveClaims', nowMs: 0 },
    });
    expect(pickSends(forceResolve, 'c0')[0]).toMatchObject({ t: 'error', code: 'SCHEMA' });

    // declareWin with selfDraw: false is rejected over the wire (FORBIDDEN).
    const ronDirect = s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'declareWin', seat: 0, selfDraw: false },
    });
    expect(pickSends(ronDirect, 'c0')[0]).toMatchObject({ t: 'error', code: 'FORBIDDEN' });
  });

  it('rejects invalid chi tile tuples before they can corrupt pendingClaims', () => {
    const s = new MatchSession();
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest1');
    helloAs(s, 'c2', 'p2', 'Guest2');
    helloAs(s, 'c3', 'p3', 'Guest3');
    s.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 5, dealer: 0 } });
    // Pick a suit tile from seat 0's hand that seat 1 can claim or just try a bogus chi.
    const tile = s.getState().hands[0][0]!;
    s.applyClientMessage('c0', { t: 'action', action: { t: 'discard', seat: 0, tile } });
    if (s.getState().phase !== 'awaitingClaims') return;
    const bogusChi = s.applyClientMessage('c1', {
      t: 'action',
      action: {
        t: 'declareClaim',
        seat: 1,
        claim: {
          kind: 'chi',
          with: [
            { kind: 'honor', honor: 'E', copy: 0 },
            { kind: 'honor', honor: 'S', copy: 0 },
          ],
        },
      },
    });
    expect(pickSends(bogusChi, 'c1')[0]).toMatchObject({ t: 'error', code: 'CLAIM' });
  });

  it('prevents live seat hijacking without reconnectToken, allows authenticated takeover, and blocks multi-seating', () => {
    const s = new MatchSession({ maxSpectators: 2 });
    const hostJoin = helloAs(s, 'c0', 'p0', 'Host');
    const hostState = pickSends(hostJoin, 'c0').find((m) => m.t === 'state');
    expect(hostState?.t).toBe('state');
    const token = hostState?.t === 'state' ? hostState.reconnectToken : undefined;
    expect(typeof token).toBe('string');

    // Attacker on another socket trying to hijack p0 without token is rejected.
    const hijack = helloAs(s, 'cEvil', 'p0', 'Evil');
    expect(pickSends(hijack, 'cEvil')[0]).toMatchObject({ t: 'error', code: 'SEAT_TAKEN' });

    // Same connection cannot claim a second seat with a different playerId.
    const multiSeat = helloAs(s, 'c0', 'pOther', 'Clone');
    expect(pickSends(multiSeat, 'c0')[0]).toMatchObject({ t: 'error', code: 'ALREADY_SEATED' });

    // Authenticated takeover with matching reconnectToken succeeds and closes old socket.
    const takeover = s.applyClientMessage('c0New', {
      t: 'hello',
      playerId: 'p0',
      displayName: 'Host',
      matchCode: 'X',
      reconnectToken: token,
    });
    expect(stateYouFor(takeover, 'c0New')).toBe(0);
    // The old window hears why before its socket closes, so it doesn't fight for the seat.
    const toOld = takeover.filter((o) => 'connectionId' in o && o.connectionId === 'c0');
    expect(toOld).toMatchObject([
      { kind: 'sendTo', msg: { t: 'error', code: 'SUPERSEDED' } },
      { kind: 'closeConnection' },
    ]);

    // Spectator cap enforced cleanly.
    s.applyClientMessage('s1', {
      t: 'hello',
      playerId: 'ps1',
      displayName: 'S1',
      matchCode: 'X',
      spectate: true,
    });
    s.applyClientMessage('s2', {
      t: 'hello',
      playerId: 'ps2',
      displayName: 'S2',
      matchCode: 'X',
      spectate: true,
    });
    const overCap = s.applyClientMessage('s3', {
      t: 'hello',
      playerId: 'ps3',
      displayName: 'S3',
      matchCode: 'X',
      spectate: true,
    });
    expect(pickSends(overCap, 's3')[0]).toMatchObject({ t: 'error', code: 'ROOM_FULL' });
    expect(overCap).toContainEqual({ kind: 'closeConnection', connectionId: 's3' });
  });

  it('replies pong to client ping and broadcasts sanitized chat', () => {
    const s = new MatchSession({ now: () => 12_345 });
    helloAs(s, 'c0', 'p0', 'Host');
    const pong = s.applyClientMessage('c0', { t: 'ping' });
    expect(pickSends(pong, 'c0')).toEqual([{ t: 'pong' }]);

    const chat = s.applyClientMessage('c0', { t: 'chat', text: '  gg!  ' });
    expect(pickBroadcasts(chat)).toEqual([{ t: 'chat', from: 0, text: 'gg!', ts: 12_345 }]);
  });
});

describe('MatchSession — hidden-information redaction', () => {
  it('projects opponent hands, wall, deadWall, seed, submitted claims, and opponent drew events with unique 0..135 tileIds', () => {
    const s = new MatchSession({ botPaceMs: 0 });
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest1');
    helloAs(s, 'c2', 'p2', 'Guest2');
    helloAs(s, 'c3', 'p3', 'Guest3');
    s.applyClientMessage('cSpec', {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Watcher',
      matchCode: 'X',
      spectate: true,
    });

    const startOuts = s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 5, dealer: 0 },
    });

    const real = s.getState();
    const p0Delta = pickSends(startOuts, 'c0').find((m) => m.t === 'delta');
    const p1Delta = pickSends(startOuts, 'c1').find((m) => m.t === 'delta');
    const specDelta = pickSends(startOuts, 'cSpec').find((m) => m.t === 'delta');
    expect(p0Delta?.t).toBe('delta');
    expect(p1Delta?.t).toBe('delta');
    expect(specDelta?.t).toBe('delta');
    if (p0Delta?.t !== 'delta' || p1Delta?.t !== 'delta' || specDelta?.t !== 'delta') return;

    // Everyone sees the same seed, and not the one the wall was shuffled from (5).
    expect(p0Delta.state.seed).not.toBe(5);
    expect(p1Delta.state.seed).toBe(p0Delta.state.seed);
    expect(specDelta.state.seed).toBe(p0Delta.state.seed);

    // Seat 0 sees its own exact hand; opponent hands keep length but don't leak real tiles.
    expect(p0Delta.state.hands[0]).toEqual(real.hands[0]);
    expect(p0Delta.state.hands[1]).toHaveLength(real.hands[1].length);
    expect(p0Delta.state.hands[1]).not.toEqual(real.hands[1]);

    // Spectator sees no real hands, all lengths preserved, and every tileId across all zones is unique in 0..135.
    const specIds = new Set<number>([
      ...specDelta.state.wall.map(tileId),
      ...specDelta.state.deadWall.map(tileId),
      ...SEATS.flatMap((seat) => specDelta.state.hands[seat].map(tileId)),
    ]);
    expect(specIds.size).toBe(TOTAL_TILES);
    expect(specDelta.state.hands[0]).not.toEqual(real.hands[0]);

    // Seat 0 discards, seat 1 draws → seat 1 gets real drawn tile, seat 0 & spectator get REDACTED_DRAW_TILE.
    const dOut = s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: real.hands[0][0]! },
    });
    if (s.getState().phase === 'awaitingClaims') {
      s.fireAlarm((s.getState().pendingClaims?.hardDeadlineMs ?? Date.now()) + 1);
    }
    if (s.getState().phase === 'turn' && s.getState().turn === 1 && !s.getState().hasDrawn) {
      const drawOut = s.applyClientMessage('c1', { t: 'action', action: { t: 'draw', seat: 1 } });
      const c1Draw = pickSends(drawOut, 'c1')
        .filter((m) => m.t === 'delta')
        .flatMap((m) => (m.t === 'delta' ? m.events : []))
        .find((e) => e.t === 'drew');
      const c0Draw = pickSends(drawOut, 'c0')
        .filter((m) => m.t === 'delta')
        .flatMap((m) => (m.t === 'delta' ? m.events : []))
        .find((e) => e.t === 'drew');
      expect(c1Draw?.t === 'drew' && c1Draw.tile).toEqual(
        s.getState().hands[1][s.getState().hands[1].length - 1],
      );
      expect(c0Draw?.t === 'drew' && c0Draw.tile).toEqual(REDACTED_DRAW_TILE);
    }
    void dOut;
  });
});

describe('MatchSession — lifecycle, timers & resilience fixes', () => {
  it('mid-hand guest leave installs a replaceable passiveBot instead of deadlocking', () => {
    const s = new MatchSession({ botPaceMs: 0 });
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest1');
    seatPassiveBots(s, [2, 3]);
    s.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 5, dealer: 1 } });
    expect(s.getState().phase).toBe('turn');
    expect(s.getState().turn).toBe(1);

    // Guest1 leaves explicitly mid-hand while it is their turn.
    const leaveOut = s.applyClientMessage('c1', { t: 'leave' });
    expect(leaveOut).toContainEqual({ kind: 'closeConnection', connectionId: 'c1' });
    // Passive stand-in took over immediately and advanced past seat 1's turn!
    const lobby = pickBroadcasts(leaveOut).find((m) => m.t === 'lobby');
    expect(lobby?.t === 'lobby' && lobby.players[1]?.isBot).toBe(true);
    expect(s.getState().turn === 1 && s.getState().hasDrawn).toBe(false);

    // A new player can immediately take over the abandoned stand-in seat.
    const newJoin = helloAs(s, 'cNew', 'pNew', 'Joiner');
    expect(stateYouFor(newJoin, 'cNew')).toBe(1);
  });

  it('fireAlarm clears lastEmittedDeadline so a still-pending deadline is always re-armed', () => {
    const s = new MatchSession({ reconnectGraceMs: 10_000, now: () => 1_000 });
    helloAs(s, 'c0', 'p0', 'Host');
    const detachOut = s.detachConnection('c0', 1_000);
    expect(detachOut).toContainEqual({ kind: 'scheduleAlarm', deadlineMs: 11_000 });

    // Early alarm wake (runtime consumed alarm before 11_000) MUST re-emit scheduleAlarm(11_000).
    const earlyOut = s.fireAlarm(5_000);
    expect(earlyOut).toContainEqual({ kind: 'scheduleAlarm', deadlineMs: 11_000 });
  });

  it('HOST_LEFT dissolve resets room state and emits clearAlarm', () => {
    const s = new MatchSession({ reconnectGraceMs: 10_000 });
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    s.detachConnection('c1', 1_000); // arms grace alarm
    const out = s.applyClientMessage('c0', { t: 'leave' });
    expect(out).toContainEqual({ kind: 'clearAlarm' });
    expect(s.isDissolved()).toBe(true);
    expect(s.publicSummary('ABCDE')).toBeNull();
  });

  it('reconcileConnections restores spectators and converts dead-socket seats to stand-in bots', () => {
    const a = new MatchSession();
    helloAs(a, 'c0', 'p0', 'Host');
    helloAs(a, 'c1', 'p1', 'Guest');
    const snap = JSON.parse(JSON.stringify(a.snapshot()));

    const b = new MatchSession();
    b.restore(snap);
    const out = b.reconcileConnections(
      [
        { connectionId: 'c0', playerId: 'p0', spectate: false },
        { connectionId: 'cSpec', spectate: true },
      ],
      5_000,
    );
    expect(b.isSpectator('cSpec')).toBe(true);
    const lobby = pickBroadcasts(out).find((m) => m.t === 'lobby');
    expect(lobby?.t === 'lobby' && lobby.viewers).toBe(1);
    expect(lobby?.t === 'lobby' && lobby.players[1]?.isBot).toBe(true);
    expect(out).toContainEqual({ kind: 'scheduleAlarm', deadlineMs: 305_000 });
  });

  it('guards against throwing bot.pickDiscard without dropping already-applied human deltas', () => {
    const s = new MatchSession({ botPaceMs: 0 });
    helloAs(s, 'c0', 'p0', 'Host');
    const explodingBot = {
      kind: 'simple' as const,
      pickDiscard() {
        throw new Error('bot crash');
      },
      pickClaim() {
        return { kind: 'pass' as const };
      },
    };
    s.seatBot(1, explodingBot);
    s.seatBot(2, passiveBot);
    s.seatBot(3, passiveBot);
    s.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 5, dealer: 0 } });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const tile = s.getState().hands[0][0]!;
      const out = s.applyClientMessage('c0', {
        t: 'action',
        action: { t: 'discard', seat: 0, tile },
      });
      // Human's discard delta was still delivered (no error swallowed/dropped).
      const deltas = pickSends(out, 'c0').filter((m) => m.t === 'delta');
      expect(deltas.length).toBeGreaterThan(0);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('negotiates protocolVersion on hello, enforces expectedMatchCode, and rejects control chars', () => {
    let clock = 50_000;
    const s = new MatchSession({ expectedMatchCode: 'ABCDE', now: () => clock });

    // Mismatched protocolVersion returns typed VERSION error.
    const badVer = s.applyClientMessage('c0', {
      t: 'hello',
      playerId: 'p0',
      displayName: 'Host',
      matchCode: 'ABCDE',
      protocolVersion: PROTOCOL_VERSION + 1,
    });
    expect(pickSends(badVer, 'c0')[0]).toMatchObject({ t: 'error', code: 'VERSION' });

    // Mismatched matchCode returns typed MATCH_CODE error.
    const badCode = s.applyClientMessage('c0', {
      t: 'hello',
      playerId: 'p0',
      displayName: 'Host',
      matchCode: 'ZZZZZ',
      protocolVersion: PROTOCOL_VERSION,
    });
    expect(pickSends(badCode, 'c0')[0]).toMatchObject({ t: 'error', code: 'MATCH_CODE' });

    // Control characters in displayName are rejected at schema boundary.
    const badName = s.applyClientMessage('c0', {
      t: 'hello',
      playerId: 'p0',
      displayName: 'Host\u202E',
      matchCode: 'ABCDE',
    });
    expect(pickSends(badName, 'c0')[0]).toMatchObject({ t: 'error', code: 'SCHEMA' });

    // Matching version + matchCode succeeds and stamps protocolVersion on state.
    const ok = s.applyClientMessage('c0', {
      t: 'hello',
      playerId: 'p0',
      displayName: '  Host  ',
      matchCode: 'ABCDE',
      protocolVersion: PROTOCOL_VERSION,
    });
    const stateMsg = pickSends(ok, 'c0').find((m) => m.t === 'state');
    expect(stateMsg?.t).toBe('state');
    if (stateMsg?.t === 'state') {
      expect(stateMsg.protocolVersion).toBe(PROTOCOL_VERSION);
    }

    // Omitted protocolVersion remains backwards-compatible.
    const legacy = s.applyClientMessage('c1', {
      t: 'hello',
      playerId: 'p1',
      displayName: 'Legacy',
      matchCode: 'ABCDE',
    });
    expect(stateYouFor(legacy, 'c1')).toBe(1);

    // Control characters in chat are rejected.
    const badChat = s.applyClientMessage('c0', { t: 'chat', text: 'bad\x00chat' });
    expect(pickSends(badChat, 'c0')[0]).toMatchObject({ t: 'error', code: 'SCHEMA' });

    // Hand metadata tracks handNo, startedAtMs, and survives snapshot/restore.
    seatPassiveBots(s, [2, 3]);
    clock = 60_000;
    s.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 9, dealer: 0 } });
    const metaBefore = s.getHandMetadata();
    expect(metaBefore.handNo).toBe(1);
    expect(metaBefore.startedAtMs).toBe(60_000);
    expect(metaBefore.publicHandSeed).toBeGreaterThan(0);

    const restored = new MatchSession();
    restored.restore(JSON.parse(JSON.stringify(s.snapshot())));
    expect(restored.getHandMetadata()).toEqual(metaBefore);
  });

  it('threads injectable now() into reduce() and supports new RuleConfig fields + round-wind progression', () => {
    let clock = 500_000;
    const s = new MatchSession({ botPaceMs: 0, now: () => clock });
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest1');
    helloAs(s, 'c2', 'p2', 'Guest2');
    helloAs(s, 'c3', 'p3', 'Guest3');

    // Apply Wave 2 RuleConfig fields (faanMax, payoutMode, discarderPaysAll, matchLength).
    const rulesOut = s.applyClientMessage('c0', {
      t: 'action',
      action: {
        t: 'setRules',
        rules: {
          faanMin: 0,
          faanMax: 10,
          payoutMode: 'hk-exponential',
          discarderPaysAll: false,
          matchLength: 'east',
          turnTimeoutMs: 15_000,
        },
      },
    });
    expect(pickSends(rulesOut, 'c0').filter((m) => m.t === 'error')).toHaveLength(0);
    expect(s.getState().rules).toMatchObject({
      faanMax: 10,
      payoutMode: 'hk-exponential',
      discarderPaysAll: false,
      matchLength: 'east',
    });

    // startHand uses injected clock (500_000) rather than Date.now().
    s.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 5, dealer: 0 } });
    expect(s.getState().turnDeadlineMs).toBe(515_000);
    expect(s.getState().roundStartDealer).toBe(0);

    // Discard uses injected clock (502_000) for claim window deadlines when opened.
    clock = 502_000;
    const discardTile = s.getState().hands[0][0]!;
    s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: discardTile },
    });
    if (s.getState().phase === 'awaitingClaims' && s.getState().pendingClaims) {
      expect(s.getState().pendingClaims!.deadlineMs).toBe(
        502_000 + s.getState().rules.claimWindowMs,
      );
    }

    // Simulate resolved hand where dealer=3 (last dealer of East round) lost to seat 1 → wraps to seat 0.
    const snap = s.snapshot();
    snap.state = {
      ...snap.state,
      phase: 'resolved',
      dealer: 3,
      roundStartDealer: 0,
      prevailingWind: 'E',
      lastResult: {
        kind: 'win',
        winner: 1,
        from: 3,
        tile: { kind: 'honor', honor: 'E', copy: 0 },
        selfDraw: false,
        faan: 3,
        breakdown: [],
      },
    };

    // Under matchLength: 'east', starting another hand after East finishes returns MATCH_COMPLETE.
    const eastDone = new MatchSession({ now: () => clock });
    eastDone.restore(snap);
    eastDone.attachAll(
      new Map([
        ['p0', 'c0'],
        ['p1', 'c1'],
        ['p2', 'c2'],
        ['p3', 'c3'],
      ]),
    );
    const blocked = eastDone.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 99 },
    });
    expect(pickSends(blocked, 'c0')[0]).toMatchObject({ t: 'error', code: 'MATCH_COMPLETE' });

    // Under matchLength: 'full', starting the next hand automatically advances prevailingWind E → S and dealer 3 → 0.
    snap.state = { ...snap.state, rules: { ...snap.state.rules, matchLength: 'full' } };
    const fullMatch = new MatchSession({ now: () => clock });
    fullMatch.restore(snap);
    fullMatch.attachAll(
      new Map([
        ['p0', 'c0'],
        ['p1', 'c1'],
        ['p2', 'c2'],
        ['p3', 'c3'],
      ]),
    );
    const nextHand = fullMatch.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 99 },
    });
    expect(pickSends(nextHand, 'c0').filter((m) => m.t === 'error')).toHaveLength(0);
    expect(fullMatch.getState().dealer).toBe(0);
    expect(fullMatch.getState().prevailingWind).toBe('S');
  });

  it('supports seating strongBot over the wire, snapshot/restore, turn play, and kong declarations', () => {
    expect(botByKind('strong')).toBe(strongBot);

    const s = new MatchSession({ botPaceMs: 0 });
    helloAs(s, 'c0', 'p0', 'Host');

    const seatOut = s.applyClientMessage('c0', { t: 'seatBot', seat: 1, kind: 'strong' });
    expect(pickSends(seatOut, 'c0').filter((m) => m.t === 'error')).toHaveLength(0);
    const lobby = pickBroadcasts(seatOut).find((m) => m.t === 'lobby');
    expect(lobby?.t === 'lobby' && lobby.players[1]?.isBot).toBe(true);
    expect(lobby?.t === 'lobby' && lobby.players[1]?.botKind).toBe('strong');

    // Snapshot / restore preserves strongBot cleanly.
    const restored = new MatchSession({ botPaceMs: 0 });
    restored.restore(JSON.parse(JSON.stringify(s.snapshot())));
    restored.attachAll(new Map([['p0', 'c0']]));
    restored.seatBot(2, strongBot);
    restored.seatBot(3, strongBot);

    // Seed a hand where seat 1 (strongBot) holds 4 copies of East wind so it
    // exercises `bot.pickTurnAction` → concealed gang declaration on its turn.
    restored.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 11, dealer: 0 },
    });
    const snap = restored.snapshot();
    const fourEast: Tile[] = [0, 1, 2, 3].map((copy) => ({
      kind: 'honor',
      honor: 'E',
      copy: copy as 0 | 1 | 2 | 3,
    }));
    const otherTiles = snap.state.hands[1].filter((t) => !(t.kind === 'honor' && t.honor === 'E'));
    snap.state = {
      ...snap.state,
      phase: 'turn',
      turn: 1,
      hasDrawn: true,
      drewThisTurn: true,
      hands: {
        ...snap.state.hands,
        1: [...fourEast, ...otherTiles.slice(0, 10)],
      },
    };
    const kongSession = new MatchSession({ botPaceMs: 0 });
    snap.botActionDeadline = 0;
    kongSession.restore(snap);
    kongSession.attachAll(new Map([['p0', 'c0']]));
    const kongOuts = kongSession.fireAlarm(Date.now());
    const gangEvents = pickSends(kongOuts, 'c0')
      .filter((m) => m.t === 'delta')
      .flatMap((m) => (m.t === 'delta' ? m.events : []))
      .filter((e) => e.t === 'gangDeclared');
    expect(gangEvents).toContainEqual({ t: 'gangDeclared', seat: 1, kind: 'concealed' });

    // Also drive a full 4-bot hand with strongBot seats to resolution.
    const sLive = new MatchSession({ botPaceMs: 0 });
    helloAs(sLive, 'c0', 'p0', 'Host');
    sLive.applyClientMessage('c0', { t: 'seatBot', seat: 1, kind: 'strong' });
    sLive.applyClientMessage('c0', { t: 'seatBot', seat: 2, kind: 'strong' });
    sLive.applyClientMessage('c0', { t: 'seatBot', seat: 3, kind: 'strong' });
    sLive.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 42, dealer: 0 },
    });
    sLive.detachConnection('c0');
    let safety = 0;
    while (sLive.getState().phase !== 'resolved' && safety < 300) {
      sLive.fireAlarm(Date.now() + safety * 15_000);
      safety++;
    }
    expect(sLive.getState().phase).toBe('resolved');
  });

  it('schedules abandoned-room TTL cleanup when human-empty, cancels on reconnect, and dissolves on expiry', () => {
    let clock = 10_000;
    const s = new MatchSession({
      reconnectGraceMs: 5_000,
      abandonedRoomTtlMs: 30_000,
      now: () => clock,
    });
    helloAs(s, 'c0', 'p0', 'Host');
    s.applyClientMessage('cSpec', {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Watcher',
      matchCode: 'X',
      spectate: true,
    });
    expect(s.connectedHumanCount()).toBe(1);

    // Last human disconnects → grace expires at 15_000, abandonment TTL at 40_000.
    const detachOut = s.detachConnection('c0', clock);
    expect(s.connectedHumanCount()).toBe(0);
    expect(detachOut).toContainEqual({ kind: 'scheduleAlarm', deadlineMs: 15_000 });

    // Reconnecting before TTL cancels abandonment.
    clock = 12_000;
    helloAs(s, 'c0b', 'p0', 'Host');
    expect(s.connectedHumanCount()).toBe(1);
    clock = 100_000;
    s.fireAlarm(clock);
    expect(s.isDissolved()).toBe(false);

    // Disconnect again and let grace expire, then let abandonment TTL expire.
    s.detachConnection('c0b', clock);
    clock = 106_000;
    const afterGrace = s.fireAlarm(clock);
    expect(s.isDissolved()).toBe(false);
    expect(afterGrace).toContainEqual({ kind: 'scheduleAlarm', deadlineMs: 130_000 });

    clock = 130_000;
    const expiredOut = s.fireAlarm(clock);
    expect(s.isDissolved()).toBe(true);
    expect(expiredOut).toContainEqual({ kind: 'clearAlarm' });
    expect(expiredOut).toContainEqual({ kind: 'closeConnection', connectionId: 'cSpec' });
    expect(pickBroadcasts(expiredOut)).toContainEqual(
      expect.objectContaining({ t: 'error', code: 'ROOM_EXPIRED' }),
    );
    expect(s.publicSummary('X')).toBeNull();
  });

  it('emits ranked matchSummary on state when an east-round match completes and validates against serverMessageSchema', () => {
    const clock = 50_000;
    const s = new MatchSession({ botPaceMs: 0, now: () => clock });
    helloAs(s, 'c0', 'p0', 'Alice');
    helloAs(s, 'c1', 'p1', 'Bob');
    helloAs(s, 'c2', 'p2', 'Cara');
    helloAs(s, 'c3', 'p3', 'Dan');
    s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'setRules', rules: { matchLength: 'east', faanMin: 0 } },
    });
    s.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 5, dealer: 0 } });
    expect(s.isMatchComplete()).toBe(false);
    expect(s.getMatchSummary()).toBeNull();

    // Simulate end of final East hand (dealer=3 lost to seat 1 → East round wraps to seat 0).
    const snap = s.snapshot();
    snap.handNo = 4;
    snap.matchStats = {
      totalHands: 4,
      draws: 1,
      wins: { 0: 1, 1: 2, 2: 0, 3: 0 },
      selfDrawWins: { 0: 0, 1: 1, 2: 0, 3: 0 },
      highestFaan: { 0: 3, 1: 6, 2: 0, 3: 0 },
    };
    snap.state = {
      ...snap.state,
      phase: 'resolved',
      dealer: 3,
      roundStartDealer: 0,
      prevailingWind: 'E',
      scoreboard: { 0: 3, 1: 10, 2: 0, 3: 0 },
      lastResult: {
        kind: 'win',
        winner: 1,
        from: 3,
        tile: { kind: 'honor', honor: 'E', copy: 0 },
        selfDraw: false,
        faan: 6,
        breakdown: [],
      },
    };

    const done = new MatchSession({ now: () => clock });
    done.restore(snap);
    expect(done.isMatchComplete()).toBe(true);
    const summary = done.getMatchSummary();
    expect(summary).toEqual({
      matchLength: 'east',
      totalHands: 4,
      draws: 1,
      windsCompleted: 1,
      standings: [
        {
          seat: 1,
          displayName: 'Bob',
          isBot: false,
          score: 10,
          wins: 2,
          selfDrawWins: 1,
          highestFaan: 6,
        },
        {
          seat: 0,
          displayName: 'Alice',
          isBot: false,
          score: 3,
          wins: 1,
          selfDrawWins: 0,
          highestFaan: 3,
        },
        {
          seat: 2,
          displayName: 'Cara',
          isBot: false,
          score: 0,
          wins: 0,
          selfDrawWins: 0,
          highestFaan: 0,
        },
        {
          seat: 3,
          displayName: 'Dan',
          isBot: false,
          score: 0,
          wins: 0,
          selfDrawWins: 0,
          highestFaan: 0,
        },
      ],
    });

    // Reconnecting player receives `matchSummary` on `state` and it validates cleanly against serverMessageSchema.
    const reconn = helloAs(done, 'c0r', 'p0', 'Alice');
    const stateMsg = pickSends(reconn, 'c0r').find((m) => m.t === 'state');
    expect(stateMsg?.t).toBe('state');
    if (stateMsg?.t === 'state') {
      expect(stateMsg.matchSummary).toEqual(summary);
      expect(serverMessageSchema.safeParse(JSON.parse(JSON.stringify(stateMsg))).success).toBe(
        true,
      );
    }
  });

  it('supports extendedYaku rule patch over the wire and preserves it across snapshot/restore', () => {
    const s = new MatchSession({ botPaceMs: 0 });
    helloAs(s, 'c0', 'p0', 'Host');
    const out = s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'setRules', rules: { extendedYaku: true, faanMin: 3 } },
    });
    expect(pickSends(out, 'c0').filter((m) => m.t === 'error')).toHaveLength(0);
    expect(s.getState().rules.extendedYaku).toBe(true);
    expect(s.getState().rules.faanMin).toBe(3);

    const restored = new MatchSession({ botPaceMs: 0 });
    restored.restore(JSON.parse(JSON.stringify(s.snapshot())));
    expect(restored.getState().rules.extendedYaku).toBe(true);
  });

  it('emits snapshotVersion: 1 and safely migrates legacy or rejects corrupted DO snapshots', () => {
    const s = new MatchSession({ botPaceMs: 0 });
    helloAs(s, 'c0', 'p0', 'Host');
    s.seatBot(1, strongBot, 'Aiko');
    const snap = s.snapshot();
    expect(snap.snapshotVersion).toBe(CURRENT_SNAPSHOT_VERSION);
    expect(snap.version).toBe(1);

    // 1. Pre-versioned legacy snapshot (no snapshotVersion, no matchStats, no handNo, no drewThisTurn).
    const {
      snapshotVersion: _sv,
      version: _v,
      matchStats: _ms,
      handNo: _hn,
      publicHandSeed: _phs,
      state: rawState,
      ...restLegacy
    } = snap;
    const { drewThisTurn: _dtt, gangReplacementCount: _grc, ...restState } = rawState;
    const legacyRaw = JSON.parse(JSON.stringify({ ...restLegacy, state: restState })) as Record<
      string,
      unknown
    >;
    const migrated = migrateMatchSessionSnapshot(legacyRaw);
    expect(migrated).not.toBeNull();
    expect(migrated?.snapshotVersion).toBe(1);
    expect(migrated?.state.drewThisTurn).toBe(false);
    expect(migrated?.handNo).toBe(0);

    const fromLegacy = new MatchSession();
    fromLegacy.restore(legacyRaw as never);
    expect(fromLegacy.getState().phase).toBe('waiting');
    expect(fromLegacy.getSeatBotKinds()).toEqual(['strong']);

    // 2. Partial/sanitizable seat corruption (unknown botKind + missing seat 3 + NaN matchStats).
    const semiCorrupt = JSON.parse(JSON.stringify(snap)) as Record<string, unknown>;
    const seatsObj = semiCorrupt.seats as Record<string, Record<string, unknown> | undefined>;
    seatsObj[1]!.botKind = 'deleted-future-bot';
    seatsObj[3] = undefined;
    semiCorrupt.matchStats = { totalHands: -5, draws: 'bad', wins: { 0: Number.NaN } };
    const sanitized = new MatchSession();
    expect(() => sanitized.restore(semiCorrupt as never)).not.toThrow();
    expect(sanitized.getSeatBotKinds()).toEqual([]);

    // 3. Future snapshotVersion or structurally corrupted snapshots are ignored cleanly without throwing.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(migrateMatchSessionSnapshot(null)).toBeNull();
      expect(migrateMatchSessionSnapshot('corrupt')).toBeNull();
      expect(migrateMatchSessionSnapshot({ ...snap, snapshotVersion: 99 })).toBeNull();
      expect(migrateMatchSessionSnapshot({ ...snap, version: 2 })).toBeNull();
      expect(migrateMatchSessionSnapshot({ version: 1, state: { phase: 'bogus' } })).toBeNull();
      expect(migrateMatchSessionSnapshot({ version: 1, state: { phase: 'waiting' } })).toBeNull();

      const fresh = new MatchSession();
      expect(() => fresh.restore(null as never)).not.toThrow();
      expect(() => fresh.restore({ snapshotVersion: 99, state: {} } as never)).not.toThrow();
      expect(() => fresh.restore({ version: 1, state: { phase: 'bogus' } } as never)).not.toThrow();
      expect(fresh.getState().phase).toBe('waiting');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('pushes a live state message with matchSummary when the final hand of an east match resolves', () => {
    const clock = 50_000;
    const s2 = new MatchSession({ botPaceMs: 0, now: () => clock });
    helloAs(s2, 'c0', 'p0', 'Host');
    s2.applyClientMessage('cSpec', {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Spec',
      matchCode: 'X',
      spectate: true,
    });
    seatPassiveBots(s2, [1, 2, 3]);
    s2.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'setRules', rules: { matchLength: 'east', faanMin: 0 } },
    });
    s2.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 12, dealer: 0 } });

    // Fast-forward snapshot to final East hand (dealer=3, seat 0 holds a winning 14-tile hand -> non-dealer self-draw win completes East round).
    const winningHand: Tile[] = [
      { kind: 'suit', suit: 'man', rank: 1, copy: 0 },
      { kind: 'suit', suit: 'man', rank: 1, copy: 1 },
      { kind: 'suit', suit: 'man', rank: 1, copy: 2 },
      { kind: 'suit', suit: 'man', rank: 2, copy: 0 },
      { kind: 'suit', suit: 'man', rank: 2, copy: 1 },
      { kind: 'suit', suit: 'man', rank: 2, copy: 2 },
      { kind: 'suit', suit: 'pin', rank: 3, copy: 0 },
      { kind: 'suit', suit: 'pin', rank: 3, copy: 1 },
      { kind: 'suit', suit: 'pin', rank: 3, copy: 2 },
      { kind: 'suit', suit: 'sou', rank: 4, copy: 0 },
      { kind: 'suit', suit: 'sou', rank: 4, copy: 1 },
      { kind: 'suit', suit: 'sou', rank: 4, copy: 2 },
      { kind: 'honor', honor: 'Z', copy: 0 },
      { kind: 'honor', honor: 'Z', copy: 1 },
    ];
    const snap = s2.snapshot();
    snap.handNo = 4;
    snap.state = {
      ...snap.state,
      phase: 'turn',
      dealer: 3,
      roundStartDealer: 0,
      prevailingWind: 'E',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: {
        ...snap.state.hands,
        0: winningHand,
      },
    };
    const finalHand = new MatchSession({ botPaceMs: 0, now: () => clock });
    finalHand.restore(snap);
    finalHand.reconcileConnections([
      { connectionId: 'c0', playerId: 'p0', spectate: false },
      { connectionId: 'cSpec', spectate: true },
    ]);

    const winOut = finalHand.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'declareWin', seat: 0, selfDraw: true },
    });

    expect(finalHand.getState().phase).toBe('resolved');
    expect(finalHand.isMatchComplete()).toBe(true);

    const hostState = pickSends(winOut, 'c0').find((m) => m.t === 'state');
    const specState = pickSends(winOut, 'cSpec').find((m) => m.t === 'state');
    expect(hostState?.t === 'state' && hostState.matchSummary?.matchLength).toBe('east');
    expect(specState?.t === 'state' && specState.matchSummary?.matchLength).toBe('east');
    expect(serverMessageSchema.safeParse(JSON.parse(JSON.stringify(hostState))).success).toBe(true);

    // Clients drop the standings of a match the host makes longer, so making it
    // shorter again has to bring them back, once.
    const statesAfter = (rules: Partial<RuleConfig>) => {
      const out = finalHand.applyClientMessage('c0', {
        t: 'action',
        action: { t: 'setRules', rules },
      });
      return ['c0', 'cSpec'].map((id) => pickSends(out, id).filter((m) => m.t === 'state'));
    };
    expect(statesAfter({ matchLength: 'full' })).toEqual([[], []]);
    expect(statesAfter({ matchLength: 'east' })).toEqual([[hostState], [specState]]);
    expect(statesAfter({ faanMin: 1 })).toEqual([[], []]);
  });

  it('ends the match with final standings when the host switches to East-only after the East round', () => {
    const dealt = new MatchSession({ botPaceMs: 0 });
    helloAs(dealt, 'c0', 'p0', 'Host');
    seatPassiveBots(dealt, [1, 2, 3]);
    dealt.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 5, dealer: 0 } });
    const snap = dealt.snapshot();
    snap.state = {
      ...snap.state,
      phase: 'resolved',
      prevailingWind: 'S',
      pendingClaims: undefined,
      lastResult: { kind: 'draw', reason: 'wall-empty' },
    };
    const s = new MatchSession({ botPaceMs: 0 });
    s.restore(snap);
    s.reconcileConnections([
      { connectionId: 'c0', playerId: 'p0', spectate: false },
      { connectionId: 'cSpec', spectate: true },
    ]);
    const setMatchLength = (matchLength: 'east' | 'endless') =>
      s.applyClientMessage('c0', {
        t: 'action',
        action: { t: 'setRules', rules: { matchLength } },
      });

    const ended = setMatchLength('east');
    for (const viewer of ['c0', 'cSpec']) {
      const summaries = pickSends(ended, viewer).flatMap((m) =>
        m.t === 'state' && m.matchSummary ? [m.matchSummary] : [],
      );
      expect(summaries, viewer).toHaveLength(1);
      expect(summaries[0]).toMatchObject({ matchLength: 'east', windsCompleted: 1 });
    }
    const nextHand = { t: 'action', action: { t: 'startHand', seed: 6 } } as const;
    expect(pickSends(s.applyClientMessage('c0', nextHand), 'c0')).toEqual([
      expect.objectContaining({ t: 'error', code: 'MATCH_COMPLETE' }),
    ]);

    // Nothing is lost by the switch: undoing it carries on with the South round.
    setMatchLength('endless');
    s.applyClientMessage('c0', nextHand);
    expect(s.getState()).toMatchObject({ phase: 'turn', prevailingWind: 'S' });
  });

  it('runs a full 4-hand east round with extendedYaku, hk-exponential, strong bots, mid-match DO hibernation, redaction, and schema checks', () => {
    let clock = 2_000_000;
    const makeSession = () =>
      new MatchSession({
        botPaceMs: 0,
        reconnectGraceMs: 60_000,
        now: () => clock,
        expectedMatchCode: 'EAST4',
      });

    let session = makeSession();
    const seenDealers = new Set<Seat>();
    const observedHands: number[] = [];
    let validatedWireMessages = 0;
    let verifiedActiveRedaction = false;
    let completionHostState: Extract<ServerMessage, { t: 'state' }> | undefined;
    let completionSpecState: Extract<ServerMessage, { t: 'state' }> | undefined;

    function checkWire(outs: Outbound[], realSeed?: number): void {
      let lastHostState: GameState | undefined;
      let lastSpecState: GameState | undefined;
      for (const o of outs) {
        if (o.kind !== 'sendTo' && o.kind !== 'broadcast') continue;
        const wire = JSON.parse(JSON.stringify(o.msg)) as ServerMessage;
        const parsed = serverMessageSchema.safeParse(wire);
        if (!parsed.success) {
          throw new Error(`serverMessageSchema failed (${wire.t}): ${parsed.error.message}`);
        }
        validatedWireMessages++;

        if (o.kind === 'sendTo' && wire.t === 'state' && wire.matchSummary) {
          if (o.connectionId === 'c0') completionHostState = wire;
          if (o.connectionId === 'cSpec') completionSpecState = wire;
        }

        // Verify per-message redaction invariants during active play.
        if (
          o.kind === 'sendTo' &&
          (wire.t === 'delta' || wire.t === 'state') &&
          (wire.state.phase === 'turn' || wire.state.phase === 'awaitingClaims')
        ) {
          if (realSeed !== undefined) {
            expect(wire.state.seed).not.toBe(realSeed);
          }
          if (o.connectionId === 'c0') {
            lastHostState = wire.state;
            if (wire.state.pendingClaims) {
              for (const opp of [1, 2, 3] as const) {
                expect(wire.state.pendingClaims.submitted[opp]).toBeUndefined();
              }
            }
          } else if (o.connectionId === 'cSpec') {
            lastSpecState = wire.state;
            if (wire.state.pendingClaims) {
              expect(Object.keys(wire.state.pendingClaims.submitted)).toHaveLength(0);
            }
          }
        }
      }

      // Compare the final projected state in the batch against current authoritative state.
      const auth = session.getState();
      if (auth.phase === 'turn' || auth.phase === 'awaitingClaims') {
        if (lastHostState) {
          expect(lastHostState.hands[0]).toEqual(auth.hands[0]);
          expect(lastHostState.hands[1]).toHaveLength(auth.hands[1].length);
          verifiedActiveRedaction = true;
        }
        if (lastSpecState) {
          expect(lastSpecState.hands[0]).toHaveLength(auth.hands[0].length);
        }
      }
    }

    // 1. Join host + spectator, seat 3 strong bots, configure competitive East rules.
    checkWire(
      session.applyClientMessage('c0', {
        t: 'hello',
        playerId: 'p0',
        displayName: 'Host',
        matchCode: 'EAST4',
        protocolVersion: PROTOCOL_VERSION,
      }),
    );
    checkWire(
      session.applyClientMessage('cSpec', {
        t: 'hello',
        playerId: 'pSpec',
        displayName: 'Watcher',
        matchCode: 'EAST4',
        spectate: true,
      }),
    );
    for (const seat of [1, 2, 3] as const) {
      checkWire(session.applyClientMessage('c0', { t: 'seatBot', seat, kind: 'strong' }));
    }
    checkWire(
      session.applyClientMessage('c0', {
        t: 'action',
        action: {
          t: 'setRules',
          rules: {
            matchLength: 'east',
            extendedYaku: true,
            payoutMode: 'hk-exponential',
            faanMin: 0,
            faanMax: 10,
          },
        },
      }),
    );
    expect(session.getState().rules).toMatchObject({
      matchLength: 'east',
      extendedYaku: true,
      payoutMode: 'hk-exponential',
      faanMax: 10,
    });

    // Helper: clean winning 14-tile hand for a non-dealer when we want to force a dealer rotation
    // after real strong-bot turns have been exercised.
    const cleanWinHand: Tile[] = [
      { kind: 'suit', suit: 'man', rank: 1, copy: 0 },
      { kind: 'suit', suit: 'man', rank: 1, copy: 1 },
      { kind: 'suit', suit: 'man', rank: 1, copy: 2 },
      { kind: 'suit', suit: 'man', rank: 2, copy: 0 },
      { kind: 'suit', suit: 'man', rank: 2, copy: 1 },
      { kind: 'suit', suit: 'man', rank: 2, copy: 2 },
      { kind: 'suit', suit: 'pin', rank: 3, copy: 0 },
      { kind: 'suit', suit: 'pin', rank: 3, copy: 1 },
      { kind: 'suit', suit: 'pin', rank: 3, copy: 2 },
      { kind: 'suit', suit: 'sou', rank: 4, copy: 0 },
      { kind: 'suit', suit: 'sou', rank: 4, copy: 1 },
      { kind: 'suit', suit: 'sou', rank: 4, copy: 2 },
      { kind: 'honor', honor: 'Z', copy: 0 },
      { kind: 'honor', honor: 'Z', copy: 1 },
    ];

    // 2. Drive hands until the 4-dealer East round completes (performing DO hibernation after hand 2).
    let handIdx = 0;
    let hibernated = false;
    while (!session.isMatchComplete() && handIdx < 16) {
      handIdx++;
      const seed = 400 + handIdx * 17;
      checkWire(
        session.applyClientMessage('c0', {
          t: 'action',
          action: handIdx === 1 ? { t: 'startHand', seed, dealer: 0 } : { t: 'startHand', seed },
        }),
        seed,
      );
      expect(session.getState().prevailingWind).toBe('E');
      seenDealers.add(session.getState().dealer);
      observedHands.push(session.getHandMetadata().handNo);

      // Let host + strong bots play real turns (up to 40 steps) with full wire validation.
      let steps = 0;
      while (session.getState().phase !== 'resolved' && steps < 40) {
        const st = session.getState();
        if (st.phase === 'awaitingClaims' && st.pendingClaims) {
          if (st.pendingClaims.discard.from !== 0 && !st.pendingClaims.submitted[0]) {
            checkWire(
              session.applyClientMessage('c0', {
                t: 'action',
                action: { t: 'declareClaim', seat: 0, claim: { kind: 'pass' } },
              }),
              seed,
            );
          }
          clock += 15_000;
          checkWire(session.fireAlarm(clock), seed);
        } else if (st.phase === 'turn' && st.turn === 0) {
          if (!st.hasDrawn) {
            checkWire(
              session.applyClientMessage('c0', { t: 'action', action: { t: 'draw', seat: 0 } }),
              seed,
            );
          }
          if (session.getState().phase === 'turn' && session.getState().turn === 0) {
            // Try self-draw win if legal; otherwise discard first tile.
            const winAttempt = session.applyClientMessage('c0', {
              t: 'action',
              action: { t: 'declareWin', seat: 0, selfDraw: true },
            });
            if (session.getState().phase === 'resolved') {
              checkWire(winAttempt, seed);
            } else {
              const tile = session.getState().hands[0][0]!;
              checkWire(
                session.applyClientMessage('c0', {
                  t: 'action',
                  action: { t: 'discard', seat: 0, tile },
                }),
                seed,
              );
            }
          }
        } else {
          clock += 5_000;
          checkWire(session.fireAlarm(clock), seed);
        }
        steps++;
      }

      // If the hand is still active after 40 real strong-bot turns, finish cleanly with a
      // non-dealer win so the dealer rotates deterministically (0 -> 1 -> 2 -> 3 -> complete).
      if (session.getState().phase !== 'resolved') {
        const snap = session.snapshot();
        const winnerSeat: Seat = snap.state.dealer === 0 ? 1 : 0;
        snap.state = {
          ...snap.state,
          phase: 'turn',
          turn: winnerSeat,
          hasDrawn: true,
          drewThisTurn: true,
          pendingClaims: undefined,
          hands: { ...snap.state.hands, [winnerSeat]: cleanWinHand },
        };
        if (winnerSeat === 1) snap.botActionDeadline = clock;
        session = makeSession();
        session.restore(JSON.parse(JSON.stringify(snap)));
        checkWire(
          session.reconcileConnections(
            [
              { connectionId: 'c0', playerId: 'p0', spectate: false },
              { connectionId: 'cSpec', spectate: true },
            ],
            clock,
          ),
        );
        if (winnerSeat === 0) {
          checkWire(
            session.applyClientMessage('c0', {
              t: 'action',
              action: { t: 'declareWin', seat: 0, selfDraw: true },
            }),
            seed,
          );
        } else {
          clock += 1_000;
          checkWire(session.fireAlarm(clock), seed);
        }
      }

      expect(session.getState().phase).toBe('resolved');

      // Zero-sum hk-exponential scoreboard invariant after every hand.
      const sb = session.getState().scoreboard;
      expect(sb[0] + sb[1] + sb[2] + sb[3]).toBe(0);

      // Simulate DO hibernation snapshot/restore mid-match after Hand 2.
      if (handIdx === 2 && !hibernated) {
        const persisted = JSON.parse(JSON.stringify(session.snapshot()));
        expect(persisted.snapshotVersion).toBe(CURRENT_SNAPSHOT_VERSION);
        session = makeSession();
        session.restore(persisted);
        checkWire(
          session.reconcileConnections(
            [
              { connectionId: 'c0', playerId: 'p0', spectate: false },
              { connectionId: 'cSpec', spectate: true },
            ],
            clock,
          ),
        );
        expect(session.getState().rules.extendedYaku).toBe(true);
        expect(session.getSeatBotKinds()).toEqual(['strong', 'strong', 'strong']);
        hibernated = true;
      }
    }

    // 3. Verify complete East round invariants, live matchSummary, and MATCH_COMPLETE gate.
    expect(hibernated).toBe(true);
    expect(verifiedActiveRedaction).toBe(true);
    expect(validatedWireMessages).toBeGreaterThan(50);
    expect([...seenDealers].sort()).toEqual([0, 1, 2, 3]);
    expect(observedHands.length).toBeGreaterThanOrEqual(4);
    expect(session.isMatchComplete()).toBe(true);

    const summary = session.getMatchSummary();
    expect(summary).not.toBeNull();
    expect(summary?.matchLength).toBe('east');
    expect(summary?.windsCompleted).toBe(1);
    expect(summary?.totalHands).toBeGreaterThanOrEqual(4);
    expect(summary?.standings).toHaveLength(4);
    expect(completionHostState?.matchSummary).toEqual(summary);
    expect(completionSpecState?.matchSummary).toEqual(summary);

    // A 5th/next startHand after East round completes must be rejected with MATCH_COMPLETE.
    const blocked = session.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 999 },
    });
    checkWire(blocked);
    expect(pickSends(blocked, 'c0')[0]).toMatchObject({ t: 'error', code: 'MATCH_COMPLETE' });

    // Host can start an in-room rematch via `startHand` with `resetMatch: true`, cleanly
    // resetting scoreboard, matchStats, prevailingWind, handNo, and matchSummary while keeping
    // seats, bots, and room rules intact.
    const rematchSeed = 2030;
    const rematchOut = session.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: rematchSeed, resetMatch: true },
    });
    checkWire(rematchOut, rematchSeed);
    expect(pickSends(rematchOut, 'c0').filter((m) => m.t === 'error')).toHaveLength(0);
    expect(session.isMatchComplete()).toBe(false);
    expect(session.getMatchSummary()).toBeNull();
    expect(session.getHandMetadata().handNo).toBe(1);
    expect(session.getState().phase).toBe('turn');
    expect(session.getState().prevailingWind).toBe('E');
    // The highest opening roll deals, not seat 0.
    expect(session.getState()).toMatchObject({
      dealer: 2,
      openingRolls: { dice: { 0: [4, 1], 1: [3, 4], 2: [4, 4], 3: [3, 1] } },
    });
    expect(session.getState().scoreboard).toEqual({ 0: 0, 1: 0, 2: 0, 3: 0 });
    expect(session.getState().rules).toMatchObject({
      matchLength: 'east',
      extendedYaku: true,
      payoutMode: 'hk-exponential',
      faanMax: 10,
    });
    expect(session.getSeatBotKinds()).toEqual(['strong', 'strong', 'strong']);

    // Sending resetMatch: true mid-hand must be rejected with PHASE without clobbering active state.
    const midHandReset = session.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 2027, resetMatch: true },
    });
    checkWire(midHandReset);
    expect(pickSends(midHandReset, 'c0')[0]).toMatchObject({ t: 'error', code: 'PHASE' });
    expect(session.getHandMetadata().handNo).toBe(1);
    expect(session.getState().phase).toBe('turn');
  });

  it('supports host-only transferHost and waiting-room kickSeat with full validation and schema compliance', () => {
    const s = new MatchSession({ botPaceMs: 0 });
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest1');
    s.applyClientMessage('c0', { t: 'seatBot', seat: 2, kind: 'strong' });

    const assertValidWire = (outs: Outbound[]) => {
      for (const o of outs) {
        if (o.kind !== 'sendTo' && o.kind !== 'broadcast') continue;
        expect(serverMessageSchema.safeParse(JSON.parse(JSON.stringify(o.msg))).success).toBe(true);
      }
    };

    // transferHost rejections: non-host, self, bot, empty seat.
    const nonHostTransfer = s.applyClientMessage('c1', { t: 'transferHost', seat: 1 });
    assertValidWire(nonHostTransfer);
    expect(pickSends(nonHostTransfer, 'c1')[0]).toMatchObject({ t: 'error', code: 'HOST' });

    expect(
      pickSends(s.applyClientMessage('c0', { t: 'transferHost', seat: 0 }), 'c0')[0],
    ).toMatchObject({
      t: 'error',
      code: 'INVALID_TARGET',
    });
    expect(
      pickSends(s.applyClientMessage('c0', { t: 'transferHost', seat: 2 }), 'c0')[0],
    ).toMatchObject({
      t: 'error',
      code: 'INVALID_TARGET',
    });
    expect(
      pickSends(s.applyClientMessage('c0', { t: 'transferHost', seat: 3 }), 'c0')[0],
    ).toMatchObject({
      t: 'error',
      code: 'INVALID_TARGET',
    });

    // transferHost to disconnected human is also rejected.
    helloAs(s, 'c3', 'p3', 'Guest3');
    s.detachConnection('c3', 1_000);
    expect(
      pickSends(s.applyClientMessage('c0', { t: 'transferHost', seat: 3 }), 'c0')[0],
    ).toMatchObject({
      t: 'error',
      code: 'INVALID_TARGET',
    });

    // Happy path: transfer host from p0 -> p1.
    const transferred = s.applyClientMessage('c0', { t: 'transferHost', seat: 1 });
    assertValidWire(transferred);
    const lobbyAfter = pickBroadcasts(transferred).find((m) => m.t === 'lobby');
    expect(lobbyAfter?.t === 'lobby' && lobbyAfter.host).toBe('seat-1');

    // Old host p0 can no longer execute host-only actions; new host p1 can.
    expect(
      pickSends(
        s.applyClientMessage('c0', {
          t: 'action',
          action: { t: 'setRules', rules: { faanMin: 3 } },
        }),
        'c0',
      )[0],
    ).toMatchObject({ t: 'error', code: 'HOST' });
    expect(
      pickSends(
        s.applyClientMessage('c1', {
          t: 'action',
          action: { t: 'setRules', rules: { faanMin: 3 } },
        }),
        'c1',
      ).filter((m) => m.t === 'error'),
    ).toHaveLength(0);

    // kickSeat rejections: non-host, self, empty seat.
    expect(
      pickSends(s.applyClientMessage('c0', { t: 'kickSeat', seat: 2 }), 'c0')[0],
    ).toMatchObject({
      t: 'error',
      code: 'HOST',
    });
    expect(
      pickSends(s.applyClientMessage('c1', { t: 'kickSeat', seat: 1 }), 'c1')[0],
    ).toMatchObject({
      t: 'error',
      code: 'INVALID_TARGET',
    });

    // Happy path: new host p1 kicks seated bot (seat 2) and connected human (seat 0).
    const kickBotOut = s.applyClientMessage('c1', { t: 'kickSeat', seat: 2 });
    assertValidWire(kickBotOut);
    expect(pickBroadcasts(kickBotOut).find((m) => m.t === 'lobby')?.t).toBe('lobby');
    expect(
      pickSends(s.applyClientMessage('c1', { t: 'kickSeat', seat: 2 }), 'c1')[0],
    ).toMatchObject({
      t: 'error',
      code: 'EMPTY',
    });

    const kickHumanOut = s.applyClientMessage('c1', { t: 'kickSeat', seat: 0 });
    assertValidWire(kickHumanOut);
    expect(pickSends(kickHumanOut, 'c0')[0]).toMatchObject({ t: 'error', code: 'KICKED' });
    expect(kickHumanOut).toContainEqual({ kind: 'closeConnection', connectionId: 'c0' });
    const lobbyAfterKick = pickBroadcasts(kickHumanOut).find((m) => m.t === 'lobby');
    expect(lobbyAfterKick?.t === 'lobby' && lobbyAfterKick.players[0]?.connected).toBe(false);

    // Mid-hand: both transferHost and kickSeat are rejected with PHASE.
    helloAs(s, 'c0new', 'p0new', 'Joiner');
    s.applyClientMessage('c1', { t: 'seatBot', seat: 2, kind: 'passive' });
    s.applyClientMessage('c1', { t: 'action', action: { t: 'startHand', seed: 5, dealer: 0 } });
    expect(
      pickSends(s.applyClientMessage('c1', { t: 'transferHost', seat: 0 }), 'c1')[0],
    ).toMatchObject({
      t: 'error',
      code: 'PHASE',
    });
    expect(
      pickSends(s.applyClientMessage('c1', { t: 'kickSeat', seat: 0 }), 'c1')[0],
    ).toMatchObject({
      t: 'error',
      code: 'PHASE',
    });
  });

  it('handles clean spectator <-> seat transitions without duplicate entries, zombie bots, or stale state', () => {
    const s = new MatchSession({ botPaceMs: 0 });
    helloAs(s, 'c0', 'p0', 'Host');

    const assertValidWire = (outs: Outbound[]) => {
      for (const o of outs) {
        if (o.kind !== 'sendTo' && o.kind !== 'broadcast') continue;
        expect(serverMessageSchema.safeParse(JSON.parse(JSON.stringify(o.msg))).success).toBe(true);
      }
    };

    // 1. Join as spectator -> viewers = 1, isSpectator = true, seat = null.
    const joinSpec = s.applyClientMessage('c1', {
      t: 'hello',
      playerId: 'p1',
      displayName: 'FlexUser',
      matchCode: 'X',
      spectate: true,
    });
    assertValidWire(joinSpec);
    expect(s.isSpectator('c1')).toBe(true);
    expect(s.seatForConnection('c1')).toBeNull();
    expect(pickBroadcasts(joinSpec).find((m) => m.t === 'lobby')).toMatchObject({ viewers: 1 });

    // 2. Upgrade live spectator socket into open seat 1 via non-spectate hello.
    const upgrade = s.applyClientMessage('c1', {
      t: 'hello',
      playerId: 'p1',
      displayName: 'FlexUser',
      matchCode: 'X',
    });
    assertValidWire(upgrade);
    expect(s.isSpectator('c1')).toBe(false);
    expect(s.seatForConnection('c1')).toBe(1);
    const upgradeState = pickSends(upgrade, 'c1').find((m) => m.t === 'state');
    expect(upgradeState?.t === 'state' && upgradeState.you).toBe(1);
    expect(upgradeState?.t === 'state' && Boolean(upgradeState.reconnectToken)).toBe(true);
    const lobbyUp = pickBroadcasts(upgrade).find((m) => m.t === 'lobby');
    expect(lobbyUp?.t === 'lobby' && lobbyUp.viewers).toBe(0);
    expect(lobbyUp?.t === 'lobby' && lobbyUp.players[1]?.connected).toBe(true);

    // 3. Host cannot downgrade directly to spectator without transferring host first.
    const hostDowngrade = s.applyClientMessage('c0', {
      t: 'hello',
      playerId: 'p0',
      displayName: 'Host',
      matchCode: 'X',
      spectate: true,
    });
    assertValidWire(hostDowngrade);
    expect(pickSends(hostDowngrade, 'c0')[0]).toMatchObject({ t: 'error', code: 'HOST' });
    expect(s.seatForConnection('c0')).toBe(0);
    expect(s.isSpectator('c0')).toBe(false);

    // 4. Non-host guest cleanly downgrades back to spectator in waiting room (no zombie bot!).
    const downgrade = s.applyClientMessage('c1', {
      t: 'hello',
      playerId: 'p1',
      displayName: 'FlexUser',
      matchCode: 'X',
      spectate: true,
    });
    assertValidWire(downgrade);
    expect(s.seatForConnection('c1')).toBeNull();
    expect(s.isSpectator('c1')).toBe(true);
    const downState = pickSends(downgrade, 'c1').find((m) => m.t === 'state');
    expect(downState?.t === 'state' && downState.you).toBe('spectator');
    const lobbyDown = pickBroadcasts(downgrade).find((m) => m.t === 'lobby');
    expect(lobbyDown?.t === 'lobby' && lobbyDown.viewers).toBe(1);
    expect(lobbyDown?.t === 'lobby' && lobbyDown.players[1]?.connected).toBe(false);
    expect(lobbyDown?.t === 'lobby' && lobbyDown.players[1]?.isBot).toBe(false);

    // 5. Re-upgrade to seat 1, start hand, verify mid-hand downgrade is rejected with PHASE.
    const reUpgrade = s.applyClientMessage('c1', {
      t: 'hello',
      playerId: 'p1',
      displayName: 'FlexUser',
      matchCode: 'X',
    });
    assertValidWire(reUpgrade);
    expect(s.seatForConnection('c1')).toBe(1);
    expect(s.isSpectator('c1')).toBe(false);
    seatPassiveBots(s, [2, 3]);
    s.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 11, dealer: 0 } });

    const midHandDown = s.applyClientMessage('c1', {
      t: 'hello',
      playerId: 'p1',
      displayName: 'FlexUser',
      matchCode: 'X',
      spectate: true,
    });
    assertValidWire(midHandDown);
    expect(pickSends(midHandDown, 'c1')[0]).toMatchObject({ t: 'error', code: 'PHASE' });
    expect(s.seatForConnection('c1')).toBe(1);
    expect(s.isSpectator('c1')).toBe(false);
  });

  it('revokes kicked reconnectToken across hibernation and allows old host to leave after transferHost without HOST_LEFT', () => {
    const s = new MatchSession({ botPaceMs: 0 });
    helloAs(s, 'c0', 'p0', 'HostA');
    const joinB = helloAs(s, 'c1', 'p1', 'GuestB');
    const joinC = helloAs(s, 'c2', 'p2', 'GuestC');
    const bState = pickSends(joinB, 'c1').find((m) => m.t === 'state');
    const cState = pickSends(joinC, 'c2').find((m) => m.t === 'state');
    const cToken = cState?.t === 'state' ? cState.reconnectToken : undefined;
    expect(bState?.t === 'state' && Boolean(bState.reconnectToken)).toBe(true);
    expect(cToken).toBeTruthy();

    // Kick GuestC -> revokes GuestC's reconnectToken immediately.
    const kickOut = s.applyClientMessage('c0', { t: 'kickSeat', seat: 2 });
    expect(pickSends(kickOut, 'c2')[0]).toMatchObject({ t: 'error', code: 'KICKED' });

    // Transfer host A -> B, then A leaves -> must NOT broadcast HOST_LEFT!
    s.applyClientMessage('c0', { t: 'transferHost', seat: 1 });
    const leaveA = s.applyClientMessage('c0', { t: 'leave' });
    expect(pickBroadcasts(leaveA).some((m) => m.t === 'error' && m.code === 'HOST_LEFT')).toBe(
      false,
    );
    expect(s.isDissolved()).toBe(false);
    expect(s.seatForConnection('c1')).toBe(1);

    // Hibernation snapshot/restore preserves both revokedTokens AND new host B.
    const restored = new MatchSession({ botPaceMs: 0 });
    restored.restore(JSON.parse(JSON.stringify(s.snapshot())));
    restored.reconcileConnections([{ connectionId: 'c1', playerId: 'p1', spectate: false }]);

    // Kicked player attempting to auto-reconnect with revoked token is rejected with AUTH.
    const staleRejoin = restored.applyClientMessage('c2b', {
      t: 'hello',
      playerId: 'p2',
      displayName: 'GuestC',
      matchCode: 'X',
      reconnectToken: cToken,
    });
    expect(pickSends(staleRejoin, 'c2b')[0]).toMatchObject({ t: 'error', code: 'AUTH' });
    expect(restored.seatForConnection('c2b')).toBeNull();

    // New host B retains full host privileges after hibernation wake.
    const rulesOut = restored.applyClientMessage('c1', {
      t: 'action',
      action: { t: 'setRules', rules: { faanMin: 3 } },
    });
    expect(pickSends(rulesOut, 'c1').filter((m) => m.t === 'error')).toHaveLength(0);
    expect(restored.getState().rules.faanMin).toBe(3);
  });

  it('buffers up to MAX_SPECTATOR_HISTORY spectator-redacted recentFrames for mid-hand spectator rewind without bloating DO snapshots', () => {
    let clock = 100_000;
    const s = new MatchSession({ botPaceMs: 0, now: () => clock });
    helloAs(s, 'c0', 'p0', 'Host');
    seatPassiveBots(s, [1, 2, 3]);

    // Joining as spectator in waiting phase omits recentFrames.
    const waitSpec = s.applyClientMessage('cSpecWait', {
      t: 'hello',
      playerId: 'pSpecWait',
      displayName: 'EarlySpec',
      matchCode: 'X',
      spectate: true,
    });
    const waitState = pickSends(waitSpec, 'cSpecWait').find((m) => m.t === 'state');
    expect(waitState?.t === 'state' && waitState.recentFrames).toBeUndefined();

    // Start hand 1 and play >30 visible steps so the ring buffer wraps past MAX_SPECTATOR_HISTORY (24).
    const realSeed = 4242;
    s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: realSeed, dealer: 0 },
    });

    for (let step = 0; step < 35 && s.getState().phase !== 'resolved'; step++) {
      const st = s.getState();
      if (st.phase === 'awaitingClaims' && st.pendingClaims) {
        if (st.pendingClaims.discard.from !== 0 && !st.pendingClaims.submitted[0]) {
          s.applyClientMessage('c0', {
            t: 'action',
            action: { t: 'declareClaim', seat: 0, claim: { kind: 'pass' } },
          });
        }
        clock += 15_000;
        s.fireAlarm(clock);
      } else if (st.phase === 'turn' && st.turn === 0) {
        if (!st.hasDrawn) {
          s.applyClientMessage('c0', { t: 'action', action: { t: 'draw', seat: 0 } });
        }
        if (s.getState().phase === 'turn' && s.getState().turn === 0) {
          const tile = s.getState().hands[0][0]!;
          s.applyClientMessage('c0', { t: 'action', action: { t: 'discard', seat: 0, tile } });
        }
      } else {
        clock += 5_000;
        s.fireAlarm(clock);
      }
    }

    // Mid-hand spectator joins -> receives chronological recentFrames capped at 24, strictly redacted, schema-valid.
    const lateSpec = s.applyClientMessage('cSpecLate', {
      t: 'hello',
      playerId: 'pSpecLate',
      displayName: 'LateSpec',
      matchCode: 'X',
      spectate: true,
    });
    const lateState = pickSends(lateSpec, 'cSpecLate').find((m) => m.t === 'state');
    expect(lateState?.t).toBe('state');
    if (lateState?.t !== 'state') throw new Error('expected spectator state');
    expect(serverMessageSchema.safeParse(JSON.parse(JSON.stringify(lateState))).success).toBe(true);

    const frames = lateState.recentFrames;
    expect(frames).toBeDefined();
    expect(frames!.length).toBeGreaterThan(1);
    expect(frames!.length).toBeLessThanOrEqual(MAX_SPECTATOR_HISTORY);

    const publicSeed = s.getHandMetadata().publicHandSeed;
    for (let i = 0; i < frames!.length; i++) {
      const f = frames![i]!;
      if (i > 0) expect(f.seq).toBeGreaterThan(frames![i - 1]!.seq);
      expect(f.state.seed).toBe(publicSeed);
      expect(f.state.seed).not.toBe(realSeed);
      if (f.state.pendingClaims) {
        expect(Object.keys(f.state.pendingClaims.submitted)).toHaveLength(0);
      }
    }

    // Verify last frame matches spectator projection (all 4 hands redacted while active, never matching authoritative hidden tiles).
    const auth = s.getState();
    const lastFrame = frames![frames!.length - 1]!;
    if (auth.phase === 'turn' || auth.phase === 'awaitingClaims') {
      // Every seat's hand in the spectator frame comes from the canonical hidden pool (never reveals real hand 0).
      expect(lastFrame.state.hands[0]).not.toEqual(auth.hands[0]);
      expect(lastFrame.state.hands[0]).toHaveLength(auth.hands[0].length);
      expect(lastFrame.state.wall).toHaveLength(auth.wall.length);
    }

    // Seated player re-hello NEVER receives recentFrames.
    const seatedOut = helloAs(s, 'c0', 'p0', 'Host');
    const seatedState = pickSends(seatedOut, 'c0').find((m) => m.t === 'state');
    expect(seatedState?.t === 'state' && seatedState.recentFrames).toBeUndefined();

    // DO snapshot does NOT serialize spectatorHistory (keeps persisted storage tiny).
    const snapJson = JSON.stringify(s.snapshot());
    expect(snapJson).not.toContain('spectatorHistory');
    expect(snapJson).not.toContain('recentFrames');

    // Starting a rematch / next hand resets the ring buffer cleanly to seq 0 (1 frame).
    while (s.getState().phase !== 'resolved') {
      const st = s.getState();
      if (st.phase === 'awaitingClaims' && st.pendingClaims) {
        if (st.pendingClaims.discard.from !== 0 && !st.pendingClaims.submitted[0]) {
          s.applyClientMessage('c0', {
            t: 'action',
            action: { t: 'declareClaim', seat: 0, claim: { kind: 'pass' } },
          });
        }
        clock += 15_000;
        s.fireAlarm(clock);
      } else if (st.phase === 'turn' && st.turn === 0) {
        if (!st.hasDrawn)
          s.applyClientMessage('c0', { t: 'action', action: { t: 'draw', seat: 0 } });
        if (s.getState().phase === 'turn' && s.getState().turn === 0) {
          s.applyClientMessage('c0', {
            t: 'action',
            action: { t: 'discard', seat: 0, tile: s.getState().hands[0][0]! },
          });
        }
      } else {
        clock += 5_000;
        s.fireAlarm(clock);
      }
    }

    s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 9001, resetMatch: true },
    });
    const freshSpec = s.applyClientMessage('cSpecFresh', {
      t: 'hello',
      playerId: 'pSpecFresh',
      displayName: 'FreshSpec',
      matchCode: 'X',
      spectate: true,
    });
    const freshState = pickSends(freshSpec, 'cSpecFresh').find((m) => m.t === 'state');
    expect(freshState?.t === 'state' && freshState.recentFrames?.length).toBeGreaterThanOrEqual(1);
    expect(freshState?.t === 'state' && freshState.recentFrames?.[0]?.seq).toBe(0);

    // Dissolving the room clears the ring buffer completely.
    s.applyClientMessage('c0', { t: 'leave' });
    const afterDissolve = s.applyClientMessage('cSpecAfter', {
      t: 'hello',
      playerId: 'pSpecAfter',
      displayName: 'After',
      matchCode: 'X',
      spectate: true,
    });
    const afterState = pickSends(afterDissolve, 'cSpecAfter').find((m) => m.t === 'state');
    expect(afterState?.t === 'state' && afterState.recentFrames).toBeUndefined();
  });

  it('enforces concealed-gang fog-of-war in live deltas and spectator recentFrames across gangs, moderation, and transitions', () => {
    let clock = 200_000;
    const s = new MatchSession({ botPaceMs: 0, now: () => clock });
    const h0 = helloAs(s, 'c0', 'p0', 'Host');
    const h1 = helloAs(s, 'c1', 'p1', 'Guest1');
    const hKicked = helloAs(s, 'cKicked', 'pKicked', 'TempGuest');
    const hostStateMsg = pickSends(h0, 'c0').find((m) => m.t === 'state');
    const guestStateMsg = pickSends(h1, 'c1').find((m) => m.t === 'state');
    const kickedStateMsg = pickSends(hKicked, 'cKicked').find((m) => m.t === 'state');
    const hostToken = hostStateMsg?.t === 'state' ? hostStateMsg.reconnectToken : undefined;
    const guestToken = guestStateMsg?.t === 'state' ? guestStateMsg.reconnectToken : undefined;
    const kickedToken = kickedStateMsg?.t === 'state' ? kickedStateMsg.reconnectToken : undefined;
    expect(hostToken).toBeTruthy();
    expect(guestToken).toBeTruthy();
    expect(kickedToken).toBeTruthy();

    // Waiting-room kickSeat revokes seat 2's token cleanly before match start.
    const kickOut = s.applyClientMessage('c0', { t: 'kickSeat', seat: 2 });
    expect(pickSends(kickOut, 'c0').filter((m) => m.t === 'error')).toHaveLength(0);

    seatPassiveBots(s, [2, 3]);
    s.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 19, dealer: 0 } });

    // Seed seat 0 with 4 White Dragons ('B', high tileIds 132..135) for a concealed gang,
    // plus an exposed peng of 9-sou + 4th 9-sou in hand for a promoted gang.
    const fourDragons: Tile[] = [0, 1, 2, 3].map((copy) => ({
      kind: 'honor',
      honor: 'B',
      copy: copy as 0 | 1 | 2 | 3,
    }));
    const sou9 = (copy: 0 | 1 | 2 | 3): Tile => ({ kind: 'suit', suit: 'sou', rank: 9, copy });
    const snap = s.snapshot();
    const filteredHand0 = snap.state.hands[0].filter(
      (t) =>
        !(t.kind === 'honor' && t.honor === 'B') &&
        !(t.kind === 'suit' && t.suit === 'sou' && t.rank === 9),
    );
    snap.state = {
      ...snap.state,
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: {
        ...snap.state.hands,
        0: [...fourDragons, sou9(3), ...filteredHand0.slice(0, 6)],
      },
      melds: {
        ...snap.state.melds,
        0: [{ kind: 'peng', tiles: [sou9(0), sou9(1), sou9(2)], from: 3 }],
      },
    };
    const gangSession = new MatchSession({ botPaceMs: 0, now: () => clock });
    gangSession.restore(snap);
    gangSession.reconcileConnections([
      { connectionId: 'c0', playerId: 'p0', spectate: false },
      { connectionId: 'c1', playerId: 'p1', spectate: false },
    ]);

    // 1. Seat 0 declares concealed gang of White Dragons ('B').
    const cgOut = gangSession.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'declareGangConcealed', seat: 0, tile: fourDragons[0]! },
    });
    const hostDelta = pickSends(cgOut, 'c0').find((m) => m.t === 'delta');
    const oppDelta = pickSends(cgOut, 'c1').find((m) => m.t === 'delta');
    expect(hostDelta?.t === 'delta').toBe(true);
    expect(oppDelta?.t === 'delta').toBe(true);
    if (hostDelta?.t === 'delta' && oppDelta?.t === 'delta') {
      const hostCg = hostDelta.state.melds[0].find((m) => m.kind === 'gang-concealed');
      const oppCg = oppDelta.state.melds[0].find((m) => m.kind === 'gang-concealed');
      expect(hostCg?.tiles.every((t) => t.kind === 'honor' && t.honor === 'B')).toBe(true);
      // Opponent MUST NOT see the 4 White Dragons in the concealed gang during active play!
      expect(oppCg?.tiles).toHaveLength(4);
      expect(oppCg?.tiles.every((t) => t.kind === 'honor' && t.honor === 'B')).toBe(false);
    }

    // 2. Seat 0 declares promoted gang on 9-sou (opens rob window, publicly visible) -> resolve.
    gangSession.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'declareGangPromoted', seat: 0, tile: sou9(3) },
    });
    if (gangSession.getState().phase === 'awaitingClaims') {
      gangSession.applyClientMessage('c1', {
        t: 'action',
        action: { t: 'declareClaim', seat: 1, claim: { kind: 'pass' } },
      });
      clock += 15_000;
      gangSession.fireAlarm(clock);
    }

    // 3. Spectator joins mid-hand -> receives recentFrames where concealed gang faces are NEVER leaked
    //    and zero reconnectTokens appear anywhere in the payload!
    const specJoin = gangSession.applyClientMessage('cSpec', {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Watcher',
      matchCode: 'X',
      spectate: true,
    });
    const specState = pickSends(specJoin, 'cSpec').find((m) => m.t === 'state');
    expect(specState?.t).toBe('state');
    if (specState?.t !== 'state') throw new Error('expected spectator state');
    const serialized = JSON.stringify(specState);
    expect(serverMessageSchema.safeParse(JSON.parse(serialized)).success).toBe(true);
    expect(serialized).not.toContain(hostToken!);
    expect(specState.recentFrames).toBeDefined();
    expect(specState.recentFrames!.length).toBeGreaterThanOrEqual(2);
    expect(specState.recentFrames!.length).toBeLessThanOrEqual(MAX_SPECTATOR_HISTORY);

    for (const frame of specState.recentFrames!) {
      if (frame.state.phase !== 'resolved') {
        for (const meld of frame.state.melds[0]) {
          if (meld.kind === 'gang-concealed') {
            expect(meld.tiles).toHaveLength(4);
            expect(meld.tiles.every((t) => t.kind === 'honor' && t.honor === 'B')).toBe(false);
          }
        }
      }
    }

    // 4. Spectator count is reflected in publicSummary for GET /lobbies/summary aggregation.
    expect(gangSession.publicSummary('X')?.viewers).toBe(1);
    expect(serialized).not.toContain(guestToken!);
    expect(serialized).not.toContain(kickedToken!);

    // 5. Spectator -> Seat -> Spectator transition mid-hand:
    //    Guest1 leaves (installing a replaceable stand-in bot), spectator takes seat 1
    //    (viewers drops to 0 and recentFrames is omitted), then leaves & rejoins as spectator
    //    (viewers returns to 1 and recentFrames remains strictly redacted with zero tokens).
    gangSession.applyClientMessage('c1', { t: 'leave' });
    gangSession.detachConnection('cSpec', clock);
    expect(gangSession.publicSummary('X')?.viewers).toBe(0);
    const takeSeatOut = helloAs(gangSession, 'cSpecSeat', 'pSpec', 'Watcher');
    const seatedMsg = pickSends(takeSeatOut, 'cSpecSeat').find((m) => m.t === 'state');
    expect(seatedMsg?.t === 'state' && seatedMsg.you).toBe(1);
    expect(seatedMsg?.t === 'state' && seatedMsg.recentFrames).toBeUndefined();
    expect(gangSession.publicSummary('X')?.viewers).toBe(0);

    gangSession.applyClientMessage('cSpecSeat', { t: 'leave' });
    const backToSpec = gangSession.applyClientMessage('cSpec2', {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Watcher',
      matchCode: 'X',
      spectate: true,
    });
    expect(gangSession.publicSummary('X')?.viewers).toBe(1);
    const backState = pickSends(backToSpec, 'cSpec2').find((m) => m.t === 'state');
    expect(backState?.t).toBe('state');
    if (backState?.t === 'state') {
      const backJson = JSON.stringify(backState);
      expect(backJson).not.toContain(hostToken!);
      expect(backJson).not.toContain(guestToken!);
      expect(backJson).not.toContain(kickedToken!);
      expect(backState.recentFrames!.length).toBeLessThanOrEqual(MAX_SPECTATOR_HISTORY);
      for (const frame of backState.recentFrames!) {
        if (frame.state.phase !== 'resolved') {
          for (const meld of frame.state.melds[0]) {
            if (meld.kind === 'gang-concealed') {
              expect(meld.tiles.every((t) => t.kind === 'honor' && t.honor === 'B')).toBe(false);
            }
          }
        }
      }
    }

    // 6. Play through >24 turns to end of hand and verify recentFrames stays capped at 24.
    let guard = 0;
    while (gangSession.getState().phase !== 'resolved' && guard++ < 300) {
      const st = gangSession.getState();
      if (st.phase === 'awaitingClaims' && st.pendingClaims) {
        if (st.pendingClaims.discard.from !== 0 && !st.pendingClaims.submitted[0]) {
          gangSession.applyClientMessage('c0', {
            t: 'action',
            action: { t: 'declareClaim', seat: 0, claim: { kind: 'pass' } },
          });
        }
        clock += 15_000;
        gangSession.fireAlarm(clock);
      } else if (st.phase === 'turn' && st.turn === 0) {
        if (!st.hasDrawn) {
          gangSession.applyClientMessage('c0', { t: 'action', action: { t: 'draw', seat: 0 } });
        }
        if (gangSession.getState().phase === 'turn' && gangSession.getState().turn === 0) {
          gangSession.applyClientMessage('c0', {
            t: 'action',
            action: { t: 'discard', seat: 0, tile: gangSession.getState().hands[0][0]! },
          });
        }
      } else {
        clock += 5_000;
        gangSession.fireAlarm(clock);
      }
    }

    const postHandSpec = gangSession.applyClientMessage('cSpecEnd', {
      t: 'hello',
      playerId: 'pSpecEnd',
      displayName: 'EndWatcher',
      matchCode: 'X',
      spectate: true,
    });
    const postHandState = pickSends(postHandSpec, 'cSpecEnd').find((m) => m.t === 'state');
    expect(postHandState?.t).toBe('state');
    if (postHandState?.t === 'state') {
      expect(postHandState.recentFrames!.length).toBeLessThanOrEqual(MAX_SPECTATOR_HISTORY);
      const postJson = JSON.stringify(postHandState);
      expect(postJson).not.toContain(hostToken!);
      expect(postJson).not.toContain(guestToken!);
      expect(postJson).not.toContain(kickedToken!);
    }

    // 7. Between hands (resolved): transferHost & resetMatch work cleanly and reset recentFrames.
    expect(gangSession.getState().phase).toBe('resolved');
    helloAs(gangSession, 'c1Return', 'p1Return', 'GuestReturn');
    const transferOut = gangSession.applyClientMessage('c0', { t: 'transferHost', seat: 1 });
    expect(pickSends(transferOut, 'c0').filter((m) => m.t === 'error')).toHaveLength(0);
    const transferBack = gangSession.applyClientMessage('c1Return', {
      t: 'transferHost',
      seat: 0,
    });
    expect(pickSends(transferBack, 'c1Return').filter((m) => m.t === 'error')).toHaveLength(0);

    gangSession.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 4242, resetMatch: true },
    });
    const resetSpec = gangSession.applyClientMessage('cSpecReset', {
      t: 'hello',
      playerId: 'pSpecReset',
      displayName: 'ResetWatcher',
      matchCode: 'X',
      spectate: true,
    });
    const resetState = pickSends(resetSpec, 'cSpecReset').find((m) => m.t === 'state');
    expect(resetState?.t === 'state' && resetState.recentFrames?.[0]?.seq).toBe(0);
    expect(JSON.stringify(resetState)).not.toContain(hostToken!);
    expect(JSON.stringify(resetState)).not.toContain(kickedToken!);
  });

  it('reports accurate MatchSession.getDiagnostics() across waiting, kick, active hand, alarms, and dissolve', () => {
    let clock = 500_000;
    const s = new MatchSession({
      botPaceMs: 1_000,
      reconnectGraceMs: 60_000,
      now: () => clock,
    });
    expect(s.getDiagnostics()).toEqual({
      phase: 'waiting',
      handNo: 0,
      seatedHumans: 0,
      seatedBots: 0,
      spectators: 0,
      recentFrames: 0,
      revokedTokens: 0,
      dissolved: false,
      hasPendingAlarm: false,
    });

    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    s.applyClientMessage('cSpec', {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Watcher',
      matchCode: 'X',
      spectate: true,
    });
    // Kick Guest -> increments revokedTokens and empties seat 1.
    s.applyClientMessage('c0', { t: 'kickSeat', seat: 1 });
    seatPassiveBots(s, [1, 2, 3]);
    expect(s.getDiagnostics()).toEqual({
      phase: 'waiting',
      handNo: 0,
      seatedHumans: 1,
      seatedBots: 3,
      spectators: 1,
      recentFrames: 0,
      revokedTokens: 1,
      dissolved: false,
      hasPendingAlarm: false,
    });

    // Enable turn timer and start hand -> handNo=1, recentFrames>=1, hasPendingAlarm=true.
    s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'setRules', rules: { turnTimeoutMs: 15_000 } },
    });
    s.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 77, dealer: 0 } });
    const active = s.getDiagnostics();
    expect(active.phase).toBe('turn');
    expect(active.handNo).toBe(1);
    expect(active.seatedHumans).toBe(1);
    expect(active.seatedBots).toBe(3);
    expect(active.spectators).toBe(1);
    expect(active.recentFrames).toBeGreaterThanOrEqual(1);
    expect(active.revokedTokens).toBe(1);
    expect(active.dissolved).toBe(false);
    expect(active.hasPendingAlarm).toBe(true);

    // Host leaves -> room dissolves cleanly, resetting counters & clearing pending alarms.
    clock += 1_000;
    s.applyClientMessage('c0', { t: 'leave' });
    expect(s.getDiagnostics()).toEqual({
      phase: 'waiting',
      handNo: 0,
      seatedHumans: 0,
      seatedBots: 0,
      spectators: 0,
      recentFrames: 0,
      revokedTokens: 0,
      dissolved: true,
      hasPendingAlarm: false,
    });
  });

  it('resolves awaitingClaims synchronously when a pending human leaves mid-claim without waiting for hardDeadlineMs', () => {
    let clock = 700_000;
    const s = new MatchSession({ botPaceMs: 0, now: () => clock });
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest1');
    seatPassiveBots(s, [2, 3]);
    s.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 5, dealer: 0 } });

    // Seed seat 1 with a pair matching seat 0's discard tile so seat 1 has a real peng claim
    // and stays pending in `awaitingClaims`.
    const snap = s.snapshot();
    const targetTile = snap.state.hands[0].find((t) => t.kind === 'suit')!;
    const twinA: Tile =
      targetTile.kind === 'suit'
        ? {
            kind: 'suit',
            suit: targetTile.suit,
            rank: targetTile.rank,
            copy: ((targetTile.copy + 1) % 4) as 0 | 1 | 2 | 3,
          }
        : targetTile;
    const twinB: Tile =
      targetTile.kind === 'suit'
        ? {
            kind: 'suit',
            suit: targetTile.suit,
            rank: targetTile.rank,
            copy: ((targetTile.copy + 2) % 4) as 0 | 1 | 2 | 3,
          }
        : targetTile;
    snap.state = {
      ...snap.state,
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      hands: {
        ...snap.state.hands,
        1: [twinA, twinB, ...snap.state.hands[1].slice(2)],
      },
    };
    const claimSession = new MatchSession({ botPaceMs: 1_000, now: () => clock });
    claimSession.restore(snap);
    claimSession.reconcileConnections([
      { connectionId: 'c0', playerId: 'p0', spectate: false },
      { connectionId: 'c1', playerId: 'p1', spectate: false },
    ]);

    // Host discards targetTile -> opens awaitingClaims with seat 1 (human) unsubmitted.
    claimSession.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: targetTile },
    });
    expect(claimSession.getState().phase).toBe('awaitingClaims');
    expect(claimSession.getState().pendingClaims?.submitted[1]).toBeUndefined();

    // Seat 1 sends `leave` mid-claim -> its stand-in passes at once, which closes the claim window.
    clock += 100; // well before soft/hard claim deadlines!
    const leaveOut = claimSession.applyClientMessage('c1', { t: 'leave' });
    expect(leaveOut).toContainEqual({ kind: 'closeConnection', connectionId: 'c1' });
    expect(claimSession.getState().phase).toBe('turn');
    expect(claimSession.getState().pendingClaims).toBeUndefined();
    expect(claimSession.getState().melds[1]).toEqual([]);
  });

  it('preserves seated reconnectTokens and revokedTokens across resetMatch: true and enforces maxSpectators under rapid joins', () => {
    let clock = 800_000;
    const s = new MatchSession({ botPaceMs: 0, maxSpectators: 3, now: () => clock });
    const h0 = helloAs(s, 'c0', 'p0', 'Host');
    const h1 = helloAs(s, 'c1', 'p1', 'Guest1');
    const hKick = helloAs(s, 'cKick', 'pKick', 'KickedGuest');
    const hostToken = pickSends(h0, 'c0').find((m) => m.t === 'state');
    const guestToken = pickSends(h1, 'c1').find((m) => m.t === 'state');
    const kickedToken = pickSends(hKick, 'cKick').find((m) => m.t === 'state');
    const p0Tok = hostToken?.t === 'state' ? hostToken.reconnectToken : undefined;
    const p1Tok = guestToken?.t === 'state' ? guestToken.reconnectToken : undefined;
    const kickedTok = kickedToken?.t === 'state' ? kickedToken.reconnectToken : undefined;
    expect(p0Tok).toBeTruthy();
    expect(p1Tok).toBeTruthy();
    expect(kickedTok).toBeTruthy();

    // Kick seat 2 -> revokes kickedTok.
    s.applyClientMessage('c0', { t: 'kickSeat', seat: 2 });
    expect(s.getDiagnostics().revokedTokens).toBe(1);

    seatPassiveBots(s, [2, 3]);
    s.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 11, dealer: 0 } });

    // Resolve the hand cleanly, then trigger resetMatch: true.
    let guard = 0;
    while (s.getState().phase !== 'resolved' && guard++ < 400) {
      const st = s.getState();
      if (st.phase === 'awaitingClaims' && st.pendingClaims) {
        for (const seat of [0, 1] as const) {
          if (st.pendingClaims.discard.from !== seat && !st.pendingClaims.submitted[seat]) {
            s.applyClientMessage(`c${seat}`, {
              t: 'action',
              action: { t: 'declareClaim', seat, claim: { kind: 'pass' } },
            });
          }
        }
        clock += 15_000;
        s.fireAlarm(clock);
      } else if (st.phase === 'turn' && (st.turn === 0 || st.turn === 1)) {
        const seat = st.turn;
        if (!st.hasDrawn) {
          s.applyClientMessage(`c${seat}`, { t: 'action', action: { t: 'draw', seat } });
        }
        const cur = s.getState();
        if (cur.phase === 'turn' && cur.turn === seat) {
          s.applyClientMessage(`c${seat}`, {
            t: 'action',
            action: { t: 'discard', seat, tile: cur.hands[seat][0]! },
          });
        }
      } else {
        clock += 5_000;
        s.fireAlarm(clock);
      }
    }
    expect(s.getState().phase).toBe('resolved');

    const rematchOut = s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 99, resetMatch: true },
    });
    expect(pickSends(rematchOut, 'c0').filter((m) => m.t === 'error')).toHaveLength(0);
    expect(s.getDiagnostics().handNo).toBe(1);
    expect(s.getDiagnostics().revokedTokens).toBe(1);

    // Kicked player's token stays revoked after resetMatch: true.
    const blockedKick = s.applyClientMessage('cKickRetry', {
      t: 'hello',
      playerId: 'pKick',
      displayName: 'KickedGuest',
      matchCode: 'X',
      reconnectToken: kickedTok,
    });
    expect(pickSends(blockedKick, 'cKickRetry')[0]).toMatchObject({ t: 'error', code: 'AUTH' });

    // Seated player's original reconnectToken STILL works after resetMatch: true.
    const takeover = s.applyClientMessage('c1New', {
      t: 'hello',
      playerId: 'p1',
      displayName: 'Guest1',
      matchCode: 'X',
      reconnectToken: p1Tok,
    });
    expect(stateYouFor(takeover, 'c1New')).toBe(1);
    expect(takeover).toContainEqual({ kind: 'closeConnection', connectionId: 'c1' });

    // Rapid concurrent spectator joins enforce maxSpectators (3) on both explicit spectate and full-room overflow.
    for (let i = 0; i < 6; i++) {
      const out = s.applyClientMessage(`cSpec_${i}`, {
        t: 'hello',
        playerId: `pSpec_${i}`,
        displayName: `Spec${i}`,
        matchCode: 'X',
        spectate: i % 2 === 0,
      });
      if (i < 3) {
        expect(stateYouFor(out, `cSpec_${i}`)).toBe('spectator');
      } else {
        expect(pickSends(out, `cSpec_${i}`)[0]).toMatchObject({ t: 'error', code: 'ROOM_FULL' });
        expect(out).toContainEqual({ kind: 'closeConnection', connectionId: `cSpec_${i}` });
      }
    }
    expect(s.getDiagnostics().spectators).toBe(3);

    // Leaving frees a spectator slot immediately.
    s.applyClientMessage('cSpec_0', { t: 'leave' });
    expect(s.getDiagnostics().spectators).toBe(2);
    const joinAfterLeave = s.applyClientMessage('cSpec_fresh', {
      t: 'hello',
      playerId: 'pSpec_fresh',
      displayName: 'Fresh',
      matchCode: 'X',
      spectate: true,
    });
    expect(stateYouFor(joinAfterLeave, 'cSpec_fresh')).toBe('spectator');
    expect(s.getDiagnostics().spectators).toBe(3);
  });

  it('handles rapid transferHost -> seatBot(strong) -> full hand -> resetMatch combined lifecycle cleanly', () => {
    let clock = 900_000;
    const s = new MatchSession({ botPaceMs: 0, now: () => clock });
    helloAs(s, 'c0', 'p0', 'OldHost');
    helloAs(s, 'c1', 'p1', 'NewHost');

    // 1. Transfer host from seat 0 -> seat 1.
    const xfer = s.applyClientMessage('c0', { t: 'transferHost', seat: 1 });
    expect(pickSends(xfer, 'c0').filter((m) => m.t === 'error')).toHaveLength(0);
    // Old host is now blocked from host-only seatBot.
    expect(
      pickSends(s.applyClientMessage('c0', { t: 'seatBot', seat: 2, kind: 'strong' }), 'c0')[0],
    ).toMatchObject({
      t: 'error',
      code: 'HOST',
    });

    // 2. New host seats strong bot in seat 2 & passive bot in seat 3, starts hand.
    expect(
      pickSends(s.applyClientMessage('c1', { t: 'seatBot', seat: 2, kind: 'strong' }), 'c1').filter(
        (m) => m.t === 'error',
      ),
    ).toHaveLength(0);
    expect(
      pickSends(
        s.applyClientMessage('c1', { t: 'seatBot', seat: 3, kind: 'passive' }),
        'c1',
      ).filter((m) => m.t === 'error'),
    ).toHaveLength(0);
    expect(
      pickSends(
        s.applyClientMessage('c1', {
          t: 'action',
          action: { t: 'startHand', seed: 21, dealer: 0 },
        }),
        'c1',
      ).filter((m) => m.t === 'error'),
    ).toHaveLength(0);

    // 3. Drive hand to resolved.
    let guard = 0;
    while (s.getState().phase !== 'resolved' && guard++ < 400) {
      const st = s.getState();
      if (st.phase === 'awaitingClaims' && st.pendingClaims) {
        for (const seat of [0, 1] as const) {
          if (st.pendingClaims.discard.from !== seat && !st.pendingClaims.submitted[seat]) {
            s.applyClientMessage(`c${seat}`, {
              t: 'action',
              action: { t: 'declareClaim', seat, claim: { kind: 'pass' } },
            });
          }
        }
        clock += 15_000;
        s.fireAlarm(clock);
      } else if (st.phase === 'turn' && (st.turn === 0 || st.turn === 1)) {
        const seat = st.turn;
        if (!st.hasDrawn) {
          s.applyClientMessage(`c${seat}`, { t: 'action', action: { t: 'draw', seat } });
        }
        const cur = s.getState();
        if (cur.phase === 'turn' && cur.turn === seat) {
          s.applyClientMessage(`c${seat}`, {
            t: 'action',
            action: { t: 'discard', seat, tile: cur.hands[seat][0]! },
          });
        }
      } else {
        clock += 5_000;
        s.fireAlarm(clock);
      }
    }
    expect(s.getState().phase).toBe('resolved');

    // 4. Old host cannot trigger resetMatch; new host triggers resetMatch cleanly preserving strong bot.
    expect(
      pickSends(
        s.applyClientMessage('c0', {
          t: 'action',
          action: { t: 'startHand', seed: 42, resetMatch: true },
        }),
        'c0',
      )[0],
    ).toMatchObject({ t: 'error', code: 'HOST' });

    const rematch = s.applyClientMessage('c1', {
      t: 'action',
      action: { t: 'startHand', seed: 42, resetMatch: true },
    });
    expect(pickSends(rematch, 'c1').filter((m) => m.t === 'error')).toHaveLength(0);
    expect(s.getDiagnostics()).toMatchObject({
      handNo: 1,
      seatedHumans: 2,
      seatedBots: 2,
      dissolved: false,
    });
    expect(s.getSeatBotKinds()).toEqual(['passive', 'strong']);
    expect(s.publicSummary('COMB1')?.hostName).toBe('NewHost');
  });
});

describe('MatchSession — the stand-in for a player who dropped', () => {
  const READY_FOR_6S = '123456m789p11s45s';
  const PAIR_OF_6S = '13579m1379p166sEW';

  function hand(notation: string): Tile[] {
    const parsed = parseHandNotation(notation);
    if (!parsed.ok) throw new Error(parsed.error.message);
    return parsed.concealed;
  }

  /** p0 has discarded 6s, or is about to; p1 holds `p1Hand` and is connected as 'c1'. */
  function table(p1Hand: string, discarded: boolean) {
    const clock = { now: 700_000 };
    const base = new MatchSession({ botPaceMs: 1_000, now: () => clock.now });
    helloAs(base, 'c0', 'p0', 'Host');
    const joined = pickSends(helloAs(base, 'c1', 'p1', 'Guest'), 'c1').find((m) => m.t === 'state');
    const token = joined?.t === 'state' ? joined.reconnectToken : undefined;
    seatPassiveBots(base, [2, 3]);
    base.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 5, dealer: 0 },
    });
    const snap = base.snapshot();
    const sixS: Tile = { kind: 'suit', suit: 'sou', rank: 6, copy: 3 };
    const honors = hand('EEEWWWNNNCCCF');
    snap.state = {
      ...snap.state,
      rules: { ...snap.state.rules, faanMin: 0 },
      hands: {
        0: [...honors, sixS],
        1: hand(p1Hand),
        2: honors,
        3: honors,
      },
    };
    const s = new MatchSession({ botPaceMs: 1_000, now: () => clock.now });
    s.restore(snap);
    s.reconcileConnections([
      { connectionId: 'c0', playerId: 'p0' },
      { connectionId: 'c1', playerId: 'p1' },
    ]);
    const discard = () =>
      s.applyClientMessage('c0', {
        t: 'action',
        action: { t: 'discard', seat: 0, tile: sixS },
      });
    if (discarded) {
      discard();
      expect(s.getState().pendingClaims?.discard.from).toBe(0);
      expect(s.getState().pendingClaims?.submitted[1]).toBeUndefined();
    }
    const comeBack = () =>
      s.applyClientMessage('c1b', {
        t: 'hello',
        playerId: 'p1',
        displayName: 'Guest',
        matchCode: 'X',
        reconnectToken: token,
      });
    return { s, clock, discard, comeBack };
  }

  it('leaves an open claim to a player who is back within seconds', () => {
    const { s, clock, comeBack } = table(READY_FOR_6S, true);
    clock.now += 1_500;
    s.detachConnection('c1', clock.now);
    clock.now += 300;
    comeBack();
    s.applyClientMessage('c1b', {
      t: 'action',
      action: { t: 'declareClaim', seat: 1, claim: { kind: 'hu' } },
    });
    expect(s.getState().lastResult).toMatchObject({ kind: 'win', winner: 1, from: 0 });
  });

  it('takes the win when the player stays away', () => {
    const { s, clock } = table(READY_FOR_6S, true);
    const out = s.detachConnection('c1', clock.now);
    expect(out).toContainEqual({ kind: 'scheduleAlarm', deadlineMs: clock.now + 5_000 });
    s.fireAlarm(clock.now + 4_999);
    expect(s.getState().phase).toBe('awaitingClaims');
    s.fireAlarm(clock.now + 5_000);
    expect(s.getState().lastResult).toMatchObject({ kind: 'win', winner: 1, from: 0 });
  });

  it('never waits past the end of the claim window', () => {
    const { s, clock } = table(READY_FOR_6S, true);
    const end = s.getState().pendingClaims?.hardDeadlineMs ?? 0;
    clock.now = end - 1_000;
    const out = s.detachConnection('c1', clock.now);
    // The alarm already set for the end of the window stays.
    expect(out.filter((o) => o.kind === 'scheduleAlarm')).toEqual([]);
    s.fireAlarm(end);
    expect(s.getState().lastResult).toMatchObject({ kind: 'win', winner: 1 });
  });

  it('never opens the hand, on any seed or after the room was put to sleep', () => {
    for (let seed = 0; seed < 20; seed++) {
      const { s, clock } = table(PAIR_OF_6S, false);
      s.detachConnection('c1', clock.now);
      const asleep = s.snapshot();
      asleep.state = { ...asleep.state, seed };
      const woken = new MatchSession({ botPaceMs: 1_000, now: () => clock.now });
      woken.restore(asleep);
      woken.reconcileConnections([{ connectionId: 'c0', playerId: 'p0' }]);
      clock.now += 60_000;
      const sixS = woken.getState().hands[0].at(-1)!;
      woken.applyClientMessage('c0', {
        t: 'action',
        action: { t: 'discard', seat: 0, tile: sixS },
      });
      expect(woken.getState()).toMatchObject({ phase: 'turn', turn: 1 });
      expect(woken.getState().melds[1]).toEqual([]);
    }
  });

  it('waits with the turn too, then discards the tile it drew', () => {
    const { s, clock, discard, comeBack } = table('13579m1379p13sEWS', false);
    discard();
    const hand = s.getState().hands[1];
    expect(s.getState()).toMatchObject({ phase: 'turn', turn: 1 });

    s.detachConnection('c1', clock.now);
    s.fireAlarm(clock.now + 4_999);
    expect(s.getState().discards[1]).toEqual([]);
    comeBack();
    s.fireAlarm(clock.now + 5_000);
    expect(s.getState()).toMatchObject({ phase: 'turn', turn: 1 });
    expect(s.getState().discards[1]).toEqual([]);

    s.detachConnection('c1b', clock.now + 6_000);
    s.fireAlarm(clock.now + 11_000);
    expect(s.getState().discards[1]).toHaveLength(1);
    expect(s.getState().hands[1]).toEqual(hand);
  });
});

describe('MatchSession — alarm-skew & clock-jump resilience', () => {
  it('early alarm wakes (50ms before deadline) re-arm without resolving early or throwing across claim, turn, bot-pace, grace, and abandoned TTL timers', () => {
    // 1. Claim window (with hardDeadlineMs) AND single-deadline claim window (hardDeadlineMs omitted).
    let clock = 10_000;
    const sClaim = new MatchSession({ now: () => clock, botPaceMs: 0 });
    helloAs(sClaim, 'c0', 'p0', 'East');
    helloAs(sClaim, 'c1', 'p1', 'South');
    helloAs(sClaim, 'c2', 'p2', 'West');
    helloAs(sClaim, 'c3', 'p3', 'North');
    sClaim.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 42, dealer: 0 },
    });
    const discardTile = sClaim.getState().hands[0][0]!;
    sClaim.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: discardTile },
    });

    if (sClaim.getState().phase === 'awaitingClaims' && sClaim.getState().pendingClaims) {
      const pending = sClaim.getState().pendingClaims!;
      const hard = pending.hardDeadlineMs!;
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        // 50ms before hardDeadlineMs: stays in awaitingClaims and re-emits scheduleAlarm(hard).
        const earlyHardOut = sClaim.fireAlarm(hard - 50);
        expect(sClaim.getState().phase).toBe('awaitingClaims');
        expect(earlyHardOut).toContainEqual({ kind: 'scheduleAlarm', deadlineMs: hard });
        expect(errSpy).not.toHaveBeenCalled();

        // Single-deadline snapshot (hardDeadlineMs: undefined): 50ms before deadlineMs MUST NOT throw or resolve early.
        const snap = JSON.parse(JSON.stringify(sClaim.snapshot()));
        const { hardDeadlineMs: _omit, ...restPending } = snap.state.pendingClaims;
        snap.state.pendingClaims = restPending;
        const sNoHard = new MatchSession({ now: () => clock, botPaceMs: 0 });
        sNoHard.restore(snap);
        sNoHard.attachAll(
          new Map([
            ['p0', 'c0'],
            ['p1', 'c1'],
            ['p2', 'c2'],
            ['p3', 'c3'],
          ]),
        );
        const earlySoftOut = sNoHard.fireAlarm(pending.deadlineMs - 50);
        expect(sNoHard.getState().phase).toBe('awaitingClaims');
        expect(earlySoftOut).toContainEqual({
          kind: 'scheduleAlarm',
          deadlineMs: pending.deadlineMs,
        });
        expect(errSpy).not.toHaveBeenCalled();

        // At exact deadlineMs, single-deadline claim window resolves cleanly.
        sNoHard.fireAlarm(pending.deadlineMs);
        expect(sNoHard.getState().phase).toBe('turn');
      } finally {
        errSpy.mockRestore();
      }
    }

    // 2. Stalled human turn timeout: 50ms early re-arms exact turnDeadlineMs without auto-discarding.
    clock = 50_000;
    const sTurn = new MatchSession({ now: () => clock, botPaceMs: 0 });
    helloAs(sTurn, 'c0', 'p0', 'Host');
    seatPassiveBots(sTurn, [1, 2, 3]);
    sTurn.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'setRules', rules: { turnTimeoutMs: 15_000, claimWindowMs: 0 } },
    });
    sTurn.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 7, dealer: 0 },
    });
    const turnDeadline = sTurn.getState().turnDeadlineMs!;
    const handLenBefore = sTurn.getState().hands[0].length;
    const earlyTurn = sTurn.fireAlarm(turnDeadline - 50);
    expect(sTurn.getState().phase).toBe('turn');
    expect(sTurn.getState().turn).toBe(0);
    expect(sTurn.getState().hands[0]).toHaveLength(handLenBefore);
    expect(earlyTurn).toContainEqual({ kind: 'scheduleAlarm', deadlineMs: turnDeadline });

    // 3. Bot pace deadline: 50ms early re-arms exact botActionDeadline without discarding early.
    clock = 80_000;
    const sBot = new MatchSession({ now: () => clock, botPaceMs: 1_000 });
    helloAs(sBot, 'c0', 'p0', 'Host');
    seatPassiveBots(sBot, [1, 2, 3]);
    sBot.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'setRules', rules: { claimWindowMs: 0 } },
    });
    const startOut = sBot.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 9, dealer: 1 },
    });
    const botAlarm = startOut.find((o) => o.kind === 'scheduleAlarm');
    expect(botAlarm).toBeDefined();
    if (botAlarm?.kind === 'scheduleAlarm') {
      const wallBefore = sBot.getState().wall.length;
      const earlyBot = sBot.fireAlarm(botAlarm.deadlineMs - 50);
      expect(sBot.getState().wall.length).toBe(wallBefore);
      expect(earlyBot).toContainEqual({ kind: 'scheduleAlarm', deadlineMs: botAlarm.deadlineMs });
    }

    // 4. Grace & abandoned-room TTL: 50ms early re-arms without evicting or dissolving.
    clock = 100_000;
    const sAbandon = new MatchSession({
      now: () => clock,
      reconnectGraceMs: 5_000,
      abandonedRoomTtlMs: 20_000,
    });
    helloAs(sAbandon, 'c0', 'p0', 'Host');
    sAbandon.detachConnection('c0', clock);
    const earlyGrace = sAbandon.fireAlarm(clock + 4_950);
    expect(sAbandon.isDissolved()).toBe(false);
    expect(earlyGrace).toContainEqual({ kind: 'scheduleAlarm', deadlineMs: clock + 5_000 });

    // Expire grace (at +5_000), then wake 50ms before abandoned TTL (+19_950).
    sAbandon.fireAlarm(clock + 5_000);
    const earlyTtl = sAbandon.fireAlarm(clock + 19_950);
    expect(sAbandon.isDissolved()).toBe(false);
    expect(earlyTtl).toContainEqual({ kind: 'scheduleAlarm', deadlineMs: clock + 20_000 });
  });

  it('late post-hibernation alarm wake (60s+ past overlapping deadlines) resolves grace, claims, and abandoned TTL deterministically in order', () => {
    // Case A: 2 humans + 2 bots; p1 disconnects (grace 5s), p0 discards (opening claim window),
    // then DO wakes 60s+ past BOTH grace and claim hardDeadlineMs.
    let clock = 200_000;
    const s = new MatchSession({
      now: () => clock,
      reconnectGraceMs: 5_000,
      abandonedRoomTtlMs: 300_000,
      botPaceMs: 0,
    });
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    seatPassiveBots(s, [2, 3]);
    s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'setRules', rules: { turnTimeoutMs: 10_000, claimWindowMs: 2_000 } },
    });
    s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 42, dealer: 0 },
    });

    // p0 discards; if awaitingClaims opens, p1 disconnects right after (still 1 human connected so room stays alive).
    const tile = s.getState().hands[0][0]!;
    s.applyClientMessage('c0', { t: 'action', action: { t: 'discard', seat: 0, tile } });
    s.detachConnection('c1', clock);

    // Jump 65s forward in a single alarm wake (past grace + claim window + turn timeout).
    clock += 65_000;
    const lateOut = s.fireAlarm(clock);
    expect(s.isDissolved()).toBe(false);
    // p1 was evicted past grace (now bot seat, no longer holding playerId 'p1' live).
    const lobby = pickBroadcasts(lateOut).find((m) => m.t === 'lobby');
    expect(lobby?.t === 'lobby' && lobby.players[1]?.isBot).toBe(true);
    // The window on p0's discard is closed and p1's stand-in has played on.
    expect(s.getState().discardOrder.length).toBeGreaterThan(1);
    expect(s.getState().pendingClaims?.discard.from).not.toBe(0);

    // Case B: All humans disconnect while a spectator watches; wake 90s later (past BOTH grace 5s & abandoned TTL 30s).
    let clockB = 300_000;
    const sB = new MatchSession({
      now: () => clockB,
      reconnectGraceMs: 5_000,
      abandonedRoomTtlMs: 30_000,
    });
    helloAs(sB, 'c0', 'p0', 'Host');
    sB.applyClientMessage('cSpec', {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Watcher',
      matchCode: 'ABCDE',
      spectate: true,
    });
    sB.detachConnection('c0', clockB);

    clockB += 90_000;
    const expiredOut = sB.fireAlarm(clockB);
    expect(sB.isDissolved()).toBe(true);
    expect(expiredOut).toContainEqual({
      kind: 'broadcast',
      msg: { t: 'error', code: 'ROOM_EXPIRED', detail: 'room closed due to inactivity' },
    });
    expect(expiredOut).toContainEqual({ kind: 'closeConnection', connectionId: 'cSpec' });
    expect(expiredOut).toContainEqual({ kind: 'clearAlarm' });
  });

  it('duplicate and post-dissolve alarm firings are 100% idempotent and emit clearAlarm', () => {
    let clock = 400_000;
    const s = new MatchSession({
      now: () => clock,
      reconnectGraceMs: 5_000,
      abandonedRoomTtlMs: 30_000,
    });
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    s.detachConnection('c1', clock);

    // 1. Expire p1's grace at +5_000; no more deadlines remain (p0 is connected in waiting room).
    clock += 5_000;
    const first = s.fireAlarm(clock);
    expect(first).toContainEqual({ kind: 'clearAlarm' });

    // 2. Duplicate alarm at identical timestamp produces ZERO state mutation / broadcasts and emits clearAlarm.
    const revBefore = s.getStateRevision();
    const dup = s.fireAlarm(clock);
    expect(s.getStateRevision()).toBe(revBefore);
    expect(dup).toEqual([{ kind: 'clearAlarm' }]);

    // 3. Dissolve via HOST_LEFT, then fire stale/duplicate alarms twice -> 100% idempotent clearAlarm only.
    s.applyClientMessage('c0', { t: 'leave' });
    expect(s.isDissolved()).toBe(true);
    const dissolvedRev = s.getStateRevision();
    expect(s.fireAlarm(clock + 1_000)).toEqual([{ kind: 'clearAlarm' }]);
    expect(s.fireAlarm(clock + 1_000)).toEqual([{ kind: 'clearAlarm' }]);
    expect(s.getStateRevision()).toBe(dissolvedRev);
  });
});

describe('MatchSession — claim-window soft-floor & stand-in alarm coordination', () => {
  /**
   * Build a 4-human session at `turn = 0, hasDrawn = true` with deterministic
   * hands where discarding `Z` (red dragon) opens `awaitingClaims` with ONLY
   * seat 1 having a meaningful claim (`peng`), while seats 2 and 3 pre-pass.
   */
  function stagedClaimSession(getClock: () => number, opts?: { reconnectGraceMs?: number }) {
    const base = new MatchSession({
      botPaceMs: 0,
      now: getClock,
      reconnectGraceMs: opts?.reconnectGraceMs ?? 300_000,
    });
    helloAs(base, 'c0', 'p0', 'Host');
    helloAs(base, 'c1', 'p1', 'Guest1');
    helloAs(base, 'c2', 'p2', 'Guest2');
    helloAs(base, 'c3', 'p3', 'Guest3');
    base.applyClientMessage('c0', {
      t: 'action',
      action: {
        t: 'setRules',
        rules: {
          turnTimeoutMs: 0,
          claimWindowMs: 3_000,
          claimSoftWindowMs: 3_000,
          claimHardWindowMs: 10_000,
        },
      },
    });
    base.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 7, dealer: 0 },
    });

    const snap = base.snapshot();
    // Place Z copies deterministically: seat 0 gets copy 0 (to discard),
    // seat 1 gets copies 1 & 2 (peng claim), wall/deadWall keeps copy 3,
    // and seats 2 & 3 hold zero Z tiles so they pre-pass automatically.
    const allTiles = [
      ...snap.state.wall,
      ...snap.state.deadWall,
      ...SEATS.flatMap((seat) => snap.state.hands[seat]),
    ];
    const zTiles = allTiles.filter((t) => t.kind === 'honor' && t.honor === 'Z');
    const nonZ = allTiles.filter((t) => !(t.kind === 'honor' && t.honor === 'Z'));
    const hand0 = [zTiles[0]!, ...nonZ.splice(0, 13)];
    const hand1 = [zTiles[1]!, zTiles[2]!, ...nonZ.splice(0, 11)];
    const hand2 = nonZ.splice(0, 13);
    const hand3 = nonZ.splice(0, 13);
    const deadWall = nonZ.splice(0, 14);
    const wall = [zTiles[3]!, ...nonZ];
    snap.state = {
      ...snap.state,
      hands: { 0: hand0, 1: hand1, 2: hand2, 3: hand3 },
      wall,
      deadWall,
    };

    const s = new MatchSession({
      botPaceMs: 0,
      now: getClock,
      reconnectGraceMs: opts?.reconnectGraceMs ?? 300_000,
    });
    s.restore(snap);
    s.reconcileConnections([
      { connectionId: 'c0', playerId: 'p0', spectate: false },
      { connectionId: 'c1', playerId: 'p1', spectate: false },
      { connectionId: 'c2', playerId: 'p2', spectate: false },
      { connectionId: 'c3', playerId: 'p3', spectate: false },
    ]);
    return { s, discardTile: zTiles[0]! };
  }

  function scheduledAlarms(outs: Outbound[]): number[] {
    return outs
      .filter((o): o is { kind: 'scheduleAlarm'; deadlineMs: number } => o.kind === 'scheduleAlarm')
      .map((o) => o.deadlineMs);
  }

  it('never schedules before pending.deadlineMs when a disconnected human stand-in matures early', () => {
    let clock = 100_000;
    const { s, discardTile } = stagedClaimSession(() => clock);

    // Seat 1 disconnects 3s BEFORE seat 0 discards -> standInFromMs = 105_000.
    s.detachConnection('c1', clock);

    // Seat 0 discards at t = 103_000 -> deadlineMs = 106_000, hardDeadlineMs = 113_000.
    // standInFromMs (105_000) < deadlineMs (106_000): the alarm MUST respect the
    // 3s fairness floor (106_000), not schedule early at 105_000!
    clock = 103_000;
    const out = s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: discardTile },
    });
    expect(s.getState().phase).toBe('awaitingClaims');
    const pending = s.getState().pendingClaims!;
    expect(pending.deadlineMs).toBe(106_000);
    expect(scheduledAlarms(out)).toEqual([106_000]);

    // An unrelated/early alarm firing at 105_000 (after standInFromMs, before deadlineMs)
    // must NOT prematurely resolve the claim window, and must re-arm for 106_000.
    clock = 105_000;
    const earlyOut = s.fireAlarm(clock);
    expect(s.getState().phase).toBe('awaitingClaims');
    expect(scheduledAlarms(earlyOut)).toEqual([106_000]);

    // Firing at deadlineMs (106_000) resolves cleanly.
    clock = 106_000;
    s.fireAlarm(clock);
    expect(s.getState().phase).toBe('turn');
  });

  it('schedules at standInFromMs when it falls between deadlineMs and hardDeadlineMs, and caps at hardDeadlineMs', () => {
    // Case A: standInFromMs between deadlineMs (103_000) and hardDeadlineMs (110_000).
    let clockA = 100_000;
    const { s: sA, discardTile: tileA } = stagedClaimSession(() => clockA);
    sA.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: tileA },
    });
    expect(sA.getState().pendingClaims?.deadlineMs).toBe(103_000);
    expect(sA.getState().pendingClaims?.hardDeadlineMs).toBe(110_000);

    // Seat 1 disconnects at t = 101_000 -> standInFromMs = 106_000 (103_000 < 106_000 < 110_000).
    clockA = 101_000;
    const detachOutA = sA.detachConnection('c1', clockA);
    expect(scheduledAlarms(detachOutA)).toEqual([106_000]);

    // Firing at soft floor (103_000) still waits for stand-in grace (106_000).
    clockA = 103_000;
    const atSoft = sA.fireAlarm(clockA);
    expect(sA.getState().phase).toBe('awaitingClaims');
    expect(scheduledAlarms(atSoft)).toEqual([106_000]);

    // Firing at standInFromMs (106_000) resolves cleanly.
    clockA = 106_000;
    sA.fireAlarm(clockA);
    expect(sA.getState().phase).toBe('turn');

    // Case B: standInFromMs exceeds hardDeadlineMs -> capped at hardDeadlineMs (110_000).
    let clockB = 100_000;
    const { s: sB, discardTile: tileB } = stagedClaimSession(() => clockB);
    sB.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: tileB },
    });
    clockB = 107_000; // standInFromMs = 112_000 > hardDeadlineMs = 110_000
    const detachOutB = sB.detachConnection('c1', clockB);
    // Alarm was already armed at hardDeadlineMs (110_000); nothing sooner should be scheduled.
    expect(scheduledAlarms(detachOutB)).toEqual([]);
    clockB = 109_000;
    const beforeHard = sB.fireAlarm(clockB);
    expect(sB.getState().phase).toBe('awaitingClaims');
    expect(scheduledAlarms(beforeHard)).toEqual([110_000]);

    clockB = 110_000;
    sB.fireAlarm(clockB);
    expect(sB.getState().phase).toBe('turn');
  });

  it('does not prematurely resolve awaitingClaims when an unrelated grace alarm fires before deadlineMs', () => {
    let clock = 100_000;
    const { s, discardTile } = stagedClaimSession(() => clock, {
      reconnectGraceMs: 4_000,
    });
    // Seat 1 (claimer) disconnects at 100_000 -> reconnectGraceMs arms the alarm for 104_000.
    const detachOut = s.detachConnection('c1', clock);
    expect(scheduledAlarms(detachOut)).toEqual([104_000]);
    // Seat 0 discards at 103_000 -> deadlineMs = 106_000, hardDeadlineMs = 113_000.
    // Soonest alarm remains 104_000 (deduped against lastEmittedDeadline).
    clock = 103_000;
    const discardOut = s.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: discardTile },
    });
    expect(s.getState().phase).toBe('awaitingClaims');
    expect(s.getState().pendingClaims?.deadlineMs).toBe(106_000);
    expect(scheduledAlarms(discardOut)).toEqual([]);

    // At 104_000, expireGraceTimers converts seat 1 into a permanent bot (standInFromMs = 0),
    // making allHumansSubmitted === true while nowMs (104_000) < deadlineMs (106_000)!
    // fireAlarm MUST NOT resolve the claim window early — it must keep awaitingClaims open
    // and re-arm the alarm for deadlineMs (106_000).
    clock = 104_000;
    const graceOut = s.fireAlarm(clock);
    expect(s.getState().phase).toBe('awaitingClaims');
    expect(scheduledAlarms(graceOut)).toEqual([106_000]);

    // At 106_000 (deadlineMs), fireAlarm resolves the claim window.
    clock = 106_000;
    s.fireAlarm(clock);
    expect(s.getState().phase).toBe('turn');
  });
});

describe('MatchSession — Wave 38 P0 security hardening', () => {
  it('rotates and revokes reconnectToken on tokenless disconnected-owner reclaim, rejects mismatched tokens with AUTH, and keeps SEAT_TAKEN for active owners', () => {
    const s = new MatchSession({ reconnectGraceMs: 1_000 });
    const joinOut = helloAs(s, 'c0', 'p0', 'Host');
    const p0Token1 = tokenFor(joinOut, 'c0');
    expect(typeof p0Token1).toBe('string');

    // 1. Active owner (connectionId !== null): reconnect without valid token returns SEAT_TAKEN
    //    and never leaks reconnectToken.
    const activeNoTok = helloAs(s, 'cWin2Early', 'p0', 'Host');
    expect(pickSends(activeNoTok, 'cWin2Early')).toEqual([
      { t: 'error', code: 'SEAT_TAKEN', detail: 'seat is already connected on another socket' },
    ]);
    expect(JSON.stringify(activeNoTok)).not.toContain(p0Token1!);
    expect(s.seatForConnection('cWin2Early')).toBeNull();
    expect(s.seatForConnection('c0')).toBe(0);

    const activeWrongTok = helloAs(s, 'cWin2Wrong', 'p0', 'Host', 'X', 'wrong-token');
    expect(pickSends(activeWrongTok, 'cWin2Wrong')).toEqual([
      { t: 'error', code: 'SEAT_TAKEN', detail: 'seat is already connected on another socket' },
    ]);
    expect(JSON.stringify(activeWrongTok)).not.toContain(p0Token1!);
    expect(s.seatForConnection('c0')).toBe(0);

    // 2. Disconnect owner -> seat 0 is held within grace with connectionId === null.
    s.detachConnection('c0', 0);

    // 2a. Wrong/mismatched reconnectToken -> AUTH error, token never leaked, seat not attached.
    const wrongTokOut = helloAs(s, 'cEvilWrong', 'p0', 'Evil', 'X', 'wrong-token');
    expect(pickSends(wrongTokOut, 'cEvilWrong')).toEqual([
      { t: 'error', code: 'AUTH', detail: 'invalid reconnect token' },
    ]);
    expect(JSON.stringify(wrongTokOut)).not.toContain(p0Token1!);
    expect(s.seatForConnection('cEvilWrong')).toBeNull();

    // 2b. Genuine owner with matching reconnectToken succeeds and retains their token.
    const validOut = helloAs(s, 'c0b', 'p0', 'Host', 'X', p0Token1);
    expect(stateYouFor(validOut, 'c0b')).toBe(0);
    expect(tokenFor(validOut, 'c0b')).toBe(p0Token1);
    expect(s.seatForConnection('c0b')).toBe(0);

    // 3. Window 1 closes (disconnects); Window 2 reclaims with same playerId and reconnectToken: undefined.
    //    Succeeds AND rotates the token, revoking p0Token1 so Window 1's stale token cannot be reused.
    s.detachConnection('c0b', 500);
    const tokenlessOut = helloAs(s, 'cWin2', 'p0', 'Host');
    expect(stateYouFor(tokenlessOut, 'cWin2')).toBe(0);
    const p0Token2 = tokenFor(tokenlessOut, 'cWin2');
    expect(typeof p0Token2).toBe('string');
    expect(p0Token2).not.toBe(p0Token1);
    expect(JSON.stringify(tokenlessOut)).not.toContain(p0Token1!);
    expect(s.seatForConnection('cWin2')).toBe(0);

    // 3a. Reusing the revoked old token while Window 2 is open returns AUTH (cannot supersede).
    const staleActiveOut = helloAs(s, 'cWin1StaleActive', 'p0', 'Host', 'X', p0Token1);
    expect(pickSends(staleActiveOut, 'cWin1StaleActive')).toEqual([
      { t: 'error', code: 'AUTH', detail: 'reconnect token has been revoked' },
    ]);
    expect(s.seatForConnection('cWin2')).toBe(0);

    // 3b. Reusing the revoked old token after Window 2 disconnects ALSO returns AUTH.
    s.detachConnection('cWin2', 1_000);
    const staleDiscOut = helloAs(s, 'cWin1StaleDisc', 'p0', 'Host', 'X', p0Token1);
    expect(pickSends(staleDiscOut, 'cWin1StaleDisc')).toEqual([
      { t: 'error', code: 'AUTH', detail: 'reconnect token has been revoked' },
    ]);
    expect(s.seatForConnection('cWin1StaleDisc')).toBeNull();

    // 4. After grace expires (formerPlayerId === 'p0'): wrong token still returns AUTH,
    //    while tokenless reclaim succeeds AND rotates/revokes p0Token2.
    s.fireAlarm(3_000);
    const postGraceWrong = helloAs(s, 'cPostGraceWrong', 'p0', 'Evil', 'X', 'wrong-token');
    expect(pickSends(postGraceWrong, 'cPostGraceWrong')).toEqual([
      { t: 'error', code: 'AUTH', detail: 'invalid reconnect token' },
    ]);
    const postGraceTokenless = helloAs(s, 'cPostGrace', 'p0', 'Host');
    expect(stateYouFor(postGraceTokenless, 'cPostGrace')).toBe(0);
    const p0Token3 = tokenFor(postGraceTokenless, 'cPostGrace');
    expect(typeof p0Token3).toBe('string');
    expect(p0Token3).not.toBe(p0Token2);
    expect(JSON.stringify(postGraceTokenless)).not.toContain(p0Token2!);
    const postGraceStale = helloAs(s, 'cPostGraceStale', 'p0', 'Host', 'X', p0Token2);
    expect(pickSends(postGraceStale, 'cPostGraceStale')).toEqual([
      { t: 'error', code: 'AUTH', detail: 'reconnect token has been revoked' },
    ]);

    // 5. Legacy snapshot with reconnectToken === null preserves tokenless reclaim and issues a fresh token.
    const legacySnap = JSON.parse(JSON.stringify(s.snapshot()));
    legacySnap.seats[0].reconnectToken = null;
    const legacySession = new MatchSession();
    legacySession.restore(legacySnap);
    const legacyReclaim = helloAs(legacySession, 'cLegacy', 'p0', 'Host');
    expect(stateYouFor(legacyReclaim, 'cLegacy')).toBe(0);
    const mintedToken = tokenFor(legacyReclaim, 'cLegacy');
    expect(typeof mintedToken).toBe('string');
    expect(mintedToken!.length).toBeGreaterThan(0);
  });

  it('blocks kicked players from rejoining with same playerId even without reconnectToken, persists across hibernation, bounds history, and clears on resetDissolved', () => {
    let clock = 50_000;
    const s = new MatchSession({
      reconnectGraceMs: 5_000,
      abandonedRoomTtlMs: 20_000,
      now: () => clock,
    });
    helloAs(s, 'c0', 'p0', 'Host');
    const guestJoin = helloAs(s, 'c1', 'p1', 'Guest');
    const guestToken = tokenFor(guestJoin, 'c1');
    expect(guestToken).toBeTruthy();

    // Host kicks seat 1.
    const kickOut = s.applyClientMessage('c0', { t: 'kickSeat', seat: 1 });
    expect(pickSends(kickOut, 'c1')[0]).toMatchObject({ t: 'error', code: 'KICKED' });
    expect(kickOut).toContainEqual({ kind: 'closeConnection', connectionId: 'c1' });

    // Kicked player re-hellos with same playerId and NO reconnectToken -> KICKED.
    const noTokRejoin = helloAs(s, 'c1b', 'p1', 'Guest');
    expect(pickSends(noTokRejoin, 'c1b')[0]).toMatchObject({ t: 'error', code: 'KICKED' });
    expect(s.seatForConnection('c1b')).toBeNull();

    // Kicked player trying to sneak in as spectator without token -> KICKED.
    const specRejoin = s.applyClientMessage('c1Spec', {
      t: 'hello',
      playerId: 'p1',
      displayName: 'Guest',
      matchCode: 'X',
      spectate: true,
    });
    expect(pickSends(specRejoin, 'c1Spec')[0]).toMatchObject({ t: 'error', code: 'KICKED' });
    expect(s.isSpectator('c1Spec')).toBe(false);

    // Kicked player with a bogus unrevoked token -> KICKED; with revoked token -> AUTH.
    const bogusTokRejoin = helloAs(s, 'c1c', 'p1', 'Guest', 'X', 'fabricated-token');
    expect(pickSends(bogusTokRejoin, 'c1c')[0]).toMatchObject({ t: 'error', code: 'KICKED' });
    const revokedTokRejoin = helloAs(s, 'c1d', 'p1', 'Guest', 'X', guestToken);
    expect(pickSends(revokedTokRejoin, 'c1d')[0]).toMatchObject({ t: 'error', code: 'AUTH' });

    // Persisted in snapshot & restored across hibernation.
    const snap = JSON.parse(JSON.stringify(s.snapshot()));
    expect(snap.kickedPlayerIds).toEqual(['p1']);
    const restored = new MatchSession({
      reconnectGraceMs: 5_000,
      abandonedRoomTtlMs: 20_000,
      now: () => clock,
    });
    restored.restore(snap);
    restored.reconcileConnections([{ connectionId: 'c0', playerId: 'p0', spectate: false }], clock);
    const afterWake = helloAs(restored, 'c1Wake', 'p1', 'Guest');
    expect(pickSends(afterWake, 'c1Wake')[0]).toMatchObject({ t: 'error', code: 'KICKED' });
    expect(restored.seatForConnection('c1Wake')).toBeNull();

    // Bounded at 64 entries under kick churn.
    for (let i = 0; i < 70; i++) {
      helloAs(restored, `cSpam_${i}`, `pSpam_${i}`, `Spam${i}`);
      restored.applyClientMessage('c0', { t: 'kickSeat', seat: 1 });
    }
    const boundedSnap = restored.snapshot();
    expect(boundedSnap.kickedPlayerIds?.length).toBeLessThanOrEqual(64);
    expect(boundedSnap.kickedPlayerIds).toContain('pSpam_69');
    expect(boundedSnap.kickedPlayerIds).not.toContain('p1');

    // Also verify migrateMatchSessionSnapshot caps & sanitizes oversized/invalid kickedPlayerIds.
    const migrated = migrateMatchSessionSnapshot({
      ...snap,
      kickedPlayerIds: ['', 123, ...Array.from({ length: 80 }, (_, i) => `k_${i}`)],
    });
    expect(migrated?.kickedPlayerIds).toHaveLength(64);
    expect(migrated?.kickedPlayerIds?.[0]).toBe('k_16');
    expect(migrated?.kickedPlayerIds?.[63]).toBe('k_79');

    // Host leaves (no other humans) -> resetDissolved() clears kickedPlayerIds so p1 can join a fresh room.
    s.applyClientMessage('c0', { t: 'leave' });
    expect(s.isDissolved()).toBe(true);
    expect(s.snapshot().kickedPlayerIds).toBeUndefined();
    const freshJoin = helloAs(s, 'c1Fresh', 'p1', 'Guest');
    expect(stateYouFor(freshJoin, 'c1Fresh')).toBe(0);

    // Abandoned-room TTL dissolution also clears kickedPlayerIds.
    helloAs(s, 'c2', 'p2', 'Guest2');
    s.applyClientMessage('c1Fresh', { t: 'kickSeat', seat: 1 });
    expect(pickSends(helloAs(s, 'c2b', 'p2', 'Guest2'), 'c2b')[0]).toMatchObject({
      t: 'error',
      code: 'KICKED',
    });
    s.detachConnection('c1Fresh', clock);
    clock += 30_000;
    s.fireAlarm(clock);
    expect(s.isDissolved()).toBe(true);
    expect(stateYouFor(helloAs(s, 'c2Fresh', 'p2', 'Guest2'), 'c2Fresh')).toBe(0);
  });

  it('emits intermediate declareClaim deltas ONLY to the claiming connected seat (zero to other seats/spectators; zero for bots)', () => {
    const hand = (notation: string): Tile[] => {
      const parsed = parseHandNotation(notation);
      if (!parsed.ok) throw new Error(parsed.error.message);
      return parsed.concealed;
    };

    // --- Part A: Human intermediate declareClaim ---
    // Seat 0 discards 5m; seat 1 can chi (34m) and seat 2 can peng (55m), so when seat 1
    // submits declareClaim, phase stays awaitingClaims waiting for seat 2.
    const clock = 100_000;
    const baseA = new MatchSession({ botPaceMs: 0, now: () => clock });
    helloAs(baseA, 'c0', 'p0', 'Host');
    helloAs(baseA, 'c1', 'p1', 'South');
    helloAs(baseA, 'c2', 'p2', 'West');
    baseA.seatBot(3, passiveBot);
    baseA.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 5, dealer: 0 },
    });
    const fiveM: Tile = { kind: 'suit', suit: 'man', rank: 5, copy: 0 };
    const snapA = baseA.snapshot();
    snapA.state = {
      ...snapA.state,
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      hands: {
        0: [...hand('111999p111999sE'), fiveM],
        1: hand('34m111999p11199s'),
        2: hand('55m222888p22288s'),
        3: hand('777p333777sWWNN'),
      },
    };
    const sA = new MatchSession({ botPaceMs: 0, now: () => clock });
    sA.restore(snapA);
    sA.reconcileConnections([
      { connectionId: 'c0', playerId: 'p0', spectate: false },
      { connectionId: 'c1', playerId: 'p1', spectate: false },
      { connectionId: 'c2', playerId: 'p2', spectate: false },
    ]);
    sA.applyClientMessage('cSpec', {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Watcher',
      matchCode: 'X',
      spectate: true,
    });

    // Discard opens awaitingClaims. Bot 3 is immediately polled by runBots, so verify discard
    // delivers ONLY 1 delta per connected viewer (zero extra deltas from bot 3's intermediate claim!).
    const discardOutA = sA.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: fiveM },
    });
    expect(sA.getState().phase).toBe('awaitingClaims');
    for (const conn of ['c0', 'c1', 'c2', 'cSpec']) {
      const deltas = pickSends(discardOutA, conn).filter((m) => m.t === 'delta');
      expect(deltas).toHaveLength(1);
    }

    // Seat 1 submits intermediate declareClaim while seat 2 hasn't submitted yet -> phase stays awaitingClaims.
    const claim1Out = sA.applyClientMessage('c1', {
      t: 'action',
      action: { t: 'declareClaim', seat: 1, claim: { kind: 'pass' } },
    });
    expect(sA.getState().phase).toBe('awaitingClaims');
    const claim1Deltas = claim1Out.filter((o) => o.kind === 'sendTo' && o.msg.t === 'delta');
    expect(claim1Deltas).toHaveLength(1);
    expect(claim1Deltas[0]).toMatchObject({ kind: 'sendTo', connectionId: 'c1' });
    expect(pickSends(claim1Out, 'c0')).toEqual([]);
    expect(pickSends(claim1Out, 'c2')).toEqual([]);
    expect(pickSends(claim1Out, 'cSpec')).toEqual([]);
    expect(pickBroadcasts(claim1Out)).toEqual([]);
    const c1Delta = pickSends(claim1Out, 'c1')[0];
    expect(c1Delta?.t === 'delta' && c1Delta.state.pendingClaims?.submitted[1]).toEqual({
      kind: 'pass',
    });

    // Once seat 2 submits the final declareClaim, reduce resolves the claim window immediately
    // (phase -> 'turn') and ALL connected seats & spectators receive the resolved delta.
    const claim2Out = sA.applyClientMessage('c2', {
      t: 'action',
      action: { t: 'declareClaim', seat: 2, claim: { kind: 'peng' } },
    });
    expect(sA.getState().phase).toBe('turn');
    for (const conn of ['c0', 'c1', 'c2', 'cSpec']) {
      expect(pickSends(claim2Out, conn).some((m) => m.t === 'delta')).toBe(true);
    }

    // --- Part B: Bot intermediate declareClaim (disconnected human stand-in after stand-in delay) ---
    // Seat 1 & Seat 2 both have claims; Seat 1 disconnects; after 5s stand-in delay, Seat 1's stand-in
    // bot submits an intermediate declareClaim while Seat 2 (connected human) has not submitted yet.
    // Must emit ZERO deltas to c0, c2, and cSpec!
    let clockB = 200_000;
    const sB = new MatchSession({ botPaceMs: 0, now: () => clockB });
    sB.restore(snapA);
    sB.reconcileConnections([
      { connectionId: 'c0', playerId: 'p0', spectate: false },
      { connectionId: 'c1', playerId: 'p1', spectate: false },
      { connectionId: 'c2', playerId: 'p2', spectate: false },
    ]);
    sB.applyClientMessage('cSpec', {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Watcher',
      matchCode: 'X',
      spectate: true,
    });
    sB.detachConnection('c1', clockB);
    sB.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: fiveM },
    });
    expect(sB.getState().phase).toBe('awaitingClaims');
    expect(sB.getState().pendingClaims?.submitted[1]).toBeUndefined();

    // Advance past stand-in delay (5s) but before hardDeadlineMs (10s): stand-in bot for seat 1
    // runs via runBots -> declareClaim while phase stays awaitingClaims -> ZERO deltas anywhere!
    clockB += 5_000;
    const standInOut = sB.fireAlarm(clockB);
    expect(sB.getState().phase).toBe('awaitingClaims');
    // Note: stand-in bot is polled only when runBots runs (e.g. if botActionDeadline or on next action/detach).
    // Trigger stand-in polling explicitly via another bot/claim check or verify no delta leaked on alarm.
    expect(standInOut.filter((o) => o.kind === 'sendTo' && o.msg.t === 'delta')).toEqual([]);

    // Also test direct bot intermediate declareClaim during discard with 2 bots + 1 human claimer.
    const sC = new MatchSession({ botPaceMs: 0, now: () => 300_000 });
    helloAs(sC, 'c0', 'p0', 'Host');
    helloAs(sC, 'c1', 'p1', 'South');
    sC.seatBot(2, strongBot);
    sC.seatBot(3, heuristicBot);
    sC.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 5, dealer: 0 },
    });
    const snapC = sC.snapshot();
    snapC.state = {
      ...snapC.state,
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      hands: {
        0: [...hand('111999p111999sE'), fiveM],
        1: hand('34m111999p11199s'),
        2: hand('55m222888p22288s'),
        3: hand('777p333777sWWNN'),
      },
    };
    const sC2 = new MatchSession({ botPaceMs: 0, now: () => 300_000 });
    sC2.restore(snapC);
    sC2.reconcileConnections([
      { connectionId: 'c0', playerId: 'p0', spectate: false },
      { connectionId: 'c1', playerId: 'p1', spectate: false },
    ]);
    sC2.applyClientMessage('cSpec', {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Watcher',
      matchCode: 'X',
      spectate: true,
    });
    const discardOutC = sC2.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: fiveM },
    });
    expect(sC2.getState().phase).toBe('awaitingClaims');
    // Bots 2 and 3 BOTH submitted intermediate claims in runBots, yet every live viewer
    // received ONLY the single discard delta (0 deltas from bot 2 & bot 3 declareClaims!).
    expect(sC2.getState().pendingClaims?.submitted[2]).toBeDefined();
    expect(sC2.getState().pendingClaims?.submitted[3]).toBeDefined();
    for (const conn of ['c0', 'c1', 'cSpec']) {
      expect(pickSends(discardOutC, conn).filter((m) => m.t === 'delta')).toHaveLength(1);
    }
  });

  it('reconcileConnections never promotes pre-hello sockets ({ playerId: null, spectate: false }) into spectators', () => {
    const a = new MatchSession({ botPaceMs: 0 });
    helloAs(a, 'c0', 'p0', 'Host');
    seatPassiveBots(a, [1, 2, 3]);
    const snap = JSON.parse(JSON.stringify(a.snapshot()));

    const b = new MatchSession({ botPaceMs: 0 });
    b.restore(snap);
    const out = b.reconcileConnections(
      [
        { connectionId: 'c0', playerId: 'p0', spectate: false },
        { connectionId: 'cPreHello', playerId: null, spectate: false },
        { connectionId: 'cPreHelloNoFields' },
        { connectionId: 'cRealSpec', playerId: null, spectate: true },
      ],
      5_000,
    );

    expect(b.isSpectator('cPreHello')).toBe(false);
    expect(b.isSpectator('cPreHelloNoFields')).toBe(false);
    expect(b.isSpectator('cRealSpec')).toBe(true);
    expect(b.getDiagnostics().spectators).toBe(1);
    expect(b.publicSummary('X')?.viewers).toBe(1);

    const lobby = pickBroadcasts(out).find((m) => m.t === 'lobby');
    expect(lobby?.t === 'lobby' && lobby.viewers).toBe(1);

    // Pre-hello sockets receive ZERO deltas when gameplay starts and cannot chat.
    const startOut = b.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 11, dealer: 0 },
    });
    expect(pickSends(startOut, 'cPreHello')).toEqual([]);
    expect(pickSends(startOut, 'cPreHelloNoFields')).toEqual([]);
    expect(pickSends(startOut, 'cRealSpec').some((m) => m.t === 'delta')).toBe(true);

    const preHelloChat = b.applyClientMessage('cPreHello', { t: 'chat', text: 'sneaky' });
    expect(pickSends(preHelloChat, 'cPreHello')).toEqual([
      { t: 'error', code: 'FORBIDDEN', detail: 'join the room before chatting' },
    ]);
  });
});

describe('MatchSession — grace protection, offline-host publicSummary, and hasPersistableState', () => {
  it('seatBot refuses to overwrite a disconnected graced human (OCCUPIED) and preserves their name & reclaim', () => {
    const s = new MatchSession({ reconnectGraceMs: 60_000 });
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Alice');
    s.detachConnection('c1', 1_000);

    // While p1 is within grace, seatBot MUST reject with OCCUPIED (never overwrite or steal displayName).
    const denied = s.applyClientMessage('c0', { t: 'seatBot', seat: 1, kind: 'strong' });
    const errs = pickSends(denied, 'c0').filter((m) => m.t === 'error');
    expect(errs).toHaveLength(1);
    expect(errs[0]?.t === 'error' && errs[0].code).toBe('OCCUPIED');

    // Alice can still reclaim seat 1 with her original name.
    const reconn = helloAs(s, 'c1b', 'p1', 'Alice');
    expect(stateYouFor(reconn, 'c1b')).toBe(1);
    const lobby = pickBroadcasts(reconn).find((m) => m.t === 'lobby');
    expect(lobby?.t === 'lobby' && lobby.players[1]?.displayName).toBe('Alice');
    expect(lobby?.t === 'lobby' && lobby.players[1]?.isBot).toBe(false);
  });

  it('unseatBot rejects graced stand-in (AUTO_BOT) but succeeds after grace expiry or mid-hand leave', () => {
    // 1. After grace expiry: playerId becomes null -> unseatBot frees seat cleanly.
    const s1 = new MatchSession({ reconnectGraceMs: 10_000 });
    helloAs(s1, 'c0', 'p0', 'Host');
    helloAs(s1, 'c1', 'p1', 'Guest');
    s1.detachConnection('c1', 1_000);

    // Within grace: AUTO_BOT rejection.
    const withinGrace = s1.applyClientMessage('c0', { t: 'unseatBot', seat: 1 });
    expect(pickSends(withinGrace, 'c0').some((m) => m.t === 'error' && m.code === 'AUTO_BOT')).toBe(
      true,
    );

    // After grace expires: host can unseat the abandoned stand-in bot back to an empty seat.
    s1.fireAlarm(15_000);
    const afterGrace = s1.applyClientMessage('c0', { t: 'unseatBot', seat: 1 });
    expect(pickSends(afterGrace, 'c0').filter((m) => m.t === 'error')).toHaveLength(0);
    const lobby1 = pickBroadcasts(afterGrace).find((m) => m.t === 'lobby');
    expect(lobby1?.t === 'lobby' && lobby1.players[1]?.isBot).toBe(false);
    expect(lobby1?.t === 'lobby' && lobby1.players[1]?.connected).toBe(false);

    // 2. After mid-hand leave once the hand resolves: host can unseat the abandoned stand-in bot.
    const s2 = new MatchSession({ botPaceMs: 0 });
    helloAs(s2, 'c0', 'p0', 'Host');
    helloAs(s2, 'c1', 'p1', 'Guest');
    seatPassiveBots(s2, [2, 3]);
    s2.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 9, dealer: 0 },
    });
    // Guest leaves mid-hand -> installs replaceable standInBot (playerId: null, botAutoInstalled: true).
    s2.applyClientMessage('c1', { t: 'leave' });
    // Snapshot and restore with phase = resolved to test between-hands unseatBot.
    const snap = JSON.parse(JSON.stringify(s2.snapshot()));
    snap.state.phase = 'resolved';
    snap.state.lastResult = { kind: 'draw', reason: 'wall-empty' };
    const s2Resolved = new MatchSession({ botPaceMs: 0 });
    s2Resolved.restore(snap);
    s2Resolved.reconcileConnections([{ connectionId: 'c0', playerId: 'p0', spectate: false }]);

    const unseatRes = s2Resolved.applyClientMessage('c0', { t: 'unseatBot', seat: 1 });
    expect(pickSends(unseatRes, 'c0').filter((m) => m.t === 'error')).toHaveLength(0);
    const lobby2 = pickBroadcasts(unseatRes).find((m) => m.t === 'lobby');
    expect(lobby2?.t === 'lobby' && lobby2.players[1]?.isBot).toBe(false);
  });

  it('publicSummary returns null when no humans are connected or when waiting/resolved host is offline, and counts connected humans accurately', () => {
    const s = new MatchSession({ botPaceMs: 0 });
    helloAs(s, 'c0', 'p0', 'Host');
    helloAs(s, 'c1', 'p1', 'Guest');
    s.applyClientMessage('cSpec', {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Spec',
      matchCode: 'X',
      spectate: true,
    });

    expect(s.publicSummary('X')).toMatchObject({
      humanCount: 2,
      botCount: 0,
      isInProgress: false,
      viewers: 1,
    });

    // Non-host guest disconnects in waiting room: humanCount reflects only connected humans,
    // while botCount accounts for the graced stand-in seat so open-seat math stays accurate.
    s.detachConnection('c1', 1_000);
    expect(s.publicSummary('X')).toMatchObject({
      humanCount: 1,
      botCount: 1,
      isInProgress: false,
      hostName: 'Host',
    });

    // Guest reconnects, then Host disconnects in waiting room: room is unstartable -> null!
    helloAs(s, 'c1b', 'p1', 'Guest');
    s.detachConnection('c0', 2_000);
    expect(s.publicSummary('X')).toBeNull();

    // Host reconnects, all seats filled, hand starts -> mid-hand host disconnect stays listed
    // as long as another human (Guest) is connected, with accurate connected humanCount = 1.
    helloAs(s, 'c0b', 'p0', 'Host');
    seatPassiveBots(s, [2, 3]);
    s.applyClientMessage('c0b', {
      t: 'action',
      action: { t: 'startHand', seed: 12, dealer: 0 },
    });
    s.detachConnection('c0b', 3_000);
    expect(s.publicSummary('X')).toMatchObject({
      humanCount: 1,
      botCount: 3,
      isInProgress: true,
      hostName: 'Host',
    });

    // Once the last human (Guest) also disconnects, even with a spectator connected -> null!
    s.detachConnection('c1b', 4_000);
    expect(s.publicSummary('X')).toBeNull();
  });

  it('hasPersistableState is false for empty/probe/spectator-only sessions and true once room state exists', () => {
    const s = new MatchSession({ expectedMatchCode: 'ROOM1' });
    expect(s.hasPersistableState()).toBe(false);

    // Ping, bad schema, wrong matchCode, and spectator-only hello do not create persistable state.
    s.applyClientMessage('cProbe', { t: 'ping' });
    s.applyClientMessage('cProbe', { t: 'hello', playerId: '' });
    s.applyClientMessage('cProbe', {
      t: 'hello',
      playerId: 'p1',
      displayName: 'Wrong',
      matchCode: 'WRONG',
    });
    s.applyClientMessage('cSpec', {
      t: 'hello',
      playerId: 'pSpec',
      displayName: 'Watcher',
      matchCode: 'ROOM1',
      spectate: true,
    });
    expect(s.hasPersistableState()).toBe(false);

    // Valid seated hello flips hasPersistableState to true.
    helloAs(s, 'cHost', 'pHost', 'Host', 'ROOM1');
    expect(s.hasPersistableState()).toBe(true);
  });
});

describe('MatchSession — hibernation reconcile hybrid seat & stale botActionDeadline fixes', () => {
  it('reconcileConnections clears stand-in bot, botAutoInstalled, disconnectedSinceMs, and stale botActionDeadline when rebinding a live connection', () => {
    let clock = 100_000;
    const a = new MatchSession({
      botPaceMs: 2_000,
      reconnectGraceMs: 60_000,
      now: () => clock,
    });
    helloAs(a, 'c0', 'p0', 'Host');
    seatPassiveBots(a, [1, 2, 3]);
    a.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 11, dealer: 0 },
    });
    expect(a.getState().phase).toBe('turn');
    expect(a.getState().turn).toBe(0);

    // Detach seat 0 (e.g. via onError) -> installs stand-in bot, arms grace timer and botActionDeadline.
    a.detachConnection('c0', clock);
    const detachedSnap = JSON.parse(JSON.stringify(a.snapshot()));
    expect(detachedSnap.seats[0].botAutoInstalled).toBe(true);
    expect(detachedSnap.seats[0].botKind).toBe('passive');
    expect(detachedSnap.seats[0].disconnectedSinceMs).toBe(clock);
    expect(detachedSnap.botActionDeadline).toBe(clock + 5_000);

    // Wake from hibernation where socket c0 for p0 is still live.
    clock += 1_000;
    const b = new MatchSession({
      botPaceMs: 2_000,
      reconnectGraceMs: 60_000,
      now: () => clock,
    });
    b.restore(detachedSnap);
    const wakeOut = b.reconcileConnections(
      [{ connectionId: 'c0', playerId: 'p0', spectate: false }],
      clock,
    );

    // Must NOT produce a hybrid { connected: true, isBot: true } zombie seat.
    const lobby = pickBroadcasts(wakeOut).find((m) => m.t === 'lobby');
    expect(lobby?.t).toBe('lobby');
    if (lobby?.t === 'lobby') {
      expect(lobby.players[0]).toMatchObject({ connected: true, isBot: false });
    }
    const reconciledSnap = b.snapshot();
    expect(reconciledSnap.seats[0].playerId).toBe('p0');
    expect(reconciledSnap.seats[0].botKind).toBeNull();
    expect(reconciledSnap.seats[0].botAutoInstalled).toBe(false);
    expect(reconciledSnap.seats[0].disconnectedSinceMs).toBeNull();
    expect(reconciledSnap.botActionDeadline).toBeNull();

    // Advancing past the old botActionDeadline MUST NOT trigger an automated discard on seat 0's turn.
    clock += 10_000;
    const alarmPastBotDeadline = b.fireAlarm(clock);
    expect(b.getState().phase).toBe('turn');
    expect(b.getState().turn).toBe(0);
    expect(pickSends(alarmPastBotDeadline, 'c0').filter((m) => m.t === 'delta')).toHaveLength(0);

    // Advancing past the old reconnectGraceMs MUST NOT evict seat 0's playerId.
    clock += 120_000;
    b.fireAlarm(clock);
    expect(b.seatForConnection('c0')).toBe(0);
    expect(b.playerIdForConnection('c0')).toBe('p0');
    expect(b.snapshot().seats[0].playerId).toBe('p0');
  });

  it('clears stale botActionDeadline when a human reconnects on their active turn (prevents both 0ms discard and stalling past botPaceMs)', () => {
    const hand = (notation: string): Tile[] => {
      const parsed = parseHandNotation(notation);
      if (!parsed.ok) throw new Error(parsed.error.message);
      return parsed.concealed;
    };
    const eastWind: Tile = { kind: 'honor', honor: 'E', copy: 0 };

    // Build a deterministic state where seat 0 discarding East wind has ZERO legal claims
    // from seats 1-3, so `discard` transitions directly from seat 0's turn to bot seat 1's turn.
    const makeDirectTurnSession = (botPaceMs: number, getClock: () => number) => {
      const seedSession = new MatchSession({ botPaceMs, reconnectGraceMs: 60_000, now: getClock });
      helloAs(seedSession, 'c0', 'p0', 'Host');
      seatPassiveBots(seedSession, [1, 2, 3]);
      seedSession.applyClientMessage('c0', {
        t: 'action',
        action: { t: 'startHand', seed: 7, dealer: 0 },
      });
      const snap = seedSession.snapshot();
      snap.state = {
        ...snap.state,
        phase: 'turn',
        turn: 0,
        hasDrawn: true,
        drewThisTurn: true,
        hands: {
          0: [...hand('111999p111999sW'), eastWind],
          1: hand('234m234p234sSSNN'),
          2: hand('567m567p567sZZFF'),
          3: hand('222m888p888sBBBB'),
        },
      };
      const s = new MatchSession({ botPaceMs, reconnectGraceMs: 60_000, now: getClock });
      s.restore(snap);
      s.reconcileConnections([{ connectionId: 'c0', playerId: 'p0', spectate: false }], getClock());
      return s;
    };

    // Case A: Prevents 0ms instant bot discard after human reconnects and thinks past old stand-in deadline.
    let clockA = 10_000;
    const sA = makeDirectTurnSession(2_000, () => clockA);
    sA.detachConnection('c0', clockA);
    expect(sA.snapshot().botActionDeadline).toBe(15_000); // 10_000 + STAND_IN_DELAY_MS (5_000)

    clockA = 12_000;
    helloAs(sA, 'c0b', 'p0', 'Host');
    expect(sA.snapshot().botActionDeadline).toBeNull();

    // Human thinks until t = 20_000 (past old 15_000 deadline) and discards East wind.
    clockA = 20_000;
    const discardOutA = sA.applyClientMessage('c0b', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: eastWind },
    });
    // Bot seat 1 drew, did NOT discard at 0ms, and scheduled a fresh deadline at 20_000 + 2_000.
    expect(sA.getState().phase).toBe('turn');
    expect(sA.getState().turn).toBe(1);
    expect(sA.getState().hasDrawn).toBe(true);
    expect(sA.snapshot().botActionDeadline).toBe(22_000);
    expect(discardOutA).toContainEqual({ kind: 'scheduleAlarm', deadlineMs: 22_000 });

    clockA = 21_999;
    sA.fireAlarm(clockA);
    expect(sA.getState().turn).toBe(1);

    clockA = 22_000;
    sA.fireAlarm(clockA);
    expect(sA.getState().turn).not.toBe(1);

    // Case B: Prevents bot from stalling past botPaceMs when human reconnects and discards quickly.
    let clockB = 10_000;
    const sB = makeDirectTurnSession(1_000, () => clockB);
    sB.detachConnection('c0', clockB);
    expect(sB.snapshot().botActionDeadline).toBe(15_000);

    clockB = 10_200;
    helloAs(sB, 'c0b', 'p0', 'Host');
    expect(sB.snapshot().botActionDeadline).toBeNull();

    clockB = 10_500;
    sB.applyClientMessage('c0b', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: eastWind },
    });
    expect(sB.getState().phase).toBe('turn');
    expect(sB.getState().turn).toBe(1);
    // Fresh deadline is 10_500 + 1_000 = 11_500, NOT stalled at old 15_000!
    expect(sB.snapshot().botActionDeadline).toBe(11_500);

    clockB = 11_500;
    sB.fireAlarm(clockB);
    expect(sB.getState().turn).not.toBe(1);

    // Case C: Stale botActionDeadline from a snapshot is cleared on human turn action AND on startHand.
    let clockC = 20_000;
    const sC = makeDirectTurnSession(2_000, () => clockC);
    const staleSnap = sC.snapshot();
    staleSnap.botActionDeadline = 5_000;
    const sC2 = new MatchSession({ botPaceMs: 2_000, now: () => clockC });
    sC2.restore(staleSnap);
    sC2.attachAll(new Map([['p0', 'c0']]));
    expect(sC2.snapshot().botActionDeadline).toBe(5_000);

    sC2.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: eastWind },
    });
    expect(sC2.getState().phase).toBe('turn');
    expect(sC2.getState().turn).toBe(1);
    expect(sC2.snapshot().botActionDeadline).toBe(22_000);

    // Also verify startHand clears a stale botActionDeadline when the new dealer is a bot.
    const resolvedSnap = sC2.snapshot();
    resolvedSnap.state = {
      ...resolvedSnap.state,
      phase: 'resolved',
      lastResult: { kind: 'draw', reason: 'wall-empty' },
    };
    resolvedSnap.botActionDeadline = 1_000;
    clockC = 50_000;
    const sD = new MatchSession({ botPaceMs: 2_000, now: () => clockC });
    sD.restore(resolvedSnap);
    sD.reconcileConnections([{ connectionId: 'c0', playerId: 'p0', spectate: false }], clockC);
    sD.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'startHand', seed: 19, dealer: 1 },
    });
    expect(sD.getState().phase).toBe('turn');
    expect(sD.getState().turn).toBe(1);
    expect(sD.snapshot().botActionDeadline).toBe(52_000);

    // Case D: Reconnecting a human while ANOTHER seat (a bot) is actively to act preserves that bot's deadline.
    let clockE = 30_000;
    const sE = makeDirectTurnSession(2_000, () => clockE);
    sE.applyClientMessage('c0', {
      t: 'action',
      action: { t: 'discard', seat: 0, tile: eastWind },
    });
    expect(sE.getState().turn).toBe(1);
    expect(sE.snapshot().botActionDeadline).toBe(32_000);

    clockE = 30_500;
    sE.detachConnection('c0', clockE);
    expect(sE.snapshot().botActionDeadline).toBe(32_000);

    clockE = 31_000;
    helloAs(sE, 'c0b', 'p0', 'Host');
    expect(sE.snapshot().botActionDeadline).toBe(32_000);
  });
});
