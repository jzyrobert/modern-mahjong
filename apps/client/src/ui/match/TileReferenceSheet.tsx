import { Text, View } from 'react-native';
import { Modal } from '../Modal';
import { COLORS } from '../colors';
import { PHYSICAL_SET_NOTES, PHYSICAL_SET_SUMMARY } from '../learn/ReferenceGuide';
import { SheetBody } from './SheetBody';
import { TileReference } from './TileReference';
import { type SheetTheme, sheetPalette } from './sheetTheme';
import { useSheetPlacement } from './useSheetPlacement';

interface TileReferenceSheetProps {
  open: boolean;
  onClose: () => void;
  /** `paper` (default) is the classic cream sheet; `glass` is the 3D
   *  HUD's dark panel with the tiles on felt-dark cards. */
  theme?: SheetTheme;
}

/**
 * Bottom-sheet wrapper around the 136-tile reference grid. Opens from
 * the match `TopBar`'s 📖 button. Anchors to the bottom of the viewport
 * via the `Modal` primitive's `placement="bottom"` so on portrait phones
 * the user's thumb naturally sits near the close button without the
 * card hovering mid-screen (the glass sheet centres itself on desktop-
 * class viewports). The reference itself scrolls if its content
 * overflows the sheet's `maxHeight`, with a fold cue while it does.
 */
export function TileReferenceSheet({ open, onClose, theme = 'paper' }: TileReferenceSheetProps) {
  const glass = theme === 'glass';
  const P = sheetPalette(theme);
  const placement = useSheetPlacement();
  return (
    <Modal
      open={open}
      title="Tile reference"
      onClose={onClose}
      placement={glass ? placement : 'bottom'}
      maxWidth={560}
      variant={theme}
    >
      <SheetBody
        theme={theme}
        contentContainerStyle={{ padding: glass ? 14 : 18, paddingBottom: 28, gap: 14 }}
      >
        <Text
          style={{
            fontSize: glass ? 13 : 12,
            color: glass ? P.text : COLORS.ink2,
            fontWeight: '600',
            lineHeight: 18,
          }}
        >
          {PHYSICAL_SET_SUMMARY}
        </Text>
        <TileReference theme={theme} />
        <Text
          style={{
            fontSize: glass ? 12 : 11,
            color: glass ? P.text2 : COLORS.ink3,
            fontWeight: '500',
            lineHeight: 16,
          }}
        >
          {PHYSICAL_SET_NOTES}
        </Text>
      </SheetBody>
      <View style={{ height: 8 }} />
    </Modal>
  );
}
