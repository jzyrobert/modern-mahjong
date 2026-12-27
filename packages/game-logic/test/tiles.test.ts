import { describe, expect, it } from 'vitest';
import {
  TOTAL_TILES,
  type Tile,
  buildWall,
  faceKey,
  sameFace,
  sameTile,
  shuffle,
  tileFromId,
  tileId,
  tileLabel,
} from '../src/index.js';

describe('tile model', () => {
  it('builds exactly 136 tiles', () => {
    const wall = buildWall();
    expect(wall.length).toBe(TOTAL_TILES);
  });

  it('every tile has a unique id', () => {
    const wall = buildWall();
    const ids = new Set(wall.map(tileId));
    expect(ids.size).toBe(136);
    for (const id of ids) {
      expect(id).toBeGreaterThanOrEqual(0);
      expect(id).toBeLessThan(136);
    }
  });

  it('tileId / tileFromId roundtrip', () => {
    for (const t of buildWall()) {
      expect(sameTile(tileFromId(tileId(t)), t)).toBe(true);
    }
  });

  it('tileFromId throws RangeError for out-of-range or non-integer ids', () => {
    expect(() => tileFromId(-1)).toThrow(RangeError);
    expect(() => tileFromId(136)).toThrow(RangeError);
    expect(() => tileFromId(1.5)).toThrow(RangeError);
    expect(() => tileFromId(Number.NaN)).toThrow(RangeError);
  });

  it('sameFace ignores copy index but distinguishes face', () => {
    const w = buildWall();
    const fiveMan = w.find((t) => t.kind === 'suit' && t.suit === 'man' && t.rank === 5)!;
    const fiveManAgain = w.find(
      (t) => t.kind === 'suit' && t.suit === 'man' && t.rank === 5 && t.copy !== fiveMan.copy,
    )!;
    const sixMan = w.find((t) => t.kind === 'suit' && t.suit === 'man' && t.rank === 6)!;
    expect(sameFace(fiveMan, fiveManAgain)).toBe(true);
    expect(sameFace(fiveMan, sixMan)).toBe(false);
  });

  it('shuffle is deterministic by seed', () => {
    const a = shuffle(buildWall(), 42);
    const b = shuffle(buildWall(), 42);
    const c = shuffle(buildWall(), 43);
    expect(a.map(tileId)).toEqual(b.map(tileId));
    expect(a.map(tileId)).not.toEqual(c.map(tileId));
  });

  it('tileLabel renders sensibly', () => {
    expect(tileLabel({ kind: 'suit', suit: 'man', rank: 5, copy: 0 })).toBe('5m');
    expect(tileLabel({ kind: 'suit', suit: 'pin', rank: 9, copy: 2 })).toBe('9p');
    expect(tileLabel({ kind: 'honor', honor: 'E', copy: 0 })).toBe('E');
  });

  it('faceKey maps all 34 faces to 0..33 and truly ignores copy (even if omitted)', () => {
    const keys = new Set<number>();
    for (const t of buildWall()) {
      const k = faceKey(t);
      expect(k).toBe(Math.floor(tileId(t) / 4));
      keys.add(k);
    }
    expect(keys.size).toBe(34);

    // Synthetic tiles omitting `copy` must still resolve to valid 0..33 keys (never NaN).
    expect(faceKey({ kind: 'suit', suit: 'man', rank: 1 } as unknown as Tile)).toBe(0);
    expect(faceKey({ kind: 'suit', suit: 'sou', rank: 9 } as unknown as Tile)).toBe(26);
    expect(faceKey({ kind: 'honor', honor: 'E' } as unknown as Tile)).toBe(27);
    expect(faceKey({ kind: 'honor', honor: 'B' } as unknown as Tile)).toBe(33);
  });
});
