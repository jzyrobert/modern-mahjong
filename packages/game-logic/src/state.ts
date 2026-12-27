import type { Meld } from './hand.js';
import type { Tile, Wind } from './tiles.js';
import { WINDS } from './tiles.js';

export type Seat = 0 | 1 | 2 | 3;

export const SEATS: readonly Seat[] = [0, 1, 2, 3] as const;

export type Phase = 'waiting' | 'dealing' | 'turn' | 'awaitingClaims' | 'resolved';

export type { Wind };

export type PayoutMode = 'linear' | 'hk-exponential';
export type MatchLength = 'endless' | 'east' | 'full';

export interface RuleConfig {
  /** Minimum faan to declare a win. */
  faanMin: 0 | 1 | 3 | 5;
  /**
   * Optional maximum faan cap (e.g. 8, 10, or 13 limit). Unset or
   * `>= FAAN_UNCAPPED` means no cap; read it through `faanCapOf`.
   */
  faanMax?: number;
  /** Allow seven-pairs winning shape. */
  allowSevenPairs: boolean;
  /** Allow thirteen-orphans winning shape. */
  allowThirteenOrphans: boolean;
  /**
   * Opt-in extended HK yaku patterns (`三暗刻` +2, `一條龍` +2).
   * Defaults to `false` (unset) so classic rulesets and tutorial scores stay unchanged.
   */
  extendedYaku?: boolean;
  /**
   * Scoreboard payout formula:
   *  - `'linear'` (default when unset): winner gains `+faan` directly.
   *  - `'hk-exponential'`: zero-sum HK exponential table (`2^faan`, capped at
   *    `faanCapOf(rules) ?? HK_LIMIT_FAAN`) with loser deductions.
   */
  payoutMode?: PayoutMode;
  /**
   * Under `'hk-exponential'` payout on a discard win (ron): when `true`
   * (default), the discarder pays the full `2 * base` liability; when `false`,
   * the discarder pays `2 * base` and the other two non-winners each pay `base`.
   */
  discarderPaysAll?: boolean;
  /**
   * Multi-hand match length policy:
   *  - `'endless'` (default when unset): open-ended hands.
   *  - `'east'`: one wind round (East only).
   *  - `'full'`: four wind rounds (East → South → West → North).
   */
  matchLength?: MatchLength;
  /** Soft per-turn timeout in ms; the server will auto-discard the just-drawn tile if exceeded. */
  turnTimeoutMs: number;
  /** Soft floor — earliest moment a claim window can resolve. Even
   *  when every non-discarder seat has submitted before this point,
   *  the engine waits until now ≥ deadlineMs to keep the table fair
   *  to slow-blinking humans. */
  claimWindowMs: number;
  /**
   * Soft expiry — when set, clients should start a visible countdown
   * toward `claimHardWindowMs` and surface the "next player about to
   * draw" cue. Pure UI hint; the engine ignores this. Solo leaves it
   * unset (= no countdown, claim is effectively infinite).
   */
  claimSoftWindowMs?: number;
  /**
   * Hard fallback — past this point the server auto-passes any
   * non-discarder seat that hasn't submitted. Solo leaves it unset
   * (= infinite claim window; only bots + the user's explicit click
   * advance the hand).
   */
  claimHardWindowMs?: number;
}

export const DEFAULT_RULES: RuleConfig = {
  // `faanMin: 0` lets every structurally-valid winning shape win,
  // which is what new players expect. The 3-faan HK floor used to be
  // the default but routinely rejected first-match wins and confused
  // beginners; the user can dial it back up in the lobby's RulePanel.
  faanMin: 0,
  allowSevenPairs: true,
  allowThirteenOrphans: true,
  // `0` = no per-turn timer (the engine leaves `turnDeadlineMs`
  // unset). Most casual + practice play wants this off; the user can
  // dial in a positive value via the lobby for competitive play.
  turnTimeoutMs: 0,
  claimWindowMs: 3_000,
  claimSoftWindowMs: 8_000,
  claimHardWindowMs: 12_000,
};

/**
 * Strip the soft + hard claim-fairness windows. Solo / single-device
 * matches don't need them — there's no other human to wait on, and
 * leaving them set parks every discard at `phase: 'awaitingClaims'`
 * for the soft floor before resolution. Both the in-process solo
 * transport and the engine fuzzers / invariant tests use this; the
 * shared helper exists so the destructure-and-`void` dance doesn't
 * have to be copy-pasted at every callsite.
 */
export function soloRulesFrom(base: RuleConfig = DEFAULT_RULES): RuleConfig {
  const { claimSoftWindowMs: _omitSoft, claimHardWindowMs: _omitHard, ...rest } = base;
  void _omitSoft;
  void _omitHard;
  return rest;
}

