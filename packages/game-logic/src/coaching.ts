import { analyzeDiscardDecision } from './analysis.js';
import { type Meld, removeFirstFace } from './hand.js';
import { ALL_FACES, isYakuhaiFace, ukeire, waitTiles } from './heuristic.js';
import {
  classifyWaitShape,
  scoreHand,
  type TenpaiWaitEntry,
  tenpaiWaitBreakdown,
  type WaitShapeInfo,
} from './scoring.js';
import {
  isWinning,
  sevenPairsShanten,
  shanten,
  specialShapeOptionsFromRules,
  thirteenOrphansShanten,
} from './shanten.js';
import {
  DEFAULT_RULES,
  emptyState,
  type GameState,
  type RuleConfig,
  SEATS,
  type Seat,
  seatWindFor,
} from './state.js';
import {
  DRAGONS,
  faceKey,
  isTerminalOrHonor,
  SUITS,
  type Suit,
  type Tile,
  tileLabel,
  WINDS,
  type Wind,
} from './tiles.js';

export type CoachingHintKind = 'tsumo' | 'tenpai' | 'discard' | 'wait';

export type YakuTargetId =
  | 'full-flush'
  | 'half-flush'
  | 'all-triplets'
  | 'all-sequences'
  | 'seven-pairs'
  | 'thirteen-orphans'
  | 'yakuhai'
  | 'mixed-outside'
  | 'pure-straight'
  | 'three-concealed-triplets';

export interface YakuTarget {
  id: YakuTargetId;
  nameZh: string;
  nameEn: string;
  /** Expected faan contribution for completing this target pattern. */
  targetFaan: number;
  /** Estimated tiles/draws needed to satisfy this pattern's shape constraint (`0` = already met). */
  tilesNeeded: number;
  /** Progress percentage `0..100` toward completing this yaku target. */
  progressPct: number;
  /** True when the seat's existing exposed melds are compatible with this pattern. */
  fitsOpenMelds: boolean;
}

export type TenpaiGrade = 'elite' | 'strong' | 'playable' | 'weak' | 'dead';

export type TenpaiGradeReason =
  | 'no-live-waits'
  | 'below-faan-min'
  | 'narrow-wait'
  | 'wide-wait'
  | 'multi-way-wait'
  | 'high-faan'
  | 'partial-scorable';

export interface TenpaiQualityGrade {
  grade: TenpaiGrade;
  totalLiveCopies: number;
  scorableLiveCopies: number;
  /** Highest faan achievable across live scorable waits (or across all waits if none qualify). */
  maxFaan: number;
  /** Lowest qualifying faan among live waits meeting `faanMin`, or `null` when none qualify. */
  minScorableFaan: number | null;
  waitShape: WaitShapeInfo | null;
  reasons: TenpaiGradeReason[];
}

export interface TenpaiGradeHandInput {
  concealed: readonly Tile[];
  melds?: readonly Meld[];
  rules?: Partial<RuleConfig>;
  visible?: readonly Tile[];
  seatWind?: Wind;
  prevailingWind?: Wind;
  /** When true, models an empty wall so last-tile `海底撈月` (+1) applies to waits. */
  lastTile?: boolean;
  /** Consecutive kong-replacement draws (`1` = 槓上開花, `2` = 槓上槓). */
  gangReplacementCount?: number;
  /** Optional robbing-kong flag (`搶槓`, +1 on ron waits). */
  robbingKong?: boolean;
  /** Optional opening-turn blessing context (`天糊` / `地糊` / `人糊`). */
  blessing?: 'heaven' | 'earth' | 'man';
}

