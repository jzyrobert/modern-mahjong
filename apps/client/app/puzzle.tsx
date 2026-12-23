import { useI18n } from '@/src/i18n';
import { PuzzleScreen } from '@/src/ui/puzzle/PuzzleScreen';
import { resolvePuzzleStart } from '@/src/ui/puzzle/puzzleNavigation';
import { useLocalSearchParams } from 'expo-router';
import Head from 'expo-router/head';

export default function PuzzleRoute() {
  const { mode, drill } = useLocalSearchParams<{
    mode?: string | string[];
    drill?: string | string[];
  }>();
  const start = resolvePuzzleStart(mode, drill);
  const { t } = useI18n();
  return (
    <>
      <Head>
        <title>{`${t.dailyPuzzle} · ${t.puzzleBrand}`}</title>
      </Head>
      <PuzzleScreen key={`${start.initialMode}/${start.initialCategory}`} {...start} />
    </>
  );
}
