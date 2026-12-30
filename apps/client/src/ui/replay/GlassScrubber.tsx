import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import {
  type DimensionValue,
  type LayoutChangeEvent,
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useI18n } from '../../i18n';
import { type PlaybackPov, usePlayback } from '../../replay/playback';
import { glass, HOVER_TRANSITION, MENU, TYPE } from '../menu/theme';
import { SeatMark } from '../tableMarks';
import { MISTAKE_TEXT } from './analysisHelpers';
import { type ReplayChapter, shortChapterResult, splitChapterResult } from './chapters';
import { MICRO } from './glassParts';
import { HEATMAP_COLORS } from './heatmapHelpers';
import {
  MistakeIcon,
  PauseIcon,
  PlayGlyphIcon,
  SkipBackIcon,
  SkipForwardIcon,
  StepBackIcon,
  StepForwardIcon,
} from './icons';
import {
  pressX,
  ratioToX,
  TIMELINE_CARD_BASE,
  TIMELINE_GAP,
  timelineSegments,
  xToCursor,
} from './timeline';
import { type Decisions, useTimelineSlider } from './useDecisions';

/**
 * Glass scrubber for the 3D replay player. The chapter cards *are* the
 * timeline: each hand is a glass card flexed by its share of the
 * record, the gold playhead runs across the strip, and a tap seeks to
 * the frame under the finger. Transport buttons are glass chips with a
 * gold play / pause; speed and point of view are segmented glass.
 *
 * Three arrangements: `stack` (portrait dock — leading row, timeline,
 * controls), `two-rows` (upright tablet — timeline, everything else) and
 * `row` (landscape footer / desktop panel — everything on one line).
 * Both tables share the same accessible names and keyboard behavior.
 */
