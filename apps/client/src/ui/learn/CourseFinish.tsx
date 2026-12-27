import { Pressable, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { useLessonText } from '../../i18n/tutorial';
import { GlassButton, GoldButton } from '../menu/MenuButtons';
import { CheckIcon, ChevronRightIcon, PlayIcon, TrophyIcon } from '../menu/icons';
import { HOVER_TRANSITION, MENU, TYPE, glass, heading } from '../menu/theme';
import {
  buildCourseNextStepCards,
  computeCourseFinishProgress,
  formatCourseIncompleteBody,
  formatCourseProgressHeadline,
  formatCourseRemainingLine,
  formatNextUnfinishedLine,
} from './courseFinishHelpers';

interface CourseFinishProps {
  completed: readonly string[];
  isDesktop: boolean;
  onStartGuidedHand: () => void;
  onJumpToStep: (index: number) => void;
  onBackToLobby: () => void;
  onOpenPuzzle?: () => void;
  onOpenCalculator?: () => void;
}

/**
 * End-of-course summary screen. Summarises completed steps, directs
 * the player to any unfinished steps if chapters were skipped, bridges
 * straight into Daily Puzzle and Hand Calculator, and launches the
 * interactive `basics` guided hand.
 */
export function CourseFinish({
  completed,
  isDesktop,
  onStartGuidedHand,
  onJumpToStep,
  onBackToLobby,
  onOpenPuzzle,
  onOpenCalculator,
}: CourseFinishProps) {
  const { t, locale } = useI18n();
  const text = useLessonText();
  const progress = computeCourseFinishProgress(completed);
  const {
    completedCount,
    totalSteps,
    remainingCount,
    pct,
    allComplete,
    firstUnfinishedIndex,
    nextUnfinishedTitle,
  } = progress;
  const nextStepCards = buildCourseNextStepCards(t);

  return (
    <View style={{ gap: 20 }}>
      <View style={{ gap: 8 }}>
        <Text style={[TYPE.label, { color: MENU.goldMuted }]}>{t.courseSummaryEyebrow}</Text>
        <Text testID="course-title" accessibilityRole="header" style={heading(isDesktop ? 34 : 26)}>
          {allComplete ? t.courseCompleteTitle : t.courseReadyTitle}
        </Text>
        <Text style={[TYPE.sans, { fontSize: 16, lineHeight: 23, color: MENU.text2 }]}>
          {allComplete
            ? t.courseCompleteBody
            : formatCourseIncompleteBody(completedCount, totalSteps, locale)}
        </Text>
      </View>

      <View
        style={{
          ...glass({ quiet: true, radius: 14, flat: true }),
          padding: 16,
          gap: 12,
          borderColor: allComplete ? MENU.success : MENU.goldEdge,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: 999,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: allComplete ? MENU.successTint : MENU.goldTint,
              borderWidth: 1,
              borderColor: allComplete ? MENU.success : MENU.goldEdge,
            }}
          >
            {allComplete ? (
              <CheckIcon size={18} color={MENU.success} />
            ) : (
              <TrophyIcon size={18} color={MENU.gold} />
            )}
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[TYPE.sans, { fontSize: 15, fontWeight: '700', color: MENU.text }]}>
              {formatCourseProgressHeadline(completedCount, totalSteps, locale)}
            </Text>
            <Text style={[TYPE.small, { color: MENU.text2 }]}>
              {allComplete
                ? t.courseAllChaptersDone
                : formatCourseRemainingLine(remainingCount, locale)}
            </Text>
          </View>
        </View>

        <View
          style={{
            height: 6,
            borderRadius: 999,
            backgroundColor: MENU.fillHi,
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              height: '100%',
              width: `${pct}%`,
              backgroundColor: allComplete ? MENU.success : MENU.gold,
              borderRadius: 999,
            }}
          />
        </View>

        {!allComplete && nextUnfinishedTitle && firstUnfinishedIndex >= 0 ? (
          <View
            style={{
              paddingTop: 6,
              borderTopWidth: 1,
              borderTopColor: MENU.hairlineSoft,
              gap: 8,
            }}
          >
            <Text style={[TYPE.sans, { fontSize: 13, color: MENU.text2 }]}>
              {formatNextUnfinishedLine(firstUnfinishedIndex, text(nextUnfinishedTitle), locale)}
            </Text>
            <GlassButton
              size="md"
              onPress={() => onJumpToStep(firstUnfinishedIndex)}
              accessibilityLabel={t.learnNextUnfinished(text(nextUnfinishedTitle))}
            >
              {t.courseContinueUnfinished}
            </GlassButton>
          </View>
        ) : null}
      </View>

      <View style={{ gap: 10 }}>
        <GoldButton
          size="lg"
          full
          testID="course-start-hand"
          accessibilityLabel={t.coursePlayGuidedHand}
          icon={<PlayIcon size={18} color={MENU.goldInk} />}
          onPress={onStartGuidedHand}
        >
          {t.coursePlayGuidedHand}
        </GoldButton>

        <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
          <View style={{ flex: 1, minWidth: 140 }}>
            <GlassButton
              size="md"
              full
              onPress={() => onJumpToStep(0)}
              accessibilityLabel={t.courseReviewCourse}
            >
              {t.courseReviewCourse}
            </GlassButton>
          </View>
          <View style={{ flex: 1, minWidth: 140 }}>
            <GlassButton
              size="md"
              full
              onPress={onBackToLobby}
              accessibilityLabel={t.courseBackToLobby}
            >
              {t.courseBackToLobby}
            </GlassButton>
          </View>
        </View>
      </View>

      {/* What's Next bridge cards -> Daily Puzzle & Hand Calculator */}
      {onOpenPuzzle || onOpenCalculator ? (
        <View testID="course-finish-next-steps" style={{ gap: 10 }}>
          <Text style={[TYPE.label, { color: MENU.goldMuted }]}>{t.courseWhatsNextEyebrow}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {nextStepCards.map((card) => {
              const onPress = card.id === 'puzzle' ? onOpenPuzzle : onOpenCalculator;
              if (!onPress) return null;
              return (
                <Pressable
                  key={card.id}
                  testID={card.testID}
                  accessibilityRole="button"
                  accessibilityLabel={card.title}
                  onPress={onPress}
                  style={({ pressed }) => ({
                    ...glass({ quiet: true, radius: 14, flat: true }),
                    flex: 1,
                    minWidth: 200,
                    padding: 14,
                    gap: 6,
                    borderColor: pressed ? MENU.goldEdge : MENU.hairline,
                    backgroundColor: pressed ? MENU.fillHi : MENU.fill,
                    ...HOVER_TRANSITION,
                  })}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <Text
                      style={[
                        TYPE.sans,
                        { fontSize: 15, fontWeight: '800', color: MENU.goldHi, flex: 1 },
                      ]}
                    >
                      {card.title}
                    </Text>
                    <ChevronRightIcon size={12} color={MENU.goldHi} />
                  </View>
                  <Text style={[TYPE.small, { color: MENU.text2, lineHeight: 18 }]}>
                    {card.description}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
    </View>
  );
}
