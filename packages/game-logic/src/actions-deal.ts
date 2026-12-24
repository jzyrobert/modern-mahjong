import { type Event, IllegalActionError } from './actions-types.js';
import { rollDice, shuffle } from './rng.js';
import type { DiePair, GameState, OpeningRolls, RuleConfig, Seat, Wind } from './state.js';
import {
  DEFAULT_RULES,
  FAAN_OPTIONS,
  SEATS,
  computeTurnDeadline,
  emptyState,
  nextRoundState,
  nextWind,
} from './state.js';
import type { Tile } from './tiles.js';
import { buildWall } from './tiles.js';

export function setRules(
  state: GameState,
  patch: Partial<RuleConfig>,
): { state: GameState; events: Event[] } {
  if (state.phase !== 'waiting' && state.phase !== 'resolved') {
    throw new IllegalActionError('PHASE', 'rules can only change between hands');
  }
  const merged: RuleConfig = { ...state.rules, ...patch };
  validateRules(merged);
  if (rulesEqual(merged, state.rules)) {
    return { state, events: [] };
  }
  return {
    state: { ...state, rules: merged },
    events: [{ t: 'rulesChanged', rules: merged }],
  };
}

function validateRules(rules: RuleConfig): void {
  if (!FAAN_OPTIONS.includes(rules.faanMin)) {
    throw new IllegalActionError('RULES', `invalid faanMin: ${String(rules.faanMin)}`);
  }
  if (
    typeof rules.allowSevenPairs !== 'boolean' ||
    typeof rules.allowThirteenOrphans !== 'boolean'
  ) {
    throw new IllegalActionError('RULES', 'special-shape rule flags must be booleans');
  }
  if (!Number.isFinite(rules.turnTimeoutMs) || rules.turnTimeoutMs < 0) {
    throw new IllegalActionError('RULES', 'turnTimeoutMs must be a non-negative finite number');
  }
  if (!Number.isFinite(rules.claimWindowMs) || rules.claimWindowMs < 0) {
    throw new IllegalActionError('RULES', 'claimWindowMs must be a non-negative finite number');
  }
  if (
    rules.claimSoftWindowMs !== undefined &&
    (!Number.isFinite(rules.claimSoftWindowMs) || rules.claimSoftWindowMs < 0)
  ) {
    throw new IllegalActionError('RULES', 'claimSoftWindowMs must be a non-negative finite number');
  }
  if (
    rules.claimHardWindowMs !== undefined &&
    (!Number.isFinite(rules.claimHardWindowMs) || rules.claimHardWindowMs < 0)
  ) {
    throw new IllegalActionError('RULES', 'claimHardWindowMs must be a non-negative finite number');
  }
  if (
    rules.claimSoftWindowMs !== undefined &&
    rules.claimHardWindowMs !== undefined &&
    rules.claimSoftWindowMs > rules.claimHardWindowMs
  ) {
    throw new IllegalActionError('RULES', 'claimSoftWindowMs cannot exceed claimHardWindowMs');
  }
  if (rules.faanMax !== undefined) {
    if (!Number.isInteger(rules.faanMax) || rules.faanMax < 1 || rules.faanMax < rules.faanMin) {
      throw new IllegalActionError(
        'RULES',
        `invalid faanMax: ${String(rules.faanMax)} (must be integer >= max(1, faanMin))`,
      );
    }
  }
  if (
    rules.payoutMode !== undefined &&
    rules.payoutMode !== 'linear' &&
    rules.payoutMode !== 'hk-exponential'
  ) {
    throw new IllegalActionError('RULES', `invalid payoutMode: ${String(rules.payoutMode)}`);
  }
  if (rules.extendedYaku !== undefined && typeof rules.extendedYaku !== 'boolean') {
    throw new IllegalActionError('RULES', 'extendedYaku must be a boolean');
  }
  if (rules.discarderPaysAll !== undefined && typeof rules.discarderPaysAll !== 'boolean') {
    throw new IllegalActionError('RULES', 'discarderPaysAll must be a boolean');
  }
  if (
    rules.matchLength !== undefined &&
    rules.matchLength !== 'endless' &&
    rules.matchLength !== 'east' &&
    rules.matchLength !== 'full'
  ) {
    throw new IllegalActionError('RULES', `invalid matchLength: ${String(rules.matchLength)}`);
  }
  if (rules.claimHardWindowMs !== undefined && rules.claimWindowMs > rules.claimHardWindowMs) {
    throw new IllegalActionError('RULES', 'claimWindowMs cannot exceed claimHardWindowMs');
  }
}

function rulesEqual(a: RuleConfig, b: RuleConfig): boolean {
  return (
    a.faanMin === b.faanMin &&
    a.faanMax === b.faanMax &&
    a.allowSevenPairs === b.allowSevenPairs &&
    a.allowThirteenOrphans === b.allowThirteenOrphans &&
    a.extendedYaku === b.extendedYaku &&
    a.payoutMode === b.payoutMode &&
    a.discarderPaysAll === b.discarderPaysAll &&
    a.matchLength === b.matchLength &&
    a.turnTimeoutMs === b.turnTimeoutMs &&
    a.claimWindowMs === b.claimWindowMs &&
    a.claimSoftWindowMs === b.claimSoftWindowMs &&
    a.claimHardWindowMs === b.claimHardWindowMs
  );
}

