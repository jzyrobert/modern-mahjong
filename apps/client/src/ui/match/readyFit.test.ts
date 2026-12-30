import { describe, expect, it } from 'vitest';
import { denseReadySize, readyTilesFit } from './readyFit';

describe('readyTilesFit', () => {
  it.each([
    // The 2D row, 8 px in from either side of the screen.
    ['full', 320 - 16, 6],
    ['full', 390 - 16, 9],
    ['full', 480 - 16, 12],
    // The 3D footer beside the player's own badge.
    ['dense', 320 - 24 - 8 - 110, 6],
    ['dense', 390 - 24 - 8 - 110, 9],
    ['denseWord', 320 - 24 - 8 - 110, 4],
    ['denseWord', 390 - 24 - 8 - 110, 7],
  ] as const)('%s badge with %i px: up to %i tiles', (size, room, most) => {
    expect(readyTilesFit(1, room, size)).toBe(true);
    expect(readyTilesFit(most, room, size)).toBe(true);
    expect(readyTilesFit(most + 1, room, size)).toBe(false);
    expect(readyTilesFit(13, room, size)).toBe(false);
  });

  it('leaves room for the word only in English, on the upright 3D table or without a Chinese font', () => {
    expect(denseReadySize('en', false)).toBe('denseWord');
    expect(denseReadySize('en', true)).toBe('dense');
    expect(denseReadySize('en', true, true)).toBe('denseWord');
    expect(denseReadySize('zh-HK', true, true)).toBe('dense');
    expect(denseReadySize('zh-Hans', false, true)).toBe('dense');
    expect(denseReadySize('zh-HK', false)).toBe('dense');
    expect(denseReadySize('zh-Hans', false)).toBe('dense');
  });
});
