import {
  type DangerContextInput,
  SEATS,
  SUITS,
  type Seat,
  type Suit,
  faceKey,
} from '@mahjong/game-logic';
import { FACES, FIRST_HONOR, countFaces } from './plans.js';
import type { PublicPlayerView } from './view.js';

/*
 * What the table gives away about the other three hands. The numbers are averages over hands the
 * bots played against each other, compared with what the hidden hands really held.
 */

/** Chance that a ready player finds a winning tile within a go-around. */
const FINISH_CHANCE = 0.25;

/** Chance that a ready player waits on a tile with 0, 1, 2 or 3 copies left to be seen. */
const HONOR_WAIT = [0, 0.004, 0.02, 0.06];
const SUIT_WAIT = [0.015, 0.04, 0.065, 0.1];

/**
 * How readily tiles are thrown, against the average one: honors with 1, 2 or more copies left to be
 * seen, and number tiles by how far they are from the edge. Whoever draws one of the last copies
 * has little use for it. A table that asks for five faan plays for flushes and keeps its honors.
 */
const HONOR_THROWN = [0, 1.6, 1.6, 1.4];
const EDGE_THROWN = [1.1, 0.95, 0.7];
const HONOR_THROWN_FLUSH = [0, 2.4, 1.2, 0.45];
const EDGE_THROWN_FLUSH = [1.1, 1.1, 1.05];

/** Chance that one of the others wins within the go-around that starts `later` turns from now. */
export function endChance(pub: PublicPlayerView, later: number): number {
  let goesOn = 1;
  for (const s of SEATS) {
    if (s !== pub.seat) goesOn *= 1 - FINISH_CHANCE * readyChance(pub, s, later + 0.5);
  }
  return 1 - goesOn;
}

/** Chance that `seat` is one tile from winning, `later` go-arounds from now. */
function readyChance(pub: PublicPlayerView, seat: Seat, later: number): number {
  const { faanMin } = pub.rules;
  const goAround = (70 - pub.wallRemaining) / 4 + later;
  const start = faanMin >= 3 ? -6.3 : -4.3 - 0.3 * faanMin;
  const perMeld = faanMin >= 5 ? 0.5 : 0.85;
  const odds = Math.exp(start + 0.3 * goAround + perMeld * pub.melds[seat].length);
  return Math.min(0.85, odds / (1 + odds));
}

/** How readily the others throw each face, against the average tile. */
export function throwRates({ rules }: PublicPlayerView, live: Uint8Array): number[] {
  const flushes = rules.faanMin >= 5;
  const honors = flushes ? HONOR_THROWN_FLUSH : HONOR_THROWN;
  const numbers = flushes ? EDGE_THROWN_FLUSH : EDGE_THROWN;
  return Array.from(live, (left, face) => {
    if (face >= FIRST_HONOR) return honors[Math.min(3, left)]!;
    const rank = face % 9;
    return numbers[Math.min(rank, 8 - rank, 2)]! * (left < 3 ? 1.4 : 1);
  });
}

/** Chance that throwing each face lets another player win on it. */
export function dangers(pub: PublicPlayerView, live: Uint8Array): number[] {
  const safe = new Array<number>(FACES).fill(1);
  for (const s of SEATS) {
    if (s === pub.seat) continue;
    const ready = readyChance(pub, s, 0);
    const thrown = countFaces(pub.discards[s]);
    const passed = new Uint8Array(FACES);
    let prevDist = pub.phase === 'awaitingClaims' ? 4 : 3;
    for (let i = pub.discardOrder.length - 1; i >= 0; i--) {
      const entry = pub.discardOrder[i]!;
      const dist = (entry.from - s + 4) % 4;
      if (dist === 0 || dist >= prevDist) break;
      passed[faceKey(entry.tile)]!++;
      prevDist = dist;
    }
    const flush = flushSuit(pub, s);
    for (let f = 0; f < FACES; f++) {
      if (passed[f]! > 0) continue;
      let wait = waitChance(f, live[f]!, thrown);
      if (flush !== null && f < FIRST_HONOR) wait *= Math.floor(f / 9) === flush ? 2.5 : 0.3;
      safe[f]! *= 1 - ready * wait;
    }
  }
  return safe.map((s) => 1 - s);
}

