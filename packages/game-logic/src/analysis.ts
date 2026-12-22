import type { Event } from './actions-types.js';
import { removeFirstFace } from './hand.js';
import { type DiscardScore, rankDiscards, ukeire } from './heuristic.js';
import { specialShapeOptionsFromRules } from './shanten.js';
import { type GameState, SEATS, type Seat } from './state.js';
import { type Suit, type Tile, faceKey, sameFace } from './tiles.js';

export type DecisionGrade = 'optimal' | 'good' | 'inaccuracy' | 'mistake';

export type DecisionReason =
  | 'optimal-efficiency'
  | 'preserves-tenpai'
  | 'breaks-tenpai'
  | 'increases-shanten'
  | 'drops-live-waits'
  | 'dead-wait'
  | 'breaks-yakuhai-pair'
  | 'breaks-flush';

export interface DiscardAnalysis {
  seat: Seat;
  actualDiscard: Tile;
  /** All distinct tile faces tied for the best discard (lowest shanten, highest live ukeire). */
  bestDiscards: Tile[];
  /** Full discard ranking with live-copy ukeire populated for competitive & actual candidates. */
  ranked: DiscardScore[];
  actualScore: DiscardScore;
  bestScore: DiscardScore;
  /** 1-indexed rank of `actualDiscard` (ties for optimal share rank 1). */
  actualRank: number;
  /** `actualScore.shanten - bestScore.shanten` (0 = optimal shanten; >0 = worsened). */
  shantenDelta: number;
  /** `bestScore.ukeire - actualScore.ukeire` (0 = equal live copies; >0 = lost live waits). */
  ukeireDelta: number;
  grade: DecisionGrade;
  reasons: DecisionReason[];
}

export interface ReplayFrameLike {
  seq: number;
  state: GameState;
  events: readonly Event[];
}

export interface TrajectoryDecision {
  seq: number;
  analysis: DiscardAnalysis;
}

export interface HandTrajectorySummary {
  seat: Seat;
  decisions: TrajectoryDecision[];
  counts: Record<DecisionGrade, number>;
  /** Weighted 0..100 accuracy score (`optimal=1`, `good=0.75`, `inaccuracy=0.35`, `mistake=0`). */
  accuracyPct: number;
  /** All `'mistake'` decisions ordered worst-first (`shantenDelta` desc, `ukeireDelta` desc). */
  blunders: TrajectoryDecision[];
}

/**
 * Analyze a single discard decision against the live table state (prior to
 * the discard committing). Uses `rankDiscards` with live-copy `ukeire`
 * discounted by all publicly visible discards and exposed melds.
 */
export function analyzeDiscardDecision(
  state: GameState,
  seat: Seat,
  actualDiscard: Tile,
): DiscardAnalysis {
  const hand = state.hands[seat];
  const exposedMelds = state.melds[seat].length;
  const special = specialShapeOptionsFromRules(state.rules);
  const visible = collectPublicVisibleTiles(state, seat);

  const ranked = rankDiscards({
    hand,
    exposedMelds,
    ...special,
    yakuhai: {
      dealer: state.dealer,
      prevailingWind: state.prevailingWind,
      seat,
    },
    visible,
    safety: (face) => countVisibleDiscards(state, face),
  });

  const bestScore = ranked[0]!;
  const actualIdx = ranked.findIndex((r) => sameFace(r.tile, actualDiscard));
  if (actualIdx < 0) {
    throw new Error('analyzeDiscardDecision: actualDiscard not found in seat hand');
  }

  // Ensure the actual discard has its exact live-copy ukeire computed even if
  // it had worse shanten than minShanten (where `rankDiscards` leaves ukeire=0).
  const rawActual = ranked[actualIdx]!;
  let actualScore = rawActual;
  if (rawActual.shanten !== bestScore.shanten && rawActual.ukeire === 0) {
    const remainingAfterActual = removeFirstFace(hand, actualDiscard);
    const exactUkeire = ukeire({
      hand: remainingAfterActual,
      exposedMelds,
      ...special,
      visible,
    });
    actualScore = { ...rawActual, ukeire: exactUkeire };
    ranked[actualIdx] = actualScore;
  }

  const bestDiscards = ranked
    .filter((r) => r.shanten === bestScore.shanten && r.ukeire === bestScore.ukeire)
    .map((r) => r.tile);

  const shantenDelta = actualScore.shanten - bestScore.shanten;
  const ukeireDelta = bestScore.ukeire - actualScore.ukeire;
  const walkedIntoDeadWait = actualScore.ukeire === 0 && bestScore.ukeire > 0;
  const isTiedOptimal = shantenDelta === 0 && ukeireDelta === 0 && !walkedIntoDeadWait;
  const actualRank = isTiedOptimal ? 1 : actualIdx + 1;

  let grade: DecisionGrade;
  if (shantenDelta > 0 || walkedIntoDeadWait) {
    grade = 'mistake';
  } else if (ukeireDelta <= 0) {
    grade = 'optimal';
  } else if (ukeireDelta <= 2) {
    grade = 'good';
  } else {
    grade = 'inaccuracy';
  }

  const reasons: DecisionReason[] = [];
  if (bestScore.shanten === 0 && actualScore.shanten > 0) {
    reasons.push('breaks-tenpai');
  } else if (bestScore.shanten === 0 && actualScore.shanten === 0 && actualScore.ukeire > 0) {
    reasons.push('preserves-tenpai');
  }
  if (shantenDelta > 0) reasons.push('increases-shanten');
  if (walkedIntoDeadWait) reasons.push('dead-wait');
  if (shantenDelta === 0 && ukeireDelta > 0) reasons.push('drops-live-waits');
  if (actualScore.yakuhaiPairs < bestScore.yakuhaiPairs) {
    reasons.push('breaks-yakuhai-pair');
  }
  if (brokeFlushConcentration(hand, actualDiscard, bestScore.tile)) {
    reasons.push('breaks-flush');
  }
  if (grade === 'optimal' && !reasons.includes('preserves-tenpai')) {
    reasons.push('optimal-efficiency');
  }

  return {
    seat,
    actualDiscard,
    bestDiscards,
    ranked,
    actualScore,
    bestScore,
    actualRank,
    shantenDelta,
    ukeireDelta,
    grade,
    reasons,
  };
}

