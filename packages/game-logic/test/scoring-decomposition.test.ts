import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  type GameState,
  type Meld,
  type RuleConfig,
  type Seat,
  type Tile,
  WINDS,
  applyAction,
  decomposeWinningHand,
  emptyState,
  faceKey,
  findScoringRule,
  formatHandNotation,
  getRulePreset,
  parseHandNotation,
  scoreHand,
  seatWindFor,
  tileFromId,
  tileLabel,
} from '../src/index.js';
import { mulberry32 } from '../src/rng.js';

const FILLER: Tile = { kind: 'suit', suit: 'sou', rank: 5, copy: 3 };

/** Seat 0's win, mid-hand, from notation whose `+` tile is the winning tile. */
function winFrom(notation: string, selfDraw: boolean, rules: Partial<RuleConfig> = {}) {
  const parsed = parseHandNotation(notation);
  if (!parsed.ok || !parsed.winningTile) throw new Error(`bad test hand: ${notation}`);
  const state: GameState = {
    ...emptyState({ ...DEFAULT_RULES, ...rules }),
    hands: { 0: parsed.concealed, 1: [], 2: [], 3: [] },
    melds: { 0: parsed.melds, 1: [], 2: [], 3: [] },
    discards: { 0: [FILLER], 1: [], 2: [], 3: [] },
    wall: [FILLER],
  };
  return { state, winner: 0 as const, winningTile: parsed.winningTile, selfDraw };
}

describe('scoring — one reading per hand', () => {
  // 111222333 reads as three triplets or as three 123 runs, never as both.
  it.each([
    {
      hand: '111222333m S [999p] + S',
      selfDraw: false,
      rules: {},
      expected: ['對對和 3'],
    },
    {
      hand: '111222333m 999p E + E',
      selfDraw: true,
      rules: {},
      expected: ['自摸 1', '門前清 1', '四暗刻 8'],
    },
    {
      hand: '111222333m N [456p] + N',
      selfDraw: false,
      rules: getRulePreset('competitive-east').rules,
      expected: ['三暗刻 2'],
    },
  ])('$hand scores $expected', ({ hand, selfDraw, rules, expected }) => {
    const { breakdown } = scoreHand(winFrom(hand, selfDraw, rules));
    expect(breakdown.map((e) => `${e.name} ${e.faan}`)).toEqual(expected);
  });

  it('rejects a win whose best reading is below the table minimum', () => {
    const { rules } = getRulePreset('competitive-east');
    const { state, winningTile } = winFrom('111222333m N [456p] + N', false, rules);
    const claiming: GameState = {
      ...state,
      phase: 'awaitingClaims',
      turn: 2,
      lastDiscard: { tile: winningTile, from: 2 },
      discards: { ...state.discards, 2: [winningTile] },
    };
    expect(() => applyAction(claiming, { t: 'declareWin', seat: 0, selfDraw: false })).toThrow(
      'below faan minimum (2 < 3)',
    );
  });

  it('shows the groups that were scored, which depend on how the hand was won', () => {
    const groups = (selfDraw: boolean) => {
      const { state, winningTile } = winFrom('11122333m 456p 88s + 2m', selfDraw, {
        extendedYaku: true,
      });
      const win = { winningTile, selfDraw, seatWind: 'E', prevailingWind: 'E' } as const;
      const hand = [...state.hands[0], winningTile];
      const shown = decomposeWinningHand(hand, [], state.rules, win);
      if (shown?.kind !== 'standard') throw new Error('expected a standard hand');
      return shown.groups.map((g) => g.type);
    };
    // Self-drawn, 222m is the third concealed triplet (三暗刻 2). Claimed from a
    // discard it is not, so the all-runs reading (平和 1) is worth more.
    expect(groups(true)).toEqual(['triplet', 'triplet', 'triplet', 'run']);
    expect(groups(false)).toEqual(['run', 'run', 'run', 'run']);
  });
});

/** The patterns that depend on how the tiles are split into sets and a pair. */
const SHAPE_PATTERNS = ['全帶么', '對對和', '四暗刻', '三暗刻', '一條龍', '平和'];

