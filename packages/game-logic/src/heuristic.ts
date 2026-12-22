import { type SpecialShapeOptions, resolveSpecialShapeOptions, shanten } from './shanten.js';
import type { Seat } from './state.js';
import { DRAGONS, HONORS, RANKS, SUITS, type Tile, WINDS, type Wind, sameFace } from './tiles.js';

/**
 * The 34 unique tile faces — one per suit/rank pair plus one per
 * honor. Each face uses copy=0 since we're only checking face identity
 * (`sameFace`); the copy bit is irrelevant for shanten reasoning.
 */
export const ALL_FACES: readonly Tile[] = (() => {
  const out: Tile[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      out.push({ kind: 'suit', suit, rank, copy: 0 });
    }
  }
  for (const honor of HONORS) {
    out.push({ kind: 'honor', honor, copy: 0 });
  }
  return out;
})();

/** Seat wind for `seat` given the dealer. WINDS[0]=E so dealer's seat is East. */
export function seatWind(dealer: Seat, seat: Seat): Wind {
  return WINDS[(seat - dealer + 4) % 4]!;
}

export interface YakuhaiContext {
  dealer: Seat;
  prevailingWind: Wind;
  seat: Seat;
}

/**
 * A tile face is "yakuhai" — i.e. a triplet of it scores 1 faan in HK
 * rules — when it's a dragon or matches the prevailing wind or the
 * seat wind. See scoring.ts: 三元牌 (dragon triplet, 1 faan), 圈風 W
 * (prevailing-wind triplet, 1 faan), 門風 W (seat-wind triplet, 1
 * faan).
 */
export function isYakuhaiFace(face: Tile, ctx: YakuhaiContext): boolean {
  if (face.kind !== 'honor') return false;
  if ((DRAGONS as readonly string[]).includes(face.honor)) return true;
  if (face.honor === ctx.prevailingWind) return true;
  if (face.honor === seatWind(ctx.dealer, ctx.seat)) return true;
  return false;
}

