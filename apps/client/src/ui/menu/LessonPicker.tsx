import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useLessonText, useTutorialMessages } from '../../i18n/tutorial';
import { useGame } from '../../state/game';
import { LESSON_ORDER, LESSONS } from '../../state/tutorial';
import { CheckIcon } from './icons';
import { HOVER_TRANSITION, MENU, TYPE, webStyle } from './theme';

/**
 * Tutorial lesson picker shared by both lobby layouts. Every lesson in
 * `LESSON_ORDER` is tappable. Keep the printed index, title and any
 * visible description together in the name, including on replay.
 * The screenshot verifier selects the stable lesson ID.
 */
export interface LessonItem {
  id: string;
  title: string;
  blurb: string;
  done: boolean;
  /** 1-based curriculum position. */
  index: number;
}

export function useLessonItems(): LessonItem[] {
  const completed = useGame((s) => s.settings.tutorialsCompleted);
  const read = useLessonText();
  const items: LessonItem[] = [];
  LESSON_ORDER.forEach((id, i) => {
    const lesson = LESSONS[id];
    if (!lesson) return;
    items.push({
      id,
      title: read(lesson.title),
      blurb: read(lesson.blurb),
      done: completed.includes(id),
      index: i + 1,
    });
  });
  return items;
}

export function useLessonProgressLabel(done: number, total: number): string {
  const tm = useTutorialMessages();
  if (done === 0) return tm.noneDone;
  if (done >= total) return tm.allDone(total);
  return tm.someDone(done, total);
}

function TickBadge({ done, size = 20 }: { done: boolean; size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: done ? MENU.gold : 'transparent',
        borderWidth: done ? 0 : 1,
        borderColor: MENU.hairline,
      }}
    >
      {done ? <CheckIcon size={size * 0.6} color={MENU.goldInk} /> : null}
    </View>
  );
}

interface LessonPressableProps {
  item: LessonItem;
  onPress: () => void;
}

// Separate adjacent text nodes for voice control. A visual flex gap alone
// leaves the number joined to the first word in the DOM text.
function lessonNumber(item: LessonItem) {
  return String(item.index).padStart(2, '0');
}

function useLessonA11y(item: LessonItem, showBlurb = false) {
  const tm = useTutorialMessages();
  const title = `${lessonNumber(item)} ${item.title}`;
  const action = item.done ? tm.replayLesson(title) : tm.startLesson(title);
  return {
    accessibilityRole: 'button' as const,
    accessibilityLabel: showBlurb ? `${action} · ${item.blurb}` : action,
    testID: `lesson-${item.id}`,
  };
}

/** The tallest lesson sizes the phone rail. Font metrics and text spacing
 * vary by browser, so both the title and description need to wrap freely. */
export function LessonCard({
  item,
  onPress,
  width = 164,
}: LessonPressableProps & { width?: number }) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      {...useLessonA11y(item, true)}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        width,
        minHeight: 112,
        padding: 12,
        gap: 6,
        borderRadius: 14,
        backgroundColor: pressed ? MENU.fillHi : item.done ? 'rgba(216,168,90,0.08)' : MENU.fill,
        borderWidth: 1,
        borderColor: item.done ? MENU.goldEdge : MENU.hairline,
        ...HOVER_TRANSITION,
        transform: [{ translateY: hovered && !pressed ? -2 : 0 }, { scale: pressed ? 0.97 : 1 }],
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text
          numberOfLines={1}
          style={[TYPE.sans, { fontSize: 11, fontWeight: '600', color: MENU.goldMuted }]}
        >
          {lessonNumber(item)}{' '}
        </Text>
        <TickBadge done={item.done} size={18} />
      </View>
      <Text
        style={[TYPE.sans, { fontSize: 13, lineHeight: 17, fontWeight: '700', color: MENU.text }]}
      >
        {item.title}{' '}
      </Text>
      <Text style={[TYPE.small, { lineHeight: 15 }]}>{item.blurb}</Text>
    </Pressable>
  );
}

