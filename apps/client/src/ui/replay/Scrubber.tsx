import { type ReactNode, useCallback, useRef, useState } from 'react';
import { type LayoutChangeEvent, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../../i18n';
import { type PlaybackPov, usePlayback } from '../../replay/playback';
import { COLORS } from '../colors';
import { SEAT_WIND_GLYPH } from '../winds';
import type { ReplayChapter } from './chapters';
import { HEATMAP_COLORS } from './heatmapHelpers';
import { MistakeIcon } from './icons';
import { pressX, xToCursor } from './timeline';
import { type Decisions, useTimelineSlider } from './useDecisions';

/**
 * Scrubber: a strip of hands, the timeline, and the playback controls. Drives
 * the `usePlayback` context.
 *
 * Each hand on the strip shows the round-wind glyph, its number and a one-line
 * result (`Robert wins 5 faan` / `Drawn game` / `IN PROGRESS` / `Pending`), and
 * a tap goes to its first frame. The ticks on the timeline show how the
 * point-of-view seat played; the mistake buttons go from one to the next.
 */
export function Scrubber({
  compact = false,
  short = false,
  chapters,
  decisions,
}: {
  compact?: boolean;
  /** A phone on its side: every pixel of height comes off the table. */
  short?: boolean;
  chapters: readonly ReplayChapter[];
  decisions: Decisions;
}) {
  const { r } = useI18n();
  // At 320 px the last transport button would wrap by itself. Keep all
  // seven together and fit speed and POV on the next line.
  const { width } = useWindowDimensions();
  const target = short ? 32 : compact && width < 350 ? 36 : 40;
  const playback = usePlayback();
  const [trackWidth, setTrackWidth] = useState(0);
  const onTrackLayout = useCallback((e: LayoutChangeEvent) => {
    setTrackWidth(e.nativeEvent.layout.width);
  }, []);

  const trackRef = useRef<View | null>(null);
  const onTrackPress = useCallback(
    (e: { nativeEvent: unknown }) => {
      if (trackWidth <= 0 || playback.totalFrames <= 1) return;
      // RN-web's event has no `locationX`; measure against the track.
      const el = trackRef.current as unknown as { getBoundingClientRect?: () => DOMRect } | null;
      const left = el?.getBoundingClientRect ? el.getBoundingClientRect().left : null;
      const x = pressX(e.nativeEvent, left);
      if (x === null) return;
      playback.goto(xToCursor([], x, trackWidth, playback.totalFrames));
    },
    [trackWidth, playback],
  );

  const cursorRatio = playback.totalFrames > 1 ? playback.cursor / (playback.totalFrames - 1) : 0;
  const slider = useTimelineSlider(decisions.markers);

  return (
    <View
      style={{
        backgroundColor: 'rgba(255,255,255,0.94)',
        borderTopColor: COLORS.hairline,
        borderTopWidth: 1,
        paddingHorizontal: compact ? 12 : 16,
        paddingVertical: short ? 2 : compact ? 6 : 10,
        gap: short ? 3 : compact ? 5 : 8,
      }}
    >
      <ChapterStrip
        chapters={chapters}
        compact={compact}
        short={short}
        onSeek={(seq) => playback.goto(seq)}
      />

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Pressable
          ref={trackRef}
          onPress={onTrackPress}
          onLayout={onTrackLayout}
          {...slider}
          // The negative margin lets a finger use the gaps above and below too.
          style={{
            flex: 1,
            height: short ? 24 : 32,
            marginVertical: short ? -4 : compact ? -7 : -5,
            justifyContent: 'center',
          }}
        >
          <View
            testID="replay-heatmap-strip"
            aria-hidden
            style={{
              position: 'relative',
              height: 6,
              borderRadius: 3,
              backgroundColor: COLORS.creamLow,
            }}
          >
            {/* Filled bar up to cursor */}
            <View
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                bottom: 0,
                width: `${cursorRatio * 100}%`,
                backgroundColor: COLORS.red,
                borderRadius: 3,
              }}
            />
            {/* Decision heatmap ticks */}
            {decisions.markers.map((m) => (
              <View
                key={`${m.seq}-${m.visibleCursor}`}
                style={{
                  position: 'absolute',
                  left: `${m.ratio * 100}%`,
                  top: m.severity >= 2 ? -2 : 0,
                  width: m.severity >= 2 ? 5 : 3,
                  height: m.severity >= 2 ? 10 : 6,
                  marginLeft: m.severity >= 2 ? -2.5 : -1.5,
                  borderRadius: 2,
                  backgroundColor: HEATMAP_COLORS[m.severity],
                }}
              />
            ))}
            {/* Cursor knob */}
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: `${cursorRatio * 100}%`,
                top: -4,
                width: 14,
                height: 14,
                borderRadius: 7,
                transform: [{ translateX: -7 }],
                backgroundColor: COLORS.red,
                borderColor: 'white',
                borderWidth: 2,
              }}
            />
          </View>
        </Pressable>
        <Text
          style={{
            fontSize: compact ? 10 : 11,
            fontWeight: '700',
            color: COLORS.ink3,
            fontFamily: 'Courier',
          }}
        >
          {playback.cursor + 1}/{playback.totalFrames}
        </Text>
      </View>

      {/* Controls row */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: compact ? 4 : 6,
          flexWrap: 'wrap',
        }}
      >
        <ControlButton
          onPress={decisions.previousMistake}
          label={<MistakeIcon direction="previous" color={COLORS.red} />}
          hint={r.previousMistake}
          target={target}
        />
        <ControlButton
          onPress={playback.jumpPrevBookmark}
          label="⏮"
          hint={r.previousBookmark}
          target={target}
        />
        <ControlButton
          onPress={playback.cursor > 0 ? () => playback.step(-1) : undefined}
          label="◀"
          hint={r.stepBack}
          target={target}
        />
        <ControlButton
          onPress={playback.togglePlay}
          label={playback.isPlaying ? '⏸' : '▶'}
          hint={r.playPause(playback.isPlaying)}
          primary
          target={target}
        />
        <ControlButton
          onPress={playback.cursor < playback.totalFrames - 1 ? () => playback.step(1) : undefined}
          label="▶"
          hint={r.stepForward}
          target={target}
        />
        <ControlButton
          onPress={playback.jumpNextBookmark}
          label="⏭"
          hint={r.nextBookmark}
          target={target}
        />
        <ControlButton
          onPress={decisions.nextMistake}
          label={<MistakeIcon direction="next" color={COLORS.red} />}
          hint={r.nextMistake}
          target={target}
        />

        <SpeedPicker speed={playback.speed} onChange={playback.setSpeed} target={target} />
        <PovPicker pov={playback.pov} onChange={playback.setPov} target={target} />
      </View>
    </View>
  );
}

