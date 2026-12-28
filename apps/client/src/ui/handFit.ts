export const HAND_TILE_W_DEFAULT = 36;
export const HAND_TILE_H_DEFAULT = 50;
/** Floor for wrappable auto-fit (keeps 320px portrait dealer hands on two rows). */
export const HAND_TILE_W_MIN = 30;
/** Floor for single-row landscape auto-fit on narrow sideways phones (< 700px). */
export const HAND_TILE_W_SINGLE_ROW_MIN = 18;
export const HAND_GAP_DEFAULT = 4;
export const HAND_GAP_COMPACT = 2;
export const HAND_TILE_ASPECT = HAND_TILE_H_DEFAULT / HAND_TILE_W_DEFAULT;

/** Compact result cards show all 14 faces in one row. Reserve 13 gaps,
 * up to 12px of group separators and the 6px frame around the winning tile. */
export function compactResultTileWidth(innerWidth: number): number {
  return Math.max(16, Math.min(22, Math.floor((innerWidth - 13 - 12 - 6) / 14)));
}

/** Room for 13 gaps, up to 12px of grouping and the winning tile frame. */
export function desktopResultTileWidth(innerWidth: number): number {
  return Math.max(16, Math.min(40, Math.floor((innerWidth - 13 * 2 - 12 - 6) / 14)));
}

/** Balance two rows when a 2D hand cannot fit at the desired minimum width.
 * Budget for the drawn tile so the remaining tiles keep their size between turns. */
export function portraitHandFit(
  available: number,
  fullHand: number,
  limits = { min: HAND_TILE_W_MIN, max: HAND_TILE_W_DEFAULT, wrapped: 44 },
) {
  const slots = Math.max(1, fullHand);
  const fit = (n: number) => Math.floor((available + HAND_GAP_DEFAULT) / n) - HAND_GAP_DEFAULT;
  const columns = fit(slots) < limits.min ? Math.ceil(slots / 2) : slots;
  const tileWidth = Math.max(
    1,
    Math.min(columns === slots ? limits.max : limits.wrapped, fit(columns)),
  );
  return { tileWidth, rowWidth: columns * tileWidth + (columns - 1) * HAND_GAP_DEFAULT };
}

export const LANDSCAPE_HAND_COMPACT_BREAKPOINT = 700;
export const LANDSCAPE_HAND_HALO_PAD = 4;
export const LANDSCAPE_HAND_ROW_PAD_DEFAULT = 12;
export const LANDSCAPE_HAND_ROW_PAD_COMPACT = 6;
export const LANDSCAPE_HAND_ROW_GAP_DEFAULT = 8;
export const LANDSCAPE_HAND_ROW_GAP_COMPACT = 4;

export interface LandscapeHandRowMetrics {
  compact: boolean;
  paddingHorizontal: number;
  gap: number;
}

/** Bottom-row chrome metrics for `LandscapeShell`, tightened below 700px wide. */
export function landscapeHandRowMetrics(viewportWidth: number): LandscapeHandRowMetrics {
  const compact = viewportWidth > 0 && viewportWidth < LANDSCAPE_HAND_COMPACT_BREAKPOINT;
  return {
    compact,
    paddingHorizontal: compact ? LANDSCAPE_HAND_ROW_PAD_COMPACT : LANDSCAPE_HAND_ROW_PAD_DEFAULT,
    gap: compact ? LANDSCAPE_HAND_ROW_GAP_COMPACT : LANDSCAPE_HAND_ROW_GAP_DEFAULT,
  };
}

/** Initial horizontal budget for the hand tiles inside `LandscapeShell` before `onLayout`. */
export function landscapeHandAvailableWidth(
  viewportWidth: number,
  leftSlotWidth: number,
  rightSlotWidth = leftSlotWidth,
): number {
  const { paddingHorizontal, gap } = landscapeHandRowMetrics(viewportWidth);
  const chrome = paddingHorizontal * 2 + gap * 2 + leftSlotWidth + rightSlotWidth;
  return Math.max(0, Math.floor(viewportWidth - chrome - LANDSCAPE_HAND_HALO_PAD * 2));
}

