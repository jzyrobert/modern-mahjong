import { isDeepStrictEqual } from 'node:util';
import { type AnyBotKind, allBots } from '@mahjong/bots';
import {
  type Action,
  DEFAULT_RULES,
  type ReplayFrameLike,
  SEATS,
  type Seat,
  analyzeMatchFrames,
  buildPlayerReportCard,
  compareSeatAccuracy,
  emptyState,
  extractMatchHighlights,
  recordedSeats,
  reduce,
  scoredTsumoFaan,
  shownSeatsByFrame,
  soloRulesFrom,
  splitFramesByHand,
  summarizeFrameDanger,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { projectStateFor, redactEventsFor } from '../src/index.js';

const BOT_BY_SEAT: Record<Seat, AnyBotKind> = {
  0: 'passive',
  1: 'strong',
  2: 'heuristic',
  3: 'passive',
};

/** Plays bot hands, recording the full table after every engine action, as solo play does. */
function recordTable(seed: number, handCount: number): ReplayFrameLike[] {
  const frames: ReplayFrameLike[] = [];
  let state = emptyState(soloRulesFrom(DEFAULT_RULES));
  const apply = (action: Action) => {
    const result = reduce(state, action, 1_700_000_000_000);
    state = result.state;
    frames.push({ seq: frames.length, state, events: result.events });
  };
  for (let hand = 0; hand < handCount; hand++) {
    apply({ t: 'startHand', seed: seed + hand, dealer: (hand % 4) as Seat });
    while (state.phase !== 'resolved') {
      if (state.phase === 'awaitingClaims') {
        const { discard, submitted } = state.pendingClaims!;
        const seat = SEATS.find((s) => s !== discard.from && !submitted[s])!;
        apply({
          t: 'declareClaim',
          seat,
          claim: allBots[BOT_BY_SEAT[seat]].pickClaim({ state, seat }),
        });
        continue;
      }
      const seat = state.turn;
      if (!state.hasDrawn) {
        apply({ t: 'draw', seat });
      } else if (scoredTsumoFaan(state, seat) !== null) {
        apply({ t: 'declareWin', seat, selfDraw: true });
      } else {
        apply(
          allBots.strong.pickTurnAction!({ state, seat }) ?? {
            t: 'discard',
            seat,
            tile: allBots[BOT_BY_SEAT[seat]].pickDiscard({ state, seat }),
          },
        );
      }
    }
  }
  return frames;
}

/** The same match as a client that only receives its own view over the wire records it. */
function recordedBy(viewer: Seat | 'spectator', table: ReplayFrameLike[]): ReplayFrameLike[] {
  return table.map(({ seq, state, events }) => {
    const publicHandSeed = state.seed + 90_000;
    return {
      seq,
      state: projectStateFor(state, viewer, publicHandSeed),
      events: redactEventsFor(events, viewer, publicHandSeed),
    };
  });
}

describe('analysis of a recording made from projected frames', () => {
  // Each of these matches contains a concealed gang.
  const tables = [9, 63].map((seed) => recordTable(seed, 2));

  it('knows which hands are real in every frame', () => {
    for (const table of tables) {
      expect(shownSeatsByFrame(table).every((seats) => seats.length === 4)).toBe(true);
      for (const viewer of [...SEATS, 'spectator'] as const) {
        const recording = recordedBy(viewer, table);
        const real = recording.map(({ state }, i) =>
          SEATS.filter((seat) => isDeepStrictEqual(state.hands[seat], table[i]!.state.hands[seat])),
        );
        expect(shownSeatsByFrame(recording)).toEqual(real);
      }
    }
  });

  it("grades only the recorder, exactly as the full table's recording does", () => {
    for (const table of tables) {
      const truth = compareSeatAccuracy(table, { includeClaims: true });
      expect(truth.map((entry) => entry.seat)).toEqual([0, 1, 2, 3]);
      for (const viewer of SEATS) {
        const recording = recordedBy(viewer, table);
        expect(compareSeatAccuracy(recording, { includeClaims: true })).toEqual([truth[viewer]]);
        expect(buildPlayerReportCard(recording, viewer)).toEqual(
          buildPlayerReportCard(table, viewer),
        );
        for (const other of SEATS) {
          if (other === viewer) continue;
          expect(analyzeMatchFrames(recording, other).totalDecisions).toBe(0);
          expect(buildPlayerReportCard(recording, other).totalDecisions).toBe(0);
        }
      }
    }
  });

  it('grades nobody in a recording made by a spectator', () => {
    for (const table of tables) {
      expect(compareSeatAccuracy(recordedBy('spectator', table), { includeClaims: true })).toEqual(
        [],
      );
    }
  });

  it('finds the recorder when the recording starts in the middle of a hand', () => {
    for (const hand of splitFramesByHand(recordedBy(2, tables[0]!))) {
      const ends = hand.findIndex(({ state }) => state.phase === 'resolved');
      for (let start = 0; start < ends; start++) {
        expect(recordedSeats(hand.slice(start))).toEqual([2]);
      }
      expect(recordedSeats(hand.slice(ends))).toEqual([]);
    }
  });

  it('rates danger exactly as the full table does', () => {
    for (const table of tables) {
      for (const viewer of SEATS) {
        recordedBy(viewer, table).forEach(({ state }, i) => {
          expect(summarizeFrameDanger(state, viewer)).toEqual(
            summarizeFrameDanger(table[i]!.state, viewer),
          );
        });
      }
    }
  });

  it('omits the opening benchmark when the wall was never sent', () => {
    for (const table of tables) {
      expect(analyzeMatchFrames(table, 0).hands.every((hand) => hand.openingEfficiency)).toBe(true);
      const review = analyzeMatchFrames(recordedBy(0, table), 0);
      expect(review.hands.some((hand) => hand.openingEfficiency)).toBe(false);
      expect(review.avgOptimalDrawsToTenpai).toBeNull();
    }
  });

  it('builds highlights only from wins and the recorder', () => {
    const wins = (frames: ReplayFrameLike[]) =>
      extractMatchHighlights(frames, { maxHighlights: 99 }).filter(
        (h) => h.kind === 'big-hand' || h.kind === 'clutch-win',
      );
    for (const table of tables) {
      for (const viewer of [...SEATS, 'spectator'] as const) {
        const recording = recordedBy(viewer, table);
        expect(wins(recording)).toEqual(wins(table));
        for (const h of extractMatchHighlights(recording, { maxHighlights: 99 })) {
          if (h.kind === 'big-hand' || h.kind === 'clutch-win') continue;
          expect(h.kind).not.toBe('tenpai-race');
          expect(h.seat).toBe(viewer);
        }
      }
    }
  });
});
