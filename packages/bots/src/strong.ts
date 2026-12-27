import {
  type Action,
  assessOpponentThreats,
  type Claim,
  canScoredHu,
  createDangerEvaluationCache,
  type DangerContextInput,
  estimateOpponentThreatFromContext,
  evaluateTileDangerWithCache,
  faceKey,
  gradeTenpaiHand,
  type Meld,
  removeFirstFace,
  SEATS,
  type Seat,
  sameFace,
  seatWindFor,
  shanten,
  specialShapeOptionsFromRules,
  type TenpaiGrade,
  type TenpaiQualityGrade,
  type Tile,
  ukeire,
} from '@mahjong/game-logic';
import { claimOptions } from './claim-options.js';
import type { Bot, PlayerView } from './index.js';
import { distance } from './nearest.js';
import { dangerCtxFromView, dangers, detectFlushTell } from './opponents.js';
import { advances, bestDiscard, positionOf, prospects } from './outlook.js';
import { countFaces } from './plans.js';
import { type PublicPlayerView, publicViewOf, unseenCopies, visibleTilesFromView } from './view.js';

/**
 * How much better than passing the first claim has to be when a table asks for five faan: few open
 * hands get there, and opening gives up the closed ones.
 */
const OPENING = 1.15;

export type BotTurnAction = Extract<Action, { t: 'declareGangConcealed' | 'declareGangPromoted' }>;

/**
 * `strong`: plays for the points a hand can be expected to win.
 *
 * It only sees `PublicPlayerView`. `plansFor` lists the shapes that would reach the table's
 * minimum, and `outlook` weighs how often each can still be finished, from the live tiles, the
 * turns left and what the others throw, against what it pays. A discard also counts the chance
 * that somebody wins on it, and a claim has to beat passing. Kongs are declared when they bring no
 * legal win further away and are safe from being robbed.
 */
