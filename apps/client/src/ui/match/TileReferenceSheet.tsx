import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { Modal } from '../Modal';
import { SheetBody } from './SheetBody';
import { GLASS_SHEET } from './sheetTheme';
import { TileReference } from './TileReference';
import { useSheetPlacement } from './useSheetPlacement';

const G = GLASS_SHEET;

interface TileReferenceSheetProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Bottom-sheet wrapper around the 136-tile reference grid. Opens from
 * the match `TopBar`'s 📖 button. Anchors to the bottom of the viewport
 * on portrait phones (and centres itself on desktop-class viewports).
 * The reference itself scrolls if its content overflows the sheet's
 * `maxHeight`, with a fold cue while it does.
 */
export function TileReferenceSheet({ open, onClose }: TileReferenceSheetProps) {
  const { t, m } = useI18n();
  const placement = useSheetPlacement();
  return (
    <Modal
      open={open}
      title={t.tileReference}
      onClose={onClose}
      placement={placement}
      maxWidth={560}
    >
      <SheetBody contentContainerStyle={{ padding: 14, paddingBottom: 28, gap: 14 }}>
        <Text
          style={{
            fontSize: 13,
            color: G.text,
            fontWeight: '600',
            lineHeight: 18,
          }}
        >
          {t.tilesPhysicalSummary}
        </Text>
        <TileReference />
        <Text
          style={{
            fontSize: 12,
            color: G.text2,
            fontWeight: '500',
            lineHeight: 16,
          }}
        >
          {m.tileSetNotes}
        </Text>
      </SheetBody>
      <View style={{ height: 8 }} />
    </Modal>
  );
}
