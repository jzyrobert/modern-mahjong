import { type Meld, faanCapOf } from '@mahjong/game-logic';
import { UNREACHABLE } from './distance.js';
import { endChance, throwRates } from './opponents.js';
import {
  FACES,
  FIRST_HONOR,
  type Plan,
  type PlanKind,
  type Progress,
  type ScoringSeat,
  goalOf,
  isSpecial,
  missingFor,
  plansFor,
  progressOf,
  spareFaces,
} from './plans.js';
import { type PublicPlayerView, unseenCopies } from './view.js';

/** What winning is worth beyond its points, in points, because it ends everybody else's hand. */
const WIN = 3;
/** Points lost when somebody else wins and nobody pays: only the chance to win oneself. */
const LOST_HAND = 0.5;
/** Below 1, doubled payouts count for less than their size, as they come in too rarely to bank on. */
const GREED = 0.7;

/** Share of the usable discards that really come: to win on, for a ready hand, and earlier. */
const RON = 0.9;
const CALL_TO_READY = 0.8;
const EARLY_CALL = 0.7;

/** How much of a second plan's worth survives while the hand is played for another one. */
const RELATED_PLAN = 0.6;
const OTHER_PLAN = 0.3;

/**
 * Usual reach of a hand that is 1, 2, 3... tiles from each kind of plan: unseen tiles that help
 * when drawn, and the same weighted by how readily each opponent throws them. The seven pairs row
 * is raised to how often those hands win, since they often end up as something else.
 */
const USUAL_REACH: Record<PlanKind, { draws: readonly number[]; calls: readonly number[] }> = {
  any: { draws: [5, 14, 24, 33, 42, 48], calls: [13, 15, 22, 23, 23, 22] },
  runs: { draws: [5, 13, 24, 38, 55, 65], calls: [12, 10, 16, 19, 19, 17] },
  triplets: { draws: [3.3, 6.5, 10.5, 14, 17, 21], calls: [12, 14, 15, 14, 13, 12] },
  outside: { draws: [3.3, 7.5, 11, 15, 18, 21], calls: [11, 11, 14, 14, 10, 9] },
  'half-flush': { draws: [3.7, 9, 14, 18, 22, 28], calls: [12, 13, 15, 15, 14, 14] },
  'full-flush': { draws: [3.3, 9, 14, 19, 23, 25], calls: [9, 9, 12, 13, 14, 15] },
  'flush-triplets': { draws: [3.5, 6, 9, 11, 12, 13], calls: [12, 10, 12, 12, 11, 10] },
  straight: { draws: [3.3, 7.5, 12, 17, 21, 24], calls: [8, 6, 9, 11, 12, 12] },
  'seven-pairs': { draws: [3.6, 10.5, 16, 22, 28, 34], calls: [9, 0, 0, 0, 0, 0] },
  'thirteen-orphans': { draws: [4, 6, 10, 14, 21, 29], calls: [14, 0, 0, 0, 0, 0] },
};

/** What one player can see of the table, in the form the estimates below need. */
export interface Position {
  scoring: ScoringSeat;
  /** Copies of each face this player cannot see, and their total. */
  live: Uint8Array;
  unseen: number;
  /** How readily the others throw each face, against the average tile. */
  thrown: readonly number[];
  /** Draws this player still gets if nobody wins. */
  turns: number;
  /** Discards of the others after the last of those draws, which a ready hand can still win on. */
  lastDiscards: number;
  /** Chance that somebody else ends the hand before this player's draw after next, and so on. */
  ended: readonly number[];
}

/** `waiting` is how many other players draw before this one does. */
export function positionOf(pub: PublicPlayerView, waiting: number): Position {
  const live = unseenCopies(pub);
  const turns = Math.max(0, Math.ceil((pub.wallRemaining - waiting) / 4));
  return {
    scoring: pub,
    live,
    unseen: Math.max(
      1,
      live.reduce((sum, n) => sum + n, 0),
    ),
    thrown: throwRates(pub, live),
    turns,
    lastDiscards: Math.max(0, pub.wallRemaining - 4 * turns),
    ended: Array.from({ length: turns + 1 }, (_, turn) => endChance(pub, turn)),
  };
}