export const FAAN_OPTIONS: readonly RuleConfig['faanMin'][] = [0, 1, 3, 5] as const;

/**
 * Explicit "No cap" value for `faanMax`. Clearing an optional field cannot
 * travel over the wire, so the lobby sends the protocol's ceiling instead.
 */
export const FAAN_UNCAPPED = 100;

/** Limit-hand faan of the HK exponential payout table when the table sets no cap. */
export const HK_LIMIT_FAAN = 13;

/** The table's faan cap, or `null` when it plays uncapped. */
export function faanCapOf(rules: Pick<RuleConfig, 'faanMax'>): number | null {
  return rules.faanMax === undefined || rules.faanMax >= FAAN_UNCAPPED ? null : rules.faanMax;
}

export type Claim =
  | { kind: 'pass' }
  | { kind: 'chi'; with: [Tile, Tile] } // the two tiles already in hand that complete the run
  | { kind: 'peng' }
  | { kind: 'gang' }
  | { kind: 'hu' };

export type DiePair = [number, number];

export interface OpeningRolls {
  /**
   * One pair of dice per seat that rolled: all four seats for the first deal
   * of a match, the dealer alone on later hands. Recordings from older
   * versions can hold other seats' rolls.
   */
  dice: Partial<Record<Seat, DiePair>>;
  /** Wall break position (purely decorative in the simplified model). */
  breakPosition: number;
  /** Whether all four seats rolled (first hand of the match). */
  fullRoll: boolean;
}

export interface ClaimRound {
  discard: { tile: Tile; from: Seat };
  /** Soft floor — server-clock timestamp before which resolution is
   *  blocked even if every non-discarder seat has submitted. Computed
   *  as `discardTime + rules.claimWindowMs`. */
  deadlineMs: number;
  /** Soft expiry — server-clock timestamp at which the UI should
   *  start a visible "drawing in N…" countdown. Absent in solo
   *  (where `claimSoftWindowMs` is unset). */
  softExpiryMs?: number;
  /** Hard fallback — server-clock timestamp past which the server
   *  auto-passes any silent non-discarder seat. Absent in solo
   *  (where `claimHardWindowMs` is unset → infinite timeout). */
  hardDeadlineMs?: number;
  submitted: Partial<Record<Seat, Claim>>;
}

export interface GameState {
  phase: Phase;
  rules: RuleConfig;
  /** PRNG seed for the current hand. */
  seed: number;
  prevailingWind: Wind;
  dealer: Seat;
  /**
   * Seat that served as East dealer at the start of the match/wind cycle.
   * Set on the first `startHand` and preserved across hands so dealer rotation
   * wrapping back to `roundStartDealer` advances `prevailingWind` (`E → S → W → N`).
   */
  roundStartDealer?: Seat | undefined;
  /** The seat whose turn it is to act (draw or discard, depending on phase). */
  turn: Seat;
  /** Whether the current `turn` seat has already drawn this turn. */
  hasDrawn: boolean;
  /**
   * Whether the current `hasDrawn: true` state was reached via a real
   * wall/dead-wall draw (or the dealer's initial 14-tile hand), vs. via
   * a chi or peng claim, which sets `hasDrawn: true` so the claimer must
   * discard but where no tile was actually drawn. Required for
   * `declareWin(selfDraw: true)` (winning via a chi/peng-claimed tile is
   * not a self-draw and must not pick up the 自摸 +1 faan bonus) and for
   * `declareGangConcealed` / `declareGangPromoted` (under HK rules,
   * claiming chi or peng requires an immediate discard without declaring
   * a kong first). Reset to `false` when the turn ends (discard) or
   * claim window opens.
   */
  drewThisTurn: boolean;
  wall: Tile[];
  deadWall: Tile[];
  hands: Record<Seat, Tile[]>;
  melds: Record<Seat, Meld[]>;
  discards: Record<Seat, Tile[]>;
  /**
   * Chronological log of every discard in the current hand. Each entry
   * records the tile and the seat that pitched it; the array index doubles
   * as the seq number used by the mobile shared-discard pool to render
   * tiles in true turn order. Cleared on `startHand`.
   */
  discardOrder: { tile: Tile; from: Seat }[];
  lastDiscard?: { tile: Tile; from: Seat } | undefined;
  pendingClaims?: ClaimRound | undefined;
  /**
   * In-flight promoted-gang awaiting a possible rob (搶槓). When set,
   * `phase` is 'awaitingClaims', `lastDiscard` carries the promotion
   * tile + the gang seat as `from`, and only `hu` is a legal claim
   * for non-gang seats. Cleared on either:
   *   - all-pass resolution → engine finalizes the gang (tile moves
   *     into the meld, replacement draws, gangReplacementCount++).
   *   - a hu resolution → engine removes the tile from the gang
   *     seat's hand, scores the win with +1 搶槓, transitions to
   *     'resolved'.
   * `meldIdx` is the index in `melds[seat]` of the peng being
   * promoted; stashed at window-open so the finalize-on-pass path
   * doesn't have to re-find it.
   */
  pendingPromotedGang?: { seat: Seat; tile: Tile; meldIdx: number } | undefined;
  /**
   * Server-clock deadline for the current `turn` seat to act (draw +
   * discard). Set when phase enters `turn` from a transition that
   * `rules.turnTimeoutMs > 0` covers; left undefined when the rule is
   * disabled (`turnTimeoutMs === 0`) or in solo, where the user gets
   * infinite time. Cleared whenever the phase leaves `turn` (claim
   * window opens, hand resolves, etc.) so a stale value doesn't ride
   * back into a future turn.
   *
   * The DO alarm consumes this on the server to auto-discard a
   * stalled human seat (`MatchSession.fireAlarm`); the client uses it
   * to surface the "Ns left" countdown next to the active seat's
   * badge.
   */
  turnDeadlineMs?: number | undefined;
  /** Cumulative scores across hands in the same lobby session. */
  scoreboard: Record<Seat, number>;
  /** Result of the most recent hand, if any. */
  lastResult?: HandResult | undefined;
  /** Opening dice for the current hand (cleared at the start of the next). */
  openingRolls?: OpeningRolls | undefined;
  /**
   * Number of consecutive gang-replacement draws taken by the current
   * `turn` seat without an intervening discard. Set to 1 by
   * `declareGangConcealed` / `declareGangPromoted`, incremented if they
   * gang again on the replacement, reset to 0 on `discard`. Drives the
   * `槓上開花` (kong replacement, 1 fan) / `槓上槓` (double kong
   * replacement, 9 fan) scoring patterns.
   */
  gangReplacementCount: number;
}

