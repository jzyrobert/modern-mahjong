import type { Meld } from './hand.js';
import { ALL_FACES } from './heuristic.js';
import { type GameState, SEATS, type Seat } from './state.js';
import { type Suit, type Tile, faceKey } from './tiles.js';

export type DangerTier = 0 | 1 | 2 | 3;

export type DangerLevel = 'safe' | 'low' | 'medium' | 'high';

export type DangerReason =
  | 'genbutsu'
  | 'all-copies-visible'
  | 'recent-pass'
  | 'suji-safe'
  | 'exposed-flush-threat'
  | 'multi-meld-threat'
  | 'late-middle-tile'
  | 'live-honor';

export interface OpponentThreatInfo {
  seat: Seat;
  /** Threat weight in [0, 4+]: rises with exposed melds, flush tells, and low wall. */
  level: number;
  /** Suspected single-suit flush if opponent's exposed melds point to one suit. */
  flushSuit: Suit | null;
  /** Face keys (0..33) already discarded by this opponent (100% genbutsu). */
  genbutsu: ReadonlySet<number>;
}

/**
 * Fog-of-war-safe public table inputs required to evaluate discard danger.
 * Accepted by both `GameState` adapters (`computeDiscardDangerMap`) and bot
 * `PublicPlayerView` callers so bots and replay heatmaps share one danger model.
 */
export interface DangerContextInput {
  seat: Seat;
  melds: Record<Seat, readonly Meld[]>;
  discards: Record<Seat, readonly Tile[]>;
  discardOrder: readonly { tile: Tile; from: Seat }[];
  wallRemaining: number;
}

export interface TileDangerAssessment {
  /** Compact face key `0..33` matching `faceKey(tile)`. */
  face: number;
  /** Canonical representative tile for `face`. */
  tile: Tile;
  /** Discrete severity bucket: `0` safe, `1` low, `2` medium, `3` high. */
  danger: DangerTier;
  /** Human-readable severity label matching `danger`. */
  level: DangerLevel;
  /** Normalized danger score in `0..100`. */
  score: number;
  /** Unnormalized numeric deal-in risk used by bot defense utility math. */
  rawDanger: number;
  /** Tactical reasons driving this face's danger rating. */
  reasons: DangerReason[];
  /** Opponent seat(s) actively driving non-zero deal-in threat on this face. */
  threatSeats: Seat[];
}

export interface DiscardDangerMap {
  viewerSeat: Seat;
  wallRemaining: number;
  /** Threat profiles for the 3 non-viewer seats. */
  threats: OpponentThreatInfo[];
  /** Length-34 array indexed directly by `faceKey(tile)` (`0..33`). */
  byFace: TileDangerAssessment[];
}

export interface FrameDangerSummary {
  viewerSeat: Seat;
  wallRemaining: number;
  /** Danger assessment for the frame's latest discard (`null` before any discard occurs). */
  lastDiscardDanger: TileDangerAssessment | null;
  /** Up to 5 highest-risk non-safe tile faces, ordered highest danger first. */
  highestRiskFaces: TileDangerAssessment[];
  /** Up to 5 safest tile faces, ordered safest (genbutsu / exhausted / suji) first. */
  safestFaces: TileDangerAssessment[];
  /** Opponents currently presenting an active threat (`level >= 0.85` or flush tell), most dangerous first. */
  activeThreats: OpponentThreatInfo[];
}

export interface DangerEvaluationCache {
  threats: OpponentThreatInfo[];
  visibleCounts: Uint8Array;
  recent4: Set<number>;
  recent6: Set<number>;
}

const DANGER_LEVELS: readonly DangerLevel[] = ['safe', 'low', 'medium', 'high'] as const;

/**
 * Convert a `GameState` into a fog-of-war-safe `DangerContextInput` for `viewerSeat`.
 * Opponents' concealed gangs are never inspected for tile faces.
 */
export function dangerContextFromState(state: GameState, viewerSeat: Seat): DangerContextInput {
  return {
    seat: viewerSeat,
    melds: state.melds,
    discards: state.discards,
    discardOrder: state.discardOrder,
    wallRemaining: state.wall.length,
  };
}

