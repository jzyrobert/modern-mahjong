import {
  buildWall,
  DEFAULT_RULES,
  faanCapOf,
  faceKey,
  type GameState,
  type Meld,
  RULE_PRESETS,
  type RuleConfig,
  scoredHuFaan,
  sevenPairsShanten,
  shanten,
  shuffle,
  soloRulesFrom,
  thirteenOrphansShanten,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { tripletNeed, UNREACHABLE } from '../src/distance.js';
import { publicViewOf } from '../src/index.js';
import { distance } from '../src/nearest.js';
import { positionOf, prospects } from '../src/outlook.js';
import {
  countFaces,
  goalOf,
  missingFor,
  type Plan,
  plansFor,
  progressOf,
  spareFaces,
} from '../src/plans.js';
import { unseenCopies } from '../src/view.js';
import { tiles, turnState } from './table.js';

const wall = buildWall();
const tilesOf = (counts: Uint8Array) =>
  [...counts].flatMap((n, face) => wall.filter((t) => faceKey(t) === face).slice(0, n));

/** Random tiles for seat 0 with up to three random sets on the table, before a draw. */
function randomHand(rules: Partial<RuleConfig>, seed: number): GameState {
  const pool = shuffle(buildWall(), seed);
  const melds: Meld[] = [];
  while (melds.length < seed % 4) {
    const low = faceKey(pool[0]!);
    const kind = (['chi', 'peng', 'gang-concealed'] as const)[(seed + melds.length) % 3]!;
    const faces = {
      chi: [low, low + 1, low + 2],
      peng: [low, low, low],
      'gang-concealed': [low, low, low, low],
    }[kind];
    const rest = [...pool];
    const set = faces.flatMap((face) => {
      const at = rest.findIndex((t) => faceKey(t) === face);
      return at < 0 ? [] : rest.splice(at, 1);
    });
    if (set.length === faces.length && !(kind === 'chi' && (low >= 27 || low % 9 > 6))) {
      melds.push({ kind, tiles: set, from: 1 });
      pool.splice(0, pool.length, ...rest);
    } else pool.push(pool.shift()!);
  }
  const hand = pool.slice(0, 13 - 3 * melds.length);
  const state = turnState(rules, '1m', { melds: { 0: melds, 1: [], 2: [], 3: [] } });
  return { ...state, hands: { ...state.hands, 0: hand } };
}

/** Every hand on the way from `state` to one that is ready for `plan`, if it gets there. */
function* towards(plan: Plan, state: GameState): Generator<Uint8Array> {
  const pub = publicViewOf(state, 0);
  const counts = countFaces(pub.hand);
  const live = unseenCopies(pub);
  const sets = 4 - pub.melds[0].length;
  for (;;) {
    yield counts;
    const { missing, faces } = progressOf(plan, counts, live, sets);
    if (missing === 1 || faces.length === 0) return;
    const drawn = faces[faces.length >> 1]!;
    counts[drawn]!++;
    live[drawn]!--;
    counts[spareFaces(plan, counts, live, sets)[0]!]!--;
  }
}

const ALL_LEFT = new Uint8Array(34).fill(4);

describe('plans', () => {
  it('counts the same missing tiles as the engine does for each shape', () => {
    const rules = soloRulesFrom(DEFAULT_RULES);
    const distances = new Set<number>();
    for (let seed = 0; seed < 80; seed++) {
      const state = randomHand(rules, seed);
      const exposedMelds = state.melds[0].length;
      const plans = plansFor(state.melds[0], countFaces(state.hands[0]), publicViewOf(state, 0));
      for (const counts of towards(plans[seed % plans.length]!, state)) {
        const hand = tilesOf(counts);
        const missing = (kind: Plan['kind']): number =>
          missingFor(plans.find((p) => p.kind === kind)!, counts, ALL_LEFT, 4 - exposedMelds);
        const standard = { allowSevenPairs: false, allowThirteenOrphans: false };
        expect(missing('any')).toBe(shanten({ hand, exposedMelds, ...standard }) + 1);
        distances.add(missing('any'));
        if (exposedMelds > 0) continue;
        expect(missing('seven-pairs')).toBe(sevenPairsShanten(hand) + 1);
        expect(missing('thirteen-orphans')).toBe(thirteenOrphansShanten(hand) + 1);
      }
    }
    expect(distances.size).toBeGreaterThan(6);
  });

  it('never promises faan a finished hand does not score, under any preset', () => {
    const kinds = new Set<Plan['kind']>();
    for (const preset of RULE_PRESETS) {
      const rules = soloRulesFrom({ ...DEFAULT_RULES, ...preset.rules });
      const cap = faanCapOf(rules) ?? Number.POSITIVE_INFINITY;
      for (let seed = 0; seed < 40; seed++) {
        const state = randomHand(rules, seed);
        const melds = state.melds[0];
        const closed = melds.every((m) => m.kind === 'gang-concealed');
        for (const plan of plansFor(melds, countFaces(state.hands[0]), publicViewOf(state, 0))) {
          const counts = [...towards(plan, state)].at(-1)!;
          const { missing, faces } = progressOf(plan, counts, ALL_LEFT, 4 - melds.length);
          if (missing !== 1) continue;
          kinds.add(plan.kind);
          const promised = plan.faan + (closed ? 1 : 0);
          // The table's minimum has to be within reach of a self-draw, which scores one more.
          expect(promised + 1).toBeGreaterThanOrEqual(rules.faanMin);
          const ready = {
            ...state,
            rules: { ...rules, faanMin: 0 as const },
            hands: { ...state.hands, 0: tilesOf(counts) },
          };
          for (const face of faces) {
            const winning = wall.find((t) => faceKey(t) === face)!;
            const faan = scoredHuFaan(ready, 0, winning, false);
            expect(faan).toBeGreaterThanOrEqual(Math.min(promised, cap));
          }
        }
      }
    }
    expect(kinds.size).toBe(10);
  });

  it('counts on 一條龍 only while every open chow fits 123, 456 and 789', () => {
    const rules = { faanMin: 3 as const, extendedYaku: true };
    const straights = (chow: string): Plan[] => {
      const state = turnState(rules, '5678p44s66s5m1m');
      const melds = [{ kind: 'chi' as const, tiles: tiles(chow), from: 3 as const }];
      return plansFor(melds, countFaces(state.hands[0]), publicViewOf(state, 0)).filter(
        (p) => p.kind === 'straight' && p.straight.some((f) => f >= 9 && f < 18),
      );
    };
    expect(straights('123p').length).toBeGreaterThan(0);
    expect(straights('234p').every((p) => p.straight.length === 9)).toBe(true);
  });

  it('includes zero-held live faces in tripletNeed for reachable triplets and flush-triplets hands', () => {
    // 4 triplets in man + 1 off-suit tile (only 4 distinct man/honor faces held; needs a 5th for pair).
    const state = turnState({ faanMin: 5 }, '111222333444m5p');
    const pub = publicViewOf(state, 0);
    const counts = countFaces(pub.hand);
    const live = unseenCopies(pub);
    const flushTriplets = plansFor([], counts, pub, live).find(
      (p) => p.kind === 'flush-triplets' && p.suits[0] === 'triplets',
    )!;
    expect(flushTriplets).toBeDefined();

    // Zero-held man/honor faces are live (>= 2 copies), so exact missing is 2 (pair from scratch).
    expect(missingFor(flushTriplets, counts, live, 4)).toBe(2);
    const prog = progressOf(flushTriplets, counts, live, 4);
    expect(prog.missing).toBe(2);
    expect(prog.draws).toBeGreaterThan(0);

    // If every zero-held man and honor face has only 1 live copy left, no pair can be formed.
    const almostDead = live.slice();
    for (let f = 4; f < 9; f++) almostDead[f] = 1;
    for (let f = 27; f < 34; f++) almostDead[f] = 1;
    expect(missingFor(flushTriplets, counts, almostDead, 4)).toBe(UNREACHABLE);

    // Needing a triplet from a zero-held face requires live >= 3 (live === 2 is unreachable).
    const threeSetsAndPair = countFaces(tiles('11122233344m56p'));
    const twoLive = new Uint8Array(34);
    twoLive[8] = 2; // 9m has only 2 live copies -> enough for pair, not triplet.
    expect(tripletNeed(threeSetsAndPair, twoLive, 0, 9)[9]).toBe(UNREACHABLE);
    twoLive[8] = 3; // 9m has 3 live copies -> exact missing = 3.
    expect(tripletNeed(threeSetsAndPair, twoLive, 0, 9)[9]).toBe(3);
  });

  it('filters dead yakuhai pairs and emits all viable value-triplet subsets without poisoning live pairs', () => {
    const melds: Meld[] = [{ kind: 'chi', tiles: tiles('123m'), from: 3 }];
    const state = turnState({ faanMin: 1 }, '456p789sZZFF', {
      melds: { 0: melds, 1: [], 2: [], 3: [] },
      discards: { 0: [], 1: tiles('Z'), 2: tiles('Z'), 3: [] },
    });
    const pub = publicViewOf(state, 0);
    const counts = countFaces(pub.hand);
    const live = unseenCopies(pub);
    const zBit = 1 << 4;
    const fBit = 1 << 5;

    // Z is dead (2 held + 0 live < 3), F is live (2 held + 2 live >= 3).
    const livePlans = plansFor(melds, counts, pub, live).filter((p) => p.kind === 'any');
    expect(livePlans.some((p) => (p.required & fBit) !== 0)).toBe(true);
    expect(livePlans.every((p) => (p.required & zBit) === 0)).toBe(true);
    const fPlan = livePlans.find((p) => p.required === fBit)!;
    expect(missingFor(fPlan, counts, live, 3)).toBe(1);

    // When both Z and F are live, both {Z} and {F} subsets are emitted and shanpon waits count all 4 copies.
    const bothLiveState = turnState({ faanMin: 1 }, '456p789sZZFF', {
      melds: { 0: melds, 1: [], 2: [], 3: [] },
    });
    const bothPub = publicViewOf(bothLiveState, 0);
    const bothCounts = countFaces(bothPub.hand);
    const bothLive = unseenCopies(bothPub);
    const bothPlans = plansFor(melds, bothCounts, bothPub, bothLive).filter(
      (p) => p.kind === 'any',
    );
    expect(bothPlans.some((p) => p.required === zBit)).toBe(true);
    expect(bothPlans.some((p) => p.required === fBit)).toBe(true);

    // Shanpon on two live value pairs (4 waits: 2 Z + 2 F) beats single value pair + plain pair (2 waits: 2 Z)
    // under faanMin: 3 with an existing 1-faan [BBB] meld (where a plain pair cannot reach 3 faan even on tsumo).
    const shanponMelds: Meld[] = [
      { kind: 'chi', tiles: tiles('123m'), from: 3 },
      { kind: 'peng', tiles: tiles('BBB'), from: 2 },
    ];
    const twoValueState = turnState({ faanMin: 3 }, '456sZZFF', {
      melds: { 0: shanponMelds, 1: [], 2: [], 3: [] },
    });
    const oneValueState = turnState({ faanMin: 3 }, '456sZZ55p', {
      melds: { 0: shanponMelds, 1: [], 2: [], 3: [] },
    });
    const twoPub = publicViewOf(twoValueState, 0);
    const twoCounts = countFaces(twoPub.hand);
    const twoLive = unseenCopies(twoPub);
    const onePub = publicViewOf(oneValueState, 0);
    const oneCounts = countFaces(onePub.hand);
    const oneLive = unseenCopies(onePub);
    expect(distance(twoPub, twoLive, twoCounts, shanponMelds)).toEqual({ missing: 1, draws: 4 });
    expect(distance(onePub, oneLive, oneCounts, shanponMelds)).toEqual({ missing: 1, draws: 2 });
    const bothOutlook = prospects(twoCounts, shanponMelds, positionOf(twoPub, 3));
    const oneOutlook = prospects(oneCounts, shanponMelds, positionOf(onePub, 3));
    expect(bothOutlook.value).toBeGreaterThan(oneOutlook.value * 1.25);
  });

  it('gives distinct goalOf keys to man, pin, and sou straights even after all runs are melded', () => {
    const rules = { faanMin: 3 as const, extendedYaku: true };
    const state = turnState(rules, '123m456p789s55sEE');
    const straightPlans = plansFor([], countFaces(state.hands[0]), publicViewOf(state, 0)).filter(
      (p) => p.kind === 'straight',
    );
    const goals = new Set(straightPlans.map(goalOf));
    expect(goals).toEqual(new Set(['straight0', 'straight1', 'straight2']));

    // Once all 3 chows of pin are melded (`straight: []`), goalOf still identifies suit 1 ('straight1').
    const melds: Meld[] = [
      { kind: 'chi', tiles: tiles('123p'), from: 3 },
      { kind: 'chi', tiles: tiles('456p'), from: 3 },
      { kind: 'chi', tiles: tiles('789p'), from: 3 },
    ];
    const completedState = turnState(rules, '56sEE', {
      melds: { 0: melds, 1: [], 2: [], 3: [] },
    });
    const completedStraight = plansFor(
      melds,
      countFaces(completedState.hands[0]),
      publicViewOf(completedState, 0),
    ).filter((p) => p.kind === 'straight');
    expect(completedStraight.length).toBeGreaterThan(0);
    expect(completedStraight.every((p) => goalOf(p) === 'straight1')).toBe(true);
  });

  it('skips enumerating useful faces in progressOf when missing exceeds maxMissing', () => {
    const state = turnState({ faanMin: 0 }, '147m258p369sESWN');
    const pub = publicViewOf(state, 0);
    const counts = countFaces(pub.hand);
    const live = unseenCopies(pub);
    const anyPlan = plansFor([], counts, pub, live).find((p) => p.kind === 'any')!;

    const full = progressOf(anyPlan, counts, live, 4);
    expect(full.missing).toBeGreaterThan(2);
    expect(full.faces.length).toBeGreaterThan(0);

    const capped = progressOf(anyPlan, counts, live, 4, full.missing - 1);
    expect(capped.missing).toBe(full.missing);
    expect(capped.faces).toEqual([]);
    expect(capped.draws).toBe(0);

    const exact = progressOf(anyPlan, counts, live, 4, full.missing);
    expect(exact).toEqual(full);
  });
});
