import type { Meld } from './hand.js';
import { waitTiles } from './heuristic.js';
import { shanten, specialShapeOptionsFromRules } from './shanten.js';
import { type FaanBreakdown, type GameState, SEATS, type Seat, seatWindFor } from './state.js';
import {
  DRAGONS,
  SUITS,
  WINDS,
  faceKey,
  isDragon,
  isHonor,
  isTerminal,
  isTerminalOrHonor,
  sameFace,
} from './tiles.js';
import type { Suit, Tile, Wind } from './tiles.js';

export interface ScoringInput {
  state: GameState;
  winner: Seat;
  /** The tile that completed the hand. */
  winningTile: Tile;
  /** True if the player drew the winning tile themselves. */
  selfDraw: boolean;
  /**
   * True when the win came off robbing an opponent's promoted gang
   * (搶槓). The engine sets this in `declareWin` based on whether
   * `state.pendingPromotedGang` is still set at win time; callers
   * outside the engine (e.g. tests, hypothetical replay tools)
   * default to false. Adds +1 fan to the breakdown.
   */
  robbingKong?: boolean;
}

export interface ScoreResult {
  faan: number;
  breakdown: FaanBreakdown[];
}

/**
 * Hong Kong faan calculation. Implements the most common patterns. We score
 * a flat list of patterns; faan totals are summed with a configurable cap
 * left to the caller (the rule config's `faanMin` is enforced elsewhere).
 *
 * The decomposition into groups assumes the win has already been verified
 * by `isWinning`. We re-derive groups here for pattern detection by
 * combining exposed melds with the implied concealed groups.
 */