/** One scoring pattern that contributed faan, with its name + value. */
export interface FaanBreakdown {
  /** Traditional Chinese name (e.g. 清一色). */
  name: string;
  /** Short English gloss (e.g. "full flush"). */
  english: string;
  /** Faan contributed by this pattern. */
  faan: number;
  /**
   * Tiles that triggered this pattern (e.g. 9 dragon tiles for 大三元,
   * the single winning tile for 自摸, every tile in the hand for 字一色).
   */
  tiles: Tile[];
}

export type HandResult =
  | {
      kind: 'win';
      winner: Seat;
      from: Seat;
      tile: Tile;
      selfDraw: boolean;
      faan: number;
      breakdown: FaanBreakdown[];
    }
  | { kind: 'draw'; reason: 'wall-empty' };

export function emptyState(rules: RuleConfig = DEFAULT_RULES): GameState {
  return {
    phase: 'waiting',
    rules,
    seed: 0,
    prevailingWind: 'E',
    dealer: 0,
    turn: 0,
    hasDrawn: false,
    drewThisTurn: false,
    wall: [],
    deadWall: [],
    hands: { 0: [], 1: [], 2: [], 3: [] },
    melds: { 0: [], 1: [], 2: [], 3: [] },
    discards: { 0: [], 1: [], 2: [], 3: [] },
    discardOrder: [],
    scoreboard: { 0: 0, 1: 0, 2: 0, 3: 0 },
    gangReplacementCount: 0,
  };
}

/**
 * Server-clock deadline at which the current turn should auto-discard
 * if the seated human hasn't acted. Returns undefined when the rule
 * is disabled (`turnTimeoutMs === 0`) — solo strips the field via
 * its destructured rules so the field is always undefined there.
 *
 * The DO alarm consumes this in `MatchSession.fireAlarm`; the client
 * uses it to render the "Ns left" countdown next to the active
 * seat's badge.
 */
export function computeTurnDeadline(
  rules: RuleConfig,
  now: number = Date.now(),
): number | undefined {
  if (rules.turnTimeoutMs <= 0) return undefined;
  return now + rules.turnTimeoutMs;
}

/** Counter-clockwise turn order: E → S → W → N → E. */
export function nextSeat(s: Seat): Seat {
  return ((s + 1) % 4) as Seat;
}

export function prevSeat(s: Seat): Seat {
  return ((s + 3) % 4) as Seat;
}

export function acrossSeat(s: Seat): Seat {
  return ((s + 2) % 4) as Seat;
}

