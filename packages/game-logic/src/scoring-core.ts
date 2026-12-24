import {
  detectSevenPairs,
  detectThirteenOrphans,
  findN,
  findPureStraightTiles,
  hasOnlyRunsConcealed,
  isAllTripletsConcealed,
  isMixedOutsideHand,
  isNineGatesShape,
  maxConcealedTriplets,
  pairIsYakuhai,
} from './scoring-patterns.js';
import {
  type FaanBreakdown,
  type GameState,
  SEATS,
  type Seat,
  faanCapOf,
  seatWindFor,
} from './state.js';
import { DRAGONS, WINDS, isHonor, isTerminal, isTerminalOrHonor, sameFace } from './tiles.js';
import type { Tile, Wind } from './tiles.js';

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

/** Total of a breakdown before any table cap; exceeds `ScoreResult.faan` on a limit hand. */
export function rawFaan(breakdown: readonly Pick<FaanBreakdown, 'faan'>[]): number {
  return breakdown.reduce((sum, entry) => sum + entry.faan, 0);
}

/**
 * Hong Kong faan calculation. Scores a flat list of patterns summed with an
 * optional `rules.faanMax` cap (`faanMin` is enforced by callers / `declareWin`).
 */
export function scoreHand(input: ScoringInput): ScoreResult {
  const { state, winner, winningTile, selfDraw, robbingKong } = input;
  const exposed = state.melds[winner];
  const hand = state.hands[winner];
  const effectiveLen = hand.length + exposed.length * 3;
  const concealed = effectiveLen >= 14 ? [...hand] : [...hand, winningTile];
  const breakdown: FaanBreakdown[] = [];

  const allTiles = [...concealed, ...exposed.flatMap((m) => m.tiles)];

  function add(name: string, english: string, faan: number, tiles: Tile[]) {
    breakdown.push({ name, english, faan, tiles });
  }

  if (selfDraw) add('自摸', 'self-draw', 1, [winningTile]);
  if (robbingKong) add('搶槓', 'robbing the kong', 1, [winningTile]);

  const claimedMelds = exposed.filter((m) => m.kind !== 'gang-concealed');
  if (claimedMelds.length === 0) add('門前清', 'concealed hand', 1, [winningTile]);

  if (selfDraw && state.gangReplacementCount >= 2) {
    add('槓上槓', 'double kong replacement', 9, [winningTile]);
  } else if (selfDraw && state.gangReplacementCount === 1) {
    add('槓上開花', 'kong replacement', 2, [winningTile]);
  }

  if (state.wall.length === 0 && state.gangReplacementCount === 0 && !robbingKong) {
    add('海底撈月', 'last tile', 1, [winningTile]);
  }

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
    totalDiscards >= 1 &&
    state.discards[winner].length === 0 &&
    totalMelds === 0
  ) {
    add('人糊', 'blessing of man', 13, allTiles);
  }

  const allHonors = allTiles.every(isHonor);
  if (allHonors) add('字一色', 'all honors', 10, allTiles);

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
  const isNineGates = isNineGatesShape(concealed, exposed.length, suits, hasHonors);
  if (!hasHonors && suits.size === 1) {
    if (isNineGates) {
      add('九蓮寶燈', 'nine gates', 13, allTiles);
    } else {
      add('清一色', 'full flush', 7, allTiles);
    }
  }
  if (hasHonors && suits.size === 1) add('混一色', 'half flush', 3, allTiles);

  const isThirteenOrphans =
    state.rules.allowThirteenOrphans && exposed.length === 0 && detectThirteenOrphans(concealed);
  const isSevenPairs =
    state.rules.allowSevenPairs && exposed.length === 0 && detectSevenPairs(concealed);
  if (isThirteenOrphans) add('十三幺', 'thirteen orphans', 13, allTiles);
  if (isSevenPairs && !isThirteenOrphans) add('七對子', 'seven pairs', 4, allTiles);
  const standardShape = !isThirteenOrphans && !isSevenPairs;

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
  const winFaceCount = concealed.filter((t) => sameFace(t, winningTile)).length;
  const isFourConcealed =
    allTriplets && claimedMelds.length === 0 && (selfDraw || winFaceCount === 2);
  const isFourGangs =
    exposed.length === 4 &&
    exposed.every(
      (m) => m.kind === 'gang-exposed' || m.kind === 'gang-concealed' || m.kind === 'gang-promoted',
    );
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
      if (!selfDraw && claimedMelds.length === 4) {
        add('全求人', 'all melded', 1, allTiles);
      }
    }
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

  const seatTrip = findN(allTiles, (t) => t.kind === 'honor' && t.honor === seatWind, 3);
  if (seatTrip.length === 3) {
    add(`門風 ${seatWind}`, 'seat-wind triplet', 1, seatTrip);
  }

  const raw = rawFaan(breakdown);
  const cap = faanCapOf(state.rules);
  return { faan: cap === null ? raw : Math.min(raw, cap), breakdown };
}