export function scoreHand(input: ScoringInput): ScoreResult {
  const { state, winner, winningTile, selfDraw, robbingKong } = input;
  const exposed = state.melds[winner];
  const hand = state.hands[winner];
  // Real self-draws already include the drawn tile in `state.hands[winner]`
  // (effective length 14 using 3 tiles per meld). Tests, scoring previews,
  // and ron/rob-kong calls pass a 13-effective-tile hand excluding `winningTile`.
  const effectiveLen = hand.length + exposed.length * 3;
  const concealed = effectiveLen >= 14 ? [...hand] : [...hand, winningTile];
  const breakdown: FaanBreakdown[] = [];

  const allTiles = [...concealed, ...exposed.flatMap((m) => m.tiles)];

  function add(name: string, english: string, faan: number, tiles: Tile[]) {
    breakdown.push({ name, english, faan, tiles });
  }

  if (selfDraw) add('自摸', 'self-draw', 1, [winningTile]);
  // 搶槓: the win came off another seat's about-to-land promoted
  // gang. Always a ron (the gang seat held the tile), so it's
  // mutually exclusive with 自摸.
  if (robbingKong) add('搶槓', 'robbing the kong', 1, [winningTile]);
  // 門前清: no claimed melds from opponents, regardless of self-draw vs ron.
  // A concealed gang (`gang-concealed`) keeps the hand closed.
  // Stacks with 自摸 (a self-draw on a fully concealed hand scores both).
  const claimedMelds = exposed.filter((m) => m.kind !== 'gang-concealed');
  if (claimedMelds.length === 0) add('門前清', 'concealed hand', 1, [winningTile]);

  // 槓上開花 / 槓上槓: win on a gang-replacement draw. The engine
  // increments `state.gangReplacementCount` inside
  // `declareGangConcealed` / `declareGangPromoted` and resets it on
  // any discard, so a non-zero count at win time means we're still
  // inside the chain. Only meaningful for self-draw (ron on someone
  // else's gang replacement isn't possible — it goes straight to
  // their hand without a discard window).
  if (selfDraw && state.gangReplacementCount >= 2) {
    add('槓上槓', 'double kong replacement', 9, [winningTile]);
  } else if (selfDraw && state.gangReplacementCount === 1) {
    add('槓上開花', 'kong replacement', 2, [winningTile]);
  }

  // 海底撈月: win on the last tile from the live wall, or the final
  // discard before the wall would otherwise empty into a draw-game.
  // Excluded when the win came off a gang replacement (the winning
  // tile was from the dead wall, not the live wall) — that's already
  // covered by 槓上開花 / 槓上槓.
  if (state.wall.length === 0 && state.gangReplacementCount === 0) {
    add('海底撈月', 'last tile', 1, [winningTile]);
  }

  // 天/地/人糊: the three "blessing" hands. All depend on no
  // intervening play (zero claimed melds across the whole table)
  // and very specific discard-pile contents:
  //   - 天糊: dealer wins on opening 14-tile self-draw. Discards
  //     entirely empty.
  //   - 地糊: non-dealer wins on the dealer's first discard.
  //     Exactly one discard total, and it's the dealer's.
  //   - 人糊: non-dealer wins on their first own self-draw. The
  //     winning seat hasn't discarded yet.
  const totalDiscards = SEATS.reduce((n: number, s) => n + state.discards[s].length, 0);
  const totalMelds = SEATS.reduce((n: number, s) => n + state.melds[s].length, 0);
  if (selfDraw && winner === state.dealer && totalDiscards === 0 && totalMelds === 0) {
    add('天糊', 'blessing of heaven', 13, allTiles);
  } else if (
    !selfDraw &&
    winner !== state.dealer &&
    totalDiscards === 1 &&
    state.discards[state.dealer].length === 1 &&
    totalMelds === 0
  ) {
    add('地糊', 'blessing of earth', 13, allTiles);
  } else if (
    selfDraw &&
    winner !== state.dealer &&
    state.discards[winner].length === 0 &&
    totalMelds === 0
  ) {
    add('人糊', 'blessing of man', 13, allTiles);
  }

  // All-honors win — the canonical 字一色. Implicitly includes the
  // 對對和 baseline (you can't form sequences out of honors), so
  // we suppress 對對和 when this fires.
  const allHonors = allTiles.every(isHonor);
  if (allHonors) add('字一色', 'all honors', 10, allTiles);

  // Terminal-only / terminal-and-honor variants. Both shapes imply
  // 對對和 (no run can be made out of just 1s/9s without a 2/8), so
  // they replace it. Distinguish:
  //   - 清么九: only 1s and 9s, no honors. Highest grade (13).
  //   - 混么九: 1s/9s and at least one honor (and not all-honors).
  //     The sheet's 4 fan already includes the 3 of 對對和.
  const everyTerminalOrHonor = !allHonors && allTiles.every(isTerminalOrHonor);
  const everyTerminal = !allHonors && allTiles.every(isTerminal);
  if (everyTerminal) {
    add('清么九', 'all terminals', 13, allTiles);
  } else if (everyTerminalOrHonor) {
    add('混么九', 'mixed terminals', 4, allTiles);
  }

  const suits = new Set(
    allTiles.filter((t) => t.kind === 'suit').map((t) => (t as { suit: string }).suit),
  );
  const hasHonors = allTiles.some(isHonor);
  // 九蓮寶燈 (Nine Gates): 1112345678999 of one suit + a 14th tile of
  // the same suit. Strictly-concealed (no claimed melds). Sits under
  // 清一色 in the rule sheet — replaces it.
  const isNineGates = isNineGatesShape(concealed, exposed.length, suits, hasHonors);
  if (!hasHonors && suits.size === 1) {
    if (isNineGates) {
      add('九蓮寶燈', 'nine gates', 13, allTiles);
    } else {
      add('清一色', 'full flush', 7, allTiles);
    }
  }
  if (hasHonors && suits.size === 1) add('混一色', 'half flush', 3, allTiles);

  // 十三幺 / 七對子 — non-standard winning shapes. Both demand the
  // hand be fully concealed (no claimed melds) and replace any
  // 對對和 / 平和 scoring entirely. Detected by tile-count signature
  // independent of the standard 4-sets-and-pair decomposition.
  const isThirteenOrphans =
    state.rules.allowThirteenOrphans && exposed.length === 0 && detectThirteenOrphans(concealed);
  const isSevenPairs =
    state.rules.allowSevenPairs && exposed.length === 0 && detectSevenPairs(concealed);
  if (isThirteenOrphans) add('十三幺', 'thirteen orphans', 13, allTiles);
  if (isSevenPairs && !isThirteenOrphans) add('七對子', 'seven pairs', 4, allTiles);
  // Gate the standard-shape patterns (對對和 / 平和 / 四暗刻 / 四槓子 / 全帶么)
  // on having ruled out the special shapes — a 7-pair hand of
  // non-consecutive ranks would otherwise pass `isAllTripletsConcealed`
  // or outside-hand checks and falsely trigger standard-shape patterns.
  const standardShape = !isThirteenOrphans && !isSevenPairs;

  // 全帶么 (Mixed outside hand): every group (including sequences 1-2-3 /
  // 7-8-9) and the pair contains at least one terminal or honor. Subsumed
  // by 字一色 / 清么九 / 混么九 when no runs are present.
  if (
    standardShape &&
    !allHonors &&
    !everyTerminal &&
    !everyTerminalOrHonor &&
    isMixedOutsideHand(concealed, exposed)
  ) {
    add('全帶么', 'mixed outside hand', 2, allTiles);
  }

  const allTriplets =
    standardShape && exposed.every((m) => m.kind !== 'chi') && isAllTripletsConcealed(concealed);
  // 四暗刻: every triplet/gang is concealed. Concealed gangs stay closed,
  // whereas any claimed meld (chi / peng / exposed or promoted gang) breaks it.
  // On a ron win the winning tile must complete the pair — if it completes a
  // triplet, that triplet is exposed-by-rule (only 三暗刻).
  const winFaceCount = concealed.filter((t) => sameFace(t, winningTile)).length;
  const isFourConcealed =
    allTriplets && claimedMelds.length === 0 && (selfDraw || winFaceCount === 2);
  // 四槓子: every set is a gang. The hand size grows because each
  // gang is 4 tiles + a dead-wall replacement, but `state.melds` still
  // has length 4.
  const isFourGangs =
    exposed.length === 4 &&
    exposed.every(
      (m) => m.kind === 'gang-exposed' || m.kind === 'gang-concealed' || m.kind === 'gang-promoted',
    );
  // Suppress 對對和 when a stronger triplet-implying pattern fires
  // above (字一色, 清么九, 混么九, 四暗刻, 四槓子) — those subsume it.
  const tripletsCovered = allHonors || everyTerminal || everyTerminalOrHonor;
  if (allTriplets && !tripletsCovered && !isFourConcealed && !isFourGangs) {
    add('對對和', 'all triplets', 3, allTiles);
  }
  if (isFourConcealed) add('四暗刻', 'all concealed triplets', 8, allTiles);
  if (isFourGangs) add('四槓子', 'all gangs', 13, allTiles);

  if (state.rules.extendedYaku) {
    if (standardShape) {
      if (!isFourConcealed) {
        const concealedTrips = maxConcealedTriplets(concealed, exposed, winningTile, selfDraw);
        if (concealedTrips === 3) {
          add('三暗刻', 'three concealed triplets', 2, allTiles);
        }
      }
      const straightTiles = findPureStraightTiles(concealed, exposed);
      if (straightTiles) {
        add('一條龍', 'pure straight', 2, straightTiles);
      }
      // 全求人 (All Melded): all 4 sets are claimed (non-concealed) melds and win is by ron.
      if (!selfDraw && claimedMelds.length === 4) {
        add('全求人', 'all melded', 1, allTiles);
      }
    }
    // 無字 (No Honors): zero wind or dragon tiles anywhere in concealed hand or melds.
    if (!hasHonors) {
      add('無字', 'no honors', 1, allTiles);
    }
  }

  const seatWind: Wind = seatWindFor(state.dealer, winner);
  const allRuns = standardShape && exposed.every((m) => m.kind === 'chi');
  if (
    allRuns &&
    hasOnlyRunsConcealed(concealed) &&
    !pairIsYakuhai(concealed, state.prevailingWind, seatWind)
  ) {
    add('平和', 'all sequences', 1, allTiles);
  }

  const dragonTrips = DRAGONS.map((d) => ({
    d,
    tiles: findN(allTiles, (t) => t.kind === 'honor' && t.honor === d, 3),
  })).filter((x) => x.tiles.length === 3);
  const allDragonTripTiles = dragonTrips.flatMap((x) => x.tiles);
  if (dragonTrips.length === 3) {
    add('大三元', 'big three dragons', 8, allDragonTripTiles);
  } else if (dragonTrips.length === 2) {
    const dragonTripFaces = new Set(dragonTrips.map((x) => x.d));
    const dragonPair = DRAGONS.filter((d) => !dragonTripFaces.has(d))
      .map((d) => findN(allTiles, (t) => t.kind === 'honor' && t.honor === d, 2))
      .find((tiles) => tiles.length === 2);
    if (dragonPair) {
      add('小三元', 'small three dragons', 5, [...allDragonTripTiles, ...dragonPair]);
    }
  }

  const windTrips = WINDS.map((w) => ({
    w,
    tiles: findN(allTiles, (t) => t.kind === 'honor' && t.honor === w, 3),
  })).filter((x) => x.tiles.length === 3);
  const allWindTripTiles = windTrips.flatMap((x) => x.tiles);
  if (windTrips.length === 4) {
    add('大四喜', 'big four winds', 13, allWindTripTiles);
  } else if (windTrips.length === 3) {
    const windTripFaces = new Set(windTrips.map((x) => x.w));
    const windPair = WINDS.filter((w) => !windTripFaces.has(w))
      .map((w) => findN(allTiles, (t) => t.kind === 'honor' && t.honor === w, 2))
      .find((tiles) => tiles.length === 2);
    if (windPair) {
      add('小四喜', 'small four winds', 6, [...allWindTripTiles, ...windPair]);
    }
  }

  // HK rules stack bonuses: each individual 三元牌 X also adds +1 on top of
  // 大三元/小三元, so we emit them as separate breakdown entries.
  for (const trip of dragonTrips) {
    add(`三元牌 ${trip.d}`, 'dragon triplet', 1, trip.tiles);
  }

  const prevailingTrip = findN(
    allTiles,
    (t) => t.kind === 'honor' && t.honor === state.prevailingWind,
    3,
  );
  if (prevailingTrip.length === 3) {
    add(`圈風 ${state.prevailingWind}`, 'prevailing-wind triplet', 1, prevailingTrip);
  }
  // Score seat-wind triplet independently. When seat == prevailing,
  // both fire and the triplet is worth the rule-sheet's "2 fan when
  // both" via two separate 1-fan entries. The pre-fix code gated this
  // on `seatWind !== prevailingWind` and quietly dropped the second fan.
  const seatTrip = findN(allTiles, (t) => t.kind === 'honor' && t.honor === seatWind, 3);
  if (seatTrip.length === 3) {
    add(`門風 ${seatWind}`, 'seat-wind triplet', 1, seatTrip);
  }

  const rawFaan = breakdown.reduce((s, b) => s + b.faan, 0);
  const faan = state.rules.faanMax !== undefined ? Math.min(rawFaan, state.rules.faanMax) : rawFaan;
  return { faan, breakdown };
}

