import type { GameState } from '@mahjong/game-logic';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { type LobbyState, useGame } from '../../state/game';
import { PULSE_TEMPO, usePulse } from '../animations';
import { MENU } from '../menu/theme';
import { TouchTarget } from '../TouchTarget';
import { WindMark } from '../tableMarks';
import { DISMISS_MS } from '../timing';
import { useReducedMotion } from '../tutorial/useReducedMotion';
import { MeldStrip } from './MeldStrip';
import { oppIdentity } from './oppIdentity';
import { type Position, SEAT_COLOR } from './seatColor';
import type { SeatPlacement } from './seatPlacement';

/**
 * Perimeter slots for the three opponent strips, ordered to match HK
 * mahjong playing order from the seat that plays immediately after
 * the user. The user always sits at `bottom`; play moves counter-
 * clockwise → right → top → left → back to user. Rendering the three
 * opponent rows in this order means the visual order matches the wind
 * sequence regardless of who the user is: e.g. North user sees
 * East / South / West top-to-bottom, South user sees West / North /
 * East. Shared with `PortraitShell` (vertical stack above the
 * shared discard pool) and `LandscapeShell` (equal-flex strips
 * alongside the ☰ menu) so both orientations stay in lockstep.
 */
export const OPP_PLAYING_ORDER: readonly Position[] = ['right', 'top', 'left'];

/** Pulses that call for a discard before the cue rests: 2.8 s of them. */
const TURN_PULSES = 2;
/** The dealer's first turn begins under the opening dice, so those come on top. */
const OPENING_PULSES = TURN_PULSES + Math.ceil(DISMISS_MS / (2 * PULSE_TEMPO.state));

function useTurnPulses(): number {
  return useGame((s) => (s.state?.discardOrder.length === 0 ? OPENING_PULSES : TURN_PULSES));
}

/**
 * Breathing gold halo painted over the user's hand row when it's their
 * turn. Direct port of OppHandStrip's `ActiveHalo` — same tempo
 * (`PULSE_TEMPO.state`), same GROWTH_PX-driven dual-axis scale so the
 * halo grows uniformly on long + short edges. The opponents already
 * surface the same active-turn cue; mirroring it on the user's own
 * hand closes the gap that left the player relying on a 8-px red dot
 * in the status pill to know they were on the clock.
 *
 * Used by both `PortraitShell` and `LandscapeShell` so it lives in
 * this shared module rather than in either orientation file.
 */
export function YourHandActiveHalo() {
  const t = usePulse({ durationMs: PULSE_TEMPO.state, settleAfter: useTurnPulses() });
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const GROWTH_PX = 4;
  const sx = size && size.w > 0 ? 1 + (GROWTH_PX * 2) / size.w : 1;
  const sy = size && size.h > 0 ? 1 + (GROWTH_PX * 2) / size.h : 1;
  const scaleX = t.interpolate({ inputRange: [0, 1], outputRange: [1, sx] });
  const scaleY = t.interpolate({ inputRange: [0, 1], outputRange: [1, sy] });
  const breathingOpacity = t.interpolate({ inputRange: [0, 1], outputRange: [0.25, 0.85] });
  // Fade in over the draw popup's full duration (`DrawTileOverlay`'s
  // rise + flip + hold + fly = ~1240 ms) so the halo ramps up
  // alongside the tile's journey from wall to hand instead of
  // popping in the instant `state.hasDrawn` flips. Multiplied with
  // the breathing opacity via `Animated.multiply` so the pulse keeps
  // ticking once the fade completes — both inputs run on the native
  // driver. Runs once per mount; the next turn rotates `myTurn`
  // false → true, which unmounts and re-mounts the halo and
  // re-triggers this fade. Kept as a local constant rather than
  // imported from `DrawTileOverlay` so this surface doesn't reach
  // into the overlay's internals — within ~50 ms of TOTAL_MS is
  // close enough; the halo's breathing pulse masks any tail mismatch.
  const reducedMotion = useReducedMotion();
  const fadeIn = useRef(new Animated.Value(reducedMotion ? 1 : 0)).current;
  useEffect(() => {
    if (reducedMotion) {
      fadeIn.stopAnimation();
      fadeIn.setValue(1);
      return;
    }
    const anim = Animated.timing(fadeIn, { toValue: 1, duration: 1200, useNativeDriver: true });
    anim.start();
    return () => {
      if (typeof anim?.stop === 'function') anim.stop();
    };
  }, [fadeIn, reducedMotion]);
  // Memoise so the Animated multiply node isn't re-created on every
  // render — both inputs are stable Animated refs/interpolations, so
  // the memo just avoids rebuilding the composite node each pulse
  // frame.
  const opacity = useMemo(
    () => Animated.multiply(fadeIn, breathingOpacity),
    [fadeIn, breathingOpacity],
  );
  return (
    <Animated.View
      pointerEvents="none"
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        if (width === 0) return; // under another screen
        setSize((prev) =>
          prev && prev.w === width && prev.h === height ? prev : { w: width, h: height },
        );
      }}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        borderRadius: 14,
        borderWidth: 2,
        borderColor: MENU.gold,
        opacity,
        transform: [{ scaleX }, { scaleY }],
      }}
    />
  );
}

