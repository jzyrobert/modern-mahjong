import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { useI18n } from '../../i18n';
import { STEPS } from '../learn/course';
import { formatLearnCtaContext } from '../learn/courseFinishHelpers';
import { useCourseProgress } from '../learn/progress';
import { GlassButton, GoldButton } from './MenuButtons';
import { TutorialIcon } from './icons';
import { CONTROL_WEIGHT, HOVER_TRANSITION, MENU, TYPE } from './theme';
import { useMenuOccluder } from './useMenuOccluder';

/** Small ivory 麻 tile glyph used inside the tile-reference CTAs. */
function MiniTileMark({ size = 16 }: { size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: Math.round(size * 1.3),
        borderRadius: Math.max(3, Math.round(size * 0.22)),
        backgroundColor: MENU.ivory,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text
        style={[
          TYPE.serif,
          {
            fontSize: Math.round(size * 0.68),
            lineHeight: Math.round(size * 0.8),
            color: MENU.red,
          },
        ]}
      >
        麻
      </Text>
    </View>
  );
}

/**
 * Primary beginner-course CTA (`testID="learn-mahjong"`). Always 48 px tall
 * with a 12 px radius, graduation-cap icon, and gold fill; flips to
 * "Continue learning" once the learner has started.
 */
export function LearnMahjongCta({
  compact = false,
  showContext = true,
}: {
  compact?: boolean;
  showContext?: boolean;
}) {
  const router = useRouter();
  const { t } = useI18n();
  const completed = useCourseProgress((s) => s.completed);
  const current = useCourseProgress((s) => s.current);
  const started = completed.length > 0 || current > 0;
  const label = started ? t.learnCtaContinue : t.learnCtaStart;
  const context = formatLearnCtaContext(completed.length, STEPS.length, started, t);

  return (
    <View style={{ gap: compact ? 4 : 6 }}>
      <GoldButton
        size="lg"
        full
        testID="learn-mahjong"
        accessibilityLabel={label}
        icon={<TutorialIcon size={18} color={MENU.goldInk} />}
        onPress={() => router.push('/learn')}
        occlude
      >
        {label}
      </GoldButton>
      {showContext ? (
        <Text
          style={[
            TYPE.small,
            { color: MENU.text2 },
            compact ? { fontSize: 11, lineHeight: 15 } : null,
          ]}
        >
          {context}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * Header CTA linking to `/tiles` on desktop and landscape phone
 * (`testID="tile-reference-link"`).
 */
export function TileReferenceButton() {
  const router = useRouter();
  const { t } = useI18n();
  return (
    <GlassButton
      size="md"
      testID="tile-reference-link"
      accessibilityLabel={t.tileReference}
      icon={<MiniTileMark size={15} />}
      onPress={() => router.push('/tiles')}
      style={{ paddingHorizontal: 12 }}
    >
      {t.tileReference}
    </GlassButton>
  );
}

/**
 * Sticky portrait app-bar CTA replacing the decorative brand tile
 * (`testID="tile-reference-link"`, fixed 76×44 target). Keeps the `麻`
 * glyph so existing app-bar tests can still locate it.
 */
export function AppBarTilesButton() {
  const router = useRouter();
  const { t } = useI18n();
  const [hovered, setHovered] = useState(false);
  const occluder = useMenuOccluder('solid');
  // On the narrowest phones the label would leave no room for the player's name.
  const labelled = useWindowDimensions().width >= 360;
  return (
    <Pressable
      ref={occluder.ref}
      onLayout={occluder.onLayout}
      testID="tile-reference-link"
      accessibilityRole="button"
      accessibilityLabel={t.learnTiles}
      onPress={() => router.push('/tiles')}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        width: labelled ? 76 : 44,
        height: 44,
        borderRadius: 12,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        backgroundColor: pressed ? MENU.fillHi : MENU.fill,
        borderWidth: 1,
        borderColor: hovered ? MENU.goldEdge : MENU.hairline,
        ...HOVER_TRANSITION,
        transform: [{ scale: pressed ? 0.97 : 1 }],
      })}
    >
      <MiniTileMark size={15} />
      {labelled ? (
        <Text style={[TYPE.sans, { color: MENU.text, fontWeight: CONTROL_WEIGHT, fontSize: 13 }]}>
          {t.learnTiles}
        </Text>
      ) : null}
    </Pressable>
  );
}
