import { PuzzleScreen } from '@/src/ui/puzzle/PuzzleScreen';
import { resolvePuzzleStart } from '@/src/ui/puzzle/puzzleNavigation';
import { useLocalSearchParams } from 'expo-router';

export default function PuzzleRoute() {
  const { mode, drill } = useLocalSearchParams<{
    mode?: string | string[];
    drill?: string | string[];
  }>();
  const start = resolvePuzzleStart(mode, drill);
  return <PuzzleScreen key={`${start.initialMode}/${start.initialCategory}`} {...start} />;
}
