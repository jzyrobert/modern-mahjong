import { describe, expect, it } from 'vitest';
import {
  HAND_GAP_COMPACT,
  HAND_GAP_DEFAULT,
  HAND_TILE_H_DEFAULT,
  HAND_TILE_W_DEFAULT,
  HAND_TILE_W_MIN,
  HAND_TILE_W_SINGLE_ROW_MIN,
  computeHandFit,
  landscapeHandAvailableWidth,
  landscapeHandRowMetrics,
} from './handFit';

/** Mirrors `YOUR_TURN_BADGE_WIDTH_STACKED` in `match/MobileShellShared.tsx` without importing RN. */
const YOUR_TURN_BADGE_WIDTH_STACKED = 88;

describe('computeHandFit', () => {
  it.each([568, 640, 667, 699, 852, 915])(
    'fits a 14-tile hand on one row inside LandscapeShell at %dpx wide',
    (viewportWidth) => {
      const availableWidth = landscapeHandAvailableWidth(
        viewportWidth,
        YOUR_TURN_BADGE_WIDTH_STACKED,
      );
      const fit = computeHandFit({
        tileCount: 14,
        containerWidth: availableWidth,
        singleRow: true,
      });

      expect(fit.tilesPerRow).toBe(14);
      expect(fit.rowWidth).toBeLessThanOrEqual(availableWidth);
      expect(fit.tileWidth).toBeGreaterThanOrEqual(HAND_TILE_W_SINGLE_ROW_MIN);
      expect(fit.tileWidth).toBeLessThanOrEqual(HAND_TILE_W_DEFAULT);
      expect(fit.tileHeight).toBe(Math.round(fit.tileWidth * (50 / 36)));
    },
  );

  it('also fits 14 tiles on one row at 568px when the compact sort button expands to MANUAL (~96px)', () => {
    const availableWidth = landscapeHandAvailableWidth(568, YOUR_TURN_BADGE_WIDTH_STACKED, 96);
    const fit = computeHandFit({
      tileCount: 14,
      containerWidth: availableWidth,
      singleRow: true,
    });
    expect(fit.tilesPerRow).toBe(14);
    expect(fit.rowWidth).toBeLessThanOrEqual(availableWidth);
    expect(fit.gap).toBe(HAND_GAP_COMPACT);
    expect(fit.tileWidth).toBeGreaterThanOrEqual(23);
  });

  it('preserves full default 36x50 tiles and 4px gap on wide landscape viewports (852px, 915px)', () => {
    for (const viewportWidth of [852, 915]) {
      expect(landscapeHandRowMetrics(viewportWidth)).toEqual({
        compact: false,
        paddingHorizontal: 12,
        gap: 8,
      });
      const availableWidth = landscapeHandAvailableWidth(
        viewportWidth,
        YOUR_TURN_BADGE_WIDTH_STACKED,
      );
      const fit = computeHandFit({
        tileCount: 14,
        containerWidth: availableWidth,
        singleRow: true,
      });
      expect(fit.tileWidth).toBe(HAND_TILE_W_DEFAULT);
      expect(fit.tileHeight).toBe(HAND_TILE_H_DEFAULT);
      expect(fit.gap).toBe(HAND_GAP_DEFAULT);
    }
  });

  it('uses compact row padding/gap below 700px wide and keeps 320px portrait wrappable', () => {
    expect(landscapeHandRowMetrics(699)).toEqual({
      compact: true,
      paddingHorizontal: 6,
      gap: 4,
    });
    expect(landscapeHandRowMetrics(700).compact).toBe(false);

    // Portrait 320px (container ≈ 296px) must preserve the 30px floor and wrap.
    const portrait = computeHandFit({ tileCount: 14, containerWidth: 296 });
    expect(portrait.tileWidth).toBe(HAND_TILE_W_MIN);
    expect(portrait.gap).toBe(HAND_GAP_DEFAULT);
    expect(portrait.tilesPerRow).toBeLessThan(14);
  });

  it('respects explicit tileWidth/tileHeight overrides and empty/unmeasured defaults', () => {
    expect(
      computeHandFit({
        tileCount: 14,
        containerWidth: 300,
        tileWidthOverride: 18,
        tileHeightOverride: 26,
      }),
    ).toMatchObject({ tileWidth: 18, tileHeight: 26, gap: HAND_GAP_DEFAULT });

    expect(computeHandFit({ tileCount: 14, containerWidth: null, singleRow: true })).toMatchObject({
      tileWidth: HAND_TILE_W_DEFAULT,
      tileHeight: HAND_TILE_H_DEFAULT,
      tilesPerRow: 14,
    });
  });
});
