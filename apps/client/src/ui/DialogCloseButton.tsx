import { Pressable, Text, View } from 'react-native';
import { COLORS } from './colors';
import { MENU } from './menu/theme';

interface Props {
  glass: boolean;
  label: string;
  onClose: () => void;
}

/** The 32px roundel leaves a 44px touch target in every sheet header. */
export function DialogCloseButton({ glass, label, onClose }: Props) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onClose}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        margin: -6,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? (glass ? MENU.fillHi : COLORS.creamLow) : 'transparent',
      })}
    >
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: 16,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: glass ? MENU.fill : COLORS.paperHi,
          borderWidth: 1,
          borderColor: glass ? MENU.hairline : COLORS.hairline,
        }}
      >
        <Text
          style={{
            fontSize: 18,
            lineHeight: 20,
            fontWeight: '700',
            color: glass ? MENU.text : COLORS.ink,
          }}
        >
          ×
        </Text>
      </View>
    </Pressable>
  );
}
