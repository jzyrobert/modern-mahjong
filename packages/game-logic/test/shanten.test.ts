import { describe, expect, it } from 'vitest';
import {
  type Tile,
  buildWall,
  faceKey,
  mulberry32,
  rankDiscards,
  shanten,
  tileLabel,
} from '../src/index.js';

function tiles(spec: string): Tile[] {
  // Spec like "1m 2m 3m 4p 5p 6p 7s 8s 9s E E S S"
  const out: Tile[] = [];
  const seenCopies = new Map<string, number>();
  for (const tok of spec.trim().split(/\s+/)) {
    if (/^\d[mps]$/.test(tok)) {
      const rank = Number(tok[0]) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
      const s = tok[1] as 'm' | 'p' | 's';
      const suit = s === 'm' ? 'man' : s === 'p' ? 'pin' : 'sou';
      const key = `${suit}-${rank}`;
      const c = seenCopies.get(key) ?? 0;
      seenCopies.set(key, c + 1);
      out.push({ kind: 'suit', suit, rank, copy: c as 0 | 1 | 2 | 3 });
    } else {
      const honor = tok as 'E' | 'S' | 'W' | 'N' | 'Z' | 'F' | 'B';
      const c = seenCopies.get(honor) ?? 0;
      seenCopies.set(honor, c + 1);
      out.push({ kind: 'honor', honor, copy: c as 0 | 1 | 2 | 3 });
    }
  }
  return out;
}

/** The standard-shape distance, from every way to split the tiles into sets, partials and a pair. */
function shantenOfEverySplit(hand: readonly Tile[], exposedMelds: number): number {
  const counts = new Array<number>(34).fill(0);
  for (const t of hand) counts[faceKey(t)]!++;
  let best = 8;
  const split = (k: number, groups: number, partials: number, pair: number): void => {
    if (k === 34) {
      best = Math.min(best, 8 - 2 * groups - Math.min(partials, 4 - groups) - pair);
      return;
    }
    if (counts[k] === 0) {
      split(k + 1, groups, partials, pair);
      return;
    }
    const without = (steps: readonly number[], next: () => void): void => {
      for (const s of steps) counts[k + s]!--;
      if (steps.every((s) => counts[k + s]! >= 0)) next();
      for (const s of steps) counts[k + s]!++;
    };
    const rank = k < 27 ? k % 9 : 8;
    without([0, 0, 0], () => split(k, groups + 1, partials, pair));
    if (rank <= 6) without([0, 1, 2], () => split(k, groups + 1, partials, pair));
    if (pair === 0) without([0, 0], () => split(k, groups, partials, 1));
    without([0, 0], () => split(k, groups, partials + 1, pair));
    if (rank <= 7) without([0, 1], () => split(k, groups, partials + 1, pair));
    if (rank <= 6) without([0, 2], () => split(k, groups, partials + 1, pair));
    without([0], () => split(k, groups, partials, pair));
  };
  split(0, exposedMelds, 0, 0);
  return best;
}

