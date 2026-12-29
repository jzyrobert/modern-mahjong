import type { ServerMessage } from '@mahjong/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { Outbound } from '../src/index.js';
import { DEFAULT_QUICK_MATCH_COUNTDOWN_MS } from '../src/MatchSession.js';
import { MatchSession } from './_session.js';

function pickBroadcasts(outs: Outbound[]): ServerMessage[] {
  return outs.filter((o) => o.kind === 'broadcast').map((o) => (o as { msg: ServerMessage }).msg);
}

function lastLobby(outs: Outbound[]) {
  const lobbies = pickBroadcasts(outs).filter((m) => m.t === 'lobby');
  return lobbies[lobbies.length - 1];
}

function lastState(outs: Outbound[]) {
  const states = pickBroadcasts(outs).filter((m) => m.t === 'state');
  return states[states.length - 1];
}

function hello(
  session: MatchSession,
  connectionId: string,
  playerId: string,
  opts?: { quickMatch?: boolean; matchCode?: string; spectate?: boolean },
): Outbound[] {
  return session.applyClientMessage(connectionId, {
    t: 'hello',
    playerId,
    displayName: playerId,
    matchCode: opts?.matchCode ?? 'QM001',
    ...(opts?.quickMatch !== undefined ? { quickMatch: opts.quickMatch } : {}),
    ...(opts?.spectate !== undefined ? { spectate: opts.spectate } : {}),
  });
}

/** Where the `state` sent to `connectionId` puts it, or undefined if it got none. */
function placeOf(outs: Outbound[], connectionId: string) {
  for (const o of outs) {
    if (o.kind === 'sendTo' && o.connectionId === connectionId && o.msg.t === 'state') {
      return o.msg.you;
    }
  }
  return undefined;
}