export function startHand(
  prev: GameState,
  seed: number,
  dealerInput: Seat | undefined,
  prevailingWindInput?: Wind,
  nowMs?: number,
  shuffledWall?: readonly Tile[],
): { state: GameState; events: Event[] } {
  if (prev.phase !== 'waiting' && prev.phase !== 'resolved') {
    throw new IllegalActionError('PHASE', 'cannot start a new hand while one is in progress');
  }
  const rules: RuleConfig = prev.rules ?? DEFAULT_RULES;
  const fresh = emptyState(rules);
  const openingRolls = computeOpeningRolls(prev, seed);
  let dealer: Seat = dealerInput ?? prev.dealer;
  if (dealerInput === undefined && openingRolls.fullRoll) {
    let bestSum = -1;
    let bestSeat: Seat = prev.dealer;
    for (const s of SEATS) {
      const pair = openingRolls.dice[s];
      if (!pair) continue;
      const sum = pair[0] + pair[1];
      if (sum > bestSum) {
        bestSum = sum;
        bestSeat = s;
      }
    }
    dealer = bestSeat;
  }
  const roundStartDealer: Seat = prev.roundStartDealer ?? dealer;
  let prevailingWind: Wind = prevailingWindInput ?? prev.prevailingWind;
  if (
    prevailingWindInput === undefined &&
    prev.phase === 'resolved' &&
    dealerInput !== undefined &&
    dealerInput !== prev.dealer &&
    dealerInput === roundStartDealer
  ) {
    prevailingWind = nextWind(prev.prevailingWind);
  }
  const wall = shuffledWall ? [...shuffledWall] : shuffle(buildWall(), seed);
  // Last 14 tiles are the dead wall (gang replacements).
  const deadWall = wall.splice(wall.length - 14, 14);

  const hands: Record<Seat, Tile[]> = { 0: [], 1: [], 2: [], 3: [] };
  // Deal 13 tiles per player; dealer gets 14 (will discard first without drawing).
  for (let round = 0; round < 13; round++) {
    for (const seat of SEATS) hands[seat].push(wall.pop()!);
  }
  hands[dealer].push(wall.pop()!);

  const state: GameState = {
    ...fresh,
    seed,
    dealer,
    roundStartDealer,
    turn: dealer,
    hasDrawn: true, // dealer effectively just drew their 14th tile
    drewThisTurn: true,
    phase: 'turn',
    wall,
    deadWall,
    hands,
    scoreboard: prev.scoreboard,
    prevailingWind,
    openingRolls,
    turnDeadlineMs: computeTurnDeadline(prev.rules, nowMs),
  };
  return {
    state,
    events: [
      { t: 'handStarted', seed },
      { t: 'opened', rolls: openingRolls },
    ],
  };
}

/**
 * Convenience helper to advance a resolved hand to the next hand in a
 * multi-hand match, automatically applying HK dealer rotation, prevailing
 * wind progression (`E → S → W → N`), and `rules.matchLength` completion check.
 */
export function startNextHand(
  prev: GameState,
  seed: number,
  nowMs?: number,
): { state: GameState; events: Event[] } {
  if (prev.phase !== 'resolved') {
    throw new IllegalActionError('PHASE', 'startNextHand requires a resolved hand');
  }
  const next = nextRoundState(prev);
  if (next.matchComplete) {
    throw new IllegalActionError('MATCH', 'match is already complete for configured matchLength');
  }
  return startHand(prev, seed, next.dealer, next.prevailingWind, nowMs);
}

/** Salt offset for the break-position roll, kept clear of seat-indexed salts (0..3). */
const BREAK_ROLL_SALT = 0xb1ea7;

function computeOpeningRolls(prev: GameState, seed: number): OpeningRolls {
  const fullRoll = !prev.lastResult || prev.lastResult.kind === 'draw';
  const dice: Partial<Record<Seat, DiePair>> = {};
  if (fullRoll) {
    for (const s of SEATS) dice[s] = rollDice(seed, s);
  } else if (prev.lastResult?.kind === 'win') {
    dice[prev.lastResult.winner] = rollDice(seed, prev.lastResult.winner);
  }
  const breakRoll = rollDice(seed, BREAK_ROLL_SALT);
  return { dice, breakPosition: breakRoll[0] + breakRoll[1], fullRoll };
}

export function drawTile(state: GameState, seat: Seat): { state: GameState; events: Event[] } {
  if (state.phase !== 'turn') throw new IllegalActionError('PHASE', 'draw outside turn phase');
  if (state.turn !== seat) throw new IllegalActionError('SEAT', 'not your turn');
  if (state.hasDrawn) throw new IllegalActionError('STATE', 'already drew this turn');
  if (state.wall.length === 0) {
    return {
      state: {
        ...state,
        phase: 'resolved',
        lastDiscard: undefined,
        turnDeadlineMs: undefined,
        lastResult: { kind: 'draw', reason: 'wall-empty' },
      },
      events: [{ t: 'drawn-game', reason: 'wall-empty' }],
    };
  }
  const wall = [...state.wall];
  const tile = wall.pop()!;
  const hands = { ...state.hands, [seat]: [...state.hands[seat], tile] };
  return {
    state: { ...state, wall, hands, hasDrawn: true, drewThisTurn: true },
    events: [{ t: 'drew', seat, tile }],
  };
}
