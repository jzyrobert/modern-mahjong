import { Platform, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { useSheetThumbSide } from '../match/useSheetThumbSide';
import { GlassSheet } from './GlassSheet';
import { DangerButton, GlassButton } from './MenuButtons';
import { TYPE } from './theme';

export { hasActiveMatchToConfirm, type PendingLeaveAction } from './activeMatch';

/** `dataSet` is an RN-web prop (→ `data-*`) absent from RN's `ViewProps`. */
const AUTOFOCUS_PROPS: Record<string, unknown> =
  Platform.OS === 'web' ? { dataSet: { autofocus: 'true' } } : {};

interface ConfirmLeaveMatchModalProps {
  open: boolean;
  onStay: () => void;
  onConfirm: () => void;
}

/**
 * Glass confirmation dialog before dropping an active match in progress.
 * Marks "Stay" with `data-autofocus` so `DialogScrim` / `enterDialog` focuses
 * it via `takeFocus()` on open (safe across chained-modal transitions) and
 * restores focus to the opener on close; Enter/Space, Escape, scrim tap, and
 * the close button all cancel safely via `GlassSheet`. In one-handed play it is
 * a bottom sheet with "Stay" at the thumb's edge.
 */
export function ConfirmLeaveMatchModal({ open, onStay, onConfirm }: ConfirmLeaveMatchModalProps) {
  const { t } = useI18n();
  const thumbSide = useSheetThumbSide(open);

  return (
    <GlassSheet
      open={open}
      title={t.confirmLeaveMatchTitle}
      onClose={onStay}
      maxWidth={thumbSide ? 480 : 420}
      placement={thumbSide ? 'bottom' : 'center'}
    >
      <View testID="confirm-leave-match-modal" style={{ padding: 16, gap: 14 }}>
        <Text style={TYPE.body}>{t.confirmLeaveMatchBody}</Text>
        <View
          style={{
            // Stay comes first for the keyboard on either side.
            flexDirection: thumbSide === 'right' ? 'row-reverse' : 'row',
            justifyContent: thumbSide ? 'flex-start' : 'flex-end',
            gap: 8,
          }}
        >
          <View {...AUTOFOCUS_PROPS}>
            <GlassButton
              size="md"
              testID="confirm-leave-match-stay"
              onPress={onStay}
              accessibilityLabel={t.confirmLeaveMatchStay}
            >
              {t.confirmLeaveMatchStay}
            </GlassButton>
          </View>
          <DangerButton
            size="md"
            testID="confirm-leave-match-confirm"
            onPress={onConfirm}
            accessibilityLabel={t.confirmLeaveMatchConfirm}
          >
            {t.confirmLeaveMatchConfirm}
          </DangerButton>
        </View>
      </View>
    </GlassSheet>
  );
}
