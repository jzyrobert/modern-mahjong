/**
 * Pure two-step tap resolution for the opt-in "Confirm discard (double-tap)"
 * setting. When `confirmDiscard` is off (the default), every tap discards
 * immediately; when on, the first tap raises/selects the tile and a second
 * tap on the same tile discards it.
 */
export interface DiscardTapOutcome {
  action: 'select' | 'discard';
  nextSelectedId: number | null;
}

export function resolveDiscardTap(
  confirmDiscard: boolean,
  selectedId: number | null,
  tappedId: number,
): DiscardTapOutcome {
  if (!confirmDiscard) {
    return { action: 'discard', nextSelectedId: null };
  }
  if (selectedId === tappedId) {
    return { action: 'discard', nextSelectedId: null };
  }
  return { action: 'select', nextSelectedId: tappedId };
}
