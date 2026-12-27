import { tileId, tileLabel } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { FAMILIES, type Face, faceHint, faceName, faceTile } from './faces';

const ALL_FACES: readonly Face[] = [
  'm1',
  'm2',
  'm3',
  'm4',
  'm5',
  'm6',
  'm7',
  'm8',
  'm9',
  'p1',
  'p2',
  'p3',
  'p4',
  'p5',
  'p6',
  'p7',
  'p8',
  'p9',
  's1',
  's2',
  's3',
  's4',
  's5',
  's6',
  's7',
  's8',
  's9',
  'E',
  'S',
  'W',
  'N',
  'Z',
  'F',
  'B',
];

describe('learn faces', () => {
  it('orders FAMILIES as Characters, Dots, Bamboo, Winds, Dragons covering all 34 faces once', () => {
    expect(FAMILIES.map((f) => f.name)).toEqual([
      'Characters',
      'Dots',
      'Bamboo',
      'Winds',
      'Dragons',
    ]);
    expect(FAMILIES.map((f) => f.id)).toEqual(['man', 'pin', 'sou', 'winds', 'dragons']);

    const seen = FAMILIES.flatMap((f) => f.faces);
    expect(seen).toHaveLength(34);
    expect(new Set(seen)).toEqual(new Set(ALL_FACES));

    for (const family of FAMILIES) {
      expect(family.hint.trim().length).toBeGreaterThan(10);
    }
  });

  it('maps every Face to a Tile consistent with tileLabel and distinct face indices', () => {
    const cellIndices = new Set<number>();
    for (const face of ALL_FACES) {
      const tile = faceTile(face);
      const expectedLabel = face.length === 2 ? `${face[1]}${face[0]}` : face;
      expect(tileLabel(tile)).toBe(expectedLabel);
      cellIndices.add(tileId(tile) >> 2);
    }
    expect(cellIndices.size).toBe(34);
  });

  it('provides English faceName for every tile', () => {
    expect(faceName('m1')).toBe('1 Character');
    expect(faceName('m5')).toBe('5 Characters');
    expect(faceName('p1')).toBe('1 Dot');
    expect(faceName('p2')).toBe('2 Dots');
    expect(faceName('s1')).toBe('1 Bamboo');
    expect(faceName('s9')).toBe('9 Bamboo');
    expect(faceName('E')).toBe('East wind');
    expect(faceName('S')).toBe('South wind');
    expect(faceName('W')).toBe('West wind');
    expect(faceName('N')).toBe('North wind');
    expect(faceName('Z')).toBe('Red dragon');
    expect(faceName('F')).toBe('Green dragon');
    expect(faceName('B')).toBe('White dragon');

    for (const face of ALL_FACES) {
      expect(faceName(face).trim().length).toBeGreaterThan(0);
    }
  });

  it('provides non-empty physical recognition hints for every tile', () => {
    for (const face of ALL_FACES) {
      const hint = faceHint(face);
      expect(hint.trim().length).toBeGreaterThan(10);
    }

    expect(faceHint('m1')).toContain('一');
    expect(faceHint('m9')).toContain('九');
    expect(faceHint('m5')).toMatch(/萬|万/);
    expect(faceHint('E')).toContain('東');
    expect(faceHint('E')).toContain('东');
    expect(faceHint('Z')).toContain('中');
    expect(faceHint('F')).toContain('發');
    expect(faceHint('F')).toContain('发');
    expect(faceHint('B').toLowerCase()).toContain('spare blanks');
    expect(faceHint('p1').toLowerCase()).toMatch(/lotus|medallion/);
    expect(faceHint('s1').toLowerCase()).toContain('bird');
  });
});
