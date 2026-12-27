import { type Tile as MTile, tileId } from '@mahjong/game-logic';
import { useCallback, useMemo, useState } from 'react';
import { type LayoutChangeEvent, View } from 'react-native';
import { useGame } from '../state/game';
import { HandTile } from './HandTile';
import { computeHandFit } from './handFit';
import { manualOrderHand, orderHand } from './handSort';
import type { SortMode } from './match/SortPicker';

interface HandProps {
  tiles: readonly MTile[];
  faceDown?: boolean | undefined;
  onTileClick?: ((t: MTile) => void) | undefined;
  /** Sort mode for the user's own hand. */
  sortMode?: SortMode;
  /** Engine `tileId` of the freshly-drawn tile — gets a soft glow + lift. */
  drawnTileId?: number | null;
  /** Engine `tileId` of the heuristic ranker's recommended discard,
   *  rendered with a distinctive teal halo so the user can spot it
   *  amongst the ordered hand. Off when the discard-hint setting is
   *  off OR it's not the user's discard turn. */
  hintTileId?: number | null;
  /** Engine `tileId` currently selected for double-tap confirm discard. */
  selectedTileId?: number | null;
  tileWidth?: number;
  tileHeight?: number;
  /** Keep all tiles on one horizontal row by shrinking gap + width below 30px if needed. */
  singleRow?: boolean | undefined;
  /** Explicit horizontal width budget (used with `singleRow` so parent halos stay snug). */
  availableWidth?: number | undefined;
}

/**
 * The user's own hand, with drag-to-reorder wired up via `HandTile`.
 * Manual mode uses `useGame.manualOrder` from the store; tap-to-discard
 * still works via the gesture's Tap branch (long-press is required to
 * enter drag mode, so a quick tap goes straight to `onTileClick`).
 */
export function Hand({
  tiles,
  faceDown,
  onTileClick,
  sortMode = 'suit',
  drawnTileId = null,
  hintTileId = null,
  selectedTileId = null,
  tileWidth: tileWidthProp,
  tileHeight: tileHeightProp,
  singleRow = false,
  availableWidth,
}: HandProps) {
  const manualOrder = useGame((s) => s.manualOrder);
  const setManualOrder = useGame((s) => s.setManualOrder);
  // While the centre-of-felt draw popup is in its hold/flip phases the
  // freshly-drawn tile is in `state.hands[you]` (the engine put it
  // there as soon as the `drew` event arrived) but shouldn't appear in
  // the rendered row yet — otherwise the row instantly widens to make
  // space, which the user perceives as the gap opening "too early". By
  // filtering the matching `tileId` out of `ordered` while
  // `drawAnimation.phase === 'hold'`, siblings stay tight; when the
  // overlay's progress listener flips phase to `'fly'` at FLIP_END,
  // the tile re-enters `ordered`, the row re-flows, FlipBag slides
  // siblings aside, and the popup begins descending into the gap
  // that's opening to receive it.
  const holdingTileId = useGame((s) =>
    s.drawAnimation && s.drawAnimation.phase === 'hold' ? tileId(s.drawAnimation.tile) : null,
  );
  const [containerWidth, setContainerWidth] = useState<number | null>(null);
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    setContainerWidth(e.nativeEvent.layout.width);
  }, []);

  const ordered = useMemo(() => {
    let base: MTile[];
    if (faceDown) base = [...tiles];
    else if (sortMode === 'manual' && manualOrder.length > 0)
      base = manualOrderHand(tiles, manualOrder);
    else base = orderHand(tiles, sortMode);
    if (holdingTileId !== null) {
      return base.filter((t) => tileId(t) !== holdingTileId);
    }
    return base;
  }, [tiles, faceDown, sortMode, manualOrder, holdingTileId]);

  const orderedIds = useMemo(() => ordered.map((t) => tileId(t)), [ordered]);

  const effectiveWidth = availableWidth !== undefined ? availableWidth : containerWidth;

  const fit = useMemo(
    () =>
      computeHandFit({
        tileCount: ordered.length,
        containerWidth: effectiveWidth,
        tileWidthOverride: tileWidthProp,
        tileHeightOverride: tileHeightProp,
        singleRow,
      }),
    [ordered.length, effectiveWidth, tileWidthProp, tileHeightProp, singleRow],
  );

  const onReorder = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex) return;
      const next = orderedIds.slice();
      const [moved] = next.splice(fromIndex, 1);
      if (moved === undefined) return;
      next.splice(toIndex, 0, moved);
      setManualOrder(next);
    },
    [orderedIds, setManualOrder],
  );

  // Face-down hands aren't used by the current Match layout (we render
  // opponents via `<OppHandStrip>` instead), so the face-down/no-handler
  // path is a thin pass-through that just drops the tap + drag wiring.
  // `rotate` is ignored for now — opponent sideways hands would need
  // separate composition.
  //
  // `tappable` (= can discard) and `draggable` (= can manual-reorder)
  // are independent: tap requires `onTileClick`, which Match.tsx only
  // sets during the user's discard window (`myTurn && hasDrawn`); drag
  // is purely a client-side reorder that should work whenever the user
  // is in manual sort mode, regardless of whose turn it is. The
  // earlier gate folded both into a single `interactive` flag and
  // refused to drag outside the discard window, which broke organising
  // your hand while bots were playing — the user couldn't sort their
  // tiles unless they happened to be on their own move.
  const tappable = !faceDown && !!onTileClick;
  const draggable = !faceDown && sortMode === 'manual' && !!setManualOrder;
  const { tileWidth, tileHeight, gap, tilesPerRow } = fit;
  const step = tileWidth + gap;
  const rowStep = tileHeight + gap;

  return (
    <View
      onLayout={availableWidth === undefined ? onLayout : undefined}
      style={{
        flexDirection: 'row',
        flexWrap: singleRow ? 'nowrap' : 'wrap',
        gap,
        ...(availableWidth === undefined ? { width: '100%' } : null),
        // Centre every row, including a partial wrapped row. Default
        // `flex-start` left-anchors all rows, so a 14-tile hand that
        // wraps to 11 + 3 on a narrow phone leaves the 3-tile second
        // row hugging the left edge. The drag math is relative-delta
        // based (`Math.round(g.dx / step)`), not absolute-position
        // based, so centring doesn't break manual-sort reorders.
        justifyContent: 'center',
      }}
    >
      {ordered.map((t, i) => {
        const id = tileId(t);
        return (
          <HandTile
            key={id}
            tile={t}
            index={i}
            total={ordered.length}
            step={step}
            rowStep={rowStep}
            tilesPerRow={tilesPerRow}
            draggable={draggable}
            onTap={tappable && onTileClick ? () => onTileClick(t) : undefined}
            onReorder={draggable ? (toIndex) => onReorder(i, toIndex) : undefined}
            drawnTileId={drawnTileId}
            recommended={hintTileId === id}
            selected={selectedTileId === id}
            width={tileWidth}
            height={tileHeight}
          />
        );
      })}
    </View>
  );
}