/** Quiet, lightly divided row (desktop card): lesson number or tick, then title. */
export function LessonChip({ item, onPress }: LessonPressableProps) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      {...useLessonA11y(item)}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        paddingVertical: 5,
        paddingHorizontal: 2,
        minHeight: 46,
        borderRadius: 6,
        backgroundColor: pressed ? MENU.fillHi : hovered ? MENU.fill : 'transparent',
        borderBottomWidth: 1,
        borderBottomColor: MENU.hairlineSoft,
        ...HOVER_TRANSITION,
      })}
    >
      {item.done ? (
        <TickBadge done size={20} />
      ) : (
        <Text
          numberOfLines={1}
          style={[
            TYPE.sans,
            {
              width: 20,
              fontSize: 12,
              fontWeight: '600',
              color: MENU.goldMuted,
              textAlign: 'center',
            },
          ]}
        >
          {lessonNumber(item)}{' '}
        </Text>
      )}
      <Text
        style={[
          TYPE.sans,
          {
            flex: 1,
            minWidth: 0,
            fontSize: 13,
            lineHeight: 17,
            fontWeight: '500',
            color: MENU.text,
          },
        ]}
      >
        {item.title}
      </Text>
    </Pressable>
  );
}

interface PickerProps {
  items: LessonItem[];
  onStart: (id: string) => void;
}

/** Trailing fade of the lesson rail, CSS px past the gutter. */
export const LESSON_RAIL_FADE_PX = 36;

// The horizontal scroller clips at both vertical edges. Allow the 5px
// focus ring and 2px hover lift inside it, preserving the surrounding gap.
const RAIL_CLEARANCE = 7;

/**
 * Horizontal card row — phone. Bleeds to the card edge with `gutter`
 * px of side padding on both ends (symmetric inset), and on web the
 * trailing edge fades out over `LESSON_RAIL_FADE_PX` (a CSS mask on
 * the wrapping View, where Chromium always honours it) so the card cut
 * by the panel edge reads as intentional overflow rather than a hard
 * clip against the panel's border. The leading edge fades over the
 * gutter only, so card 01 stays fully opaque at scroll 0.
 */
export function LessonRail({ items, onStart, gutter = 12 }: PickerProps & { gutter?: number }) {
  const fade = `linear-gradient(to right, transparent 0px, #000 ${gutter}px, #000 calc(100% - ${gutter + LESSON_RAIL_FADE_PX}px), transparent calc(100% - 2px))`;
  return (
    <View
      testID="lesson-rail"
      style={{
        marginHorizontal: -gutter,
        marginVertical: -RAIL_CLEARANCE,
        ...webStyle({ maskImage: fade, WebkitMaskImage: fade }),
      }}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: gutter,
          paddingVertical: RAIL_CLEARANCE,
          gap: 8,
        }}
      >
        {items.map((item) => (
          <LessonCard key={item.id} item={item} onPress={() => onStart(item.id)} />
        ))}
      </ScrollView>
    </View>
  );
}

/** Two-column divided row list — desktop card body. */
export function LessonGrid({ items, onStart, columns = 2 }: PickerProps & { columns?: number }) {
  // A fixed percentage plus a gap overflowed the row by 2px on a full desktop.
  // Give each pair its own flex row so long translations can use another line.
  const rows = [];
  for (let i = 0; i < items.length; i += columns) {
    const row = items.slice(i, i + columns);
    rows.push(
      <View key={row[0]?.id} style={{ flexDirection: 'row', gap: 10 }}>
        {row.map((item) => (
          <View key={item.id} style={{ flex: 1, minWidth: 0 }}>
            <LessonChip item={item} onPress={() => onStart(item.id)} />
          </View>
        ))}
      </View>,
    );
  }
  return <View>{rows}</View>;
}

/** Thin gold progress bar under the tutorial card header. */
export function LessonProgress({ done, total }: { done: number; total: number }) {
  const tm = useTutorialMessages();
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={tm.lessonCount(done, total)}
      accessibilityValue={{ min: 0, max: total, now: done }}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      style={{ height: 4, borderRadius: 999, backgroundColor: MENU.fill, overflow: 'hidden' }}
    >
      <View
        style={{ width: `${pct}%`, height: 4, backgroundColor: MENU.gold, borderRadius: 999 }}
      />
    </View>
  );
}