export interface TenpaiWaitEntry {
  face: Tile;
  /** Remaining copies of `face` out of 4 after discounting own hand, discards, and visible melds. */
  remainingCopies: number;
  ronFaan: number;
  ronEntries: FaanBreakdown[];
  tsumoFaan: number;
  tsumoEntries: FaanBreakdown[];
  /** True when at least one of ron or tsumo on `face` satisfies `state.rules.faanMin`. */
  meetsFaanMin: boolean;
}

/**
 * Preview every winning wait tile for `seat` when in tenpai, including live
 * remaining copies (respecting opponent fog-of-war on concealed gangs) and
 * exact ron / tsumo faan breakdowns under the table's current `RuleConfig`.
 * Returns `[]` when `seat` is not in tenpai (`shanten !== 0`).
 */
export function tenpaiWaitBreakdown(state: GameState, seat: Seat): TenpaiWaitEntry[] {
  const hand = state.hands[seat];
  const exposedMelds = state.melds[seat].length;
  const special = specialShapeOptionsFromRules(state.rules);
  const waits = waitTiles({ hand, exposedMelds, ...special });
  if (waits.length === 0) return [];

  const visibleCounts = new Uint8Array(34);
  for (const t of hand) visibleCounts[faceKey(t)]!++;
  for (const s of SEATS) {
    for (const d of state.discards[s]) visibleCounts[faceKey(d)]!++;
    for (const m of state.melds[s]) {
      if (m.kind === 'gang-concealed' && s !== seat) continue;
      for (const t of m.tiles) visibleCounts[faceKey(t)]!++;
    }
  }

  return waits.map((face) => {
    const remainingCopies = Math.max(0, 4 - visibleCounts[faceKey(face)]!);
    const ron = scoreHand({ state, winner: seat, winningTile: face, selfDraw: false });
    const tsumo = scoreHand({ state, winner: seat, winningTile: face, selfDraw: true });
    return {
      face,
      remainingCopies,
      ronFaan: ron.faan,
      ronEntries: ron.breakdown,
      tsumoFaan: tsumo.faan,
      tsumoEntries: tsumo.breakdown,
      meetsFaanMin: ron.faan >= state.rules.faanMin || tsumo.faan >= state.rules.faanMin,
    };
  });
}

