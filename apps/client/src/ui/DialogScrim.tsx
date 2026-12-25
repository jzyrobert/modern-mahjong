import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { Platform, Pressable, View, type ViewStyle } from 'react-native';
import { enterDialog } from './modalFocus';

interface DialogScrimProps {
  onPress: () => void;
  style: ViewStyle;
  children: ReactNode;
}

const web = Platform.OS === 'web';

/**
 * The full-screen layer of a dialog, around its `DialogCard`: a tap on it
 * closes the dialog. On web it also moves keyboard focus into the dialog and
 * back out, so it belongs inside the React Native `Modal`.
 *
 * On web neither part is a `Pressable`. That would make each of them focusable
 * whatever its props, and react-native-web focuses the first focusable element
 * of a dialog, where Enter would close it.
 */
export function DialogScrim(props: DialogScrimProps) {
  return web ? <WebScrim {...props} /> : <Pressable {...props} />;
}

function WebScrim({ onPress, style, children }: DialogScrimProps) {
  const ref = useRef<View>(null);
  const leave = useRef<(() => void) | null>(null);
  // Before react-native-web's own effect, which would remember the opener and
  // focus it when this dialog goes, even with another one open by then.
  useLayoutEffect(() => {
    leave.current = enterDialog(ref.current as unknown as HTMLElement);
  }, []);
  useEffect(() => () => leave.current?.(), []);
  const onClick = {
    onClick: (e: { target: unknown; currentTarget: unknown }) => {
      if (e.target === e.currentTarget) onPress();
    },
  };
  return (
    <View ref={ref} style={style} {...onClick}>
      {children}
    </View>
  );
}

/** The visible part of a dialog. Taps on it do not reach the `DialogScrim`. */
export function DialogCard(props: Omit<DialogScrimProps, 'onPress'>) {
  return web ? <View {...props} /> : <Pressable {...props} onPress={() => {}} />;
}

/** What makes an element a dialog to a screen reader in the browser. */
export function dialogProps(title: string): Record<string, unknown> {
  return web ? { role: 'dialog', 'aria-modal': true, 'aria-label': title } : {};
}