export const strongBot: Bot<'strong'> = {
  kind: 'strong',

  pickTurnAction(view: PlayerView): BotTurnAction | null {
    const pub = publicViewOf(view.state, view.seat);
    if (
      pub.phase !== 'turn' ||
      pub.turn !== pub.seat ||
      !pub.hasDrawn ||
      !pub.drewThisTurn ||
      pub.deadWallRemaining <= 0
    ) {
      return null;
    }

    // Fast O(14) pre-check: skip shanten, tenpai grading, and opponent threat estimation
    // on the ~97% of turns with neither a concealed quad nor a promotable peng.
    const counts = new Map<number, Tile[]>();
    for (const t of pub.hand) {
      const k = faceKey(t);
      const list = counts.get(k);
      if (list) list.push(t);
      else counts.set(k, [t]);
    }
    const concealedCandidates: Tile[][] = [];
    for (const tiles of counts.values()) {
      if (tiles.length >= 4) concealedCandidates.push(tiles);
    }
    const promotedCandidates: { meld: Meld; inHand: Tile }[] = [];
    for (const meld of pub.melds[pub.seat]) {
      if (meld.kind !== 'peng') continue;
      const face = meld.tiles[0];
      if (!face) continue;
      const inHand = counts.get(faceKey(face))?.[0];
      if (inHand) promotedCandidates.push({ meld, inHand });
    }
    if (concealedCandidates.length === 0 && promotedCandidates.length === 0) {
      return null;
    }

    const special = specialShapeOptionsFromRules(pub.rules);
    const exposed = pub.melds[pub.seat].length;
    const baseShanten = shanten({ hand: pub.hand, exposedMelds: exposed, ...special });
    const haiteiWindow = pub.wallRemaining <= 4;
    const visible =
      concealedCandidates.length > 0 && baseShanten !== 0 ? visibleTilesFromView(pub) : [];
    const externalVisible = baseShanten === 0 ? externalVisibleTilesFromView(pub) : [];
    const seatWind = seatWindFor(pub.dealer, pub.seat);
    const preTenpai =
      baseShanten === 0 ? bestPreKongTenpaiGrade(pub, special, externalVisible, seatWind) : null;

    // 1. Concealed gang (4 of a kind in hand) — preserves 門前清, grants free dead-wall draw.
    // Decline if it worsens shanten, breaks a scorable tenpai into a dead/collapsed wait,
    // or leaves 0 live ukeire.
    for (const tiles of concealedCandidates) {
      const candidate = tiles[0]!;
      const remaining = pub.hand.filter((t) => !sameFace(t, candidate));
      // After concealed gang, we hold 13 - 3*(exposed+1) tiles before drawing the replacement.
      const shAfter = shanten({ hand: remaining, exposedMelds: exposed + 1, ...special });
      if (shAfter > baseShanten) continue;

      const meldsAfter: Meld[] = [...pub.melds[pub.seat], { kind: 'gang-concealed', tiles }];
      if (losesLegalWin(pub, remaining, meldsAfter)) continue;

      if (baseShanten === 0) {
        const postGrade =
          shAfter === 0
            ? gradeTenpaiHand({
                concealed: remaining,
                melds: meldsAfter,
                rules: pub.rules,
                visible: externalVisible,
                seatWind,
                prevailingWind: pub.prevailingWind,
              })
            : null;
        if (
          !preservesTenpaiQuality(preTenpai, shAfter, postGrade, pub.rules.faanMin, haiteiWindow)
        ) {
          continue;
        }
      } else if (ukeire({ hand: remaining, exposedMelds: exposed + 1, ...special, visible }) <= 0) {
        continue;
      }

      return { t: 'declareGangConcealed', seat: pub.seat, tile: candidate };
    }

    if (promotedCandidates.length === 0) return null;

    // 2. Promoted gang (4th copy matching an existing peng) — preserve shanten/tenpai quality
    // and guard against gifting a 搶槓 (robbing-the-kong) win to elevated/critical opponents
    // unless `wallRemaining <= 4` or the promoted tile is safe genbutsu.
    const dangerCtx = dangerCtxFromView(pub);
    const threats = assessOpponentThreats(dangerCtx);
    const genbutsuBySeat = new Map<Seat, ReadonlySet<number>>();
    for (const t of threats) genbutsuBySeat.set(t.seat, t.genbutsu);
    const activeThreatEstimates = threats
      .map((t) =>
        estimateOpponentThreatFromContext(
          dangerCtx,
          t.seat,
          pub.phase,
          detectFlushTell(pub, t.seat)?.suit ?? null,
        ),
      )
      .filter((est) => est.pressureLevel === 'elevated' || est.pressureLevel === 'critical');

    for (const { meld, inHand } of promotedCandidates) {
      const remaining = removeFirstFace(pub.hand, inHand);
      const shAfter = shanten({ hand: remaining, exposedMelds: exposed, ...special });
      // Promoting must never worsen shanten (e.g. breaking a tenpai or sequence that uses `inHand`).
      if (shAfter > baseShanten) continue;

      const promotedMeld: Meld = {
        kind: 'gang-promoted',
        tiles: [...meld.tiles, inHand],
        ...(meld.from !== undefined ? { from: meld.from } : {}),
      };
      const meldsAfter = pub.melds[pub.seat].map((m) => (m === meld ? promotedMeld : m));
      if (losesLegalWin(pub, remaining, meldsAfter)) continue;

      if (baseShanten === 0) {
        const postGrade =
          shAfter === 0
            ? gradeTenpaiHand({
                concealed: remaining,
                melds: meldsAfter,
                rules: pub.rules,
                visible: externalVisible,
                seatWind,
                prevailingWind: pub.prevailingWind,
              })
            : null;
        if (
          !preservesTenpaiQuality(preTenpai, shAfter, postGrade, pub.rules.faanMin, haiteiWindow)
        ) {
          continue;
        }
      }

      if (!haiteiWindow && activeThreatEstimates.length > 0) {
        const k = faceKey(inHand);
        const nonGenbutsuOpps = activeThreatEstimates.filter(
          (est) => !genbutsuBySeat.get(est.seat)?.has(k),
        );
        if (nonGenbutsuOpps.length > 0) {
          // Evaluate robbing-the-kong danger excluding our own 3-tile peng so suited sequence
          // waits (e.g. opponent holding 4p-6p or 3p-4p waiting on 5p) are scored accurately.
          const robCtx: DangerContextInput = {
            ...dangerCtx,
            melds: {
              ...dangerCtx.melds,
              [pub.seat]: pub.melds[pub.seat].filter((m) => m !== meld),
            },
          };
          const robCache = createDangerEvaluationCache(robCtx);
          const robAssessment = evaluateTileDangerWithCache(inHand, robCtx, robCache);

          if (inHand.kind === 'suit') {
            const matchesFlushThreat = nonGenbutsuOpps.some(
              (opp) => opp.suspectedFlushSuit === inHand.suit,
            );
            const criticalSuitThreat = nonGenbutsuOpps.some(
              (opp) =>
                opp.pressureLevel === 'critical' &&
                (opp.suspectedFlushSuit === null || opp.suspectedFlushSuit === inHand.suit),
            );
            if (
              matchesFlushThreat ||
              robAssessment.danger >= 2 ||
              (criticalSuitThreat && robAssessment.danger >= 1)
            ) {
              continue;
            }
          } else if (
            pub.rules.allowThirteenOrphans &&
            nonGenbutsuOpps.some(
              (opp) => opp.pressureLevel === 'critical' && opp.exposedMelds === 0,
            ) &&
            robAssessment.danger >= 2
          ) {
            continue;
          }
        }
      }

      return { t: 'declareGangPromoted', seat: pub.seat, tile: inHand };
    }

    return null;
  },

  pickDiscard(view: PlayerView): Tile {
    const pub = publicViewOf(view.state, view.seat);
    const pos = positionOf(pub, 3);
    const { face } = bestDiscard(
      countFaces(pub.hand),
      pub.melds[pub.seat],
      pos,
      dangers(pub, pos.live),
    );
    return pub.hand.find((t) => faceKey(t) === face)!;
  },

  pickClaim(view: PlayerView): Claim {
    const { state, seat } = view;
    if (!state.lastDiscard) return { kind: 'pass' };
    const { tile, from } = state.lastDiscard;
    if (canScoredHu(state, seat, tile)) return { kind: 'hu' };
    const options = claimOptions(state, seat);
    if (options.length === 0) return { kind: 'pass' };

    const pub = publicViewOf(state, seat);
    const hand = countFaces(pub.hand);
    const passing = positionOf(pub, ((seat - from + 4) % 4) - 1);
    const pos = positionOf(pub, 3);
    const danger = dangers(pub, pos.live);
    let best: Claim = { kind: 'pass' };
    let bestValue = prospects(hand, pub.melds[seat], passing).value;
    if (pub.rules.faanMin >= 5 && pub.melds[seat].length === 0) bestValue *= OPENING;
    for (const { claim, melds, rest } of options) {
      let value: number;
      if (claim.kind === 'gang') {
        // The replacement tile comes before any discard, so it counts as one more draw.
        ({ value } = prospects(rest, melds, { ...pos, turns: pos.turns + 1 }));
      } else {
        // The hand ends with the last discard, so a set made from it can no longer win.
        if (pub.wallRemaining === 0) continue;
        const after = bestDiscard(rest, melds, pos, danger);
        if (!advances(after, hand, pub.melds[seat], pos)) continue;
        ({ value } = after);
      }
      if (value <= bestValue) continue;
      best = claim;
      bestValue = value;
    }
    return best;
  },
};