/** What a win is worth; doubled payouts count in units of the smallest hand that may win. */
function winValue(faan: number, selfDraw: boolean, { rules }: ScoringSeat): number {
  const scored = Math.min(faan, faanCapOf(rules) ?? 13);
  if (rules.payoutMode !== 'hk-exponential') return WIN + scored;
  return WIN + (selfDraw ? 3 : 2) * 2 ** (GREED * (scored - Math.max(rules.faanMin, 1)));
}

/** What it costs to throw somebody else's winning tile. */
function lossValue(scoring: ScoringSeat): number {
  const { rules } = scoring;
  if (rules.payoutMode !== 'hk-exponential') return LOST_HAND;
  return winValue(rules.faanMin + 1, false, scoring) - WIN;
}

/** The tiles that bring a hand closer: unseen copies, and usable discards of the others. */
interface Reach {
  draws: number;
  calls: number;
}

function reachOf({ missing, faces, draws }: Progress, counts: Uint8Array, pos: Position): Reach {
  let calls = 0;
  for (const f of faces) {
    calls += pos.live[f]! * pos.thrown[f]! * (missing === 1 ? 3 : callers(counts, f));
  }
  return { draws, calls };
}

/** How many of the three opponents' discards of `face` could be called to make a set. */
function callers(counts: Uint8Array, face: number): number {
  if (counts[face]! >= 2) return 3;
  if (face >= FIRST_HONOR) return 0;
  const rank = face % 9;
  const has = (step: number): boolean =>
    rank + step >= 0 && rank + step <= 8 && counts[face + step]! > 0;
  return (has(-2) && has(-1)) || (has(-1) && has(1)) || (has(1) && has(2)) ? 1 : 0;
}

/** How often chasing a plan ends in a win, and what that win is worth on average. */
interface Prospect {
  chance: number;
  worth: number;
}

/**
 * Chance to finish `plan` before the hand ends, and what it then pays.
 * `next` is the reach after the next useful tile; steps beyond it use the plan's usual reach.
 */
function prospect(
  plan: Plan,
  missing: number,
  now: Reach,
  pos: Position,
  closed: boolean,
  next?: Reach,
): Prospect {
  if (now.draws === 0) return { chance: 0, worth: 0 };
  const faan = plan.faan + (closed ? 1 : 0);
  const usual = USUAL_REACH[plan.kind];
  const step = [1];
  let selfDraw = 0;
  let lastChance = 0;
  for (let d = 1; d <= missing; d++) {
    const idx = Math.min(d - 1, usual.draws.length - 1);
    const reach = (d === missing ? now : d === missing - 1 ? next : undefined) ?? {
      draws: usual.draws[idx]!,
      calls: usual.calls[idx]!,
    };
    let calls = reach.calls;
    if (d === 1) calls *= faan >= pos.scoring.rules.faanMin ? RON : 0;
    else calls *= closed ? 0 : d === 2 ? CALL_TO_READY : EARLY_CALL;
    const drawn = Math.min(0.95, reach.draws / pos.unseen);
    const missed = 1 - Math.min(0.95, calls / 3 / pos.unseen);
    const called = 1 - missed ** 3;
    step[d] = 1 - (1 - drawn) * (1 - called);
    if (d > 1) continue;
    selfDraw = pos.turns === 0 ? 0 : drawn / Math.max(1e-9, drawn + (1 - drawn) * called);
    lastChance = 1 - missed ** pos.lastDiscards;
  }
  // win[d]: chance to win from d tiles away with the turns counted so far still to come.
  const win = new Array<number>(missing + 1).fill(0);
  win[0] = 1;
  win[1] = lastChance;
  for (let turn = pos.turns - 1; turn >= 0; turn--) {
    const goesOn = 1 - pos.ended[turn]!;
    for (let d = missing; d >= 1; d--) {
      const forward = d === 1 ? 1 : win[d - 1]! * goesOn;
      win[d] = step[d]! * forward + (1 - step[d]!) * goesOn * win[d]!;
    }
  }
  return {
    chance: win[missing]!,
    worth:
      selfDraw * winValue(faan + 1, true, pos.scoring) +
      (1 - selfDraw) * winValue(faan, false, pos.scoring),
  };
}