export function GlassScrubber({
  chapters,
  layout,
  compact,
  leading,
  decisions,
  showMistakes,
}: {
  chapters: readonly ReplayChapter[];
  layout: 'stack' | 'two-rows' | 'row';
  compact: boolean;
  /** The point-of-view seat's badge (stack: header row; row: first cell). */
  leading?: ReactNode;
  decisions: Decisions;
  /** Buttons to the mistakes beside the timeline — off when the row has no room for them. */
  showMistakes: boolean;
}) {
  const playback = usePlayback();
  const { width } = useWindowDimensions();
  // All of it on one short line (or a compact two-row landscape phone footer).
  const narrow = compact && width < 960 && (layout === 'row' || layout === 'two-rows');
  const controls = (
    <TransportGroup compact={compact} narrow={narrow || (layout === 'stack' && width < 350)} />
  );
  const timeline = (showResult: boolean, dense = compact) => (
    <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {showMistakes ? (
        <MistakeButton direction="previous" onPress={decisions.previousMistake} />
      ) : null}
      <Timeline
        chapters={chapters}
        compact={dense}
        showResult={showResult}
        markers={decisions.markers}
      />
      {showMistakes ? <MistakeButton direction="next" onPress={decisions.nextMistake} /> : null}
    </View>
  );
  const speed = (
    <SpeedPicker
      speed={playback.speed}
      onChange={playback.setSpeed}
      compact={compact}
      narrow={narrow}
    />
  );
  const pov = (
    <PovPicker pov={playback.pov} onChange={playback.setPov} compact={compact} narrow={narrow} />
  );

  if (layout === 'row') {
    return (
      <View
        testID="replay-scrubber"
        style={{ flexDirection: 'row', alignItems: 'center', gap: compact ? 6 : 12, minWidth: 0 }}
      >
        {leading}
        {controls}
        {timeline(!narrow)}
        {speed}
        {pov}
      </View>
    );
  }
  if (layout === 'two-rows') {
    return (
      <View testID="replay-scrubber" style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row' }}>{timeline(true, compact)}</View>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', gap: compact ? 6 : 8, minWidth: 0 }}
        >
          {leading}
          <View style={{ flex: 1 }} />
          {controls}
          {speed}
          {pov}
        </View>
      </View>
    );
  }
  return (
    <View testID="replay-scrubber" style={{ ...glass({ radius: 16 }), padding: 4, gap: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row' }}>{leading}</View>
        {pov}
      </View>
      {timeline(true)}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
        {controls}
        <View style={{ flex: 1 }} />
        {speed}
      </View>
    </View>
  );
}

// ─── Timeline (chapter cards + playhead) ────────────────────────────

/** Strip height, CSS px. */
const TIMELINE_H = 32;

function Timeline({
  chapters,
  compact,
  showResult,
  markers,
}: {
  chapters: readonly ReplayChapter[];
  compact: boolean;
  showResult: boolean;
  markers: Decisions['markers'];
}) {
  const slider = useTimelineSlider(markers);
  const playback = usePlayback();
  const [trackWidth, setTrackWidth] = useState(0);
  const trackRef = useRef<View | null>(null);
  const onLayout = useCallback(
    (e: LayoutChangeEvent) => setTrackWidth(e.nativeEvent.layout.width),
    [],
  );
  const segments = useMemo(() => timelineSegments(chapters, compact), [chapters, compact]);
  const onPress = useCallback(
    (e: { nativeEvent: unknown }) => {
      if (trackWidth <= 0 || playback.totalFrames <= 1) return;
      // RN-web hands the DOM event through (no `locationX`): measure
      // against the strip's own rect so a tap on a card lands where the
      // playhead would draw the same frame.
      const el = trackRef.current as unknown as { getBoundingClientRect?: () => DOMRect } | null;
      const left = el?.getBoundingClientRect ? el.getBoundingClientRect().left : null;
      const x = pressX(e.nativeEvent, left);
      if (x === null) return;
      playback.goto(xToCursor(segments, x, trackWidth, playback.totalFrames));
    },
    [trackWidth, playback, segments],
  );
  const ratio = playback.totalFrames > 1 ? playback.cursor / (playback.totalFrames - 1) : 0;
  // Playhead x follows the cards' piecewise geometry (percent fallback
  // before the first layout).
  const headX = trackWidth > 0 ? ratioToX(segments, ratio, trackWidth) : null;
  const headLeft: DimensionValue = headX !== null ? headX : `${ratio * 100}%`;
  return (
    <Pressable
      ref={trackRef}
      onPress={onPress}
      onLayout={onLayout}
      {...slider}
      style={{ flex: 1, height: TIMELINE_H, minWidth: 0 }}
    >
      <View
        style={{ flexDirection: 'row', gap: TIMELINE_GAP, height: TIMELINE_H }}
        pointerEvents="none"
      >
        {chapters.length === 0 ? (
          <View
            style={{
              flex: 1,
              borderRadius: 8,
              backgroundColor: MENU.fill,
              borderColor: MENU.hairlineSoft,
              borderWidth: 1,
            }}
          />
        ) : (
          chapters.map((c, i) => (
            <ChapterCard
              key={c.seq}
              chapter={c}
              weight={segments[i]!.weight}
              compact={compact}
              showResult={showResult}
            />
          ))
        )}
      </View>
      {/* Decision heatmap markers along the timeline bottom edge */}
      {markers.length > 0 ? (
        <View
          testID="replay-heatmap-strip"
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: 7,
          }}
        >
          {markers.map((m) => {
            const x = trackWidth > 0 ? ratioToX(segments, m.ratio, trackWidth) : null;
            const left: DimensionValue = x !== null ? x : `${m.ratio * 100}%`;
            const isMajor = m.severity >= 2;
            return (
              <View
                key={`${m.seq}-${m.visibleCursor}`}
                style={{
                  position: 'absolute',
                  left,
                  bottom: 0,
                  width: isMajor ? 6 : 4,
                  height: isMajor ? 6 : 4,
                  marginLeft: isMajor ? -3 : -2,
                  borderRadius: 3,
                  backgroundColor: HEATMAP_COLORS[m.severity],
                }}
              />
            );
          })}
        </View>
      ) : null}
      {/* Gold playhead */}
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: -3,
          bottom: -3,
          left: headLeft,
          width: 2,
          marginLeft: -1,
          borderRadius: 1,
          backgroundColor: MENU.goldHi,
          boxShadow: '0px 0px 8px rgba(216,168,90,0.8)',
        }}
      />
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: -6,
          left: headLeft,
          width: 8,
          height: 8,
          marginLeft: -4,
          borderRadius: 4,
          backgroundColor: MENU.goldHi,
          borderColor: '#0e1411',
          borderWidth: 1.5,
        }}
      />
    </Pressable>
  );
}

