import { useEffect, useRef } from 'react';
import { Platform, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { GlassSheet } from './GlassSheet';
import { DangerButton, GlassButton } from './MenuButtons';
import { TYPE } from './theme';

export { hasActiveMatchToConfirm, type PendingLeaveAction } from './activeMatch';

interface ConfirmLeaveMatchModalProps {
  open: boolean;
  onStay: () => void;
  onConfirm: () => void;
}

/**
 * Glass confirmation dialog before dropping an active match in progress.
 * Focuses "Stay" on open so Enter/Space safely cancel by default; Escape,
 * scrim tap, and the close button also cancel via `GlassSheet`, and
 * `DialogScrim` restores focus to the opener on close.
 */
export function ConfirmLeaveMatchModal({ open, onStay, onConfirm }: ConfirmLeaveMatchModalProps) {
  const { t } = useI18n();
  const stayWrapperRef = useRef<View>(null);

  useEffect(() => {
    if (!open || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const wrapper = stayWrapperRef.current as unknown as HTMLElement | null;
    wrapper?.querySelector<HTMLElement>('[role="button"]')?.focus({ preventScroll: true });
  }, [open]);

  return (
    <GlassSheet open={open} title={t.confirmLeaveMatchTitle} onClose={onStay} maxWidth={420}>
      <View testID="confirm-leave-match-modal" style={{ padding: 16, gap: 14 }}>
        <Text style={TYPE.body}>{t.confirmLeaveMatchBody}</Text>
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
          <View ref={stayWrapperRef}>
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