/** Return the first `n` same-face tiles matching `pred`, or [] if not enough exist. */
function findN(tiles: readonly Tile[], pred: (t: Tile) => boolean, n: number): Tile[] {
  let target: Tile | undefined;
  const collected: Tile[] = [];
  for (const t of tiles) {
    if (!pred(t)) continue;
    if (!target) {
      target = t;
      collected.push(t);
    } else if (sameFace(t, target)) {
      collected.push(t);
      if (collected.length === n) return collected;
    }
  }
  return [];
}

/**
 * Exact concealed all-triplets check: every face in `concealed` must form
 * either a triplet (count 3) or the single pair (count 2). Unlike a naive
 * consecutive-rank scan, this correctly recognizes adjacent triplets such
 * as `111m 222m 333m 555p 99s`.
 */
function isAllTripletsConcealed(concealed: readonly Tile[]): boolean {
  const counts = countFaces(concealed);
  let pairs = 0;
  for (const c of counts.values()) {
    if (c === 2) pairs++;
    else if (c !== 3) return false;
  }
  return pairs === 1;
}

/**
 * 平和 (all sequences) requires the concealed tiles to decompose as
 * (some number of chi runs) + (exactly one pair), with no triplets
 * or gangs concealed. The previous implementation just checked for
 * the absence of honors, which let `9p 9p 9p` and friends through —
 * a concealed pung in an otherwise all-sequence hand would falsely
 * score as 平和.
 *
 * Algorithm: try every face that appears at least twice as the pair,
 * remove those two tiles, then verify the remainder is purely runs.
 * Honors with count 0 or (the chosen pair's) 2 are fine; any honor
 * triplet or unpaired honor leftover fails. For each suit, greedy
 * extract runs from the lowest rank — at position i the count there
 * must equal the number of runs starting at i, since runs from
 * earlier positions have already been resolved when we processed
 * those.
 */