/**
 * Wind label for a given seat at the table, anchored to the dealer
 * (dealer is always East). The four seats rotate counter-clockwise
 * E → S → W → N, so seat-relative-to-dealer = (seat - dealer) mod 4.
 *
 * Used by every UI surface that renders a seat-wind glyph
 * (Scoreboard, PlayersSheet, OppHandStrip via DesktopTable / Match
 * placements). Lives in the engine package because the formula is
 * mahjong rules — clients shouldn't need to re-derive the rotation
 * convention themselves.
 */
export function seatWindFor(dealer: Seat, seat: Seat): Wind {
  // Cast is safe — `WINDS` has length 4 and the modulo keeps the
  // index in range.
  return WINDS[(seat - dealer + 4) % 4] as Wind;
}

/** Advance prevailing round wind: E → S → W → N → E. */
export function nextWind(wind: Wind): Wind {
  return WINDS[(WINDS.indexOf(wind) + 1) % 4] as Wind;
}

/**
 * HK dealer rotation: the dealer keeps the seat if they won or the hand
 * was drawn; otherwise rotation advances counter-clockwise. Returns the
 * dealer seat for the next hand.
 */
export function nextDealer(state: GameState): Seat {
  const r = state.lastResult;
  if (!r) return state.dealer;
  if (r.kind === 'win' && r.winner !== state.dealer) return nextSeat(state.dealer);
  return state.dealer;
}

export interface NextRoundInfo {
  dealer: Seat;
  prevailingWind: Wind;
  /** True when the configured `rules.matchLength` (`'east'` or `'full'`) has finished. */
  matchComplete: boolean;
}

/**
 * Compute the dealer, prevailing wind, and match-completion status for the
 * hand following `state`. When dealer rotation wraps back to `roundStartDealer`
 * (completing all 4 dealers of the current wind), `prevailingWind` advances
 * `E → S → W → N → E`.
 */
export function nextRoundState(state: GameState): NextRoundInfo {
  const dealer = nextDealer(state);
  const rotated = dealer !== state.dealer;
  const origin: Seat = state.roundStartDealer ?? 0;
  const wrappedRound = rotated && dealer === origin;
  const prevailingWind = wrappedRound ? nextWind(state.prevailingWind) : state.prevailingWind;
  const matchLength = state.rules.matchLength ?? 'endless';
  // The host can pick 'east' between hands of a later round, once East is already over.
  const matchComplete =
    (matchLength === 'east' && (wrappedRound || state.prevailingWind !== 'E')) ||
    (matchLength === 'full' && wrappedRound && state.prevailingWind === 'N');
  return { dealer, prevailingWind, matchComplete };
}

/**
 * Compute per-seat scoreboard deltas for a completed win under `rules`.
 * - `'linear'` (default): winner receives `+faan`, others `0`.
 * - `'hk-exponential'`: zero-sum transfer using
 *   `base = 2^min(faan, faanCapOf(rules) ?? HK_LIMIT_FAAN)`.
 *   - self-draw: each opponent pays `-base`, winner gets `+3 * base`.
 *   - discard win (`discarderPaysAll !== false`): discarder pays `-2 * base`, winner gets `+2 * base`.
 *   - discard win (`discarderPaysAll === false`): discarder pays `-2 * base`, other two pay `-base`, winner gets `+4 * base`.
 */
export function computeHandPayout(
  win: { winner: Seat; from: Seat; selfDraw: boolean; faan: number },
  rules: Pick<RuleConfig, 'payoutMode' | 'discarderPaysAll' | 'faanMax'>,
): Record<Seat, number> {
  const deltas: Record<Seat, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  const mode = rules.payoutMode ?? 'linear';
  if (mode === 'linear') {
    deltas[win.winner] = win.faan;
    return deltas;
  }
  const cap = faanCapOf(rules) ?? HK_LIMIT_FAAN;
  const effectiveFaan = Math.max(0, Math.min(win.faan, cap));
  const base = 2 ** effectiveFaan;
  if (win.selfDraw) {
    for (const s of SEATS) {
      deltas[s] = s === win.winner ? 3 * base : -base;
    }
    return deltas;
  }
  const discarderPaysAll = rules.discarderPaysAll ?? true;
  if (discarderPaysAll) {
    deltas[win.winner] = 2 * base;
    deltas[win.from] = -2 * base;
    return deltas;
  }
  for (const s of SEATS) {
    if (s === win.winner) deltas[s] = 4 * base;
    else if (s === win.from) deltas[s] = -2 * base;
    else deltas[s] = -base;
  }
  return deltas;
}
