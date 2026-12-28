import { faceKey, type GameState, type Seat, tileId } from '@mahjong/game-logic';
import { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { tileName } from '../../i18n/tiles';
import { MENU, TYPE } from '../menu/theme';
import { Tile } from '../Tile';
import { isDialogOpen } from '../useDismissLayer';
import { CoachExplanation, EXPLANATION } from './CoachExplanation';
import { formatCoachingBadge, formatCoachingSummary } from './coachingCopy';
import {
  buildOpeningPlanLine,
  buildPracticeHint,
  formatCoachingTenpaiGrade,
  formatYakuTargets,
} from './coachingHelpers';
import { matchShortcutAction } from './keyboardShortcuts';
import { getTenpaiGradePalette, waitLimitLabel } from './tenpaiPreviewHelpers';
import { formatWaitShapeBadge } from './waitShapeLabels';

/**
 * `card` spells everything out, for the classic portrait shell, which makes room
 * for it. `brief` is a row of facts over the advice, or over the opening plan
 * while there is one: 76 px with two lines of text. `line` is the advice alone
 * in 36 px.
 */
export type CoachBarSize = 'card' | 'brief' | 'line';

interface CoachingHintBarProps {
  state: GameState;
  seat: Seat;
  size: CoachBarSize;
  /** Shown beside the badge where the bar stands in for the turn chip. */
  turnCountdown?: number | null;
  maxWidth?: number | '100%';
  onDismiss: () => void;
}

/**
 * Whether the coach has something to say, and how to send it away. Returns
 * `null` when the bar is hidden: hints off, not the player's turn to discard,
 * or dismissed for this hand of tiles. On web, `H` toggles it.
 */
export function useCoach(
  enabled: boolean,
  state: GameState | null,
  seat: Seat | null,
): (() => void) | null {
  const handKey =
    enabled && state && seat !== null ? state.hands[seat].map(tileId).join(',') : null;
  const [dismissedForKey, setDismissedForKey] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'web' || handKey === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (matchShortcutAction(e) === 'toggle-hint') {
        if (e.repeat || isDialogOpen()) return;
        e.preventDefault();
        setDismissedForKey((cur) => (cur === handKey ? null : handKey));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handKey]);

  return handKey === null || dismissedForKey === handKey ? null : () => setDismissedForKey(handKey);
}

/**
 * The solo coach: what to discard and why. It takes a place in the shell's
 * layout, so it never lies over a name, a tile or a control.
 */
