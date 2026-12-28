import {
  buildTrajectorySummaryFromDecisions,
  type ClaimAnalysis,
  type DiscardAnalysis,
  type HandTrajectorySummary,
  type KeyMoment,
  type MatchTurningPoint,
  postDiscardShantenFromAnalysis,
  preDiscardShantenFromAnalysis,
  type ReplayAnalysisContext,
  type ReplayFrameLike,
  resolveReplayAnalysisContext,
  selectTurningPointCandidate,
  type TrajectoryClaimDecision,
  type TrajectoryDecision,
} from './analysis.js';
import { ukeire } from './heuristic.js';
import { shanten, specialShapeOptionsFromRules } from './shanten.js';
import {
  type Claim,
  type FaanBreakdown,
  faanCapOf,
  type GameState,
  HK_LIMIT_FAAN,
  SEATS,
  type Seat,
} from './state.js';
import { faceKey, sameFace, type Tile, tileLabel } from './tiles.js';

export type MatchHighlightKind =
  'big-hand' | 'clutch-win' | 'tenpai-race' | 'turning-point' | 'bold-fold';

/** What a highlight's English text says, as data, for callers that word it themselves. */
export type MatchHighlightFacts =
  | {
      kind: 'win';
      from: Seat;
      selfDraw: boolean;
      tile: Tile;
      faan: number;
      /** At the faan cap of the table, or 10 faan and more. */
      limit: boolean;
      /** Engine name of the rare pattern that makes this a `'clutch-win'`. */
      clutchPattern?: string;
      /** The hand's first patterns; none for a chicken hand. */
      topPatterns: FaanBreakdown[];
      scoreSwing: number;
    }
  | { kind: 'tenpai-race'; seats: Seat[]; liveWaits: number }
  | {
      kind: 'fold';
      discarded: Tile;
      discardedDanger: number;
      avoided: Tile;
      avoidedDanger: number;
      threatSeat: Seat;
      threat: 'flush' | 'critical' | 'elevated';
    }
  | {
      kind: 'discard';
      tile: Tile;
      best: Tile;
      /** What was wrong with the discard; `'none'` when it reached tenpai. */
      mistake: 'broke-tenpai' | 'dead-wait' | 'unscorable-tenpai' | 'slower' | 'none';
      shantenLost: number;
      liveWaits: number;
    }
  | { kind: 'claim'; tile: Tile; chosen: Claim['kind']; best: Claim['kind']; missedWin: boolean };

export interface MatchHighlight {
  /** Stable deterministic identifier (e.g. `h1:big-hand:f42:s0`). */
  id: string;
  kind: MatchHighlightKind;
  /** 0-indexed frame position inside the input `frames` array. */
  frameIndex: number;
  /** 1-indexed hand number within the match replay. */
  handNumber: number;
  /** Primary seat associated with this highlight. */
  seat: Seat;
  /** Normalized importance score (`1..100`, higher = more dramatic). */
  importance: number;
  /** Concise headline suitable for replay timeline cards and jump-to chips. */
  headline: string;
  /** Deterministic tactical detail with patterns, tiles, or score swing. */
  detail: string;
  facts: MatchHighlightFacts;
  /** Winning faan total (populated for `'big-hand'` and `'clutch-win'`). */
  faan?: number;
}

export interface ExtractMatchHighlightsOptions {
  /**
   * Optional viewer seat enforcing strict fog-of-war privacy:
   * only inspects public table state plus `povSeat`'s own hand (never reads
   * opponents' private hands, hidden wall/deadWall faces, or opponent
   * concealed gang faces). Omit for omniscient full-table replay review.
   */
  povSeat?: Seat;
  /** Maximum number of ranked highlights to return (default `8`). */
  maxHighlights?: number;
  /** Minimum faan threshold for `'big-hand'` highlights (default `6`). */
  bigHandMinFaan?: number;
  /** Output ordering: `'importance'` (default) or `'chronological'`. */
  sortBy?: 'importance' | 'chronological';
  /** What to call each player in `detail` (default `Seat 1` to `Seat 4`). */
  nameFor?: (seat: Seat) => string;
  /** Optional shared replay analysis context to avoid redundant re-grading across analyzers. */
  context?: ReplayAnalysisContext;
}

