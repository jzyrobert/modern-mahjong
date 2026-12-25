import {
  type HandTrajectorySummary,
  type KeyMoment,
  type ReplayFrameLike,
  analyzeMatchFrames,
} from './analysis.js';
import {
  createDangerEvaluationCache,
  dangerContextFromState,
  evaluateTileDangerWithCache,
  summarizeFrameDanger,
} from './danger.js';
import { ukeire } from './heuristic.js';
import { claimAnswerBetween, recordedSeats } from './replay-frames.js';
import { shanten, specialShapeOptionsFromRules } from './shanten.js';
import {
  type Claim,
  type FaanBreakdown,
  type GameState,
  HK_LIMIT_FAAN,
  SEATS,
  type Seat,
  faanCapOf,
} from './state.js';
import { type Tile, faceKey, sameFace, tileLabel } from './tiles.js';

export type MatchHighlightKind =
  | 'big-hand'
  | 'clutch-win'
  | 'tenpai-race'
  | 'turning-point'
  | 'bold-fold';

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
}

interface IndexedFrame {
  frameIndex: number;
  frame: ReplayFrameLike;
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

  const handSlices = splitIndexedFramesByHand(frames);
  if (handSlices.length === 0) return [];

  const seqToFrameIndex = new Map<number, number>();
  for (let i = 0; i < frames.length; i++) {
    seqToFrameIndex.set(frames[i]!.seq, i);
  }

  const rawHighlights: MatchHighlight[] = [];