/** Reach after the next useful tile, averaged over those tiles, with the best discard each time. */
function reachAfterNext(
  plan: Plan,
  faces: readonly number[],
  counts: Uint8Array,
  pos: Position,
  sets: number,
): Reach {
  const { live } = pos;
  let draws = 0;
  let calls = 0;
  let weight = 0;
  for (const f of faces) {
    const copies = live[f]!;
    counts[f]!++;
    live[f]!--;
    let best: Reach | null = null;
    for (const g of spareFaces(plan, counts, live, sets)) {
      if (g === f) continue;
      counts[g]!--;
      const reach = reachOf(progressOf(plan, counts, live, sets), counts, pos);
      if (!best || reach.draws + reach.calls * 0.7 > best.draws + best.calls * 0.7) best = reach;
      counts[g]!++;
    }
    counts[f]!--;
    live[f]!++;
    if (!best) continue;
    draws += copies * best.draws;
    calls += copies * best.calls;
    weight += copies;
  }
  return { draws: draws / Math.max(1, weight), calls: calls / Math.max(1, weight) };
}

/** A plan of each kind that promises most, with its prospect. */
interface Option extends Prospect {
  plan: Plan;
  progress: Progress;
  reach: Reach;
  closed: boolean;
}

export interface Outlook {
  value: number;
  /** The plan the value mostly rests on; `null` when no legal win is left. */
  plan: Plan | null;
  missing: number;
}

/** Whether every hand that completes `inner` also completes `outer`. */
function covers(outer: Plan, inner: Plan): boolean {
  if (isSpecial(outer.kind) || isSpecial(inner.kind)) return false;
  if ((outer.required & ~inner.required) !== 0) return false;
  if (outer.kind === 'any') return true;
  if (outer.kind === 'triplets') return inner.kind === 'flush-triplets';
  if (outer.kind !== 'half-flush') return false;
  return inner.suits.every((shape, suit) => shape === 'nothing' || outer.suits[suit] !== 'nothing');
}

/** What aiming for `base` is worth, with what the other options add along the way. */
function combined(base: Option, options: Iterable<Option>): number {
  let value = base.chance * base.worth;
  for (const other of options) {
    if (other === base) continue;
    if (covers(base.plan, other.plan)) {
      value += RELATED_PLAN * other.chance * Math.max(0, other.worth - base.worth);
    } else if (covers(other.plan, base.plan)) {
      value += RELATED_PLAN * Math.max(0, other.chance - base.chance) * other.worth;
    } else {
      value += OTHER_PLAN * other.chance * other.worth;
    }
  }
  return value;
}

/**
 * What the closed tiles `counts` are worth next to `melds`. With `targets`, a plan only counts
 * while the hand is no further from it than that.
 */
function outlook(
  counts: Uint8Array,
  melds: readonly Meld[],
  plans: Iterable<Plan>,
  pos: Position,
  targets?: ReadonlyMap<Plan, number>,
): Outlook {
  const sets = 4 - melds.length;
  const options = new Map<string, Option>();
  for (const plan of plans) {
    const limit = targets?.get(plan);
    const progress = progressOf(plan, counts, pos.live, sets, limit);
    if (limit !== undefined && progress.missing > limit) continue;
    const reach = reachOf(progress, counts, pos);
    const key = goalOf(plan);
    for (const closed of [true, false]) {
      if (!(closed ? plan.closed : plan.open)) continue;
      const option: Option = {
        ...prospect(plan, progress.missing, reach, pos, closed),
        plan,
        progress,
        reach,
        closed,
      };
      if (option.chance <= 0) continue;
      const known = options.get(key);
      // Merge disjoint ready waits for the same goal that complete different value triplets
      // (e.g. a shanpon wait on two live yakuhai pairs), so neither wait is undercounted.
      const closedBonus = closed ? 1 : 0;
      const sameRonLegality =
        known !== undefined &&
        known.plan.faan + closedBonus >= pos.scoring.rules.faanMin ===
          plan.faan + closedBonus >= pos.scoring.rules.faanMin;
      if (
        known &&
        known.closed === closed &&
        known.progress.missing === 1 &&
        progress.missing === 1 &&
        known.plan.kind === plan.kind &&
        known.plan.required !== plan.required &&
        sameRonLegality
      ) {
        const mergedFaces = [...known.progress.faces];
        let addedDraws = 0;
        for (const f of progress.faces) {
          if (!mergedFaces.includes(f)) {
            mergedFaces.push(f);
            addedDraws += pos.live[f]!;
          }
        }
        if (addedDraws > 0) {
          const mergedProgress: Progress = {
            missing: 1,
            faces: mergedFaces,
            draws: known.progress.draws + addedDraws,
          };
          const mergedReach = reachOf(mergedProgress, counts, pos);
          const mergedProspect = prospect(
            known.plan.faan <= plan.faan ? known.plan : plan,
            1,
            mergedReach,
            pos,
            closed,
          );
          const merged: Option = {
            chance: mergedProspect.chance,
            worth:
              (known.progress.draws * known.worth + addedDraws * option.worth) /
              mergedProgress.draws,
            plan: known.plan.faan >= plan.faan ? known.plan : plan,
            progress: mergedProgress,
            reach: mergedReach,
            closed,
          };
          if (
            merged.chance * merged.worth >
            Math.max(known.chance * known.worth, option.chance * option.worth)
          ) {
            options.set(key, merged);
            continue;
          }
        }
      }
      if (!known || option.chance * option.worth > known.chance * known.worth) {
        options.set(key, option);
      }
    }
  }
  let base: Option | null = null;
  let value = 0;
  for (const option of options.values()) {
    const total = combined(option, options.values());
    if (total <= value) continue;
    base = option;
    value = total;
  }
  if (!base) return { value, plan: null, missing: Number.POSITIVE_INFINITY };
  const { plan, reach, closed } = base;
  const { missing, faces } = base.progress;
  if (missing === 2 || missing === 3) {
    const next = reachAfterNext(plan, faces, counts, pos, sets);
    const looked = prospect(plan, missing, reach, pos, closed, next);
    value += looked.chance * looked.worth - base.chance * base.worth;
  }
  return { value, plan, missing };
}