/**
 * Solid gold-on-ink pill rendered next to ReadyHandBadge when it's
 * the user's turn — the declarative "YOUR TURN" label that the
 * 8-px red dot in the status pill currently has to carry alone. Copy
 * adapts to whether the user still needs to draw ("DRAW") vs. already
 * drew and now needs to discard ("DISCARD") so the player gets a
 * direct hint at what action is expected. Pulses on opacity to match
 * the hand-halo cadence so the badge and halo read as one cue.
 *
 * Used by both `PortraitShell` and `LandscapeShell` so it lives in
 * this shared module rather than in either orientation file.
 */
/** Fixed pill widths so the DRAW (16 chars) vs DISCARD (19 chars)
 *  variants render at the same size. Without this, swapping copy
 *  the instant the user draws their tile widened the badge by ~17
 *  px and re-centred the surrounding badge row.
 *
 *  Desktop default — wide enough for `YOUR TURN · DISCARD` at the
 *  10-px bold weight with 0.6 letter-spacing plus 8-px horiz padding
 *  + 1-px border each side. */
export const YOUR_TURN_BADGE_WIDTH = 160;
/** Compact width used on portrait phones where the badge has to
 *  share a row with the SortPicker. Wide enough that
 *  `YOUR TURN · DISCARD` fits on one line at fontSize 9; a 128-px
 *  variant wrapped to two rows once DISCARD landed. */
export const YOUR_TURN_BADGE_WIDTH_COMPACT = 152;
/** Heights match the SortPicker pill's outer height in each
 *  variant (default vs slim) so the YOUR TURN pill and the sort
 *  pill line up visually on the same row. Internal-only as of PR
 *  #409: LandscapeShell no longer reserves a slot keyed off this
 *  constant. Drop the `export` if no external reader returns; keep
 *  the const because `YourTurnBadge` below still reads it. */
const YOUR_TURN_BADGE_HEIGHT = 30;
const YOUR_TURN_BADGE_HEIGHT_COMPACT = 26;
/** The two-line badge fits the slot beside a sideways phone's hand. */
export const YOUR_TURN_BADGE_WIDTH_STACKED = 88;
const YOUR_TURN_BADGE_HEIGHT_STACKED = 38;

interface YourTurnBadgeProps {
  needsDraw: boolean;
  /** Shrinks the pill (smaller width + smaller font + shorter
   *  height) so it fits alongside the slim SortPicker on a 393-px
   *  portrait viewport without wrapping. */
  compact?: boolean;
  /** Puts the action on a second line. */
  stacked?: boolean;
  /** Makes the badge a second place to tap for the draw. */
  onDraw?: (() => void) | undefined;
  /** Another control stands right above, so taps there are not for the badge. */
  tight?: boolean;
}

/** Px under the badge that take its taps: the hand begins there. */
const BADGE_SLOP_BOTTOM = 4;

export function YourTurnBadge({
  needsDraw,
  compact = false,
  stacked = false,
  onDraw,
  tight = false,
}: YourTurnBadgeProps) {
  const { m } = useI18n();
  // To draw is urgent, and pulses until it is done. The discard may take a while.
  const pulses = useTurnPulses();
  const t = usePulse({
    durationMs: PULSE_TEMPO.state,
    settleAfter: needsDraw ? undefined : pulses,
  });
  const opacity = t.interpolate({ inputRange: [0, 1], outputRange: [0.78, 1] });
  const [width, height] = stacked
    ? [YOUR_TURN_BADGE_WIDTH_STACKED, YOUR_TURN_BADGE_HEIGHT_STACKED]
    : compact
      ? [YOUR_TURN_BADGE_WIDTH_COMPACT, YOUR_TURN_BADGE_HEIGHT_COMPACT]
      : [YOUR_TURN_BADGE_WIDTH, YOUR_TURN_BADGE_HEIGHT];
  const label = (needsDraw ? m.yourTurnDraw : m.yourTurnDiscard).toUpperCase();
  const fontSize = compact ? 9 : 10;
  // Compact variant rides the same row as the slim SortPicker in
  // PortraitShell — match its borderRadius (8 vs the old 10), drop
  // the gold drop-shadow, and tighten letter-spacing so both chips
  // read as siblings on the bottom action row rather than as a
  // hand-rolled pill next to a segmented control.
  return (
    <Animated.View
      style={{
        width,
        height,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        paddingHorizontal: compact ? 6 : 8,
        borderRadius: compact ? 8 : 10,
        backgroundColor: MENU.gold,
        borderColor: MENU.goldHi,
        borderWidth: 1,
        opacity,
        ...(compact ? null : { boxShadow: '0px 2px 8px rgba(216,168,90,0.35)' }),
      }}
    >
      <Text
        numberOfLines={stacked ? 2 : 1}
        style={{
          fontSize,
          lineHeight: 14,
          textAlign: 'center',
          fontWeight: '900',
          color: MENU.goldInk,
          letterSpacing: compact ? 0.4 : 0.6,
        }}
      >
        {stacked ? label.replace(' · ', '\n') : label}
      </Text>
      {needsDraw && onDraw ? (
        // The tile to draw is the button for the keyboard and for a screen
        // reader; to them the badge only tells the turn.
        <TouchTarget
          testID="turn-badge-draw"
          tabIndex={-1}
          slop={{
            top: tight ? 4 : Math.max(4, 44 - BADGE_SLOP_BOTTOM - height),
            bottom: BADGE_SLOP_BOTTOM,
            left: 8,
          }}
          onPress={onDraw}
          style={({ pressed }) => ({
            // Over the badge's border too.
            position: 'absolute',
            top: -1,
            right: -1,
            bottom: -1,
            left: -1,
            borderRadius: compact ? 8 : 10,
            backgroundColor: pressed ? 'rgba(36,30,20,0.22)' : 'transparent',
          })}
        >
          {null}
        </TouchTarget>
      ) : null}
    </Animated.View>
  );
}