const SETS: readonly (readonly number[])[] = [
  ...Array.from({ length: 34 }, (_, f) => [f, f, f]),
  ...Array.from({ length: 27 }, (_, f) => [f, f + 1, f + 2]).filter(([f]) => f! % 9 < 7),
];

function without(faces: readonly number[], taken: readonly number[]): number[] | null {
  const left = [...faces];
  for (const face of taken) {
    const at = left.indexOf(face);
    if (at < 0) return null;
    left.splice(at, 1);
  }
  return left;
}

interface Split {
  pair: number;
  sets: (readonly number[])[];
}

/** Every split of `faces` into a pair and sets, by trying all of them. */
function allSplits(faces: readonly number[]): Split[] {
  const cover = (left: readonly number[], from: number): (readonly number[])[][] =>
    left.length === 0
      ? [[]]
      : SETS.slice(from).flatMap((set, i) => {
          const rest = without(left, set);
          return rest ? cover(rest, from + i).map((more) => [set, ...more]) : [];
        });
  return [...new Set(faces)].flatMap((pair) => {
    const rest = without(faces, [pair, pair]);
    return rest ? cover(rest, 0).map((sets) => ({ pair, sets })) : [];
  });
}

interface RandomWin {
  concealed: Tile[];
  melds: Meld[];
  winningTile: Tile;
  selfDraw: boolean;
  winner: Seat;
  prevailingWind: (typeof WINDS)[number];
  rules: RuleConfig;
}

/** A random standard win; half of them start from three consecutive triplets. */
function randomWin(rand: () => number): RandomWin {
  const pick = <T>(from: readonly T[]): T => from[Math.floor(rand() * from.length)]!;
  const used = new Uint8Array(34);
  const deal = (faces: readonly number[]): Tile[] | null => {
    const next = [...used];
    const tiles = faces.map((face) => ({ face, copy: next[face]!++ }));
    if (tiles.some(({ copy }) => copy > 3)) return null;
    used.set(next);
    return tiles.map(({ face, copy }) => tileFromId(face * 4 + copy));
  };

  const start = pick(SETS.slice(34))[0]!;
  const sets = rand() < 0.5 ? [0, 1, 2].map((i) => deal(Array(3).fill(start + i))!) : [];
  while (sets.length < 4) {
    const last = sets[sets.length - 1]?.map(faceKey);
    const set = deal(last && rand() < 0.3 ? last : pick(rand() < 0.5 ? SETS : SETS.slice(34)));
    if (set) sets.push(set);
  }
  let pair: Tile[] | null = null;
  while (!pair) {
    const face = Math.floor(rand() * 34);
    pair = deal([face, face]);
  }

  const concealed = [...pair];
  const melds: Meld[] = [];
  for (const set of sets) {
    const face = faceKey(set[0]!);
    const isTriplet = faceKey(set[1]!) === face;
    if (rand() < 0.75) {
      concealed.push(...set);
    } else if (!isTriplet) {
      melds.push({ kind: 'chi', tiles: set, from: 3 });
    } else {
      const fourth = rand() < 0.4 ? deal([face]) : null;
      if (!fourth) melds.push({ kind: 'peng', tiles: set, from: 2 });
      else if (rand() < 0.5) melds.push({ kind: 'gang-concealed', tiles: [...set, ...fourth] });
      else melds.push({ kind: 'gang-exposed', tiles: [...set, ...fourth], from: 2 });
    }
  }
  return {
    concealed,
    melds,
    winningTile: pick(concealed),
    selfDraw: rand() < 0.5,
    winner: pick([0, 1, 2, 3] as const),
    prevailingWind: pick(WINDS),
    rules: { ...DEFAULT_RULES, extendedYaku: rand() < 0.5 },
  };
}

