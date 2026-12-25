/**
 * How many tiles a hand is away from a target shape, fast enough to ask thousands of
 * times per decision. Faces are `faceKey` numbers (0..33) and hands are 34 counts.
 *
 * A `Need` answers, for one suit or for the honors, "how many tiles are missing to form
 * `sets` sets and `pair` pairs here?" at index `sets * 2 + pair`. Needs of separate
 * blocks add up, which is what `joinNeeds` does.
 */
export type Need = Uint8Array;

export const UNREACHABLE = 60;
const NEED_SIZE = 10;

export const NOTHING: Need = Uint8Array.from({ length: NEED_SIZE }, (_, i) =>
  i === 0 ? 0 : UNREACHABLE,
);
const IMPOSSIBLE: Need = new Uint8Array(NEED_SIZE).fill(UNREACHABLE);

/** Entries kept per shape: about 5 MB over all three, on phones and in the server's match rooms. */
const MEMO_LIMIT = 10_000;
const memo = {
  any: new Map<number, Need>(),
  runs: new Map<number, Need>(),
  outside: new Map<number, Need>(),
};

/** Tile counts of one suit packed into a number, with a flag per rank nobody can draw any more. */
export function suitKey(counts: Uint8Array, live: Uint8Array, from: number): number {
  let held = 0;
  let dead = 0;
  for (let i = from; i < from + 9; i++) {
    held = held * 5 + counts[i]!;
    dead = dead * 2 + (live[i] === 0 ? 1 : 0);
  }
  return held * 512 + dead;
}

/** What one more tile of each rank adds to a `suitKey`. */
export const KEY_STEP: readonly number[] = [8, 7, 6, 5, 4, 3, 2, 1, 0].map((n) => 5 ** n * 512);

export function runNeedFor(shape: 'any' | 'runs' | 'outside', key: number): Need {
  const known = memo[shape];
  let need = known.get(key);
  if (!need) {
    need = runNeed(shape, key);
    if (known.size >= MEMO_LIMIT) known.clear();
    known.set(key, need);
  }
  return need;
}

/** A state is the runs begun on the last two ranks (0..2 each), sets (0..4) and pair. */
const STATES = 90;
const stateOf = (earlier: number, last: number, sets: number, pair: number): number =>
  (earlier * 3 + last) * 10 + sets * 2 + pair;
let states = new Uint8Array(STATES);
let nextStates = new Uint8Array(STATES);

function runNeed(shape: 'any' | 'runs' | 'outside', key: number): Need {
  states.fill(UNREACHABLE);
  states[0] = 0;
  for (let rank = 0; rank < 9; rank++) {
    nextStates.fill(UNREACHABLE);
    const held = Math.floor(key / KEY_STEP[rank]!) % 5;
    const most = (key >> (8 - rank)) & 1 ? held : 4;
    const edge = rank === 0 || rank === 8;
    const maxRuns = rank <= 6 && (shape !== 'outside' || rank === 0 || rank === 6) ? 2 : 0;
    const tripletOk = shape === 'any' || (shape === 'outside' && edge);
    const pairOk = shape !== 'outside' || edge;
    // The loops visit the states in `stateOf` order.
    let from = 0;
    for (let earlier = 0; earlier <= 2; earlier++) {
      for (let last = 0; last <= 2; last++) {
        for (let sets = 0; sets <= 4; sets++) {
          for (let pair = 0; pair <= 1; pair++) {
            const missing = states[from++]!;
            if (missing === UNREACHABLE) continue;
            for (let runs = 0; runs <= maxRuns && sets + runs <= 4; runs++) {
              const used = earlier + last + runs;
              if (used > most) break;
              const to = stateOf(last, runs, sets + runs, pair);
              reach(to, missing, used, held);
              if (pair === 0 && pairOk && used + 2 <= most) reach(to + 1, missing, used + 2, held);
              if (tripletOk && sets + runs < 4 && used + 3 <= most) {
                reach(to + 2, missing, used + 3, held);
              }
            }
          }
        }
      }
    }
    [states, nextStates] = [nextStates, states];
  }
  return states.slice(0, NEED_SIZE);
}

function reach(state: number, missing: number, used: number, held: number): void {
  const total = used > held ? missing + used - held : missing;
  if (total < nextStates[state]!) nextStates[state] = total;
}

/**
 * Need of the faces `from..to` when they can only form triplets and pairs. In the bit masks
 * bit 0 is `from`: `required` faces must be triplets, `noTriplet` and `noPair` faces must not
 * be one.
 */
export function tripletNeed(
  counts: Uint8Array,
  live: Uint8Array,
  from: number,
  to: number,
  required = 0,
  noTriplet = 0,
  noPair = 0,
): Need {
  const need = NOTHING.slice();
  for (let face = from; face < to; face++) {
    const bit = 1 << (face - from);
    // Building a set out of nothing is never the short way while any other tile is held.
    if (counts[face] === 0 && !(required & bit)) continue;
    const triplet = noTriplet & bit ? UNREACHABLE : missingCopies(face, 3, counts, live);
    if (required & bit) {
      if (triplet === UNREACHABLE) return IMPOSSIBLE;
      for (let i = NEED_SIZE - 1; i >= 0; i--) {
        need[i] = i >= 2 ? Math.min(UNREACHABLE, need[i - 2]! + triplet) : UNREACHABLE;
      }
      continue;
    }
    const pair = noPair & bit ? UNREACHABLE : missingCopies(face, 2, counts, live);
    if (pair === UNREACHABLE && triplet === UNREACHABLE) continue;
    for (let i = NEED_SIZE - 1; i > 0; i--) {
      let best = need[i]!;
      if (i >= 2) best = Math.min(best, need[i - 2]! + triplet);
      if (i % 2 === 1) best = Math.min(best, need[i - 1]! + pair);
      need[i] = best;
    }
  }
  return need;
}

function missingCopies(face: number, wanted: number, counts: Uint8Array, live: Uint8Array): number {
  const missing = wanted - counts[face]!;
  if (missing <= 0) return 0;
  return missing > live[face]! ? UNREACHABLE : missing;
}

export function joinNeeds(a: Need, b: Need): Need {
  if (a === NOTHING) return b;
  if (b === NOTHING) return a;
  const out = IMPOSSIBLE.slice();
  for (let i = 0; i < NEED_SIZE; i++) {
    const left = a[i]!;
    if (left >= UNREACHABLE) continue;
    for (let j = 0; i + j < NEED_SIZE; j++) {
      if (i % 2 === 1 && j % 2 === 1) continue;
      const sum = left + b[j]!;
      if (sum < out[i + j]!) out[i + j] = sum;
    }
  }
  return out;
}

/** Tiles missing to form `sets` sets and one pair from two blocks together. */
export function handNeed(a: Need, b: Need, sets: number): number {
  let best = UNREACHABLE;
  const target = sets * 2 + 1;
  for (let i = 0; i <= target; i++) {
    const sum = a[i]! + b[target - i]!;
    if (sum < best) best = sum;
  }
  return best;
}