interface DenseOppRowProps {
  placement: SeatPlacement;
  state: GameState;
  lobby: LobbyState | null;
  aboutToDraw: boolean;
  drawCountdown: number | null;
  turnCountdown: number | null;
  /** Two-line compact layout for `LandscapeShell`'s narrow 3-up top chrome
   *  row so names, bot labels, countdowns, and melds stay inside their slot
   *  beside the menu and fullscreen buttons at 568×320. */
  compact?: boolean;
}

/** Portrait stacks three 22 px rows. Landscape gives each seat a narrow
 * column with a second line for its bot skill and melds. Both need a
 * dark backing for small labels on the lighter felt skins. */
export function DenseOppRow({
  placement,
  state,
  lobby,
  aboutToDraw,
  drawCountdown,
  turnCountdown,
  compact = false,
}: DenseOppRowProps) {
  const { m } = useI18n();
  const { name, botKind, botLabel } = oppIdentity(lobby, placement.seat, m);
  const seatColor = SEAT_COLOR[placement.position];
  const isActive = state.turn === placement.seat && state.phase === 'turn';
  const meldsForSeat = state.melds[placement.seat];

  // A constant border width keeps the table still as turns change.
  const surface = {
    backgroundColor: isActive ? MENU.glassBg : MENU.glassQuiet,
    borderWidth: 1,
    borderColor: isActive ? MENU.gold : 'transparent',
    borderRadius: 8,
    boxShadow: isActive ? '0px 0px 10px rgba(216,168,90,0.22)' : 'none',
  };

  const timer =
    isActive && turnCountdown !== null
      ? m.shortSecondsLeft(turnCountdown)
      : !isActive && aboutToDraw && drawCountdown !== null
        ? m.drawingIn(drawCountdown)
        : null;
  // In landscape, use the entire second line for exposed sets. In
  // portrait, a single set fits alongside the seat and countdown.
  const separateMelds = compact || meldsForSeat.length > 1;
  const melds =
    meldsForSeat.length > 0 ? (
      <MeldStrip
        melds={meldsForSeat}
        tileWidth={compact ? 9 : 10}
        tileHeight={compact ? 13 : 15}
        showKindLabel={false}
        revealConcealed={state.phase === 'resolved'}
      />
    ) : null;
  const skill = botLabel ? (
    <Text
      numberOfLines={1}
      accessibilityLabel={botLabel}
      style={{
        fontSize: 10,
        fontWeight: '700',
        color: isActive ? MENU.goldHi : MENU.text2,
        flexShrink: 1,
        minWidth: 0,
      }}
    >
      {compact && melds && botKind ? m.botName[botKind] : botLabel}
    </Text>
  ) : null;
  return (
    <View
      testID="opponent-strip"
      style={{
        ...surface,
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: compact ? 38 : 22,
        minWidth: 0,
        gap: compact ? 5 : 8,
        paddingHorizontal: compact ? 5 : 6,
        paddingVertical: 2,
      }}
    >
      <View
        style={{ width: 3, alignSelf: 'stretch', borderRadius: 2, backgroundColor: seatColor }}
      />
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', gap: compact ? 4 : 8, minWidth: 0 }}
        >
          <Text
            style={{
              fontFamily: 'Noto Serif TC',
              fontSize: 11,
              fontWeight: '700',
              color: isActive ? MENU.goldHi : MENU.text,
            }}
          >
            <WindMark wind={placement.seatWind} />
          </Text>
          <Text
            numberOfLines={1}
            style={{
              fontSize: 12,
              fontWeight: '800',
              color: MENU.text,
              flexShrink: 1,
              minWidth: 0,
              width: botLabel && !compact ? 38 : undefined,
            }}
          >
            {name}
          </Text>
          {!compact || (melds && !timer) ? skill : null}
          <View style={{ flex: 1 }} />
          {timer ? (
            <Text numberOfLines={1} style={{ fontSize: 10, fontWeight: '900', color: MENU.goldHi }}>
              {timer}
            </Text>
          ) : null}
          {separateMelds ? null : melds}
        </View>
        {compact && !melds ? skill : null}
        {separateMelds ? melds : null}
      </View>
    </View>
  );
}