const CLUTCH_PATTERN_BONUS: Readonly<Record<string, { label: string; bonus: number }>> = {
  天糊: { label: 'Blessing of Heaven (天糊)', bonus: 18 },
  地糊: { label: 'Blessing of Earth (地糊)', bonus: 16 },
  人糊: { label: 'Blessing of Man (人糊)', bonus: 15 },
  槓上槓: { label: 'Double Kong Replacement (槓上槓)', bonus: 16 },
  搶槓: { label: 'Robbing the Kong (搶槓)', bonus: 14 },
  槓上開花: { label: 'Kong Replacement Win (槓上開花)', bonus: 12 },
  海底撈月: { label: 'Last-Tile Win (海底撈月)', bonus: 11 },
  河底撈魚: { label: 'Last-Discard Win (河底撈魚)', bonus: 11 },
};

/**
 * Automatically detect, classify, deduplicate, and rank high-drama moments
 * across a single-hand or multi-hand replay stream:
 *   - `'big-hand'`: high-faan / Limit / Yakuman wins (`faan >= bigHandMinFaan`)
 *   - `'clutch-win'`: rare situational wins (搶槓, 槓上開花/槓上槓, 海底撈月/河底撈魚, 天/地/人糊)
 *   - `'tenpai-race'`: multi-seat simultaneous live tenpai showdowns (omniscient replay mode)
 *   - `'turning-point'`: biggest single-decision blunder / swing via `analyzeMatchFrames`
 *   - `'bold-fold'`: low-danger discard avoiding a high-danger tile under elevated/critical threat
 *
 * Strictly fog-of-war safe when `options.povSeat` is provided.
 */
