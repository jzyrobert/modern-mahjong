import {
  DEFAULT_RULES,
  type GameState,
  type Meld,
  RULE_PRESETS,
  type RuleConfig,
  buildWall,
  faanCapOf,
  faceKey,
  scoredHuFaan,
  sevenPairsShanten,
  shanten,
  shuffle,
  soloRulesFrom,
  thirteenOrphansShanten,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { publicViewOf } from '../src/index.js';
import {
  type Plan,
  countFaces,
  missingFor,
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
});
