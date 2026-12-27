import {
  faceKey,
  HONORS,
  isYakuhaiFace,
  type Meld,
  type RuleConfig,
  type Seat,
  seatWindFor,
  type Tile,
  type Wind,
} from '@mahjong/game-logic';
import {
  handNeed,
  joinNeeds,
  KEY_STEP,
  type Need,
  NOTHING,
  runNeedFor,
  suitKey,
  tripletNeed,
  UNREACHABLE,
} from './distance.js';

export const FACES = 34;
export const FIRST_HONOR = 27;
const ALL_HONORS = 0x7f;

/** Which sets and pairs a suit may contribute; `outside` sets all hold a 1 or a 9. */
type SuitShape = 'any' | 'runs' | 'outside' | 'triplets' | 'nothing';

export type PlanKind =
  | 'any'
  | 'runs'
  | 'triplets'
  | 'half-flush'
  | 'full-flush'
  | 'flush-triplets'
  | 'outside'
  | 'straight'
  | 'seven-pairs'
  | 'thirteen-orphans';

/**
 * A shape to aim for, and the faan it is sure to score. `plansFor` only returns shapes that
 * reach the table's minimum, so progress towards a plan is progress towards a legal win.
 */
export interface Plan {
  kind: PlanKind;
  /** What each suit may contribute. */
  suits: readonly SuitShape[];
  /** Honors that must, may not be a triplet, and may not be the pair (bit 0 is East). */
  required: number;
  noTriplet: number;
  noPair: number;
  /** Faces the closed hand still has to run through for 一條龍. */
  straight: readonly number[];
  /** Suit (0..2) for a 一條龍 plan, even once all three runs are already melded. */
  straightSuit?: number;
  /** Faan on a discard, not counting 門前清. A self-draw scores one more. */
  faan: number;
  /** Whether it is worth enough when the hand stays closed, and when it is opened. */
  closed: boolean;
  open: boolean;
}

/** The public facts that decide what a hand scores for one player. */
export interface ScoringSeat {
  rules: RuleConfig;
  seat: Seat;
  dealer: Seat;
  prevailingWind: Wind;
}

const suitsOf = (shape: SuitShape): readonly SuitShape[] => [shape, shape, shape];
const oneSuit = (suit: number, shape: SuitShape): readonly SuitShape[] =>
  [0, 1, 2].map((s) => (s === suit ? shape : 'nothing'));