export function extractMatchHighlights(
  frames: readonly ReplayFrameLike[],
  options?: ExtractMatchHighlightsOptions,
): MatchHighlight[] {
  const maxHighlights = Math.max(0, Math.floor(options?.maxHighlights ?? 8));
  if (frames.length === 0 || maxHighlights === 0) return [];

  const povSeat = options?.povSeat;
  const bigHandMinFaan = Math.max(1, options?.bigHandMinFaan ?? 6);
  const sortBy = options?.sortBy ?? 'importance';
  const nameFor = options?.nameFor ?? ((seat: Seat) => `Seat ${seat + 1}`);

  const ctx = resolveReplayAnalysisContext(frames, options?.context);
  const handSlices = ctx.hands;
  if (handSlices.length === 0) return [];

  const seqToFrameIndex = ctx.seqToFrameIndex;
  const rawHighlights: MatchHighlight[] = [];

  for (const slice of handSlices) {
    const handNumber = slice.handNumber;
    const recorded = slice.recordedSeats;

    // Track per-hand deduplicated peak tenpai race & boldest fold per seat.
    // Cache each seat's tenpai status across discards so we only re-evaluate the seat
    // whose hand changed (4x fewer `shanten` calls in omniscient mode).
    const seatTenpai = new Map<Seat, { handLen: number; meldLen: number; inTenpai: boolean }>();
    let bestTenpaiRace: {
      frameIndex: number;
      seat: Seat;
      tenpaiSeats: Seat[];
      totalLiveWaits: number;
      importance: number;
    } | null = null;

    const bestBoldFoldBySeat = new Map<
      Seat,
      {
        frameIndex: number;
        seat: Seat;
        discarded: Tile;
        avoidedTile: Tile;
        thrownDanger: number;
        avoidedDanger: number;
        threatSeat: Seat;
        critical: boolean;
        flushTell: boolean;
        importance: number;
      }
    >();

    for (let i = 0; i < slice.frames.length; i++) {
      const curr = slice.frames[i]!;
      const frameIndex = slice.frameIndices[i]!;
      const prev = i > 0 ? slice.frames[i - 1]! : null;

      // 1 & 2. Big Hands & Clutch Wins (publicly visible in both POV and omniscient modes).
      const winInfo = extractWinFromFrame(curr, prev);
      if (winInfo) {
        const scoreSwing = prev
          ? curr.state.scoreboard[winInfo.winner] - prev.state.scoreboard[winInfo.winner]
          : 0;
        const clutchMatches = winInfo.breakdown.filter((b) => CLUTCH_PATTERN_BONUS[b.name]);
        const topPatterns = formatPatternSummary(winInfo.breakdown);
        const swingNote = scoreSwing > 0 ? ` (+${scoreSwing} pts)` : '';
        const wonOn = winInfo.selfDraw
          ? `drew ${tileLabel(winInfo.tile)} to win`
          : `won on ${nameFor(winInfo.from)}'s ${tileLabel(winInfo.tile)}`;
        const isLimit =
          winInfo.faan >= (faanCapOf(curr.state.rules) ?? HK_LIMIT_FAAN) || winInfo.faan >= 10;
        const facts: MatchHighlightFacts = {
          kind: 'win',
          from: winInfo.from,
          selfDraw: winInfo.selfDraw,
          tile: winInfo.tile,
          faan: winInfo.faan,
          limit: isLimit,
          topPatterns: winInfo.breakdown.slice(0, TOP_PATTERNS),
          scoreSwing,
        };

        if (clutchMatches.length > 0) {
          const primaryClutch = clutchMatches.reduce((best, cur) =>
            (CLUTCH_PATTERN_BONUS[cur.name]?.bonus ?? 0) >
            (CLUTCH_PATTERN_BONUS[best.name]?.bonus ?? 0)
              ? cur
              : best,
          );
          const clutchMeta = CLUTCH_PATTERN_BONUS[primaryClutch.name]!;
          const importance = clampImportance(78 + clutchMeta.bonus + Math.min(12, winInfo.faan));
          rawHighlights.push({
            id: makeHighlightId(handNumber, 'clutch-win', frameIndex, winInfo.winner),
            kind: 'clutch-win',
            frameIndex,
            handNumber,
            seat: winInfo.winner,
            importance,
            headline: `Clutch ${clutchMeta.label}`,
            detail: `${nameFor(winInfo.winner)} ${wonOn} for ${winInfo.faan} faan (${topPatterns})${swingNote}.`,
            facts: { ...facts, clutchPattern: primaryClutch.name },
            faan: winInfo.faan,
          });
        } else if (winInfo.faan >= bigHandMinFaan) {
          const importance = clampImportance(72 + Math.min(26, winInfo.faan * 2));
          rawHighlights.push({
            id: makeHighlightId(handNumber, 'big-hand', frameIndex, winInfo.winner),
            kind: 'big-hand',
            frameIndex,
            handNumber,
            seat: winInfo.winner,
            importance,
            headline: isLimit
              ? `Limit hand! ${winInfo.faan}-faan win`
              : `Big ${winInfo.faan}-faan hand`,
            detail: `${nameFor(winInfo.winner)} ${wonOn} (${topPatterns})${swingNote}.`,
            facts,
            faan: winInfo.faan,
          });
        }
      }

      if (!prev) continue;

      // 3. Multi-seat simultaneous tenpai showdown (omniscient mode only; never peeks at
      //    opponents' private hands when `povSeat` is set).
      if (povSeat === undefined) {
        const discardedEvt = curr.events.find((e) => e.t === 'discarded');
        if (discardedEvt && discardedEvt.t === 'discarded') {
          const special = specialShapeOptionsFromRules(curr.state.rules);
          const tenpaiSeats: Seat[] = [];

          for (const s of recorded) {
            const hand = curr.state.hands[s];
            const exposed = curr.state.melds[s].length;
            if (hand.length === 0) {
              seatTenpai.delete(s);
              continue;
            }
            const cached = seatTenpai.get(s);
            const needsRecompute =
              s === discardedEvt.seat ||
              !cached ||
              cached.handLen !== hand.length ||
              cached.meldLen !== exposed;
            let inTenpai: boolean;
            if (!needsRecompute) {
              inTenpai = cached.inTenpai;
            } else if (s === discardedEvt.seat) {
              const graded = ctx.peekDiscard(prev, curr, s);
              inTenpai = graded
                ? postDiscardShantenFromAnalysis(prev, curr, s, graded) === 0
                : shanten({ hand, exposedMelds: exposed, ...special }) === 0;
            } else {
              inTenpai = shanten({ hand, exposedMelds: exposed, ...special }) === 0;
            }
            if (needsRecompute) {
              seatTenpai.set(s, { handLen: hand.length, meldLen: exposed, inTenpai });
            }
            if (inTenpai) tenpaiSeats.push(s);
          }

          if (tenpaiSeats.length >= 2) {
            const liveTenpaiSeats: Seat[] = [];
            let totalLiveWaits = 0;
            for (const s of tenpaiSeats) {
              const visible = collectVisibleForSeat(curr.state, s);
              const live = ukeire({
                hand: curr.state.hands[s],
                exposedMelds: curr.state.melds[s].length,
                ...special,
                visible,
              });
              if (live > 0) {
                liveTenpaiSeats.push(s);
                totalLiveWaits += live;
              }
            }

            if (liveTenpaiSeats.length >= 2) {
              const importance = clampImportance(
                (liveTenpaiSeats.length >= 3 ? 86 : 72) +
                  Math.min(10, Math.round(totalLiveWaits / 2)),
              );
              const betterThanPrev =
                !bestTenpaiRace ||
                liveTenpaiSeats.length > bestTenpaiRace.tenpaiSeats.length ||
                (liveTenpaiSeats.length === bestTenpaiRace.tenpaiSeats.length &&
                  totalLiveWaits > bestTenpaiRace.totalLiveWaits);
              if (betterThanPrev) {
                bestTenpaiRace = {
                  frameIndex,
                  seat: discardedEvt.seat,
                  tenpaiSeats: liveTenpaiSeats,
                  totalLiveWaits,
                  importance,
                };
              }
            }
          }
        }
      }

      // 5. Bold Fold detection via `summarizeFrameDanger`.
      if (prev.state.phase === 'turn' && prev.state.hasDrawn) {
        const actor = prev.state.turn;
        if (recorded.includes(actor) && (povSeat === undefined || actor === povSeat)) {
          const discarded = curr.events.find((e) => e.t === 'discarded' && e.seat === actor);
          if (
            discarded &&
            discarded.t === 'discarded' &&
            prev.state.hands[actor].some((t) => sameFace(t, discarded.tile)) &&
            canHaveElevatedThreat(prev.state, actor)
          ) {
            const dangerSummary = ctx.getFrameDanger(prev.state, actor);
            const topThreat = (dangerSummary.opponentThreats ?? []).find(
              (opp) => opp.pressureLevel === 'elevated' || opp.pressureLevel === 'critical',
            );
            if (topThreat) {
              const tileDangers = ctx.getHandTileDangers(prev.state, actor);
              const thrown = tileDangers.get(faceKey(discarded.tile))!;

              let maxHeldTile: Tile | null = null;
              let maxHeldDanger = 0;
              let maxHeldTier = 0;
              const seenFaces = new Set<number>();
              for (const t of prev.state.hands[actor]) {
                const k = faceKey(t);
                if (seenFaces.has(k)) continue;
                seenFaces.add(k);
                const assessed = tileDangers.get(k)!;
                if (
                  assessed.score > maxHeldDanger ||
                  (assessed.score === maxHeldDanger && assessed.danger > maxHeldTier)
                ) {
                  maxHeldDanger = assessed.score;
                  maxHeldTier = assessed.danger;
                  maxHeldTile = t;
                }
              }

              const avoidedHighDanger =
                maxHeldTile !== null &&
                !sameFace(maxHeldTile, discarded.tile) &&
                maxHeldTier >= 2 &&
                maxHeldDanger >= 45 &&
                (thrown.danger === 0 || (thrown.danger === 1 && maxHeldTier === 3)) &&
                maxHeldDanger - thrown.score >= 35;

              if (avoidedHighDanger && maxHeldTile) {
                const delta = maxHeldDanger - thrown.score;
                const critical = topThreat.pressureLevel === 'critical';
                const flushTell = topThreat.suspectedFlushSuit !== null;
                const importance = clampImportance(
                  60 +
                    Math.min(18, Math.round(delta / 4)) +
                    (critical ? 7 : 0) +
                    (flushTell ? 4 : 0),
                );
                const existing = bestBoldFoldBySeat.get(actor);
                if (
                  !existing ||
                  importance > existing.importance ||
                  (importance === existing.importance &&
                    delta > existing.avoidedDanger - existing.thrownDanger)
                ) {
                  bestBoldFoldBySeat.set(actor, {
                    frameIndex,
                    seat: actor,
                    discarded: discarded.tile,
                    avoidedTile: maxHeldTile,
                    thrownDanger: thrown.score,
                    avoidedDanger: maxHeldDanger,
                    threatSeat: topThreat.seat,
                    critical,
                    flushTell,
                    importance,
                  });
                }
              }
            }
          }
        }
      }
    }

    if (bestTenpaiRace) {
      const seatList = bestTenpaiRace.tenpaiSeats.map(nameFor).join(' vs ');
      rawHighlights.push({
        id: makeHighlightId(
          handNumber,
          'tenpai-race',
          bestTenpaiRace.frameIndex,
          bestTenpaiRace.seat,
        ),
        kind: 'tenpai-race',
        frameIndex: bestTenpaiRace.frameIndex,
        handNumber,
        seat: bestTenpaiRace.seat,
        importance: bestTenpaiRace.importance,
        headline: `${bestTenpaiRace.tenpaiSeats.length}-way tenpai race`,
        detail: `${seatList} simultaneously in tenpai (${bestTenpaiRace.totalLiveWaits} unseen winning tiles across their hands).`,
        facts: {
          kind: 'tenpai-race',
          seats: bestTenpaiRace.tenpaiSeats,
          liveWaits: bestTenpaiRace.totalLiveWaits,
        },
      });
    }

    for (const fold of bestBoldFoldBySeat.values()) {
      const threat = fold.flushTell ? 'flush' : fold.critical ? 'critical' : 'elevated';
      rawHighlights.push({
        id: makeHighlightId(handNumber, 'bold-fold', fold.frameIndex, fold.seat),
        kind: 'bold-fold',
        frameIndex: fold.frameIndex,
        handNumber,
        seat: fold.seat,
        importance: fold.importance,
        headline: fold.flushTell ? 'Bold fold vs flush threat' : 'Bold defensive fold',
        detail: `${nameFor(fold.seat)} pitched ${tileLabel(fold.discarded)} (danger ${fold.thrownDanger}) instead of risky ${tileLabel(fold.avoidedTile)} (danger ${fold.avoidedDanger}) against ${nameFor(fold.threatSeat)}'s ${threat} threat.`,
        facts: {
          kind: 'fold',
          discarded: fold.discarded,
          discardedDanger: fold.thrownDanger,
          avoided: fold.avoidedTile,
          avoidedDanger: fold.avoidedDanger,
          threatSeat: fold.threatSeat,
          threat,
        },
      });
    }
  }

  // 4. Turning Point(s) reusing the shared `ReplayAnalysisContext` without re-grading
  //    or cloning state objects. When `ctx` has already evaluated `seat`, candidate filtering
  //    and turning-point selection run directly off cached decisions; otherwise only the top
  //    candidate discard transitions and answered claim windows are graded (and cached for
  //    later consumers).
  const seatsToAnalyze: readonly Seat[] = povSeat !== undefined ? [povSeat] : SEATS;

  let bestMatchTurningPoint: {
    seat: Seat;
    handNumber: number;
    frameIndex: number;
    importance: number;
    summary: string;
    isMistake: boolean;
    facts: MatchHighlightFacts;
  } | null = null;

  for (const seat of seatsToAnalyze) {
    if (!frames.some((f) => f.state.hands[seat].length > 0)) continue;
    const seatTurningPoint = findSeatTurningPoint(ctx, seat);
    if (!seatTurningPoint) continue;

    const { turningPoint: tp, handNumber, totalBlunders, trajectory } = seatTurningPoint;
    const isMistake = tp.kind === 'discard-mistake' || tp.kind === 'claim-mistake';
    if (!isMistake && povSeat === undefined) continue;

    const frameIndex = seqToFrameIndex.get(tp.seq) ?? 0;
    const importance = computeTurningPointImportance(tp.kind, tp.summary, totalBlunders);

    if (
      !bestMatchTurningPoint ||
      importance > bestMatchTurningPoint.importance ||
      (importance === bestMatchTurningPoint.importance &&
        frameIndex < bestMatchTurningPoint.frameIndex)
    ) {
      bestMatchTurningPoint = {
        seat,
        handNumber,
        frameIndex,
        importance,
        summary: tp.summary,
        isMistake,
        facts: momentFacts(trajectory, tp),
      };
    }
  }

  if (bestMatchTurningPoint) {
    rawHighlights.push({
      id: makeHighlightId(
        bestMatchTurningPoint.handNumber,
        'turning-point',
        bestMatchTurningPoint.frameIndex,
        bestMatchTurningPoint.seat,
      ),
      kind: 'turning-point',
      frameIndex: bestMatchTurningPoint.frameIndex,
      handNumber: bestMatchTurningPoint.handNumber,
      seat: bestMatchTurningPoint.seat,
      importance: bestMatchTurningPoint.importance,
      headline: bestMatchTurningPoint.isMistake ? 'Match turning point' : 'Key tenpai pivot',
      detail: `${nameFor(bestMatchTurningPoint.seat)}: ${bestMatchTurningPoint.summary}.`,
      facts: bestMatchTurningPoint.facts,
    });
  }

  // Deduplicate by stable ID, rank by importance, cap to `maxHighlights`, and apply requested sort.
  const deduped = new Map<string, MatchHighlight>();
  for (const h of rawHighlights) {
    const prev = deduped.get(h.id);
    if (!prev || h.importance > prev.importance) {
      deduped.set(h.id, h);
    }
  }

  const ranked = [...deduped.values()].sort(
    (a, b) =>
      b.importance - a.importance || a.frameIndex - b.frameIndex || a.id.localeCompare(b.id),
  );
  const limited = ranked.slice(0, maxHighlights);

  if (sortBy === 'chronological') {
    limited.sort(
      (a, b) =>
        a.frameIndex - b.frameIndex || b.importance - a.importance || a.id.localeCompare(b.id),
    );
  }

  return limited;
}