/**
 * Assess threat profiles for the 3 opponents relative to `ctx.seat`, respecting
 * fog-of-war (opponents' concealed gangs contribute meld count pressure without
 * exposing private tile faces).
 */
export function assessOpponentThreats(ctx: DangerContextInput): OpponentThreatInfo[] {
  const out: OpponentThreatInfo[] = [];
  for (const s of SEATS) {
    if (s === ctx.seat) continue;
    const melds = ctx.melds[s];
    const genbutsu = new Set<number>();
    for (const d of ctx.discards[s]) genbutsu.add(faceKey(d));

    // Exposed meld pressure + flush tell detection (skipping concealed gang faces).
    let level = melds.length * 0.85;
    let flushSuit: Suit | null = null;
    if (melds.length >= 2) {
      const meldSuits = new Set<Suit>();
      let visibleMeldCount = 0;
      for (const m of melds) {
        if (m.kind === 'gang-concealed') continue;
        visibleMeldCount++;
        for (const t of m.tiles) {
          if (t.kind === 'suit') meldSuits.add(t.suit);
        }
      }
      if (visibleMeldCount >= 2 && meldSuits.size === 1) {
        const candidateSuit = [...meldSuits][0]!;
        const discardedInSuit = ctx.discards[s].filter(
          (t) => t.kind === 'suit' && t.suit === candidateSuit,
        ).length;
        if (discardedInSuit <= 2) {
          flushSuit = candidateSuit;
          level += 1.0;
        }
      }
    }
    if (ctx.wallRemaining <= 20) level += 0.5;
    out.push({ seat: s, level, flushSuit, genbutsu });
  }
  return out;
}

/**
 * Precompute shared table structures (opponent threats, visible copy counts,
 * recent table discard windows) once per turn/frame so evaluating many tile
 * faces runs in microseconds.
 */
export function createDangerEvaluationCache(ctx: DangerContextInput): DangerEvaluationCache {
  const threats = assessOpponentThreats(ctx);
  const visibleCounts = new Uint8Array(34);
  for (const s of SEATS) {
    for (const d of ctx.discards[s]) {
      visibleCounts[faceKey(d)]!++;
    }
    for (const m of ctx.melds[s]) {
      if (m.kind === 'gang-concealed' && s !== ctx.seat) continue;
      for (const t of m.tiles) {
        visibleCounts[faceKey(t)]!++;
      }
    }
  }
  const recent4 = new Set<number>();
  const recent6 = new Set<number>();
  const len = ctx.discardOrder.length;
  const start6 = Math.max(0, len - 6);
  const start4 = Math.max(0, len - 4);
  for (let i = start6; i < len; i++) {
    const k = faceKey(ctx.discardOrder[i]!.tile);
    recent6.add(k);
    if (i >= start4) recent4.add(k);
  }
  return { threats, visibleCounts, recent4, recent6 };
}

/**
 * Suji safety multiplier against a single opponent's `genbutsu` discard set.
 * Returns `< 1` when ryanmen waits on `tile` are ruled out by the opponent's
 * discarded suji partners (double-suji 4/5/6 = 0.35, half-suji = 0.70, outer
 * single-suji 1-3/7-9 = 0.55..0.60).
 */
export function sujiSafetyMultiplier(tile: Tile, genbutsu: ReadonlySet<number>): number {
  if (tile.kind !== 'suit') return 1.0;
  const suitBase = tile.suit === 'man' ? 0 : tile.suit === 'pin' ? 9 : 18;
  const hasRank = (r: number): boolean => genbutsu.has(suitBase + (r - 1));

  switch (tile.rank) {
    case 4:
    case 5:
    case 6: {
      const lowSafe = hasRank(tile.rank - 3);
      const highSafe = hasRank(tile.rank + 3);
      if (lowSafe && highSafe) return 0.35;
      if (lowSafe || highSafe) return 0.7;
      return 1.0;
    }
    case 1:
      return hasRank(4) ? 0.55 : 1.0;
    case 2:
      return hasRank(5) ? 0.58 : 1.0;
    case 3:
      return hasRank(6) ? 0.6 : 1.0;
    case 7:
      return hasRank(4) ? 0.6 : 1.0;
    case 8:
      return hasRank(5) ? 0.58 : 1.0;
    case 9:
      return hasRank(6) ? 0.55 : 1.0;
  }
}