export function plansFor(
  melds: readonly Meld[],
  held: Uint8Array,
  scoring: ScoringSeat,
  live?: Uint8Array,
): Plan[] {
  const { rules } = scoring;
  const extended = rules.extendedYaku === true;
  const values = honorValues(scoring);
  const meldLows = melds.map((m) => Math.min(...m.tiles.map(faceKey)));
  const meldFaan = meldLows.reduce((sum, low) => sum + (values[low - FIRST_HONOR] ?? 0), 0);
  const stillClosed = melds.every((m) => m.kind === 'gang-concealed');
  const honorMeld = meldLows.some((low) => low >= FIRST_HONOR);
  const noChi = melds.every((m) => m.kind !== 'chi');
  const onlyChi = melds.every((m) => m.kind === 'chi');
  const outside = melds.every((m) => m.tiles.some((t) => t.kind === 'honor' || t.rank % 8 === 1));
  const valueTriplets = cheapestValueTriplets(values, held, live);
  const valueHonors = values.reduce((mask, faan, h) => (faan > 0 ? mask | (1 << h) : mask), 0);

  const plans: Plan[] = [];
  const add = (
    kind: PlanKind,
    suits: readonly SuitShape[],
    faan: number,
    honors: 'sets' | 'plain-pair' | 'none',
    straight: readonly number[] = [],
    straightSuit?: number,
  ): void => {
    const sufficient: number[] = [];
    for (const triplets of honors === 'sets' ? valueTriplets : [NO_TRIPLETS]) {
      // Further value triplets only slow down a hand that can already win on any discard.
      if (sufficient.some((mask) => (triplets.mask & mask) === mask)) continue;
      const total = faan + meldFaan + triplets.faan;
      const closed = stillClosed && total + 2 >= rules.faanMin;
      const open = total + 1 >= rules.faanMin && !isSpecial(kind);
      if (closed || open) {
        plans.push({
          kind,
          suits,
          required: triplets.mask,
          noTriplet: honors === 'sets' ? 0 : ALL_HONORS,
          noPair: honors === 'none' ? ALL_HONORS : honors === 'plain-pair' ? valueHonors : 0,
          straight,
          ...(straightSuit !== undefined ? { straightSuit } : {}),
          faan: total,
          closed,
          open,
        });
      }
      if (total >= rules.faanMin) sufficient.push(triplets.mask);
    }
  };

  add('any', suitsOf('any'), 0, 'sets');
  if (onlyChi) add('runs', suitsOf('runs'), 1, 'plain-pair');
  if (noChi) add('triplets', suitsOf('triplets'), 3, 'sets');
  if (outside) add('outside', suitsOf('outside'), 2, 'sets');
  if (extended && !honorMeld) {
    add('any', suitsOf('any'), 1, 'none');
    if (onlyChi) add('runs', suitsOf('runs'), 2, 'none');
  }
  for (let suit = 0; suit < 3; suit++) {
    if (meldLows.every((low) => low >= FIRST_HONOR || Math.floor(low / 9) === suit)) {
      add('half-flush', oneSuit(suit, 'any'), 3, 'sets');
      if (noChi) add('flush-triplets', oneSuit(suit, 'triplets'), 6, 'sets');
      if (!honorMeld) add('full-flush', oneSuit(suit, 'any'), extended ? 8 : 7, 'none');
    }
    const straight = extended ? straightFaces(melds, meldLows, suit) : null;
    if (straight) {
      add('straight', suitsOf('any'), 2, 'sets', straight, suit);
      if (onlyChi) add('straight', suitsOf('runs'), 3, 'plain-pair', straight, suit);
      if (!honorMeld) add('straight', suitsOf('any'), 3, 'none', straight, suit);
      if (!honorMeld && onlyChi) add('straight', suitsOf('runs'), 4, 'none', straight, suit);
    }
  }
  if (melds.length === 0) {
    if (rules.allowSevenPairs) add('seven-pairs', suitsOf('any'), 4, 'none');
    if (rules.allowThirteenOrphans) add('thirteen-orphans', suitsOf('any'), 13, 'none');
  }
  return plans;
}

export const isSpecial = (kind: PlanKind): boolean =>
  kind === 'seven-pairs' || kind === 'thirteen-orphans';

/** The shape a plan is after, whichever value triplets it counts on. */
export const goalOf = (plan: Plan): string => {
  if (isSpecial(plan.kind)) return plan.kind;
  if (plan.kind === 'straight') {
    const suit =
      plan.straightSuit ?? (plan.straight.length > 0 ? Math.floor(plan.straight[0]! / 9) : 0);
    return `${plan.kind}${suit}`;
  }
  return `${plan.kind}${plan.suits.findIndex((shape) => shape !== 'nothing')}`;
};

const NO_TRIPLETS = { mask: 0, faan: 0 };

/** Faan of a triplet of each honor, East first. */
function honorValues({ dealer, prevailingWind, seat }: ScoringSeat): number[] {
  const seatWind = seatWindFor(dealer, seat);
  return HONORS.map((honor) => {
    const tile: Tile = { kind: 'honor', honor, copy: 0 };
    if (!isYakuhaiFace(tile, { dealer, prevailingWind, seat })) return 0;
    return honor === prevailingWind && honor === seatWind ? 2 : 1;
  });
}

/** Viable subsets of none, one, two or three live value triplets from this hand. */
function cheapestValueTriplets(
  values: readonly number[],
  held: Uint8Array,
  live?: Uint8Array,
): { mask: number; faan: number }[] {
  const honors = [0, 1, 2, 3, 4, 5, 6]
    .filter((h) => {
      const count = held[FIRST_HONOR + h]!;
      if (values[h]! <= 0 || count <= 0) return false;
      return live === undefined || count + live[FIRST_HONOR + h]! >= 3;
    })
    .sort(
      (a, b) =>
        held[FIRST_HONOR + b]! - held[FIRST_HONOR + a]! ||
        values[b]! - values[a]! ||
        (live ? live[FIRST_HONOR + b]! - live[FIRST_HONOR + a]! : 0),
    );
  const steps: { mask: number; faan: number }[] = [NO_TRIPLETS];
  const limit = Math.min(3, honors.length);
  const emit = (start: number, left: number, mask: number, faan: number): void => {
    if (left === 0) {
      steps.push({ mask, faan });
      return;
    }
    for (let i = start; i <= honors.length - left; i++) {
      const h = honors[i]!;
      emit(i + 1, left - 1, mask | (1 << h), faan + values[h]!);
    }
  };
  for (let size = 1; size <= limit; size++) emit(0, size, 0, 0);
  return steps;
}

