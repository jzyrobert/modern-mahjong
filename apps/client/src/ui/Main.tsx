import type { ReactNode } from 'react';
import { View, type ViewStyle } from 'react-native';

interface MainProps {
  style?: ViewStyle;
  testID?: string;
  children: ReactNode;
}

/** The page's own content, which screen readers can jump to past the top bar. One per route. */
export function Main(props: MainProps) {
  return <View role="main" {...props} />;
}
