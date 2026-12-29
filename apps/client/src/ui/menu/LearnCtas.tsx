import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useI18n } from '../../i18n';
import { STEPS } from '../learn/course';
import { formatLearnCtaContext } from '../learn/courseFinishHelpers';
import { useCourseProgress } from '../learn/progress';
import { ChevronRightIcon, TutorialIcon } from './icons';
import { GlassButton } from './MenuButtons';
import { CONTROL_WEIGHT, HOVER_TRANSITION, MENU, TYPE } from './theme';
import { useMenuOccluder } from './useMenuOccluder';

/** Treat the decorative 麻 mark as artwork, separate from the spoken label. */
function MiniTileMark({ size = 16 }: { size?: number }) {
  return (
    <View
      aria-hidden
      style={{
        width: size,
        height: Math.round(size * 1.3),
        borderRadius: Math.max(3, Math.round(size * 0.22)),
        backgroundColor: MENU.ivory,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Svg width={size - 3} height={size - 3} viewBox="0 0 24 24" fill="none">
        <Path
          d="M11 2l2 2M22 5H4v6c0 5-1 8-2 10M6 11h6M9.5 7v15M9.5 11Q8 16 5 19M10 13l2.5 3M14 11h8M17.5 7v15M17.5 11Q16 17 13 20M18 11Q19 16 22 19"
          stroke={MENU.red}
          strokeWidth={1.85}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}

/** Keep the next course step and its context together in one target. */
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

  const [hovered, setHovered] = useState(false);
  const occluder = useMenuOccluder('solid');

  return (
    <Pressable
      ref={occluder.ref}
      onLayout={occluder.onLayout}
      testID="learn-mahjong"
      accessibilityRole="button"
      accessibilityLabel={Platform.OS === 'web' ? undefined : label}
      accessibilityHint={showContext && Platform.OS !== 'web' ? context : undefined}
      onPress={() => router.push('/learn')}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: compact ? 8 : 12,
        paddingHorizontal: compact ? 10 : 14,
        paddingVertical: compact ? 5 : 10,
        borderRadius: 12,
        minHeight: compact ? 44 : 48,
        backgroundColor: pressed ? MENU.jadeHi : '#17392E',
        borderWidth: 1,
        borderColor: hovered ? MENU.goldEdge : MENU.hairline,
        ...HOVER_TRANSITION,
      })}
    >
      <TutorialIcon size={compact ? 18 : 20} color={MENU.goldHi} />
      <View style={{ flex: 1, gap: compact ? 0 : 2 }}>
        <Text
          style={[
            TYPE.sans,
            {
              color: MENU.text,
              fontSize: compact ? 14 : 15,
              lineHeight: compact ? 17 : 20,
              fontWeight: '700',
            },
          ]}
        >
          {label}
        </Text>
        {showContext ? (
          <Text
            style={[
              TYPE.small,
              {
                color: MENU.text2,
                ...(compact ? { fontSize: 11, lineHeight: 14 } : null),
              },
            ]}
          >
            {context}
          </Text>
        ) : null}
      </View>
      <ChevronRightIcon color={MENU.goldHi} />
    </Pressable>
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
 * (`testID="tile-reference-link"`, 76×44 or 44×44 on narrow screens).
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