/** The shape patterns of `split`, one list per group the winning tile may have completed. */
function patternsOf(split: Split, win: RandomWin): string[][] {
  const { melds, selfDraw, winner, prevailingWind, rules } = win;
  const winFace = faceKey(win.winningTile);
  const pairTile = tileFromId(split.pair * 4);
  const isValuePair =
    pairTile.kind === 'honor' &&
    ['Z', 'F', 'B', prevailingWind, seatWindFor(0, winner)].includes(pairTile.honor);
  const isOutside = (face: number) => face >= 27 || face % 9 === 0 || face % 9 === 8;
  const isTriplet = (set: readonly number[]) => set[0] === set[1];

  const pair = [split.pair, split.pair];
  const sets = [
    ...split.sets,
    ...melds.map((m) => m.tiles.map(faceKey).sort((a, b) => a - b)),
  ] as (readonly number[])[];
  // 字一色, 清么九, 混么九 and 四槓子 stand in for the weaker patterns they imply.
  const allOutside = [pair, ...sets].flat().every(isOutside);
  const allGangs = melds.length === 4 && melds.every((m) => m.tiles.length === 4);

  const completed = [pair, ...split.sets].filter((group) => group.includes(winFace));
  return (selfDraw ? [null] : completed).map((claimed) => {
    const hidden =
      split.sets.filter((set) => isTriplet(set) && set !== claimed).length +
      melds.filter((m) => m.kind === 'gang-concealed').length;
    const out: string[] = [];
    if ([pair, ...sets].every((group) => group.some(isOutside)) && !allOutside) out.push('全帶么');
    if (sets.every(isTriplet) && hidden < 4 && !allOutside && !allGangs) out.push('對對和');
    if (hidden === 4) out.push('四暗刻');
    if (rules.extendedYaku && hidden === 3) out.push('三暗刻');
    const hasStraight = [0, 9, 18].some((suit) =>
      [0, 3, 6].every((low) => sets.some((set) => !isTriplet(set) && set[0] === suit + low)),
    );
    if (rules.extendedYaku && hasStraight) out.push('一條龍');
    if (!sets.some(isTriplet) && !isValuePair) out.push('平和');
    return out;
  });
}

const faanOf = (patterns: readonly string[]) =>
  patterns.reduce((sum, name) => sum + findScoringRule(name)!.faan, 0);

describe('scoring — property: every breakdown comes from the best single reading', () => {
  it('matches an exhaustive search over all splits of random winning hands', () => {
    const rand = mulberry32(20_241);
    let ambiguous = 0;
    let sevenPairs = 0;
    for (let i = 0; i < 3_000; i++) {
      const win = randomWin(rand);
      const { concealed, melds, winningTile, selfDraw, winner, prevailingWind, rules } = win;
      const by = <T>(value: T[]) => ({ 0: [], 1: [], 2: [], 3: [], [winner]: value });
      const state: GameState = {
        ...emptyState(rules),
        prevailingWind,
        hands: by(concealed),
        melds: by(melds),
        discards: by([FILLER, FILLER]),
        wall: [FILLER],
      };
      const label = `${formatHandNotation(concealed, melds)}, ${
        selfDraw ? 'self-draw' : 'ron'
      } ${tileLabel(winningTile)}`;

      const { breakdown } = scoreHand({ state, winner, winningTile, selfDraw });
      const scored = SHAPE_PATTERNS.filter((name) => breakdown.some((e) => e.name === name));
      const options = allSplits(concealed.map(faceKey)).map((split) => patternsOf(split, win));
      const values = options.flat().map(faanOf);
      const best = Math.max(...values);
      if (new Set(values).size > 1) ambiguous++;

      const shown = decomposeWinningHand(concealed, melds, rules, {
        winningTile,
        selfDraw,
        seatWind: seatWindFor(0, winner),
        prevailingWind,
      });
      if (breakdown.some((e) => e.name === '七對子')) {
        sevenPairs++;
        expect(scored, label).toEqual([]);
        expect(shown?.kind, label).toBe('seven-pairs');
        expect(faanOf(['七對子']), label).toBeGreaterThan(best);
        continue;
      }

      expect(faanOf(scored), label).toBe(best);
      if (shown?.kind !== 'standard') throw new Error(`not decomposed: ${label}`);
      const shownSplit: Split = {
        pair: faceKey(shown.pair[0]),
        sets: shown.groups.slice(0, 4 - melds.length).map((g) => g.tiles.map(faceKey)),
      };
      expect(patternsOf(shownSplit, win), label).toContainEqual(scored);
    }
    expect(ambiguous).toBeGreaterThan(500);
    expect(sevenPairs).toBeGreaterThan(5);
  });
});
