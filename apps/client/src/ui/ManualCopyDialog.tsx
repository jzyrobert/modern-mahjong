import { Platform, TextInput } from 'react-native';
import { useI18n } from '../i18n';
import { COLORS } from './colors';
import { Modal } from './Modal';
import { MENU } from './menu/theme';

export function ManualCopyDialog({
  value,
  glass = true,
  onClose,
  testID,
}: {
  value: string;
  glass?: boolean;
  onClose: () => void;
  testID: string;
}) {
  const { m } = useI18n();
  return (
    <Modal open variant={glass ? 'glass' : 'paper'} title={m.copyManually} onClose={onClose}>
      <TextInput
        testID={testID}
        accessibilityLabel={m.copyManually}
        value={value}
        readOnly
        selectTextOnFocus
        {...(Platform.OS === 'web' ? { dataSet: { autofocus: 'true' } } : { autoFocus: true })}
        style={{
          minHeight: 46,
          margin: 16,
          borderWidth: 1,
          borderColor: glass ? MENU.goldEdge : COLORS.hairline,
          borderRadius: 10,
          paddingHorizontal: 12,
          fontSize: 16,
          color: glass ? MENU.text : COLORS.ink,
          backgroundColor: glass ? MENU.fill : COLORS.paperHi,
        }}
      />
    </Modal>
  );
}
