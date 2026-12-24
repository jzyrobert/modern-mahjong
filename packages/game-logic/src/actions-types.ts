import type { resolveClaims } from './claims.js';
import { meldSize } from './hand.js';
import type {
  Claim,
  FaanBreakdown,
  GameState,
  OpeningRolls,
  RuleConfig,
  Seat,
  Wind,
} from './state.js';
import { SEATS } from './state.js';
import type { Tile } from './tiles.js';

export type Action =
  | {
      t: 'startHand';
      /** Rolls the opening dice and, unless `wall` is given, shuffles the wall. */
      seed: number;
      dealer?: Seat;
      prevailingWind?: Wind;
      /**
       * Full shuffled wall to deal from. Servers pass one unrelated to `seed`,
       * because the dice every player sees would otherwise give the wall away.
       */
      wall?: readonly Tile[];
    }
  | { t: 'setRules'; rules: Partial<RuleConfig> }
  | { t: 'draw'; seat: Seat } // server-issued automatically at turn boundaries
  | { t: 'discard'; seat: Seat; tile: Tile }
  | { t: 'declareClaim'; seat: Seat; claim: Claim }
  | { t: 'resolveClaims'; nowMs: number } // server-issued (deadline reached or all submitted)
  | { t: 'declareGangConcealed'; seat: Seat; tile: Tile } // 4 of a kind in hand
  | { t: 'declareGangPromoted'; seat: Seat; tile: Tile } // adding to existing peng
  | { t: 'declareWin'; seat: Seat; selfDraw: boolean };

export type Event =
  | { t: 'handStarted'; seed: number }
  | { t: 'opened'; rolls: OpeningRolls }
  | { t: 'rulesChanged'; rules: RuleConfig }
  | { t: 'drew'; seat: Seat; tile: Tile }
  | { t: 'discarded'; seat: Seat; tile: Tile }
  | { t: 'claimsOpened'; deadlineMs: number }
  | { t: 'claimsResolved'; result: ReturnType<typeof resolveClaims> }
  | { t: 'gangDeclared'; seat: Seat; kind: 'concealed' | 'promoted' | 'exposed' }
  | {
      t: 'won';
      seat: Seat;
      from: Seat;
      tile: Tile;
      selfDraw: boolean;
      faan: number;
      breakdown: FaanBreakdown[];
    }
  | { t: 'drawn-game'; reason: 'wall-empty' };

export class IllegalActionError extends Error {
  constructor(
    public readonly code: string,
    msg: string,
  ) {
    super(`[${code}] ${msg}`);
    this.name = 'IllegalActionError';
  }
}

/**
 * Compute the three deadline timestamps for a claim window starting
 * at `now`. Shared by the discard reducer's claim window and the
 * promoted-gang rob window.
 */
export function computeClaimDeadlines(
  rules: RuleConfig,
  now: number,
): { deadlineMs: number; softExpiryMs?: number; hardDeadlineMs?: number } {
  return {
    deadlineMs: now + rules.claimWindowMs,
    ...(rules.claimSoftWindowMs !== undefined
      ? { softExpiryMs: now + rules.claimSoftWindowMs }
      : {}),
    ...(rules.claimHardWindowMs !== undefined
      ? { hardDeadlineMs: now + rules.claimHardWindowMs }
      : {}),
  };
}

/** Remove the last element matching `pred` in-place. No-op if no match. */
export function spliceLastMatch<T>(arr: T[], pred: (t: T) => boolean): void {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (pred(arr[i]!)) {
      arr.splice(i, 1);
      return;
    }
  }
}

/** Convenience invariant assertion used by tests. */
export function assertTileConservation(state: GameState): void {
  let total = state.wall.length + state.deadWall.length;
  for (const seat of SEATS) {
    total += state.hands[seat].length;
    total += state.discards[seat].length;
    for (const m of state.melds[seat]) total += meldSize(m);
  }
  if (total !== 136) {
    throw new Error(`tile conservation broken: ${total} != 136`);
  }
}
