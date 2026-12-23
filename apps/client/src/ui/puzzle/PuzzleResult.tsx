import type { Tile } from '@mahjong/game-logic';
import { type Href, useRouter } from 'expo-router';
import { type ReactNode, useEffect, useRef } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { useI18n } from '../../i18n';
import { DAILY_MODES, todayDateKey, usePuzzleStreak } from '../../state/puzzle-streak';
import { buildCalculatorPathFromHand } from '../calculator/calculatorHelpers';
import { GlassCard } from '../menu/GlassCard';
import { GlassButton, GoldButton } from '../menu/MenuButtons';
import { TrophyIcon } from '../menu/icons';
import { MENU, TYPE, heading } from '../menu/theme';

export interface ChallengeActions {
  onNext: () => void;
  onSolve: () => void;
  daily: boolean;
}

export function PuzzleResult({
  correct,
  close = false,
  summary,
  children,
  hand,
  path,
  daily,
  drill = false,
  onNext,
}: {
  correct: boolean;
  close?: boolean;
  summary: string;
  children?: ReactNode;
  hand: readonly Tile[];
  path?: string;
  daily: boolean;
  drill?: boolean;
  onNext: () => void;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const sweep = usePuzzleStreak(
    ({ streak }) =>
      streak.lastSolvedDate === todayDateKey() && streak.solvedModes?.length === DAILY_MODES.length,
  );
  const banner = useRef<View>(null);
  useEffect(() => {
    // Keep the selected tiles in view above the verdict on short screens.
    const node = banner.current;
    if (typeof HTMLElement !== 'undefined' && node instanceof HTMLElement) {
      node.scrollIntoView({ block: 'center' });
    }
  }, []);
  const compact = useWindowDimensions().width < 520;
  const accent = correct ? '#88e5b5' : close ? MENU.goldHi : '#ffa799';
  return (
    <GlassCard hover={false} testID="puzzle-result" style={{ padding: compact ? 12 : 20, gap: 16 }}>
      <View
        ref={banner}
        accessibilityLiveRegion="polite"
        style={{
          padding: 14,
          borderRadius: 10,
          gap: 6,
          borderLeftWidth: 3,
          borderColor: accent,
          backgroundColor: correct ? MENU.successTint : close ? MENU.goldTint : MENU.redTint,
        }}
      >
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {daily && correct ? <TrophyIcon size={20} color={MENU.goldHi} /> : null}
          <Text style={[heading(22), { color: accent }]}>
            {correct ? t.compareOptimalLabel : close ? t.puzzleClose : t.puzzleMissed}
          </Text>
          {daily && correct ? (
            <Text style={[TYPE.small, { color: MENU.goldHi }]}>
              {sweep ? `${t.puzzleSweep} · 4/4` : t.puzzleTodaySolved}
            </Text>
          ) : null}
        </View>
        <Text style={[TYPE.body, { color: MENU.text }]}>{summary}</Text>
      </View>
      {children}
      <View
        style={{
          flexDirection: compact ? 'column' : 'row',
          justifyContent: 'flex-end',
          gap: 10,
          borderTopWidth: 1,
          borderColor: MENU.hairline,
          paddingTop: 14,
        }}
      >
        <GlassButton
          testID="puzzle-open-calculator"
          onPress={() =>
            router.push((path ?? buildCalculatorPathFromHand({ concealed: hand })) as Href)
          }
        >
          {t.puzzleExploreInCalculator}
        </GlassButton>
        <GoldButton
          testID={drill ? 'drill-next-button' : undefined}
          accessibilityLabel={drill ? t.skillDrillsNext : t.puzzleNextRandom}
          onPress={onNext}
        >
          {drill ? t.skillDrillsNext : t.puzzleNext}
        </GoldButton>
      </View>
    </GlassCard>
  );
}
