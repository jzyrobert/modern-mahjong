import { useWindowDimensions } from 'react-native';
import { useStableViewportHeight } from '../useStableViewportHeight';
import { puzzleLayout } from './puzzleLayout';

/** Keep the columns still when only a mobile browser's address bar changes height. */
export function usePuzzleLayout() {
  const { width } = useWindowDimensions();
  const height = useStableViewportHeight();
  return { width, ...puzzleLayout(width, height) };
}