/**
 * Analyze every discard made by `seat` across a sequence of replay frames,
 * returning per-decision grades, weighted accuracy %, and worst-first blunders.
 */
export function analyzeHandTrajectory(
  frames: readonly ReplayFrameLike[],
  seat: Seat,
): HandTrajectorySummary {
  const decisions: TrajectoryDecision[] = [];
  const counts: Record<DecisionGrade, number> = {
    optimal: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
  };

  for (let i = 1; i < frames.length; i++) {
    const prev = frames[i - 1]!;
    const curr = frames[i]!;
    if (prev.state.phase !== 'turn' || prev.state.turn !== seat || !prev.state.hasDrawn) {
      continue;
    }
    const discarded = curr.events.find((e) => e.t === 'discarded' && e.seat === seat);
    if (!discarded || discarded.t !== 'discarded') continue;
    if (!prev.state.hands[seat].some((t) => sameFace(t, discarded.tile))) continue;

    const analysis = analyzeDiscardDecision(prev.state, seat, discarded.tile);
    decisions.push({ seq: curr.seq, analysis });
    counts[analysis.grade]++;
  }

  const total = decisions.length;
  const weighted =
    counts.optimal * 1 + counts.good * 0.75 + counts.inaccuracy * 0.35 + counts.mistake * 0;
  const accuracyPct = total === 0 ? 100 : Math.round((weighted / total) * 100);

  const blunders = decisions
    .filter((d) => d.analysis.grade === 'mistake')
    .sort((a, b) => {
      if (b.analysis.shantenDelta !== a.analysis.shantenDelta) {
        return b.analysis.shantenDelta - a.analysis.shantenDelta;
      }
      return b.analysis.ukeireDelta - a.analysis.ukeireDelta;
    });

  return { seat, decisions, counts, accuracyPct, blunders };
}

function collectPublicVisibleTiles(state: GameState, seat: Seat): Tile[] {
  const visible: Tile[] = [];
  for (const s of SEATS) {
    for (const d of state.discards[s]) visible.push(d);
    for (const m of state.melds[s]) {
      if (m.kind === 'gang-concealed' && s !== seat) continue;
      for (const t of m.tiles) visible.push(t);
    }
  }
  return visible;
}

function countVisibleDiscards(state: GameState, face: Tile): number {
  const k = faceKey(face);
  let n = 0;
  for (const s of SEATS) {
    for (const d of state.discards[s]) if (faceKey(d) === k) n++;
  }
  return n;
}

function flushConcentration(tiles: readonly Tile[]): number {
  const counts: Record<Suit, number> = { man: 0, pin: 0, sou: 0 };
  let honors = 0;
  for (const t of tiles) {
    if (t.kind === 'suit') counts[t.suit]++;
    else honors++;
  }
  return Math.max(counts.man, counts.pin, counts.sou) + honors;
}

function brokeFlushConcentration(
  hand: readonly Tile[],
  actualDiscard: Tile,
  bestDiscard: Tile,
): boolean {
  if (sameFace(actualDiscard, bestDiscard)) return false;
  const afterBest = removeFirstFace(hand, bestDiscard);
  const afterActual = removeFirstFace(hand, actualDiscard);
  const bestConc = flushConcentration(afterBest);
  const actualConc = flushConcentration(afterActual);
  return bestConc >= Math.max(10, afterBest.length - 1) && actualConc < bestConc;
}
