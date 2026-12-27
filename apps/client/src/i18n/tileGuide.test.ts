import { describe, expect, it } from 'vitest';
import { FAMILIES } from '../ui/learn/faces';
import { TILE_GUIDE } from './tileGuide';

const FACES = FAMILIES.flatMap((family) => family.faces);

describe('tile guide', () => {
  it.each(['en', 'zh-HK', 'zh-Hans'] as const)('%s tells all 34 tiles apart', (locale) => {
    const guide = TILE_GUIDE[locale];
    expect(new Set(FACES.map(guide.name)).size).toBe(34);
    expect(new Set(FACES.map(guide.hint)).size).toBe(34);
    for (const family of FAMILIES) expect(guide.familyHint(family.id)).not.toBe('');
  });

  it.each(['zh-HK', 'zh-Hans'] as const)('%s has no English left', (locale) => {
    const { name, hint, familyHint, familyCount, ...words } = TILE_GUIDE[locale];
    const text = [
      ...Object.values(words),
      ...FACES.flatMap((face) => [name(face), hint(face)]),
      ...FAMILIES.flatMap((f) => [familyHint(f.id), familyCount(f.id, f.faces.length)]),
    ].join('\n');
    // "M" and "W" describe the shape of the 8 of bamboo.
    expect(text.replace('像 M 和 W', '')).not.toMatch(/[A-Za-z]/);
  });

  it('counts the tiles of a family', () => {
    expect(TILE_GUIDE.en.familyCount('winds', 4)).toBe('16 tiles · 4 winds × 4');
    expect(TILE_GUIDE.en.familyCount('man', 9)).toBe('36 tiles · 9 unique × 4');
    expect(TILE_GUIDE['zh-HK'].familyCount('dragons', 3)).toBe('12 隻 · 3 款 × 4');
  });
});
