import { describe, expect, it } from 'vitest';
import type { TileBackSkin } from '../state/game';
import { TILE_BACK_SKINS } from './match/skins';
import { resolveTileBodyGradients } from './tileBodySpec';

describe('tileBodySpec', () => {
  it('resolves face-up standard vs high-contrast gradients with cached stop arrays', () => {
    const std = resolveTileBodyGradients({
      faceDown: false,
      shadowEdge: 'bottom',
      tileBackId: 'cream',
      highContrast: false,
    });
    const hi = resolveTileBodyGradients({
      faceDown: false,
      shadowEdge: 'bottom',
      tileBackId: 'cream',
      highContrast: true,
    });

    expect(std.sideY1).toBe('0');
    expect(std.sideY2).toBe('1');
    expect(std.surfaceStops).toHaveLength(3);
    expect(std.surfaceStops[0]?.stopColor).toBe('#fcfaf2');
    expect(hi.surfaceStops[0]?.stopColor).toBe('#ffffff');
    // Cached constant stop arrays avoid per-render allocations.
    expect(std.sideStops).toBe(hi.sideStops);
    expect(std.bevelStops).toBe(hi.bevelStops);
  });

  it('flips side gradient direction for shadowEdge=top without extra gradients', () => {
    const top = resolveTileBodyGradients({
      faceDown: false,
      shadowEdge: 'top',
      tileBackId: 'cream',
      highContrast: false,
    });
    expect(top.sideY1).toBe('1');
    expect(top.sideY2).toBe('0');
  });

  it('resolves face-down back gradient stops for every tile-back skin', () => {
    for (const skin of Object.keys(TILE_BACK_SKINS) as TileBackSkin[]) {
      const spec = resolveTileBodyGradients({
        faceDown: true,
        shadowEdge: 'bottom',
        tileBackId: skin,
        highContrast: false,
      });
      expect(spec.surfaceStops).toHaveLength(2);
      expect(spec.surfaceStops[0]?.stopColor).toBe(TILE_BACK_SKINS[skin].top);
      expect(spec.surfaceStops[1]?.stopColor).toBe(TILE_BACK_SKINS[skin].bottom);
    }
  });
});
