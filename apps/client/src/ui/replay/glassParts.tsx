import type { Event as EngineEvent, Seat, Wind } from '@mahjong/game-logic';
import type React from 'react';
import type { ReactNode } from 'react';
import { Platform, Pressable, ScrollView, Text, View, type ViewStyle } from 'react-native';
import { useI18n } from '../../i18n';
import { BackButton } from '../menu/BackButton';
import { ChevronLeftIcon, TrophyIcon } from '../menu/icons';
import { glass, HOVER_TRANSITION, MENU, TYPE } from '../menu/theme';
import { DealerMark, useChineseFont, WindMark } from '../tableMarks';
import { describeEvent, type EventKindBucket, eventKind } from './events';
import { ShieldIcon } from './icons';

/**
 * Shared glass HUD parts for both the 3D and 2D replay players. RN primitives
 * styled with the parlour tokens (`menu/theme`) so both renderers share one
 * jade/glass chrome with the library and in-match sheets; nothing here reads
 * game state.
 */

/** 11 px uppercase micro-label. */
export const MICRO = {
  ...TYPE.label,
  fontSize: 11,
  lineHeight: 13,
  letterSpacing: 1,
} as const;

/** Event categories share their colors between the history and ticker. */
const EVENT_DOT: Record<EventKindBucket, string> = {
  gang: '#c78be6',
  claim: MENU.goldHi,
  draw: MENU.successHi,
  discard: MENU.text3,
  other: MENU.text3,
};

// ─── Status pill ────────────────────────────────────────────────────

