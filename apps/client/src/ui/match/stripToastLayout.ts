export interface StripToastLayout {
  /** Use slightly tighter horizontal padding/typography on `<= 380px` portrait phones. */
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
 * when parked on the `seat-strip` row. On 360px phones the left + far wind
 * discs occupy `x = 12..62` and the right disc occupies `x = 325..348`;
 * reserving `[66..W-40]` guarantees `>= 4px` clearance on both sides while
 * leaving wider phones (`412×700`) completely untouched.
 */
export function computeStripToastLayout(
  viewportWidth: number,
  toastInStrip: boolean,
): StripToastLayout {
  if (!toastInStrip || viewportWidth > COMPACT_STRIP_TOAST_MAX_WIDTH) {
    return { compact: false, insetLeft: 0, insetRight: 0 };
  }
  return {
    compact: true,
    insetLeft: 66,
    insetRight: 40,
  };
}