describe('MatchSession — quick matchmaking countdown & bot fallback', () => {
  it('exposes a 20s default countdown and honors configurable quickMatchCountdownMs', () => {
    expect(DEFAULT_QUICK_MATCH_COUNTDOWN_MS).toBe(20_000);

    const now = 1_000_000;
    const defaultSession = new MatchSession({ botPaceMs: 0, now: () => now });
    const defaultOut = hello(defaultSession, 'c0', 'p0', { quickMatch: true });
    expect(lastLobby(defaultOut)).toMatchObject({
      t: 'lobby',
      matchmaking: { deadlineMs: now + 20_000, totalMs: 20_000 },
    });

    const customSession = new MatchSession({
      botPaceMs: 0,
      quickMatchCountdownMs: 3_500,
      now: () => now,
    });
    const customOut = hello(customSession, 'c0', 'p0', { quickMatch: true });
    expect(lastLobby(customOut)).toMatchObject({
      t: 'lobby',
      matchmaking: { deadlineMs: now + 3_500, totalMs: 3_500 },
    });
    expect(customOut).toContainEqual({ kind: 'scheduleAlarm', deadlineMs: now + 3_500 });
    expect(customSession.publicSummary('QM001')).toMatchObject({
      quickMatch: true,
      quickMatchDeadlineMs: now + 3_500,
    });
  });

  it('isolates manual/private rooms (omitted or false quickMatch never starts countdown or bot-fills)', () => {
    let now = 5_000_000;
    const session = new MatchSession({
      botPaceMs: 0,
      quickMatchCountdownMs: 2_000,
      now: () => now,
    });

    const out0 = hello(session, 'c0', 'p0');
    expect(lastLobby(out0)?.matchmaking ?? null).toBeNull();
    expect(session.publicSummary('QM001')?.quickMatch).toBe(false);

    // A second player sending quickMatch: true into an established private room must not convert it.
    now += 500;
    const out1 = hello(session, 'c1', 'p1', { quickMatch: true });
    expect(lastLobby(out1)?.matchmaking ?? null).toBeNull();
    expect(session.publicSummary('QM001')?.quickMatch).toBe(false);

    now += 60_000;
    const alarmOut = session.fireAlarm(now);
    expect(lastState(alarmOut)).toBeUndefined();
    expect(session.getDiagnostics().phase).toBe('waiting');
    expect(session.publicSummary('QM001')?.botCount).toBe(0);
  });

  it('does not reset countdown when 2nd/3rd humans join, and starts immediately without bots when 4th fills seats', () => {
    let now = 2_000_000;
    const session = new MatchSession({
      botPaceMs: 0,
      quickMatchCountdownMs: 10_000,
      now: () => now,
    });

    const out0 = hello(session, 'c0', 'p0', { quickMatch: true });
    const deadline = now + 10_000;
    expect(lastLobby(out0)?.matchmaking).toEqual({ deadlineMs: deadline, totalMs: 10_000 });

    now += 2_500;
    const out1 = hello(session, 'c1', 'p1', { quickMatch: true });
    expect(lastLobby(out1)?.matchmaking).toEqual({ deadlineMs: deadline, totalMs: 10_000 });

    now += 2_500;
    const out2 = hello(session, 'c2', 'p2');
    expect(lastLobby(out2)?.matchmaking).toEqual({ deadlineMs: deadline, totalMs: 10_000 });

    // 4th human fills the table -> clears matchmaking, emits clearAlarm (no other alarm pending), starts hand with 0 bots.
    now += 1_000;
    const out3 = hello(session, 'c3', 'p3', { quickMatch: true });
    expect(lastLobby(out3)?.matchmaking ?? null).toBeNull();
    expect(lastLobby(out3)?.players.every((p) => !p.isBot)).toBe(true);
    expect(out3).toContainEqual({ kind: 'clearAlarm' });
    expect(lastState(out3)?.state.phase).not.toBe('waiting');
    expect(session.getDiagnostics().phase).not.toBe('waiting');
    expect(session.publicSummary('QM001')?.botCount).toBe(0);
    expect(session.publicSummary('QM001')?.humanCount).toBe(4);
  });

  it('fills open seats with bots and starts hand cleanly when quick-match countdown expires', () => {
    let now = 3_000_000;
    const session = new MatchSession({
      botPaceMs: 0,
      quickMatchCountdownMs: 4_000,
      now: () => now,
    });

    hello(session, 'c0', 'p0', { quickMatch: true });
    now += 1_000;
    hello(session, 'c1', 'p1', { quickMatch: true });

    // Before deadline: still waiting with 2 humans and 0 bots.
    now += 2_500;
    const earlyAlarm = session.fireAlarm(now);
    expect(session.getDiagnostics().phase).toBe('waiting');
    expect(lastState(earlyAlarm)).toBeUndefined();

    // At deadline: fills remaining 2 seats with bots and starts the hand.
    now += 500;
    const expiredOut = session.fireAlarm(now);
    const lobby = lastLobby(expiredOut);
    expect(lobby?.matchmaking ?? null).toBeNull();
    expect(lobby?.players).toHaveLength(4);
    expect(lobby?.players.filter((p) => !p.isBot)).toHaveLength(2);
    expect(lobby?.players.filter((p) => p.isBot)).toHaveLength(2);
    expect(lastState(expiredOut)?.state.phase).not.toBe('waiting');
    expect(session.getDiagnostics().phase).not.toBe('waiting');
  });

  it.each([
    { name: 'bots fill the table', humans: 2 },
    { name: 'the fourth player sits down', humans: 4 },
  ])('never shows a waiting room without a countdown when $name', ({ humans }) => {
    let now = 3_500_000;
    const session = new MatchSession({
      botPaceMs: 0,
      quickMatchCountdownMs: 4_000,
      now: () => now,
    });
    let outs: Outbound[] = [];
    for (let i = 0; i < humans; i++) {
      now += 500;
      outs = hello(session, `c${i}`, `p${i}`, { quickMatch: true });
    }
    if (humans < 4) {
      now = 3_504_500;
      outs = session.fireAlarm(now);
    }

    // What the first player's screen goes through, message by message.
    let started = false;
    let seated: boolean[] = [];
    const countdowns: boolean[] = [];
    for (const o of outs) {
      if (!('msg' in o) || (o.kind === 'sendTo' && o.connectionId !== 'c0')) continue;
      if (o.msg.t === 'lobby') {
        countdowns.push(Boolean(o.msg.matchmaking));
        seated = o.msg.players.map((p) => p.connected || p.isBot);
        expect(o.msg.players.filter((p) => p.isBot)).toHaveLength(4 - humans);
      } else if (o.msg.t === 'delta') {
        started = true;
        // Everyone is known by name before the hand appears.
        expect(seated).toEqual([true, true, true, true]);
      }
      expect(started || countdowns.at(-1) !== false).toBe(true);
    }
    expect(started).toBe(true);
    expect(countdowns).toEqual([true, false]);
    expect(session.snapshot().quickMatchDeadlineMs).toBeNull();
  });

  it('drops the countdown when the deal fails, so the host can start the hand', () => {
    let now = 3_800_000;
    const session = new MatchSession({
      botPaceMs: 0,
      quickMatchCountdownMs: 4_000,
      now: () => now,
    });
    hello(session, 'c0', 'p0', { quickMatch: true });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const deal = vi
      .spyOn(session as unknown as { dealSeed(): number }, 'dealSeed')
      .mockImplementation(() => {
        throw new Error('no deal');
      });
    now += 4_000;
    const outs = session.fireAlarm(now);
    expect(log).toHaveBeenCalled();
    deal.mockRestore();
    log.mockRestore();

    expect(session.getDiagnostics().phase).toBe('waiting');
    expect(lastLobby(outs)?.matchmaking).toBeNull();
    expect(outs.some((o) => o.kind === 'scheduleAlarm')).toBe(false);
    session.applyClientMessage('c0', { t: 'action', action: { t: 'startHand', seed: 1 } });
    expect(session.getDiagnostics().phase).not.toBe('waiting');
  });

  it('preserves countdown across transient disconnects and host leave when humans remain, clearing only when 0 humans remain', () => {
    let now = 4_000_000;
    const session = new MatchSession({
      botPaceMs: 0,
      quickMatchCountdownMs: 5_000,
      reconnectGraceMs: 60_000,
      now: () => now,
    });

    hello(session, 'c0', 'p0', { quickMatch: true });
    hello(session, 'c1', 'p1', { quickMatch: true });
    const deadline = now + 5_000;

    // Transient disconnect of host preserves quick-match countdown in snapshot & on reconnect.
    now += 1_000;
    session.detachConnection('c0');
    expect(session.snapshot().quickMatchDeadlineMs).toBe(deadline);
    const reconnectOut = hello(session, 'c0-re', 'p0', { quickMatch: true });
    expect(lastLobby(reconnectOut)?.matchmaking).toEqual({ deadlineMs: deadline, totalMs: 5_000 });

    // Explicit leave by host transfers host to p1 and keeps countdown alive.
    now += 500;
    const hostLeaveOut = session.applyClientMessage('c0-re', { t: 'leave' });
    expect(lastLobby(hostLeaveOut)?.host).toBe('seat-1');
    expect(lastLobby(hostLeaveOut)?.matchmaking).toEqual({ deadlineMs: deadline, totalMs: 5_000 });

    // Last human leaves -> countdown clears and expiry does not start a bot-only game.
    now += 500;
    session.applyClientMessage('c1', { t: 'leave' });
    expect(session.publicSummary('QM001')).toBeNull();
    expect(session.snapshot().quickMatchDeadlineMs).toBeNull();

    now = deadline + 100;
    const expiredEmptyOut = session.fireAlarm(now);
    expect(lastState(expiredEmptyOut)).toBeUndefined();
    expect(session.getDiagnostics().phase).toBe('waiting');
  });

  it('does not start a bot-only match if all humans transiently detached before countdown expired', () => {
    let now = 7_000_000;
    const session = new MatchSession({
      botPaceMs: 0,
      quickMatchCountdownMs: 3_000,
      reconnectGraceMs: 60_000,
      now: () => now,
    });

    hello(session, 'c0', 'p0', { quickMatch: true });
    now += 500;
    session.detachConnection('c0');
    expect(session.snapshot().quickMatchDeadlineMs).toBe(7_003_000);

    now = 7_003_000;
    const out = session.fireAlarm(now);
    expect(session.getDiagnostics().phase).toBe('waiting');
    expect(lastLobby(out)?.matchmaking ?? null).toBeNull();
    expect(lastState(out)).toBeUndefined();

    // Coming back after that starts a whole new countdown, which then runs as usual.
    now += 10_000;
    const back = hello(session, 'c0-re', 'p0', { quickMatch: true });
    expect(placeOf(back, 'c0-re')).toBe(0);
    expect(lastLobby(back)?.matchmaking).toEqual({ deadlineMs: now + 3_000, totalMs: 3_000 });
    expect(back).toContainEqual({ kind: 'scheduleAlarm', deadlineMs: now + 3_000 });
    expect(session.getDiagnostics().phase).toBe('waiting');

    now += 3_000;
    session.fireAlarm(now);
    expect(session.getDiagnostics().phase).not.toBe('waiting');
  });

  it('stamps timed messages with the server clock and leaves deadlines and snapshots on it', () => {
    let now = 8_000_000;
    const session = new MatchSession({
      botPaceMs: 0,
      quickMatchCountdownMs: 5_000,
      now: () => now,
    });
    const timed = (outs: Outbound[]) =>
      outs.flatMap((o) =>
        'msg' in o && (o.msg.t === 'state' || o.msg.t === 'delta' || o.msg.t === 'lobby')
          ? [o.msg]
          : [],
      );

    const joined = timed(hello(session, 'c0', 'p0', { quickMatch: true }));
    expect(joined.map((m) => m.t)).toEqual(expect.arrayContaining(['state', 'lobby']));
    expect(joined.every((m) => m.serverNow === now)).toBe(true);

    now += 2_000;
    const later = hello(session, 'c1', 'p1', { quickMatch: true });
    expect(timed(later).every((m) => m.serverNow === now)).toBe(true);
    expect(lastLobby(later)?.matchmaking?.deadlineMs).toBe(8_005_000);

    now = 8_005_000;
    const started = timed(session.fireAlarm(now));
    expect(started.some((m) => m.t === 'delta')).toBe(true);
    expect(started.every((m) => m.serverNow === now)).toBe(true);
    expect(JSON.stringify(session.snapshot())).not.toContain('serverNow');
  });

  it.each([
    { name: 'after bots filled the table', humans: 1 },
    { name: 'as the fifth player', humans: 4 },
  ])(
    'refuses a Quick Match player who arrives $name instead of making them watch',
    ({ humans }) => {
      let now = 9_000_000;
      const session = new MatchSession({
        botPaceMs: 0,
        quickMatchCountdownMs: 3_000,
        now: () => now,
      });
      for (let i = 0; i < humans; i++) hello(session, `c${i}`, `p${i}`, { quickMatch: true });
      now += 3_000;
      session.fireAlarm(now);
      expect(session.getDiagnostics().phase).not.toBe('waiting');

      const late = hello(session, 'late', 'p-late', { quickMatch: true });
      expect(late).toEqual([
        {
          kind: 'sendTo',
          connectionId: 'late',
          msg: expect.objectContaining({ t: 'error', code: 'ROOM_FULL' }),
        },
        { kind: 'closeConnection', connectionId: 'late' },
      ]);
      expect(session.isSpectator('late')).toBe(false);

      // Following an invite or asking to watch still works, and so does coming back to one's seat.
      expect(placeOf(hello(session, 'invited', 'p-invited'), 'invited')).toBe('spectator');
      expect(placeOf(hello(session, 'fan', 'p-fan', { spectate: true }), 'fan')).toBe('spectator');
      session.detachConnection('c0');
      expect(placeOf(hello(session, 'c0-re', 'p0', { quickMatch: true }), 'c0-re')).toBe(0);
    },
  );

  it('gives a seat left mid-hand to an invited player, not to a new Quick Match search', () => {
    let now = 9_500_000;
    const session = new MatchSession({
      botPaceMs: 0,
      quickMatchCountdownMs: 3_000,
      now: () => now,
    });
    hello(session, 'c0', 'p0', { quickMatch: true });
    hello(session, 'c1', 'p1', { quickMatch: true });
    now += 3_000;
    session.fireAlarm(now);
    session.applyClientMessage('c1', { t: 'leave' });

    const late = hello(session, 'late', 'p-late', { quickMatch: true });
    expect(placeOf(late, 'late')).toBeUndefined();
    expect(late).toContainEqual({ kind: 'closeConnection', connectionId: 'late' });
    expect(placeOf(hello(session, 'invited', 'p-invited'), 'invited')).toBe(1);
  });

  it('still seats the overflow of a private room as spectators', () => {
    const session = new MatchSession({ botPaceMs: 0 });
    for (let i = 0; i < 4; i++) hello(session, `c${i}`, `p${i}`);
    expect(placeOf(hello(session, 'c4', 'p4'), 'c4')).toBe('spectator');
  });

  it('stays open to new players when the host drops, until nobody is connected', () => {
    const now = 10_000_000;
    const session = new MatchSession({
      botPaceMs: 0,
      quickMatchCountdownMs: 5_000,
      now: () => now,
    });
    hello(session, 'c0', 'p0', { quickMatch: true });
    hello(session, 'c1', 'p1', { quickMatch: true });

    session.detachConnection('c0');
    // The host's seat is kept for them, so it doesn't count as free.
    expect(session.publicSummary('QM001')).toMatchObject({
      quickMatch: true,
      quickMatchDeadlineMs: now + 5_000,
      isInProgress: false,
      humanCount: 1,
      botCount: 1,
    });

    session.detachConnection('c1');
    expect(session.publicSummary('QM001')).toBeNull();
  });

  it.each([
    { name: 'a private room', quickMatch: false, quickMatchCountdownMs: 5_000 },
    { name: 'a Quick Match room without a countdown', quickMatch: true, quickMatchCountdownMs: 0 },
  ])('does not list $name while its host, who has to start it, is away', (room) => {
    const session = new MatchSession({
      botPaceMs: 0,
      quickMatchCountdownMs: room.quickMatchCountdownMs,
    });
    hello(session, 'c0', 'p0', { quickMatch: room.quickMatch });
    hello(session, 'c1', 'p1', { quickMatch: room.quickMatch });
    session.detachConnection('c0');
    expect(session.publicSummary('QM001')).toBeNull();
  });

  it('starts at once when the last of four players returns from a brief disconnect', () => {
    let now = 11_000_000;
    const session = new MatchSession({
      botPaceMs: 0,
      quickMatchCountdownMs: 10_000,
      now: () => now,
    });
    for (let i = 0; i < 3; i++) hello(session, `c${i}`, `p${i}`, { quickMatch: true });
    session.detachConnection('c2');
    now += 1_000;
    hello(session, 'c3', 'p3', { quickMatch: true });
    expect(session.getDiagnostics().phase).toBe('waiting');

    now += 1_000;
    const back = hello(session, 'c2-re', 'p2', { quickMatch: true });
    expect(placeOf(back, 'c2-re')).toBe(2);
    expect(session.getDiagnostics().phase).not.toBe('waiting');
    expect(session.publicSummary('QM001')).toMatchObject({ humanCount: 4, botCount: 0 });
  });
});