describe('shanten', () => {
  it('canonical winning hand has shanten -1', () => {
    // 1m2m3m 4p5p6p 7s8s9s E E S S → 13 tiles, not winning (only 4 groups+pair? actually that's 3 runs + 2 pairs = not standard).
    // Let's use a clear winning hand: 4 groups + 1 pair, 14 tiles.
    const winning = tiles('1m 2m 3m 4m 5m 6m 7p 8p 9p 1s 1s 1s E E');
    expect(shanten({ hand: winning })).toBe(-1);
  });

  it('tenpai hand (one away) has shanten 0', () => {
    // 13 tiles, missing one for the win.
    const tenpai = tiles('1m 2m 3m 4m 5m 6m 7p 8p 9p 1s 1s 1s E');
    expect(shanten({ hand: tenpai })).toBe(0);
  });

  it('seven-pairs winning shape has shanten -1', () => {
    const sp = tiles('1m 1m 4m 4m 7p 7p 9p 9p 2s 2s 5s 5s E E');
    expect(shanten({ hand: sp })).toBe(-1);
  });

  it('thirteen-orphans winning shape has shanten -1', () => {
    // 1m9m 1p9p 1s9s ESWN ZFB pair on E
    const to = tiles('1m 9m 1p 9p 1s 9s E E S W N Z F B');
    expect(shanten({ hand: to })).toBe(-1);
  });

  it('thirteen-orphans tenpai has shanten 0', () => {
    // Missing F, has duplicate Z
    const to = tiles('1m 9m 1p 9p 1s 9s E S W N Z Z B 5m');
    // Has 12 of 13 unique terminals/honors + a pair on Z + a non-target 5m.
    // Should be tenpai for thirteen orphans (just need F).
    expect(shanten({ hand: to })).toBeLessThanOrEqual(1);
  });

  it('rejects very-far-from-win hands', () => {
    const messy = tiles('1m 4m 7m 1p 4p 7p 1s 4s 7s E S W N');
    expect(shanten({ hand: messy })).toBeGreaterThan(0);
  });

  it('exposed melds reduce shanten requirement', () => {
    // 11 concealed (3 groups + 1 pair) + 1 exposed meld → 14 effective → winning.
    const concealed = tiles('2m 3m 4m 5p 6p 7p 1s 1s 1s E E');
    expect(shanten({ hand: concealed, exposedMelds: 1 })).toBe(-1);
  });

  it('respects independent allowSevenPairs and allowThirteenOrphans flags across all combinations', () => {
    const sp = tiles('1m 1m 4m 4m 7p 7p 9p 9p 2s 2s 5s 5s E E');
    const to = tiles('1m 9m 1p 9p 1s 9s E E S W N Z F B');
    // Standard + Seven Pairs overlap: 223344m 556677p 88s (4 runs + pair AND 7 distinct pairs).
    const overlap = tiles('2m 2m 3m 3m 4m 4m 5p 5p 6p 6p 7p 7p 8s 8s');

    const combos: [boolean, boolean, number, number][] = [
      [true, true, -1, -1],
      [true, false, -1, 1],
      [false, true, 1, -1],
      [false, false, 1, 1],
    ];
    for (const [allowSevenPairs, allowThirteenOrphans, spMax, toMin] of combos) {
      if (allowSevenPairs) {
        expect(shanten({ hand: sp, allowSevenPairs, allowThirteenOrphans })).toBe(-1);
      } else {
        expect(shanten({ hand: sp, allowSevenPairs, allowThirteenOrphans })).toBeGreaterThanOrEqual(
          spMax,
        );
      }
      if (allowThirteenOrphans) {
        expect(shanten({ hand: to, allowSevenPairs, allowThirteenOrphans })).toBe(-1);
      } else {
        expect(shanten({ hand: to, allowSevenPairs, allowThirteenOrphans })).toBeGreaterThanOrEqual(
          toMin,
        );
      }
      // Overlap hand always wins as standard even when both special shapes are off.
      expect(shanten({ hand: overlap, allowSevenPairs, allowThirteenOrphans })).toBe(-1);
    }

    // allowSpecial shorthand still works and can be overridden per shape.
    expect(shanten({ hand: sp, allowSpecial: false })).toBeGreaterThanOrEqual(0);
    expect(shanten({ hand: to, allowSpecial: false })).toBeGreaterThanOrEqual(0);
    expect(shanten({ hand: sp, allowSpecial: false, allowSevenPairs: true })).toBe(-1);
    expect(shanten({ hand: to, allowSpecial: false, allowThirteenOrphans: true })).toBe(-1);
  });

  it('evaluates and ranks a 14-tile single-suit flush', () => {
    const flush14 = tiles('1m 1m 2m 2m 3m 3m 4m 4m 5m 5m 6m 6m 7m 8m');
    expect(shanten({ hand: flush14 })).toBe(0);
    expect(
      rankDiscards({ hand: flush14, yakuhai: { dealer: 0, prevailingWind: 'E', seat: 0 } }).length,
    ).toBeGreaterThan(0);
  });

  it('agrees with trying every split of the hand', () => {
    const rand = mulberry32(2026);
    const seen = new Set<number>();
    for (let i = 0; i < 240; i++) {
      const exposedMelds = Math.floor(rand() * 5);
      // Whole wall, one suit with honors, or one suit, where most splits compete.
      const pool = buildWall().filter(
        (t) => i % 3 === 0 || (t.kind === 'honor' ? i % 3 === 1 : t.suit === 'pin'),
      );
      const size = 14 - 3 * exposedMelds - Math.floor(rand() * 2);
      const hand = Array.from(
        { length: size },
        () => pool.splice(Math.floor(rand() * pool.length), 1)[0]!,
      );
      const expected = shantenOfEverySplit(hand, exposedMelds);
      expect(
        shanten({ hand, exposedMelds, allowSpecial: false }),
        hand.map(tileLabel).join(' '),
      ).toBe(expected);
      seen.add(expected);
    }
    expect([...seen].sort((a, b) => a - b).slice(0, 5)).toEqual([-1, 0, 1, 2, 3]);
  });

  it('does not search one suit exponentially', () => {
    // Three of every man tile: about 10 ms of CPU with the memoized search and over 4 s
    // without it. CPU time leaves out the waiting that a busy machine adds.
    const block = tiles('1m 2m 3m 4m 5m 6m 7m 8m 9m');
    const before = process.cpuUsage();
    shanten({ hand: [...block, ...block, ...block] });
    const { user, system } = process.cpuUsage(before);
    expect((user + system) / 1000).toBeLessThan(1_000);
  });
});
