import { Pressable, Text, View } from 'react-native';
import { MENU } from './menu/theme';

interface Props {
  label: string;
  onClose: () => void;
}

/** The 32px roundel leaves a 44px touch target in every sheet header. */
export function DialogCloseButton({ label, onClose }: Props) {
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
        backgroundColor: pressed ? MENU.fillHi : 'transparent',
      })}
    >
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: 16,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: MENU.fill,
          borderWidth: 1,
          borderColor: MENU.hairline,
        }}
      >
        <Text
          style={{
            fontSize: 18,
            lineHeight: 20,
            fontWeight: '700',
            color: MENU.text,
          }}
        >
          ×
        </Text>
      </View>
    </Pressable>
  );
}
