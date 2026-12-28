import { Platform, TextInput } from 'react-native';
import { useI18n } from '../i18n';
import { Modal } from './Modal';
import { MENU } from './menu/theme';

export function ManualCopyDialog({
  value,
  onClose,
  testID,
}: {
  value: string;
  onClose: () => void;
  testID: string;
}) {
  const { m } = useI18n();
  return (
    <Modal open title={m.copyManually} onClose={onClose}>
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
          borderColor: MENU.goldEdge,
          borderRadius: 10,
          paddingHorizontal: 12,
          fontSize: 16,
          color: MENU.text,
          backgroundColor: MENU.fill,
        }}
      />
    </Modal>
  );
}