/**
 * Evaluate full discard danger (tier, normalized 0..100 score, raw risk value,
 * structured tactical reasons, and driving opponent seats) for a single `tile`
 * using a precomputed `DangerEvaluationCache`. Copy-safe (`faceKey`).
 */
export function evaluateTileDangerWithCache(
  tile: Tile,
  ctx: DangerContextInput,
  cache: DangerEvaluationCache,
): TileDangerAssessment {
  const k = faceKey(tile);
  const canonicalTile = ALL_FACES[k]!;
  const visibleCount = cache.visibleCounts[k] ?? 0;
  const reasons: DangerReason[] = [];

  const allGenbutsu = cache.threats.every((opp) => opp.genbutsu.has(k));
  if (allGenbutsu) {
    reasons.push('genbutsu');
    if (visibleCount >= 4 || (visibleCount >= 3 && tile.kind === 'honor')) {
      reasons.push('all-copies-visible');
    }
    return {
      face: k,
      tile: canonicalTile,
      danger: 0,
      level: 'safe',
      score: 0,
      rawDanger: 0,
      reasons,
      threatSeats: [],
    };
  }

  // All 4 copies already visible (or 3 copies of an honor, which cannot form a run):
  // impossible to deal in. Suited tiles with 3 copies on the table carry minimal risk (0.5).
  if (visibleCount >= 4 || (visibleCount >= 3 && tile.kind === 'honor')) {
    reasons.push('all-copies-visible');
    return {
      face: k,
      tile: canonicalTile,
      danger: 0,
      level: 'safe',
      score: 0,
      rawDanger: 0,
      reasons,
      threatSeats: [],
    };
  }
  if (visibleCount >= 3) {
    reasons.push('all-copies-visible');
    return {
      face: k,
      tile: canonicalTile,
      danger: 0,
      level: 'safe',
      score: 1,
      rawDanger: 0.5,
      reasons,
      threatSeats: [],
    };
  }

  // Base intrinsic danger: middle tiles (4-6) > 2-3/7-8 > terminals/honors.
  let baseDanger: number;
  if (tile.kind === 'honor') {
    baseDanger = visibleCount >= 1 ? 2 : 7;
  } else if (tile.rank === 1 || tile.rank === 9) {
    baseDanger = visibleCount >= 2 ? 2 : 5;
  } else if (tile.rank === 2 || tile.rank === 8) {
    baseDanger = 8;
  } else {
    baseDanger = 12;
  }

  let total = 0;
  let genbutsuAgainstThreat = false;
  let hasSujiSafety = false;
  let hasRecentPass = false;
  let hasFlushThreat = false;
  let hasMultiMeldThreat = false;
  const activeThreatSeats: Seat[] = [];
  const lateFallbackSeats: Seat[] = [];

  for (const opp of cache.threats) {
    if (opp.genbutsu.has(k)) {
      if (opp.level >= 0.85) genbutsuAgainstThreat = true;
      continue;
    }

    let mult = 0.6 + opp.level;
    if (opp.flushSuit !== null) {
      if (tile.kind === 'suit' && tile.suit === opp.flushSuit) {
        mult *= 2.8;
        hasFlushThreat = true;
      } else if (tile.kind === 'honor') {
        mult *= 1.4;
      } else {
        mult *= 0.25;
      }
    }

    const sujiMult = sujiSafetyMultiplier(tile, opp.genbutsu);
    if (sujiMult < 1.0) hasSujiSafety = true;
    mult *= sujiMult;

    const oppMeldCount = ctx.melds[opp.seat].length;
    if (oppMeldCount >= 2) {
      hasMultiMeldThreat = true;
      if (cache.recent6.has(k)) {
        mult *= 0.28;
        hasRecentPass = true;
      }
    } else if (cache.recent4.has(k)) {
      mult *= 0.45;
      hasRecentPass = true;
    }

    const contrib = baseDanger * mult;
    total += contrib;
    if (opp.level >= 0.85) {
      activeThreatSeats.push(opp.seat);
    } else if (ctx.wallRemaining <= 20) {
      lateFallbackSeats.push(opp.seat);
    }
  }

  if (hasFlushThreat) reasons.push('exposed-flush-threat');
  if (hasMultiMeldThreat) reasons.push('multi-meld-threat');
  if (tile.kind === 'suit' && tile.rank >= 4 && tile.rank <= 6 && ctx.wallRemaining <= 24) {
    reasons.push('late-middle-tile');
  }
  if (tile.kind === 'honor' && visibleCount === 0) {
    reasons.push('live-honor');
  }
  if (genbutsuAgainstThreat) reasons.push('genbutsu');
  if (hasRecentPass) reasons.push('recent-pass');
  if (hasSujiSafety) reasons.push('suji-safe');

  const score = total <= 0 ? 0 : Math.min(100, Math.round((total / 90) * 100));
  const danger = scoreToDangerTier(score);
  const threatSeats = activeThreatSeats.length > 0 ? activeThreatSeats : lateFallbackSeats;

  return {
    face: k,
    tile: canonicalTile,
    danger,
    level: DANGER_LEVELS[danger]!,
    score,
    rawDanger: total,
    reasons,
    threatSeats,
  };
}