export function ReplayStatusPill({
  prevailingWind,
  handNumber,
  cursor,
  totalFrames,
  wallCount,
  compact,
  dense = false,
  showCounter = true,
  dealt = true,
  flat = false,
}: {
  prevailingWind: Wind;
  handNumber: number;
  cursor: number;
  totalFrames: number;
  wallCount: number;
  compact: boolean;
  /** Landscape: 38 px row. */
  dense?: boolean;
  /** Portrait drops the frame counter here — the dock carries it. */
  showCounter?: boolean;
  /** False before the first deal: no wall yet, so no count. */
  dealt?: boolean;
  /** Without a ground or a rim (upright phone). */
  flat?: boolean;
}) {
  const { m, r } = useI18n();
  const h = dense ? 38 : 44;
  return (
    <View
      accessibilityLabel={r.status(prevailingWind, handNumber, cursor + 1, totalFrames)}
      testID="replay-status-pill"
      style={{
        ...(flat ? null : glass({ radius: 999 })),
        minHeight: h,
        flexDirection: 'row',
        alignItems: 'center',
        gap: dense ? 4 : compact ? 8 : 10,
        paddingLeft: flat ? 0 : dense ? 4 : 6,
        paddingRight: flat ? 0 : dense ? 6 : compact ? 12 : 16,
        flexShrink: 1,
        minWidth: 0,
      }}
    >
      <View
        style={{
          width: flat ? 24 : h - 12,
          height: flat ? 24 : h - 12,
          borderRadius: flat ? 6 : 999,
          backgroundColor: flat ? MENU.fillHi : MENU.goldTint,
          borderColor: MENU.goldEdge,
          borderWidth: flat ? 0 : 1,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text
          style={[
            TYPE.serif,
            {
              fontSize: dense || flat ? 13 : 15,
              color: flat ? MENU.text : MENU.goldHi,
              lineHeight: 18,
            },
          ]}
        >
          <WindMark wind={prevailingWind} />
        </Text>
      </View>
      {/* Leave space for two-digit hands in wider system fonts at 320 px. */}
      <Text
        style={[MICRO, { color: MENU.text }, dense && { letterSpacing: 0, textTransform: 'none' }]}
        numberOfLines={1}
      >
        {r.hand(handNumber)}
      </Text>
      {compact ? null : (
        <>
          <Divider />
          <Text style={MICRO} numberOfLines={1}>
            {m.windRound(prevailingWind)}
          </Text>
          {dealt ? (
            <>
              <Divider />
              <Text style={MICRO} numberOfLines={1}>
                {m.tilesLeft(wallCount)}
              </Text>
            </>
          ) : null}
        </>
      )}
      {showCounter ? (
        <>
          <Divider />
          <Text style={[MICRO, { color: MENU.text2 }]} numberOfLines={1}>
            {cursor + 1} / {totalFrames}
          </Text>
        </>
      ) : null}
    </View>
  );
}

function Divider() {
  return <View style={{ width: 1, height: 16, backgroundColor: 'rgba(255,255,255,0.14)' }} />;
}

// ─── Seat badge ─────────────────────────────────────────────────────

/** The small opponent row combines East and the dealer seal so a long
 * name can ellipsize without hiding the current dealer or the score. */
export function ReplayDealerChip({ wind, seatColor }: { wind?: Wind; seatColor?: string }) {
  const { m, locale } = useI18n();
  const chineseFont = useChineseFont();
  return (
    <View
      testID={wind ? 'replay-opponent-dealer' : undefined}
      accessibilityLabel={m.dealer}
      style={{
        paddingHorizontal: wind ? 2 : 4,
        paddingVertical: 1,
        borderRadius: 5,
        backgroundColor: MENU.red,
        boxShadow: '0px 1px 4px rgba(177,77,58,0.45)',
        flexShrink: 0,
        ...(seatColor ? { borderWidth: 1, borderColor: seatColor } : null),
      }}
    >
      <Text
        style={[
          TYPE.serif,
          { fontSize: wind ? 10 : 11, color: 'white', lineHeight: wind ? 12 : 13 },
        ]}
      >
        {wind ? <WindMark wind={wind} /> : null}
        {!chineseFont ? <DealerMark /> : locale === 'zh-Hans' ? '庄' : '莊'}
      </Text>
    </View>
  );
}

export interface ReplaySeatBadgeProps {
  name: string;
  seatColor: string;
  seatWind: Wind;
  score: number;
  isDealer: boolean;
  isActive: boolean;
  isYou: boolean;
  isBot: boolean;
  /** Three badges sharing a phone row: tighter name clamp, 30 px tall. */
  dense?: boolean;
  /**
   * Two lines — name + wind above, score + dealer chip below — so a
   * third of a 360 px strip still shows the whole name.
   */
  stacked?: boolean;
  /** Fill the flex width the parent grants (footer leading slot). */
  fluid?: boolean;
  /** Without a ground or a rim (upright phone); a line in the seat's colour marks the turn. */
  flat?: boolean;
  style?: ViewStyle | undefined;
  testID?: string | undefined;
}

/** Glass seat badge height, CSS px (matches `three/replay/layout.REPLAY_BADGE_H`). */
export const SEAT_BADGE_H = 34;
/** Dense (phone) badge height. */
export const SEAT_BADGE_H_DENSE = 30;

export function ReplaySeatBadge({
  name,
  seatColor,
  seatWind,
  score,
  isDealer,
  isActive,
  isYou,
  isBot,
  dense = false,
  stacked = false,
  fluid = false,
  flat = false,
  style,
  testID,
}: ReplaySeatBadgeProps) {
  const { m, r } = useI18n();
  const sign = score > 0 ? '+' : '';
  const label = r.seatBadge({
    name: isYou ? r.nameIsYou(name) : name,
    wind: seatWind,
    score,
    isDealer,
    isActive,
  });
  const scoreColor = score > 0 ? MENU.successHi : score < 0 ? MENU.redHi : MENU.text2;
  const dealerChip = isDealer ? <ReplayDealerChip /> : null;
  const scoreText = (
    <Text style={[MICRO, { letterSpacing: 0.6, color: scoreColor }]}>
      {sign}
      {score}
    </Text>
  );
  const dot = (
    <View
      accessibilityElementsHidden
      style={{
        width: 6,
        height: 6,
        borderRadius: 3,
        backgroundColor: seatColor,
        ...(flat ? null : { boxShadow: `0px 0px 6px ${seatColor}` }),
      }}
    />
  );
  const frame = (children: React.ReactNode) => (
    <View
      testID={testID}
      accessibilityLabel={label}
      style={{
        ...(flat
          ? { borderBottomWidth: 2, borderBottomColor: isActive ? seatColor : 'transparent' }
          : {
              ...glass({ radius: 999, quiet: !isActive }),
              borderColor: isActive ? 'rgba(216,168,90,0.9)' : MENU.hairline,
            }),
        ...(isActive && !flat
          ? {
              boxShadow: '0px 0px 0px 3px rgba(216,168,90,0.22), 0px 12px 32px rgba(0,0,0,0.35)',
            }
          : {}),
        height: dense ? SEAT_BADGE_H_DENSE : SEAT_BADGE_H,
        paddingHorizontal: flat ? 0 : stacked ? 6 : 10,
        flexDirection: 'row',
        alignItems: 'center',
        gap: stacked ? 4 : dense ? 6 : 8,
        minWidth: 0,
        maxWidth: fluid || stacked ? '100%' : dense ? 150 : 220,
        flex: stacked ? 1 : undefined,
        flexShrink: 1,
        ...HOVER_TRANSITION,
        ...style,
      }}
    >
      {children}
    </View>
  );
  if (stacked) {
    return frame(
      <>
        {dot}
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, minWidth: 0 }}>
            <Text
              style={{
                fontSize: 11,
                lineHeight: 12,
                fontWeight: '800',
                color: MENU.text,
                flexShrink: 1,
              }}
              numberOfLines={1}
            >
              {name}
            </Text>
            <Text style={[TYPE.serif, { fontSize: 11, color: MENU.goldHi, lineHeight: 12 }]}>
              <WindMark wind={seatWind} />
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            {scoreText}
            {dealerChip}
          </View>
        </View>
      </>,
    );
  }
  return frame(
    <>
      {dot}
      <Text
        style={{
          fontSize: dense ? 11 : 12,
          fontWeight: '800',
          color: MENU.text,
          flexShrink: 1,
          minWidth: fluid ? 0 : 56,
        }}
        numberOfLines={1}
      >
        {name}
      </Text>
      <Text style={[TYPE.serif, { fontSize: dense ? 11 : 13, color: MENU.goldHi, lineHeight: 15 }]}>
        <WindMark wind={seatWind} />
      </Text>
      {dealerChip}
      {isBot && !dense ? <Text style={[MICRO, { letterSpacing: 0.6 }]}>{m.bot}</Text> : null}
      {scoreText}
    </>,
  );
}