export interface HandFit {
  tileWidth: number;
  tileHeight: number;
  gap: number;
  rowWidth: number;
  tilesPerRow: number;
}

/**
 * Compute tile dimensions, inter-tile gap, and row layout for `<Hand>`.
 *
 * Default (`singleRow: false`) preserves the historical 36→30px auto-fit at
 * 4px gap so narrow portrait viewports (`320×568`) still wrap onto two rows.
 * `singleRow: true` (used by `LandscapeShell`) tightens the gap from 4px to
 * 2px and scales tile widths down to `HAND_TILE_W_SINGLE_ROW_MIN` so a
 * 14-tile dealer hand always fits on one horizontal row on narrow sideways
 * phones (`568px`..`699px`) without wrapping or overflowing.
 */
export function computeHandFit(opts: {
  tileCount: number;
  containerWidth: number | null;
  tileWidthOverride?: number | undefined;
  tileHeightOverride?: number | undefined;
  singleRow?: boolean | undefined;
}): HandFit {
  const {
    tileCount,
    containerWidth,
    tileWidthOverride,
    tileHeightOverride,
    singleRow = false,
  } = opts;
  const count = Math.max(0, tileCount);

  if (tileWidthOverride !== undefined) {
    const tileWidth = tileWidthOverride;
    const tileHeight = tileHeightOverride ?? Math.round(tileWidth * HAND_TILE_ASPECT);
    const gap = HAND_GAP_DEFAULT;
    const step = tileWidth + gap;
    const rowWidth = count > 0 ? count * tileWidth + (count - 1) * gap : 0;
    const tilesPerRow = singleRow
      ? Math.max(1, count)
      : containerWidth && step > 0
        ? Math.max(1, Math.floor((containerWidth + gap) / step))
        : Math.max(1, count);
    return { tileWidth, tileHeight, gap, rowWidth, tilesPerRow };
  }

  if (!containerWidth || containerWidth <= 0 || count === 0) {
    const tileWidth = HAND_TILE_W_DEFAULT;
    const tileHeight = tileHeightOverride ?? Math.round(tileWidth * HAND_TILE_ASPECT);
    const gap = HAND_GAP_DEFAULT;
    const rowWidth = count > 0 ? count * tileWidth + (count - 1) * gap : 0;
    return { tileWidth, tileHeight, gap, rowWidth, tilesPerRow: Math.max(1, count) };
  }

  const defaultFit = Math.floor((containerWidth - (count - 1) * HAND_GAP_DEFAULT) / count);
  let gap = HAND_GAP_DEFAULT;
  let tileWidth: number;

  if (!singleRow) {
    tileWidth = Math.max(HAND_TILE_W_MIN, Math.min(HAND_TILE_W_DEFAULT, defaultFit));
  } else if (defaultFit >= HAND_TILE_W_MIN) {
    tileWidth = Math.min(HAND_TILE_W_DEFAULT, defaultFit);
  } else {
    gap = HAND_GAP_COMPACT;
    const compactFit = Math.floor((containerWidth - (count - 1) * gap) / count);
    tileWidth = Math.max(HAND_TILE_W_SINGLE_ROW_MIN, Math.min(HAND_TILE_W_DEFAULT, compactFit));
  }

  const tileHeight = tileHeightOverride ?? Math.round(tileWidth * HAND_TILE_ASPECT);
  const step = tileWidth + gap;
  const rowWidth = count * tileWidth + (count - 1) * gap;
  const tilesPerRow = singleRow
    ? Math.max(1, count)
    : Math.max(1, Math.floor((containerWidth + gap) / step));

  return { tileWidth, tileHeight, gap, rowWidth, tilesPerRow };
}
