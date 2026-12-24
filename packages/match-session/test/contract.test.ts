import { strongBot } from '@mahjong/bots';
import { type ServerMessage, parseServerMessage, serverMessageSchema } from '@mahjong/protocol';
import { describe, expect, it } from 'vitest';
import type { Outbound } from '../src/index.js';
import { MatchSession } from './_session.js';

/**
 * End-to-end wire contract test: drives a full 4-player + spectator match
 * lifecycle through `MatchSession` and verifies that EVERY SINGLE emitted
 * `ServerMessage` (after JSON round-trip, matching WebSocket delivery) passes
 * `serverMessageSchema.safeParse(...)` with zero failures.
 */
describe('MatchSession — end-to-end serverMessageSchema contract', () => {
  it('validates every ServerMessage across hello, rules, seatBot, gameplay, kong, win/draw, chat, ping, reconnect, error, and HOST_LEFT', () => {
    let now = 1_000_000;
    const s = new MatchSession({
      botPaceMs: 0,
      reconnectGraceMs: 60_000,
      now: () => now,
      expectedMatchCode: 'CONTR',
    });

    const seenTypes = new Set<ServerMessage['t']>();
    const seenEvents = new Set<string>();
    let totalMessages = 0;

    function verifyOutbounds(outs: Outbound[]): void {
      for (const out of outs) {
        if (out.kind !== 'sendTo' && out.kind !== 'broadcast') continue;
        totalMessages++;
        const wire = JSON.parse(JSON.stringify(out.msg));
        const res = serverMessageSchema.safeParse(wire);
        if (!res.success) {
          throw new Error(
            `serverMessageSchema rejected message (t=${String(wire?.t)}): ${res.error.message}`,
          );
        }
        const parsed = parseServerMessage(wire);
        expect(parsed.ok).toBe(true);
        seenTypes.add(out.msg.t);
        if (out.msg.t === 'delta') {
          for (const ev of out.msg.events) seenEvents.add(ev.t);
        }
      }
    }

    // 1. Host + guest join, spectator joins, ping, chat, errors (VERSION, MATCH_CODE, SCHEMA, SEAT).
    const hostJoin = s.applyClientMessage('c0', {
      t: 'hello',
      playerId: 'p0',
      displayName: 'Host',
      matchCode: 'CONTR',
      protocolVersion: 1,
    });
    verifyOutbounds(hostJoin);
    const hostToken = hostJoin.find(
      (o): o is Extract<Outbound, { kind: 'sendTo' }> => o.kind === 'sendTo' && o.msg.t === 'state',
    );
    const reconnectToken = hostToken?.msg.t === 'state' ? hostToken.msg.reconnectToken : undefined;

    verifyOutbounds(
      s.applyClientMessage('c1', {
        t: 'hello',
        playerId: 'p1',
        displayName: 'Guest',
        matchCode: 'CONTR',
      }),
    );
    verifyOutbounds(
      s.applyClientMessage('cSpec', {
        t: 'hello',
        playerId: 'pSpec',
        displayName: 'Watcher',
        matchCode: 'CONTR',
        spectate: true,
      }),
    );
    verifyOutbounds(s.applyClientMessage('c0', { t: 'ping' }));
    verifyOutbounds(s.applyClientMessage('c0', { t: 'chat', text: 'glhf!' }));
    verifyOutbounds(s.applyClientMessage('cSpec', { t: 'chat', text: 'watching!' }));

    // Trigger typed error paths (VERSION, MATCH_CODE, SCHEMA, HOST, SEAT_TAKEN).
    verifyOutbounds(
      s.applyClientMessage('cBadVer', {
        t: 'hello',
        playerId: 'pBad',
        displayName: 'Old',
        matchCode: 'CONTR',
        protocolVersion: 99,
      }),
    );
    verifyOutbounds(
      s.applyClientMessage('cBadCode', {
        t: 'hello',
        playerId: 'pBad',
        displayName: 'Wrong',
        matchCode: 'OTHER',
      }),
    );
    verifyOutbounds(s.applyClientMessage('c0', { t: 'action', action: { t: 'bogus' } }));
    verifyOutbounds(
      s.applyClientMessage('c1', {
        t: 'action',
        action: { t: 'setRules', rules: { faanMin: 3 } },
      }),
    );
    verifyOutbounds(
      s.applyClientMessage('cHijack', {
        t: 'hello',
        playerId: 'p0',
        displayName: 'Attacker',
        matchCode: 'CONTR',
      }),
    );

    // 2. Host seats strong + heuristic bots, updates rules, starts hand.
    verifyOutbounds(s.applyClientMessage('c0', { t: 'seatBot', seat: 2, kind: 'strong' }));
    verifyOutbounds(s.applyClientMessage('c0', { t: 'seatBot', seat: 3, kind: 'heuristic' }));
    verifyOutbounds(
      s.applyClientMessage('c0', {
        t: 'action',
        action: {
          t: 'setRules',
          rules: { faanMin: 0, faanMax: 13, payoutMode: 'hk-exponential', turnTimeoutMs: 20_000 },
        },
      }),
    );
    verifyOutbounds(
      s.applyClientMessage('c0', {
        t: 'action',
        action: { t: 'startHand', seed: 42, dealer: 0 },
      }),
    );

    // 3. Authenticated reconnect takeover on host socket.
    verifyOutbounds(
      s.applyClientMessage('c0b', {
        t: 'hello',
        playerId: 'p0',
        displayName: 'Host',
        matchCode: 'CONTR',
        reconnectToken,
      }),
    );

    // 4. Play hand to resolution: human seats discard/pass (or detach to let bots finish cleanly).
    const firstTile = s.getState().hands[0][0]!;
    verifyOutbounds(
      s.applyClientMessage('c0b', {
        t: 'action',
        action: { t: 'discard', seat: 0, tile: firstTile },
      }),
    );

    // Detach c1 so passive stand-in takes over; drive alarms and seat 0 turns to completion.
    verifyOutbounds(s.detachConnection('c1', now));
    let steps = 0;
    while (s.getState().phase !== 'resolved' && steps < 300) {
      const st = s.getState();
      if (st.phase === 'awaitingClaims' && st.pendingClaims) {
        if (st.pendingClaims.discard.from !== 0 && !st.pendingClaims.submitted[0]) {
          verifyOutbounds(
            s.applyClientMessage('c0b', {
              t: 'action',
              action: { t: 'declareClaim', seat: 0, claim: { kind: 'pass' } },
            }),
          );
        }
        now += 15_000;
        verifyOutbounds(s.fireAlarm(now));
      } else if (st.phase === 'turn' && st.turn === 0) {
        if (!st.hasDrawn) {
          verifyOutbounds(
            s.applyClientMessage('c0b', { t: 'action', action: { t: 'draw', seat: 0 } }),
          );
        }
        if (s.getState().phase === 'turn' && s.getState().turn === 0) {
          const tile = s.getState().hands[0][0]!;
          verifyOutbounds(
            s.applyClientMessage('c0b', {
              t: 'action',
              action: { t: 'discard', seat: 0, tile },
            }),
          );
        }
      } else {
        now += 5_000;
        verifyOutbounds(s.fireAlarm(now));
      }
      steps++;
    }
    expect(s.getState().phase).toBe('resolved');

    // 5. Also play an all-strong-bot hand to exercise kong/win events through schema validation.
    const s2 = new MatchSession({ botPaceMs: 0, now: () => now });
    verifyOutbounds(
      s2.applyClientMessage('h', {
        t: 'hello',
        playerId: 'ph',
        displayName: 'Host',
        matchCode: 'STRONG',
      }),
    );
    s2.seatBot(1, strongBot);
    s2.seatBot(2, strongBot);
    s2.seatBot(3, strongBot);
    verifyOutbounds(
      s2.applyClientMessage('h', {
        t: 'action',
        action: { t: 'startHand', seed: 7, dealer: 0 },
      }),
    );
    verifyOutbounds(s2.detachConnection('h', now));
    for (let i = 0; i < 200 && s2.getState().phase !== 'resolved'; i++) {
      now += 15_000;
      verifyOutbounds(s2.fireAlarm(now));
    }

    // 6. Host explicit leave dissolves the room with HOST_LEFT.
    verifyOutbounds(s.applyClientMessage('c0b', { t: 'leave' }));

    expect(totalMessages).toBeGreaterThan(20);
    expect(seenTypes).toEqual(new Set(['state', 'delta', 'lobby', 'error', 'pong', 'chat']));
    expect(seenEvents.has('handStarted')).toBe(true);
    expect(seenEvents.has('opened')).toBe(true);
    expect(seenEvents.has('rulesChanged')).toBe(true);
    expect(seenEvents.has('discarded')).toBe(true);
    expect(seenEvents.has('won') || seenEvents.has('drawn-game')).toBe(true);
  });
});
