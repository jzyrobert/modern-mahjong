import type { MatchMessages } from '../../i18n/match';
import type { QualityChoice, RendererChoice, ThumbSide } from '../../state/game';

/**
 * Option lists and hints for the settings panel's segmented controls.
 * Pure, so they can be unit-tested without importing React Native.
 */
export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

export const RENDERER_CHOICES: readonly RendererChoice[] = ['auto', '3d', 'classic'];
export const QUALITY_CHOICES: readonly QualityChoice[] = ['auto', 'low', 'mid', 'high'];
/** In the order they lie on screen, so each hand has its own end of the row. */
export const THUMB_SIDES: readonly ThumbSide[] = ['left', 'off', 'right'];

export function segmentOptions<T extends string>(
  values: readonly T[],
  labels: Record<T, string>,
): SegmentOption<T>[] {
  return values.map((value) => ({ value, label: labels[value] }));
}

export interface RendererOverrideInfo {
  value: '3d' | 'classic';
  source: 'test' | 'query';
}

/**
 * Second hint line under the renderer control. When a session override
 * (`?renderer=` or the test harness) is deciding instead of the setting,
 * say so — otherwise "Resolves to 3D" next to a "Classic active" pill
 * reads as a contradiction.
 */
export function rendererDetail(
  choice: RendererChoice,
  webgl2: boolean,
  m: MatchMessages,
  override: RendererOverrideInfo | null = null,
): string {
  if (override) {
    const by = override.source === 'query' ? `?renderer=${override.value}` : m.testHarness;
    return m.rendererOverridden(m.rendererLabels[override.value], by);
  }
  const details = m.rendererDetails;
  switch (choice) {
    case 'auto':
      return webgl2 ? details.auto3d : details.autoClassic;
    case '3d':
      return webgl2 ? details['3d'] : details.no3d;
    case 'classic':
      return details.classic;
  }
}

/** Geometry of a `SkinChip` (swatch + label pill) in CSS px. */
export interface ChipMetrics {
  /** Swatch width inside the pill. */
  swatchWidth: number;
  /** Pill padding on the swatch side. */
  padLeft: number;
  /** Gap between swatch and label. */
  gap: number;
  /** Pill padding on the label side. */
  padRight: number;
  /** Pill border, each side. */
  border: number;
  /** Conservative advance per label character (13 px / 700 sans). */
  charWidth: number;
  /** Advance of a Chinese character, which fills the whole em. */
  hanWidth: number;
}

export const CHIP_METRICS: Omit<ChipMetrics, 'swatchWidth'> = {
  padLeft: 6,
  gap: 10,
  padRight: 14,
  border: 2,
  charWidth: 8.5,
  hanWidth: 13,
};

/**
 * Narrowest pill that still holds the longest of `labels` on one line
 * — the chip row never lays chips out below this width, so a label can
 * never pop out of its pill (the round-1 "Cream" overflow at phone
 * widths, where a fixed 20 % basis left ~35 px for a 43 px word).
 */
export function chipMinWidth(labels: readonly string[], m: ChipMetrics): number {
  const textWidth = (label: string) =>
    [...label].reduce((w, c) => w + (c > '\u2e80' ? m.hanWidth : m.charWidth), 0);
  const longest = Math.max(0, ...labels.map(textWidth));
  return m.swatchWidth + m.padLeft + m.gap + m.padRight + 2 * m.border + longest;
}

/**
 * Column count + chip width for a wrapped chip row of `count` chips,
 * each at least `minChip` wide, in a row `rowWidth` wide with `gap`
 * between chips. Prefers a column count that divides `count` so the
 * rows stay even (4 chips → 4 / 2 / 1, never 3 + 1); a ragged grid is
 * only used when nothing even fits and more than one column does.
 * Returns `columns: 0` before the row has been measured so the caller
 * can fall back to content sizing.
 */
export function chipGrid(
  rowWidth: number,
  count: number,
  minChip: number,
  gap: number,
): { columns: number; chipWidth: number } {
  if (rowWidth <= 0 || count <= 0) return { columns: 0, chipWidth: 0 };
  const fit = Math.max(1, Math.floor((rowWidth + gap) / (minChip + gap)));
  const cap = Math.min(fit, count);
  let columns = 1;
  for (let c = cap; c >= 1; c--) {
    if (count % c === 0) {
      columns = c;
      break;
    }
  }
  if (columns === 1 && cap > 1) columns = cap;
  const chipWidth = Math.floor((rowWidth - gap * (columns - 1)) / columns);
  return { columns, chipWidth };
}