export interface TurnCoachingHint {
  seat: Seat;
  kind: CoachingHintKind;
  /** Actual score of a recommended self-draw, before presentation in the player's language. */
  selfDrawFaan?: number;
  /** Winning tile for `'tsumo'`, optimal discard(s) for `'tenpai'`/`'discard'`, `[]` for `'wait'`. */
  recommendedTiles: Tile[];
  /** Resulting shanten after following the recommendation (`-1` when declaring `'tsumo'`). */
  shanten: number;
  /** Remaining live accepting copies for the recommended/current hand. */
  ukeire: number;
  /** Beginner-friendly tactical summary explaining the move. */
  summary: string;
  /** Wait breakdown when the hand is (or reaches) tenpai, ordered by live copies desc. */
  waits: TenpaiWaitEntry[];
  /** Classified wait shape when the hand is (or reaches) tenpai. */
  waitShape?: WaitShapeInfo;
  /** Tenpai strength assessment when the hand is (or reaches) tenpai. */
  tenpaiGrade?: TenpaiQualityGrade;
  /** Top 1–3 realistic HK yaku paths to aim for given hand, melds, winds, and rules. */
  yakuTargets?: YakuTarget[];
}

/**
 * Identify the top 1–3 realistic Hong Kong Mahjong yaku paths for `seat` given
 * their concealed hand, open melds, winds, and table `RuleConfig`, ranked by
 * feasibility and `faanMin` value.
 */
