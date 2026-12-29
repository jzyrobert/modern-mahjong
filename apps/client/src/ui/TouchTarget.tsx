import type { ReactNode, Ref } from 'react';
import {
  Platform,
  Pressable,
  type PressableProps,
  Switch,
  type SwitchProps,
  View,
} from 'react-native';

/** How far beyond its visible edges a control takes taps, in px. */
export interface TouchSlop {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}

/**
 * A `Pressable` that looks small and is easy to hit. react-native-web ignores
 * `hitSlop`, so there an empty child reaches past the edges instead. Whatever
 * is drawn after the control stays on top of that area and keeps its own taps;
 * an earlier control does not, so stop `slop` short of one.
 */
export function TouchTarget({
  slop,
  children,
  ...props
}: Omit<PressableProps, 'children' | 'hitSlop'> & {
  slop: TouchSlop;
  children: ReactNode;
  ref?: Ref<View>;
}) {
  const { top = 0, bottom = 0, left = 0, right = 0 } = slop;
  return (
    <Pressable {...props} hitSlop={slop}>
      {Platform.OS === 'web' ? (
        <View
          style={{
            position: 'absolute',
            top: -top,
            bottom: -bottom,
            left: -left,
            right: -right,
          }}
        />
      ) : null}
      {children}
    </Pressable>
  );
}

/** RN Web renders Switch with a checkbox. A native label makes the text,
 * hint and space around it a single target with one keyboard stop. */
export function TouchSwitch({
  value,
  disabled,
  onChange,
  children,
  compact = false,
  testID,
  ...props
}: Omit<SwitchProps, 'value' | 'onChange' | 'onValueChange' | 'children'> & {
  value: boolean;
  onChange: (value: boolean) => void;
  children: ReactNode;
  compact?: boolean;
}) {
  const control = <Switch {...props} value={value} disabled={disabled} onValueChange={onChange} />;
  const gap = compact ? 12 : 14;
  if (Platform.OS === 'web') {
    return (
      // biome-ignore lint/a11y/noLabelWithoutControl: RN Web's Switch contains the label's checkbox. TouchTarget.test checks label.control.
      <label
        data-testid={testID}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap,
          // Dense rule rows have at least 8px above and below. Include that
          // space in the target without pushing other controls below the fold.
          paddingBlock: compact ? 8 : 11,
          marginBlock: compact ? -8 : 0,
          cursor: disabled ? 'default' : 'pointer',
          userSelect: 'none',
        }}
      >
        {children}
        {control}
      </label>
    );
  }
  return (
    <View
      testID={testID}
      style={{ flexDirection: 'row', alignItems: 'center', gap, paddingVertical: compact ? 0 : 11 }}
    >
      {children}
      {control}
    </View>
  );
}
