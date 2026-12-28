import {
  DRILL_CATEGORIES,
  type DrillCategoryId,
  generateCategoryDrill,
  generateTacticalPuzzle,
} from '@mahjong/game-logic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import {
  DAILY_MODES,
  drillSolvedCount,
  todayDateKey,
  usePuzzleStreak,
} from '../../state/puzzle-streak';
import { Main } from '../Main';
import { LiveRegion } from '../match/TableAnnouncer';
import { LobbyBackdrop } from '../menu/LobbyBackdrop';
import { MENU, TYPE, webStyle } from '../menu/theme';
import { ClaimChallenge } from './ClaimChallenge';
import { DailyResults } from './DailyResults';
import { DiscardChallenge } from './DiscardChallenge';
import { drillSeedKey, formatDrillCategory } from './drillHelpers';
import { DrillChip, PuzzleModes } from './PuzzleModes';
import { PuzzleAnnouncerContext, PuzzleDateContext } from './PuzzleResult';
import { type Mode, nextDailyChallenge, type PuzzleStart, practiceFor } from './puzzleNavigation';
import { ScoreQuizCard } from './ScoreQuizCard';
import { buildDailyScoreQuiz, buildPracticeScoreQuiz } from './scoreQuizHelpers';
import { usePuzzleLayout } from './usePuzzleLayout';
import { WaitChallenge } from './WaitChallenge';

function deal(
  mode: Mode,
  date: string,
  index: number,
  category: DrillCategoryId,
  drillIndex: number,
) {
  switch (mode) {
    case 'skill-drills':
      return generateCategoryDrill(category, drillSeedKey(date, drillIndex));
    case 'daily-score':
      return buildDailyScoreQuiz(date);
    case 'practice-score':
      return buildPracticeScoreQuiz(date, index);
    case 'daily-discard':
    case 'random-discard':
      return generateTacticalPuzzle(
        mode === 'daily-discard' ? `${date}:discard` : `rand-discard-${date}-${index}`,
        { kind: 'best-discard' },
      );
    case 'daily-waits':
    case 'random-waits':
      return generateTacticalPuzzle(
        mode === 'daily-waits' ? `${date}:waits` : `rand-waits-${date}-${index}`,
        { kind: 'find-waits' },
      );
    case 'daily-claim':
    case 'random-claim':
      return generateTacticalPuzzle(
        mode === 'daily-claim' ? `${date}:claim` : `rand-claim-${date}-${index}`,
        { kind: 'claim-or-pass' },
      );
  }
}

const MIDNIGHT_ROLLOVER_BUFFER_MS = 1000;

export function usePuzzleDate() {
  const [date, setDate] = useState(() => todayDateKey());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      const midnight = new Date(`${date}T12:00:00`);
      midnight.setHours(24, 0, 0, 0);
      const delay = Math.max(0, midnight.getTime() - Date.now()) + MIDNIGHT_ROLLOVER_BUFFER_MS;
      timer = setTimeout(refresh, delay);
    };
    const refresh = () => {
      const next = todayDateKey();
      if (next !== date) {
        setDate(next);
        return;
      }
      if (timer !== undefined) clearTimeout(timer);
      schedule();
    };
    schedule();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      subscription.remove();
    };
  }, [date]);
  return date;
}