export function suggestYakuTargets(state: GameState, seat: Seat): YakuTarget[] {
  const hand = state.hands[seat];
  const melds = state.melds[seat];
  if (hand.length === 0 && melds.length === 0) return [];

  const totalSlots = Math.max(1, hand.length + melds.length * 3);
  const counts = new Uint8Array(34);
  const suitHandCounts: Record<Suit, number> = { man: 0, pin: 0, sou: 0 };
  let honorHandCount = 0;
  for (const t of hand) {
    counts[faceKey(t)]!++;
    if (t.kind === 'suit') suitHandCounts[t.suit]++;
    else honorHandCount++;
  }

  const meldSuits = new Set<Suit>();
  let meldHasHonors = false;
  let meldHasChi = false;
  let meldHasNonChi = false;
  let meldAllOutside = true;
  let claimedMeldsCount = 0;
  let concealedGangCount = 0;
  for (const m of melds) {
    if (m.kind === 'chi') meldHasChi = true;
    else meldHasNonChi = true;
    if (m.kind === 'gang-concealed') concealedGangCount++;
    else claimedMeldsCount++;
    if (!m.tiles.some(isTerminalOrHonor)) meldAllOutside = false;
    for (const t of m.tiles) {
      if (t.kind === 'suit') meldSuits.add(t.suit);
      else meldHasHonors = true;
    }
  }

  const yakuhaiCtx = {
    dealer: state.dealer,
    prevailingWind: state.prevailingWind,
    seat,
  };
  const sWind = seatWindFor(state.dealer, seat);

  let handTriplets = 0;
  let handPairs = 0;
  for (let k = 0; k < 34; k++) {
    const c = counts[k]!;
    if (c >= 3) handTriplets++;
    else if (c === 2) handPairs++;
  }

  const candidates: YakuTarget[] = [];

  // 1. 清一色 (Full Flush, 7 faan) & 2. 混一色 (Half Flush, 3 faan).
  if (meldSuits.size <= 1) {
    const fixedSuit = [...meldSuits][0];
    let targetSuit: Suit = fixedSuit ?? 'man';
    if (fixedSuit === undefined) {
      for (const s of SUITS) {
        if (suitHandCounts[s] > suitHandCounts[targetSuit]) targetSuit = s;
      }
    }
    const meldTileCount = melds.length * 3;
    const fullMatch = meldHasHonors ? 0 : meldTileCount + suitHandCounts[targetSuit];
    const fullOff = hand.length - suitHandCounts[targetSuit];
    const isPureFullFlush = !meldHasHonors && fullOff === 0 && honorHandCount === 0;

    if (!meldHasHonors && (fullMatch >= 8 || fullOff <= 4)) {
      candidates.push({
        id: 'full-flush',
        nameZh: '清一色',
        nameEn: 'Full flush',
        targetFaan: 7,
        tilesNeeded: fullOff,
        progressPct: clampPct((fullMatch / totalSlots) * 100),
        fitsOpenMelds: true,
      });
    }

    const halfMatch = meldTileCount + suitHandCounts[targetSuit] + honorHandCount;
    const halfOff = hand.length - (suitHandCounts[targetSuit] + honorHandCount);
    if (
      !isPureFullFlush &&
      (halfMatch >= 9 || (halfOff <= 3 && (honorHandCount > 0 || meldHasHonors)))
    ) {
      candidates.push({
        id: 'half-flush',
        nameZh: '混一色',
        nameEn: 'Half flush',
        targetFaan: 3,
        tilesNeeded: halfOff,
        progressPct: clampPct((halfMatch / totalSlots) * 100),
        fitsOpenMelds: true,
      });
    }
  }

  // 3. 對對和 (All Triplets, 3 faan).
  if (!meldHasChi) {
    const trips = melds.length + handTriplets;
    const effectiveTrips = Math.min(4, trips);
    const needTrips = 4 - effectiveTrips;
    const eyeReady = handPairs > 0 ? 1 : 0;
    const upgradePairs = Math.min(needTrips, handPairs - eyeReady);
    const freshTrips = needTrips - upgradePairs;
    const tilesNeeded = upgradePairs + freshTrips * 2 + (eyeReady ? 0 : 1);
    if ((trips + handPairs >= 3 && tilesNeeded <= 4) || (melds.length >= 2 && tilesNeeded <= 5)) {
      candidates.push({
        id: 'all-triplets',
        nameZh: '對對和',
        nameEn: 'All triplets',
        targetFaan: 3,
        tilesNeeded,
        progressPct: clampPct(((9 - Math.min(9, tilesNeeded)) / 9) * 100),
        fitsOpenMelds: true,
      });
    }
  }

  // 4. 平糊 (All Sequences, 1 faan).
  if (!meldHasNonChi) {
    const suitedTotal = hand.length - honorHandCount + melds.length * 3;
    const baseSh = Math.max(0, shanten({ hand, exposedMelds: melds.length, allowSpecial: false }));
    let yakuhaiInHand = 0;
    for (const t of hand) {
      if (isYakuhaiFace(t, yakuhaiCtx)) yakuhaiInHand++;
    }
    const tilesNeeded = baseSh + (yakuhaiInHand > 0 ? Math.min(2, yakuhaiInHand) : 0);
    if (suitedTotal >= 10 && tilesNeeded <= 3) {
      candidates.push({
        id: 'all-sequences',
        nameZh: '平糊',
        nameEn: 'All sequences',
        targetFaan: 1,
        tilesNeeded,
        progressPct: clampPct(((6 - Math.min(6, tilesNeeded)) / 6) * 100),
        fitsOpenMelds: true,
      });
    }
  }

  // 5. 七對子 (Seven Pairs, 4 faan) & 6. 十三幺 (Thirteen Orphans, 13 faan).
  if (melds.length === 0) {
    if (state.rules.allowSevenPairs) {
      const spSh = sevenPairsShanten(hand);
      if (spSh <= 2) {
        const tilesNeeded = Math.max(0, spSh + 1);
        candidates.push({
          id: 'seven-pairs',
          nameZh: '七對子',
          nameEn: 'Seven pairs',
          targetFaan: 4,
          tilesNeeded,
          progressPct: clampPct(((7 - Math.min(7, tilesNeeded)) / 7) * 100),
          fitsOpenMelds: true,
        });
      }
    }
    if (state.rules.allowThirteenOrphans) {
      const toSh = thirteenOrphansShanten(hand);
      if (toSh <= 4) {
        const tilesNeeded = Math.max(0, toSh + 1);
        candidates.push({
          id: 'thirteen-orphans',
          nameZh: '十三幺',
          nameEn: 'Thirteen orphans',
          targetFaan: 13,
          tilesNeeded,
          progressPct: clampPct(((14 - Math.min(14, tilesNeeded)) / 14) * 100),
          fitsOpenMelds: true,
        });
      }
    }
  }

  // 7. 三元牌 / 風牌 (Yakuhai triplet, 1–2+ faan).
  let securedYakuhaiFaan = 0;
  let hasDragonYakuhai = false;
  let hasWindYakuhai = false;
  for (const m of melds) {
    const face = m.tiles[0];
    if (m.kind !== 'chi' && face && isYakuhaiFace(face, yakuhaiCtx) && face.kind === 'honor') {
      const isDragon = (DRAGONS as readonly string[]).includes(face.honor);
      if (isDragon) hasDragonYakuhai = true;
      else hasWindYakuhai = true;
      securedYakuhaiFaan += face.honor === state.prevailingWind && face.honor === sWind ? 2 : 1;
    }
  }
  let bestPairYakuhaiFaan = 0;
  const checkedHonors = new Set<number>();
  for (const t of hand) {
    if (t.kind !== 'honor' || !isYakuhaiFace(t, yakuhaiCtx)) continue;
    const k = faceKey(t);
    if (checkedHonors.has(k)) continue;
    checkedHonors.add(k);
    const c = counts[k]!;
    const isDragon = (DRAGONS as readonly string[]).includes(t.honor);
    const faanVal = t.honor === state.prevailingWind && t.honor === sWind ? 2 : 1;
    if (c >= 3) {
      securedYakuhaiFaan += faanVal;
      if (isDragon) hasDragonYakuhai = true;
      else hasWindYakuhai = true;
    } else if (c === 2) {
      if (faanVal > bestPairYakuhaiFaan) bestPairYakuhaiFaan = faanVal;
      if (isDragon) hasDragonYakuhai = true;
      else hasWindYakuhai = true;
    }
  }
  if (securedYakuhaiFaan > 0 || bestPairYakuhaiFaan > 0) {
    const nameZh =
      hasDragonYakuhai && hasWindYakuhai ? '三元牌／風牌' : hasDragonYakuhai ? '三元牌' : '風牌';
    const nameEn =
      hasDragonYakuhai && hasWindYakuhai
        ? 'Value dragons & winds'
        : hasDragonYakuhai
          ? 'Dragon triplet'
          : 'Value wind triplet';
    candidates.push({
      id: 'yakuhai',
      nameZh,
      nameEn,
      targetFaan: securedYakuhaiFaan > 0 ? securedYakuhaiFaan : bestPairYakuhaiFaan,
      tilesNeeded: securedYakuhaiFaan > 0 ? 0 : 1,
      progressPct: securedYakuhaiFaan > 0 ? 100 : 67,
      fitsOpenMelds: true,
    });
  }

  // 8. 全帶么 (Mixed Outside Hand, 2 faan).
  if (meldAllOutside) {
    let midTiles = 0;
    let tohCount = melds.length * 2;
    for (const t of hand) {
      if (isTerminalOrHonor(t)) tohCount++;
      else if (t.kind === 'suit' && t.rank >= 4 && t.rank <= 6) midTiles++;
    }
    if (midTiles <= 2 && tohCount >= 6) {
      candidates.push({
        id: 'mixed-outside',
        nameZh: '全帶么',
        nameEn: 'Mixed outside hand',
        targetFaan: 2,
        tilesNeeded: midTiles,
        progressPct: clampPct(((totalSlots - midTiles) / totalSlots) * 100),
        fitsOpenMelds: true,
      });
    }
  }

  // 9. 一條龍 (Pure Straight, 2 faan) & 10. 三暗刻 (Three Concealed Triplets, 2 faan) — opt-in extendedYaku.
  if (state.rules.extendedYaku) {
    const suitMasks: Record<Suit, number> = { man: 0, pin: 0, sou: 0 };
    for (const t of hand) {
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
    if (maxStraightRanks >= 6) {
      candidates.push({
        id: 'pure-straight',
        nameZh: '一條龍',
        nameEn: 'Pure straight',
        targetFaan: 2,
        tilesNeeded: 9 - maxStraightRanks,
        progressPct: clampPct((maxStraightRanks / 9) * 100),
        fitsOpenMelds: true,
      });
    }

    if (claimedMeldsCount <= 1) {
      const concealedTrips = concealedGangCount + handTriplets;
      const need = Math.max(0, 3 - concealedTrips);
      const upgradePairs = Math.min(need, handPairs);
      const fresh = need - upgradePairs;
      const tilesNeeded = upgradePairs + fresh * 2;
      if ((concealedTrips >= 2 || (concealedTrips >= 1 && handPairs >= 2)) && tilesNeeded <= 3) {
        candidates.push({
          id: 'three-concealed-triplets',
          nameZh: '三暗刻',
          nameEn: 'Three concealed triplets',
          targetFaan: 2,
          tilesNeeded,
          progressPct: clampPct(((6 - Math.min(6, tilesNeeded)) / 6) * 100),
          fitsOpenMelds: true,
        });
      }
    }
  }

  const faanMin = state.rules.faanMin;
  const rankScore = (c: YakuTarget): number => {
    const faanBonus =
      faanMin > 0 && c.targetFaan >= faanMin
        ? 25 + Math.min(c.targetFaan, 13) * 2
        : Math.min(c.targetFaan, 13) * 1.8;
    return c.progressPct - c.tilesNeeded * 9 + faanBonus;
  };

  candidates.sort((a, b) => {
    const diff = rankScore(b) - rankScore(a);
    if (Math.abs(diff) > 0.001) return diff;
    if (a.tilesNeeded !== b.tilesNeeded) return a.tilesNeeded - b.tilesNeeded;
    if (b.targetFaan !== a.targetFaan) return b.targetFaan - a.targetFaan;
    return a.id.localeCompare(b.id);
  });

  return candidates.slice(0, 3);
}

/**
 * Grade the quality of a tenpai hand (`'elite' | 'strong' | 'playable' | 'weak' | 'dead'`)
 * from either a live `(state, seat)` pair or a standalone hand descriptor
 * (`{ concealed, melds?, rules?, visible?, seatWind?, prevailingWind? }`).
 * Returns `null` when the hand is not in tenpai.
 */
export function gradeTenpaiHand(state: GameState, seat: Seat): TenpaiQualityGrade | null;
export function gradeTenpaiHand(input: TenpaiGradeHandInput): TenpaiQualityGrade | null;
export function gradeTenpaiHand(
  stateOrInput: GameState | TenpaiGradeHandInput,
  maybeSeat?: Seat,
): TenpaiQualityGrade | null {
  let state: GameState;
  let seat: Seat;
  let onLaterTurn = true;
  let robbingKong = false;

  if (maybeSeat !== undefined) {
    state = stateOrInput as GameState;
    seat = maybeSeat;
  } else {
    const input = stateOrInput as TenpaiGradeHandInput;
    const rules: RuleConfig = { ...DEFAULT_RULES, ...input.rules };
    const melds: Meld[] = [...(input.melds ?? [])];
    const seatWind: Wind = input.seatWind ?? 'E';
    const prevailingWind: Wind = input.prevailingWind ?? 'E';
    seat = WINDS.indexOf(seatWind) as Seat;
    const otherSeat = ((seat + 3) % 4) as Seat;
    const special = specialShapeOptionsFromRules(rules);
    if (shanten({ hand: input.concealed, exposedMelds: melds.length, ...special }) !== 0) {
      return null;
    }
    const gangReplacementCount = input.gangReplacementCount ?? 0;
    robbingKong = input.robbingKong ?? false;
    const hasCurrentTurnBonus = Boolean(
      input.lastTile || gangReplacementCount > 0 || input.blessing,
    );
    onLaterTurn = !hasCurrentTurnBonus;

    const hands: Record<Seat, Tile[]> = { 0: [], 1: [], 2: [], 3: [] };
    hands[seat] = [...input.concealed];
    const allMelds: Record<Seat, Meld[]> = { 0: [], 1: [], 2: [], 3: [] };
    allMelds[seat] = melds;
    const discards: Record<Seat, Tile[]> = { 0: [], 1: [], 2: [], 3: [] };

    if (hasCurrentTurnBonus) {
      const excluded = new Set<number>();
      for (const t of input.concealed) excluded.add(faceKey(t));
      for (const m of melds) for (const t of m.tiles) excluded.add(faceKey(t));
      for (const w of waitTiles({
        hand: input.concealed,
        exposedMelds: melds.length,
        ...special,
      })) {
        excluded.add(faceKey(w));
      }
      if (input.visible) {
        for (const t of input.visible) excluded.add(faceKey(t));
      }
      const filler = ALL_FACES.find((face) => !excluded.has(faceKey(face))) ?? ALL_FACES[0]!;
      if (input.blessing === 'heaven') {
        // Dealer wins on opening draw with zero discards on table.
      } else if (input.blessing === 'earth' || input.blessing === 'man') {
        discards[0] = [filler];
      } else {
        discards[seat] = [filler, { ...filler, copy: 1 }];
        if (input.visible && input.visible.length > 0) {
          discards[otherSeat] = [...input.visible];
        }
      }
    } else if (input.visible && input.visible.length > 0) {
      discards[otherSeat] = [...input.visible];
    }

    state = {
      ...emptyState(rules),
      phase: 'turn',
      dealer: 0,
      prevailingWind,
      turn: seat,
      hasDrawn: false,
      drewThisTurn: false,
      hands,
      melds: allMelds,
      discards,
      // With an empty wall every claimed win (or self-draw when !onLaterTurn) is a last-tile win.
      wall: input.lastTile ? [] : [ALL_FACES[0]!],
      gangReplacementCount,
    };
  }

  const hand = state.hands[seat];
  const exposedMelds = state.melds[seat].length;
  const special = specialShapeOptionsFromRules(state.rules);
  const waits = tenpaiWaitBreakdown(state, seat, { onLaterTurn, robbingKong });
  if (waits.length === 0) return null;

  const waitShape = classifyWaitShape({ hand, exposedMelds, ...special });
  return evaluateTenpaiWaits(waits, waitShape, state.rules.faanMin);
}

function evaluateTenpaiWaits(
  waits: readonly TenpaiWaitEntry[],
  waitShape: WaitShapeInfo | null,
  faanMin: number,
): TenpaiQualityGrade {
  let totalLiveCopies = 0;
  let scorableLiveCopies = 0;
  let maxScorableFaan = -1;
  let maxAnyFaan = 0;
  let minScorableFaan = Number.POSITIVE_INFINITY;

  for (const w of waits) {
    const bestFaan = Math.max(w.ronFaan, w.tsumoFaan);
    if (bestFaan > maxAnyFaan) maxAnyFaan = bestFaan;
    totalLiveCopies += w.remainingCopies;
    if (w.remainingCopies > 0 && w.meetsFaanMin) {
      scorableLiveCopies += w.remainingCopies;
      if (bestFaan > maxScorableFaan) maxScorableFaan = bestFaan;
      const lowestQualifying = Math.min(
        w.ronFaan >= faanMin ? w.ronFaan : Number.POSITIVE_INFINITY,
        w.tsumoFaan >= faanMin ? w.tsumoFaan : Number.POSITIVE_INFINITY,
      );
      if (lowestQualifying < minScorableFaan) minScorableFaan = lowestQualifying;
    }
  }

  const maxFaan = maxScorableFaan >= 0 ? maxScorableFaan : maxAnyFaan;
  const resolvedMinFaan = Number.isFinite(minScorableFaan) ? minScorableFaan : null;
  const isNarrow =
    waitShape?.kind === 'penchan' || waitShape?.kind === 'kanchan' || waitShape?.kind === 'tanki';
  const isMulti = waitShape?.kind === 'multi' || waitShape?.kind === 'thirteen-orphans';

  const reasons: TenpaiGradeReason[] = [];
  let grade: TenpaiGrade;

  if (totalLiveCopies === 0 || scorableLiveCopies === 0) {
    grade = 'dead';
    if (totalLiveCopies === 0) reasons.push('no-live-waits');
    else reasons.push('below-faan-min');
  } else if (scorableLiveCopies >= 9 || (isMulti && scorableLiveCopies >= 6 && maxFaan >= 5)) {
    grade = 'elite';
  } else if (scorableLiveCopies >= 6 || maxFaan >= 5) {
    grade = 'strong';
  } else if (scorableLiveCopies <= 2) {
    grade = 'weak';
  } else {
    grade = 'playable';
  }

  if (scorableLiveCopies > 0) {
    if (scorableLiveCopies < totalLiveCopies) reasons.push('partial-scorable');
    if (isMulti) reasons.push('multi-way-wait');
    else if (scorableLiveCopies >= 6) reasons.push('wide-wait');
    else if (isNarrow) reasons.push('narrow-wait');
    if (maxFaan >= 5) reasons.push('high-faan');
  }

  return {
    grade,
    totalLiveCopies,
    scorableLiveCopies,
    maxFaan,
    minScorableFaan: resolvedMinFaan,
    waitShape,
    reasons,
  };
}

/**
 * Compute an interactive, beginner-friendly coaching hint for `seat` given the
 * live table state:
 *   - `'tsumo'`: immediate legal self-draw win meeting `rules.faanMin`
 *   - `'tenpai'`: discard reaching/holding tenpai with wait breakdown & faan preview
 *   - `'discard'`: best efficiency discard for 1+-shanten hands
 *   - `'wait'`: status & live wait summary when waiting outside `seat`'s discard step
 */
export function getTurnCoachingHint(state: GameState, seat: Seat): TurnCoachingHint {
  const hand = state.hands[seat];
  const exposedMelds = state.melds[seat].length;
  const special = specialShapeOptionsFromRules(state.rules);

  if (state.phase === 'resolved') {
    const currentShanten = hand.length > 0 ? shanten({ hand, exposedMelds, ...special }) : 8;
    return {
      seat,
      kind: 'wait',
      recommendedTiles: [],
      shanten: currentShanten,
      ukeire: 0,
      summary: 'Hand complete.',
      waits: [],
    };
  }

  if (hand.length === 0) {
    return {
      seat,
      kind: 'wait',
      recommendedTiles: [],
      shanten: 8,
      ukeire: 0,
      summary: 'Waiting for hand to start.',
      waits: [],
    };
  }

  const yakuTargets = suggestYakuTargets(state, seat);
  const yakuProp = yakuTargets.length > 0 ? { yakuTargets } : {};

  // Active discard turn for `seat` after drawing (or claiming).
  if (state.phase === 'turn' && state.turn === seat && state.hasDrawn && hand.length > 0) {
    // 1. Check for legal self-draw win (requires a real draw, winning shape, and >= faanMin).
    if (
      state.drewThisTurn &&
      isWinning({
        hand,
        exposedMelds,
        ...special,
      })
    ) {
      const winningTile = hand[hand.length - 1]!;
      const scored = scoreHand({ state, winner: seat, winningTile, selfDraw: true });
      if (scored.faan >= state.rules.faanMin) {
        const topPatterns = scored.breakdown
          .slice(0, 3)
          .map((b) => b.name)
          .join(', ');
        return {
          seat,
          kind: 'tsumo',
          selfDrawFaan: scored.faan,
          recommendedTiles: [winningTile],
          shanten: -1,
          ukeire: 0,
          summary: `Declare Tsumo on ${tileLabel(winningTile)} for ${scored.faan} faan (${topPatterns}).`,
          waits: [],
          ...yakuProp,
        };
      }
    }

    // 2. Rank discards against live public visibility.
    const analysis = analyzeDiscardDecision(state, seat, hand[0]!);
    const best = analysis.bestScore;
    const recommendedTiles = analysis.bestDiscards;
    const discardNames = recommendedTiles.slice(0, 2).map(tileLabel).join(' or ');

    if (best.shanten === 0) {
      const postHand = removeFirstFace(hand, best.tile);
      const previewState: GameState = {
        ...state,
        hands: { ...state.hands, [seat]: postHand },
        discards: { ...state.discards, [seat]: [...state.discards[seat], best.tile] },
      };
      const waits = sortWaits(tenpaiWaitBreakdown(previewState, seat));
      const waitShape = classifyWaitShape({ hand: postHand, exposedMelds, ...special });
      const tenpaiGrade =
        waits.length > 0 ? evaluateTenpaiWaits(waits, waitShape, state.rules.faanMin) : undefined;
      const waitNames = waits
        .slice(0, 4)
        .map((w) => tileLabel(w.face))
        .join(', ');
      const anyQualifies = waits.some((w) => w.meetsFaanMin);
      const faanNote =
        state.rules.faanMin > 0 && !anyQualifies
          ? ` (needs ≥ ${state.rules.faanMin} faan to score)`
          : '';
      return {
        seat,
        kind: 'tenpai',
        recommendedTiles,
        shanten: 0,
        ukeire: best.ukeire,
        summary: `Discard ${discardNames} for tenpai waiting on ${waitNames} (${best.ukeire} live copies)${faanNote}.`,
        waits,
        ...(waitShape ? { waitShape } : {}),
        ...(tenpaiGrade ? { tenpaiGrade } : {}),
        ...yakuProp,
      };
    }

    const yakuhaiNote = best.yakuhaiPairs > 0 ? ' while keeping your value pair' : '';
    return {
      seat,
      kind: 'discard',
      recommendedTiles,
      shanten: best.shanten,
      ukeire: best.ukeire,
      summary: `Discard ${discardNames} to stay ${best.shanten}-shanten with ${best.ukeire} live improving tiles${yakuhaiNote}.`,
      waits: [],
      ...yakuProp,
    };
  }

  // Waiting outside `seat`'s discard step.
  const currentShanten = shanten({ hand, exposedMelds, ...special });
  if (currentShanten === 0) {
    const waits = sortWaits(tenpaiWaitBreakdown(state, seat));
    const waitShape = classifyWaitShape({ hand, exposedMelds, ...special });
    const tenpaiGrade =
      waits.length > 0 ? evaluateTenpaiWaits(waits, waitShape, state.rules.faanMin) : undefined;
    const live = waits.reduce((acc, w) => acc + w.remainingCopies, 0);
    const waitNames = waits
      .slice(0, 4)
      .map((w) => tileLabel(w.face))
      .join(', ');
    return {
      seat,
      kind: 'wait',
      recommendedTiles: [],
      shanten: 0,
      ukeire: live,
      summary: `Ready (tenpai) waiting on ${waitNames} (${live} live copies).`,
      waits,
      ...(waitShape ? { waitShape } : {}),
      ...(tenpaiGrade ? { tenpaiGrade } : {}),
      ...yakuProp,
    };
  }

  const visible = collectVisibleTiles(state, seat);
  const liveUkeire = currentShanten >= 0 ? ukeire({ hand, exposedMelds, ...special, visible }) : 0;
  return {
    seat,
    kind: 'wait',
    recommendedTiles: [],
    shanten: currentShanten,
    ukeire: liveUkeire,
    summary:
      currentShanten >= 0
        ? `${currentShanten}-shanten with ${liveUkeire} live improving tiles — waiting for your turn.`
        : 'Hand complete.',
    waits: [],
    ...yakuProp,
  };
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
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

function sortWaits(waits: readonly TenpaiWaitEntry[]): TenpaiWaitEntry[] {
  return [...waits].sort((a, b) => {
    if (b.remainingCopies !== a.remainingCopies) return b.remainingCopies - a.remainingCopies;
    return Math.max(b.ronFaan, b.tsumoFaan) - Math.max(a.ronFaan, a.tsumoFaan);
  });
}

function collectVisibleTiles(state: GameState, seat: Seat): Tile[] {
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
