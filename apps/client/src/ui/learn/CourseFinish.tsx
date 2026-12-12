import { Text, View } from 'react-native';
import { GlassButton, GoldButton } from '../menu/MenuButtons';
import { CheckIcon, PlayIcon, TrophyIcon } from '../menu/icons';
import { MENU, TYPE, glass, heading } from '../menu/theme';
import { STEPS } from './course';

interface CourseFinishProps {
  completed: readonly string[];
  isDesktop: boolean;
  onStartGuidedHand: () => void;
  onJumpToStep: (index: number) => void;
  onBackToLobby: () => void;
}

/**
 * End-of-course summary screen. Summarises completed steps, directs
 * the player to any unfinished steps if chapters were skipped, allows
 * reviewing the course, and launches the interactive `basics` guided hand.
 */
export function CourseFinish({
  completed,
  isDesktop,
  onStartGuidedHand,
  onJumpToStep,
  onBackToLobby,
}: CourseFinishProps) {
  const totalSteps = STEPS.length;
  const completedCount = STEPS.filter((s) => completed.includes(s.id)).length;
  const allComplete = completedCount >= totalSteps;
  const firstUnfinishedIndex = STEPS.findIndex((s) => !completed.includes(s.id));
  const nextUnfinished = firstUnfinishedIndex >= 0 ? STEPS[firstUnfinishedIndex] : null;

  return (
    <View style={{ gap: 20 }}>
      <View style={{ gap: 8 }}>
        <Text style={[TYPE.label, { color: MENU.goldMuted }]}>Course Summary</Text>
        <Text testID="course-title" style={heading(isDesktop ? 34 : 26)}>
          {allComplete ? 'Course Complete' : 'Ready to Practice?'}
        </Text>
        <Text style={[TYPE.sans, { fontSize: 16, lineHeight: 23, color: MENU.text2 }]}>
          {allComplete
            ? 'You finished every step of the beginner course. Put it into practice with a guided hand against the table.'
            : `You have completed ${completedCount} of ${totalSteps} steps. Finish the remaining steps anytime, or jump straight into a guided hand.`}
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
              {completedCount} of {totalSteps} steps completed
            </Text>
            <Text style={[TYPE.small, { color: MENU.text2 }]}>
              {allComplete
                ? 'All 6 chapters answered correctly'
                : `${totalSteps - completedCount} step${totalSteps - completedCount === 1 ? '' : 's'} left to complete`}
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
              width: `${totalSteps > 0 ? Math.round((completedCount / totalSteps) * 100) : 0}%`,
              backgroundColor: allComplete ? MENU.success : MENU.gold,
              borderRadius: 999,
            }}
          />
        </View>

        {!allComplete && nextUnfinished && firstUnfinishedIndex >= 0 ? (
          <View
            style={{
              paddingTop: 6,
              borderTopWidth: 1,
              borderTopColor: MENU.hairlineSoft,
              gap: 8,
            }}
          >
            <Text style={[TYPE.sans, { fontSize: 13, color: MENU.text2 }]}>
              Next unfinished: Step {firstUnfinishedIndex + 1} — {nextUnfinished.title}
            </Text>
            <GlassButton
              size="md"
              onPress={() => onJumpToStep(firstUnfinishedIndex)}
              accessibilityLabel={`Go to next unfinished step: ${nextUnfinished.title}`}
            >
              Continue unfinished step →
            </GlassButton>
          </View>
        ) : null}
      </View>

      <View style={{ gap: 10 }}>
        <GoldButton
          size="lg"
          full
          testID="course-start-hand"
          accessibilityLabel="Play a guided hand"
          icon={<PlayIcon size={18} color={MENU.goldInk} />}
          onPress={onStartGuidedHand}
        >
          Play a guided hand
        </GoldButton>

        <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
          <View style={{ flex: 1, minWidth: 140 }}>
            <GlassButton
              size="md"
              full
              onPress={() => onJumpToStep(0)}
              accessibilityLabel="Review course from step 1"
            >
              Review course
            </GlassButton>
          </View>
          <View style={{ flex: 1, minWidth: 140 }}>
            <GlassButton size="md" full onPress={onBackToLobby} accessibilityLabel="Back to Lobby">
              Back to Lobby
            </GlassButton>
          </View>
        </View>
      </View>
    </View>
  );
}
