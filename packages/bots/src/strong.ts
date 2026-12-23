import {
  type Action,
  type Claim,
  SEATS,
  type Seat,
  type Suit,
  type Tile,
  type WaitShapeKind,
  canChi,
  canScoredHu,
  chiOptions,
  classifyWaitShape,
  faceKey,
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

interface OpponentThreat {
  seat: Seat;
  /** Overall threat weight in [0, 3+]: higher when opponent has multiple melds or flush tell. */
  level: number;
  /** Suspected single-suit flush if opponent's exposed melds point to one suit. */
  flushSuit: Suit | null;
  /** Face keys already discarded by this opponent (genbutsu = 0 deal-in risk). */
  genbutsu: Set<number>;
}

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
    const threats = assessThreats(pub);
    const maxThreat = Math.max(0, ...threats.map((t) => t.level));

    // 1. Concealed gang (4 of a kind in hand) — preserves 門前清, grants free dead-wall draw.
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
      if (shAfter <= baseShanten) {
        return { t: 'declareGangConcealed', seat: pub.seat, tile: candidate };
      }
    }

    // 2. Promoted gang (4th copy matching an existing peng) — risk of 搶槓 when opponents threaten.
    const highRobRisk = maxThreat >= 2 && pub.wallRemaining <= 20 && baseShanten > 0;
    if (!highRobRisk) {
      for (const meld of pub.melds[pub.seat]) {
        if (meld.kind !== 'peng') continue;
        const face = meld.tiles[0];
        if (!face) continue;
        const inHand = pub.hand.find((t) => sameFace(t, face));
        if (!inHand) continue;
        const remaining = removeFirstFace(pub.hand, inHand);
        const shAfter = shanten({ hand: remaining, exposedMelds: exposed, ...special });
        // Promoting doesn't change meld count; ensure dropping the tile doesn't hurt shanten.
        if (shAfter <= baseShanten + 1) {
          return { t: 'declareGangPromoted', seat: pub.seat, tile: inHand };
        }
      }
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
    const visibleCounts = buildFaceCounts(visible);
    const threats = assessThreats(pub);
    const maxThreat = Math.max(0, ...threats.map((t) => t.level));

    interface Candidate {
      tile: Tile;
      remaining: Tile[];
      shanten: number;
      ukeire: number;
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
        yakuScore: yakuPotential(remaining, pub),
        danger: tileDanger(tile, pub, threats, visibleCounts),
        tieBreak: deterministicTieBreak(pub, tile),
      });
    }

    // Compute live-copy ukeire for `minShanten` candidates first.
    let allMinDead = true;
    let bestMinYaku = Number.NEGATIVE_INFINITY;
    for (const c of candidates) {
      if (c.shanten === minShanten) {
        c.ukeire = ukeire({ hand: c.remaining, exposedMelds: exposed, ...special, visible });
        if (c.ukeire > 0) allMinDead = false;
        if (c.yakuScore > bestMinYaku) bestMinYaku = c.yakuScore;
      }
    }

    // Determine tactical stance:
    // - FOLD: strong opponent threat + late wall + we are far from tenpai (>= 2-shanten)
    // - PUSH: tenpai (with live wait) or early/safe table
    // - BALANCED: moderate threat or 1-shanten
    const isExponential = pub.rules.payoutMode === 'hk-exponential';
    const soloLiability = pub.rules.discarderPaysAll !== false;
    const capRiskScale =
      pub.rules.faanMax !== undefined ? Math.min(1.4, 0.7 + pub.rules.faanMax * 0.06) : 1.35;
    const expDangerMult = isExponential
      ? soloLiability
        ? 1.25 * capRiskScale
        : 1.1 * capRiskScale
      : 1.0;

    const lateWall = pub.wallRemaining <= 24;
    const veryLateWall = pub.wallRemaining <= 12;
    const endgameWall = pub.wallRemaining <= 8;
    const haiteiWindow = pub.wallRemaining <= 4;
    const foldThreshold = isExponential ? 1.55 : 1.8;
    // In the final 8 wall tiles (<=2 draws per seat), a >=2-shanten hand cannot
    // realistically complete in time; fold defensively even against moderate threats.
    const folding = minShanten >= 2 && ((maxThreat >= foldThreshold && lateWall) || endgameWall);
    const pushing = minShanten === 0 && !allMinDead;
    const faanWeight = pub.rules.faanMin >= 5 ? 2.4 : pub.rules.faanMin >= 3 ? 1.6 : 0.6;
    const expYakuBoost = isExponential && pushing ? 1.15 : 1.0;

    // Only compute `ukeire` for `minShanten + 1` candidates when they can
    // actually beat a `minShanten` discard (folding, all minShanten waits are
    // dead, or stepping back improves yaku potential).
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
      const isDeadWait = c.shanten >= 0 && c.ukeire === 0;
      let utility: number;

      if (folding) {
        // Minimize deal-in danger first, keeping hand progression as secondary tiebreak.
        utility =
          -c.danger * 6.0 * expDangerMult - c.shanten * 12.0 + c.ukeire * 0.4 + c.yakuScore * 0.5;
      } else {
        // Offensive efficiency: shanten dominates, with live ukeire + yaku targeting + danger penalty.
        const shantenPenalty = isDeadWait ? (c.shanten + 2.5) * 32 : c.shanten * 32;
        const ukeireBonus = Math.min(c.ukeire, 28) * 1.45;
        const yakuBonus = c.yakuScore * faanWeight * 3.5 * expYakuBoost;
        // Break equal-ukeire tenpai ties using wait-shape quality (ryanmen/multi > kanchan/penchan).
        let waitShapeBonus = 0;
        if (c.shanten === 0 && c.ukeire > 0) {
          const shape = classifyWaitShape({
            hand: c.remaining,
            exposedMelds: exposed,
            ...special,
          });
          if (shape) waitShapeBonus = waitShapeUtilityBonus(shape.kind);
        }
        // Late-wall safe tenpai retention (keishiki-tenpai): when <= 12 tiles remain,
        // prefer safe tenpai discards over risky live-middle discards while holding tenpai.
        const keishikiBonus = veryLateWall && c.shanten === 0 && c.danger <= 2.0 ? 6.0 : 0;
        // Final-cycle的海底撈月 / 河底撈魚 (+1 faan on last tile) awareness: hold live
        // tenpai during the last rotation (wall <= 4) so the +1 last-tile faan can unlock wins.
        const haiteiBonus =
          haiteiWindow && c.shanten === 0 && c.ukeire > 0 && pub.rules.faanMin >= 1 ? 8.0 : 0;
        const baseDangerWeight =
          veryLateWall && pushing ? 0.65 : pushing ? 0.15 : maxThreat >= 1.5 ? 0.85 : 0.35;
        utility =
          -shantenPenalty +
          ukeireBonus +
          yakuBonus +
          waitShapeBonus +
          keishikiBonus +
          haiteiBonus -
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
    const threats = assessThreats(pub);
    const maxThreat = Math.max(0, ...threats.map((t) => t.level));

    // Don't open a far-from-tenpai hand late against a dangerous opponent or in endgame (wall <= 8).
    const lateFold =
      beforeShanten >= 2 && ((maxThreat >= 2 && pub.wallRemaining <= 16) || pub.wallRemaining <= 8);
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

    if (legal.includes('peng')) {
      const after = removeFirstFace(removeFirstFace(pub.hand, tile), tile);
      if (claimFitsFaanStrategy(pub, 'peng', tile, after)) {
        const evalAfter = bestPostDiscardEval(after, exposed + 1, special, visible);
        const isYakuhai = isYakuhaiFace(tile, {
          dealer: pub.dealer,
          prevailingWind: pub.prevailingWind,
          seat,
        });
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
          (evalAfter.shanten < beforeShanten || (isYakuhai && evalAfter.shanten === beforeShanten))
        ) {
          return { kind: 'peng' };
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
        const score = evalAfter.ukeire * 1.5 + yakuPotential(after, pub) * 2.0;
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

function assessThreats(pub: PublicPlayerView): OpponentThreat[] {
  const out: OpponentThreat[] = [];
  for (const s of SEATS) {
    if (s === pub.seat) continue;
    const melds = pub.melds[s];
    const genbutsu = new Set<number>();
    for (const d of pub.discards[s]) genbutsu.add(faceKey(d));

    // Exposed meld pressure + flush tell detection.
    let level = melds.length * 0.85;
    let flushSuit: Suit | null = null;
    if (melds.length >= 2) {
      const meldSuits = new Set<Suit>();
      for (const m of melds) {
        for (const t of m.tiles) {
          if (t.kind === 'suit') meldSuits.add(t.suit);
        }
      }
      if (meldSuits.size === 1) {
        const candidateSuit = [...meldSuits][0]!;
        const discardedInSuit = pub.discards[s].filter(
          (t) => t.kind === 'suit' && t.suit === candidateSuit,
        ).length;
        if (discardedInSuit <= 2) {
          flushSuit = candidateSuit;
          level += 1.0;
        }
      }
    }
    if (pub.wallRemaining <= 20) level += 0.5;
    out.push({ seat: s, level, flushSuit, genbutsu });
  }
  return out;
}

function tileDanger(
  tile: Tile,
  pub: PublicPlayerView,
  threats: readonly OpponentThreat[],
  visibleCounts: ReadonlyMap<number, number>,
): number {
  const k = faceKey(tile);
  const visibleCount = visibleCounts.get(k) ?? 0;
  // A tile with 3+ copies already visible (4th copy in our hand) is nearly impossible to deal in.
  if (visibleCount >= 3) return 0.5;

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

  const recent4 = new Set(pub.discardOrder.slice(-4).map((e) => faceKey(e.tile)));
  const recent6 = new Set(pub.discardOrder.slice(-6).map((e) => faceKey(e.tile)));

  let total = 0;
  for (const opp of threats) {
    if (opp.genbutsu.has(k)) continue; // 100% safe against this opponent
    let mult = 0.6 + opp.level;
    if (opp.flushSuit !== null) {
      if (tile.kind === 'suit' && tile.suit === opp.flushSuit) {
        mult *= 2.8;
      } else if (tile.kind === 'honor') {
        mult *= 1.4;
      } else {
        mult *= 0.25;
      }
    }

    // Suji safety: suited tiles protected by opponent's own discards (e.g. 1+7 -> 4,
    // 2+8 -> 5, 3+9 -> 6, or 4/5/6 -> outer 1/2/3/7/8/9) cannot deal into ryanmen waits.
    mult *= sujiSafetyMultiplier(tile, opp.genbutsu);

    // Turn-recency genbutsu: tiles discarded by any seat recently while an opponent
    // already shows 2+ exposed melds (without triggering ron) are much safer.
    if (pub.melds[opp.seat].length >= 2 && recent6.has(k)) {
      mult *= 0.28;
    } else if (recent4.has(k)) {
      mult *= 0.45;
    }

    total += baseDanger * mult;
  }

  return total;
}

/**
 * Suji safety multiplier against a single opponent's `genbutsu` discard set.
 * Returns `< 1` when ryanmen waits on `tile` are ruled out by the opponent's
 * discarded suji partners (double-suji 4/5/6 = 0.42, half-suji = 0.72, outer
 * single-suji 1-3/7-9 = 0.55..0.60).
 */
function sujiSafetyMultiplier(tile: Tile, genbutsu: ReadonlySet<number>): number {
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