type HonorFace = Extract<Tile, { kind: 'honor' }>['honor'];

function hasOnlyRunsConcealed(concealed: readonly Tile[]): boolean {
  const honorCounts = new Map<HonorFace, number>();
  const suitCounts: Record<'man' | 'pin' | 'sou', number[]> = {
    man: new Array(9).fill(0),
    pin: new Array(9).fill(0),
    sou: new Array(9).fill(0),
  };
  for (const t of concealed) {
    if (t.kind === 'honor') {
      honorCounts.set(t.honor, (honorCounts.get(t.honor) ?? 0) + 1);
    } else {
      suitCounts[t.suit][t.rank - 1]!++;
    }
  }
  // Try every face with count >= 2 as the pair candidate.
  for (const [honor, count] of honorCounts) {
    if (count !== 2) continue;
    if (decomposesIntoRunsAndOnePair(suitCounts, honorCounts, { kind: 'honor', honor })) {
      return true;
    }
  }
  for (const suit of ['man', 'pin', 'sou'] as const) {
    for (let i = 0; i < 9; i++) {
      if (suitCounts[suit][i]! < 2) continue;
      if (
        decomposesIntoRunsAndOnePair(suitCounts, honorCounts, { kind: 'suit', suit, rank: i + 1 })
      ) {
        return true;
      }
    }
  }
  return false;
}

type PairFace =
  | { kind: 'honor'; honor: HonorFace }
  | { kind: 'suit'; suit: 'man' | 'pin' | 'sou'; rank: number };

function decomposesIntoRunsAndOnePair(
  suitCounts: Record<'man' | 'pin' | 'sou', number[]>,
  honorCounts: Map<HonorFace, number>,
  pair: PairFace,
): boolean {
  // Honors must all be zero except the chosen pair (if any).
  for (const [honor, c] of honorCounts) {
    const isPair = pair.kind === 'honor' && pair.honor === honor;
    if (c !== (isPair ? 2 : 0)) return false;
  }
  // For each suit, subtract the pair (if it lives here) then greedy-
  // extract runs from the lowest rank. Caller ensures the chosen
  // pair's count is >= 2, so the subtraction can't underflow.
  for (const suit of ['man', 'pin', 'sou'] as const) {
    const c = [...suitCounts[suit]];
    if (pair.kind === 'suit' && pair.suit === suit) c[pair.rank - 1]! -= 2;
    for (let i = 0; i < 7; i++) {
      const runs = c[i]!;
      if (runs === 0) continue;
      c[i + 1]! -= runs;
      c[i + 2]! -= runs;
      c[i]! = 0;
      if (c[i + 1]! < 0 || c[i + 2]! < 0) return false;
    }
    if (c[7]! !== 0 || c[8]! !== 0) return false;
  }
  return true;
}

