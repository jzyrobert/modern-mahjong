import type { Tile as MTile } from '@mahjong/game-logic';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import {
  DAILY_MODES,
  type DailyMode,
  previousDateKey,
  usePuzzleStreak,
} from '../../state/puzzle-streak';
import { BackButton } from '../menu/BackButton';
import { CheckIcon, TrophyIcon } from '../menu/icons';
import { SegmentedControl } from '../menu/SegmentedControl';
import { HOVER_TRANSITION, heading, MENU, TYPE, webStyle } from '../menu/theme';
import { Tile } from '../Tile';
import { useBackButton } from '../useGoBack';
import { challengeFor, type Mode, practiceFor } from './puzzleNavigation';
import { usePuzzleLayout } from './usePuzzleLayout';

type Section = 'daily' | 'practice' | 'skill-drills';

const symbols: Record<DailyMode, MTile> = {
  'daily-discard': { kind: 'suit', suit: 'man', rank: 1, copy: 0 },
  'daily-waits': { kind: 'suit', suit: 'pin', rank: 5, copy: 0 },
  'daily-claim': { kind: 'honor', honor: 'Z', copy: 0 },
  'daily-score': { kind: 'suit', suit: 'sou', rank: 8, copy: 0 },
};

export function PuzzleModes({
  mode,
  dateKey,
  onChange,
}: {
  mode: Mode;
  dateKey: string;
  onChange: (mode: Mode) => void;
}) {
  const { t, locale } = useI18n();
  const back = useBackButton();
  const { width, side, compact, rail, gap, padding } = usePuzzleLayout();
  const spacing = side ? 8 : gap;
  const narrow = side || width < 640;
  const tight = side || width < 360;
  const stackStats = side || width < 420;
  const streak = usePuzzleStreak((s) => s.streak);
  const today = streak.lastSolvedDate === dateKey;
  const current =
    today || streak.lastSolvedDate === previousDateKey(dateKey) ? streak.currentStreak : 0;
  const completed = today ? (streak.solvedModes ?? []) : [];
  // Drills have categories of their own. Return to the previous kind of
  // challenge when leaving them, including after opening a deep link.
  const [beforeDrills, setBeforeDrills] = useState<DailyMode>('daily-discard');
  const challenge = challengeFor(mode) ?? beforeDrills;
  const section: Section =
    mode === 'skill-drills' ? mode : mode === challenge ? 'daily' : 'practice';
  const daily = section === 'daily';
  const labels = {
    'daily-discard': t.bestDiscardChallenge,
    'daily-waits': t.findWaitsChallenge,
    'daily-claim': t.claimOrPassChallenge,
    'daily-score': t.scoreTheHandChallenge,
  };
  const date = new Date(`${dateKey}T12:00:00`).toLocaleDateString(
    locale === 'en' ? 'en-GB' : locale,
    { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' },
  );
  function selectSection(next: Section) {
    if (next === 'skill-drills') {
      setBeforeDrills(challenge);
      onChange(next);
      return;
    }
    onChange(next === 'daily' ? challenge : practiceFor[challenge]);
  }

  const title = (
    <View style={{ alignItems: 'center', gap: compact ? 4 : 7, maxWidth: '100%' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ height: 1, width: tight ? 14 : 28, backgroundColor: MENU.goldEdge }} />
        <Text
          style={[
            TYPE.label,
            {
              color: MENU.goldHi,
              textAlign: 'center',
              flexShrink: 1,
              letterSpacing: compact ? 1 : 1.6,
            },
          ]}
        >
          {daily ? date : t.puzzleUnranked}
        </Text>
        <View style={{ height: 1, width: tight ? 14 : 28, backgroundColor: MENU.goldEdge }} />
      </View>
      <Text
        testID="puzzle-title"
        accessibilityRole="header"
        style={[heading(tight ? 23 : compact ? 28 : 40), { textAlign: 'center' }]}
      >
        {daily ? t.dailyPuzzle : section === 'practice' ? t.randomPractice : t.skillDrillsMode}
      </Text>
    </View>
  );
  return (
    <View
      style={{
        gap: spacing,
        ...(side && {
          width: rail,
          alignSelf: 'flex-start',
          ...webStyle({ position: 'sticky', top: padding }),
        }),
      }}
    >
      <View role="banner" style={{ gap: spacing }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 6,
          }}
        >
          <View style={{ ...(narrow ? {} : { flex: 1 }), minWidth: 74, alignItems: 'flex-start' }}>
            <BackButton testID="puzzle-back-button" {...back} />
          </View>
          {!narrow && title}
          <View style={{ flex: 1, minWidth: stackStats ? 132 : 156, alignItems: 'flex-end' }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: stackStats ? 6 : 7,
                paddingHorizontal: stackStats ? 10 : 12,
                paddingVertical: stackStats ? 5 : 7,
                backgroundColor: MENU.goldTint,
                borderRadius: 99,
                borderWidth: 1,
                borderColor: MENU.goldEdge,
              }}
            >
              <TrophyIcon size={15} color={MENU.goldHi} />
              <Text
                testID="puzzle-streak"
                style={[TYPE.small, { color: MENU.goldHi, fontWeight: '700', textAlign: 'center' }]}
              >
                {t.puzzleStreak}
                {stackStats ? '\n' : ' '}
                {current}
              </Text>
              <View
                aria-hidden
                style={{ width: 1, height: stackStats ? 22 : 12, backgroundColor: MENU.goldEdge }}
              />
              <Text
                testID="puzzle-best"
                style={[TYPE.small, { color: MENU.text2, textAlign: 'center' }]}
              >
                {t.puzzleBest}
                {stackStats ? '\n' : ' '}
                {streak.bestStreak}
              </Text>
            </View>
          </View>
        </View>
        {narrow && title}
      </View>
      <View role="region" accessibilityLabel={t.puzzleChooseChallenge} style={{ gap: spacing }}>
        <View style={{ width: '100%', alignSelf: 'center', maxWidth: 530 }}>
          <SegmentedControl<Section>
            name={t.puzzleMode}
            selected={section}
            stretch
            compact={narrow}
            onSelect={selectSection}
            options={[
              {
                value: 'daily',
                label: t.puzzleDaily,
                testID: 'puzzle-section-daily',
                count: `${completed.length} / ${DAILY_MODES.length}`,
              },
              { value: 'practice', label: t.puzzleTraining, testID: 'puzzle-section-practice' },
              {
                value: 'skill-drills',
                label: t.skillDrillsMode,
                testID: 'puzzle-mode-skill-drills',
              },
            ]}
          />
        </View>
        {section !== 'skill-drills' && (
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={daily ? t.puzzleChallenges : t.puzzlePractice}
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: tight ? 6 : compact ? 8 : 12 }}
          >
            {DAILY_MODES.map((id) => {
              const next = daily ? id : practiceFor[id];
              return (
                <Challenge
                  key={id}
                  id={id}
                  mode={next}
                  compact={compact}
                  narrow={narrow}
                  tight={tight}
                  label={labels[id]}
                  active={mode === next}
                  solved={daily && completed.includes(id)}
                  onPress={() => {
                    if (daily || mode !== next) onChange(next);
                  }}
                />
              );
            })}
          </View>
        )}
      </View>
    </View>
  );
}