/**
 * Faces a 一條龍 in `suit` still needs next to these melds, or `null` when more than one meld
 * is not its 123, 456 or 789.
 */
function straightFaces(
  melds: readonly Meld[],
  meldLows: readonly number[],
  suit: number,
): number[] | null {
  const missing = new Set([0, 3, 6]);
  let others = 0;
  melds.forEach((m, i) => {
    if (m.kind !== 'chi' || !missing.delete(meldLows[i]! - suit * 9)) others++;
  });
  if (others > 1) return null;
  return [...missing].flatMap((low) => [0, 1, 2].map((i) => suit * 9 + low + i));
}

export function countFaces(tiles: readonly Tile[]): Uint8Array {
  const counts = new Uint8Array(FACES);
  for (const t of tiles) counts[faceKey(t)]!++;
  return counts;
}

function blockNeed(plan: Plan, counts: Uint8Array, live: Uint8Array, block: number): Need {
  if (block < 3) {
    const shape = plan.suits[block]!;
    const from = block * 9;
    if (shape === 'nothing') return NOTHING;
    if (shape === 'triplets') return tripletNeed(counts, live, from, from + 9);
    return runNeedFor(shape, suitKey(counts, live, from));
  }
  const { required, noTriplet, noPair } = plan;
  return tripletNeed(counts, live, FIRST_HONOR, FACES, required, noTriplet, noPair);
}

/** Distance of a hand to a plan, and the cheap way to ask again after one face changed. */
interface Reading {
  /** Tiles still missing; 1 is a ready hand. */
  missing: number;
  /** The distance with one more (`change` 1) or one less (-1) copy of `face`. */
  after(face: number, change: 1 | -1): number;
}

const blockOf = (face: number): number => (face < FIRST_HONOR ? Math.floor(face / 9) : 3);

function readHand(plan: Plan, counts: Uint8Array, live: Uint8Array, sets: number): Reading {
  if (isSpecial(plan.kind)) {
    return {
      missing: missingFor(plan, counts, live, sets),
      after(face, change) {
        counts[face]! += change;
        const missing = missingFor(plan, counts, live, sets);
        counts[face]! -= change;
        return missing;
      },
    };
  }
  const { rest: held, missing: straight } = besidesStraight(plan, counts, live);
  if (straight >= UNREACHABLE) {
    return { missing: UNREACHABLE, after: () => UNREACHABLE };
  }
  const others = sets - plan.straight.length / 3;
  const needs = [0, 1, 2, 3].map((block) => blockNeed(plan, held, live, block));
  const low = joinNeeds(needs[0]!, needs[1]!);
  const high = joinNeeds(needs[2]!, needs[3]!);
  const missing = Math.min(UNREACHABLE, straight + handNeed(low, high, others));
  const rests: Need[] = [];
  const keys: number[] = [];
  const restOf = (block: number): Need =>
    block < 2 ? joinNeeds(needs[1 - block]!, high) : joinNeeds(low, needs[5 - block]!);
  return {
    missing,
    after(face, change) {
      // The straight takes the first copy of each of its tiles.
      if (plan.straight.includes(face) && counts[face] === (change === 1 ? 0 : 1)) {
        return change === -1 && live[face] === 0 ? UNREACHABLE : missing - change;
      }
      const block = blockOf(face);
      rests[block] ??= restOf(block);
      const rest = rests[block];
      const shape = plan.suits[block];
      if (shape === undefined || shape === 'triplets' || shape === 'nothing') {
        held[face]! += change;
        const need = blockNeed(plan, held, live, block);
        held[face]! -= change;
        return straight + handNeed(rest, need, others);
      }
      keys[block] ??= suitKey(held, live, block * 9);
      const key = keys[block] + change * KEY_STEP[face % 9]!;
      return straight + handNeed(rest, runNeedFor(shape, key), others);
    },
  };
}

