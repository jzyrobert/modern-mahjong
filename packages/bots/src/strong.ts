import {
  type Action,
  type Claim,
  type DangerContextInput,
  type Meld,
  SEATS,
  type Seat,
  type Suit,
  type TenpaiGrade,
  type TenpaiQualityGrade,
  type Tile,
  type WaitShapeKind,
  assessOpponentThreats,
  canChi,
  canScoredHu,
  chiOptions,
  createDangerEvaluationCache,
  estimateOpponentThreatFromContext,
  evaluateTileDangerWithCache,
  faanCapOf,
  faceKey,
  gradeTenpaiHand,
  isTerminalOrHonor,
  isYakuhaiFace,
  legalClaimsFor,
  mulberry32,
  removeFirstFace,
  sameFace,
  seatWindFor,
  sevenPairsShanten,
  shanten,
  specialShapeOptionsFromRules,
  thirteenOrphansShanten,
  ukeire,
} from '@mahjong/game-logic';
import type { Bot, PlayerView } from './index.js';
import { type PublicPlayerView, publicViewOf, visibleTilesFromView } from './view.js';

export type BotTurnAction = Extract<Action, { t: 'declareGangConcealed' | 'declareGangPromoted' }>;

/**
 * `strong`: advanced deterministic bot tier with:
 *   - Fog-of-war reasoning strictly through `PublicPlayerView`
 *   - `faanMin` & yaku targeting (flush, all-triplets, yakuhai, seven-pairs, concealed)
 *   - Live-copy `ukeire` weighting + 4-copy dead-tenpai avoidance
 *   - Opponent threat reading & defensive push/fold danger scoring (genbutsu, flush tells, wall pressure)
 *   - Smart concealed/promoted kong declarations (`pickTurnAction`) + EV-aware claims
 */
