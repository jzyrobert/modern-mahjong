import type { ServerMessage } from '@mahjong/protocol';
import { describe, expect, it } from 'vitest';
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
  opts?: { quickMatch?: boolean; matchCode?: string },
): Outbound[] {
  return session.applyClientMessage(connectionId, {
    t: 'hello',
    playerId,
    displayName: playerId,
    matchCode: opts?.matchCode ?? 'QM001',
    ...(opts?.quickMatch !== undefined ? { quickMatch: opts.quickMatch } : {}),
  });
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
});