/** What is held beyond one copy of each tile of the plan's 一條龍, and how many of those it lacks. */
function besidesStraight(
  plan: Plan,
  counts: Uint8Array,
  live: Uint8Array,
): { rest: Uint8Array; missing: number } {
  if (plan.straight.length === 0) return { rest: counts, missing: 0 };
  const rest = counts.slice();
  let missing = 0;
  for (const f of plan.straight) {
    if (rest[f]! > 0) rest[f]!--;
    else if (live[f] === 0) return { rest, missing: UNREACHABLE };
    else missing++;
  }
  return { rest, missing };
}

/** Tiles still missing for `plan` when the closed hand has `sets` sets to form. */
export function missingFor(plan: Plan, counts: Uint8Array, live: Uint8Array, sets: number): number {
  if (plan.kind === 'seven-pairs') return missingPairs(counts);
  if (plan.kind === 'thirteen-orphans') return missingOrphans(counts, live);
  const { rest, missing } = besidesStraight(plan, counts, live);
  if (missing >= UNREACHABLE) return UNREACHABLE;
  const low = joinNeeds(blockNeed(plan, rest, live, 0), blockNeed(plan, rest, live, 1));
  const high = joinNeeds(blockNeed(plan, rest, live, 2), blockNeed(plan, rest, live, 3));
  return Math.min(UNREACHABLE, missing + handNeed(low, high, sets - plan.straight.length / 3));
}

function missingPairs(counts: Uint8Array): number {
  let pairs = 0;
  let kinds = 0;
  for (const n of counts) {
    if (n >= 1) kinds++;
    if (n >= 2) pairs++;
  }
  return 7 - Math.min(7, pairs) + Math.max(0, 7 - kinds);
}

function missingOrphans(counts: Uint8Array, live: Uint8Array): number {
  let kinds = 0;
  let pair = 0;
  for (let f = 0; f < FACES; f++) {
    if (f < FIRST_HONOR && f % 9 !== 0 && f % 9 !== 8) continue;
    if (counts[f]! >= 1) kinds++;
    else if (live[f] === 0) return UNREACHABLE;
    if (counts[f]! >= 2) pair = 1;
  }
  return 14 - kinds - pair;
}

export interface Progress {
  missing: number;
  /** Faces that bring the hand one tile closer. */
  faces: number[];
  /** Unseen copies of those faces. */
  draws: number;
}

/** Distance and useful tiles of a hand for `plan`. Skips useful faces when `missing > maxMissing`. */
export function progressOf(
  plan: Plan,
  counts: Uint8Array,
  live: Uint8Array,
  sets: number,
  maxMissing = UNREACHABLE - 1,
): Progress {
  const reading = readHand(plan, counts, live, sets);
  const { missing } = reading;
  const progress: Progress = { missing, faces: [], draws: 0 };
  if (missing === 0 || missing > maxMissing || missing >= UNREACHABLE) return progress;
  for (let f = 0; f < FACES; f++) {
    if (
      live[f] === 0 ||
      plan.suits[blockOf(f)] === 'nothing' ||
      !connects(counts, f, missing, plan)
    )
      continue;
    if (reading.after(f, 1) >= missing) continue;
    progress.faces.push(f);
    progress.draws += live[f]!;
  }
  return progress;
}

/** Faces that can be thrown from a hand without moving it further from `plan`. */
export function spareFaces(
  plan: Plan,
  counts: Uint8Array,
  live: Uint8Array,
  sets: number,
): number[] {
  const reading = readHand(plan, counts, live, sets);
  const faces: number[] = [];
  for (let f = 0; f < FACES; f++) {
    if (counts[f]! > 0 && reading.after(f, -1) === reading.missing) faces.push(f);
  }
  return faces;
}

/** A lone face only helps a hand that is short of tiles to build sets around. */
function connects(counts: Uint8Array, face: number, missing: number, plan: Plan): boolean {
  if (
    missing > 3 ||
    (missing >= 2 && (plan.kind === 'triplets' || plan.kind === 'flush-triplets')) ||
    isSpecial(plan.kind) ||
    plan.straight.length > 0 ||
    counts[face]! > 0
  )
    return true;
  if (face >= FIRST_HONOR) return false;
  const rank = face % 9;
  for (let step = -2; step <= 2; step++) {
    if (rank + step >= 0 && rank + step <= 8 && counts[face + step]! > 0) return true;
  }
  return false;
}