/**
 * 九蓮寶燈 detection: a single-suit, fully-concealed hand with rank
 * counts that include 3+ copies of rank 1, 3+ copies of rank 9, and
 * at least one of every rank 2-8. The 14th tile lifts one rank's
 * count by 1, so any of the resulting count-shapes
 * `[3,1,1,1,1,1,1,1,3]` plus any +1 are accepted.
 */
function isNineGatesShape(
  concealed: readonly Tile[],
  exposedLen: number,
  suits: ReadonlySet<string>,
  hasHonors: boolean,
): boolean {
  if (exposedLen !== 0) return false;
  if (hasHonors) return false;
  if (suits.size !== 1) return false;
  if (concealed.length !== 14) return false;
  const counts = new Array(9).fill(0);
  for (const t of concealed) {
    if (t.kind !== 'suit') return false;
    counts[t.rank - 1]!++;
  }
  if (counts[0]! < 3 || counts[8]! < 3) return false;
  for (let i = 1; i <= 7; i++) if (counts[i]! < 1) return false;
  return true;
}

/**
 * Exact O(1) detector for 全帶么 (Mixed Outside Hand): every exposed meld
 * must contain a terminal or honor, and concealed tiles must decompose into
 * terminal/honor triplets + `1-2-3` / `7-8-9` runs + one terminal/honor pair.
 * Because ranks 2/3 can only live in `1-2-3` runs and 7/8 only in `7-8-9`
 * runs, the decomposition is unique and requires no backtracking.
 */
function isMixedOutsideHand(concealed: readonly Tile[], exposed: readonly Meld[]): boolean {
  for (const m of exposed) {
    if (!m.tiles.some(isTerminalOrHonor)) return false;
  }
  const suitCounts: Record<'man' | 'pin' | 'sou', number[]> = {
    man: new Array(9).fill(0),
    pin: new Array(9).fill(0),
    sou: new Array(9).fill(0),
  };
  const honorCounts = new Map<HonorFace, number>();
  for (const t of concealed) {
    if (t.kind === 'honor') {
      honorCounts.set(t.honor, (honorCounts.get(t.honor) ?? 0) + 1);
    } else {
      if (t.rank >= 4 && t.rank <= 6) return false;
      suitCounts[t.suit][t.rank - 1]!++;
    }
  }
  let pairs = 0;
  for (const c of honorCounts.values()) {
    if (c === 2) pairs++;
    else if (c !== 3) return false;
  }
  for (const suit of ['man', 'pin', 'sou'] as const) {
    const c = suitCounts[suit];
    // Ranks 2 and 3 can only form 1-2-3 runs.
    if (c[1] !== c[2]) return false;
    const lowRem = c[0]! - c[1]!;
    if (lowRem < 0) return false;
    if (lowRem === 2) pairs++;
    else if (lowRem !== 0 && lowRem !== 3) return false;
    // Ranks 7 and 8 can only form 7-8-9 runs.
    if (c[6] !== c[7]) return false;
    const highRem = c[8]! - c[7]!;
    if (highRem < 0) return false;
    if (highRem === 2) pairs++;
    else if (highRem !== 0 && highRem !== 3) return false;
  }
  return pairs === 1;
}