function ChapterCard({
  chapter: c,
  weight,
  compact,
  showResult,
}: {
  chapter: ReplayChapter;
  weight: number;
  compact: boolean;
  showResult: boolean;
}) {
  const full = showResult && (!compact || c.current);
  const { r } = useI18n();
  // Compact strips: "H2" instead of "HAND 2" so the result keeps its faan.
  const label = compact ? r.handShort(c.index) : c.label;
  return (
    <View
      accessibilityLabel={r.chapter(c.index)}
      style={{
        flex: weight,
        minWidth: 0,
        height: TIMELINE_H,
        // `TIMELINE_CARD_BASE` = 2 × padding + 2 × border: the playhead
        // and tap maths add it back per card.
        paddingHorizontal: (TIMELINE_CARD_BASE - 2) / 2,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: c.current ? 'rgba(216,168,90,0.6)' : MENU.hairlineSoft,
        // Pending hands can still be selected. Distinguish the card
        // without dimming the wind, chapter number or result label.
        backgroundColor: c.current ? MENU.goldTint : c.pending ? 'transparent' : MENU.fill,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        overflow: 'hidden',
      }}
    >
      <Text
        style={[
          TYPE.serif,
          { fontSize: 12, lineHeight: 14, color: c.current ? MENU.goldHi : MENU.text2 },
        ]}
      >
        {c.wind}
      </Text>
      <Text
        style={[
          MICRO,
          { letterSpacing: 0.8, color: c.current ? MENU.text : MENU.text2, flexShrink: 0 },
        ]}
        numberOfLines={1}
      >
        {full ? label : String(c.index)}
      </Text>
      {full ? <ChapterResult text={compact ? shortChapterResult(c.result) : c.result} /> : null}
    </View>
  );
}

/**
 * The card's result copy. A win is two runs — "<name> wins ·" and
 * "<n> faan" — so a card too narrow for both ellipsises the *name* and
 * keeps the faan (the 360 px strip showed "Mei Ling wins · 0 …").
 */
function ChapterResult({ text }: { text: string }) {
  const parts = splitChapterResult(text);
  const base = { fontSize: 11, lineHeight: 13, fontWeight: '600' as const, color: MENU.text2 };
  if (!parts) {
    return (
      <Text style={[base, { flexShrink: 1, minWidth: 0 }]} numberOfLines={1}>
        {text}
      </Text>
    );
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 1, minWidth: 0 }}>
      <Text style={[base, { flexShrink: 1, minWidth: 0 }]} numberOfLines={1}>
        {parts.head}
      </Text>
      <Text style={[base, { flexShrink: 0 }]} numberOfLines={1}>
        {parts.faan}
      </Text>
    </View>
  );
}

const MISTAKE_BUTTON = 32;

function MistakeButton({
  direction,
  onPress,
}: {
  direction: 'previous' | 'next';
  onPress: (() => void) | undefined;
}) {
  const { r } = useI18n();
  return (
    <TransportButton
      hint={direction === 'previous' ? r.previousMistake : r.nextMistake}
      onPress={onPress}
      h={MISTAKE_BUTTON}
      compact
    >
      <MistakeIcon direction={direction} color={MISTAKE_TEXT} />
    </TransportButton>
  );
}

// ─── Transport ──────────────────────────────────────────────────────

function TransportGroup({ compact, narrow }: { compact: boolean; narrow: boolean }) {
  const playback = usePlayback();
  const { r } = useI18n();
  const h = compact ? 32 : 34;
  const iconColor = MENU.text;
  const icon = compact ? 12 : 14;
  return (
    <View
      style={{
        ...glass({ radius: 999, quiet: true }),
        flexDirection: 'row',
        alignItems: 'center',
      }}
    >
      <TransportButton
        hint={r.previousBookmark}
        onPress={playback.jumpPrevBookmark}
        h={h}
        compact={compact}
        narrow={narrow}
      >
        <SkipBackIcon size={icon} color={iconColor} />
      </TransportButton>
      <TransportButton
        hint={r.stepBack}
        onPress={playback.cursor > 0 ? () => playback.step(-1) : undefined}
        h={h}
        compact={compact}
        narrow={narrow}
      >
        <StepBackIcon size={icon} color={iconColor} />
      </TransportButton>
      <TransportButton
        hint={r.playPause(playback.isPlaying)}
        onPress={playback.togglePlay}
        primary
        h={h}
        compact={compact}
        narrow={narrow}
      >
        {playback.isPlaying ? (
          <PauseIcon size={icon + 2} color={MENU.goldInk} />
        ) : (
          <PlayGlyphIcon size={icon + 2} color={MENU.goldInk} />
        )}
      </TransportButton>
      <TransportButton
        hint={r.stepForward}
        onPress={playback.cursor < playback.totalFrames - 1 ? () => playback.step(1) : undefined}
        h={h}
        compact={compact}
        narrow={narrow}
      >
        <StepForwardIcon size={icon} color={iconColor} />
      </TransportButton>
      <TransportButton
        hint={r.nextBookmark}
        onPress={playback.jumpNextBookmark}
        h={h}
        compact={compact}
        narrow={narrow}
      >
        <SkipForwardIcon size={icon} color={iconColor} />
      </TransportButton>
    </View>
  );
}

