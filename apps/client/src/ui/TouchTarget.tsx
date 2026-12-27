import type { ReactNode } from 'react';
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
}: Omit<PressableProps, 'children' | 'hitSlop'> & { slop: TouchSlop; children: ReactNode }) {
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

const SWITCH_SLOP = 8;

/** A `Switch` that also takes taps just beside it. */
export function TouchSwitch({
  value,
  disabled,
  onChange,
  ...props
}: Omit<SwitchProps, 'value' | 'onChange' | 'onValueChange'> & {
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <View>
      {/* Behind the switch, which keeps the taps, focus and name of its own. */}
      <Pressable
        aria-hidden
        tabIndex={-1}
        disabled={disabled}
        onPress={() => onChange(!value)}
        style={{
          position: 'absolute',
          top: -SWITCH_SLOP,
          bottom: -SWITCH_SLOP,
          left: -SWITCH_SLOP,
          // Settings and rules both place the switch at the right edge.
          // Keep the extra hit area in its column, away from adjacent controls.
          right: 0,
        }}
      />
      <Switch {...props} value={value} disabled={disabled} onValueChange={onChange} />
    </View>
  );
}
