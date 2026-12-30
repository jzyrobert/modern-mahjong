export interface StripToastLayout {
  /** Tighter padding and type in the strip, which is lower than a full toast. */
  compact: boolean;
  /** Left inset (px) clearing the left + top wind discs when parked in the seat strip. */
  insetLeft: number;
  /** Right inset (px) clearing the right wind disc when parked in the seat strip. */
  insetRight: number;
}

/** Threshold below which the portrait seat-strip toast needs explicit disc clearance. */
export const COMPACT_STRIP_TOAST_MAX_WIDTH = 380;

/**
 * Compute horizontal wrapper insets for a portrait `ClaimAnnouncementToast`
 * when parked on the `seat-strip` row. The left + far wind markers
 * end at `x = 56` and the right one starts at `W - 32`; reserving
 * `[66..W-40]` guarantees `>= 8px` clearance on both sides.
 * Wider phones (`412×700`) have that room without insets.
 */
export function computeStripToastLayout(
  viewportWidth: number,
  toastInStrip: boolean,
): StripToastLayout {
  if (!toastInStrip || viewportWidth > COMPACT_STRIP_TOAST_MAX_WIDTH) {
    return { compact: toastInStrip, insetLeft: 0, insetRight: 0 };
  }
  return {
    compact: true,
    insetLeft: 66,
    insetRight: 40,
  };
}