function canHaveElevatedThreat(state: GameState, viewerSeat: Seat): boolean {
  if (state.wall.length <= 24) return true;
  for (const s of SEATS) {
    if (s === viewerSeat) continue;
    if (state.melds[s].length >= 2) return true;
    if (state.melds[s].length >= 1 && state.wall.length <= 40) return true;
    if (state.discards[s].length >= 4 && state.wall.length <= 44) return true;
  }
  return false;
}

interface DiscardCandidate {
  kind: 'discard';
  handNumber: number;
  priority: number;
  prev: ReplayFrameLike;
  curr: ReplayFrameLike;
  analysis?: DiscardAnalysis;
}

interface ClaimCandidate {
  kind: 'claim';
  handNumber: number;
  prev: ReplayFrameLike;
  curr: ReplayFrameLike;
  analysis?: ClaimAnalysis;
}

/**
 * Select the match turning point for `seat` using the shared `ReplayAnalysisContext`
 * without cloning state objects or triggering opening-hand efficiency simulations.
 * Reuses already-graded transitions when `ctx` has evaluated `seat`, or grades only
 * the top candidate transitions (caching them on `ctx`) in standalone mode.
 */
function findSeatTurningPoint(
  ctx: ReplayAnalysisContext,
  seat: Seat,
): {
  turningPoint: MatchTurningPoint;
  handNumber: number;
  totalBlunders: number;
  trajectory: HandTrajectorySummary;
} | null {
  const hasFull = ctx.hasFullSeatEvaluation(seat, { includeClaims: true });

  if (hasFull) {
    const trajectoryByHandNumber = new Map<number, HandTrajectorySummary>();
    let tpState: { turningPoint: MatchTurningPoint | null; worstSeverity: number } = {
      turningPoint: null,
      worstSeverity: Number.NEGATIVE_INFINITY,
    };
    let totalBlunders = 0;

    for (const slice of ctx.hands) {
      if (!slice.recordedSeats.includes(seat)) continue;
      const seatHand = ctx.getSeatHandDecisions(slice.handIndex, seat, { includeClaims: true });
      const trajectory = buildTrajectorySummaryFromDecisions(
        seat,
        seatHand.discards.map((d) => ({ seq: d.seq, analysis: d.analysis })),
        seatHand.claims.map((c) => ({ seq: c.seq, analysis: c.analysis })),
      );
      trajectoryByHandNumber.set(slice.handNumber, trajectory);
      totalBlunders += trajectory.counts.mistake;
      tpState = selectTurningPointCandidate(slice.handNumber, trajectory, tpState);
    }

    if (!tpState.turningPoint) return null;
    const winningHandNumber = tpState.turningPoint.handIndex;
    const trajectory = trajectoryByHandNumber.get(winningHandNumber);
    if (!trajectory) return null;

    return {
      turningPoint: tpState.turningPoint,
      handNumber: winningHandNumber,
      totalBlunders,
      trajectory,
    };
  }

  const tenpaiDiscards: DiscardCandidate[] = [];
  const nonTenpaiDiscards: DiscardCandidate[] = [];
  const allClaims: ClaimCandidate[] = [];

  for (const slice of ctx.hands) {
    if (!slice.recordedSeats.includes(seat)) continue;
    const handNumber = slice.handNumber;

    for (let i = 1; i < slice.frames.length; i++) {
      const prev = slice.frames[i - 1]!;
      const curr = slice.frames[i]!;

      if (prev.state.phase === 'turn' && prev.state.turn === seat && prev.state.hasDrawn) {
        const discarded = curr.events.find((e) => e.t === 'discarded' && e.seat === seat);
        if (
          discarded &&
          discarded.t === 'discarded' &&
          prev.state.hands[seat].some((t) => sameFace(t, discarded.tile))
        ) {
          const peeked = ctx.peekDiscard(prev, curr, seat);
          let beforeSh: number;
          let afterSh: number;
          if (peeked) {
            beforeSh = preDiscardShantenFromAnalysis(prev.state, seat, peeked);
            afterSh = postDiscardShantenFromAnalysis(prev, curr, seat, peeked);
          } else {
            const special = specialShapeOptionsFromRules(prev.state.rules);
            const exposed = prev.state.melds[seat].length;
            beforeSh = shanten({
              hand: prev.state.hands[seat],
              exposedMelds: exposed,
              ...special,
            });
            afterSh = shanten({
              hand: curr.state.hands[seat],
              exposedMelds: exposed,
              ...special,
            });
          }
          if (beforeSh <= 0) {
            const delta = Math.max(0, afterSh - beforeSh);
            const priority = afterSh > 0 ? 100 + delta * 20 : 10;
            tenpaiDiscards.push({
              kind: 'discard',
              handNumber,
              priority,
              prev,
              curr,
              ...(peeked ? { analysis: peeked } : {}),
            });
          } else if (afterSh > beforeSh) {
            const delta = afterSh - beforeSh;
            const priority = 50 + delta * 20;
            nonTenpaiDiscards.push({
              kind: 'discard',
              handNumber,
              priority,
              prev,
              curr,
              ...(peeked ? { analysis: peeked } : {}),
            });
          }
        }
      } else if (ctx.getClaimAnswer(prev, curr, seat)) {
        allClaims.push({ kind: 'claim', handNumber, prev, curr });
      }
    }
  }

  nonTenpaiDiscards.sort((a, b) => b.priority - a.priority || a.curr.seq - b.curr.seq);

  // Grade claims and tenpai candidates first (they cover missed-win, suboptimal claims,
  // breaks-tenpai, dead-wait, unscorable-tenpai, and tenpai-reached pivots), then grade
  // non-tenpai shanten-worsening discards from highest delta downward, skipping any
  // lower-delta tier that can no longer beat the worst severity already found.
  const byHand = new Map<
    number,
    { discards: TrajectoryDecision[]; claims: TrajectoryClaimDecision[] }
  >();
  const ensureHand = (handNumber: number) => {
    let bucket = byHand.get(handNumber);
    if (!bucket) {
      bucket = { discards: [], claims: [] };
      byHand.set(handNumber, bucket);
    }
    return bucket;
  };

  let bestSeverityBound = Number.NEGATIVE_INFINITY;
  let totalBlunders = 0;

  for (const pair of allClaims) {
    const analysis = pair.analysis ?? ctx.gradeClaim(pair.prev, pair.curr, seat);
    if (!analysis) continue;
    ensureHand(pair.handNumber).claims.push({ seq: pair.curr.seq, analysis });
    if (analysis.grade === 'mistake') {
      totalBlunders++;
      const sev = analysis.reasons.includes('missed-win') ? 1_000 : 120;
      if (sev > bestSeverityBound) bestSeverityBound = sev;
    }
  }

  for (const pair of tenpaiDiscards) {
    const analysis = pair.analysis ?? ctx.gradeDiscard(pair.prev, pair.curr, seat);
    if (!analysis) continue;
    ensureHand(pair.handNumber).discards.push({ seq: pair.curr.seq, analysis });
    if (analysis.grade === 'mistake') {
      totalBlunders++;
      const critical =
        analysis.reasons.includes('breaks-tenpai') ||
        analysis.reasons.includes('dead-wait') ||
        analysis.reasons.includes('unscorable-tenpai');
      const sev =
        (critical ? 200 : 100) +
        Math.max(0, analysis.shantenDelta) * 50 +
        Math.max(0, analysis.ukeireDelta);
      if (sev > bestSeverityBound) bestSeverityBound = sev;
    }
  }

  for (const pair of nonTenpaiDiscards) {
    const delta = Math.max(1, Math.round((pair.priority - 50) / 20));
    // Upper bound on a non-tenpai shanten-worsening discard's severity:
    // even a `dead-wait` blunder (`critical = true`, `ukeireDelta <= 122`)
    // cannot exceed `200 + delta * 50 + 122`. Do not bump `totalBlunders` on
    // skipped candidates, because a shanten-worsening discard can still be
    // optimal over 0-ukeire shapes.
    if (200 + delta * 50 + 122 <= bestSeverityBound) {
      continue;
    }
    const analysis = pair.analysis ?? ctx.gradeDiscard(pair.prev, pair.curr, seat);
    if (!analysis) continue;
    ensureHand(pair.handNumber).discards.push({ seq: pair.curr.seq, analysis });
    if (analysis.grade === 'mistake') {
      totalBlunders++;
      const critical =
        analysis.reasons.includes('breaks-tenpai') ||
        analysis.reasons.includes('dead-wait') ||
        analysis.reasons.includes('unscorable-tenpai');
      const sev =
        (critical ? 200 : 100) +
        Math.max(0, analysis.shantenDelta) * 50 +
        Math.max(0, analysis.ukeireDelta);
      if (sev > bestSeverityBound) bestSeverityBound = sev;
    }
  }

  if (byHand.size === 0) return null;

  const sortedHands = [...byHand.keys()].sort((a, b) => a - b);
  const trajectoryByHandNumber = new Map<number, HandTrajectorySummary>();
  let tpState: { turningPoint: MatchTurningPoint | null; worstSeverity: number } = {
    turningPoint: null,
    worstSeverity: Number.NEGATIVE_INFINITY,
  };

  for (const handNumber of sortedHands) {
    const bucket = byHand.get(handNumber)!;
    bucket.discards.sort((a, b) => a.seq - b.seq);
    bucket.claims.sort((a, b) => a.seq - b.seq);
    const trajectory = buildTrajectorySummaryFromDecisions(seat, bucket.discards, bucket.claims);
    trajectoryByHandNumber.set(handNumber, trajectory);
    tpState = selectTurningPointCandidate(handNumber, trajectory, tpState);
  }

  if (!tpState.turningPoint) return null;
  const winningHandNumber = tpState.turningPoint.handIndex;
  const trajectory = trajectoryByHandNumber.get(winningHandNumber);
  if (!trajectory) return null;

  return {
    turningPoint: tpState.turningPoint,
    handNumber: winningHandNumber,
    totalBlunders,
    trajectory,
  };
}

