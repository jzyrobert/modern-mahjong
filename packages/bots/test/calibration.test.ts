import {
  DEFAULT_RULES,
  type GameState,
  SEATS,
  type Seat,
  type Suit,
  type Tile,
  type Wind,
  assertTileConservation,
  emptyState,
  getRulePreset,
  nextRoundState,
  reduce,
  soloRulesFrom,
  startNextHand,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import {
  type AnyBotKind,
  type Bot,
  allBots,
  heuristicBot,
  passiveBot,
  runBotTurns,
  simpleBot,
  strongBot,
} from '../src/index.js';

const s = (suit: Suit, rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9, copy: 0 | 1 | 2 | 3 = 0): Tile => ({
  kind: 'suit',
  suit,
  rank,
  copy,
});

const h = (honor: 'E' | 'S' | 'W' | 'N' | 'Z' | 'F' | 'B', copy: 0 | 1 | 2 | 3 = 0): Tile => ({
  kind: 'honor',
  honor,
  copy,
});

describe('bot calibration guardrails across all 4 tiers', () => {
  it('strongBot outperforms simpleBot on faanMin: 3 in wins and total winning faan within fast latency bounds', () => {
    const seats: Record<Seat, Bot<AnyBotKind>> = {
      0: strongBot,
      1: simpleBot,
      2: strongBot,
      3: simpleBot,
    };
    const rules = soloRulesFrom({ ...DEFAULT_RULES, faanMin: 3 });

    let strongWins = 0;
    let simpleWins = 0;
    let strongFaanTotal = 0;
    let simpleFaanTotal = 0;
    let draws = 0;
    const t0 = performance.now();

    for (let handIdx = 0; handIdx < 16; handIdx++) {
      let state = reduce(
        emptyState(rules),
        { t: 'startHand', seed: 30_000 + handIdx, dealer: (handIdx % 4) as Seat },
        1_700_000_000_000,
      ).state;
      let steps = 0;
      while (state.phase !== 'resolved' && steps < 450) {
        steps++;
        if (state.phase === 'turn') {
          runBotTurns(
            () => state,
            seats,
            (action) => {
              ({ state } = reduce(state, action, 1_700_000_000_000 + steps * 100));
            },
          );
        } else if (state.phase === 'awaitingClaims' && state.pendingClaims) {
          for (const seat of SEATS) {
            if (state.phase !== 'awaitingClaims' || !state.pendingClaims) break;
            if (seat === state.lastDiscard?.from) continue;
            if (state.pendingClaims.submitted[seat] !== undefined) continue;
            const claim = seats[seat].pickClaim({ state, seat });
            ({ state } = reduce(
              state,
              { t: 'declareClaim', seat, claim },
              1_700_000_000_000 + steps * 100,
            ));
          }
          if (state.phase === 'awaitingClaims') {
            ({ state } = reduce(state, { t: 'resolveClaims', nowMs: 1_700_000_999_000 }));
          }
        }
      }
      expect(state.phase).toBe('resolved');
      assertTileConservation(state);
      if (state.lastResult?.kind === 'win') {
        if (state.lastResult.winner === 0 || state.lastResult.winner === 2) {
          strongWins++;
          strongFaanTotal += state.lastResult.faan;
        } else {
          simpleWins++;
          simpleFaanTotal += state.lastResult.faan;
        }
      } else {
        draws++;
      }
    }

    const elapsedMs = performance.now() - t0;
    expect(strongWins + simpleWins + draws).toBe(16);
    expect(strongWins).toBeGreaterThanOrEqual(simpleWins);
    expect(strongFaanTotal).toBeGreaterThan(simpleFaanTotal);
    expect(elapsedMs).toBeLessThan(20_000);
  });

  it('strongBot achieves 0% live-flush feed rate across 12 exposed-flush folding scenarios (lower than passive/simple)', () => {
    const suits: Suit[] = ['man', 'pin', 'sou'];
    let strongFeeds = 0;
    let passiveFeeds = 0;

    for (let i = 0; i < 12; i++) {
      const threatSuit = suits[i % 3]!;
      const safeSuit1 = suits[(i + 1) % 3]!;
      const safeSuit2 = suits[(i + 2) % 3]!;
      const safeRank = ([1, 9] as const)[i % 2]!;

      // Disconnected >= 2-shanten hand holding dangerous live threatSuit tiles + safe genbutsu.
      // Put a live threatSuit middle tile LAST so passiveBot (which discards last tile) feeds it!
      const hand14: Tile[] = [
        s(safeSuit1, safeRank, 0),
        s(safeSuit1, 3),
        s(safeSuit1, 6),
        s(safeSuit2, 2),
        s(safeSuit2, 5),
        s(safeSuit2, 8),
        s(safeSuit2, 9),
        h('E'),
        h('S'),
        h('W'),
        h('N'),
        s(threatSuit, 4),
        s(threatSuit, 6),
        s(threatSuit, 5), // live dangerous middle tile of opponent's flush!
      ];
      const state: GameState = {
        ...emptyState({ ...DEFAULT_RULES, faanMin: 3 }),
        phase: 'turn',
        turn: 0,
        hasDrawn: true,
        drewThisTurn: true,
        hands: { 0: hand14, 1: [], 2: [], 3: [] },
        melds: {
          0: [],
          1: [
            { kind: 'chi', tiles: [s(threatSuit, 1), s(threatSuit, 2), s(threatSuit, 3)], from: 0 },
            {
              kind: 'chi',
              tiles: [s(threatSuit, 7), s(threatSuit, 8), s(threatSuit, 9, 0)],
              from: 0,
            },
            {
              kind: 'peng',
              tiles: [s(threatSuit, 9, 1), s(threatSuit, 9, 2), s(threatSuit, 9, 3)],
              from: 2,
            },
          ],
          2: [],
          3: [],
        },
        discards: {
          0: [],
          1: [s(safeSuit1, safeRank, 1), s(safeSuit2, 1)],
          2: [],
          3: [],
        },
        wall: new Array(8).fill(s(safeSuit2, 3)),
      };

      const strongPick = strongBot.pickDiscard({ state, seat: 0 });
      const passivePick = passiveBot.pickDiscard({ state, seat: 0 });

      if (strongPick.kind === 'suit' && strongPick.suit === threatSuit) strongFeeds++;
      if (passivePick.kind === 'suit' && passivePick.suit === threatSuit) passiveFeeds++;
    }

    expect(strongFeeds).toBe(0);
    expect(strongFeeds).toBeLessThan(passiveFeeds);
  });

  it('all 4 registered bot tiers are deterministic and return legal tiles on opening turns', () => {
    const tiers: Bot<AnyBotKind>[] = [
      allBots.simple,
      allBots.passive,
      allBots.heuristic,
      allBots.strong,
    ];
    expect(tiers).toEqual([simpleBot, passiveBot, heuristicBot, strongBot]);

    const state = reduce(emptyState(DEFAULT_RULES), { t: 'startHand', seed: 99, dealer: 0 }).state;
    for (const bot of tiers) {
      const p1 = bot.pickDiscard({ state, seat: 0 });
      const p2 = bot.pickDiscard({ state, seat: 0 });
      expect(p1).toEqual(p2);
      expect(state.hands[0].some((t) => t === p1)).toBe(true);
    }
  });

  it('completes a full 16+ hand 4-wind (一雀) match across all 4 bot tiers under full-4wind-hk rules', () => {
    const seats: Record<Seat, Bot<AnyBotKind>> = {
      0: strongBot,
      1: heuristicBot,
      2: passiveBot,
      3: simpleBot,
    };
    const preset = getRulePreset('full-4wind-hk');
    const rules = soloRulesFrom({ ...DEFAULT_RULES, ...preset.rules });
    const t0 = performance.now();

    let state = reduce(
      emptyState(rules),
      { t: 'startHand', seed: 77_000, dealer: 0 },
      1_700_000_000_000,
    ).state;

    const windsVisited: Wind[] = [state.prevailingWind];
    let handsPlayed = 0;
    let matchDone = false;

    for (let handIdx = 0; handIdx < 120; handIdx++) {
      let steps = 0;
      while (state.phase !== 'resolved' && steps < 450) {
        steps++;
        const nowMs = 1_700_000_000_000 + handIdx * 100_000 + steps * 100;
        if (state.phase === 'turn') {
          runBotTurns(
            () => state,
            seats,
            (action) => {
              ({ state } = reduce(state, action, nowMs));
            },
          );
        } else if (state.phase === 'awaitingClaims' && state.pendingClaims) {
          for (const seat of SEATS) {
            if (state.phase !== 'awaitingClaims' || !state.pendingClaims) break;
            if (seat === state.lastDiscard?.from) continue;
            if (state.pendingClaims.submitted[seat] !== undefined) continue;
            const claim = seats[seat].pickClaim({ state, seat });
            ({ state } = reduce(state, { t: 'declareClaim', seat, claim }, nowMs));
          }
          if (state.phase === 'awaitingClaims') {
            ({ state } = reduce(state, { t: 'resolveClaims', nowMs: nowMs + 10_000 }));
          }
        }
      }

      expect(state.phase).toBe('resolved');
      assertTileConservation(state);
      // Zero-sum scoreboard invariant holds after every hand under hk-exponential payouts.
      const scoreSum = SEATS.reduce((acc: number, s) => acc + state.scoreboard[s], 0);
      expect(scoreSum).toBe(0);
      handsPlayed++;

      const next = nextRoundState(state);
      if (next.matchComplete) {
        matchDone = true;
        break;
      }

      state = startNextHand(
        state,
        77_001 + handIdx,
        1_700_000_000_000 + (handIdx + 1) * 100_000,
      ).state;
      expect(state.dealer).toBe(next.dealer);
      expect(state.prevailingWind).toBe(next.prevailingWind);
      if (windsVisited[windsVisited.length - 1] !== state.prevailingWind) {
        windsVisited.push(state.prevailingWind);
      }
    }

    expect(matchDone).toBe(true);
    expect(handsPlayed).toBeGreaterThanOrEqual(16);
    expect(windsVisited).toEqual(['E', 'S', 'W', 'N']);
    expect(performance.now() - t0).toBeLessThan(25_000);
  });

  it('runs a deterministic 12-hand strongBot vs heuristicBot head-to-head under classic-3faan (hk-exponential) with zero illegal actions and <15ms/turn', () => {
    const seats: Record<Seat, Bot<AnyBotKind>> = {
      0: strongBot,
      1: heuristicBot,
      2: strongBot,
      3: heuristicBot,
    };
    const preset = getRulePreset('classic-3faan');
    const rules = soloRulesFrom({
      ...DEFAULT_RULES,
      ...preset.rules,
      payoutMode: 'hk-exponential',
    });

    let strongWins = 0;
    let heuristicWins = 0;
    let draws = 0;
    let totalTurns = 0;
    const t0 = performance.now();
    const outcomes: string[] = [];

    for (let handIdx = 0; handIdx < 12; handIdx++) {
      let state = reduce(
        emptyState(rules),
        { t: 'startHand', seed: 51_000 + handIdx, dealer: (handIdx % 4) as Seat },
        1_700_000_000_000,
      ).state;
      let steps = 0;
      while (state.phase !== 'resolved' && steps < 450) {
        steps++;
        const nowMs = 1_700_000_000_000 + handIdx * 100_000 + steps * 100;
        if (state.phase === 'turn') {
          totalTurns++;
          runBotTurns(
            () => state,
            seats,
            (action) => {
              // Any illegal bot action throws IllegalActionError and fails the test immediately.
              ({ state } = reduce(state, action, nowMs));
            },
          );
        } else if (state.phase === 'awaitingClaims' && state.pendingClaims) {
          for (const seat of SEATS) {
            if (state.phase !== 'awaitingClaims' || !state.pendingClaims) break;
            if (seat === state.lastDiscard?.from) continue;
            if (state.pendingClaims.submitted[seat] !== undefined) continue;
            const claim = seats[seat].pickClaim({ state, seat });
            ({ state } = reduce(state, { t: 'declareClaim', seat, claim }, nowMs));
          }
          if (state.phase === 'awaitingClaims') {
            ({ state } = reduce(state, { t: 'resolveClaims', nowMs: nowMs + 10_000 }));
          }
        }
      }

      expect(state.phase).toBe('resolved');
      assertTileConservation(state);
      const scoreSum = SEATS.reduce((acc: number, seat) => acc + state.scoreboard[seat], 0);
      expect(scoreSum).toBe(0);

      if (state.lastResult?.kind === 'win') {
        expect(state.lastResult.faan).toBeGreaterThanOrEqual(3);
        outcomes.push(`win:${state.lastResult.winner}:${state.lastResult.faan}`);
        if (state.lastResult.winner === 0 || state.lastResult.winner === 2) strongWins++;
        else heuristicWins++;
      } else {
        outcomes.push('draw');
        draws++;
      }
    }

    const elapsedMs = performance.now() - t0;
    const avgMsPerTurn = elapsedMs / Math.max(1, totalTurns);
    expect(strongWins + heuristicWins + draws).toBe(12);
    expect(totalTurns).toBeGreaterThan(0);
    expect(avgMsPerTurn).toBeLessThan(15);

    // Determinism check: replaying seed 51_000 yields the exact same outcome.
    let replayState = reduce(
      emptyState(rules),
      { t: 'startHand', seed: 51_000, dealer: 0 },
      1_700_000_000_000,
    ).state;
    let replaySteps = 0;
    while (replayState.phase !== 'resolved' && replaySteps < 450) {
      replaySteps++;
      const nowMs = 1_700_000_000_000 + replaySteps * 100;
      if (replayState.phase === 'turn') {
        runBotTurns(
          () => replayState,
          seats,
          (action) => {
            ({ state: replayState } = reduce(replayState, action, nowMs));
          },
        );
      } else if (replayState.phase === 'awaitingClaims' && replayState.pendingClaims) {
        for (const seat of SEATS) {
          if (replayState.phase !== 'awaitingClaims' || !replayState.pendingClaims) break;
          if (seat === replayState.lastDiscard?.from) continue;
          if (replayState.pendingClaims.submitted[seat] !== undefined) continue;
          const claim = seats[seat].pickClaim({ state: replayState, seat });
          ({ state: replayState } = reduce(replayState, { t: 'declareClaim', seat, claim }, nowMs));
        }
        if (replayState.phase === 'awaitingClaims') {
          ({ state: replayState } = reduce(replayState, {
            t: 'resolveClaims',
            nowMs: nowMs + 10_000,
          }));
        }
      }
    }
    const replayOutcome =
      replayState.lastResult?.kind === 'win'
        ? `win:${replayState.lastResult.winner}:${replayState.lastResult.faan}`
        : 'draw';
    expect(replayOutcome).toBe(outcomes[0]);
  });
});