/** The plans worth weighing up: the closest ones, and those a tile or two behind. */
function plansWithinReach(
  melds: readonly Meld[],
  counts: Uint8Array,
  pos: Position,
): Map<Plan, number> {
  const missing = new Map<Plan, number>();
  for (const plan of plansFor(melds, counts, pos.scoring, pos.live)) {
    missing.set(plan, missingFor(plan, counts, pos.live, 4 - melds.length));
  }
  const closest = Math.min(...missing.values());
  if (closest >= UNREACHABLE) return new Map();
  const most = closest <= 6 ? Math.min(6, closest + 2) : Math.min(UNREACHABLE - 1, closest + 2);
  for (const [plan, away] of missing) if (away > most) missing.delete(plan);
  return missing;
}

/**
 * Whether a hand that was `before` is nearer to the goal it now follows. An open set that brings
 * it no closer only gives options away, unless it upgrades an equal-distance tsumo-only plan into
 * a higher-faan plan that can win on discards.
 */
export function advances(
  after: Outlook,
  before: Uint8Array,
  melds: readonly Meld[],
  pos: Position,
): boolean {
  const { plan, missing } = after;
  if (!plan) return false;
  const same = plansFor(melds, before, pos.scoring, pos.live).filter(
    (p) => p.open && goalOf(p) === goalOf(plan),
  );
  return same.every((p) => {
    const away = missingFor(p, before, pos.live, 4 - melds.length);
    return (
      away > missing ||
      (away === missing && p.faan < plan.faan && p.faan < pos.scoring.rules.faanMin)
    );
  });
}

/** What a hand is worth before its next draw. */
export function prospects(counts: Uint8Array, melds: readonly Meld[], pos: Position): Outlook {
  return outlook(counts, melds, plansWithinReach(melds, counts, pos).keys(), pos);
}

/** The discard that leaves the most, after what its danger may cost. */
export function bestDiscard(
  counts: Uint8Array,
  melds: readonly Meld[],
  pos: Position,
  danger: readonly number[],
): Outlook & { face: number } {
  const targets = plansWithinReach(melds, counts, pos);
  const loss = lossValue(pos.scoring);
  let best: Outlook & { face: number } = {
    face: -1,
    value: Number.NEGATIVE_INFINITY,
    plan: null,
    missing: Number.POSITIVE_INFINITY,
  };
  for (let face = 0; face < FACES; face++) {
    if (counts[face] === 0) continue;
    counts[face]!--;
    const left = outlook(counts, melds, targets.keys(), pos, targets);
    counts[face]!++;
    const value = left.value * (1 - danger[face]!) - danger[face]! * loss;
    if (value > best.value) best = { ...left, face, value };
  }
  return best;
}