function extractWinFromFrame(
  curr: ReplayFrameLike,
  prev: ReplayFrameLike | null,
): {
  winner: Seat;
  from: Seat;
  tile: Tile;
  selfDraw: boolean;
  faan: number;
  breakdown: FaanBreakdown[];
} | null {
  for (const evt of curr.events) {
    if (evt.t === 'won') {
      return {
        winner: evt.seat,
        from: evt.from,
        tile: evt.tile,
        selfDraw: evt.selfDraw,
        faan: evt.faan,
        breakdown: evt.breakdown,
      };
    }
  }
  if (
    prev &&
    prev.state.phase !== 'resolved' &&
    curr.state.phase === 'resolved' &&
    curr.state.lastResult?.kind === 'win'
  ) {
    const res = curr.state.lastResult;
    return {
      winner: res.winner,
      from: res.from,
      tile: res.tile,
      selfDraw: res.selfDraw,
      faan: res.faan,
      breakdown: res.breakdown,
    };
  }
  return null;
}

function collectVisibleForSeat(state: GameState, seat: Seat): Tile[] {
  const out: Tile[] = [];
  for (const s of SEATS) {
    for (const d of state.discards[s]) out.push(d);
    for (const m of state.melds[s]) {
      if (m.kind === 'gang-concealed' && s !== seat) continue;
      for (const t of m.tiles) out.push(t);
    }
  }
  return out;
}