export function CoachingHintBar({
  state,
  seat,
  size,
  turnCountdown = null,
  maxWidth = 480,
  onDismiss,
}: CoachingHintBarProps) {
  const { t, m, locale } = useI18n();
  const hint = useMemo(() => buildPracticeHint(state, seat), [state, seat]);
  const [explainedHand, setExplainedHand] = useState<string | null>(null);
  const handKey = state.hands[seat].map(tileId).join(',');
  const canExplain = hint.kind === 'discard' || hint.kind === 'tenpai';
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

  const line = size === 'line';
  const limit =
    line && hint.kind === 'tenpai' ? waitLimitLabel(hint.waits, state.rules.faanMin, t) : null;
  // The plan and the advice do not both fit in `brief`. The tiles and the badge
  // beside them already give the advice, so the plan wins.
  const planOnly = size === 'brief' && openingPlan !== null;

  // On a short rail the count and its unit take priority over a second
  // illustration. The advice and comparison still include tied options.
  const tight = size === 'brief' && (maxWidth === '100%' || maxWidth < 380);
  const oneTile = line || hint.kind === 'tenpai' || (tight && (planOnly || turnCountdown !== null));

  const tiles = (
    <View style={{ flexDirection: 'row', gap: 3, flexShrink: 0 }}>
      {hint.recommendedTiles.slice(0, oneTile ? 1 : 2).map((tile) => (
        <Tile
          key={faceKey(tile)}
          tile={tile}
          width={size === 'card' ? 24 : 20}
          height={size === 'card' ? 33 : 28}
        />
      ))}
    </View>
  );
  // Each symbol gets its own target inside the bar. Extra hit slop can cover
  // a neighbouring control or the player's tiles.
  const control = (explain: boolean) => (
    <Pressable
      testID={explain ? 'explain-coaching-hint' : 'dismiss-coaching-hint'}
      accessibilityRole="button"
      accessibilityLabel={explain ? EXPLANATION[locale].title : t.dismiss}
      onPress={explain ? () => setExplainedHand(handKey) : onDismiss}
      style={{
        width: size === 'card' ? 44 : 40,
        height: size === 'card' ? 44 : line ? 34 : 32,
        justifyContent: 'center',
        alignItems: 'center',
        borderRadius: 12,
      }}
    >
      {({ pressed }) => (
        <View
          style={{
            width: 28,
            height: 28,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 14,
            backgroundColor: pressed ? MENU.fillHi : explain ? MENU.goldTint : MENU.fill,
            ...(explain ? { borderWidth: 1, borderColor: MENU.goldEdge } : null),
          }}
        >
          <Text
            style={[
              TYPE.sans,
              {
                fontSize: explain ? 15 : 12,
                fontWeight: '800',
                color: explain ? MENU.goldHi : MENU.text2,
              },
            ]}
          >
            {explain ? '?' : '✕'}
          </Text>
        </View>
      )}
    </Pressable>
  );
  const controls = (
    <View style={{ flexDirection: 'row', gap: 4, alignItems: 'center' }}>
      {canExplain && control(true)}
      {control(false)}
    </View>
  );
  const aims =
    yakuLabels.length > 0 ? (
      <Text
        testID="coaching-yaku-targets"
        numberOfLines={1}
        style={{
          fontSize: 11,
          lineHeight: 15,
          color: MENU.goldHi,
          fontWeight: '700',
          ...(size === 'brief' ? { flex: 1, minWidth: 60 } : null),
        }}
      >
        {m.labelled(t.coachingAimPrefix, yakuLabels.join(' · '))}
      </Text>
    ) : null;
  const badges = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        columnGap: 6,
        flexWrap: 'wrap',
        flexShrink: 1,
        // Reserve the full button height for the count. Optional badges
        // that would need a second row stay outside the visible rail.
        ...(size === 'brief'
          ? { flex: 1, height: 32, overflow: 'hidden', rowGap: 32 }
          : { rowGap: 6 }),
      }}
    >
      {size === 'card' ? (
        <Text style={[TYPE.label, { fontSize: 10, color: MENU.goldHi }]}>
          {t.practiceHintTitle}
        </Text>
      ) : null}
      <View
        style={{
          maxWidth: '100%',
          ...(size === 'brief' ? { minHeight: 32, justifyContent: 'center' } : null),
        }}
      >
        <Text
          testID="coach-count"
          style={[
            tight ? TYPE.sans : TYPE.mono,
            {
              fontSize: tight ? 11 : 10,
              ...(size === 'brief' ? { lineHeight: 15 } : null),
              fontWeight: '800',
              color: hint.kind === 'tsumo' || hint.shanten === 0 ? MENU.successHi : MENU.text2,
            },
          ]}
        >
          {formatCoachingBadge(hint, locale)}
        </Text>
      </View>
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
      {size === 'brief' && hint.kind !== 'tenpai' ? aims : null}
    </View>
  );
  const advice = (
    <Text
      {...(size === 'card' ? {} : { numberOfLines: limit ? 1 : 2 })}
      style={{
        fontSize: line ? 11 : 12,
        lineHeight: line ? 13 : 16,
        color: MENU.text,
        fontWeight: '600',
        flexShrink: 1,
      }}
    >
      {line && canExplain && hint.recommendedTiles[0]
        ? `${m.discard} ${tileName(hint.recommendedTiles[0], locale)}`
        : formatCoachingSummary(hint, state.rules, locale)}
    </Text>
  );
  const plan = openingPlan ? (
    <Text
      testID="coaching-opening-plan"
      {...(size === 'card' ? {} : { numberOfLines: 3 })}
      style={{
        fontSize: 11,
        lineHeight: size === 'card' ? 15 : 12,
        color: MENU.text2,
        fontWeight: '600',
      }}
    >
      {openingPlan}
    </Text>
  ) : null;
  return (
    <>
      <View
        testID="coaching-hint-bar"
        pointerEvents="auto"
        style={{
          maxWidth,
          ...(size === 'card' ? { width: '100%' } : { flexShrink: 1, minWidth: 0 }),
          alignSelf: 'center',
          flexDirection: size === 'brief' ? 'column' : 'row',
          ...(size === 'brief' ? null : { alignItems: 'center' }),
          gap: size === 'brief' ? 2 : line ? 6 : 8,
          paddingHorizontal: line ? 6 : tight ? 7 : 10,
          paddingVertical: size === 'card' ? 8 : line ? 0 : 2,
          borderRadius: 12,
          backgroundColor: MENU.glassSolid,
          borderWidth: 1,
          borderColor: MENU.goldEdge,
          boxShadow: '0px 8px 24px rgba(0,0,0,0.35)',
        }}
      >
        {size === 'brief' ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: tight ? 4 : 8 }}>
              {planOnly ? (
                <Text style={{ fontSize: 12, color: MENU.text, fontWeight: '600' }}>
                  {m.discard}
                </Text>
              ) : null}
              {tiles}
              {badges}
              {turnCountdown !== null ? (
                <Text style={{ fontSize: 12, fontWeight: '800', color: MENU.goldHi }}>
                  {m.countdown(turnCountdown)}
                </Text>
              ) : null}
              {controls}
            </View>
            {planOnly ? plan : advice}
          </>
        ) : (
          <>
            {tiles}
            {limit ? (
              <View style={{ minWidth: 0, flexShrink: 1, gap: 1 }}>
                {advice}
                <Text
                  numberOfLines={1}
                  style={{ fontSize: 11, lineHeight: 13, fontWeight: '700', color: MENU.goldHi }}
                >
                  {limit}
                </Text>
              </View>
            ) : line ? (
              advice
            ) : (
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                {badges}
                {advice}
                {plan}
                {aims}
              </View>
            )}
            {controls}
          </>
        )}
      </View>
      {canExplain && (
        <CoachExplanation
          open={explainedHand === handKey}
          onClose={() => setExplainedHand(null)}
          state={state}
          hint={hint}
        />
      )}
    </>
  );
}
