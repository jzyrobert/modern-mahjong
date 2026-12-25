import {
  type Action,
  DEFAULT_RULES,
  type GameState,
  type RuleConfig,
  SEATS,
  type Seat,
  type Tile,
  applyAction,
  emptyState,
  parseHandNotation,
} from '@mahjong/game-logic';
import { type AnyBotKind, type Bot, runBotTurns } from '../src/index.js';

type Seats = Record<Seat, Bot<AnyBotKind>>;

/** Tiles from compact notation, e.g. `tiles('123m55sEE')`. */
export function tiles(notation: string): Tile[] {
  const parsed = parseHandNotation(notation);
  if (!parsed.ok) throw new Error(`bad hand: ${notation}`);
  return parsed.concealed;
}

/** Seat 0 to discard from `hand`, with nothing else on the table unless `rest` adds it. */
export function turnState(
  rules: Partial<RuleConfig>,
  hand: string,
  rest: Partial<GameState> = {},
): GameState {
  return {
    ...emptyState({ ...DEFAULT_RULES, ...rules }),
    phase: 'turn',
    turn: 0,
    hasDrawn: true,
    drewThisTurn: true,
    hands: { 0: tiles(hand), 1: [], 2: [], 3: [] },
    wall: new Array(50).fill(tiles('9p')[0]),
    ...rest,
  };
}

/** Seat 0 holding `hand` when `from` throws `thrown`. */
export function claimState(
  rules: Partial<RuleConfig>,
  hand: string,
  thrown: string,
  from: Seat,
  rest: Partial<GameState> = {},
): GameState {
  const discard = { tile: { ...tiles(thrown)[0]!, copy: 3 as const }, from };
  return {
    ...turnState(rules, hand),
    phase: 'awaitingClaims',
    turn: from,
    lastDiscard: discard,
    pendingClaims: { discard, deadlineMs: 1, submitted: {} },
    deadWall: new Array(14).fill(tiles('9p')[0]),
    ...rest,
  };
}

/** Plays one hand to its end; an illegal bot action throws. */
export function playHand(rules: RuleConfig, seats: Seats, seed: number, dealer: Seat): GameState {
  let state = emptyState(rules);
  let nowMs = 1_700_000_000_000;
  const apply = (action: Action): void => {
    nowMs += 100;
    ({ state } = applyAction(state, action, nowMs));
  };
  apply({ t: 'startHand', seed, dealer });
  for (let round = 0; state.phase !== 'resolved'; round++) {
    if (round > 500) throw new Error(`seed ${seed} never ends`);
    runBotTurns(() => state, seats, apply);
    for (const seat of SEATS) {
      const pending = state.pendingClaims;
      if (state.phase !== 'awaitingClaims' || !pending) break;
      if (seat === pending.discard.from || pending.submitted[seat] !== undefined) continue;
      apply({ t: 'declareClaim', seat, claim: seats[seat].pickClaim({ state, seat }) });
    }
    if (state.phase === 'awaitingClaims') {
      nowMs += 60_000;
      apply({ t: 'resolveClaims', nowMs });
    }
  }
  return state;
}

export interface Tally {
  wins: number;
  points: number;
  dealIns: number;
}

/**
 * Two of each bot at one table. Every deal is played twice with the bots trading places, so both
 * hold the same tiles and the difference between their tallies is down to play.
 */
export function duel(
  rules: RuleConfig,
  first: Bot<AnyBotKind>,
  second: Bot<AnyBotKind>,
  deals: number,
  seed: number,
): [Tally, Tally] {
  const tallies: [Tally, Tally] = [
    { wins: 0, points: 0, dealIns: 0 },
    { wins: 0, points: 0, dealIns: 0 },
  ];
  for (let deal = 0; deal < deals; deal++) {
    for (const swap of [0, 1]) {
      const [a, b] = swap ? [second, first] : [first, second];
      const seats: Seats = { 0: a, 1: b, 2: a, 3: b };
      const end = playHand(rules, seats, seed + deal, (deal % 4) as Seat);
      for (const seat of SEATS) {
        const tally = tallies[(seat % 2) ^ swap]!;
        tally.points += end.scoreboard[seat];
        if (end.lastResult?.kind !== 'win') continue;
        if (end.lastResult.winner === seat) tally.wins++;
        else if (end.lastResult.from === seat) tally.dealIns++;
      }
    }
  }
  return tallies;
}
