import { useState } from 'react';
import { Pressable, Text, type ViewStyle } from 'react-native';
import { CONTROL_WEIGHT, HOVER_TRANSITION, MENU, TYPE } from './theme';

export function FilterChip({
  label,
  accessibilityLabel,
  active,
  role = 'radio',
  style,
  testID,
  onPress,
}: {
  label: string;
  accessibilityLabel?: string;
  active: boolean;
  role?: 'radio' | 'checkbox';
  style?: ViewStyle;
  testID: string;
  onPress: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      testID={testID}
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: active, selected: active }}
      aria-checked={active}
      tabIndex={role === 'checkbox' || active ? 0 : -1}
      style={({ pressed }) => ({
        minHeight: 40,
        minWidth: 40,
        alignItems: 'center',
        paddingHorizontal: 11,
        paddingVertical: 6,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: active || hovered ? MENU.goldEdge : MENU.hairline,
        backgroundColor: active ? MENU.goldTint : pressed || hovered ? MENU.fillHi : MENU.fill,
        justifyContent: 'center',
        ...HOVER_TRANSITION,
        ...style,
      })}
    >
      <Text
        style={[
          TYPE.small,
          {
            textAlign: 'center',
            fontWeight: active ? '700' : CONTROL_WEIGHT,
            color: active ? MENU.goldHi : MENU.text2,
          },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}