function ChapterStrip({
  chapters,
  compact,
  short,
  onSeek,
}: {
  chapters: readonly ReplayChapter[];
  compact: boolean;
  short: boolean;
  onSeek: (seq: number) => void;
}) {
  const { r } = useI18n();
  // On the very narrow compact layout, only the current chapter shows
  // its full label + result; the rest collapse to a wind-glyph cell so
  // the strip fits without wrapping.
  return (
    <View style={{ flexDirection: 'row', gap: 2 }}>
      {chapters.map((c) => {
        const showFull = !compact || c.current;
        return (
          <Pressable
            key={c.seq}
            onPress={() => onSeek(c.seq)}
            accessibilityRole="button"
            accessibilityLabel={r.chapter(c.index)}
            style={({ pressed }) => ({
              flex: Math.max(0.001, c.to - c.from) * (showFull && compact ? 3 : 1),
              minWidth: 0,
              paddingHorizontal: compact ? 6 : 8,
              minHeight: 32,
              paddingVertical: short ? 1 : compact ? 5 : 6,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: c.current
                ? COLORS.accentSalmonEdge
                : pressed
                  ? COLORS.creamPressed
                  : COLORS.hairline,
              backgroundColor: c.current
                ? COLORS.accentSalmonSwatch
                : c.pending
                  ? 'rgba(205,193,173,0.25)'
                  : COLORS.creamLow,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
            })}
          >
            <Text
              style={{
                fontFamily: 'Noto Serif TC',
                fontSize: compact ? 13 : 14,
                fontWeight: '700',
                color: c.current ? COLORS.red : COLORS.ink2,
                lineHeight: compact ? 14 : 16,
              }}
            >
              {c.wind}
            </Text>
            {showFull ? (
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  style={{
                    fontSize: compact ? 9 : 9,
                    fontWeight: '900',
                    letterSpacing: 0.5,
                    color: COLORS.ink,
                  }}
                  numberOfLines={1}
                >
                  {c.label}
                </Text>
                <Text
                  style={{
                    fontSize: compact ? 8 : 9,
                    fontWeight: '700',
                    color: COLORS.ink3,
                  }}
                  numberOfLines={1}
                >
                  {c.result}
                </Text>
              </View>
            ) : (
              <Text style={{ fontSize: 8, fontWeight: '800', color: COLORS.ink3 }}>{c.index}</Text>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

function ControlButton({
  label,
  hint,
  onPress,
  primary = false,
  target,
}: {
  label: ReactNode;
  hint: string;
  /** Undefined when there is nowhere to go: the button is then disabled. */
  onPress: (() => void) | undefined;
  primary?: boolean;
  /** Height, CSS px. */
  target: number;
}) {
  const disabled = !onPress;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={hint}
      disabled={disabled}
      style={({ pressed }) => ({
        width: primary ? target + 8 : target,
        height: target,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: disabled
          ? COLORS.creamLow
          : primary
            ? pressed
              ? COLORS.redHot
              : COLORS.red
            : pressed
              ? COLORS.creamPressed
              : 'white',
        borderColor: COLORS.hairline,
        borderWidth: 1,
        opacity: disabled ? 0.5 : 1,
      })}
    >
      {typeof label === 'string' ? (
        <Text
          style={{
            fontSize: primary ? 17 : 13,
            color: primary ? 'white' : COLORS.ink,
            fontWeight: '700',
          }}
        >
          {label}
        </Text>
      ) : (
        label
      )}
    </Pressable>
  );
}

/** One choice of a picker. 30 px is the narrowest that leaves both pickers on one phone row. */
const segment = (target: number) =>
  ({
    minWidth: Math.max(30, target - 8),
    height: target,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  }) as const;

const SPEEDS: ReadonlyArray<0.5 | 1 | 2 | 4> = [0.5, 1, 2, 4];

function SpeedPicker({
  speed,
  onChange,
  target,
}: {
  speed: 0.5 | 1 | 2 | 4;
  onChange: (rate: 0.5 | 1 | 2 | 4) => void;
  target: number;
}) {
  const { r } = useI18n();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={r.playbackSpeed}
      style={{
        flexDirection: 'row',
        backgroundColor: COLORS.creamLow,
        borderRadius: 6,
        borderColor: COLORS.hairline,
        borderWidth: 1,
      }}
    >
      {SPEEDS.map((s) => (
        <Pressable
          key={s}
          onPress={() => onChange(s)}
          accessibilityRole="radio"
          accessibilityState={{ checked: speed === s }}
          aria-checked={speed === s}
          accessibilityLabel={r.speed(s)}
          style={({ pressed }) => ({
            ...segment(target),
            borderRadius: 4,
            backgroundColor:
              speed === s
                ? COLORS.accentSalmonSwatch
                : pressed
                  ? COLORS.creamPressed
                  : 'transparent',
          })}
        >
          <Text
            style={{
              fontSize: 11,
              fontWeight: speed === s ? '900' : '700',
              color: speed === s ? COLORS.ink : COLORS.ink2,
              fontFamily: 'Courier',
            }}
          >
            {s}×
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const POVS: readonly PlaybackPov[] = ['all', 0, 1, 2, 3];

function PovPicker({
  pov,
  onChange,
  target,
}: {
  pov: PlaybackPov;
  onChange: (pov: PlaybackPov) => void;
  target: number;
}) {
  const { r } = useI18n();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={r.pointOfView}
      style={{
        flexDirection: 'row',
        backgroundColor: COLORS.creamLow,
        borderRadius: 6,
        borderColor: COLORS.hairline,
        borderWidth: 1,
      }}
    >
      {POVS.map((p) => (
        <Pressable
          key={String(p)}
          onPress={() => onChange(p)}
          accessibilityRole="radio"
          accessibilityState={{ checked: pov === p }}
          aria-checked={pov === p}
          accessibilityLabel={r.pov(p)}
          style={({ pressed }) => ({
            ...segment(target),
            borderRadius: 4,
            backgroundColor:
              pov === p ? COLORS.accentSalmonSwatch : pressed ? COLORS.creamPressed : 'transparent',
          })}
        >
          <Text
            style={{
              fontSize: 11,
              fontWeight: pov === p ? '900' : '700',
              color: pov === p ? COLORS.ink : COLORS.ink2,
              fontFamily: 'Noto Serif TC',
            }}
          >
            {p === 'all' ? r.povAll : SEAT_WIND_GLYPH[p]}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