// ─── Event ticker / rail ────────────────────────────────────────────

/** One-line readout of the frame's newest event (portrait dock). */
export function EventTicker({
  event,
  nameFor,
}: {
  event: EngineEvent | null;
  nameFor: (seat: Seat) => string;
}) {
  const i18n = useI18n();
  if (!event) return <View style={{ flex: 1, height: 18 }} />;
  return (
    <View
      testID="replay-ticker"
      style={{
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        height: 18,
        minWidth: 0,
      }}
    >
      <View
        style={{
          width: 6,
          height: 6,
          borderRadius: 3,
          backgroundColor: EVENT_DOT[eventKind(event)],
        }}
      />
      <Text
        style={{ fontSize: 11, fontWeight: '700', color: MENU.text2, flexShrink: 1 }}
        numberOfLines={1}
      >
        {describeEvent(event, nameFor, i18n)}
      </Text>
    </View>
  );
}

/** The compact 3D overlay shows just this frame. A dedicated sidebar can
 * also show the preceding events, with the newest at the top. */
interface EventHistory {
  entries: readonly { cursor: number; index: number; event: EngineEvent }[];
  cursor: number;
  total: number;
  seek: (cursor: number) => void;
}
export function EventsRail({
  events,
  history,
  handNumber,
  nameFor,
  style,
}: {
  events: readonly EngineEvent[];
  history?: EventHistory;
  handNumber: number;
  nameFor: (seat: Seat) => string;
  style?: ViewStyle;
}) {
  const i18n = useI18n();
  const { r } = i18n;
  return (
    <View testID="replay-events" style={[glass({ radius: 16 }), { padding: 12, gap: 8 }, style]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={MICRO}>{r.events}</Text>
        <View style={{ flex: 1, height: 1, backgroundColor: MENU.hairlineSoft }} />
        <Text style={[MICRO, { color: MENU.goldMuted }]}>{r.hand(handNumber)}</Text>
      </View>
      <ScrollView
        testID="replay-event-scroll"
        style={history ? { flex: 1, minHeight: 0 } : { flexGrow: 0 }}
        contentContainerStyle={{ gap: 2 }}
        showsVerticalScrollIndicator={false}
      >
        {history && history.entries.length > 0 && history.entries[0]?.cursor !== history.cursor ? (
          <Text
            aria-current="step"
            style={[TYPE.small, { paddingVertical: 4, color: MENU.goldHi }]}
          >
            {r.frameOf(history.cursor + 1, history.total)} · {r.noEvents}
          </Text>
        ) : null}
        {history?.entries.length ? (
          history.entries.map(({ cursor, event, index }, row) => {
            const current = row === 0 && cursor === history.cursor;
            const description = describeEvent(event, nameFor, i18n);
            return (
              <Pressable
                key={`${cursor}-${index}`}
                testID="replay-event-jump"
                accessibilityRole="button"
                accessibilityLabel={`${r.frameOf(cursor + 1, history.total)} · ${description}`}
                accessibilityState={{ selected: current }}
                aria-current={current ? 'step' : undefined}
                onPress={() => history.seek(cursor)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 8,
                  paddingVertical: 6,
                  borderRadius: 8,
                  minHeight: 38,
                  backgroundColor: pressed ? MENU.fillHi : current ? MENU.goldTint : 'transparent',
                })}
              >
                <Text
                  style={{
                    ...MICRO,
                    color: current ? MENU.goldHi : MENU.text3,
                    minWidth: 24,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {cursor + 1}
                </Text>
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: EVENT_DOT[eventKind(event)],
                  }}
                />
                <Text
                  numberOfLines={2}
                  style={{
                    flex: 1,
                    fontSize: 12,
                    lineHeight: 16,
                    fontWeight: current ? '800' : '600',
                    color: current ? MENU.text : MENU.text2,
                  }}
                >
                  {description}
                </Text>
              </Pressable>
            );
          })
        ) : events.length === 0 ? (
          <Text style={[TYPE.small, { paddingVertical: 4 }]}>{r.noEvents}</Text>
        ) : (
          events.map((e, i) => {
            const latest = i === events.length - 1;
            return (
              <View
                // biome-ignore lint/suspicious/noArrayIndexKey: events array is stable per frame
                key={i}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 8,
                  paddingVertical: 5,
                  borderRadius: 8,
                  backgroundColor: latest ? MENU.goldTint : 'transparent',
                }}
              >
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: latest ? MENU.goldHi : EVENT_DOT[eventKind(e)],
                  }}
                />
                <Text
                  style={{
                    fontSize: 12,
                    lineHeight: 15,
                    fontWeight: latest ? '800' : '600',
                    color: latest ? MENU.text : MENU.text2,
                    flexShrink: 1,
                  }}
                  numberOfLines={1}
                >
                  {describeEvent(e, nameFor, i18n)}
                </Text>
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

// ─── Chrome buttons ─────────────────────────────────────────────────

/** Square glass icon button for the chrome row (back / export / delete). */
export function ChromeIconButton({
  icon,
  label,
  onPress,
  size = 44,
  danger = false,
  flat = false,
  testID,
}: {
  icon: ReactNode;
  label: string;
  onPress: () => void;
  size?: number;
  danger?: boolean;
  /** Without a ground or a rim until it is pressed (upright phone). */
  flat?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      hitSlop={4}
      style={({ pressed }) => ({
        ...(flat
          ? { borderRadius: 12, backgroundColor: pressed ? MENU.hairline : 'transparent' }
          : {
              ...glass({ radius: 12 }),
              borderColor: danger ? MENU.redEdge : pressed ? MENU.goldEdge : MENU.hairline,
              backgroundColor: pressed
                ? danger
                  ? MENU.redTint
                  : 'rgba(24,34,28,0.75)'
                : MENU.glassBg,
            }),
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
        ...HOVER_TRANSITION,
        transform: [{ scale: pressed ? 0.96 : 1 }],
      })}
    >
      {icon}
    </Pressable>
  );
}

/** Shared back control: compact icon button on phones, labeled pill on wider screens. */
export function ReplayBackControl({
  compact,
  size,
  flat = false,
  onPress,
}: {
  compact: boolean;
  size: number;
  flat?: boolean;
  onPress: () => void;
}) {
  const { r } = useI18n();
  if (compact) {
    return (
      <ChromeIconButton
        label={r.backLink}
        icon={<ChevronLeftIcon size={16} color={MENU.text} />}
        onPress={onPress}
        size={size}
        flat={flat}
        testID="replay-back"
      />
    );
  }
  return (
    <BackButton
      label={r.library}
      accessibilityLabel={r.backLink}
      onPress={onPress}
      testID="replay-back"
    />
  );
}

/** Shared opt-in Discard Danger Map switch styled in the jade/glass chrome. */
export function ReplayDangerButton({
  open,
  iconsOnly,
  size,
  flat = false,
  onToggle,
}: {
  open: boolean;
  iconsOnly: boolean;
  size: number;
  flat?: boolean;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  return (
    <Pressable
      onPress={onToggle}
      testID="toggle-replay-danger"
      accessibilityRole="switch"
      accessibilityState={{ checked: open }}
      aria-checked={open}
      accessibilityLabel={t.replayDangerMap}
      style={({ pressed }) => ({
        height: size,
        ...(iconsOnly
          ? { width: size, borderRadius: 12 }
          : { paddingHorizontal: 12, borderRadius: 999 }),
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: open
          ? MENU.goldTint
          : pressed
            ? 'rgba(255,255,255,0.14)'
            : flat
              ? 'transparent'
              : MENU.glassBg,
        borderWidth: flat ? 0 : 1,
        borderColor: open ? MENU.goldEdge : MENU.hairline,
      })}
    >
      {iconsOnly ? (
        <ShieldIcon size={17} color={open ? MENU.goldHi : MENU.text2} />
      ) : (
        <Text
          style={{
            fontSize: 11,
            fontWeight: '800',
            color: open ? MENU.goldHi : MENU.text2,
          }}
        >
          {t.replayDangerMap}
        </Text>
      )}
    </Pressable>
  );
}

/** Shared button opening the replay decision review panel. */
export function ReplayReviewButton({
  size,
  flat = false,
  onPress,
}: {
  size: number;
  flat?: boolean;
  onPress: () => void;
}) {
  const { r } = useI18n();
  return (
    <ChromeIconButton
      label={r.reviewDecisions}
      icon={<TrophyIcon size={15} color={flat ? MENU.text : MENU.goldHi} />}
      onPress={onPress}
      size={size}
      flat={flat}
      testID="replay-review"
    />
  );
}

/**
 * `dataSet` is an RN-web prop (→ `data-*` attributes) the RN typings
 * don't know; the replay specs read `data-theme` / `data-cursor` /
 * `data-pov` off the root. Empty off-web.
 */
export function dataAttrs(values: Record<string, string>): Record<string, unknown> {
  return Platform.OS === 'web' ? { dataSet: values } : {};
}