/**
 * Compute the complete 34-face discard danger heatmap for `viewerSeat` from
 * `state`, respecting concealed-gang fog-of-war and handling copy-less tiles.
 * Designed for both replay discard-danger overlays and defensive coaching.
 */
export function computeDiscardDangerMap(state: GameState, viewerSeat: Seat): DiscardDangerMap {
  const ctx = dangerContextFromState(state, viewerSeat);
  const cache = createDangerEvaluationCache(ctx);
  const byFace: TileDangerAssessment[] = new Array(ALL_FACES.length);
  for (let k = 0; k < ALL_FACES.length; k++) {
    byFace[k] = evaluateTileDangerWithCache(ALL_FACES[k]!, ctx, cache);
  }
  return {
    viewerSeat,
    wallRemaining: ctx.wallRemaining,
    threats: cache.threats,
    byFace,
  };
}

/**
 * Convenience helper assessing discard danger for a single `tile` from
 * `viewerSeat`'s fog-of-war perspective. Copy-safe (`faceKey`).
 */
export function assessTileDanger(
  state: GameState,
  viewerSeat: Seat,
  tile: Tile,
): TileDangerAssessment {
  const ctx = dangerContextFromState(state, viewerSeat);
  const cache = createDangerEvaluationCache(ctx);
  return evaluateTileDangerWithCache(tile, ctx, cache);
}

/**
 * Summarize a replay frame's table danger in a single fast pass over
 * `computeDiscardDangerMap`: reports the latest discard's danger rating, top
 * high-risk live faces, safest defensive faces, and active opponent threats.
 */
export function summarizeFrameDanger(state: GameState, viewerSeat: Seat): FrameDangerSummary {
  const map = computeDiscardDangerMap(state, viewerSeat);
  const latestDiscard =
    state.lastDiscard ?? state.discardOrder[state.discardOrder.length - 1] ?? null;
  const lastDiscardDanger = latestDiscard
    ? (map.byFace[faceKey(latestDiscard.tile)] ?? null)
    : null;

  const highestRiskFaces = map.byFace
    .filter((a) => a.danger >= 1 && a.score > 0)
    .sort((a, b) => b.score - a.score || b.rawDanger - a.rawDanger || a.face - b.face)
    .slice(0, 5);

  const safestFaces = [...map.byFace]
    .sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      if (a.rawDanger !== b.rawDanger) return a.rawDanger - b.rawDanger;
      const aGen = a.reasons.includes('genbutsu') ? 1 : 0;
      const bGen = b.reasons.includes('genbutsu') ? 1 : 0;
      if (bGen !== aGen) return bGen - aGen;
      return a.face - b.face;
    })
    .slice(0, 5);

  const activeThreats = map.threats
    .filter((t) => t.level >= 0.85 || t.flushSuit !== null)
    .sort((a, b) => b.level - a.level || a.seat - b.seat);

  return {
    viewerSeat,
    wallRemaining: map.wallRemaining,
    lastDiscardDanger,
    highestRiskFaces,
    safestFaces,
    activeThreats,
  };
}

function scoreToDangerTier(score: number): DangerTier {
  if (score <= 8) return 0;
  if (score <= 28) return 1;
  if (score <= 54) return 2;
  return 3;
}
