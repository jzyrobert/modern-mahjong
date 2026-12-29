import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { useI18n } from '../../i18n';
import { useLessonText } from '../../i18n/tutorial';
import { matchUrlFor } from '../../net/join-info';
import { useTransport } from '../../net/transport-context';
import { useGame } from '../../state/game';
import { Main } from '../Main';
import { BackButton } from '../menu/BackButton';
import { GlassSheet } from '../menu/GlassSheet';
import { CheckIcon } from '../menu/icons';
import { GlassButton, GoldButton } from '../menu/MenuButtons';
import { glass, HOVER_TRANSITION, heading, MENU, TYPE } from '../menu/theme';
import { Tile } from '../Tile';
import { useGoBack } from '../useGoBack';
import { useIsLandscape } from '../useOrientation';
import { CourseChapters } from './CourseChapters';
import { CourseDiagram } from './CourseDiagram';
import { CourseFinish } from './CourseFinish';
import { type CourseText, STEPS } from './course';
import { computeCourseFinishProgress, formatCourseProgressHeadline } from './courseFinishHelpers';
import { faceTile } from './faces';
import { useCourseProgress } from './progress';
import { ReadingColumn } from './ReadingColumn';

const DESKTOP_MIN_WIDTH = 960;

function RetryIcon({ size = 14, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"
        stroke={color}
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function getChapterNumber(stepIndex: number): number {
  let chapterNum = 0;
  let lastChapter: CourseText | null = null;
  for (let i = 0; i <= stepIndex && i < STEPS.length; i++) {
    const item = STEPS[i];
    if (item && item.chapter !== lastChapter) {
      chapterNum++;
      lastChapter = item.chapter;
    }
  }
  return Math.max(1, chapterNum);
}

/**
 * Interactive `/learn` beginner course screen. Supports portrait, landscape,
 * and desktop (1040px workspace with persistent 240px chapter sidebar).
 */
export function CourseScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const landscapeHook = useIsLandscape();
  const isDesktop = width >= DESKTOP_MIN_WIDTH;
  const isLandscape = !isDesktop && landscapeHook;

  const transport = useTransport();
  const { t, locale } = useI18n();
  const text = useLessonText();
  const gameState = useGame((s) => s.state);

  const { completed, current, complete, visit } = useCourseProgress();
  const stepIndex = Math.max(0, Math.min(current, STEPS.length - 1));
  const step = STEPS[stepIndex];
  const stepId = step?.id ?? '';
  const stepCorrect = step?.correct ?? -1;

  const [selectedByStep, setSelectedByStep] = useState<Record<string, number>>({});
  const [chaptersOpen, setChaptersOpen] = useState(false);
  const [showFinish, setShowFinish] = useState(false);
  // A smooth feedback scroll can outlive a quick press of Continue. Give the
  // next page its own scroll container so the old motion can't hide its title.
  const pageKey = showFinish ? 'summary' : stepId;

  const mainScrollRef = useRef<ScrollView>(null);
  const practiceScrollRef = useRef<ScrollView>(null);
  const shouldScrollFeedbackRef = useRef(false);
  const scrollRafRef = useRef<number | null>(null);

  const cancelPendingFeedbackScroll = useCallback(() => {
    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
  }, []);

  useEffect(() => cancelPendingFeedbackScroll, [cancelPendingFeedbackScroll]);

  // On a direct visit there is no lobby underneath to open the guided hand.
  useFocusEffect(
    useCallback(() => {
      if (gameState) router.dismissTo(matchUrlFor(transport.joinInfo));
    }, [gameState, router, transport.joinInfo]),
  );

  const handleBackToLobby = useGoBack('/');

  const handleOpenTiles = useCallback(() => {
    router.push('/tiles');
  }, [router]);

  const handleOpenPuzzle = useCallback(() => {
    router.push('/puzzle');
  }, [router]);

  const handleOpenCalculator = useCallback(() => {
    router.push('/calculator');
  }, [router]);

  const handleSelectStep = useCallback(
    (index: number) => {
      shouldScrollFeedbackRef.current = false;
      cancelPendingFeedbackScroll();
      setShowFinish(false);
      setChaptersOpen(false);
      visit(index);
      mainScrollRef.current?.scrollTo({ y: 0, animated: false });
      practiceScrollRef.current?.scrollTo({ y: 0, animated: false });
    },
    [visit, cancelPendingFeedbackScroll],
  );

  const handleSelectFinish = useCallback(() => {
    shouldScrollFeedbackRef.current = false;
    cancelPendingFeedbackScroll();
    setShowFinish(true);
    setChaptersOpen(false);
    mainScrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [cancelPendingFeedbackScroll]);

  const handleBackStep = useCallback(() => {
    shouldScrollFeedbackRef.current = false;
    cancelPendingFeedbackScroll();
    if (showFinish) {
      setShowFinish(false);
      return;
    }
    if (stepIndex > 0) {
      handleSelectStep(stepIndex - 1);
    }
  }, [showFinish, stepIndex, handleSelectStep, cancelPendingFeedbackScroll]);

  const handleNextStep = useCallback(() => {
    if (showFinish || selectedByStep[stepId] !== stepCorrect) return;
    shouldScrollFeedbackRef.current = false;
    cancelPendingFeedbackScroll();
    if (stepIndex < STEPS.length - 1) {
      handleSelectStep(stepIndex + 1);
    } else {
      setShowFinish(true);
      mainScrollRef.current?.scrollTo({ y: 0, animated: false });
    }
  }, [
    showFinish,
    selectedByStep,
    stepId,
    stepCorrect,
    stepIndex,
    handleSelectStep,
    cancelPendingFeedbackScroll,
  ]);

  const handleReviewStep = useCallback(
    (index: number) => {
      setSelectedByStep({});
      handleSelectStep(index);
    },
    [handleSelectStep],
  );

  const handleSelectOption = useCallback(
    (choiceIndex: number) => {
      if (!stepId) return;
      shouldScrollFeedbackRef.current = true;
      setSelectedByStep((prev) => ({ ...prev, [stepId]: choiceIndex }));
      if (choiceIndex === stepCorrect) {
        complete(stepId);
      }
    },
    [stepId, stepCorrect, complete],
  );

  const handleStartGuidedHand = useCallback(() => {
    transport.joinSoloTutorial('basics');
  }, [transport]);

  const chapterNumber = useMemo(() => getChapterNumber(stepIndex), [stepIndex]);
  const {
    completedCount,
    totalSteps,
    pct: progressPct,
    allComplete,
  } = useMemo(() => computeCourseFinishProgress(completed), [completed]);
  const progressText = formatCourseProgressHeadline(completedCount, totalSteps, locale);

  if (!step) return null;

  const selectedOption = selectedByStep[step.id];
  const hasSelection = selectedOption !== undefined;
  const selectedChoice = hasSelection ? step.choices[selectedOption] : undefined;
  const isCorrect = hasSelection && selectedOption === step.correct;

  const headerHeight = isDesktop ? 56 : isLandscape ? 54 : 52;
  const footerHeight = isDesktop ? 64 : isLandscape ? 56 : 64;
  const outerGutter = isDesktop ? 24 : isLandscape ? 16 : 12;

  const header = (
    <View
      role="banner"
      style={{
        paddingTop: insets.top,
        backgroundColor: MENU.void0,
        borderBottomWidth: 1,
        borderBottomColor: MENU.hairlineSoft,
      }}
    >
      <View
        style={{
          minHeight: headerHeight,
          paddingVertical: isLandscape ? 4 : 0,
          width: '100%',
          maxWidth: isDesktop ? 1040 + outerGutter * 2 : undefined,
          alignSelf: 'center',
          paddingHorizontal: outerGutter,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <BackButton
          onPress={handleBackToLobby}
          label={t.puzzleBackToLobby}
          accessibilityLabel={t.courseBackToLobby}
        />

        {!isDesktop ? (
          <Pressable
            testID="course-chapters"
            onPress={() => setChaptersOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={t.learnChapters}
            style={({ pressed }) => ({
              minHeight: 44,
              minWidth: 44,
              paddingHorizontal: 14,
              borderRadius: 999,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: pressed ? MENU.fillHi : MENU.fill,
              borderWidth: 1,
              borderColor: MENU.hairline,
              ...HOVER_TRANSITION,
            })}
          >
            <Text style={[TYPE.sans, { fontSize: 13, fontWeight: '600', color: MENU.text }]}>
              {t.learnChapters}
            </Text>
          </Pressable>
        ) : (
          <Text style={[TYPE.label, { color: MENU.goldMuted }]}>{t.learnBeginnerCourse}</Text>
        )}

        <Pressable
          testID="course-tiles"
          onPress={handleOpenTiles}
          accessibilityRole="button"
          accessibilityLabel={isDesktop ? t.tileReference : t.learnTiles}
          accessibilityHint={isDesktop ? undefined : t.tileReference}
          style={({ pressed }) => ({
            minHeight: 44,
            minWidth: 44,
            paddingHorizontal: 10,
            borderRadius: 10,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: pressed ? MENU.fillHi : 'transparent',
            ...HOVER_TRANSITION,
          })}
        >
          <Text style={[TYPE.sans, { fontSize: 14, fontWeight: '600', color: MENU.gold }]}>
            {isDesktop ? t.tileReference : t.learnTiles}
          </Text>
        </Pressable>
      </View>

      <View
        style={{
          width: '100%',
          maxWidth: isDesktop ? 1040 + outerGutter * 2 : undefined,
          alignSelf: 'center',
          paddingHorizontal: outerGutter,
          paddingBottom: isLandscape ? 6 : 10,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <View
          testID="course-progress"
          accessibilityRole="progressbar"
          accessibilityLabel={t.learnBeginnerCourse}
          accessibilityValue={{
            min: 0,
            max: totalSteps,
            now: completedCount,
            text: progressText,
          }}
          aria-valuemin={0}
          aria-valuemax={totalSteps}
          aria-valuenow={completedCount}
          aria-valuetext={progressText}
          style={{
            flex: 1,
            height: 4,
            borderRadius: 999,
            backgroundColor: MENU.fillHi,
            overflow: 'hidden',
          }}
        >
          <View
            testID="course-progress-fill"
            style={{
              height: '100%',
              width: `${progressPct}%`,
              backgroundColor: allComplete ? MENU.success : MENU.gold,
              borderRadius: 999,
            }}
          />
        </View>
        <Text
          testID="course-step-indicator"
          style={[TYPE.small, { color: MENU.text2, fontWeight: '600' }]}
        >
          {showFinish
            ? `${t.learnSummary} · ${completedCount}/${totalSteps}`
            : locale === 'en'
              ? `Step ${stepIndex + 1} of ${totalSteps}`
              : `${stepIndex + 1} / ${totalSteps}`}
        </Text>
      </View>
    </View>
  );

  const explanationSection = (
    <View style={{ gap: isDesktop ? 16 : 10 }}>
      <View style={{ gap: 4 }}>
        <Text style={[TYPE.label, { color: MENU.goldMuted }]}>
          {t.learnChapter(chapterNumber)} · {text(step.chapter)}
        </Text>
        <Text testID="course-title" accessibilityRole="header" style={heading(isDesktop ? 34 : 24)}>
          {text(step.title)}
        </Text>
      </View>

      <Text
        style={[
          TYPE.sans,
          {
            fontSize: isDesktop ? 16 : 15,
            lineHeight: isDesktop ? 23 : 21,
            color: MENU.text2,
          },
        ]}
      >
        {text(step.body)}
      </Text>

      <CourseDiagram
        step={step}
        isDesktop={isDesktop}
        isLandscape={isLandscape}
        viewportWidth={width}
      />
    </View>
  );

  const practiceSection = (
    <View style={{ gap: isDesktop ? 12 : 8 }}>
      <Text
        style={[
          TYPE.sans,
          {
            fontSize: isDesktop ? 16 : 15,
            lineHeight: isDesktop ? 23 : 21,
            fontWeight: '700',
            color: MENU.text,
          },
        ]}
      >
        {text(step.question)}
      </Text>

      <View style={{ gap: isDesktop ? 8 : 6 }}>
        {step.choices.map((choice, idx) => {
          const isSelected = selectedOption === idx;
          const choiceCorrect = idx === step.correct;
          const borderColor = isSelected
            ? choiceCorrect
              ? MENU.success
              : MENU.redEdge
            : MENU.hairline;
          const bgColor = isSelected
            ? choiceCorrect
              ? MENU.successTint
              : MENU.redTint
            : MENU.fill;

          return (
            <Pressable
              // biome-ignore lint/suspicious/noArrayIndexKey: static multiple-choice options in fixed lesson order
              key={`${step.id}-choice-${idx}`}
              testID={`course-option-${idx}`}
              accessibilityRole="button"
              accessibilityLabel={text(choice.label)}
              accessibilityState={{ selected: isSelected }}
              aria-pressed={isSelected}
              onPress={() => handleSelectOption(idx)}
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: 12,
                paddingVertical: isDesktop ? 10 : 8,
                borderRadius: 12,
                borderWidth: 1,
                borderColor,
                backgroundColor: pressed && !isSelected ? MENU.fillHi : bgColor,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                ...HOVER_TRANSITION,
              })}
            >
              <View
                style={{
                  flex: 1,
                  minWidth: 0,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                {choice.tiles && choice.tiles.length > 0 ? (
                  <View style={{ flexDirection: 'row', gap: 6, flexShrink: 0 }}>
                    {choice.tiles.map((face, tIdx) => (
                      <Tile
                        // biome-ignore lint/suspicious/noArrayIndexKey: static option tiles can repeat the same face
                        key={`${step.id}-c${idx}-t${tIdx}-${face}`}
                        tile={faceTile(face)}
                        width={isLandscape ? 34 : 40}
                        height={isLandscape ? 48 : 56}
                      />
                    ))}
                  </View>
                ) : null}
                <Text
                  style={[
                    TYPE.sans,
                    {
                      flex: 1,
                      minWidth: 0,
                      fontSize: 14,
                      lineHeight: 19,
                      fontWeight: isSelected ? '700' : '500',
                      color: MENU.text,
                    },
                  ]}
                >
                  {text(choice.label)}
                </Text>
              </View>

              {isSelected ? (
                <View
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 999,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: choiceCorrect ? MENU.success : MENU.red,
                  }}
                >
                  {choiceCorrect ? (
                    <CheckIcon size={13} color={MENU.ivory} />
                  ) : (
                    <RetryIcon size={13} color={MENU.ivory} />
                  )}
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>

      <View testID="course-feedback-region" accessibilityLiveRegion="polite">
        {selectedChoice ? (
          <View
            key={`${step.id}-${selectedOption}`}
            testID="course-feedback"
            onLayout={() => {
              if (!shouldScrollFeedbackRef.current) return;
              shouldScrollFeedbackRef.current = false;
              cancelPendingFeedbackScroll();
              scrollRafRef.current = requestAnimationFrame(() => {
                scrollRafRef.current = null;
                const targetScroll = isLandscape
                  ? practiceScrollRef.current
                  : mainScrollRef.current;
                targetScroll?.scrollToEnd({ animated: true });
              });
            }}
            style={{
              padding: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: isCorrect ? MENU.success : MENU.redEdge,
              backgroundColor: isCorrect ? MENU.successTint : MENU.redTint,
              flexDirection: 'row',
              alignItems: 'flex-start',
              gap: 10,
            }}
          >
            <View style={{ paddingTop: 2 }}>
              {isCorrect ? (
                <CheckIcon size={16} color={MENU.success} />
              ) : (
                <RetryIcon size={16} color={MENU.red} />
              )}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text
                style={[
                  TYPE.sans,
                  {
                    fontSize: 13,
                    fontWeight: '700',
                    color: isCorrect ? MENU.successHi : MENU.gold,
                  },
                ]}
              >
                {isCorrect ? t.learnCorrect : t.learnTryAgain}
              </Text>
              <Text style={[TYPE.sans, { fontSize: 14, lineHeight: 20, color: MENU.text }]}>
                {text(selectedChoice.feedback)}
              </Text>
            </View>
          </View>
        ) : null}
      </View>
    </View>
  );

  const footer = (
    <View
      style={{
        backgroundColor: MENU.void0,
        borderTopWidth: 1,
        borderTopColor: MENU.hairlineSoft,
        paddingBottom: Math.max(insets.bottom, isLandscape ? 4 : 0),
      }}
    >
      <View
        style={{
          minHeight: footerHeight,
          paddingVertical: isLandscape ? 4 : 0,
          width: '100%',
          maxWidth: isDesktop ? 1040 + outerGutter * 2 : undefined,
          alignSelf: 'center',
          paddingHorizontal: outerGutter,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <GlassButton
          size={isLandscape ? 'sm' : 'md'}
          testID="course-back"
          accessibilityLabel={t.learnPreviousStep}
          disabled={!showFinish && stepIndex === 0}
          onPress={handleBackStep}
          style={{ minHeight: 44, minWidth: 100 }}
        >
          {t.learnBack}
        </GlassButton>

        {!showFinish ? (
          isCorrect ? (
            <GoldButton
              size={isLandscape ? 'sm' : 'md'}
              testID="course-next"
              accessibilityLabel={
                stepIndex === STEPS.length - 1 ? t.learnFinishLabel : t.learnContinueLabel
              }
              onPress={handleNextStep}
              style={{ minHeight: 44, minWidth: 132 }}
            >
              {stepIndex === STEPS.length - 1 ? t.learnFinish : t.learnContinue}
            </GoldButton>
          ) : (
            <GlassButton
              size={isLandscape ? 'sm' : 'md'}
              testID="course-next"
              accessibilityLabel={
                stepIndex === STEPS.length - 1 ? t.learnFinishLabel : t.learnContinueLabel
              }
              disabled
              onPress={handleNextStep}
              style={{ minHeight: 44, minWidth: 132 }}
            >
              {stepIndex === STEPS.length - 1 ? t.learnFinish : t.learnContinue}
            </GlassButton>
          )
        ) : (
          <View />
        )}
      </View>
    </View>
  );

  const finishNode = (
    <CourseFinish
      completed={completed}
      isDesktop={isDesktop}
      onStartGuidedHand={handleStartGuidedHand}
      onJumpToStep={handleReviewStep}
      onBackToLobby={handleBackToLobby}
      onOpenPuzzle={handleOpenPuzzle}
      onOpenCalculator={handleOpenCalculator}
    />
  );

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: MENU.void0,
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      {header}

      <Main style={{ flex: 1 }}>
        {isDesktop ? (
          <View
            style={{
              flex: 1,
              width: '100%',
              maxWidth: 1040 + outerGutter * 2,
              alignSelf: 'center',
              paddingHorizontal: outerGutter,
              paddingVertical: 24,
              flexDirection: 'row',
              gap: 32,
            }}
          >
            <View
              style={{
                width: 240,
                ...glass({ radius: 16 }),
                overflow: 'hidden',
              }}
            >
              <CourseChapters
                currentIndex={stepIndex}
                completed={completed}
                isFinishActive={showFinish}
                onSelectStep={handleSelectStep}
                onSelectFinish={handleSelectFinish}
              />
            </View>

            <ScrollView
              key={pageKey}
              ref={mainScrollRef}
              style={{ flex: 1, maxWidth: 720 }}
              contentContainerStyle={{ gap: 24, paddingBottom: 24 }}
              showsVerticalScrollIndicator={false}
            >
              {showFinish ? (
                finishNode
              ) : (
                <>
                  {explanationSection}
                  {practiceSection}
                </>
              )}
            </ScrollView>
          </View>
        ) : isLandscape ? (
          showFinish ? (
            <ScrollView
              ref={mainScrollRef}
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 14 }}
            >
              {finishNode}
            </ScrollView>
          ) : (
            <View
              key={pageKey}
              style={{
                flex: 1,
                flexDirection: 'row',
                paddingHorizontal: 12,
                gap: 16,
              }}
            >
              <ReadingColumn scrollRef={mainScrollRef} label={text(step.title)}>
                {explanationSection}
              </ReadingColumn>
              <ScrollView
                ref={practiceScrollRef}
                style={{ flex: 1 }}
                contentContainerStyle={{ paddingVertical: 12 }}
                showsVerticalScrollIndicator={false}
              >
                {practiceSection}
              </ScrollView>
            </View>
          )
        ) : (
          <ScrollView
            key={pageKey}
            ref={mainScrollRef}
            style={{ flex: 1 }}
            contentContainerStyle={{
              paddingHorizontal: 12,
              paddingVertical: 10,
              gap: 12,
            }}
            showsVerticalScrollIndicator={false}
          >
            {showFinish ? (
              finishNode
            ) : (
              <>
                {explanationSection}
                {practiceSection}
              </>
            )}
          </ScrollView>
        )}

        {footer}
      </Main>

      <GlassSheet
        open={chaptersOpen}
        title={t.learnChapters}
        onClose={() => setChaptersOpen(false)}
        placement={Platform.OS === 'web' ? 'center' : 'bottom'}
      >
        <View style={{ maxHeight: 480 }}>
          <CourseChapters
            currentIndex={stepIndex}
            completed={completed}
            isFinishActive={showFinish}
            onSelectStep={handleSelectStep}
            onSelectFinish={handleSelectFinish}
          />
        </View>
      </GlassSheet>
    </View>
  );
}
