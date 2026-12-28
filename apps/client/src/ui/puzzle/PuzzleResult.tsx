import { type Href, useFocusEffect, useRouter } from 'expo-router';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef } from 'react';
import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { DAILY_MODES, todayDateKey, usePuzzleStreak } from '../../state/puzzle-streak';
import { GlassCard } from '../menu/GlassCard';
import { TrophyIcon } from '../menu/icons';
import { GlassButton, GoldButton } from '../menu/MenuButtons';
import { heading, MENU, TYPE, webStyle } from '../menu/theme';
import { usePuzzleLayout } from './usePuzzleLayout';

export interface ChallengeActions {
  onNext: () => void;
  onSolve: () => void;
  dailyStep?: { label: string; onPress: () => void } | undefined;
  daily: boolean;
  date?: string | undefined;
}

export interface PuzzleAnnouncer {
  announceVerdict: (text: string) => void;
}

/**
 * Provided by `PuzzleScreen` so verdict and 4/4 sweep announcements populate
 * persistently mounted live regions instead of freshly mounted banners.
 */
export const PuzzleAnnouncerContext = createContext<PuzzleAnnouncer | null>(null);

/**
 * Provided by `PuzzleScreen` so `PuzzleResult` evaluates daily sweep state
 * against `usePuzzleDate()` instead of calling `todayDateKey()` inline.
 */
export const PuzzleDateContext = createContext<string | null>(null);

export function PuzzleResult({
  correct,
  close = false,
  summary,
  children,
  calculatorPath,
  daily,
  date,
  drill = false,
  onNext,
  dailyStep,
}: {
  correct: boolean;
  close?: boolean;
  summary: string;
  children?: ReactNode;
  /** `/calculator?h=...` link reproducing this hand under the puzzle's own rules. */
  calculatorPath: string;
  daily: boolean;
  date?: string | undefined;
  drill?: boolean;
  onNext: () => void;
  dailyStep?: ChallengeActions['dailyStep'];
}) {
  const { t } = useI18n();
  const router = useRouter();
  const announcer = useContext(PuzzleAnnouncerContext);
  const contextDate = useContext(PuzzleDateContext);
  const activeDate = date ?? contextDate ?? todayDateKey();
  const sweep = usePuzzleStreak(
    ({ streak }) =>
      streak.lastSolvedDate === activeDate && streak.solvedModes?.length === DAILY_MODES.length,
  );
  const verdictLabel = correct ? t.compareOptimalLabel : close ? t.puzzleClose : t.puzzleMissed;
  const dailyBadge =
    daily && correct ? (sweep ? `${t.puzzleSweep} · 4/4` : t.puzzleTodaySolved) : '';
  const announcedText = [verdictLabel, announcer && sweep ? '' : dailyBadge, summary]
    .filter(Boolean)
    .join(' · ');
  useEffect(() => {
    announcer?.announceVerdict(announcedText);
  }, [announcer, announcedText]);
  const banner = useRef<View>(null);
  // Grading disables or removes the answer control. Return to the same
  // result after exploring the hand in the calculator, too.
  useFocusEffect(
    useCallback(() => {
      const node = banner.current;
      if (typeof HTMLElement !== 'undefined' && node instanceof HTMLElement) {
        node.focus({ preventScroll: true });
        node.scrollIntoView({ block: 'start' });
      }
    }, []),
  );
  const compact = usePuzzleLayout().tableWidth < (dailyStep ? 650 : 520);
  const NextButton = dailyStep ? GlassButton : GoldButton;
  const accent = correct ? MENU.successHi : close ? MENU.goldHi : MENU.redHi;
  return (
    <GlassCard hover={false} testID="puzzle-result" style={{ padding: compact ? 12 : 20, gap: 16 }}>
      <View
        ref={banner}
        testID="puzzle-verdict"
        tabIndex={-1}
        role="group"
        accessibilityLabel={t.resultLabel}
        accessibilityLiveRegion={announcer ? undefined : 'polite'}
        style={{
          ...webStyle({ scrollMarginTop: compact ? 20 : 28 }),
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
          <Text style={[heading(22), { color: accent }]}>{verdictLabel}</Text>
          {daily && correct ? (
            <Text style={[TYPE.small, { color: MENU.goldHi }]}>{dailyBadge}</Text>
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
          onPress={() => router.push(calculatorPath as Href)}
        >
          {t.puzzleExploreInCalculator}
        </GlassButton>
        <NextButton testID={drill ? 'drill-next-button' : undefined} onPress={onNext}>
          {drill ? t.skillDrillsNext : t.puzzleNextRandom}
        </NextButton>
        {dailyStep && (
          <GoldButton testID="puzzle-daily-next" onPress={dailyStep.onPress}>
            {dailyStep.label}
          </GoldButton>
        )}
      </View>
    </GlassCard>
  );
}
