import { ChevronLeftIcon } from './icons';
import { GlassButton } from './MenuButtons';
import { MENU } from './theme';

/** A consistent return control for the pages that open from the lobby. */
export function BackButton({
  label,
  onPress,
  testID,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  testID?: string;
  accessibilityLabel?: string;
}) {
  return (
    <GlassButton
      size="sm"
      testID={testID}
      accessibilityLabel={accessibilityLabel ?? label}
      icon={<ChevronLeftIcon size={12} color={MENU.text} />}
      style={{ minHeight: 44, minWidth: 44, paddingHorizontal: 10, gap: 6 }}
      onPress={onPress}
    >
      {label}
    </GlassButton>
  );
}
