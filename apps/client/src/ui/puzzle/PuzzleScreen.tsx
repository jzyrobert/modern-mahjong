import {
  type BestDiscardPuzzle,
  type CategoryDrill,
  type Claim,
  type ClaimOrPassPuzzle,
  DRILL_CATEGORIES,
  type DiscardDrill,
  type DrillCategoryId,
  type FindWaitsPuzzle,
  HONORS,
  type Tile as MTile,
  type PatternQuiz,
  SUITS,
  type SuitRank,
  type TacticalPuzzle,
  type WaitReadingDrill,
  type YakuhaiTimingDrill,
  faceKey,
  generateCategoryDrill,
  generateTacticalPuzzle,
  sameFace,
  sameTile,
  tileId,
  tileLabel,
} from '@mahjong/game-logic';
import { type Href, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import { drillSolvedCount, todayDateKey, usePuzzleStreak } from '../../state/puzzle-streak';
import { Tile } from '../Tile';
import {
  buildCalculatorPathFromHand,
  formatDecomposedGroupLabel,
} from '../calculator/calculatorHelpers';
import { formatWaitShapeBadge } from '../match/waitShapeLabels';
import { GlassCard } from '../menu/GlassCard';
import { LobbyBackdrop } from '../menu/LobbyBackdrop';
import { GlassButton, GoldButton, Pill } from '../menu/MenuButtons';
import { ChevronLeftIcon, TrophyIcon } from '../menu/icons';
import { MENU, TYPE, heading } from '../menu/theme';
import { ClaimComparisonCard } from '../replay/ClaimComparisonCard';
import { DiscardComparisonCard } from '../replay/DiscardComparisonCard';
import { buildPuzzleClaimComparison } from '../replay/claimCompareHelpers';
import { buildPuzzleDiscardComparison } from '../replay/discardCompareHelpers';
import { resolveScoreRuleTooltip } from '../scoreRuleTooltip';
import { formatClaimChoice, gradeClaimChoice } from './claimPuzzleHelpers';
import {
  drillSeedKey,
  formatDrillCategory,
  gradeDiscardDrill,
  gradeWaitReadingDrill,
  gradeYakuhaiDrill,
} from './drillHelpers';
import {
  buildDailyScoreQuiz,
  buildPracticeScoreQuiz,
  buildScoreQuizCalculatorPath,
  buildScoreQuizContextBadges,
  gradeScoreQuizChoice,
} from './scoreQuizHelpers';

type Mode =
  | 'daily-discard'
  | 'daily-waits'
  | 'daily-claim'
  | 'daily-score'
  | 'random-discard'
  | 'random-waits'
  | 'random-claim'
  | 'practice-score'
  | 'skill-drills';

const RANKS: readonly SuitRank[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];

const ALL_34_GROUPS: ReadonlyArray<{ label: string; tiles: readonly MTile[] }> = [
  ...SUITS.map((suit) => ({
    label: suit === 'man' ? 'Man (萬)' : suit === 'pin' ? 'Pin (筒)' : 'Sou (索)',
    tiles: RANKS.map((rank) => ({ kind: 'suit' as const, suit, rank, copy: 0 as const })),
  })),
  {
    label: 'Honors',
    tiles: HONORS.map((honor) => ({ kind: 'honor' as const, honor, copy: 0 as const })),
  },
];

/**
 * `/puzzle` — Daily & random tactical mahjong puzzle trainer powered by
 * `generateTacticalPuzzle` from `@mahjong/game-logic`.
 */
export function PuzzleScreen() {
  const router = useRouter();
  const { t, locale } = useI18n();
  const { width } = useWindowDimensions();
  const compact = width < 520;
  const dateKey = useMemo(() => todayDateKey(), []);
  const streak = usePuzzleStreak((s) => s.streak);
  const markDailySolved = usePuzzleStreak((s) => s.markDailySolved);
  const markDrillSolved = usePuzzleStreak((s) => s.markDrillSolved);

  const [mode, setMode] = useState<Mode>('daily-discard');
  const [randomSeedCounter, setRandomSeedCounter] = useState(1);
  const [drillCategory, setDrillCategory] = useState<DrillCategoryId>('wait-reading');
  const [drillIndex, setDrillIndex] = useState(1);

  const puzzle: TacticalPuzzle = useMemo(() => {
    if (mode === 'daily-discard') {
      return generateTacticalPuzzle(`${dateKey}:discard`, { kind: 'best-discard' });
    }
    if (mode === 'daily-waits') {
      return generateTacticalPuzzle(`${dateKey}:waits`, { kind: 'find-waits' });
    }
    if (mode === 'daily-claim') {
      return generateTacticalPuzzle(`${dateKey}:claim`, { kind: 'claim-or-pass' });
    }
    if (mode === 'random-discard') {
      return generateTacticalPuzzle(`rand-discard-${dateKey}-${randomSeedCounter}`, {
        kind: 'best-discard',
      });
    }
    if (mode === 'random-claim') {
      return generateTacticalPuzzle(`rand-claim-${dateKey}-${randomSeedCounter}`, {
        kind: 'claim-or-pass',
      });
    }
    return generateTacticalPuzzle(`rand-waits-${dateKey}-${randomSeedCounter}`, {
      kind: 'find-waits',
    });
  }, [mode, dateKey, randomSeedCounter]);

  const activeDrill: CategoryDrill | null = useMemo(
    () =>
      mode === 'skill-drills'
        ? generateCategoryDrill(drillCategory, drillSeedKey(dateKey, drillIndex))
        : null,
    [mode, drillCategory, dateKey, drillIndex],
  );

  const activeScoreQuiz: PatternQuiz | null = useMemo(() => {
    if (mode === 'daily-score') return buildDailyScoreQuiz(dateKey);
    if (mode === 'practice-score') return buildPracticeScoreQuiz(dateKey, randomSeedCounter);
    return null;
  }, [mode, dateKey, randomSeedCounter]);

  const isDaily =
    mode === 'daily-discard' ||
    mode === 'daily-waits' ||
    mode === 'daily-claim' ||
    mode === 'daily-score';
  const isSkillDrills = mode === 'skill-drills';
  const solvedToday = streak.solvedDates.includes(dateKey);

  // Best-discard state
  const [pickedDiscardKey, setPickedDiscardKey] = useState<number | null>(null);
  // Find-waits state
  const [selectedWaitKeys, setSelectedWaitKeys] = useState<number[]>([]);
  const [waitsSubmitted, setWaitsSubmitted] = useState(false);
  // Claim-or-pass state
  const [pickedClaimKind, setPickedClaimKind] = useState<Claim['kind'] | null>(null);
  // Score-the-hand quiz state
  const [pickedScoreFaan, setPickedScoreFaan] = useState<number | null>(null);

  const clearAnswers = () => {
    setPickedDiscardKey(null);
    setSelectedWaitKeys([]);
    setWaitsSubmitted(false);
    setPickedClaimKind(null);
    setPickedScoreFaan(null);
  };

  const switchMode = (next: Mode, bumpSeed = false) => {
    setMode(next);
    if (bumpSeed) setRandomSeedCounter((n) => n + 1);
    clearAnswers();
  };

  const selectDrillCategory = (next: DrillCategoryId) => {
    setDrillCategory(next);
    setDrillIndex(1);
    clearAnswers();
  };

  const nextDrill = () => {
    setDrillIndex((n) => n + 1);
    clearAnswers();
  };

  const onPickDrillDiscard = (tile: MTile) => {
    if (!activeDrill || activeDrill.kind !== 'discard' || pickedDiscardKey !== null) return;
    const fk = faceKey(tile);
    setPickedDiscardKey(fk);
    if (gradeDiscardDrill(activeDrill, fk).isOptimal) {
      markDrillSolved(activeDrill.category);
    }
  };

  const onSubmitDrillWaits = () => {
    if (!activeDrill || activeDrill.kind !== 'find-waits' || waitsSubmitted) return;
    setWaitsSubmitted(true);
    if (gradeWaitReadingDrill(activeDrill, selectedWaitKeys).isExact) {
      markDrillSolved(activeDrill.category);
    }
  };

  const onPickDrillClaim = (kind: Claim['kind']) => {
    if (!activeDrill || activeDrill.kind !== 'claim-or-pass' || pickedClaimKind !== null) return;
    setPickedClaimKind(kind);
    if (gradeYakuhaiDrill(activeDrill, kind).isOptimal) {
      markDrillSolved(activeDrill.category);
    }
  };

  const onPickClaim = (kind: Claim['kind']) => {
    if (puzzle.kind !== 'claim-or-pass' || pickedClaimKind !== null) return;
    setPickedClaimKind(kind);
    const graded = gradeClaimChoice(puzzle, kind);
    if (graded.isOptimal && isDaily) {
      markDailySolved(dateKey);
    }
  };

  const onPickScoreFaan = (faan: number) => {
    if (!activeScoreQuiz || pickedScoreFaan !== null) return;
    setPickedScoreFaan(faan);
    if (gradeScoreQuizChoice(activeScoreQuiz, faan).isCorrect && isDaily) {
      markDailySolved(dateKey);
    }
  };

  const onPickDiscard = (tile: MTile) => {
    if (puzzle.kind !== 'best-discard' || pickedDiscardKey !== null) return;
    const fk = faceKey(tile);
    setPickedDiscardKey(fk);
    const isOptimal = puzzle.optimalTiles.some((opt) => sameFace(opt, tile));
    if (isOptimal && isDaily) {
      markDailySolved(dateKey);
    }
  };

  const toggleWaitChoice = (tile: MTile) => {
    if (waitsSubmitted) return;
    const fk = faceKey(tile);
    setSelectedWaitKeys((prev) =>
      prev.includes(fk) ? prev.filter((x) => x !== fk) : [...prev, fk],
    );
  };

  const submitWaits = () => {
    if (puzzle.kind !== 'find-waits' || waitsSubmitted) return;
    setWaitsSubmitted(true);
    const expected = new Set(puzzle.waits.map(faceKey));
    const chosen = new Set(selectedWaitKeys);
    const exactMatch = expected.size === chosen.size && [...expected].every((k) => chosen.has(k));
    if (exactMatch && isDaily) {
      markDailySolved(dateKey);
    }
  };

  const tileW = compact ? 36 : 46;
  const tileH = compact ? 50 : 64;

  return (
    <View style={{ flex: 1, backgroundColor: MENU.void0 }} testID="puzzle-screen">
      <LobbyBackdrop scene={false} backs={false} glow={{ x: 0.5, y: 0.25 }} />
      <SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom']}>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            padding: compact ? 14 : 24,
            paddingBottom: 40,
            maxWidth: 880,
            width: '100%',
            alignSelf: 'center',
            gap: 16,
          }}
        >
          {/* Top navigation + streak pill */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <GlassButton
              size="sm"
              testID="puzzle-back-button"
              icon={<ChevronLeftIcon size={12} color={MENU.text2} />}
              onPress={() => router.replace('/')}
            >
              {t.puzzleBackToLobby}
            </GlassButton>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Pill tone="gold">
                {`Streak ${streak.currentStreak} · Best ${streak.bestStreak}`}
              </Pill>
              {solvedToday ? (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    paddingHorizontal: 9,
                    paddingVertical: 4,
                    borderRadius: 999,
                    backgroundColor: MENU.successTint,
                    borderWidth: 1,
                    borderColor: 'rgba(109,209,156,0.45)',
                  }}
                >
                  <TrophyIcon size={12} color="#6dd19c" />
                  <Text style={{ fontSize: 11, fontWeight: '800', color: '#6dd19c' }}>
                    {t.puzzleTodaySolved}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>

          {/* Header */}
          <View style={{ gap: 6 }}>
            <Text style={TYPE.label}>
              {isDaily
                ? `Daily · ${dateKey}`
                : isSkillDrills
                  ? `${t.skillDrillsMode} · #${drillIndex}`
                  : t.randomPractice}
            </Text>
            <Text accessibilityRole="header" style={heading(compact ? 26 : 34)}>
              {t.dailyPuzzle}
            </Text>
            <Text style={TYPE.body}>{t.dailyPuzzleSubtitle}</Text>
          </View>

          {/* Mode tabs */}
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel="Puzzle mode"
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
          >
            <ModeChip
              active={mode === 'daily-discard'}
              label={`Daily: ${t.bestDiscardChallenge}`}
              onPress={() => switchMode('daily-discard')}
              testID="puzzle-mode-daily-discard"
            />
            <ModeChip
              active={mode === 'daily-waits'}
              label={`Daily: ${t.findWaitsChallenge}`}
              onPress={() => switchMode('daily-waits')}
              testID="puzzle-mode-daily-waits"
            />
            <ModeChip
              active={mode === 'daily-claim'}
              label={`Daily: ${t.claimOrPassChallenge}`}
              onPress={() => switchMode('daily-claim')}
              testID="puzzle-mode-daily-claim"
            />
            <ModeChip
              active={mode === 'daily-score'}
              label={`Daily: ${t.scoreTheHandChallenge}`}
              onPress={() => switchMode('daily-score')}
              testID="puzzle-mode-daily-score"
            />
            <ModeChip
              active={mode === 'random-discard'}
              label={`Practice: ${t.bestDiscardChallenge}`}
              onPress={() => switchMode('random-discard', true)}
              testID="puzzle-mode-random-discard"
            />
            <ModeChip
              active={mode === 'random-waits'}
              label={`Practice: ${t.findWaitsChallenge}`}
              onPress={() => switchMode('random-waits', true)}
              testID="puzzle-mode-random-waits"
            />
            <ModeChip
              active={mode === 'random-claim'}
              label={`Practice: ${t.claimOrPassChallenge}`}
              onPress={() => switchMode('random-claim', true)}
              testID="puzzle-mode-random-claim"
            />
            <ModeChip
              active={mode === 'practice-score'}
              label={`Practice: ${t.scoreTheHandChallenge}`}
              onPress={() => switchMode('practice-score', true)}
              testID="puzzle-mode-practice-score"
            />
            <ModeChip
              active={isSkillDrills}
              label={t.skillDrillsMode}
              onPress={() => switchMode('skill-drills')}
              testID="puzzle-mode-skill-drills"
            />
          </View>

          {/* Skill Drill category selector */}
          {isSkillDrills ? (
            <View style={{ gap: 8 }} testID="drill-category-picker">
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel={t.skillDrillsMode}
                style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
              >
                {DRILL_CATEGORIES.map((cat) => {
                  const active = drillCategory === cat.id;
                  const meta = formatDrillCategory(cat.id, locale);
                  const solved = drillSolvedCount(streak, cat.id);
                  return (
                    <ModeChip
                      key={cat.id}
                      active={active}
                      label={`${meta.title} (${solved})`}
                      onPress={() => selectDrillCategory(cat.id)}
                      testID={`drill-category-${cat.id}`}
                    />
                  );
                })}
              </View>
              <Text style={[TYPE.small, { color: MENU.text2 }]}>
                {formatDrillCategory(drillCategory, locale).description}
              </Text>
            </View>
          ) : null}

          {/* Puzzle, Score Quiz, or Skill Drill card */}
          {activeScoreQuiz ? (
            <ScoreQuizCard
              quiz={activeScoreQuiz}
              pickedFaan={pickedScoreFaan}
              onPick={onPickScoreFaan}
              onNextPractice={() => switchMode('practice-score', true)}
              tileW={tileW}
              tileH={tileH}
            />
          ) : activeDrill ? (
            activeDrill.kind === 'find-waits' ? (
              <WaitReadingDrillCard
                drill={activeDrill}
                selectedWaitKeys={selectedWaitKeys}
                submitted={waitsSubmitted}
                onToggle={toggleWaitChoice}
                onSubmit={onSubmitDrillWaits}
                onNext={nextDrill}
                tileW={tileW}
                tileH={tileH}
                compact={compact}
              />
            ) : activeDrill.kind === 'discard' ? (
              <DiscardDrillCard
                drill={activeDrill}
                pickedDiscardKey={pickedDiscardKey}
                onPick={onPickDrillDiscard}
                onNext={nextDrill}
                tileW={tileW}
                tileH={tileH}
              />
            ) : (
              <YakuhaiDrillCard
                drill={activeDrill}
                pickedKind={pickedClaimKind}
                onPick={onPickDrillClaim}
                onNext={nextDrill}
                tileW={tileW}
                tileH={tileH}
              />
            )
          ) : puzzle.kind === 'best-discard' ? (
            <BestDiscardCard
              puzzle={puzzle}
              pickedDiscardKey={pickedDiscardKey}
              onPick={onPickDiscard}
              onNextRandom={() => switchMode('random-discard', true)}
              tileW={tileW}
              tileH={tileH}
            />
          ) : puzzle.kind === 'claim-or-pass' ? (
            <ClaimOrPassCard
              puzzle={puzzle}
              pickedKind={pickedClaimKind}
              onPick={onPickClaim}
              onNextRandom={() => switchMode('random-claim', true)}
              tileW={tileW}
              tileH={tileH}
            />
          ) : (
            <FindWaitsCard
              puzzle={puzzle}
              selectedWaitKeys={selectedWaitKeys}
              submitted={waitsSubmitted}
              onToggle={toggleWaitChoice}
              onSubmit={submitWaits}
              onNextRandom={() => switchMode('random-waits', true)}
              tileW={tileW}
              tileH={tileH}
              compact={compact}
            />
          )}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

function ModeChip({
  active,
  label,
  onPress,
  testID,
}: {
  active: boolean;
  label: string;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{ selected: active, checked: active }}
      aria-checked={active}
      style={({ pressed }) => ({
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: active ? MENU.goldEdge : MENU.hairline,
        backgroundColor: active ? MENU.goldTint : pressed ? MENU.fillHi : MENU.fill,
      })}
    >
      <Text
        style={{
          fontSize: 12,
          fontWeight: active ? '800' : '600',
          color: active ? MENU.goldHi : MENU.text2,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function BestDiscardCard({
  puzzle,
  pickedDiscardKey,
  onPick,
  onNextRandom,
  tileW,
  tileH,
}: {
  puzzle: BestDiscardPuzzle;
  pickedDiscardKey: number | null;
  onPick: (t: MTile) => void;
  onNextRandom: () => void;
  tileW: number;
  tileH: number;
}) {
  const { t } = useI18n();
  const optimalKeys = useMemo(() => new Set(puzzle.optimalTiles.map(faceKey)), [puzzle]);
  const answered = pickedDiscardKey !== null;
  const isCorrect = answered && optimalKeys.has(pickedDiscardKey);
  const pickedRank = answered
    ? (puzzle.ranked.find((r) => faceKey(r.tile) === pickedDiscardKey) ?? null)
    : null;
  const discardComparison = useMemo(() => {
    if (!answered || isCorrect || !pickedRank || !puzzle.optimalTiles[0]) return null;
    return buildPuzzleDiscardComparison({
      hand: puzzle.hand,
      optimalTile: puzzle.optimalTiles[0],
      chosenTile: pickedRank.tile,
    });
  }, [answered, isCorrect, pickedRank, puzzle]);

  return (
    <GlassCard style={{ padding: 18, gap: 16 }}>
      <View style={{ gap: 4 }}>
        <Text style={TYPE.cardTitle}>{t.puzzleBestDiscardTitle}</Text>
        <Text style={TYPE.cardSubtitle}>{t.puzzleBestDiscardSubtitle}</Text>
      </View>

      <View
        testID="puzzle-hand"
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5, justifyContent: 'center' }}
      >
        {puzzle.hand.map((tile) => {
          const fk = faceKey(tile);
          const picked = pickedDiscardKey === fk;
          const isBest = answered && optimalKeys.has(fk);
          return (
            <Pressable
              key={tileId(tile)}
              disabled={answered}
              onPress={() => onPick(tile)}
              accessibilityRole="button"
              accessibilityLabel={`Discard ${tileLabel(tile)}`}
              style={({ pressed }) => ({
                padding: 2,
                borderRadius: 7,
                borderWidth: 2,
                borderColor: isBest
                  ? '#6dd19c'
                  : picked
                    ? '#eb8f80'
                    : pressed
                      ? MENU.gold
                      : 'transparent',
                transform: [{ translateY: picked || isBest ? -5 : pressed ? -3 : 0 }],
              })}
            >
              <Tile tile={tile} width={tileW} height={tileH} />
            </Pressable>
          );
        })}
      </View>

      {answered ? (
        <View
          testID="puzzle-result"
          style={{
            padding: 14,
            borderRadius: 12,
            backgroundColor: isCorrect ? 'rgba(58,160,102,0.16)' : 'rgba(177,77,58,0.18)',
            borderWidth: 1,
            borderColor: isCorrect ? 'rgba(109,209,156,0.45)' : 'rgba(235,143,128,0.45)',
            gap: 10,
          }}
        >
          <Text
            style={{
              fontSize: 16,
              fontWeight: '800',
              color: isCorrect ? '#6dd19c' : '#eb8f80',
            }}
          >
            {isCorrect
              ? 'Optimal discard!'
              : `Not quite — ${pickedRank ? `${pickedRank.shanten}-shanten, ${pickedRank.ukeire} live tiles` : 'sub-optimal'}`}
          </Text>
          <Text style={[TYPE.body, { color: MENU.text }]}>{puzzle.explanation}</Text>

          {discardComparison ? (
            <DiscardComparisonCard
              comparison={discardComparison}
              chosenLabel={t.compareYourPickLabel}
              testID="puzzle-discard-compare"
            />
          ) : null}

          <View style={{ gap: 6 }}>
            <Text style={TYPE.label}>{t.puzzleTopCandidates}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {puzzle.ranked.slice(0, 4).map((r) => (
                <View
                  key={faceKey(r.tile)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 10,
                    backgroundColor: 'rgba(255,255,255,0.05)',
                    borderWidth: 1,
                    borderColor: optimalKeys.has(faceKey(r.tile))
                      ? 'rgba(109,209,156,0.45)'
                      : MENU.hairline,
                  }}
                >
                  <Tile tile={r.tile} width={26} height={36} />
                  <View>
                    <Text style={{ fontSize: 12, fontWeight: '800', color: MENU.text }}>
                      {tileLabel(r.tile)}
                    </Text>
                    <Text style={{ fontSize: 11, color: MENU.text2 }}>
                      {r.shanten === 0 ? 'Tenpai' : `${r.shanten}-shanten`} · {r.ukeire} live
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
            <GoldButton size="sm" onPress={onNextRandom}>
              {t.puzzleNextRandom}
            </GoldButton>
            <ExploreInCalculatorButton concealed={puzzle.hand} />
          </View>
        </View>
      ) : null}
    </GlassCard>
  );
}

function FindWaitsCard({
  puzzle,
  selectedWaitKeys,
  submitted,
  onToggle,
  onSubmit,
  onNextRandom,
  tileW,
  tileH,
  compact,
}: {
  puzzle: FindWaitsPuzzle;
  selectedWaitKeys: readonly number[];
  submitted: boolean;
  onToggle: (t: MTile) => void;
  onSubmit: () => void;
  onNextRandom: () => void;
  tileW: number;
  tileH: number;
  compact: boolean;
}) {
  const { t } = useI18n();
  const expectedSet = useMemo(() => new Set(puzzle.waits.map(faceKey)), [puzzle]);
  const selectedSet = useMemo(() => new Set(selectedWaitKeys), [selectedWaitKeys]);
  const exactMatch =
    submitted &&
    expectedSet.size === selectedSet.size &&
    [...expectedSet].every((k) => selectedSet.has(k));

  const pickerW = compact ? 28 : 34;
  const pickerH = compact ? 38 : 47;

  return (
    <GlassCard style={{ padding: 18, gap: 16 }}>
      <View style={{ gap: 4 }}>
        <Text style={TYPE.cardTitle}>{t.puzzleFindWaitsTitle}</Text>
        <Text style={TYPE.cardSubtitle}>{t.puzzleFindWaitsSubtitle}</Text>
      </View>

      <View
        testID="puzzle-hand"
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5, justifyContent: 'center' }}
      >
        {puzzle.hand.map((tile) => (
          <Tile key={tileId(tile)} tile={tile} width={tileW} height={tileH} />
        ))}
      </View>

      <View style={{ gap: 10 }}>
        {ALL_34_GROUPS.map((group) => (
          <View key={group.label} style={{ gap: 6 }}>
            <Text style={TYPE.label}>{group.label}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
              {group.tiles.map((tile) => {
                const fk = faceKey(tile);
                const selected = selectedSet.has(fk);
                const isWait = expectedSet.has(fk);
                let borderColor = 'transparent';
                if (submitted) {
                  if (isWait && selected) borderColor = '#6dd19c';
                  else if (isWait && !selected) borderColor = MENU.gold;
                  else if (!isWait && selected) borderColor = '#eb8f80';
                } else if (selected) {
                  borderColor = MENU.goldHi;
                }
                return (
                  <Pressable
                    key={fk}
                    disabled={submitted}
                    onPress={() => onToggle(tile)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected }}
                    aria-checked={selected}
                    accessibilityLabel={`Wait ${tileLabel(tile)}`}
                    style={{
                      padding: 2,
                      borderRadius: 6,
                      borderWidth: 2,
                      borderColor,
                      backgroundColor: selected ? 'rgba(216,168,90,0.18)' : 'transparent',
                      opacity: submitted && !isWait && !selected ? 0.35 : 1,
                    }}
                  >
                    <Tile tile={tile} width={pickerW} height={pickerH} />
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
      </View>

      {!submitted ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <GoldButton
            disabled={selectedWaitKeys.length === 0}
            onPress={onSubmit}
            testID="puzzle-check-waits"
          >
            {`${t.puzzleCheckWaits} (${selectedWaitKeys.length} selected)`}
          </GoldButton>
        </View>
      ) : (
        <View
          testID="puzzle-result"
          style={{
            padding: 14,
            borderRadius: 12,
            backgroundColor: exactMatch ? 'rgba(58,160,102,0.16)' : 'rgba(216,168,90,0.14)',
            borderWidth: 1,
            borderColor: exactMatch ? 'rgba(109,209,156,0.45)' : MENU.goldEdge,
            gap: 10,
          }}
        >
          <Text
            style={{
              fontSize: 16,
              fontWeight: '800',
              color: exactMatch ? '#6dd19c' : MENU.goldHi,
            }}
          >
            {exactMatch
              ? `Perfect! Found all ${puzzle.waits.length} waits.`
              : `Winning waits (${puzzle.waits.length}):`}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {puzzle.waits.map((w) => (
              <Tile key={faceKey(w)} tile={w} width={34} height={46} />
            ))}
          </View>
          <Text style={[TYPE.body, { color: MENU.text }]}>{puzzle.explanation}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <GoldButton size="sm" onPress={onNextRandom}>
              {t.puzzleNextRandom}
            </GoldButton>
            <ExploreInCalculatorButton concealed={puzzle.hand} />
          </View>
        </View>
      )}
    </GlassCard>
  );
}

function ClaimOrPassCard({
  puzzle,
  pickedKind,
  onPick,
  onNextRandom,
  tileW,
  tileH,
}: {
  puzzle: ClaimOrPassPuzzle;
  pickedKind: Claim['kind'] | null;
  onPick: (kind: Claim['kind']) => void;
  onNextRandom: () => void;
  tileW: number;
  tileH: number;
}) {
  const { t } = useI18n();
  const answered = pickedKind !== null;
  const graded = answered ? gradeClaimChoice(puzzle, pickedKind) : null;
  const claimComparison = useMemo(
    () =>
      pickedKind !== null && graded && !graded.isOptimal
        ? buildPuzzleClaimComparison(puzzle, pickedKind)
        : null,
    [puzzle, pickedKind, graded],
  );

  return (
    <GlassCard style={{ padding: 18, gap: 16 }}>
      <View style={{ gap: 4 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <Text style={TYPE.cardTitle}>{t.puzzleClaimOrPassTitle}</Text>
          <Pill tone="gold">{`Min ${puzzle.rules.faanMin} faan`}</Pill>
        </View>
        <Text style={TYPE.cardSubtitle}>{t.puzzleClaimOrPassSubtitle}</Text>
      </View>

      {/* Opponent's discarded tile */}
      <View style={{ alignItems: 'center', gap: 6 }}>
        <Text style={TYPE.label}>{t.puzzleOpponentDiscarded}</Text>
        <View
          testID="puzzle-discard-tile"
          style={{
            padding: 4,
            borderRadius: 9,
            borderWidth: 2,
            borderColor: MENU.gold,
            backgroundColor: 'rgba(216,168,90,0.14)',
          }}
        >
          <Tile tile={puzzle.discardedTile} width={tileW + 4} height={tileH + 6} />
        </View>
      </View>

      {/* Player's 13-tile hand */}
      <View
        testID="puzzle-hand"
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5, justifyContent: 'center' }}
      >
        {puzzle.hand.map((tile) => (
          <Tile key={tileId(tile)} tile={tile} width={tileW} height={tileH} />
        ))}
      </View>

      {/* Legal claim action choices */}
      <View
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}
        testID="puzzle-claim-choices"
      >
        {puzzle.legalClaims.map((kind) => {
          const picked = pickedKind === kind;
          const isBest = answered && puzzle.optimalClaim.kind === kind;
          return (
            <Pressable
              key={kind}
              disabled={answered}
              testID={`puzzle-claim-${kind}`}
              onPress={() => onPick(kind)}
              accessibilityRole="button"
              accessibilityLabel={formatClaimChoice(kind)}
              style={({ pressed }) => ({
                paddingHorizontal: 16,
                paddingVertical: 10,
                borderRadius: 10,
                borderWidth: 1.5,
                borderColor: isBest
                  ? '#6dd19c'
                  : picked
                    ? '#eb8f80'
                    : kind === 'hu'
                      ? MENU.goldEdge
                      : MENU.hairline,
                backgroundColor: isBest
                  ? 'rgba(58,160,102,0.22)'
                  : picked
                    ? 'rgba(177,77,58,0.22)'
                    : pressed
                      ? MENU.fillHi
                      : MENU.fill,
              })}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: '800',
                  color: isBest ? '#6dd19c' : picked ? '#eb8f80' : MENU.text,
                }}
              >
                {formatClaimChoice(kind)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {graded ? (
        <View
          testID="puzzle-result"
          style={{
            padding: 14,
            borderRadius: 12,
            backgroundColor: graded.isOptimal ? 'rgba(58,160,102,0.16)' : 'rgba(177,77,58,0.18)',
            borderWidth: 1,
            borderColor: graded.isOptimal ? 'rgba(109,209,156,0.45)' : 'rgba(235,143,128,0.45)',
            gap: 10,
          }}
        >
          <Text
            style={{
              fontSize: 16,
              fontWeight: '800',
              color: graded.isOptimal ? '#6dd19c' : '#eb8f80',
            }}
          >
            {graded.isOptimal
              ? `Optimal call: ${formatClaimChoice(graded.optimalKind)}!`
              : `Best call was ${formatClaimChoice(graded.optimalKind)}`}
          </Text>
          <Text style={[TYPE.body, { color: MENU.text }]}>{puzzle.explanation}</Text>
          {claimComparison ? (
            <ClaimComparisonCard
              comparison={claimComparison}
              chosenLabel={t.compareYourPickLabel}
              testID="puzzle-claim-compare"
            />
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <GoldButton size="sm" onPress={onNextRandom}>
              {t.puzzleNextRandom}
            </GoldButton>
            <ExploreInCalculatorButton concealed={puzzle.hand} />
          </View>
        </View>
      ) : null}
    </GlassCard>
  );
}

function DiscardDrillCard({
  drill,
  pickedDiscardKey,
  onPick,
  onNext,
  tileW,
  tileH,
}: {
  drill: DiscardDrill;
  pickedDiscardKey: number | null;
  onPick: (tile: MTile) => void;
  onNext: () => void;
  tileW: number;
  tileH: number;
}) {
  const { t, locale } = useI18n();
  const optimalKeys = useMemo(() => new Set(drill.optimalTiles.map(faceKey)), [drill]);
  const answered = pickedDiscardKey !== null;
  const isCorrect = answered && optimalKeys.has(pickedDiscardKey);
  const categoryMeta = formatDrillCategory(drill.category, locale);

  return (
    <GlassCard style={{ padding: 18, gap: 16 }} testID="drill-card">
      <View style={{ gap: 4 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <Text style={TYPE.cardTitle}>{categoryMeta.title}</Text>
          <Pill tone="gold">{t.skillDrillsMode}</Pill>
        </View>
        <Text style={TYPE.cardSubtitle}>{drill.prompt}</Text>
      </View>

      {drill.opponentMelds && drill.opponentMelds.length > 0 ? (
        <View
          testID="drill-opponent-context"
          style={{
            padding: 12,
            borderRadius: 10,
            backgroundColor: 'rgba(177,77,58,0.12)',
            borderWidth: 1,
            borderColor: 'rgba(235,143,128,0.35)',
            gap: 8,
          }}
        >
          <Text style={TYPE.label}>{t.skillDrillsOpponentTable}</Text>
          <View style={{ gap: 6 }}>
            <Text style={[TYPE.small, { color: MENU.text2 }]}>{t.skillDrillsOpponentMelds}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {drill.opponentMelds.map((meld, idx) => (
                <View key={`${meld.kind}-${idx}`} style={{ flexDirection: 'row', gap: 2 }}>
                  {meld.tiles.map((tile) => (
                    <Tile key={tileId(tile)} tile={tile} width={28} height={38} />
                  ))}
                </View>
              ))}
            </View>
          </View>
          {drill.opponentDiscards && drill.opponentDiscards.length > 0 ? (
            <View style={{ gap: 6 }}>
              <Text style={[TYPE.small, { color: MENU.text2 }]}>
                {t.skillDrillsOpponentDiscards}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
                {drill.opponentDiscards.map((tile) => (
                  <Tile key={tileId(tile)} tile={tile} width={28} height={38} />
                ))}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      <View
        testID="puzzle-hand"
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5, justifyContent: 'center' }}
      >
        {drill.hand.map((tile) => {
          const fk = faceKey(tile);
          const picked = pickedDiscardKey === fk;
          const isBest = answered && optimalKeys.has(fk);
          return (
            <Pressable
              key={tileId(tile)}
              disabled={answered}
              onPress={() => onPick(tile)}
              accessibilityRole="button"
              accessibilityLabel={`Discard ${tileLabel(tile)}`}
              style={({ pressed }) => ({
                padding: 2,
                borderRadius: 7,
                borderWidth: 2,
                borderColor: isBest
                  ? '#6dd19c'
                  : picked
                    ? '#eb8f80'
                    : pressed
                      ? MENU.gold
                      : 'transparent',
                transform: [{ translateY: picked || isBest ? -5 : pressed ? -3 : 0 }],
              })}
            >
              <Tile tile={tile} width={tileW} height={tileH} />
            </Pressable>
          );
        })}
      </View>

      {answered ? (
        <View
          testID="puzzle-result"
          style={{
            padding: 14,
            borderRadius: 12,
            backgroundColor: isCorrect ? 'rgba(58,160,102,0.16)' : 'rgba(177,77,58,0.18)',
            borderWidth: 1,
            borderColor: isCorrect ? 'rgba(109,209,156,0.45)' : 'rgba(235,143,128,0.45)',
            gap: 10,
          }}
        >
          <Text
            style={{
              fontSize: 16,
              fontWeight: '800',
              color: isCorrect ? '#6dd19c' : '#eb8f80',
            }}
          >
            {isCorrect
              ? 'Optimal discard!'
              : `Best discard: ${drill.optimalTiles.map(tileLabel).join(' / ')}`}
          </Text>
          <Text style={[TYPE.body, { color: MENU.text }]}>{drill.explanation}</Text>
          {(() => {
            const chosenTile =
              !isCorrect && pickedDiscardKey !== null
                ? (drill.hand.find((tile) => faceKey(tile) === pickedDiscardKey) ?? null)
                : null;
            const optimalTile = drill.optimalTiles[0];
            const drillComparison =
              chosenTile && optimalTile
                ? buildPuzzleDiscardComparison({
                    hand: drill.hand,
                    optimalTile,
                    chosenTile,
                    opponentMelds: drill.opponentMelds,
                    opponentDiscards: drill.opponentDiscards,
                  })
                : null;
            return drillComparison ? (
              <DiscardComparisonCard
                comparison={drillComparison}
                chosenLabel={t.compareYourPickLabel}
                testID="puzzle-discard-compare"
              />
            ) : null;
          })()}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <GoldButton size="sm" testID="drill-next-button" onPress={onNext}>
              {t.skillDrillsNext}
            </GoldButton>
            <ExploreInCalculatorButton concealed={drill.hand} />
          </View>
        </View>
      ) : null}
    </GlassCard>
  );
}

function WaitReadingDrillCard({
  drill,
  selectedWaitKeys,
  submitted,
  onToggle,
  onSubmit,
  onNext,
  tileW,
  tileH,
  compact,
}: {
  drill: WaitReadingDrill;
  selectedWaitKeys: readonly number[];
  submitted: boolean;
  onToggle: (t: MTile) => void;
  onSubmit: () => void;
  onNext: () => void;
  tileW: number;
  tileH: number;
  compact: boolean;
}) {
  const { t, locale } = useI18n();
  const expectedSet = useMemo(() => new Set(drill.waits.map(faceKey)), [drill]);
  const selectedSet = useMemo(() => new Set(selectedWaitKeys), [selectedWaitKeys]);
  const exactMatch =
    submitted &&
    expectedSet.size === selectedSet.size &&
    [...expectedSet].every((k) => selectedSet.has(k));

  const pickerW = compact ? 28 : 34;
  const pickerH = compact ? 38 : 47;

  return (
    <GlassCard style={{ padding: 18, gap: 16 }} testID="drill-card">
      <View style={{ gap: 4 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <Text style={TYPE.cardTitle}>{formatDrillCategory(drill.category, locale).title}</Text>
          <Pill tone="gold">{formatWaitShapeBadge(drill.waitShape.kind, locale)}</Pill>
        </View>
        <Text style={TYPE.cardSubtitle}>{drill.prompt}</Text>
      </View>

      <View
        testID="puzzle-hand"
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5, justifyContent: 'center' }}
      >
        {drill.hand.map((tile) => (
          <Tile key={tileId(tile)} tile={tile} width={tileW} height={tileH} />
        ))}
      </View>

      <View style={{ gap: 10 }}>
        {ALL_34_GROUPS.map((group) => (
          <View key={group.label} style={{ gap: 6 }}>
            <Text style={TYPE.label}>{group.label}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
              {group.tiles.map((tile) => {
                const fk = faceKey(tile);
                const selected = selectedSet.has(fk);
                const isWait = expectedSet.has(fk);
                let borderColor = 'transparent';
                if (submitted) {
                  if (isWait && selected) borderColor = '#6dd19c';
                  else if (isWait && !selected) borderColor = MENU.gold;
                  else if (!isWait && selected) borderColor = '#eb8f80';
                } else if (selected) {
                  borderColor = MENU.goldHi;
                }
                return (
                  <Pressable
                    key={fk}
                    disabled={submitted}
                    onPress={() => onToggle(tile)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected }}
                    aria-checked={selected}
                    accessibilityLabel={`Wait ${tileLabel(tile)}`}
                    style={{
                      padding: 2,
                      borderRadius: 6,
                      borderWidth: 2,
                      borderColor,
                      backgroundColor: selected ? 'rgba(216,168,90,0.18)' : 'transparent',
                      opacity: submitted && !isWait && !selected ? 0.35 : 1,
                    }}
                  >
                    <Tile tile={tile} width={pickerW} height={pickerH} />
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
      </View>

      {!submitted ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <GoldButton
            disabled={selectedWaitKeys.length === 0}
            onPress={onSubmit}
            testID="puzzle-check-waits"
          >
            {`${t.puzzleCheckWaits} (${selectedWaitKeys.length} selected)`}
          </GoldButton>
        </View>
      ) : (
        <View
          testID="puzzle-result"
          style={{
            padding: 14,
            borderRadius: 12,
            backgroundColor: exactMatch ? 'rgba(58,160,102,0.16)' : 'rgba(216,168,90,0.14)',
            borderWidth: 1,
            borderColor: exactMatch ? 'rgba(109,209,156,0.45)' : MENU.goldEdge,
            gap: 10,
          }}
        >
          <Text
            style={{
              fontSize: 16,
              fontWeight: '800',
              color: exactMatch ? '#6dd19c' : MENU.goldHi,
            }}
          >
            {exactMatch
              ? `Perfect! Found all ${drill.waits.length} waits.`
              : `Winning waits (${drill.waits.length}):`}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {drill.waits.map((w) => (
              <Tile key={faceKey(w)} tile={w} width={34} height={46} />
            ))}
          </View>
          <Text style={[TYPE.body, { color: MENU.text }]}>{drill.explanation}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <GoldButton size="sm" testID="drill-next-button" onPress={onNext}>
              {t.skillDrillsNext}
            </GoldButton>
            <ExploreInCalculatorButton concealed={drill.hand} />
          </View>
        </View>
      )}
    </GlassCard>
  );
}

function YakuhaiDrillCard({
  drill,
  pickedKind,
  onPick,
  onNext,
  tileW,
  tileH,
}: {
  drill: YakuhaiTimingDrill;
  pickedKind: Claim['kind'] | null;
  onPick: (kind: Claim['kind']) => void;
  onNext: () => void;
  tileW: number;
  tileH: number;
}) {
  const { t, locale } = useI18n();
  const answered = pickedKind !== null;
  const graded = answered ? gradeYakuhaiDrill(drill, pickedKind) : null;

  return (
    <GlassCard style={{ padding: 18, gap: 16 }} testID="drill-card">
      <View style={{ gap: 4 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <Text style={TYPE.cardTitle}>{formatDrillCategory(drill.category, locale).title}</Text>
          <Pill tone="gold">{`Min ${drill.rules.faanMin} faan`}</Pill>
        </View>
        <Text style={TYPE.cardSubtitle}>{drill.prompt}</Text>
      </View>

      <View style={{ alignItems: 'center', gap: 6 }}>
        <Text style={TYPE.label}>{t.puzzleOpponentDiscarded}</Text>
        <View
          testID="puzzle-discard-tile"
          style={{
            padding: 4,
            borderRadius: 9,
            borderWidth: 2,
            borderColor: MENU.gold,
            backgroundColor: 'rgba(216,168,90,0.14)',
          }}
        >
          <Tile tile={drill.discardedTile} width={tileW + 4} height={tileH + 6} />
        </View>
      </View>

      <View
        testID="puzzle-hand"
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5, justifyContent: 'center' }}
      >
        {drill.hand.map((tile) => (
          <Tile key={tileId(tile)} tile={tile} width={tileW} height={tileH} />
        ))}
      </View>

      <View
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}
        testID="puzzle-claim-choices"
      >
        {drill.legalClaims.map((kind) => {
          const picked = pickedKind === kind;
          const isBest = answered && drill.optimalClaim.kind === kind;
          return (
            <Pressable
              key={kind}
              disabled={answered}
              testID={`puzzle-claim-${kind}`}
              onPress={() => onPick(kind)}
              accessibilityRole="button"
              accessibilityLabel={formatClaimChoice(kind)}
              style={({ pressed }) => ({
                paddingHorizontal: 16,
                paddingVertical: 10,
                borderRadius: 10,
                borderWidth: 1.5,
                borderColor: isBest
                  ? '#6dd19c'
                  : picked
                    ? '#eb8f80'
                    : kind === 'hu'
                      ? MENU.goldEdge
                      : MENU.hairline,
                backgroundColor: isBest
                  ? 'rgba(58,160,102,0.22)'
                  : picked
                    ? 'rgba(177,77,58,0.22)'
                    : pressed
                      ? MENU.fillHi
                      : MENU.fill,
              })}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: '800',
                  color: isBest ? '#6dd19c' : picked ? '#eb8f80' : MENU.text,
                }}
              >
                {formatClaimChoice(kind)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {graded ? (
        <View
          testID="puzzle-result"
          style={{
            padding: 14,
            borderRadius: 12,
            backgroundColor: graded.isOptimal ? 'rgba(58,160,102,0.16)' : 'rgba(177,77,58,0.18)',
            borderWidth: 1,
            borderColor: graded.isOptimal ? 'rgba(109,209,156,0.45)' : 'rgba(235,143,128,0.45)',
            gap: 10,
          }}
        >
          <Text
            style={{
              fontSize: 16,
              fontWeight: '800',
              color: graded.isOptimal ? '#6dd19c' : '#eb8f80',
            }}
          >
            {graded.isOptimal
              ? `Optimal call: ${formatClaimChoice(graded.optimalKind)}!`
              : `Best call was ${formatClaimChoice(graded.optimalKind)}`}
          </Text>
          <Text style={[TYPE.body, { color: MENU.text }]}>{drill.explanation}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <GoldButton size="sm" testID="drill-next-button" onPress={onNext}>
              {t.skillDrillsNext}
            </GoldButton>
            <ExploreInCalculatorButton concealed={drill.hand} />
          </View>
        </View>
      ) : null}
    </GlassCard>
  );
}

function ExploreInCalculatorButton({
  concealed,
  pathOverride,
}: {
  concealed: readonly MTile[];
  pathOverride?: string | undefined;
}) {
  const router = useRouter();
  const { t } = useI18n();
  return (
    <GlassButton
      size="sm"
      testID="puzzle-open-calculator"
      onPress={() => {
        const path = pathOverride ?? buildCalculatorPathFromHand({ concealed });
        router.push(path as Href);
      }}
    >
      {t.puzzleExploreInCalculator}
    </GlassButton>
  );
}

function ScoreQuizCard({
  quiz,
  pickedFaan,
  onPick,
  onNextPractice,
  tileW,
  tileH,
}: {
  quiz: PatternQuiz;
  pickedFaan: number | null;
  onPick: (faan: number) => void;
  onNextPractice: () => void;
  tileW: number;
  tileH: number;
}) {
  const { t, locale } = useI18n();
  const [expandedRuleKey, setExpandedRuleKey] = useState<string | null>(null);
  const answered = pickedFaan !== null;
  const graded = answered ? gradeScoreQuizChoice(quiz, pickedFaan) : null;
  const contextBadges = useMemo(() => buildScoreQuizContextBadges(quiz, locale), [quiz, locale]);
  const calcPath = useMemo(() => buildScoreQuizCalculatorPath(quiz), [quiz]);

  const qTileW = Math.max(28, tileW - 8);
  const qTileH = Math.round(qTileW * (tileH / tileW));

  const renderTile = (tile: MTile) => {
    const isWin = sameTile(tile, quiz.winningTile);
    if (isWin) {
      return (
        <View
          key={tileId(tile)}
          testID="score-quiz-winning-tile"
          style={{
            padding: 2,
            borderRadius: 6,
            borderWidth: 1.5,
            borderColor: MENU.goldEdge,
            backgroundColor: MENU.goldTint,
          }}
        >
          <Tile tile={tile} width={qTileW} height={qTileH} />
        </View>
      );
    }
    return <Tile key={tileId(tile)} tile={tile} width={qTileW} height={qTileH} />;
  };

  return (
    <GlassCard style={{ padding: 18, gap: 16 }} testID="score-quiz-card">
      <View style={{ gap: 6 }}>
        <Text style={TYPE.cardTitle}>{t.puzzleScoreQuizTitle}</Text>
        <Text style={TYPE.cardSubtitle}>{t.puzzleScoreQuizSubtitle}</Text>
        <View
          testID="score-quiz-context"
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 }}
        >
          {contextBadges.map((badge, idx) => (
            <Pill key={badge} tone={idx === 0 ? 'gold' : 'neutral'}>
              {badge}
            </Pill>
          ))}
        </View>
      </View>

      {/* Decomposed winning hand */}
      <View
        testID="score-quiz-hand"
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}
      >
        {quiz.decomposition.kind === 'standard' ? (
          <>
            {quiz.decomposition.groups.map((group) => (
              <View
                key={group.tiles.map(tileId).join('-')}
                style={{
                  paddingHorizontal: 7,
                  paddingVertical: 5,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: group.open || group.concealedGang ? MENU.goldEdge : MENU.hairline,
                  backgroundColor: group.open || group.concealedGang ? MENU.goldTint : MENU.fill,
                  gap: 3,
                  alignItems: 'center',
                }}
              >
                <Text style={{ fontSize: 10, fontWeight: '800', color: MENU.text2 }}>
                  {formatDecomposedGroupLabel(group, locale)}
                </Text>
                <View style={{ flexDirection: 'row', gap: 2, alignItems: 'center' }}>
                  {group.tiles.map(renderTile)}
                </View>
              </View>
            ))}
            <View
              style={{
                paddingHorizontal: 7,
                paddingVertical: 5,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: MENU.goldEdge,
                backgroundColor: MENU.goldTint,
                gap: 3,
                alignItems: 'center',
              }}
            >
              <Text style={{ fontSize: 10, fontWeight: '800', color: MENU.goldHi }}>
                {t.calcGroupPair}
              </Text>
              <View style={{ flexDirection: 'row', gap: 2, alignItems: 'center' }}>
                {quiz.decomposition.pair.map(renderTile)}
              </View>
            </View>
          </>
        ) : quiz.decomposition.kind === 'seven-pairs' ? (
          quiz.decomposition.pairs.map((pair) => (
            <View
              key={pair.map(tileId).join('-')}
              style={{
                paddingHorizontal: 6,
                paddingVertical: 5,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: MENU.hairline,
                backgroundColor: MENU.fill,
                flexDirection: 'row',
                gap: 2,
                alignItems: 'center',
              }}
            >
              {pair.map(renderTile)}
            </View>
          ))
        ) : (
          <>
            <View
              style={{
                paddingHorizontal: 7,
                paddingVertical: 5,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: MENU.hairline,
                backgroundColor: MENU.fill,
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: 2,
                alignItems: 'center',
              }}
            >
              {quiz.decomposition.singles.map(renderTile)}
            </View>
            <View
              style={{
                paddingHorizontal: 7,
                paddingVertical: 5,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: MENU.goldEdge,
                backgroundColor: MENU.goldTint,
                flexDirection: 'row',
                gap: 2,
                alignItems: 'center',
              }}
            >
              {quiz.decomposition.pair.map(renderTile)}
            </View>
          </>
        )}
      </View>

      {/* 4 faan choice buttons */}
      <View
        testID="score-quiz-choices"
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}
      >
        {quiz.choices.map((faan) => {
          const picked = pickedFaan === faan;
          const isBest = answered && faan === quiz.correctFaan;
          return (
            <Pressable
              key={faan}
              disabled={answered}
              testID={`score-quiz-choice-${faan}`}
              onPress={() => onPick(faan)}
              accessibilityRole="button"
              accessibilityLabel={`${faan} ${t.tenpaiFaanUnit}`}
              style={({ pressed }) => ({
                minWidth: 88,
                paddingHorizontal: 16,
                paddingVertical: 11,
                borderRadius: 12,
                borderWidth: 1.5,
                alignItems: 'center',
                borderColor: isBest
                  ? '#6dd19c'
                  : picked
                    ? '#eb8f80'
                    : pressed
                      ? MENU.goldEdge
                      : MENU.hairline,
                backgroundColor: isBest
                  ? 'rgba(58,160,102,0.22)'
                  : picked
                    ? 'rgba(177,77,58,0.22)'
                    : pressed
                      ? MENU.fillHi
                      : MENU.fill,
              })}
            >
              <Text
                style={[
                  TYPE.mono,
                  {
                    fontSize: 15,
                    fontWeight: '800',
                    color: isBest ? '#6dd19c' : picked ? '#eb8f80' : MENU.text,
                  },
                ]}
              >
                {`${faan} ${t.tenpaiFaanUnit}`}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {graded ? (
        <View
          testID="puzzle-result"
          style={{
            padding: 14,
            borderRadius: 12,
            backgroundColor: graded.isCorrect ? 'rgba(58,160,102,0.16)' : 'rgba(177,77,58,0.18)',
            borderWidth: 1,
            borderColor: graded.isCorrect ? 'rgba(109,209,156,0.45)' : 'rgba(235,143,128,0.45)',
            gap: 10,
          }}
        >
          <Text
            style={{
              fontSize: 16,
              fontWeight: '800',
              color: graded.isCorrect ? '#6dd19c' : '#eb8f80',
            }}
          >
            {graded.isCorrect
              ? `${t.puzzleScoreQuizCorrect} ${quiz.correctFaan} ${t.tenpaiFaanUnit}`
              : `${t.puzzleScoreQuizWrongPrefix} ${quiz.correctFaan} ${t.tenpaiFaanUnit}`}
          </Text>

          <View style={{ gap: 6 }}>
            {quiz.breakdown.map((entry, idx) => {
              const entryKey = `${entry.name}-${idx}`;
              const tooltip = resolveScoreRuleTooltip(entry.name, locale);
              const expanded = tooltip !== null && expandedRuleKey === entryKey;
              return (
                <View
                  key={entryKey}
                  style={{
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: expanded ? MENU.goldEdge : MENU.hairline,
                    backgroundColor: MENU.fill,
                    overflow: 'hidden',
                  }}
                >
                  <Pressable
                    testID={`score-quiz-entry-${entry.name}`}
                    accessibilityRole="button"
                    accessibilityState={{ expanded }}
                    aria-expanded={expanded}
                    disabled={!tooltip}
                    onPress={() =>
                      setExpandedRuleKey((prev) => (prev === entryKey ? null : entryKey))
                    }
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      backgroundColor: pressed && tooltip ? MENU.fillHi : 'transparent',
                    })}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '700', color: MENU.text }}>
                      {locale === 'en' ? `${entry.name} · ${entry.english}` : entry.name}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={[TYPE.mono, { fontWeight: '800', color: MENU.goldHi }]}>
                        {`+${entry.faan} ${t.tenpaiFaanUnit}`}
                      </Text>
                      {tooltip ? (
                        <Text style={{ fontSize: 11, fontWeight: '800', color: MENU.text3 }}>
                          {expanded ? '▴' : '▾'}
                        </Text>
                      ) : null}
                    </View>
                  </Pressable>
                  {expanded && tooltip ? (
                    <View
                      testID="score-entry-explanation"
                      style={{
                        paddingHorizontal: 12,
                        paddingBottom: 9,
                        paddingTop: 4,
                        borderTopWidth: 1,
                        borderTopColor: MENU.hairlineSoft,
                        gap: 3,
                      }}
                    >
                      <Text style={[TYPE.label, { fontSize: 10, color: MENU.goldHi }]}>
                        {tooltip.categoryLabel}
                      </Text>
                      <Text style={[TYPE.small, { color: MENU.text2, lineHeight: 17 }]}>
                        {tooltip.summary}
                      </Text>
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <GoldButton size="sm" onPress={onNextPractice}>
              {t.puzzleNextRandom}
            </GoldButton>
            <ExploreInCalculatorButton concealed={quiz.concealed} pathOverride={calcPath} />
          </View>
        </View>
      ) : null}
    </GlassCard>
  );
}