function TransportButton({
  children,
  hint,
  onPress,
  primary = false,
  h,
  compact,
  narrow = false,
}: {
  children: ReactNode;
  hint: string;
  /** Undefined when there is nowhere to go: the button is then disabled. */
  onPress: (() => void) | undefined;
  primary?: boolean;
  h: number;
  compact: boolean;
  narrow?: boolean;
}) {
  const disabled = !onPress;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={hint}
      accessibilityState={{ disabled }}
      style={({ pressed }) => ({
        width: (primary ? (compact ? 40 : 46) : compact ? 32 : 34) - (narrow ? 4 : 0),
        height: h,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: primary
          ? pressed
            ? MENU.goldHi
            : MENU.gold
          : pressed
            ? MENU.fillHi
            : 'transparent',
        opacity: disabled ? 0.4 : 1,
        ...(primary ? { boxShadow: '0px 4px 14px rgba(216,168,90,0.28)' } : {}),
        ...HOVER_TRANSITION,
        transform: [{ scale: pressed ? 0.95 : 1 }],
      })}
    >
      {children}
    </Pressable>
  );
}

// ─── Segmented pickers ──────────────────────────────────────────────

function Segmented({ children, label }: { children: ReactNode; label: string }) {
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={{
        ...glass({ radius: 999, quiet: true }),
        flexDirection: 'row',
        alignItems: 'center',
      }}
    >
      {children}
    </View>
  );
}

function Segment({
  active,
  label,
  onPress,
  children,
  compact,
  narrow,
}: {
  active: boolean;
  label: string;
  onPress: () => void;
  children: ReactNode;
  compact: boolean;
  narrow: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: active }}
      aria-checked={active}
      tabIndex={active ? 0 : -1}
      style={({ pressed }) => ({
        minWidth: narrow ? 24 : 30,
        height: 32,
        paddingHorizontal: compact ? 2 : 7,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active ? MENU.goldTint : pressed ? MENU.fillHi : 'transparent',
        borderWidth: 1,
        borderColor: active ? MENU.goldEdge : 'transparent',
        ...HOVER_TRANSITION,
      })}
    >
      {children}
    </Pressable>
  );
}

const SPEEDS: ReadonlyArray<0.5 | 1 | 2 | 4> = [0.5, 1, 2, 4];

function SpeedPicker({
  speed,
  onChange,
  compact,
  narrow,
}: {
  speed: 0.5 | 1 | 2 | 4;
  onChange: (rate: 0.5 | 1 | 2 | 4) => void;
  compact: boolean;
  narrow: boolean;
}) {
  const { r } = useI18n();
  return (
    <Segmented label={r.playbackSpeed}>
      {SPEEDS.map((s) => (
        <Segment
          key={s}
          active={speed === s}
          label={r.speed(s)}
          onPress={() => onChange(s)}
          compact={compact}
          narrow={narrow}
        >
          <Text
            style={[
              MICRO,
              {
                fontSize: 11,
                letterSpacing: 0.4,
                color: speed === s ? MENU.goldHi : MENU.text2,
                textTransform: 'none',
              },
            ]}
          >
            {s}×
          </Text>
        </Segment>
      ))}
    </Segmented>
  );
}

const POVS: readonly PlaybackPov[] = ['all', 0, 1, 2, 3];

function PovPicker({
  pov,
  onChange,
  compact,
  narrow,
}: {
  pov: PlaybackPov;
  onChange: (pov: PlaybackPov) => void;
  compact: boolean;
  narrow: boolean;
}) {
  const { r } = useI18n();
  return (
    <Segmented label={r.pointOfView}>
      {POVS.map((p) => {
        const active = pov === p;
        return (
          <Segment
            key={String(p)}
            active={active}
            label={r.pov(p)}
            onPress={() => onChange(p)}
            compact={compact}
            narrow={narrow}
          >
            <Text
              style={
                p === 'all'
                  ? [
                      MICRO,
                      {
                        fontSize: 11,
                        letterSpacing: 0.6,
                        color: active ? MENU.goldHi : MENU.text2,
                      },
                    ]
                  : [
                      TYPE.serif,
                      {
                        fontSize: compact ? 12 : 13,
                        lineHeight: 15,
                        color: active ? MENU.goldHi : MENU.text2,
                      },
                    ]
              }
            >
              {p === 'all' ? r.povAll : <SeatMark seat={p} />}
            </Text>
          </Segment>
        );
      })}
    </Segmented>
  );
}