function Challenge({
  id,
  mode,
  tight,
  compact,
  narrow,
  active,
  solved,
  label,
  onPress,
}: {
  id: DailyMode;
  mode: Mode;
  tight: boolean;
  compact: boolean;
  narrow: boolean;
  active: boolean;
  solved: boolean;
  label: string;
  onPress: () => void;
}) {
  const { t, m } = useI18n();
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      testID={`puzzle-mode-${mode}`}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={`${m.labelled(mode === id ? t.puzzleDaily : t.puzzleTraining, label)}${solved ? ` · ${t.puzzleTodaySolved}` : ''}`}
      accessibilityState={{ selected: active, checked: active }}
      aria-checked={active}
      tabIndex={active ? 0 : -1}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={({ pressed }) => ({
        flexGrow: 1,
        flexBasis: narrow ? '46%' : '22%',
        minHeight: 48,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: tight ? 5 : compact ? 7 : 16,
        paddingVertical: tight ? 6 : compact ? 9 : 16,
        gap: compact ? 5 : 13,
        backgroundColor: active ? MENU.jade : hover ? MENU.fillHi : MENU.void1,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: active ? MENU.goldHi : hover ? MENU.goldEdge : MENU.hairline,
        boxShadow: active ? '0px 4px 16px rgba(216,168,90,0.12)' : MENU.shadowSoft,
        ...webStyle({
          backgroundImage: 'linear-gradient(125deg, rgba(255,242,196,0.07), transparent 75%)',
        }),
        ...HOVER_TRANSITION,
        transform: [{ translateY: pressed ? 1 : hover ? -2 : 0 }],
      })}
    >
      <View aria-hidden style={{ transform: [{ rotate: '-9deg' }] }}>
        <Tile
          tile={symbols[id]}
          width={tight ? 17 : compact ? 22 : 28}
          height={tight ? 24 : compact ? 31 : 39}
          elevation="hand"
        />
      </View>
      <Text
        style={[
          TYPE.sans,
          {
            flex: 1,
            fontSize: compact ? 12 : 15,
            fontWeight: '700',
            color: active ? MENU.text : MENU.text2,
          },
        ]}
      >
        {label}
      </Text>
      {solved && (
        <View
          style={{
            flexShrink: 0,
            width: 18,
            height: 18,
            borderRadius: 9,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: MENU.goldHi,
          }}
        >
          <CheckIcon size={12} color={MENU.goldInk} />
        </View>
      )}
    </Pressable>
  );
}

export function DrillChip({
  active,
  label,
  count,
  onPress,
  testID,
}: {
  active: boolean;
  label: string;
  count: number;
  onPress: () => void;
  testID: string;
}) {
  const [hover, setHover] = useState(false);
  const { t, m } = useI18n();
  const compact = usePuzzleLayout().tableWidth < 780;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={`${label} · ${t.puzzleSolved}${m.note(count)}`}
      accessibilityState={{ selected: active, checked: active }}
      aria-checked={active}
      tabIndex={active ? 0 : -1}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={({ pressed }) => ({
        paddingHorizontal: 8,
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flexBasis: compact ? '46%' : '17%',
        flexGrow: 1,
        paddingVertical: 6,
        justifyContent: 'center',
        borderRadius: 8,
        borderWidth: 1,
        borderColor: active ? MENU.gold : hover ? MENU.goldEdge : MENU.hairline,
        backgroundColor: active ? MENU.goldTint : pressed || hover ? MENU.fillHi : MENU.fill,
        ...HOVER_TRANSITION,
      })}
    >
      <Text
        style={[
          TYPE.small,
          {
            flexShrink: 1,
            textAlign: 'center',
            fontWeight: '600',
            color: active ? MENU.goldHi : MENU.text2,
          },
        ]}
      >
        {label}
      </Text>
      <Text
        style={[
          TYPE.small,
          {
            color: count ? MENU.goldHi : MENU.text2,
            fontWeight: '700',
            backgroundColor: MENU.fillHi,
            paddingHorizontal: 6,
            paddingVertical: 3,
            borderRadius: 8,
          },
        ]}
      >
        ({count})
      </Text>
    </Pressable>
  );
}