/** Chance that a ready player waits on `face`, given the copies left and what they threw. */
function waitChance(face: number, left: number, thrown: Uint8Array): number {
  const copies = Math.min(3, left);
  let chance = HONOR_WAIT[copies]!;
  if (face < FIRST_HONOR) {
    const rank = face % 9;
    const fromEdge = Math.min(rank, 8 - rank);
    chance = SUIT_WAIT[copies]! * (fromEdge === 0 ? 0.65 : fromEdge === 1 ? 0.9 : 1.05);
    // Two-sided waits on this tile also win on the ones three away, which they threw.
    const below = rank < 3 || thrown[face - 3]! > 0;
    const above = rank > 5 || thrown[face + 3]! > 0;
    if (below && above) chance *= 0.5;
  }
  return thrown[face]! > 0 ? chance * 0.12 : chance;
}

/** Public flush-tell assessment for one opponent, unified with `danger.ts`'s rules. */
export interface FlushTell {
  /** Suit index (`0` man, `1` pin, `2` sou) matching `Math.floor(faceKey(tile) / 9)`. */
  suitIndex: number;
  /** Canonical suit name (`'man' | 'pin' | 'sou'`). */
  suit: Suit;
  /** Count of exposed non-concealed melds with visible tiles (`>= 2`). */
  visibleMelds: number;
  /** Number of tiles discarded by this opponent in `suit`. */
  discardedInSuit: number;
  /** Number of suited tiles discarded by this opponent in the other two suits. */
  discardedOtherSuits: number;
}

/** Convert a fog-of-war `PublicPlayerView` into a `@mahjong/game-logic` danger context. */
export function dangerCtxFromView(pub: PublicPlayerView): DangerContextInput {
  return {
    seat: pub.seat,
    melds: pub.melds,
    discards: pub.discards,
    discardOrder: pub.discardOrder,
    wallRemaining: pub.wallRemaining,
  };
}

/**
 * Detect whether `seat` is visibly signalling a single-suit flush, aligned with
 * `danger.ts`'s `assessOpponentThreats`:
 * - Active at every `faanMin` (not only `faanMin >= 3`).
 * - Excludes concealed gangs and redacted melds (`tiles: []`) from meld count and suit purity.
 * - Requires 2+ visible melds touching exactly one suit (suit-only or suit + honors).
 * - Rejects candidates once the opponent has discarded more than 2 tiles in that suit, and at
 *   `faanMin < 3` with only 2 visible melds requires discard evidence skewed away from that suit.
 */
export function detectFlushTell(pub: PublicPlayerView, seat: Seat): FlushTell | null {
  let visibleMelds = 0;
  const suits = new Set<number>();
  for (const m of pub.melds[seat]) {
    if (m.kind === 'gang-concealed' || m.tiles.length === 0) continue;
    visibleMelds++;
    for (const t of m.tiles) {
      const f = faceKey(t);
      if (f < FIRST_HONOR) suits.add(Math.floor(f / 9));
    }
  }
  if (visibleMelds < 2 || suits.size !== 1) return null;

  const suitIndex = [...suits][0]!;
  let discardedInSuit = 0;
  let discardedOtherSuits = 0;
  for (const t of pub.discards[seat]) {
    const f = faceKey(t);
    if (f >= FIRST_HONOR) continue;
    if (Math.floor(f / 9) === suitIndex) discardedInSuit++;
    else discardedOtherSuits++;
  }
  if (discardedInSuit > 2) return null;

  if (pub.rules.faanMin < 3 && visibleMelds < 3) {
    const strongDiscardSignal =
      (discardedInSuit <= 1 && discardedOtherSuits >= 2) || discardedOtherSuits >= 4;
    if (!strongDiscardSignal) return null;
  }

  return {
    suitIndex,
    suit: SUITS[suitIndex]!,
    visibleMelds,
    discardedInSuit,
    discardedOtherSuits,
  };
}

/** The suit index (`0` man, `1` pin, `2` sou) a player is visibly collecting, or `null`. */
export function flushSuit(pub: PublicPlayerView, seat: Seat): number | null {
  return detectFlushTell(pub, seat)?.suitIndex ?? null;
}