export const strongBot: Bot<'strong'> = {
  kind: 'strong',

  pickTurnAction(view: PlayerView): BotTurnAction | null {
    const pub = publicViewOf(view.state, view.seat);
    if (
      pub.phase !== 'turn' ||
      pub.turn !== pub.seat ||
      !pub.hasDrawn ||
      pub.deadWallRemaining <= 0
    ) {
      return null;
    }

    const special = specialShapeOptionsFromRules(pub.rules);
    const exposed = pub.melds[pub.seat].length;
    const baseShanten = shanten({ hand: pub.hand, exposedMelds: exposed, ...special });
    const haiteiWindow = pub.wallRemaining <= 4;
    const visible = visibleTilesFromView(pub);
    const externalVisible = baseShanten === 0 ? externalVisibleTilesFromView(pub) : [];
    const seatWind = seatWindFor(pub.dealer, pub.seat);
    const preTenpai =
      baseShanten === 0 ? bestPreKongTenpaiGrade(pub, special, externalVisible, seatWind) : null;

    // 1. Concealed gang (4 of a kind in hand) — preserves 門前清, grants free dead-wall draw.
    // Decline if it worsens shanten, breaks a scorable tenpai into a dead/collapsed wait,
    // or leaves 0 live ukeire.
    const counts = new Map<number, Tile[]>();
    for (const t of pub.hand) {
      const k = faceKey(t);
      const list = counts.get(k);
      if (list) list.push(t);
      else counts.set(k, [t]);
    }
    for (const tiles of counts.values()) {
      if (tiles.length < 4) continue;
      const candidate = tiles[0]!;
      const remaining = pub.hand.filter((t) => !sameFace(t, candidate));
      // After concealed gang, we hold 13 - 3*(exposed+1) tiles before drawing the replacement.
      const shAfter = shanten({ hand: remaining, exposedMelds: exposed + 1, ...special });
      if (shAfter > baseShanten) continue;

      if (baseShanten === 0) {
        const meldsAfter: Meld[] = [
          ...pub.melds[pub.seat],
          { kind: 'gang-concealed', tiles: tiles.slice(0, 4) },
        ];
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

    // 2. Promoted gang (4th copy matching an existing peng) — preserve shanten/tenpai quality
    // and guard against gifting a 搶槓 (robbing-the-kong) win to elevated/critical opponents
    // unless `wallRemaining <= 4` or the promoted tile is safe genbutsu.
    const dangerCtx = dangerCtxFromView(pub);
    const threats = assessOpponentThreats(dangerCtx);
    const genbutsuBySeat = new Map<Seat, ReadonlySet<number>>();
    for (const t of threats) genbutsuBySeat.set(t.seat, t.genbutsu);
    const activeThreatEstimates = threats
      .map((t) => estimateOpponentThreatFromContext(dangerCtx, t.seat, pub.phase, t.flushSuit))
      .filter((est) => est.pressureLevel === 'elevated' || est.pressureLevel === 'critical');

    for (const meld of pub.melds[pub.seat]) {
      if (meld.kind !== 'peng') continue;
      const face = meld.tiles[0];
      if (!face) continue;
      const inHand = pub.hand.find((t) => sameFace(t, face));
      if (!inHand) continue;

      const remaining = removeFirstFace(pub.hand, inHand);
      const shAfter = shanten({ hand: remaining, exposedMelds: exposed, ...special });
      // Promoting must never worsen shanten (e.g. breaking a tenpai or sequence that uses `inHand`).
      if (shAfter > baseShanten) continue;

      if (baseShanten === 0) {
        const promotedMeld: Meld = {
          kind: 'gang-promoted',
          tiles: [...meld.tiles, inHand],
          ...(meld.from !== undefined ? { from: meld.from } : {}),
        };
        const meldsAfter = pub.melds[pub.seat].map((m) => (m === meld ? promotedMeld : m));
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
    const hand = pub.hand;
    if (hand.length <= 1) return hand[0]!;

    const exposed = pub.melds[pub.seat].length;
    const special = specialShapeOptionsFromRules(pub.rules);
    const visible = visibleTilesFromView(pub);
    const dangerCtx = dangerCtxFromView(pub);
    const dangerCache = createDangerEvaluationCache(dangerCtx);
    const maxThreat = Math.max(0, ...dangerCache.threats.map((t) => t.level));
    const threatEstimates = dangerCache.threats.map((t) =>
      estimateOpponentThreatFromContext(dangerCtx, t.seat, pub.phase, t.flushSuit),
    );
    const criticalThreats = threatEstimates.filter((t) => t.pressureLevel === 'critical');
    const hasCriticalThreat = criticalThreats.length > 0;
    const criticalFlushSuits = new Set<Suit>();
    for (const ct of criticalThreats) {
      if (ct.suspectedFlushSuit !== null) criticalFlushSuits.add(ct.suspectedFlushSuit);
    }

    interface Candidate {
      tile: Tile;
      remaining: Tile[];
      shanten: number;
      ukeire: number;
      tenpaiGrade: TenpaiQualityGrade | null;
      yakuScore: number;
      danger: number;
      tieBreak: number;
    }

    const seen = new Set<number>();
    const candidates: Candidate[] = [];
    let minShanten = Number.POSITIVE_INFINITY;

    for (const tile of hand) {
      const k = faceKey(tile);
      if (seen.has(k)) continue;
      seen.add(k);
      const remaining = removeFirstFace(hand, tile);
      const sh = shanten({ hand: remaining, exposedMelds: exposed, ...special });
      if (sh < minShanten) minShanten = sh;
      candidates.push({
        tile,
        remaining,
        shanten: sh,
        ukeire: 0,
        tenpaiGrade: null,
        yakuScore: yakuPotential(remaining, pub),
        danger: evaluateTileDangerWithCache(tile, dangerCtx, dangerCache).rawDanger,
        tieBreak: deterministicTieBreak(pub, tile),
      });
    }

    const haiteiWindow = pub.wallRemaining <= 4;
    const externalVisible = minShanten === 0 ? externalVisibleTilesFromView(pub) : [];
    const seatWind = seatWindFor(pub.dealer, pub.seat);

    // Compute live-copy ukeire (and tenpai quality grade when minShanten === 0)
    // for `minShanten` candidates first.
    let allMinDead = true;
    let bestMinYaku = Number.NEGATIVE_INFINITY;
    for (const c of candidates) {
      if (c.shanten === minShanten) {
        c.ukeire = ukeire({ hand: c.remaining, exposedMelds: exposed, ...special, visible });
        if (c.shanten === 0) {
          c.tenpaiGrade = gradeTenpaiHand({
            concealed: c.remaining,
            melds: pub.melds[pub.seat],
            rules: pub.rules,
            visible: [...externalVisible, c.tile],
            seatWind,
            prevailingWind: pub.prevailingWind,
          });
          if (!isTrappedTenpai(c.tenpaiGrade, pub.rules.faanMin, haiteiWindow)) {
            allMinDead = false;
          }
        } else if (c.ukeire > 0) {
          allMinDead = false;
        }
        if (c.yakuScore > bestMinYaku) bestMinYaku = c.yakuScore;
      }
    }

    // Determine tactical stance:
    // - FOLD: strong opponent threat + late wall + we are far from tenpai (>= 2-shanten)
    // - PUSH: tenpai (with live scorable wait) or early/safe table
    // - BALANCED: moderate threat or 1-shanten
    const isExponential = pub.rules.payoutMode === 'hk-exponential';
    const soloLiability = pub.rules.discarderPaysAll !== false;
    const cap = faanCapOf(pub.rules);
    const capRiskScale = cap === null ? 1.35 : Math.min(1.4, 0.7 + cap * 0.06);
    const expDangerMult = isExponential
      ? soloLiability
        ? 1.25 * capRiskScale
        : 1.1 * capRiskScale
      : 1.0;

    const lateWall = pub.wallRemaining <= 24;
    const veryLateWall = pub.wallRemaining <= 12;
    const endgameWall = pub.wallRemaining <= 8;
    const foldThreshold = isExponential ? 1.55 : 1.8;
    // In the final 8 wall tiles (<=2 draws per seat), or against a critical-pressure
    // opponent inside the last 32 tiles, a >=2-shanten hand folds defensively.
    const folding =
      minShanten >= 2 &&
      ((maxThreat >= foldThreshold && lateWall) ||
        endgameWall ||
        (hasCriticalThreat && pub.wallRemaining <= 32));
    const pushing = minShanten === 0 && !allMinDead;
    const faanWeight = pub.rules.faanMin >= 5 ? 2.4 : pub.rules.faanMin >= 3 ? 1.6 : 0.6;
    const expYakuBoost = isExponential && pushing ? 1.15 : 1.0;

    // Only compute `ukeire` for `minShanten + 1` candidates when they can
    // actually beat a `minShanten` discard (folding, all minShanten waits are
    // dead/unscorable, or stepping back improves yaku potential).
    for (const c of candidates) {
      if (
        c.shanten === minShanten + 1 &&
        (folding || allMinDead || c.yakuScore > bestMinYaku + 0.01)
      ) {
        c.ukeire = ukeire({ hand: c.remaining, exposedMelds: exposed, ...special, visible });
      }
    }

    let best = candidates[0]!;
    let bestUtility = Number.NEGATIVE_INFINITY;

    for (const c of candidates) {
      const deadTenpaiTrap =
        c.shanten === 0 && isTrappedTenpai(c.tenpaiGrade, pub.rules.faanMin, haiteiWindow);
      const isDeadWait = (c.shanten >= 0 && c.ukeire === 0) || deadTenpaiTrap;
      const feedsCriticalFlush =
        c.tile.kind === 'suit' && criticalFlushSuits.has(c.tile.suit) && c.danger > 0;
      let utility: number;

      if (folding) {
        // Minimize deal-in danger first, heavily penalizing any live tile in a critical flush suit.
        const criticalFlushPenalty = feedsCriticalFlush ? 45 * expDangerMult : 0;
        utility =
          -c.danger * 6.0 * expDangerMult -
          criticalFlushPenalty -
          c.shanten * 12.0 +
          c.ukeire * 0.4 +
          c.yakuScore * 0.5;
      } else {
        // Offensive efficiency: shanten dominates, with live ukeire + tenpai quality + yaku + danger.
        const shantenPenalty = isDeadWait ? (c.shanten + 2.5) * 32 : c.shanten * 32;
        const effectiveUkeire =
          c.shanten === 0 && c.tenpaiGrade && !deadTenpaiTrap
            ? c.tenpaiGrade.scorableLiveCopies > 0
              ? c.tenpaiGrade.scorableLiveCopies
              : c.tenpaiGrade.totalLiveCopies
            : c.ukeire;
        const ukeireBonus = Math.min(effectiveUkeire, 28) * 1.45;
        const yakuBonus = c.yakuScore * faanWeight * 3.5 * expYakuBoost;
        // Tenpai quality bonus from `gradeTenpaiHand`: favors elite/strong live scorable waits
        // over weak/narrow waits and breaks equal-ukeire ties via wait shape & faan upside.
        let tenpaiQualityBonus = 0;
        if (c.shanten === 0 && c.tenpaiGrade && !deadTenpaiTrap) {
          tenpaiQualityBonus = tenpaiGradeUtilityBonus(c.tenpaiGrade.grade);
          if (c.tenpaiGrade.waitShape) {
            tenpaiQualityBonus += waitShapeUtilityBonus(c.tenpaiGrade.waitShape.kind);
          }
          tenpaiQualityBonus += Math.min(c.tenpaiGrade.maxFaan, 13) * faanWeight * 0.65;
        }
        // Late-wall safe tenpai retention (keishiki-tenpai): when <= 12 tiles remain,
        // prefer safe tenpai discards over risky live-middle discards while holding tenpai.
        const keishikiBonus =
          veryLateWall && c.shanten === 0 && !deadTenpaiTrap && c.danger <= 2.0 ? 6.0 : 0;
        // Final-cycle 海底撈月 / 河底撈魚 (+1 faan on last tile) awareness: hold live
        // tenpai during the last rotation (wall <= 4) so the +1 last-tile faan can unlock wins.
        const haiteiBonus =
          haiteiWindow && c.shanten === 0 && c.ukeire > 0 && pub.rules.faanMin >= 1 ? 8.0 : 0;
        const baseDangerWeight =
          veryLateWall && pushing ? 0.65 : pushing ? 0.15 : maxThreat >= 1.5 ? 0.85 : 0.35;
        const criticalFlushPenalty = feedsCriticalFlush && !pushing ? 18 * expDangerMult : 0;
        utility =
          -shantenPenalty +
          ukeireBonus +
          yakuBonus +
          tenpaiQualityBonus +
          keishikiBonus +
          haiteiBonus -
          criticalFlushPenalty -
          c.danger * baseDangerWeight * expDangerMult;
      }
      utility += c.tieBreak * 0.001;

      if (utility > bestUtility) {
        bestUtility = utility;
        best = c;
      }
    }

    return best.tile;
  },

  pickClaim(view: PlayerView): Claim {
    const { state, seat } = view;
    if (!state.lastDiscard) return { kind: 'pass' };
    if (canScoredHu(state, seat, state.lastDiscard.tile)) return { kind: 'hu' };

    const pub = publicViewOf(state, seat);
    const legal = legalClaimsFor(state, seat);
    const tile = state.lastDiscard.tile;
    const special = specialShapeOptionsFromRules(pub.rules);
    const exposed = pub.melds[seat].length;
    const beforeShanten = shanten({ hand: pub.hand, exposedMelds: exposed, ...special });
    const visible = visibleTilesFromView(pub);
    const dangerCtx = dangerCtxFromView(pub);
    const threats = assessOpponentThreats(dangerCtx);
    const maxThreat = Math.max(0, ...threats.map((t) => t.level));
    const hasCriticalThreat = threats.some(
      (t) =>
        estimateOpponentThreatFromContext(dangerCtx, t.seat, pub.phase, t.flushSuit)
          .pressureLevel === 'critical',
    );

    // Don't open a far-from-tenpai hand late against a dangerous/critical opponent or in endgame (wall <= 8).
    const lateFold =
      beforeShanten >= 2 &&
      ((maxThreat >= 2 && pub.wallRemaining <= 16) ||
        (hasCriticalThreat && pub.wallRemaining <= 24) ||
        pub.wallRemaining <= 8);
    if (lateFold) return { kind: 'pass' };

    // Preserve concealed special-hand pursuits (七對子 <= 1-shanten or 十三幺 <= 2-shanten).
    if (exposed === 0) {
      if (pub.rules.allowThirteenOrphans && thirteenOrphansShanten(pub.hand) <= 2) {
        return { kind: 'pass' };
      }
      if (pub.rules.allowSevenPairs && sevenPairsShanten(pub.hand) <= 1) {
        return { kind: 'pass' };
      }
    }

    if (legal.includes('gang') && pub.deadWallRemaining > 0) {
      const after = removeFirstFace(removeFirstFace(removeFirstFace(pub.hand, tile), tile), tile);
      if (claimFitsFaanStrategy(pub, 'gang', tile, after)) {
        const shAfter = shanten({ hand: after, exposedMelds: exposed + 1, ...special });
        const gangUkeire =
          shAfter >= 0
            ? ukeire({ hand: after, exposedMelds: exposed + 1, ...special, visible })
            : 1;
        if (
          shAfter <= beforeShanten &&
          gangUkeire > 0 &&
          !(pub.wallRemaining <= 8 && shAfter >= 2)
        ) {
          return { kind: 'gang' };
        }
      }
    }

    // With 0 tiles left in the draw wall, opening chi/peng can never draw again
    // and only forces a risky discard with zero win equity.
    if (pub.wallRemaining === 0) return { kind: 'pass' };

    const haiteiWindow = pub.wallRemaining <= 4;
    const externalVisibleWithoutClaim = removeFirstFace(externalVisibleTilesFromView(pub), tile);

    if (legal.includes('peng')) {
      const after = removeFirstFace(removeFirstFace(pub.hand, tile), tile);
      if (claimFitsFaanStrategy(pub, 'peng', tile, after)) {
        const evalAfter = bestPostDiscardEval(after, exposed + 1, special, visible);
        const pengMeld: Meld = {
          kind: 'peng',
          tiles: [tile, tile, tile],
          from: state.lastDiscard.from,
        };
        const claimTenpaiGrade =
          evalAfter.shanten === 0
            ? bestPostClaimTenpaiGrade(
                after,
                [...pub.melds[seat], pengMeld],
                pub,
                externalVisibleWithoutClaim,
                special,
              )
            : null;
        const pengEntersTrap =
          evalAfter.shanten === 0 &&
          isTrappedTenpai(claimTenpaiGrade, pub.rules.faanMin, haiteiWindow);
        const isYakuhai = isYakuhaiFace(tile, {
          dealer: pub.dealer,
          prevailingWind: pub.prevailingWind,
          seat,
        });
        if (!pengEntersTrap) {
          if (beforeShanten === 0) {
            // Already tenpai: only open for a yakuhai peng if we stay tenpai with live waits
            // and either gain ukeire or need the yakuhai faan.
            const beforeUkeire = ukeire({
              hand: pub.hand,
              exposedMelds: exposed,
              ...special,
              visible,
            });
            if (
              evalAfter.shanten === 0 &&
              evalAfter.ukeire > 0 &&
              (evalAfter.ukeire > beforeUkeire || (isYakuhai && pub.rules.faanMin >= 1))
            ) {
              return { kind: 'peng' };
            }
          } else if (
            evalAfter.ukeire > 0 &&
            (evalAfter.shanten < beforeShanten ||
              (isYakuhai && evalAfter.shanten === beforeShanten))
          ) {
            return { kind: 'peng' };
          }
        }
      }
    }

    if (legal.includes('chi') && canChi(pub.hand, tile)) {
      const options = chiOptions(pub.hand, tile);
      let bestChi: Claim | undefined;
      let bestShanten = beforeShanten;
      let bestScore = Number.NEGATIVE_INFINITY;

      for (const [a, b] of options) {
        const after = removeFirstFace(removeFirstFace(pub.hand, a), b);
        if (!claimFitsFaanStrategy(pub, 'chi', tile, after)) continue;
        const evalAfter = bestPostDiscardEval(after, exposed + 1, special, visible);
        if (evalAfter.shanten >= beforeShanten || evalAfter.ukeire === 0) continue;

        let gradeBonus = 0;
        let effectiveUkeire = evalAfter.ukeire;
        if (evalAfter.shanten === 0) {
          const chiMeld: Meld = {
            kind: 'chi',
            tiles: [a, b, tile],
            from: state.lastDiscard.from,
          };
          const claimTenpaiGrade = bestPostClaimTenpaiGrade(
            after,
            [...pub.melds[seat], chiMeld],
            pub,
            externalVisibleWithoutClaim,
            special,
          );
          if (isTrappedTenpai(claimTenpaiGrade, pub.rules.faanMin, haiteiWindow)) continue;
          if (claimTenpaiGrade) {
            gradeBonus = tenpaiGradeUtilityBonus(claimTenpaiGrade.grade);
            if (claimTenpaiGrade.scorableLiveCopies > 0) {
              effectiveUkeire = claimTenpaiGrade.scorableLiveCopies;
            }
          }
        }

        const score = effectiveUkeire * 1.5 + gradeBonus + yakuPotential(after, pub) * 2.0;
        if (
          evalAfter.shanten < bestShanten ||
          (evalAfter.shanten === bestShanten && score > bestScore)
        ) {
          bestShanten = evalAfter.shanten;
          bestScore = score;
          bestChi = { kind: 'chi', with: [a, b] };
        }
      }
      if (bestChi) return bestChi;
    }

    return { kind: 'pass' };
  },
};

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
  if (!preTenpai || preTenpai.grade === 'dead' || preTenpai.grade === 'weak') {
    return true;
  }
  // Never break an existing scorable playable/strong/elite tenpai into 1+-shanten or a dead wait.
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

function bestPostClaimTenpaiGrade(
  handAfterClaim: readonly Tile[],
  meldsAfter: readonly Meld[],
  pub: PublicPlayerView,
  externalVisibleWithoutClaim: readonly Tile[],
  special: ReturnType<typeof specialShapeOptionsFromRules>,
): TenpaiQualityGrade | null {
  const seen = new Set<number>();
  const seatWind = seatWindFor(pub.dealer, pub.seat);
  let bestGrade: TenpaiQualityGrade | null = null;
  let bestRank = Number.NEGATIVE_INFINITY;

  for (const t of handAfterClaim) {
    const k = faceKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    const remaining = removeFirstFace(handAfterClaim, t);
    if (shanten({ hand: remaining, exposedMelds: meldsAfter.length, ...special }) !== 0) continue;
    const grade = gradeTenpaiHand({
      concealed: remaining,
      melds: meldsAfter,
      rules: pub.rules,
      visible: [...externalVisibleWithoutClaim, t],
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

function dangerCtxFromView(pub: PublicPlayerView): DangerContextInput {
  return {
    seat: pub.seat,
    melds: pub.melds,
    discards: pub.discards,
    discardOrder: pub.discardOrder,
    wallRemaining: pub.wallRemaining,
  };
}

/**
 * Estimate reachable yaku / faan potential of `remaining` concealed tiles
 * alongside `pub.melds[pub.seat]`. Higher values steer discards toward hands
 * that satisfy `rules.faanMin` (flush, all-triplets, yakuhai, seven pairs).
 */
function yakuPotential(remaining: readonly Tile[], pub: PublicPlayerView): number {
  const melds = pub.melds[pub.seat];
  const yakuhaiCtx = {
    dealer: pub.dealer,
    prevailingWind: pub.prevailingWind,
    seat: pub.seat,
  };
  const sWind = seatWindFor(pub.dealer, pub.seat);

  let score = 0;
  const counts = buildFaceCounts(remaining);

  // 1. Yakuhai value in melds and hand.
  for (const m of melds) {
    const face = m.tiles[0];
    if (m.kind !== 'chi' && face && isYakuhaiFace(face, yakuhaiCtx)) {
      const doubleWind =
        face.kind === 'honor' && face.honor === pub.prevailingWind && face.honor === sWind;
      score += doubleWind ? 2.4 : 1.4;
    }
  }
  for (const t of remaining) {
    if (!isYakuhaiFace(t, yakuhaiCtx)) continue;
    const c = counts.get(faceKey(t)) ?? 0;
    if (c >= 3)
      score += 0.5; // counted per tile -> ~1.5 per triplet
    else if (c === 2) score += 0.35; // ~0.7 per yakuhai pair
  }

  // 2. Concealed hand bonus (門前清 +1).
  if (melds.every((m) => m.kind === 'gang-concealed')) {
    score += 0.9;
  }

  // 3. Flush affinity (清一色 / 混一色): check suit concentration compatible with exposed melds.
  const meldSuits = new Set<Suit>();
  let meldHasHonors = false;
  for (const m of melds) {
    for (const t of m.tiles) {
      if (t.kind === 'suit') meldSuits.add(t.suit);
      else meldHasHonors = true;
    }
  }
  if (meldSuits.size <= 1) {
    const fixedSuit = [...meldSuits][0];
    const suitCounts: Record<Suit, number> = { man: 0, pin: 0, sou: 0 };
    let honorCount = 0;
    for (const t of remaining) {
      if (t.kind === 'suit') suitCounts[t.suit]++;
      else honorCount++;
    }
    const bestSuitCount =
      fixedSuit !== undefined
        ? suitCounts[fixedSuit]
        : Math.max(suitCounts.man, suitCounts.pin, suitCounts.sou);
    const total = Math.max(1, remaining.length);
    const halfFlushFrac = (bestSuitCount + honorCount) / total;
    const fullFlushFrac = meldHasHonors ? 0 : bestSuitCount / total;
    if (fullFlushFrac === 1) score += 6.5;
    else if (halfFlushFrac === 1) score += 4.8;
    else if (fullFlushFrac >= 0.85) score += 3.2;
    else if (halfFlushFrac >= 0.82) score += 1.8;
    else if (halfFlushFrac >= 0.7) score += 1.0;
  }

  // 4. All-triplets (對對和 / 混么九) affinity when no exposed chi exists.
  if (melds.every((m) => m.kind !== 'chi')) {
    let trips = melds.length;
    let pairs = 0;
    for (const c of counts.values()) {
      if (c >= 3) trips++;
      else if (c === 2) pairs++;
    }
    if (trips + pairs >= 4) score += 1.8;
    else if (trips >= 2 && pairs >= 1) score += 0.9;
  }

  // 5. Special-hand affinity when closed: 七對子 (Seven Pairs) & 十三幺 (Thirteen Orphans).
  if (melds.length === 0) {
    if (pub.rules.allowSevenPairs) {
      const spSh = sevenPairsShanten(remaining);
      if (spSh <= 0) score += 4.2;
      else if (spSh === 1) score += 2.4;
      else if (spSh === 2) score += 0.8;
    }
    if (pub.rules.allowThirteenOrphans) {
      const toSh = thirteenOrphansShanten(remaining);
      if (toSh <= 0) score += 12.0;
      else if (toSh === 1) score += 8.0;
      else if (toSh === 2) score += 4.5;
    }
  }

  // 6. Outside-hand (全帶么 / 混么九) mild nudge when nearly all tiles are terminals/honors.
  const outsideCount = remaining.filter(isTerminalOrHonor).length;
  if (remaining.length > 0 && outsideCount >= remaining.length - 1) {
    score += 0.8;
  }

  // 7. Opt-in extendedYaku targeting: 三暗刻, 一條龍, 全求人, 無字.
  if (pub.rules.extendedYaku) {
    // 三暗刻 (+2): count concealed triplets + concealed gangs.
    let concealedTrips = melds.filter((m) => m.kind === 'gang-concealed').length;
    let concealedPairs = 0;
    for (const c of counts.values()) {
      if (c >= 3) concealedTrips++;
      else if (c === 2) concealedPairs++;
    }
    if (concealedTrips >= 3) score += 2.2;
    else if (concealedTrips === 2 && concealedPairs >= 1) score += 0.9;

    // 一條龍 (+2): distinct rank coverage across remaining tiles + exposed chi melds.
    const suitMasks: Record<Suit, number> = { man: 0, pin: 0, sou: 0 };
    for (const t of remaining) {
      if (t.kind === 'suit') suitMasks[t.suit] |= 1 << (t.rank - 1);
    }
    for (const m of melds) {
      if (m.kind !== 'chi') continue;
      for (const t of m.tiles) {
        if (t.kind === 'suit') suitMasks[t.suit] |= 1 << (t.rank - 1);
      }
    }
    const maxStraightRanks = Math.max(
      popcount9(suitMasks.man),
      popcount9(suitMasks.pin),
      popcount9(suitMasks.sou),
    );
    if (maxStraightRanks >= 8) score += 2.0;
    else if (maxStraightRanks === 7) score += 1.0;
    else if (maxStraightRanks === 6) score += 0.4;

    // 無字 (+1): zero honors across hand + melds.
    if (!meldHasHonors && remaining.every((t) => t.kind === 'suit')) {
      score += 0.75;
    }

    // 全求人 (+1): 3+ non-concealed claimed melds already open.
    const claimedMelds = melds.filter((m) => m.kind !== 'gang-concealed').length;
    if (claimedMelds >= 3) score += 0.7;
  }

  return score;
}

function popcount9(mask: number): number {
  let n = 0;
  let v = mask & 0x1ff;
  while (v !== 0) {
    v &= v - 1;
    n++;
  }
  return n;
}

function claimFitsFaanStrategy(
  pub: PublicPlayerView,
  claimKind: 'chi' | 'peng' | 'gang',
  claimedTile: Tile,
  remainingHand: readonly Tile[],
): boolean {
  const faanMin = pub.rules.faanMin;
  if (faanMin === 0) return true;

  const yakuhaiCtx = {
    dealer: pub.dealer,
    prevailingWind: pub.prevailingWind,
    seat: pub.seat,
  };
  const melds = pub.melds[pub.seat];
  const sWind = seatWindFor(pub.dealer, pub.seat);
  let guaranteedFaan = 0;
  for (const m of melds) {
    if (m.kind !== 'chi' && m.tiles[0] && isYakuhaiFace(m.tiles[0], yakuhaiCtx)) {
      const f = m.tiles[0];
      guaranteedFaan +=
        f.kind === 'honor' && f.honor === pub.prevailingWind && f.honor === sWind ? 2 : 1;
    }
  }
  if (claimKind !== 'chi' && isYakuhaiFace(claimedTile, yakuhaiCtx)) {
    guaranteedFaan +=
      claimedTile.kind === 'honor' &&
      claimedTile.honor === pub.prevailingWind &&
      claimedTile.honor === sWind
        ? 2
        : 1;
  }
  // In the final draw rotation (wall 1..4), 海底撈月 / 河底撈魚 adds +1 potential faan.
  if (pub.wallRemaining >= 1 && pub.wallRemaining <= 4) {
    guaranteedFaan += 1;
  }
  if (pub.rules.extendedYaku) {
    const allSuited =
      claimedTile.kind === 'suit' &&
      remainingHand.every((t) => t.kind === 'suit') &&
      melds.every((m) => m.tiles.every((t) => t.kind === 'suit'));
    if (allSuited) guaranteedFaan += 1; // 無字
    const claimedAfter = melds.filter((m) => m.kind !== 'gang-concealed').length + 1;
    if (claimedAfter === 4) guaranteedFaan += 1; // 全求人 potential
    if (claimKind === 'chi' && claimedTile.kind === 'suit') {
      let mask = 1 << (claimedTile.rank - 1);
      for (const t of remainingHand) {
        if (t.kind === 'suit' && t.suit === claimedTile.suit) mask |= 1 << (t.rank - 1);
      }
      for (const m of melds) {
        if (m.kind !== 'chi') continue;
        for (const t of m.tiles) {
          if (t.kind === 'suit' && t.suit === claimedTile.suit) mask |= 1 << (t.rank - 1);
        }
      }
      if (popcount9(mask) >= 7) guaranteedFaan += 2; // 一條龍 potential
    }
  }
  if (guaranteedFaan >= faanMin) return true;

  // Flush compatibility.
  const meldTiles = [...melds.flatMap((m) => m.tiles), claimedTile];
  const meldSuits = new Set<Suit>();
  for (const t of meldTiles) if (t.kind === 'suit') meldSuits.add(t.suit);
  if (meldSuits.size <= 1) {
    const targetSuit = [...meldSuits][0];
    const suitMatches = remainingHand.filter(
      (t) => t.kind === 'honor' || (targetSuit !== undefined && t.suit === targetSuit),
    ).length;
    if (
      remainingHand.length === 0 ||
      (targetSuit !== undefined && suitMatches >= Math.ceil(remainingHand.length * 0.72)) ||
      (targetSuit === undefined && remainingHand.every((t) => t.kind === 'honor'))
    ) {
      return true;
    }
  }

  // 對對和 (3 faan).
  if (claimKind !== 'chi' && melds.every((m) => m.kind !== 'chi') && faanMin <= 3) {
    const counts = buildFaceCounts(remainingHand);
    let pairsOrTrips = 0;
    for (const c of counts.values()) if (c >= 2) pairsOrTrips++;
    if (melds.length > 0 || pairsOrTrips >= 2) return true;
  }

  // 平和 (1 faan).
  if (claimKind === 'chi' && faanMin === 1 && melds.every((m) => m.kind === 'chi')) {
    return true;
  }

  return false;
}

function bestPostDiscardEval(
  handAfterClaim: readonly Tile[],
  exposedAfter: number,
  special: ReturnType<typeof specialShapeOptionsFromRules>,
  visible: readonly Tile[],
): { shanten: number; ukeire: number } {
  const seen = new Set<number>();
  let bestShanten = Number.POSITIVE_INFINITY;
  let bestUkeire = -1;
  for (const t of handAfterClaim) {
    const k = faceKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    const remaining = removeFirstFace(handAfterClaim, t);
    const sh = shanten({ hand: remaining, exposedMelds: exposedAfter, ...special });
    if (sh < bestShanten) {
      bestShanten = sh;
      bestUkeire = ukeire({ hand: remaining, exposedMelds: exposedAfter, ...special, visible });
    } else if (sh === bestShanten) {
      const uk = ukeire({ hand: remaining, exposedMelds: exposedAfter, ...special, visible });
      if (uk > bestUkeire) bestUkeire = uk;
    }
  }
  return { shanten: bestShanten, ukeire: Math.max(0, bestUkeire) };
}

function buildFaceCounts(tiles: readonly Tile[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const t of tiles) {
    const k = faceKey(t);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return counts;
}

function waitShapeUtilityBonus(kind: WaitShapeKind): number {
  switch (kind) {
    case 'multi':
      return 1.6;
    case 'ryanmen':
      return 1.2;
    case 'seven-pairs':
    case 'thirteen-orphans':
      return 0.8;
    case 'shanpon':
      return 0.4;
    case 'tanki':
      return 0.2;
    case 'kanchan':
      return 0;
    case 'penchan':
      return -0.2;
  }
}

function deterministicTieBreak(pub: PublicPlayerView, tile: Tile): number {
  const mixed =
    (pub.seed ^
      Math.imul(pub.discardOrder.length + 1, 0x9e3779b1) ^
      Math.imul(pub.seat + 1, 0x85ebca6b) ^
      Math.imul(faceKey(tile) + 1, 0xc2b2ae35)) >>>
    0;
  return mulberry32(mixed)();
}
