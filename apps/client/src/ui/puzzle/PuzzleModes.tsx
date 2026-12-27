import type { Tile as MTile } from '@mahjong/game-logic';
import { useState } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../../i18n';
import {
  DAILY_MODES,
  type DailyMode,
  previousDateKey,
  usePuzzleStreak,
} from '../../state/puzzle-streak';
import { BackButton } from '../menu/BackButton';
import { CheckIcon, DiceIcon, TrophyIcon } from '../menu/icons';
import { HOVER_TRANSITION, heading, MENU, TYPE, webStyle } from '../menu/theme';
import { Tile } from '../Tile';
import { useBackButton } from '../useGoBack';
import { DailyResults } from './DailyResults';
import { type Mode, practiceFor } from './puzzleNavigation';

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
  const { t, m, locale } = useI18n();
  const back = useBackButton();
  const { width, height } = useWindowDimensions();
  const compact = width < 840;
  const narrow = width < 640;
  const landscape = compact && !narrow && height <= 480;
  const streak = usePuzzleStreak((s) => s.streak);
  const today = streak.lastSolvedDate === dateKey;
  const current =
    today || streak.lastSolvedDate === previousDateKey(dateKey) ? streak.currentStreak : 0;
  const completed = today ? (streak.solvedModes ?? []) : [];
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
  return (
    <>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 6,
          flexWrap: 'wrap',
        }}
      >
        <BackButton testID="puzzle-back-button" {...back} />
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 7,
            paddingHorizontal: 12,
            paddingVertical: 7,
            backgroundColor: MENU.goldTint,
            borderRadius: 99,
            borderWidth: 1,
            borderColor: MENU.goldEdge,
          }}
        >
          <TrophyIcon size={15} color={MENU.goldHi} />
          <Text style={[TYPE.small, { color: MENU.goldHi, fontWeight: '700' }]}>
            {t.puzzleStreak} {current}
          </Text>
          <Text style={[TYPE.small, { color: MENU.text2 }]}>
            · {t.puzzleBest} {streak.bestStreak}
          </Text>
        </View>
      </View>
      <View
        pointerEvents="box-none"
        style={{
          alignItems: 'center',
          gap: landscape ? 4 : 7,
          marginTop: landscape ? -58 : compact ? -4 : -32,
        }}
      >
        <View pointerEvents="none" style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ height: 1, width: 38, backgroundColor: MENU.goldEdge }} />
          <Text style={[TYPE.label, { color: MENU.goldHi }]}>{date}</Text>
          <View style={{ height: 1, width: 38, backgroundColor: MENU.goldEdge }} />
        </View>
        <Text accessibilityRole="header" style={heading(landscape ? 28 : compact ? 34 : 44)}>
          {t.dailyPuzzle}
        </Text>
      </View>
      {completed.length > 0 ? (
        <DailyResults
          key={dateKey + completed.length}
          completed={completed}
          dateKey={dateKey}
          streak={current}
        />
      ) : null}
      <View accessibilityRole="radiogroup" accessibilityLabel={t.puzzleMode} style={{ gap: 12 }}>
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 6,
            flexWrap: 'wrap',
          }}
        >
          <Text style={[TYPE.label, { letterSpacing: compact ? 1 : 1.6, color: MENU.text }]}>
            {t.puzzleChallenges}
          </Text>
          <View style={{ flexDirection: 'row', gap: 5, alignItems: 'center' }}>
            {DAILY_MODES.map((id) => (
              <View
                key={id}
                style={{
                  width: compact ? 12 : 22,
                  height: 5,
                  borderRadius: 5,
                  backgroundColor: completed.includes(id) ? MENU.goldHi : MENU.hairline,
                }}
              />
            ))}
            <Text
              accessibilityLiveRegion="polite"
              style={[TYPE.small, { marginLeft: 4, color: MENU.goldHi, fontWeight: '700' }]}
            >
              {completed.length} / 4
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: compact ? 8 : 12 }}>
          {DAILY_MODES.map((id) => (
            <Challenge
              key={id}
              id={id}
              compact={compact}
              narrow={narrow}
              label={labels[id]}
              active={mode === id}
              solved={completed.includes(id)}
              onPress={() => onChange(id)}
            />
          ))}
        </View>
        <View
          style={{
            flexDirection: compact ? 'column' : 'row',
            gap: compact ? 6 : 12,
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingVertical: compact ? 6 : 10,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            <DiceIcon size={16} color={MENU.goldHi} />
            <Text style={[TYPE.label, { letterSpacing: 1 }]}>{t.puzzlePractice}</Text>
          </View>
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              flexShrink: 1,
              width: compact ? '100%' : undefined,
              justifyContent: 'center',
              gap: 4,
            }}
          >
            {DAILY_MODES.map((id) => {
              const next = practiceFor[id];
              return (
                <ModeChip
                  key={next}
                  active={mode === next}
                  label={labels[id]}
                  name={m.labelled(t.puzzleTraining, labels[id])}
                  onPress={() => onChange(next)}
                  testID={`puzzle-mode-${next}`}
                />
              );
            })}
            <ModeChip
              active={mode === 'skill-drills'}
              label={t.skillDrillsMode}
              onPress={() => onChange('skill-drills')}
              testID="puzzle-mode-skill-drills"
            />
          </View>
        </View>
      </View>
    </>
  );
}