function countFaces(tiles: readonly Tile[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const t of tiles) {
    const key = faceKey(t);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * 十三幺 detection: 13 distinct terminal-or-honor faces with one
 * appearing twice (the pair) and the others once each.
 */
function detectThirteenOrphans(concealed: readonly Tile[]): boolean {
  if (concealed.length !== 14) return false;
  if (!concealed.every(isTerminalOrHonor)) return false;
  const counts = countFaces(concealed);
  if (counts.size !== 13) return false;
  let pairs = 0;
  for (const c of counts.values()) {
    if (c === 2) pairs++;
    else if (c !== 1) return false;
  }
  return pairs === 1;
}

/**
 * Exact count of maximum concealed triplets (including `gang-concealed` melds)
 * achievable across all valid standard decompositions of `concealed`.
 * On a ron win (`!selfDraw`), a triplet completed by `winningTile` is
 * considered exposed-by-rule unless `winningTile` can instead be used in the
 * pair or a sequence within that decomposition.
 */
function maxConcealedTriplets(
  concealed: readonly Tile[],
  exposed: readonly Meld[],
  winningTile: Tile,
  selfDraw: boolean,
): number {
  const concealedGangs = exposed.filter((m) => m.kind === 'gang-concealed').length;
  const neededGroups = 4 - exposed.length;
  const suitCounts: Record<Suit, number[]> = {
    man: new Array(9).fill(0),
    pin: new Array(9).fill(0),
    sou: new Array(9).fill(0),
  };
  const honorCounts = new Map<HonorFace, number>();
  for (const t of concealed) {
    if (t.kind === 'honor') {
      honorCounts.set(t.honor, (honorCounts.get(t.honor) ?? 0) + 1);
    } else {
      suitCounts[t.suit][t.rank - 1]!++;
    }
  }

  let best = -1;

  function evaluateWithPair(pair: PairFace): void {
    // Check honors: every non-pair honor must be 0 or 3 (a concealed triplet).
    let honorTrips = 0;
    let ronHonorTriplet = false;
    for (const [h, raw] of honorCounts) {
      const rem = pair.kind === 'honor' && pair.honor === h ? raw - 2 : raw;
      if (rem !== 0 && rem !== 3) return;
      if (rem === 3) {
        honorTrips++;
        if (!selfDraw && winningTile.kind === 'honor' && winningTile.honor === h) {
          ronHonorTriplet = true;
        }
      }
    }

    // Enumerate exact group decompositions per suit, tracking (triplets, ronUsedInRun).
    const suitResults: { trips: number; ronInRun: boolean }[][] = [];
    for (const suit of SUITS) {
      const c = [...suitCounts[suit]];
      if (pair.kind === 'suit' && pair.suit === suit) c[pair.rank - 1]! -= 2;
      const winRank =
        !selfDraw && winningTile.kind === 'suit' && winningTile.suit === suit
          ? winningTile.rank - 1
          : -1;
      const res = decomposeSuitExact(c, winRank);
      if (res.length === 0) return;
      suitResults.push(res);
    }

    for (const r0 of suitResults[0]!) {
      for (const r1 of suitResults[1]!) {
        for (const r2 of suitResults[2]!) {
          const totalConcealedTrips = honorTrips + r0.trips + r1.trips + r2.trips;
          const totalConcealedGroups = (concealed.length - 2) / 3;
          if (totalConcealedGroups !== neededGroups) continue;

          // If ron completed the winning tile: did it have to complete a triplet?
          let penalty = 0;
          if (!selfDraw) {
            const winInPair =
              (pair.kind === 'honor' &&
                winningTile.kind === 'honor' &&
                pair.honor === winningTile.honor) ||
              (pair.kind === 'suit' &&
                winningTile.kind === 'suit' &&
                pair.suit === winningTile.suit &&
                pair.rank === winningTile.rank);
            const winInRun = r0.ronInRun || r1.ronInRun || r2.ronInRun;
            if (!winInPair && !winInRun) {
              if (ronHonorTriplet || winningTile.kind === 'suit') {
                penalty = 1;
              }
            }
          }
          const score = concealedGangs + totalConcealedTrips - penalty;
          if (score > best) best = score;
        }
      }
    }
  }

  for (const [honor, count] of honorCounts) {
    if (count >= 2) evaluateWithPair({ kind: 'honor', honor });
  }
  for (const suit of SUITS) {
    for (let i = 0; i < 9; i++) {
      if (suitCounts[suit][i]! >= 2) {
        evaluateWithPair({ kind: 'suit', suit, rank: i + 1 });
      }
    }
  }
  return Math.max(0, best);
}

/** Exact decomposition of a single suit (after pair removal) into complete groups. */
function decomposeSuitExact(
  counts: number[],
  winRankIdx: number,
): { trips: number; ronInRun: boolean }[] {
  const c = counts.slice();
  const out = new Map<string, { trips: number; ronInRun: boolean }>();

  function dfs(startIdx: number, trips: number, ronInRun: boolean): void {
    let idx = startIdx;
    while (idx < 9 && c[idx] === 0) idx++;
    if (idx === 9) {
      const k = `${trips}:${ronInRun ? 1 : 0}`;
      if (!out.has(k)) out.set(k, { trips, ronInRun });
      return;
    }
    if (c[idx]! >= 3) {
      c[idx]! -= 3;
      dfs(idx, trips + 1, ronInRun);
      c[idx]! += 3;
    }
    if (idx + 2 < 9 && c[idx]! >= 1 && c[idx + 1]! >= 1 && c[idx + 2]! >= 1) {
      c[idx]!--;
      c[idx + 1]!--;
      c[idx + 2]!--;
      const coversWin = winRankIdx >= idx && winRankIdx <= idx + 2;
      dfs(idx, trips, ronInRun || coversWin);
      c[idx]!++;
      c[idx + 1]!++;
      c[idx + 2]!++;
    }
  }

  dfs(0, 0, false);
  return [...out.values()];
}

/**
 * Exact detector for 一條龍 (Pure Straight): 1-2-3, 4-5-6, 7-8-9 of a single
 * suit across exposed chi melds and concealed tiles, with the remaining
 * concealed tiles still forming a valid standard hand.
 */
function findPureStraightTiles(
  concealed: readonly Tile[],
  exposed: readonly Meld[],
): Tile[] | null {
  const segments: readonly [number, number, number][] = [
    [1, 2, 3],
    [4, 5, 6],
    [7, 8, 9],
  ];
  for (const suit of SUITS) {
    const usedExposedIdx = new Set<number>();
    const straightTiles: Tile[] = [];
    const remainingConcealed = [...concealed];
    let concealedRunsUsed = 0;
    let ok = true;

    for (const seg of segments) {
      // First check if an exposed chi already provides this exact segment.
      const meldIdx = exposed.findIndex((m, idx) => {
        if (usedExposedIdx.has(idx) || m.kind !== 'chi' || m.tiles.length !== 3) return false;
        const ranks = m.tiles
          .map((t) => (t.kind === 'suit' && t.suit === suit ? t.rank : -1))
          .sort((a, b) => a - b);
        return ranks[0] === seg[0] && ranks[1] === seg[1] && ranks[2] === seg[2];
      });
      if (meldIdx >= 0) {
        usedExposedIdx.add(meldIdx);
        straightTiles.push(...exposed[meldIdx]!.tiles);
        continue;
      }

      // Otherwise pull the 3 tiles from `remainingConcealed`.
      const pulled: Tile[] = [];
      for (const r of seg) {
        const i = remainingConcealed.findIndex(
          (t) => t.kind === 'suit' && t.suit === suit && t.rank === r,
        );
        if (i < 0) {
          ok = false;
          break;
        }
        pulled.push(remainingConcealed.splice(i, 1)[0]!);
      }
      if (!ok) break;
      straightTiles.push(...pulled);
      concealedRunsUsed++;
    }

    if (!ok) continue;
    // Verify remaining concealed tiles + (exposed + concealedRunsUsed) complete a valid standard hand.
    const remShanten = shanten({
      hand: remainingConcealed,
      exposedMelds: exposed.length + concealedRunsUsed,
      allowSpecial: false,
    });
    if (remShanten === -1) return straightTiles;
  }
  return null;
}

/**
 * 七對子 detection: exactly seven distinct face-pairs in the
 * concealed hand. Every face appears exactly twice; no triplets,
 * runs, or singletons.
 */
function detectSevenPairs(concealed: readonly Tile[]): boolean {
  if (concealed.length !== 14) return false;
  const counts = countFaces(concealed);
  if (counts.size !== 7) return false;
  for (const c of counts.values()) if (c !== 2) return false;
  return true;
}

function pairIsYakuhai(concealed: readonly Tile[], prevailing: Wind, seatWind: Wind): boolean {
  const seen = new Map<string, Tile>();
  for (const t of concealed) {
    const key = t.kind === 'suit' ? `s:${t.suit}:${t.rank}` : `h:${t.honor}`;
    if (seen.has(key)) {
      const pair = seen.get(key)!;
      if (isDragon(pair)) return true;
      if (pair.kind === 'honor' && (pair.honor === prevailing || pair.honor === seatWind)) {
        return true;
      }
    }
    seen.set(key, t);
  }
  return false;
}
