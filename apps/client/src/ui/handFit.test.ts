import { describe, expect, it } from 'vitest';
import {
  compactResultTileWidth,
  computeHandFit,
  desktopResultTileWidth,
  HAND_GAP_COMPACT,
  HAND_GAP_DEFAULT,
  HAND_TILE_H_DEFAULT,
  HAND_TILE_W_DEFAULT,
  HAND_TILE_W_MIN,
  HAND_TILE_W_SINGLE_ROW_MIN,
  landscapeHandAvailableWidth,
  landscapeHandRowMetrics,
  portraitHandFit,
} from './handFit';

/** Mirrors `YOUR_TURN_BADGE_WIDTH_STACKED` in `match/MobileShellShared.tsx` without importing RN. */
const YOUR_TURN_BADGE_WIDTH_STACKED = 88;

describe('2D portrait hand', () => {
  it('leaves room for 7 + 7 tiles, with larger targets when both rows are needed', () => {
    expect(portraitHandFit(296, 14)).toEqual({ tileWidth: 38, rowWidth: 290 });
    expect(portraitHandFit(366, 14)).toEqual({ tileWidth: 44, rowWidth: 332 });
    expect(portraitHandFit(366, 11)).toEqual({ tileWidth: 44, rowWidth: 284 });
    expect(portraitHandFit(366, 8)).toEqual({ tileWidth: 36, rowWidth: 316 });
  });
  it('keeps the replay hand together after a meld and budgets for the next draw', () => {
    const limits = { min: 24, max: 30, wrapped: 30 };
    expect(portraitHandFit(320, 11, limits)).toEqual({ tileWidth: 25, rowWidth: 315 });
    expect(portraitHandFit(320, 14, limits)).toEqual({ tileWidth: 30, rowWidth: 234 });
    expect(portraitHandFit(280, 11, { min: 21, max: 22, wrapped: 22 })).toEqual({
      tileWidth: 21,
      rowWidth: 271,
    });
  });

  it('fits every meld count inside the hand area at phone and tablet widths', () => {
    for (const slots of [2, 5, 8, 11, 14]) {
      for (let width = 288; width <= 820; width++) {
        const { tileWidth, rowWidth } = portraitHandFit(width, slots);
        const columns = (rowWidth + HAND_GAP_DEFAULT) / (tileWidth + HAND_GAP_DEFAULT);
        if (
          rowWidth > width ||
          tileWidth < 30 ||
          tileWidth > 44 ||
          ![Math.ceil(slots / 2), slots].includes(columns)
        ) {
          throw new Error(
            `${slots} tiles, ${width}px available, ${columns} columns of ${tileWidth}px`,
          );
        }
      }
    }
  });
});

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

it('fits the winning hand and frame in 320–430px result cards in both views', () => {
  for (const screen of [320, 360, 390, 412, 430]) {
    for (const inner of [screen - 32 - 28 - 2, screen - 24 - 12 - 20 - 2]) {
      const tile = compactResultTileWidth(inner);
      expect(tile * 14 + 31).toBeLessThanOrEqual(inner);
      expect(tile).toBeGreaterThanOrEqual(16);
      expect(tile).toBeLessThanOrEqual(22);
    }
  }
});

it('fits a single result row in both desktop cards, including a 480px card', () => {
  for (const width of [480, 520, 580, 640, 720]) {
    for (const inner of [width - 2 * (18 + 1), width - 2 * (14 + 14 + 1)]) {
      const tile = desktopResultTileWidth(inner);
      expect(tile * 14 + 44).toBeLessThanOrEqual(inner);
      expect(tile).toBeGreaterThanOrEqual(26);
      expect(tile).toBeLessThanOrEqual(40);
    }
  }
  expect(desktopResultTileWidth(682)).toBe(40);
});