/** Whether a kong that leaves `rest` and `melds` moves the hand away from a win worth the minimum. */
function losesLegalWin(
  pub: PublicPlayerView,
  rest: readonly Tile[],
  melds: readonly Meld[],
): boolean {
  const live = unseenCopies(pub);
  const now = distance(pub, live, countFaces(pub.hand), pub.melds[pub.seat]);
  return distance(pub, live, countFaces(rest), melds).missing > now.missing;
}

function externalVisibleTilesFromView(pub: PublicPlayerView): Tile[] {
  const out: Tile[] = [];
  for (const s of SEATS) {
    for (const d of pub.discards[s]) out.push(d);
    if (s === pub.seat) continue;
    for (const m of pub.melds[s]) {
      for (const t of m.tiles) out.push(t);
    }
  }
  return out;
}

function bestPreKongTenpaiGrade(
  pub: PublicPlayerView,
  special: ReturnType<typeof specialShapeOptionsFromRules>,
  externalVisible: readonly Tile[],
  seatWind: ReturnType<typeof seatWindFor>,
): TenpaiQualityGrade | null {
  const seen = new Set<number>();
  const exposed = pub.melds[pub.seat].length;
  let bestGrade: TenpaiQualityGrade | null = null;
  let bestRank = Number.NEGATIVE_INFINITY;

  for (const t of pub.hand) {
    const k = faceKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    const after = removeFirstFace(pub.hand, t);
    if (shanten({ hand: after, exposedMelds: exposed, ...special }) !== 0) continue;
    const grade = gradeTenpaiHand({
      concealed: after,
      melds: pub.melds[pub.seat],
      rules: pub.rules,
      visible: [...externalVisible, t],
      seatWind,
      prevailingWind: pub.prevailingWind,
    });
    if (!grade) continue;
    const rank =
      tenpaiGradeUtilityBonus(grade.grade) * 10 +
      grade.scorableLiveCopies * 2 +
      Math.min(grade.maxFaan, 13);
    if (rank > bestRank) {
      bestRank = rank;
      bestGrade = grade;
    }
  }
  return bestGrade;
}

