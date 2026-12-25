import {
  type Event,
  type GameState,
  SEATS,
  type Seat,
  analyzeHandTrajectory,
  analyzeMatchFrames,
  buildDecisionHeatmap,
  compareSeatAccuracy,
  decodeFrameDeltas,
  encodeFrameDeltas,
  summarizeFrameDanger,
} from '@mahjong/game-logic';
import {
  PROTOCOL_VERSION,
  REPLAY_MAX_BYTES,
  type ServerMessage,
  cloudReplayUploadSchema,
  serverMessageSchema,
} from '@mahjong/protocol';
import { describe, expect, it } from 'vitest';
import type { Outbound } from '../src/index.js';
import { MatchSession } from './_session.js';

interface RecordedFrame {
  seq: number;
  ts: number;
  state: GameState;
  events: Event[];
}

describe('cross-package MatchSession -> Protocol -> Engine Analysis replay fidelity', () => {
  it('drives a complete multi-hand East match through MatchSession, validates wire & cloud replay schemas, and runs full engine analytics cleanly', () => {
    let clock = 1_700_000_000_000;
    const session = new MatchSession({
      botPaceMs: 0,
      now: () => clock,
      expectedMatchCode: 'FIDEL',
    });

    const wireFrames: RecordedFrame[] = [];
    const authFrames: RecordedFrame[] = [];
    const bookmarks: Array<{ seq: number; kind: string; label: string }> = [];
    let validatedServerMsgs = 0;

    const inspectOutbound = (outs: Outbound[]) => {
      for (const out of outs) {
        if (out.kind !== 'sendTo' && out.kind !== 'broadcast') continue;
        const roundTripped = JSON.parse(JSON.stringify(out.msg)) as ServerMessage;
        const parsed = serverMessageSchema.safeParse(roundTripped);
        expect(parsed.success, `schema failed for ${roundTripped.t}`).toBe(true);
        validatedServerMsgs++;

        if (out.kind === 'sendTo' && out.connectionId === 'c0') {
          if (roundTripped.t === 'delta') {
            const seq = wireFrames.length;
            const ts = clock - 1_700_000_000_000;
            wireFrames.push({ seq, ts, state: roundTripped.state, events: roundTripped.events });
            authFrames.push({
              seq,
              ts,
              state: JSON.parse(JSON.stringify(session.getState())) as GameState,
              events: roundTripped.events,
            });
            for (const ev of roundTripped.events) {
              if (ev.t === 'handStarted') {
                bookmarks.push({
                  seq,
                  kind: 'hand-start',
                  label: `Hand ${session.getHandMetadata().handNo}`,
                });
              } else if (ev.t === 'won' || ev.t === 'drawn-game') {
                bookmarks.push({ seq, kind: 'hand-end', label: ev.t });
              }
            }
          }
        }
      }
    };

    // Seat 1 human host + 3 bots (strong, heuristic, passive) for a full East match.
    inspectOutbound(
      session.applyClientMessage('c0', {
        t: 'hello',
        playerId: 'pHost',
        displayName: 'Host',
        matchCode: 'FIDEL',
        protocolVersion: PROTOCOL_VERSION,
      }),
    );
    inspectOutbound(session.applyClientMessage('c0', { t: 'seatBot', seat: 1, kind: 'strong' }));
    inspectOutbound(session.applyClientMessage('c0', { t: 'seatBot', seat: 2, kind: 'heuristic' }));
    inspectOutbound(session.applyClientMessage('c0', { t: 'seatBot', seat: 3, kind: 'passive' }));
    inspectOutbound(
      session.applyClientMessage('c0', {
        t: 'action',
        action: { t: 'setRules', rules: { matchLength: 'east', faanMin: 0 } },
      }),
    );

    let seed = 101;
    let handsCompleted = 0;
    let guard = 0;

    while (!session.isMatchComplete() && handsCompleted < 8 && guard++ < 2_000) {
      const st = session.getState();
      if (st.phase === 'waiting' || st.phase === 'resolved') {
        if (st.phase === 'resolved') handsCompleted++;
        if (session.isMatchComplete()) break;
        clock += 500;
        inspectOutbound(
          session.applyClientMessage('c0', {
            t: 'action',
            action: { t: 'startHand', seed: seed++ },
          }),
        );
        continue;
      }

      if (st.phase === 'awaitingClaims' && st.pendingClaims) {
        if (st.pendingClaims.discard.from !== 0 && !st.pendingClaims.submitted[0]) {
          clock += 200;
          inspectOutbound(
            session.applyClientMessage('c0', {
              t: 'action',
              action: { t: 'declareClaim', seat: 0, claim: { kind: 'pass' } },
            }),
          );
        }
        clock += 10_000;
        inspectOutbound(session.fireAlarm(clock));
        continue;
      }

      if (st.phase === 'turn' && st.turn === 0) {
        clock += 300;
        if (!st.hasDrawn) {
          inspectOutbound(
            session.applyClientMessage('c0', { t: 'action', action: { t: 'draw', seat: 0 } }),
          );
        }
        const cur = session.getState();
        if (cur.phase === 'turn' && cur.turn === 0 && cur.hands[0].length > 0) {
          // Discard last tile in hand to generate varied realistic decisions.
          const tile = cur.hands[0][cur.hands[0].length - 1]!;
          clock += 300;
          inspectOutbound(
            session.applyClientMessage('c0', {
              t: 'action',
              action: { t: 'discard', seat: 0, tile },
            }),
          );
        }
        continue;
      }

      clock += 5_000;
      inspectOutbound(session.fireAlarm(clock));
    }

    expect(session.isMatchComplete()).toBe(true);
    const matchSummary = session.getMatchSummary();
    expect(matchSummary).not.toBeNull();
    expect(matchSummary!.totalHands).toBeGreaterThanOrEqual(4);
    expect(validatedServerMsgs).toBeGreaterThan(40);
    expect(wireFrames.length).toBeGreaterThan(20);

    // Build portable cloud replay envelope and verify cloudReplayUploadSchema accepts it verbatim.
    const envelope = {
      version: 1,
      title: 'East Match Fidelity Replay',
      record: {
        header: {
          id: 'fidelity-1',
          matchCode: 'FIDEL',
          joinKind: 'online' as const,
          startedAt: 1_700_000_000_000,
          endedAt: clock,
          durationMs: clock - 1_700_000_000_000,
          handsPlayed: matchSummary!.totalHands,
          engineVersion: '0.1.0',
          localSeat: 0 as Seat,
          players: { 0: null, 1: null, 2: null, 3: null },
          finalScoreboard: session.getState().scoreboard,
          rules: session.getState().rules,
        },
        frames: wireFrames.slice(0, 200),
        bookmarks: bookmarks.filter((b) => b.seq < 200),
      },
    };
    const serializedEnvelope = JSON.parse(JSON.stringify(envelope)) as unknown;
    const uploadParsed = cloudReplayUploadSchema.safeParse(serializedEnvelope);
    expect(uploadParsed.success).toBe(true);

    // Compact delta-v1 codec round-trip across ALL wire frames of the full East match:
    // proves raw JSON beyond REPLAY_MAX_BYTES compresses well under it, passes
    // cloudReplayUploadSchema preserving record.frameMeta, decodes to 100% deep-equal states,
    // and produces identical analyzeMatchFrames results.
    const rawAllBytes = Buffer.byteLength(
      JSON.stringify({
        version: 1,
        record: { header: envelope.record.header, frames: wireFrames, bookmarks },
      }),
      'utf8',
    );
    expect(rawAllBytes).toBeGreaterThan(REPLAY_MAX_BYTES);

    const compactFrames = encodeFrameDeltas(wireFrames.map((f) => f.state));
    const maxFaan = wireFrames.reduce((best, f) => {
      const fromState = f.state.lastResult?.kind === 'win' ? f.state.lastResult.faan : 0;
      const fromEvents = f.events.reduce(
        (evBest, ev) => (ev.t === 'won' ? Math.max(evBest, ev.faan) : evBest),
        0,
      );
      return Math.max(best, fromState, fromEvents);
    }, 0);
    const compactEnvelope = {
      version: 1 as const,
      title: 'East Match Fidelity Compact Delta',
      encoding: 'delta-v1' as const,
      summary: {
        handsCount: matchSummary!.totalHands,
        maxFaan,
        mode: 'online' as const,
      },
      compactFrames,
      record: {
        header: envelope.record.header,
        frames: [],
        frameMeta: wireFrames.map(({ seq, ts, events }) => ({ seq, ts, events })),
        bookmarks,
      },
    };
    const compactJson = JSON.stringify(compactEnvelope);
    const compactBytes = Buffer.byteLength(compactJson, 'utf8');
    expect(compactBytes).toBeLessThan(REPLAY_MAX_BYTES);
    expect(rawAllBytes / compactBytes).toBeGreaterThan(4);

    const compactParsed = cloudReplayUploadSchema.safeParse(JSON.parse(compactJson));
    expect(compactParsed.success).toBe(true);
    if (compactParsed.success) {
      expect(compactParsed.data.encoding).toBe('delta-v1');
      expect(compactParsed.data.record.frameMeta).toHaveLength(wireFrames.length);
      const decodedStates = decodeFrameDeltas(
        compactParsed.data.compactFrames as ReturnType<typeof encodeFrameDeltas>,
      );
      expect(decodedStates).toHaveLength(wireFrames.length);
      for (let i = 0; i < wireFrames.length; i++) {
        expect(decodedStates[i]).toEqual(wireFrames[i]!.state);
      }
      const reconstructedFrames: RecordedFrame[] = decodedStates.map((state, i) => {
        const meta = compactParsed.data.record.frameMeta![i]!;
        return {
          seq: meta.seq,
          ts: meta.ts ?? 0,
          state,
          events: meta.events as Event[],
        };
      });
      const decodedAnalysis = analyzeMatchFrames(reconstructedFrames, 0);
      expect(decodedAnalysis).toEqual(analyzeMatchFrames(wireFrames, 0));
    }

    // Run full multi-hand analytics (`analyzeMatchFrames`) on BOTH wire-projected and authoritative frames.
    const wireAnalysis = analyzeMatchFrames(wireFrames, 0);
    expect(wireAnalysis.seat).toBe(0);
    expect(wireAnalysis.hands.length).toBeGreaterThanOrEqual(4);
    expect(Number.isFinite(wireAnalysis.overallAccuracyPct)).toBe(true);
    expect(wireAnalysis.overallAccuracyPct).toBeGreaterThanOrEqual(0);
    expect(wireAnalysis.overallAccuracyPct).toBeLessThanOrEqual(100);
    expect(wireAnalysis.totalDecisions).toBeGreaterThan(0);

    const authAnalysis = analyzeMatchFrames(authFrames, 0);
    expect(authAnalysis.hands.length).toBe(wireAnalysis.hands.length);
    expect(authAnalysis.overallAccuracyPct).toBeGreaterThanOrEqual(0);
    expect(authAnalysis.overallAccuracyPct).toBeLessThanOrEqual(100);

    // Run single-hand trajectory + decision heatmap over the first hand slice.
    const firstHandEndIdx = wireFrames.findIndex((f) => f.state.phase === 'resolved');
    const firstHandSlice =
      firstHandEndIdx > 0 ? wireFrames.slice(0, firstHandEndIdx + 1) : wireFrames;
    const trajectory = analyzeHandTrajectory(firstHandSlice, 0, { includeClaims: true });
    const heatmap = buildDecisionHeatmap(trajectory, firstHandSlice);
    for (const marker of heatmap) {
      expect(marker.frameIndex).toBeGreaterThanOrEqual(0);
      expect(marker.frameIndex).toBeLessThan(firstHandSlice.length);
      expect(['optimal', 'good', 'inaccuracy', 'mistake']).toContain(marker.grade);
    }

    // Compare accuracy across all 4 seats (zero NaNs, bounded [0..100]).
    const seatComparison = compareSeatAccuracy(authFrames, { includeClaims: true });
    expect(seatComparison).toHaveLength(SEATS.length);
    for (const entry of seatComparison) {
      expect(Number.isFinite(entry.accuracyPct)).toBe(true);
      expect(entry.accuracyPct).toBeGreaterThanOrEqual(0);
      expect(entry.accuracyPct).toBeLessThanOrEqual(100);
    }

    // Run summarizeFrameDanger across active play frames (zero crashes, valid metrics).
    const activeSample = wireFrames
      .filter((f) => f.state.phase === 'turn' || f.state.phase === 'awaitingClaims')
      .slice(0, 15);
    expect(activeSample.length).toBeGreaterThan(0);
    for (const frame of activeSample) {
      const danger = summarizeFrameDanger(frame.state, 0);
      expect(danger.viewerSeat).toBe(0);
      expect(danger.wallRemaining).toBe(frame.state.wall.length);
      expect(Array.isArray(danger.highestRiskFaces)).toBe(true);
      expect(Array.isArray(danger.safestFaces)).toBe(true);
    }
  });
});