export function PuzzleScreen({ initialMode, initialCategory }: PuzzleStart) {
  const { t, locale } = useI18n();
  const { padding, gap, rail, side } = usePuzzleLayout();
  const scroll = useRef<ScrollView>(null);
  const focusNext = useRef(false);
  const date = usePuzzleDate();
  const { streak, markDailySolved, markDrillSolved } = usePuzzleStreak();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [category, setCategory] = useState<DrillCategoryId>(initialCategory);
  const [index, setIndex] = useState(1);
  const [drillIndex, setDrillIndex] = useState(1);
  // Remount answer state even when a player taps the same daily to try again.
  const [attempt, setAttempt] = useState(0);
  const [verdictAnnouncement, setVerdictAnnouncement] = useState({ text: '', seq: 0 });
  const [sweepAnnouncement, setSweepAnnouncement] = useState({ text: '', seq: 0 });
  const announceVerdict = useCallback((text: string) => {
    setVerdictAnnouncement((prev) => ({ text, seq: prev.seq + 1 }));
  }, []);
  const clearVerdict = useCallback(() => {
    setVerdictAnnouncement((prev) => (prev.text === '' ? prev : { text: '', seq: prev.seq }));
  }, []);
  const announcer = useMemo(() => ({ announceVerdict }), [announceVerdict]);
  const completed = streak.lastSolvedDate === date ? (streak.solvedModes ?? []) : [];
  const isDailySweep = completed.length === DAILY_MODES.length;
  const prevSweepDateRef = useRef(date);
  const prevSweepRef = useRef(isDailySweep);
  useEffect(() => {
    if (prevSweepDateRef.current !== date) {
      prevSweepDateRef.current = date;
      prevSweepRef.current = isDailySweep;
      setSweepAnnouncement((prev) => (prev.text === '' ? prev : { text: '', seq: prev.seq }));
      return;
    }
    if (!prevSweepRef.current && isDailySweep) {
      setSweepAnnouncement((prev) => ({
        text: `${t.puzzleSweep} · 4/4`,
        seq: prev.seq + 1,
      }));
    }
    prevSweepRef.current = isDailySweep;
  }, [date, isDailySweep, t.puzzleSweep]);
  // The Next button unmounts with the previous verdict. Keep a keyboard
  // player in the challenge instead of restarting at the page header.
  const focusChallenge = useCallback((node: View | null) => {
    if (!node || !focusNext.current) return;
    focusNext.current = false;
    if (typeof HTMLElement !== 'undefined' && node instanceof HTMLElement) {
      node.focus({ preventScroll: true });
      node.scrollIntoView({ block: 'start' });
    }
  }, []);

  const changeMode = (next: Mode) => {
    // On short screens the section controls remain beside a scrolled result.
    // Choosing another challenge should start at its question.
    if (side && !focusNext.current) scroll.current?.scrollTo({ y: 0, animated: false });
    clearVerdict();
    setMode(next);
    if (!(next in practiceFor) && next !== 'skill-drills') setIndex((n) => n + 1);
    setAttempt((n) => n + 1);
  };
  const puzzle = useMemo(
    () => deal(mode, date, index, category, drillIndex),
    [mode, date, index, category, drillIndex],
  );
  const daily =
    mode === 'daily-discard' ||
    mode === 'daily-waits' ||
    mode === 'daily-claim' ||
    mode === 'daily-score';
  const drill = mode === 'skill-drills';
  const solveKey = `${mode}-${date}-${attempt}-${drillIndex}`;
  const solvedKeyRef = useRef<string | null>(null);
  const nextDaily = daily ? nextDailyChallenge(mode, completed) : undefined;
  const actions = {
    dailyStep: nextDaily
      ? {
          label: nextDaily === mode ? t.puzzleRetry : t.puzzleNextDaily,
          onPress: () => {
            focusNext.current = true;
            changeMode(nextDaily);
          },
        }
      : undefined,
    daily,
    date,
    onSolve: () => {
      if (solvedKeyRef.current === solveKey) return;
      solvedKeyRef.current = solveKey;
      if (daily) markDailySolved(date, mode);
      else if (drill) markDrillSolved(category);
    },
    onNext: () => {
      focusNext.current = true;
      clearVerdict();
      if (drill) setDrillIndex((n) => n + 1);
      else changeMode(daily ? practiceFor[mode] : mode);
    },
  };
  return (
    <PuzzleAnnouncerContext.Provider value={announcer}>
      <PuzzleDateContext.Provider value={date}>
        <View
          style={{ flex: 1, backgroundColor: MENU.void0, ...webStyle({ overflow: 'clip' }) }}
          testID="puzzle-screen"
        >
          <LobbyBackdrop scene={false} backs={false} glow={{ x: 0.5, y: 0.24 }} />
          <LiveRegion
            testID="puzzle-verdict-announcer"
            live="polite"
            message={verdictAnnouncement}
          />
          <LiveRegion testID="puzzle-sweep-announcer" live="polite" message={sweepAnnouncement} />
          <SafeAreaView style={{ flex: 1 }}>
            <ScrollView
              ref={scroll}
              contentContainerStyle={{
                padding,
                paddingBottom: side ? 12 : 40,
                flexDirection: side ? 'row' : 'column',
                gap,
                width: '100%',
                maxWidth: 1000,
                alignSelf: 'center',
              }}
            >
              <View
                style={{
                  gap: side ? 8 : gap,
                  ...(side
                    ? {
                        width: rail,
                        alignSelf: 'flex-start',
                        ...webStyle({ position: 'sticky', top: padding }),
                      }
                    : {}),
                }}
              >
                <PuzzleModes dateKey={date} mode={mode} onChange={changeMode} />
              </View>
              <Main style={{ gap, ...(side ? { flex: 1, minWidth: 0 } : {}) }}>
                {drill ? (
                  <View testID="drill-category-picker" style={{ gap: 8 }}>
                    <View
                      accessibilityRole="radiogroup"
                      accessibilityLabel={t.skillDrillsMode}
                      style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}
                    >
                      {DRILL_CATEGORIES.map((cat) => (
                        <DrillChip
                          key={cat.id}
                          active={category === cat.id}
                          testID={`drill-category-${cat.id}`}
                          label={formatDrillCategory(cat.id, locale).title}
                          count={drillSolvedCount(streak, cat.id)}
                          onPress={() => {
                            if (category === cat.id) return;
                            clearVerdict();
                            setCategory(cat.id);
                            setDrillIndex(1);
                            setAttempt((n) => n + 1);
                          }}
                        />
                      ))}
                    </View>
                    <Text style={[TYPE.small, { color: MENU.text2, textAlign: 'center' }]}>
                      #{drillIndex} · {formatDrillCategory(category, locale).description}
                    </Text>
                  </View>
                ) : null}
                <View
                  key={`${date}-${attempt}-${drillIndex}`}
                  tabIndex={-1}
                  role="group"
                  aria-labelledby="puzzle-question"
                  ref={focusChallenge}
                  testID={
                    drill
                      ? 'drill-card'
                      : puzzle.kind === 'score-faan'
                        ? 'score-quiz-card'
                        : undefined
                  }
                  style={{ gap: 14 }}
                >
                  {puzzle.kind === 'score-faan' ? (
                    <ScoreQuizCard quiz={puzzle} {...actions} />
                  ) : puzzle.kind === 'find-waits' ? (
                    <WaitChallenge puzzle={puzzle} {...actions} />
                  ) : puzzle.kind === 'claim-or-pass' ? (
                    <ClaimChallenge puzzle={puzzle} {...actions} />
                  ) : (
                    <DiscardChallenge puzzle={puzzle} {...actions} />
                  )}
                </View>
                {daily && completed.length > 0 && (
                  <DailyResults
                    key={date + completed.length}
                    dateKey={date}
                    completed={completed}
                    streak={streak.currentStreak}
                  />
                )}
              </Main>
            </ScrollView>
          </SafeAreaView>
        </View>
      </PuzzleDateContext.Provider>
    </PuzzleAnnouncerContext.Provider>
  );
}