function computeTurningPointImportance(
  kind: 'discard-mistake' | 'claim-mistake' | 'tenpai-reached',
  summary: string,
  totalBlunders: number,
): number {
  if (kind === 'claim-mistake') {
    return summary.startsWith('Missed winning claim') ? 94 : 80;
  }
  if (kind === 'discard-mistake') {
    if (summary.startsWith('Broke tenpai') || summary.startsWith('Walked into dead wait')) {
      return 84;
    }
    return clampImportance(72 + Math.min(8, totalBlunders));
  }
  return 58;
}

export type DecisionFacts = Extract<MatchHighlightFacts, { kind: 'discard' | 'claim' }>;

/** The decision `moment.summary` is about, for a client that words it itself. */
export function momentFacts(
  { decisions, claimDecisions }: HandTrajectorySummary,
  moment: Pick<KeyMoment, 'seq' | 'kind'>,
): DecisionFacts {
  if (moment.kind === 'claim-mistake') {
    const { analysis } = claimDecisions.find((d) => d.seq === moment.seq)!;
    return {
      kind: 'claim',
      tile: analysis.discardedTile,
      chosen: analysis.actualClaim.kind,
      best: analysis.bestClaim.kind,
      missedWin: analysis.reasons.includes('missed-win'),
    };
  }
  const { analysis } = decisions.find((d) => d.seq === moment.seq)!;
  const { reasons } = analysis;
  return {
    kind: 'discard',
    tile: analysis.actualDiscard,
    best: analysis.bestScore.tile,
    mistake:
      moment.kind === 'tenpai-reached'
        ? 'none'
        : reasons.includes('breaks-tenpai')
          ? 'broke-tenpai'
          : reasons.includes('dead-wait')
            ? 'dead-wait'
            : reasons.includes('unscorable-tenpai')
              ? 'unscorable-tenpai'
              : 'slower',
    shantenLost: analysis.shantenDelta,
    liveWaits: analysis.actualScore.ukeire,
  };
}

/** How many of a winning hand's patterns a highlight names. */
const TOP_PATTERNS = 3;

function formatPatternSummary(breakdown: readonly FaanBreakdown[]): string {
  if (breakdown.length === 0) return 'Chicken hand';
  return breakdown
    .slice(0, TOP_PATTERNS)
    .map((b) => `${b.name} +${b.faan}`)
    .join(' · ');
}

function makeHighlightId(
  handNumber: number,
  kind: MatchHighlightKind,
  frameIndex: number,
  seat: Seat,
): string {
  return `h${handNumber}:${kind}:f${frameIndex}:s${seat}`;
}

function clampImportance(value: number): number {
  return Math.max(1, Math.min(100, Math.round(value)));
}