function preservesTenpaiQuality(
  preTenpai: TenpaiQualityGrade | null,
  postShanten: number,
  postGrade: TenpaiQualityGrade | null,
  faanMin: number,
  haiteiWindow: boolean,
): boolean {
  if (!preTenpai || preTenpai.grade === 'dead') {
    return true;
  }
  // Never break an existing live scorable tenpai into 1+-shanten or a dead wait.
  if (postShanten > 0 || !postGrade || isTrappedTenpai(postGrade, faanMin, haiteiWindow)) {
    return false;
  }
  // Also decline collapsing an elite/strong wide wait down into a narrow weak wait.
  if (
    (preTenpai.grade === 'elite' || preTenpai.grade === 'strong') &&
    postGrade.grade === 'weak' &&
    postGrade.scorableLiveCopies + 3 <= preTenpai.scorableLiveCopies
  ) {
    return false;
  }
  return true;
}

function isTrappedTenpai(
  grade: TenpaiQualityGrade | null,
  faanMin: number,
  haiteiWindow: boolean,
): boolean {
  if (!grade) return false;
  if (grade.grade !== 'dead') return false;
  // In the final rotation (wall <= 4), a live tenpai 1 faan shy of faanMin can still
  // win via +1 海底撈月 / 河底撈魚 on the last tile.
  if (
    haiteiWindow &&
    grade.totalLiveCopies > 0 &&
    grade.reasons.includes('below-faan-min') &&
    grade.maxFaan + 1 >= faanMin
  ) {
    return false;
  }
  return true;
}

function tenpaiGradeUtilityBonus(grade: TenpaiGrade): number {
  switch (grade) {
    case 'elite':
      return 5.0;
    case 'strong':
      return 2.5;
    case 'playable':
      return 0.8;
    case 'weak':
      return -1.5;
    case 'dead':
      return -20.0;
  }
}
