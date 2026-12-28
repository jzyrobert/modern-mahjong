import { Pressable, Text, View } from 'react-native';
import { CONTROL_WEIGHT, HOVER_TRANSITION, MENU } from './theme';

type Option<T extends string> = {
  value: T;
  label: string;
  testID: string;
  count?: string;
};

/** A small, mutually exclusive set of views, shared by reference and practice. */
export function SegmentedControl<T extends string>({
  name,
  options,
  selected,
  onSelect,
  stretch = false,
  compact = false,
}: {
  name: string;
  options: readonly Option<T>[];
  selected: T;
  onSelect: (value: T) => void;
  stretch?: boolean;
  compact?: boolean;
}) {
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={name}
      style={{
        flexDirection: 'row',
        padding: 3,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: MENU.hairline,
        backgroundColor: MENU.fill,
        gap: compact ? 2 : 4,
      }}
    >
      {options.map(({ value, testID, label, count }) => {
        const active = selected === value;
        return (
          <Pressable
            key={value}
            testID={testID}
            onPress={() => !active && onSelect(value)}
            accessibilityRole="radio"
            accessibilityLabel={count ? `${label} · ${count}` : label}
            accessibilityState={{ selected: active, checked: active }}
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            style={({ pressed }) => ({
              ...(stretch ? { flex: 1, minWidth: 0 } : { minWidth: 108 }),
              minHeight: 44,
              paddingHorizontal: compact ? 2 : 12,
              paddingVertical: 4,
              borderRadius: 10,
              backgroundColor: active ? MENU.gold : pressed ? MENU.fillHi : 'transparent',
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'center',
              alignContent: 'center',
              columnGap: 6,
              ...HOVER_TRANSITION,
            })}
          >
            <Text
              style={{
                fontSize: compact ? 12 : 13,
                fontWeight: active ? '700' : CONTROL_WEIGHT,
                color: active ? MENU.goldInk : MENU.text,
                textAlign: 'center',
              }}
            >
              {label}
            </Text>
            {count && (
              <Text
                style={{
                  color: active ? MENU.goldInk : MENU.goldHi,
                  fontSize: compact ? 11 : 12,
                  fontWeight: '700',
                  fontVariant: ['tabular-nums'],
                }}
              >
                {count}
              </Text>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}
