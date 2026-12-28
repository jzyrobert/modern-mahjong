import { Pressable, ScrollView, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { useLessonText } from '../../i18n/tutorial';
import { CheckIcon } from '../menu/icons';
import { HOVER_TRANSITION, MENU, TYPE } from '../menu/theme';
import { type CourseText, STEPS } from './course';

interface CourseChaptersProps {
  currentIndex: number;
  completed: readonly string[];
  isFinishActive: boolean;
  onSelectStep: (index: number) => void;
  onSelectFinish?: () => void;
}

interface ChapterGroup {
  chapter: CourseText;
  chapterNumber: number;
  items: { index: number; id: string; title: CourseText }[];
}

function groupStepsByChapter(): ChapterGroup[] {
  const groups: ChapterGroup[] = [];
  for (let i = 0; i < STEPS.length; i++) {
    const step = STEPS[i];
    if (!step) continue;
    const last = groups[groups.length - 1];
    if (last && last.chapter === step.chapter) {
      last.items.push({ index: i, id: step.id, title: step.title });
    } else {
      groups.push({
        chapter: step.chapter,
        chapterNumber: groups.length + 1,
        items: [{ index: i, id: step.id, title: step.title }],
      });
    }
  }
  return groups;
}

const CHAPTER_GROUPS = groupStepsByChapter();

/**
 * Numbered, tappable course chapter & step index. Shared between the
 * desktop persistent sidebar (240px) and the mobile Chapters sheet.
 */
export function CourseChapters({
  currentIndex,
  completed,
  isFinishActive,
  onSelectStep,
  onSelectFinish,
}: CourseChaptersProps) {
  const { t } = useI18n();
  const text = useLessonText();
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ padding: 14, gap: 16 }}
      showsVerticalScrollIndicator={false}
    >
      {CHAPTER_GROUPS.map((group) => (
        <View key={group.chapterNumber} style={{ gap: 6 }}>
          <Text style={[TYPE.label, { color: MENU.goldMuted, paddingHorizontal: 6 }]}>
            {t.learnChapter(group.chapterNumber)} · {text(group.chapter)}
          </Text>
          <View style={{ gap: 4 }}>
            {group.items.map((item) => {
              const isCurrent = !isFinishActive && item.index === currentIndex;
              const isDone = completed.includes(item.id);
              return (
                <Pressable
                  key={item.id}
                  testID={`course-step-${item.index}`}
                  accessibilityRole="button"
                  accessibilityLabel={t.learnStep(item.index + 1, text(item.title), isDone)}
                  accessibilityState={{ selected: isCurrent }}
                  aria-current={isCurrent ? 'step' : undefined}
                  onPress={() => onSelectStep(item.index)}
                  style={({ pressed }) => ({
                    minHeight: 44,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    borderRadius: 12,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    backgroundColor: isCurrent
                      ? MENU.goldTint
                      : pressed
                        ? MENU.fillHi
                        : 'transparent',
                    borderWidth: 1,
                    borderColor: isCurrent ? MENU.goldEdge : 'transparent',
                    ...HOVER_TRANSITION,
                  })}
                >
                  <View
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 999,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: isDone
                        ? MENU.successTint
                        : isCurrent
                          ? MENU.gold
                          : MENU.fill,
                      borderWidth: 1,
                      borderColor: isDone ? MENU.success : isCurrent ? MENU.gold : MENU.hairline,
                    }}
                  >
                    {isDone ? (
                      <CheckIcon size={12} color={MENU.success} />
                    ) : (
                      <Text
                        numberOfLines={1}
                        style={[
                          TYPE.small,
                          {
                            fontSize: 11,
                            fontWeight: '700',
                            color: isCurrent ? MENU.goldInk : MENU.text2,
                          },
                        ]}
                      >
                        {item.index + 1}{' '}
                      </Text>
                    )}
                  </View>
                  <Text
                    style={[
                      TYPE.sans,
                      {
                        flex: 1,
                        fontSize: 13,
                        lineHeight: 18,
                        fontWeight: isCurrent ? '700' : '500',
                        color: isCurrent ? MENU.text : MENU.text2,
                      },
                    ]}
                  >
                    {text(item.title)}
                  </Text>
                  {isCurrent ? (
                    <View
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: 999,
                        backgroundColor: MENU.gold,
                      }}
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
      {onSelectFinish ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.learnSummaryLabel}
          accessibilityState={{ selected: isFinishActive }}
          aria-current={isFinishActive ? 'step' : undefined}
          onPress={onSelectFinish}
          style={({ pressed }) => ({
            minHeight: 44,
            paddingHorizontal: 10,
            paddingVertical: 8,
            borderRadius: 12,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            backgroundColor: isFinishActive ? MENU.goldTint : pressed ? MENU.fillHi : MENU.fill,
            borderWidth: 1,
            borderColor: isFinishActive ? MENU.goldEdge : MENU.hairline,
            ...HOVER_TRANSITION,
          })}
        >
          <Text
            style={[
              TYPE.sans,
              {
                flex: 1,
                fontSize: 13,
                lineHeight: 18,
                fontWeight: isFinishActive ? '700' : '600',
                color: isFinishActive ? MENU.gold : MENU.text,
              },
            ]}
          >
            {t.learnSummaryStep}
          </Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}