  for (let hIdx = 0; hIdx < handSlices.length; hIdx++) {
    const handNumber = hIdx + 1;
    const slice = handSlices[hIdx]!;
    const recorded = recordedSeats(slice.map(({ frame }) => frame));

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

    for (let i = 0; i < slice.length; i++) {
      const { frameIndex, frame: curr } = slice[i]!;
      const prev = i > 0 ? slice[i - 1]!.frame : null;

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
            const inTenpai = needsRecompute
              ? shanten({ hand, exposedMelds: exposed, ...special }) === 0
              : cached.inTenpai;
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
            const dangerSummary = summarizeFrameDanger(prev.state, actor);
            const topThreat = (dangerSummary.opponentThreats ?? []).find(
              (opp) => opp.pressureLevel === 'elevated' || opp.pressureLevel === 'critical',
            );
            if (topThreat) {
              const ctx = dangerContextFromState(prev.state, actor);
              const cache = createDangerEvaluationCache(ctx);
              const thrown = evaluateTileDangerWithCache(discarded.tile, ctx, cache);

              let maxHeldTile: Tile | null = null;
              let maxHeldDanger = 0;
              let maxHeldTier = 0;
              const seenFaces = new Set<number>();
              for (const t of prev.state.hands[actor]) {
                const k = faceKey(t);
                if (seenFaces.has(k)) continue;
                seenFaces.add(k);
                const assessed = evaluateTileDangerWithCache(t, ctx, cache);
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
        detail: `${seatList} simultaneously in tenpai (${bestTenpaiRace.totalLiveWaits} combined live winning tiles).`,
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

  // 4. Turning Point(s) via `analyzeMatchFrames`.
  //    In strict fog-of-war mode (`povSeat !== undefined`), only analyze `povSeat`.
  //    Pre-filter each hand to candidate turning-point transitions (tenpai transitions,
  //    worst shanten-worsening discards, and claim windows) so `analyzeMatchFrames`
  //    finds the exact match turning point in a few milliseconds across all 4 seats.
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
    const candidateResult = buildTurningPointCandidateStream(handSlices, seat);
    if (candidateResult.frames.length < 2) continue;

    const summary = analyzeMatchFrames(candidateResult.frames, seat);
    const tp = summary.biggestTurningPoint;
    if (!tp) continue;
    const isMistake = tp.kind === 'discard-mistake' || tp.kind === 'claim-mistake';
    if (!isMistake && povSeat === undefined) continue;

    const frameIndex = seqToFrameIndex.get(tp.seq) ?? 0;
    const handNumber = candidateResult.handNumberBySlice[tp.handIndex] ?? tp.handIndex + 1;
    const importance = computeTurningPointImportance(tp.kind, tp.summary, summary.totalBlunders);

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
        facts: momentFacts(summary.hands.find((h) => h.handIndex === tp.handIndex)!.trajectory, tp),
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

/**
 * Build a compact, fog-of-war-safe frame stream for `analyzeMatchFrames(frames, seat)`
 * containing only candidate turning-point transitions (tenpai transitions, worst
 * shanten-worsening discards, and claim windows) separated by hand boundaries.
 * Wall tile contents are replaced with a neutral placeholder (preserving `wall.length === 0`
 * vs `> 0` for `海底撈月`) so hidden wall tiles are never inspected and 4-seat review stays fast.
 */
function buildTurningPointCandidateStream(
  handSlices: readonly (readonly IndexedFrame[])[],
  seat: Seat,
): { frames: ReplayFrameLike[]; handNumberBySlice: number[] } {
  interface CandidatePair {
    handNumber: number;
    prev: ReplayFrameLike;
    curr: ReplayFrameLike;
  }

  const allDiscards: (CandidatePair & { priority: number })[] = [];
  const allClaims: CandidatePair[] = [];

  for (let hIdx = 0; hIdx < handSlices.length; hIdx++) {
    const handNumber = hIdx + 1;
    const slice = handSlices[hIdx]!;
    if (!recordedSeats(slice.map(({ frame }) => frame)).includes(seat)) continue;

    for (let i = 1; i < slice.length; i++) {
      const prev = slice[i - 1]!.frame;
      const curr = slice[i]!.frame;

      if (prev.state.phase === 'turn' && prev.state.turn === seat && prev.state.hasDrawn) {
        const discarded = curr.events.find((e) => e.t === 'discarded' && e.seat === seat);
        if (
          discarded &&
          discarded.t === 'discarded' &&
          prev.state.hands[seat].some((t) => sameFace(t, discarded.tile))
        ) {
          const special = specialShapeOptionsFromRules(prev.state.rules);
          const exposed = prev.state.melds[seat].length;
          const beforeSh = shanten({
            hand: prev.state.hands[seat],
            exposedMelds: exposed,
            ...special,
          });
          const afterSh = shanten({
            hand: curr.state.hands[seat],
            exposedMelds: exposed,
            ...special,
          });
          if (afterSh > beforeSh || beforeSh === 0) {
            // Prioritize tenpai breaks first, then largest shanten regressions, then tenpai entries.
            const delta = Math.max(0, afterSh - beforeSh);
            const priority =
              beforeSh === 0 && afterSh > 0 ? 100 + delta * 20 : delta > 0 ? 50 + delta * 20 : 10;
            allDiscards.push({ handNumber, priority, prev, curr });
          }
        }
      } else if (claimAnswerBetween(prev, curr, seat)) {
        allClaims.push({ handNumber, prev, curr });
      }
    }
  }

  // Keep the top discard transitions across the match + every answered claim window
  // so `analyzeMatchFrames` finds the exact match turning point in a few milliseconds.
  allDiscards.sort((a, b) => b.priority - a.priority || a.curr.seq - b.curr.seq);
  const selected = [...allDiscards.slice(0, 3), ...allClaims];
  if (selected.length === 0) {
    return { frames: [], handNumberBySlice: [] };
  }

  // Group selected transitions back by handNumber in chronological order.
  const byHand = new Map<number, CandidatePair[]>();
  for (const pair of selected) {
    const bucket = byHand.get(pair.handNumber);
    if (bucket) bucket.push(pair);
    else byHand.set(pair.handNumber, [pair]);
  }

  const out: ReplayFrameLike[] = [];
  const handNumberBySlice: number[] = [];
  const sortedHands = [...byHand.keys()].sort((a, b) => a - b);

  for (const handNumber of sortedHands) {
    const pairs = byHand.get(handNumber)!;
    pairs.sort((a, b) => a.curr.seq - b.curr.seq);
    handNumberBySlice.push(handNumber);
    for (let j = 0; j < pairs.length; j++) {
      const pair = pairs[j]!;
      const prevFrame = stripHiddenWallForAnalysis(pair.prev, j === 0 && out.length > 0);
      const currFrame = stripHiddenWallForAnalysis(pair.curr, false);
      out.push(prevFrame, currFrame);
    }
  }

  return { frames: out, handNumberBySlice };
}

function stripHiddenWallForAnalysis(frame: ReplayFrameLike, markNewHand: boolean): ReplayFrameLike {
  // When `faanMin === 0`, `analyzeDiscardDecision` never invokes `scoreHand`, so an empty
  // wall skips the unused `extractHandOpeningEfficiency` simulation completely.
  // Under `faanMin > 0`, preserve non-empty wall with a single neutral sentinel so `海底撈月`
  // never fires spuriously while keeping hidden wall faces 100% opaque.
  const { wall, deadWall, rules, seed } = frame.state;
  return {
    ...frame,
    state: {
      ...frame.state,
      wall: wall.length > 0 && rules.faanMin > 0 ? [NEUTRAL_WALL_SENTINEL] : [],
      deadWall: deadWall.map(() => NEUTRAL_WALL_SENTINEL),
    },
    events: markNewHand ? [{ t: 'handStarted', seed }, ...frame.events] : frame.events,
  };
}

const NEUTRAL_WALL_SENTINEL: Tile = { kind: 'suit', suit: 'man', rank: 1, copy: 0 };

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

function splitIndexedFramesByHand(frames: readonly ReplayFrameLike[]): IndexedFrame[][] {
  const hands: IndexedFrame[][] = [];
  let current: IndexedFrame[] = [];

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]!;
    const prev = i > 0 ? frames[i - 1]! : null;
    if (frame.state.phase === 'waiting') {
      if (current.length > 0) {
        hands.push(current);
        current = [];
      }
      continue;
    }

    const startsNewHand =
      current.length > 0 &&
      prev !== null &&
      (frame.events.some((e) => e.t === 'handStarted') ||
        (prev.state.phase === 'resolved' && frame.state.phase !== 'resolved') ||
        (frame.state.seed !== prev.state.seed &&
          frame.state.discardOrder.length < prev.state.discardOrder.length));

    if (startsNewHand) {
      hands.push(current);
      current = [{ frameIndex: i, frame }];
    } else {
      current.push({ frameIndex: i, frame });
    }
  }

  if (current.length > 0) {
    hands.push(current);
  }
  return hands;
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
