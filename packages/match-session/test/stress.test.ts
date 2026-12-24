import { type GameState, SEATS, type Seat, type Tile } from '@mahjong/game-logic';
import { PROTOCOL_VERSION, type ServerMessage, serverMessageSchema } from '@mahjong/protocol';
import { describe, expect, it } from 'vitest';
import {
  CURRENT_SNAPSHOT_VERSION,
  LanHostBridge,
  type LanHostBridgeNative,
  type Outbound,
} from '../src/index.js';
import { MatchSession } from './_session.js';

const CLEAN_WIN_HAND: Tile[] = [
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

function assertSchemaAndRedaction(
  outs: Outbound[],
  session: MatchSession,
  opts?: { realSeed?: number | undefined; activeHostConn?: string | undefined },
): {
  messages: number;
  hostSummary?: Extract<ServerMessage, { t: 'state' }>['matchSummary'];
  reconnectTokens: Map<string, string>;
} {
  let messages = 0;
  let hostSummary: Extract<ServerMessage, { t: 'state' }>['matchSummary'];
  const reconnectTokens = new Map<string, string>();
  const lastStateByConn = new Map<string, GameState>();

  for (const out of outs) {
    if (out.kind !== 'sendTo' && out.kind !== 'broadcast') continue;
    const wire = JSON.parse(JSON.stringify(out.msg)) as ServerMessage;
    const parsed = serverMessageSchema.safeParse(wire);
    if (!parsed.success) {
      throw new Error(`serverMessageSchema rejected ${wire.t}: ${parsed.error.message}`);
    }
    messages++;

    if (out.kind === 'sendTo' && wire.t === 'state') {
      if (wire.reconnectToken) reconnectTokens.set(out.connectionId, wire.reconnectToken);
      if (
        wire.matchSummary &&
        (!opts?.activeHostConn || out.connectionId === opts.activeHostConn)
      ) {
        hostSummary = wire.matchSummary;
      }
    }

    if (
      out.kind === 'sendTo' &&
      (wire.t === 'state' || wire.t === 'delta') &&
      (wire.state.phase === 'turn' || wire.state.phase === 'awaitingClaims')
    ) {
      if (opts?.realSeed !== undefined) {
        expect(wire.state.seed).not.toBe(opts.realSeed);
      }
      lastStateByConn.set(out.connectionId, wire.state);
      const seat = session.seatForConnection(out.connectionId);
      if (wire.state.pendingClaims) {
        for (const s of SEATS) {
          if (s !== seat) {
            expect(wire.state.pendingClaims.submitted[s]).toBeUndefined();
          }
        }
      }
    }
  }

  const auth = session.getState();
  if (auth.phase === 'turn' || auth.phase === 'awaitingClaims') {
    for (const [connId, projected] of lastStateByConn) {
      const seat = session.seatForConnection(connId);
      if (seat !== null) {
        expect(projected.hands[seat]).toEqual(auth.hands[seat]);
      }
      for (const s of SEATS) {
        expect(projected.hands[s]).toHaveLength(auth.hands[s].length);
      }
    }
  }

  return { messages, hostSummary, reconnectTokens };
}

function sendsFor(outs: Outbound[], connId: string): ServerMessage[] {
  return outs
    .filter(
      (o): o is Extract<Outbound, { kind: 'sendTo' }> =>
        o.kind === 'sendTo' && o.connectionId === connId,
    )
    .map((o) => o.msg);
}

describe('MatchSession — adversarial & chaotic multiplayer stress suite', () => {
  it('survives duplicate hello spam, hijack attempts, multi-hop transferHost, mid-hand takeovers/kicks, and TTL cancellation', () => {
    let clock = 1_000_000;
    const s = new MatchSession({
      botPaceMs: 0,
      reconnectGraceMs: 30_000,
      abandonedRoomTtlMs: 120_000,
      now: () => clock,
      expectedMatchCode: 'CHAOS',
    });

    let totalMsgs = 0;
    const tokens = new Map<string, string>();
    const check = (outs: Outbound[], realSeed?: number) => {
      const res = assertSchemaAndRedaction(outs, s, { realSeed });
      totalMsgs += res.messages;
      for (const [k, v] of res.reconnectTokens) tokens.set(k, v);
      return outs;
    };

    // 1. Join 4 humans + 1 spectator.
    for (const [conn, pid, name] of [
      ['c0', 'p0', 'Host'],
      ['c1', 'p1', 'Guest1'],
      ['c2', 'p2', 'Guest2'],
      ['c3', 'p3', 'Guest3'],
    ] as const) {
      check(
        s.applyClientMessage(conn, {
          t: 'hello',
          playerId: pid,
          displayName: name,
          matchCode: 'CHAOS',
          protocolVersion: PROTOCOL_VERSION,
        }),
      );
    }
    check(
      s.applyClientMessage('cSpec', {
        t: 'hello',
        playerId: 'pSpec',
        displayName: 'Watcher',
        matchCode: 'CHAOS',
        spectate: true,
      }),
    );

    const p0Token = tokens.get('c0');
    const p1Token = tokens.get('c1');
    expect(p0Token).toBeTruthy();
    expect(p1Token).toBeTruthy();

    // 2. Duplicate hello spam on the same socket stays idempotent and keeps original token.
    for (let i = 0; i < 10; i++) {
      const spam = check(
        s.applyClientMessage('c0', {
          t: 'hello',
          playerId: 'p0',
          displayName: `Host${i}`,
          matchCode: 'CHAOS',
          protocolVersion: PROTOCOL_VERSION,
        }),
      );
      const st = sendsFor(spam, 'c0').find((m) => m.t === 'state');
      expect(st?.t === 'state' && st.you).toBe(0);
      expect(st?.t === 'state' && st.reconnectToken).toBe(p0Token);
    }
    expect(s.connectedHumanCount()).toBe(4);

    // 3. Adversarial hijack attempts (missing token, wrong token, wrong code, wrong version, bad schema).
    for (const badPayload of [
      { t: 'hello', playerId: 'p0', displayName: 'Evil', matchCode: 'CHAOS' },
      {
        t: 'hello',
        playerId: 'p0',
        displayName: 'Evil',
        matchCode: 'CHAOS',
        reconnectToken: 'wrong',
      },
      {
        t: 'hello',
        playerId: 'p0',
        displayName: 'Evil',
        matchCode: 'OTHER',
        reconnectToken: p0Token,
      },
      { t: 'hello', playerId: 'p0', displayName: 'Evil', matchCode: 'CHAOS', protocolVersion: 99 },
      { t: 'action', action: { t: 'resolveClaims', nowMs: clock } },
      { t: 'kickSeat', seat: 0 },
      null,
    ]) {
      const out = check(s.applyClientMessage('cEvil', badPayload));
      expect(sendsFor(out, 'cEvil')[0]?.t).toBe('error');
    }
    expect(s.seatForConnection('cEvil')).toBeNull();
    expect(s.seatForConnection('c0')).toBe(0);

    // 4. Multi-hop transferHost chain: p0 -> p1 -> p2 -> p0.
    check(s.applyClientMessage('c0', { t: 'transferHost', seat: 1 }));
    expect(
      sendsFor(check(s.applyClientMessage('c0', { t: 'transferHost', seat: 2 })), 'c0')[0],
    ).toMatchObject({ t: 'error', code: 'HOST' });
    check(s.applyClientMessage('c1', { t: 'transferHost', seat: 2 }));
    check(s.applyClientMessage('c2', { t: 'transferHost', seat: 0 }));

    // 5. Start a real hand, test mid-hand kickSeat rejection + authenticated reconnect takeover.
    const handSeed = 777;
    check(
      s.applyClientMessage('c0', {
        t: 'action',
        action: { t: 'startHand', seed: handSeed, dealer: 0 },
      }),
      handSeed,
    );
    expect(
      sendsFor(check(s.applyClientMessage('c0', { t: 'kickSeat', seat: 1 }), handSeed), 'c0')[0],
    ).toMatchObject({ t: 'error', code: 'PHASE' });

    const takeoverOut = check(
      s.applyClientMessage('c1b', {
        t: 'hello',
        playerId: 'p1',
        displayName: 'Guest1',
        matchCode: 'CHAOS',
        reconnectToken: p1Token,
      }),
      handSeed,
    );
    expect(takeoverOut).toContainEqual({ kind: 'closeConnection', connectionId: 'c1' });
    expect(s.seatForConnection('c1b')).toBe(1);
    expect(s.seatForConnection('c1')).toBeNull();

    // 6. All humans disconnect -> abandoned-room TTL arms -> human reconnects before expiry -> cancels TTL.
    for (const conn of ['c0', 'c1b', 'c2', 'c3']) {
      check(s.detachConnection(conn, clock), handSeed);
    }
    expect(s.connectedHumanCount()).toBe(0);

    clock += 60_000; // past grace (30s), before abandonedRoomTtlMs (120s)
    check(s.fireAlarm(clock), handSeed);
    expect(s.isDissolved()).toBe(false);

    // Reconnect p0 before 120s abandonment deadline -> cancels abandonment.
    check(
      s.applyClientMessage('c0r', {
        t: 'hello',
        playerId: 'p0',
        displayName: 'Host',
        matchCode: 'CHAOS',
        reconnectToken: p0Token,
      }),
      handSeed,
    );
    expect(s.connectedHumanCount()).toBe(1);

    clock += 200_000; // well past original 120s abandonment deadline
    check(s.fireAlarm(clock), handSeed);
    expect(s.isDissolved()).toBe(false);
    expect(totalMsgs).toBeGreaterThan(30);
  });

  it('completes 3 consecutive East rounds via resetMatch: true with strong bots, hibernation, zero-sum payouts & schema compliance', () => {
    let clock = 5_000_000;
    const makeSession = () =>
      new MatchSession({
        botPaceMs: 0,
        now: () => clock,
        expectedMatchCode: 'REM3X',
      });

    let session = makeSession();
    let totalMsgs = 0;
    let latestSummary: Extract<ServerMessage, { t: 'state' }>['matchSummary'];

    const check = (outs: Outbound[], realSeed?: number) => {
      const res = assertSchemaAndRedaction(outs, session, { realSeed, activeHostConn: 'c0' });
      totalMsgs += res.messages;
      if (res.hostSummary) latestSummary = res.hostSummary;
      return res;
    };

    check(
      session.applyClientMessage('c0', {
        t: 'hello',
        playerId: 'p0',
        displayName: 'Host',
        matchCode: 'REM3X',
        protocolVersion: PROTOCOL_VERSION,
      }),
    );
    for (const seat of [1, 2, 3] as const) {
      check(session.applyClientMessage('c0', { t: 'seatBot', seat, kind: 'strong' }));
    }
    check(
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

    for (let round = 1; round <= 3; round++) {
      latestSummary = undefined;
      let handInRound = 0;

      do {
        handInRound++;
        const seed = round * 1000 + handInRound * 23;
        const startAction =
          handInRound === 1
            ? round === 1
              ? { t: 'startHand' as const, seed, dealer: 0 as Seat }
              : { t: 'startHand' as const, seed, resetMatch: true }
            : { t: 'startHand' as const, seed };

        check(session.applyClientMessage('c0', { t: 'action', action: startAction }), seed);
        if (handInRound === 1) {
          expect(session.getHandMetadata().handNo).toBe(1);
          expect(session.getState().scoreboard).toEqual({ 0: 0, 1: 0, 2: 0, 3: 0 });
          expect(session.getState().prevailingWind).toBe('E');
        }

        // Play a handful of real strong-bot turns then resolve deterministically with a non-dealer win.
        for (let step = 0; step < 8 && session.getState().phase !== 'resolved'; step++) {
          const st = session.getState();
          if (st.phase === 'awaitingClaims' && st.pendingClaims) {
            if (st.pendingClaims.discard.from !== 0 && !st.pendingClaims.submitted[0]) {
              check(
                session.applyClientMessage('c0', {
                  t: 'action',
                  action: { t: 'declareClaim', seat: 0, claim: { kind: 'pass' } },
                }),
                seed,
              );
            }
            clock += 15_000;
            check(session.fireAlarm(clock), seed);
          } else if (st.phase === 'turn' && st.turn === 0) {
            if (!st.hasDrawn) {
              check(
                session.applyClientMessage('c0', { t: 'action', action: { t: 'draw', seat: 0 } }),
                seed,
              );
            }
            if (session.getState().phase === 'turn' && session.getState().turn === 0) {
              const tile = session.getState().hands[0][0]!;
              check(
                session.applyClientMessage('c0', {
                  t: 'action',
                  action: { t: 'discard', seat: 0, tile },
                }),
                seed,
              );
            }
          } else {
            clock += 5_000;
            check(session.fireAlarm(clock), seed);
          }
        }

        if (session.getState().phase !== 'resolved') {
          const snap = session.snapshot();
          expect(snap.snapshotVersion).toBe(CURRENT_SNAPSHOT_VERSION);
          const winnerSeat: Seat = snap.state.dealer === 0 ? 1 : 0;
          snap.state = {
            ...snap.state,
            phase: 'turn',
            turn: winnerSeat,
            hasDrawn: true,
            drewThisTurn: true,
            pendingClaims: undefined,
            hands: { ...snap.state.hands, [winnerSeat]: CLEAN_WIN_HAND },
            melds: { ...snap.state.melds, [winnerSeat]: [] },
          };
          if (winnerSeat === 1) snap.botActionDeadline = clock;
          session = makeSession();
          session.restore(JSON.parse(JSON.stringify(snap)));
          check(
            session.reconcileConnections(
              [{ connectionId: 'c0', playerId: 'p0', spectate: false }],
              clock,
            ),
          );
          if (winnerSeat === 0) {
            const res = check(
              session.applyClientMessage('c0', {
                t: 'action',
                action: { t: 'declareWin', seat: 0, selfDraw: true },
              }),
              seed,
            );
            if (res.hostSummary) latestSummary = res.hostSummary;
          } else {
            clock += 1_000;
            const res = check(session.fireAlarm(clock), seed);
            if (res.hostSummary) latestSummary = res.hostSummary;
          }
        }

        const sb = session.getState().scoreboard;
        expect(sb[0] + sb[1] + sb[2] + sb[3]).toBe(0);
      } while (!session.isMatchComplete() && handInRound < 8);

      expect(session.isMatchComplete()).toBe(true);
      expect(latestSummary?.matchLength).toBe('east');
      expect(latestSummary?.windsCompleted).toBe(1);

      // Non-reset startHand is rejected at the end of every round.
      const blocked = session.applyClientMessage('c0', {
        t: 'action',
        action: { t: 'startHand', seed: 9999 + round },
      });
      check(blocked);
      expect(sendsFor(blocked, 'c0')[0]).toMatchObject({ t: 'error', code: 'MATCH_COMPLETE' });
    }

    expect(totalMsgs).toBeGreaterThan(100);
  });

  it('serializes interleaved LanHostBridge async message bursts with zero uncaught errors and valid wire frames', async () => {
    type ListenerMap = {
      connection: Array<(e: { id: string; query: string }) => void>;
      message: Array<(e: { id: string; data: string }) => void>;
      close: Array<(e: { id: string; code: number; reason: string }) => void>;
    };
    const listeners: ListenerMap = { connection: [], message: [], close: [] };
    const sends: Array<{ id: string; data: string }> = [];
    const closed: string[] = [];
    let delayTick = 0;

    const native: LanHostBridgeNative = {
      addListener(event, cb) {
        if (event === 'connection') {
          const fn = cb as (e: { id: string; query: string }) => void;
          listeners.connection.push(fn);
          return {
            remove() {
              const idx = listeners.connection.indexOf(fn);
              if (idx >= 0) listeners.connection.splice(idx, 1);
            },
          };
        }
        if (event === 'message') {
          const fn = cb as (e: { id: string; data: string }) => void;
          listeners.message.push(fn);
          return {
            remove() {
              const idx = listeners.message.indexOf(fn);
              if (idx >= 0) listeners.message.splice(idx, 1);
            },
          };
        }
        const fn = cb as (e: { id: string; code: number; reason: string }) => void;
        listeners.close.push(fn);
        return {
          remove() {
            const idx = listeners.close.indexOf(fn);
            if (idx >= 0) listeners.close.splice(idx, 1);
          },
        };
      },
      async send(opts) {
        // Deterministic micro-jitter across async sends to stress queue serialization.
        const ms = (delayTick++ % 3) * 1;
        if (ms > 0) await new Promise((r) => setTimeout(r, ms));
        sends.push(opts);
      },
      async close(opts) {
        closed.push(opts.id);
      },
    };

    const bridge = new LanHostBridge({ native, sessionOptions: { botPaceMs: 0 } });

    // Burst interleaved connections, hellos, garbage frames, chat, moderation, and disconnects synchronously.
    for (const id of ['h0', 'g1', 'g2', 'spec']) {
      for (const cb of listeners.connection) cb({ id, query: '' });
    }
    const burst: Array<{ id: string; data: string }> = [
      {
        id: 'h0',
        data: JSON.stringify({
          t: 'hello',
          playerId: 'p0',
          displayName: 'Host',
          matchCode: 'LAN1',
        }),
      },
      {
        id: 'g1',
        data: JSON.stringify({ t: 'hello', playerId: 'p1', displayName: 'G1', matchCode: 'LAN1' }),
      },
      {
        id: 'g2',
        data: JSON.stringify({ t: 'hello', playerId: 'p2', displayName: 'G2', matchCode: 'LAN1' }),
      },
      {
        id: 'spec',
        data: JSON.stringify({
          t: 'hello',
          playerId: 'ps',
          displayName: 'Spec',
          matchCode: 'LAN1',
          spectate: true,
        }),
      },
      { id: 'g1', data: '{not-json' },
      { id: 'g1', data: JSON.stringify({ t: 'chat', text: 'glhf' }) },
      { id: 'g2', data: JSON.stringify({ t: 'ping' }) },
      { id: 'h0', data: JSON.stringify({ t: 'kickSeat', seat: 2 }) },
      { id: 'h0', data: JSON.stringify({ t: 'seatBot', seat: 2, kind: 'strong' }) },
      { id: 'h0', data: JSON.stringify({ t: 'seatBot', seat: 3, kind: 'passive' }) },
      {
        id: 'h0',
        data: JSON.stringify({ t: 'action', action: { t: 'startHand', seed: 11, dealer: 0 } }),
      },
    ];
    for (const frame of burst) {
      for (const cb of listeners.message) cb(frame);
    }
    for (const cb of listeners.close) cb({ id: 'g2', code: 1000, reason: 'kicked' });

    // Wait for serialized async queue to drain cleanly.
    await new Promise((r) => setTimeout(r, 80));

    expect(sends.length).toBeGreaterThan(10);
    expect(closed).toContain('g2');
    for (const s of sends) {
      const parsed = serverMessageSchema.safeParse(JSON.parse(s.data));
      expect(parsed.success).toBe(true);
    }

    bridge.dispose();
  });

  it('broadcasts 60+ actions across 4 seated players and 20 live spectators with schema validity, bounded memory, and fast latency', () => {
    let clock = 8_000_000;
    const session = new MatchSession({
      botPaceMs: 0,
      now: () => clock,
      expectedMatchCode: 'PERF1',
    });

    // Seat 4 human players + churn >70 kicks first to verify revokedTokens stays capped <= 64.
    session.applyClientMessage('c0', {
      t: 'hello',
      playerId: 'p0',
      displayName: 'Host',
      matchCode: 'PERF1',
      protocolVersion: PROTOCOL_VERSION,
    });
    for (let i = 0; i < 72; i++) {
      session.applyClientMessage(`cKick_${i}`, {
        t: 'hello',
        playerId: `pKick_${i}`,
        displayName: `Kicked${i}`,
        matchCode: 'PERF1',
      });
      session.applyClientMessage('c0', { t: 'kickSeat', seat: 1 });
    }
    expect(session.getDiagnostics().revokedTokens).toBeLessThanOrEqual(64);

    for (const [conn, pid, name] of [
      ['c1', 'p1', 'Guest1'],
      ['c2', 'p2', 'Guest2'],
      ['c3', 'p3', 'Guest3'],
    ] as const) {
      session.applyClientMessage(conn, {
        t: 'hello',
        playerId: pid,
        displayName: name,
        matchCode: 'PERF1',
        protocolVersion: PROTOCOL_VERSION,
      });
    }

    // Attach 20 live spectators.
    for (let i = 0; i < 20; i++) {
      const out = session.applyClientMessage(`cSpec_${i}`, {
        t: 'hello',
        playerId: `pSpec_${i}`,
        displayName: `Spec${i}`,
        matchCode: 'PERF1',
        spectate: true,
      });
      expect(sendsFor(out, `cSpec_${i}`)[0]?.t).toBe('state');
    }
    expect(session.getDiagnostics().spectators).toBe(20);

    const startedAt = performance.now();
    let actionsExecuted = 0;
    let totalDeltasDelivered = 0;
    let seed = 31;

    const startNewHand = () => {
      const outs = session.applyClientMessage('c0', {
        t: 'action',
        action: { t: 'startHand', seed: seed++, dealer: 0 },
      });
      actionsExecuted++;
      const deltas = outs.filter((o) => o.kind === 'sendTo' && o.msg.t === 'delta');
      expect(deltas.length).toBe(24); // 4 seats + 20 spectators
      totalDeltasDelivered += deltas.length;
      assertSchemaAndRedaction(outs, session, { realSeed: seed - 1 });
    };

    startNewHand();

    // Drive at least 60 live player actions across 4 seats + 20 spectators.
    const connForSeat = (seat: Seat) => `c${seat}`;
    while (actionsExecuted < 65) {
      const st = session.getState();
      if (st.phase === 'resolved') {
        startNewHand();
        continue;
      }
      if (st.phase === 'awaitingClaims' && st.pendingClaims) {
        for (const seat of SEATS) {
          if (seat === st.pendingClaims.discard.from) continue;
          if (st.pendingClaims.submitted[seat] !== undefined) continue;
          const outs = session.applyClientMessage(connForSeat(seat), {
            t: 'action',
            action: { t: 'declareClaim', seat, claim: { kind: 'pass' } },
          });
          actionsExecuted++;
          const deltas = outs.filter((o) => o.kind === 'sendTo' && o.msg.t === 'delta');
          totalDeltasDelivered += deltas.length;
          assertSchemaAndRedaction(outs, session, { realSeed: seed - 1 });
          if (session.getState().phase !== 'awaitingClaims') break;
        }
        if (session.getState().phase === 'awaitingClaims') {
          clock += 10_000;
          const outs = session.fireAlarm(clock);
          totalDeltasDelivered += outs.filter(
            (o) => o.kind === 'sendTo' && o.msg.t === 'delta',
          ).length;
          assertSchemaAndRedaction(outs, session, { realSeed: seed - 1 });
        }
        continue;
      }
      if (st.phase === 'turn') {
        const seat = st.turn;
        if (!st.hasDrawn) {
          const outs = session.applyClientMessage(connForSeat(seat), {
            t: 'action',
            action: { t: 'draw', seat },
          });
          actionsExecuted++;
          const deltas = outs.filter((o) => o.kind === 'sendTo' && o.msg.t === 'delta');
          expect(deltas.length).toBeGreaterThanOrEqual(24);
          totalDeltasDelivered += deltas.length;
          assertSchemaAndRedaction(outs, session, { realSeed: seed - 1 });
        } else {
          const tile = st.hands[seat][0]!;
          const outs = session.applyClientMessage(connForSeat(seat), {
            t: 'action',
            action: { t: 'discard', seat, tile },
          });
          actionsExecuted++;
          const deltas = outs.filter((o) => o.kind === 'sendTo' && o.msg.t === 'delta');
          expect(deltas.length).toBeGreaterThanOrEqual(24);
          totalDeltasDelivered += deltas.length;
          assertSchemaAndRedaction(outs, session, { realSeed: seed - 1 });
        }
      }
    }

    const elapsedMs = performance.now() - startedAt;
    const diag = session.getDiagnostics();
    expect(actionsExecuted).toBeGreaterThanOrEqual(65);
    expect(totalDeltasDelivered).toBeGreaterThanOrEqual(60 * 24);
    expect(diag.spectators).toBe(20);
    expect(diag.recentFrames).toBeLessThanOrEqual(24);
    expect(diag.revokedTokens).toBeLessThanOrEqual(64);
    // Generous CI headroom (typically completes in < 300ms even with full Zod validation per delta).
    expect(elapsedMs).toBeLessThan(10_000);
  });
});
