import { type GameState, type Seat, faceKey, tileId } from '@mahjong/game-logic';
import { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { Tile } from '../Tile';
import { MENU, TYPE } from '../menu/theme';
import { formatCoachingBadge, formatCoachingSummary } from './coachingCopy';
import {
  buildOpeningPlanLine,
  buildPracticeHint,
  formatCoachingTenpaiGrade,
  formatYakuTargets,
} from './coachingHelpers';
import { matchShortcutAction } from './keyboardShortcuts';
import { getTenpaiGradePalette } from './tenpaiPreviewHelpers';
import { formatWaitShapeBadge } from './waitShapeLabels';

interface CoachingHintBarProps {
  state: GameState;
  seat: Seat;
}

/**
 * Compact, non-blocking, dismissible solo-only coaching banner powered by
 * `getTurnCoachingHint(state, seat)`. Floats cleanly near the top-center
 * with `pointerEvents="box-none"` so it never interferes with hand taps or
 * claim bars. Dismissal resets automatically whenever the hand changes.
 */
export function CoachingHintBar({ state, seat }: CoachingHintBarProps) {
  const { t, m, locale } = useI18n();
  const handKey = state.hands[seat].map(tileId).join(',');
  const [dismissedForKey, setDismissedForKey] = useState<string | null>(null);

  useEffect(() => {
    if (dismissedForKey !== null && dismissedForKey !== handKey) {
      setDismissedForKey(null);
    }
  }, [handKey, dismissedForKey]);

  // Web hotkey: `H` toggles the coaching hint bar during solo play without
  // firing while typing inside editable fields.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (matchShortcutAction(e) === 'toggle-hint') {
        e.preventDefault();
        setDismissedForKey((cur) => (cur === handKey ? null : handKey));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handKey]);

  const hint = useMemo(() => buildPracticeHint(state, seat), [state, seat]);
  const yakuLabels = useMemo(
    () => formatYakuTargets(hint.yakuTargets, locale, 2),
    [hint.yakuTargets, locale],
  );
  const openingPlan = useMemo(
    () => buildOpeningPlanLine(state, hint, locale),
    [state, hint, locale],
  );
  const tenpaiGradeLabel = formatCoachingTenpaiGrade(hint.tenpaiGrade, t);
  const tenpaiGradePalette = hint.tenpaiGrade
    ? getTenpaiGradePalette(hint.tenpaiGrade.grade)
    : null;

  if (dismissedForKey === handKey) return null;

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        top: 64,
        left: 12,
        right: 12,
        alignItems: 'center',
        zIndex: 18,
      }}
    >
      <View
        testID="coaching-hint-bar"
        style={{
          maxWidth: 480,
          width: '100%',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 12,
          backgroundColor: 'rgba(11, 21, 18, 0.92)',
          borderWidth: 1,
          borderColor: MENU.goldEdge,
          boxShadow: '0px 8px 24px rgba(0,0,0,0.35)',
        }}
      >
        {hint.recommendedTiles.length > 0 ? (
          <View style={{ flexDirection: 'row', gap: 3, flexShrink: 0 }}>
            {hint.recommendedTiles.slice(0, 2).map((tile) => (
              <Tile key={faceKey(tile)} tile={tile} width={24} height={33} />
            ))}
          </View>
        ) : null}
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Text style={[TYPE.label, { fontSize: 10, color: MENU.goldHi }]}>
              {t.practiceHintTitle}
            </Text>
            <Text
              style={[
                TYPE.mono,
                {
                  fontSize: 10,
                  fontWeight: '800',
                  color: hint.kind === 'tsumo' || hint.shanten === 0 ? '#6dd19c' : MENU.text2,
                },
              ]}
            >
              {formatCoachingBadge(hint, locale)}
            </Text>
            {hint.waitShape ? (
              <View
                testID="coaching-wait-shape"
                style={{
                  paddingHorizontal: 6,
                  paddingVertical: 1,
                  borderRadius: 999,
                  backgroundColor: MENU.goldTint,
                  borderWidth: 1,
                  borderColor: MENU.goldEdge,
                }}
              >
                <Text style={{ fontSize: 10, fontWeight: '800', color: MENU.goldHi }}>
                  {formatWaitShapeBadge(hint.waitShape.kind, locale)}
                </Text>
              </View>
            ) : null}
            {tenpaiGradeLabel && tenpaiGradePalette ? (
              <View
                testID="coaching-tenpai-grade"
                style={{
                  paddingHorizontal: 6,
                  paddingVertical: 1,
                  borderRadius: 999,
                  backgroundColor: tenpaiGradePalette.bg,
                  borderWidth: 1,
                  borderColor: tenpaiGradePalette.border,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{ fontSize: 10, fontWeight: '800', color: tenpaiGradePalette.color }}
                >
                  {tenpaiGradeLabel}
                </Text>
              </View>
            ) : null}
          </View>
          <Text style={{ fontSize: 12, lineHeight: 16, color: MENU.text, fontWeight: '600' }}>
            {formatCoachingSummary(hint, state.rules, locale)}
          </Text>
          {openingPlan ? (
            <Text
              testID="coaching-opening-plan"
              style={{ fontSize: 11, lineHeight: 15, color: MENU.text2, fontWeight: '600' }}
            >
              {openingPlan}
            </Text>
          ) : null}
          {yakuLabels.length > 0 ? (
            <Text
              testID="coaching-yaku-targets"
              numberOfLines={1}
              style={{ fontSize: 11, lineHeight: 15, color: MENU.goldHi, fontWeight: '700' }}
            >
              {m.labelled(t.coachingAimPrefix, yakuLabels.join(' · '))}
            </Text>
          ) : null}
        </View>
        <Pressable
          onPress={() => setDismissedForKey(handKey)}
          testID="dismiss-coaching-hint"
          accessibilityRole="button"
          accessibilityLabel={t.dismiss}
          hitSlop={8}
          style={({ pressed }) => ({
            width: 28,
            height: 28,
            borderRadius: 14,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: pressed ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.06)',
          })}
        >
          <Text style={{ fontSize: 12, fontWeight: '800', color: MENU.text2 }}>✕</Text>
        </Pressable>
      </View>
    </View>
  );
}