function Challenge({
  id,
  compact,
  narrow,
  active,
  solved,
  label,
  onPress,
}: {
  id: DailyMode;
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
      testID={`puzzle-mode-${id}`}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={`${m.labelled(t.puzzleDaily, label)}${solved ? ` · ${t.puzzleTodaySolved}` : ''}`}
      accessibilityState={{ selected: active, checked: active }}
      aria-checked={active}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={({ pressed }) => ({
        flexGrow: 1,
        flexBasis: narrow ? '46%' : '22%',
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: compact ? 7 : 16,
        paddingVertical: compact ? 9 : 20,
        gap: compact ? 5 : 13,
        backgroundColor: active ? '#275945' : hover ? MENU.fillHi : '#182d26',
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
          width={compact ? 22 : 28}
          height={compact ? 31 : 39}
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
            color: active ? '#ffe1a6' : MENU.text,
          },
        ]}
      >
        {label}
      </Text>
      <View
        style={{
          width: 16,
          height: 16,
          borderRadius: 8,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: 1,
          borderColor: solved ? MENU.gold : MENU.text4,
          backgroundColor: solved ? MENU.goldHi : 'rgba(0,0,0,0.15)',
        }}
      >
        {solved ? <CheckIcon size={11} color={MENU.goldInk} /> : null}
      </View>
    </Pressable>
  );
}

export function ModeChip({
  active,
  label,
  name,
  count,
  onPress,
  testID,
}: {
  active: boolean;
  label: string;
  name?: string;
  count?: number;
  onPress: () => void;
  testID: string;
}) {
  const [hover, setHover] = useState(false);
  const { t, m } = useI18n();
  const { width } = useWindowDimensions();
  const compact = width < 840;
  const drill = count !== undefined;
  // Three practice buttons, then two equal buttons, even with short Chinese labels.
  const splitPractice = !drill && width < 560;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={drill ? `${label} · ${t.puzzleSolved}${m.note(count)}` : (name ?? label)}
      accessibilityState={{ selected: active, checked: active }}
      aria-checked={active}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={({ pressed }) => ({
        paddingHorizontal: splitPractice ? 5 : 9,
        ...(splitPractice ? { flexBasis: '30%', flexGrow: 1 } : {}),
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        ...(drill ? { flexBasis: compact ? '46%' : '17%', flexGrow: 1, paddingVertical: 6 } : {}),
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
      {drill ? (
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
      ) : null}
    </Pressable>
  );
}