/** Count yakuhai faces present as a pair (≥ 2 copies) in `hand`. */
export function yakuhaiPairCount(hand: readonly Tile[], ctx: YakuhaiContext): number {
  const seen = new Map<string, number>();
  for (const t of hand) {
    if (t.kind !== 'honor') continue;
    if (!isYakuhaiFace(t, ctx)) continue;
    const k = t.honor;
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  let pairs = 0;
  for (const n of seen.values()) if (n >= 2) pairs++;
  return pairs;
}

export interface UkeireInput extends SpecialShapeOptions {
  hand: readonly Tile[];
  exposedMelds?: number;
  /** Optional public tiles visible outside `hand` (discards + exposed melds)
   *  used to subtract already-dead copies from each accepting face's remaining
   *  live tile count (out of 4). */
  visible?: readonly Tile[];
}

/**
 * Live-tile ukeire: total remaining live copies (out of 4 per face, minus
 * copies already in `hand` and any caller-supplied `visible` tiles) across
 * every tile face that would strictly reduce shanten when added to `hand`.
 *
 * Pure: makes ~34 shanten calls per invocation. Memoise at the call
 * site (e.g. `useMemo` keyed by hand-tileIds) for hot paths like the
 * UI hint.
 */
export function ukeire(input: UkeireInput): number {
  const { hand, exposedMelds = 0, visible } = input;
  const special = resolveSpecialShapeOptions(input);
  const baseShanten = shanten({ hand, exposedMelds, ...special });
  if (baseShanten < 0) return 0;

  const usedCounts = new Map<string, number>();
  for (const t of hand) {
    const k = faceKey(t);
    usedCounts.set(k, (usedCounts.get(k) ?? 0) + 1);
  }
  if (visible) {
    for (const t of visible) {
      const k = faceKey(t);
      usedCounts.set(k, (usedCounts.get(k) ?? 0) + 1);
    }
  }

  let liveCopies = 0;
  for (const face of ALL_FACES) {
    const remaining = 4 - (usedCounts.get(faceKey(face)) ?? 0);
    if (remaining <= 0) continue;
    const test = [...hand, face];
    if (shanten({ hand: test, exposedMelds, ...special }) < baseShanten) {
      liveCopies += remaining;
    }
  }
  return liveCopies;
}

/**
 * Wait tiles for a tenpai hand — the distinct tile faces that, when
 * added to `hand`, complete it into a winning shape. Returns `[]` when
 * the hand isn't tenpai (`shanten !== 0`).
 *
 * Same ~34 shanten calls as `ukeire`; memoise at the call site if
 * invoked per render. Yakuhai / faan-min are NOT considered — this is
 * a shape-only check, mirroring the rule sheet's definition of 聽牌.
 */
export function waitTiles(input: UkeireInput): Tile[] {
  const { hand, exposedMelds = 0 } = input;
  const special = resolveSpecialShapeOptions(input);
  if (shanten({ hand, exposedMelds, ...special }) !== 0) return [];
  const out: Tile[] = [];
  for (const face of ALL_FACES) {
    let already = 0;
    for (const t of hand) if (sameFace(t, face)) already++;
    if (already >= 4) continue;
    if (shanten({ hand: [...hand, face], exposedMelds, ...special }) === -1) {
      out.push(face);
    }
  }
  return out;
}

export interface DiscardChoiceInput extends SpecialShapeOptions {
  hand: readonly Tile[];
  exposedMelds?: number;
  yakuhai: YakuhaiContext;
  /** Optional public tiles visible outside `hand` (discards + exposed melds)
   *  forwarded to `ukeire` so live-copy weighting discounts dead tiles. */
  visible?: readonly Tile[];
  /** Optional safety scorer — higher = safer to discard. The bot
   *  typically passes `countDiscardedFace` from the live state. */
  safety?: (face: Tile) => number;
}

export interface DiscardScore {
  tile: Tile;
  shanten: number;
  ukeire: number;
  /** Pairs of yakuhai faces in the resulting hand. Higher = more
   *  yakuhai protection retained. */
  yakuhaiPairs: number;
  safety: number;
}

/**
 * Score every distinct face in `hand` as a discard candidate, ordered
 * lexicographically by:
 *
 *   1. lowest resulting shanten (the original heuristic)
 *   2. highest resulting ukeire (more accepting tiles)
 *   3. highest yakuhai pair retention (don't break value pairs)
 *   4. highest caller-supplied safety (deal-in risk proxy)
 *
 * Returns the candidates sorted best-first; the bot picks `[0]`, the
 * UI hint highlights `[0].tile`.
 *
 * Two-pass to keep the cost reasonable: only candidates that *already*
 * tie for min shanten run the inner ukeire loop (~34 shanten calls
 * each). Discards that worsen shanten get `ukeire: 0` since they
 * can't be the bot's pick anyway. Per turn this is ~`uniqueFaces`
 * shanten calls + `~few × 34` for the ukeire of the tied candidates,
 * vs. the naive `~uniqueFaces × 34` if every candidate ran ukeire.
 */
export function rankDiscards(input: DiscardChoiceInput): DiscardScore[] {
  const { hand, exposedMelds = 0, yakuhai, visible, safety } = input;
  const special = resolveSpecialShapeOptions(input);
  // First pass: shanten + cheap signals for every distinct candidate.
  interface PartialScore {
    tile: Tile;
    shanten: number;
    remaining: Tile[];
    yakuhaiPairs: number;
    safety: number;
  }
  const seen = new Set<string>();
  const partial: PartialScore[] = [];
  let minShanten = Number.POSITIVE_INFINITY;
  for (const t of hand) {
    const k = faceKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    const remaining = removeOneFace(hand, t);
    const sh = shanten({ hand: remaining, exposedMelds, ...special });
    if (sh < minShanten) minShanten = sh;
    partial.push({
      tile: t,
      shanten: sh,
      remaining,
      yakuhaiPairs: yakuhaiPairCount(remaining, yakuhai),
      safety: safety ? safety(t) : 0,
    });
  }
  // Second pass: compute live-copy ukeire for min-shanten candidates.
  // If every min-shanten candidate turns out to be a dead wait (ukeire === 0,
  // e.g. a 4-copy impossible tanki like `1111m` + 3 sets, or waits completely
  // exhausted in discards/melds), also evaluate non-min candidates so a live
  // higher-shanten discard beats a dead lower-shanten trap.
  const ukeireInputBase = {
    exposedMelds,
    ...special,
    ...(visible !== undefined ? { visible } : {}),
  };
  const out: DiscardScore[] = partial.map((p) => ({
    tile: p.tile,
    shanten: p.shanten,
    ukeire: p.shanten === minShanten ? ukeire({ hand: p.remaining, ...ukeireInputBase }) : 0,
    yakuhaiPairs: p.yakuhaiPairs,
    safety: p.safety,
  }));
  const anyMinHasLiveWait = out.some((c) => c.shanten === minShanten && c.ukeire > 0);
  if (!anyMinHasLiveWait) {
    for (let i = 0; i < out.length; i++) {
      const p = partial[i]!;
      if (p.shanten !== minShanten) {
        out[i]!.ukeire = ukeire({ hand: p.remaining, ...ukeireInputBase });
      }
    }
  }
  out.sort(compareDiscardScore);
  return out;
}

function compareDiscardScore(a: DiscardScore, b: DiscardScore): number {
  const aDead = a.shanten >= 0 && a.ukeire === 0;
  const bDead = b.shanten >= 0 && b.ukeire === 0;
  if (aDead !== bDead) return aDead ? 1 : -1;
  if (a.shanten !== b.shanten) return a.shanten - b.shanten;
  if (a.ukeire !== b.ukeire) return b.ukeire - a.ukeire;
  if (a.yakuhaiPairs !== b.yakuhaiPairs) return b.yakuhaiPairs - a.yakuhaiPairs;
  return b.safety - a.safety;
}

function faceKey(t: Tile): string {
  return t.kind === 'suit' ? `s:${t.suit}:${t.rank}` : `h:${t.honor}`;
}

function removeOneFace(hand: readonly Tile[], target: Tile): Tile[] {
  const out = [...hand];
  const i = out.findIndex((t) => sameFace(t, target));
  if (i >= 0) out.splice(i, 1);
  return out;
}
