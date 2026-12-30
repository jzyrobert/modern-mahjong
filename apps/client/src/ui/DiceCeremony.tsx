import { SEATS, type Seat, seatWindFor } from '@mahjong/game-logic';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Animated, Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '../i18n';
import { safeStorage } from '../safeStorage';
import { nameForSeat, useGame } from '../state/game';
import { LESSONS, useActiveTutorialStep, useTutorial } from '../state/tutorial';
import {
  portraitDiceBandShort,
  portraitDiceLessonTop,
  portraitHeldHandTop,
  portraitStripBottom,
} from '../three/entry';
import { useRenderer } from '../three/renderer';
import { useFadeInOut } from './animations';
import { glass, MENU, webStyle } from './menu/theme';
import { ShufflePill, useShuffle } from './ShuffleOverlay';
import { useTableMarks } from './tableMarks';
import { DISMISS_MS } from './timing';
import { IGNORE_TUTORIAL_CHROME } from './tutorial/chromeRects';
import { useTargetRegistry } from './tutorial/TargetRegistry';
import { useReducedMotion } from './tutorial/useReducedMotion';

const PIPS: Record<number, [number, number][]> = {
  1: [[2, 2]],
  2: [
    [1, 1],
    [3, 3],
  ],
  3: [
    [1, 1],
    [2, 2],
    [3, 3],
  ],
  4: [
    [1, 1],
    [1, 3],
    [3, 1],
    [3, 3],
  ],
  5: [
    [1, 1],
    [1, 3],
    [2, 2],
    [3, 1],
    [3, 3],
  ],
  6: [
    [1, 1],
    [1, 3],
    [2, 1],
    [2, 3],
    [3, 1],
    [3, 3],
  ],
};

/** Physical ivory dice art tokens (preserved across all web surfaces). */
const DICE_ART = {
  scrim: 'rgba(6,10,8,0.56)',
  ivory: '#f4ecd8',
  ivorySide: '#c8b78f',
  pipInk: '#2a2418',
  pipRed: '#b14d3a',
  font: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
} as const;

// Persist the most recently dismissed `state.seed` so a page reload
// (in solo, online, or LAN) honours the user's dismissal instead of
// re-popping the overlay. New hands generate fresh seeds via
// `randomSeed()`, so a different seed on the next match still
// triggers the ceremony — only the exact seed the user dismissed is
// suppressed.
const DISMISSED_STORAGE_KEY = 'mj.dismissedDiceSeed.v1';

declare global {
  // eslint-disable-next-line no-var
  var __MAHJONG_TEST_HOLD_DICE__: boolean | undefined;
}

function readDismissedSeed(): number | null {
  const raw = safeStorage.getItem(DISMISSED_STORAGE_KEY);
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function writeDismissedSeed(seed: number): void {
  safeStorage.setItem(DISMISSED_STORAGE_KEY, String(seed));
}

/**
 * Opening-rolls overlay. Triggered by a fresh
 * `state.openingRolls`. Auto-dismisses after `DISMISS_MS`; tap anywhere
 * on the backdrop to dismiss early. Animations are RN core `Animated`
 * (no reanimated) so it works in Expo Go.
 */
export function DiceCeremony() {
  const shuffle = useShuffle();
  const seed = useGame((s) => s.state?.seed);
  const { m } = useI18n();
  const marks = useTableMarks();
  const rolls = useGame((s) => s.state?.openingRolls);
  const dealer = useGame((s) => s.state?.dealer);
  const lobby = useGame((s) => s.lobby);
  const is3D = useRenderer() === '3d';
  // Wide (landscape phone, desktop): the four seats sit in one row so the
  // panel never wraps into a 2×2 block that would cover the chrome; short
  // (landscape phone): a compact card — 40 px dice with the total inline
  // beside the pair, one-line names, the dealer line and dismiss hint on
  // one row — ≤ 150 px tall, clear of both chrome and hand rows.
  const { width: vw, height: vh } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const activeStep = useActiveTutorialStep();
  const tutorialTargetsDice = activeStep?.step.targetId === 'dice-ceremony';
  const landscapePhone = vw > vh && vh < 600;
  const wide = vw >= 700 || (landscapePhone && vw >= 528);
  // Phone portrait over the 3D table: centre the card in the band between
  // the seat strip and the held hand so it clears both.
  const handTop = is3D && portraitHeldHandTop ? portraitHeldHandTop(vw, vh) : null;
  const stripBottom = is3D && portraitStripBottom ? portraitStripBottom(vw, vh) : null;
  const bandShort =
    is3D && portraitDiceBandShort ? portraitDiceBandShort(vw, vh, insets.top) === true : false;
  const compactLesson = tutorialTargetsDice && !is3D && vw <= vh && vw < 700;
  const short = vh < 600 || vw < 344 || bandShort || (compactLesson && vh < 760);
  // Two columns at 320 px, four on a short landscape phone. Budget
  // for the gutter, card padding, border and gaps before sizing a pair.
  const seatGap = short ? (vw < 700 ? 8 : 12) : 22;
  const columns = wide ? 4 : 2;
  const seatWidth = short
    ? Math.min(132, Math.floor((vw - 40 - 26 - seatGap * (columns - 1)) / columns))
    : wide
      ? 126
      : 118;
  const dieSize = short ? Math.max(28, Math.min(40, Math.floor((seatWidth - 40) / 2))) : 48;
  // Short + wide enough (a 412 px phone, any landscape): the dealer line
  // and the dismiss hint share one row; a 360 px phone stacks them.
  const footerInline = short && vw >= 400;
  const scrimPadBottom = handTop !== null ? Math.max(20, vh - handTop + 12) : 20;
  const scrimPadTop = stripBottom !== null ? Math.max(20, stripBottom + insets.top + 8) : 20;
  // Key dismissal by `state.seed` rather than a boolean — JSON.parse
  // on every server delta produces a fresh `openingRolls` reference,
  // so a bare `dismissed` boolean reset by `useEffect([rolls])` would
  // retrigger the ceremony on every action. Lazy-init from
  // localStorage so reloads (solo / online / LAN) honour the
  // previous dismissal.
  const [dismissedSeed, setDismissedSeed] = useState<number | null>(() => readDismissedSeed());
  // Suppress the ceremony for any tutorial that doesn't opt into
  // it via `lesson.showOpeningRolls`. Most lessons render a
  // welcome caption immediately on entry; without this gate the
  // dice modal would stack underneath the caption and read as
  // visual noise. The basics lesson opts in (it introduces the
  // dice as part of the core flow), the rest don't.
  const tutorialActive = useTutorial((s) => s.active);
  const tutorialLessonId = tutorialActive?.lessonId ?? null;
  const tutorialAllowsDice =
    !tutorialActive || (LESSONS[tutorialActive.lessonId]?.showOpeningRolls ?? false);
  // Tutorial-scoped dismissal. Tutorials run on fixed seeds and don't
  // write to `localStorage`-backed `dismissedSeed` (a pin there would
  // bleed into unrelated non-tutorial matches with the same RNG roll).
  // Instead, the tutorial store carries a `dismissedTutorialSeed`
  // pin that:
  //   - is set when the user dismisses the modal during a lesson
  //     (so the modal stays closed for the rest of that lesson AND
  //      across the lesson-end → completion-prompt → leave dance,
  //      where `tutorialLessonId` has already gone null but the same
  //      seed would otherwise re-pop the modal on the empty board);
  //   - is cleared synchronously by `begin()` (so a replay re-pops
  //     the modal — the clear has to land before any DiceCeremony
  //     render to beat the open predicate, which is why this lives
  //     in the zustand store and not in component state cleared by
  //     a useEffect).
  const dismissedTutorialSeed = useTutorial((s) => s.dismissedTutorialSeed);
  const setDismissedTutorialSeed = useTutorial((s) => s.setDismissedTutorialSeed);
  const open =
    !!rolls &&
    seed !== undefined &&
    tutorialAllowsDice &&
    seed !== dismissedSeed &&
    seed !== dismissedTutorialSeed;
  // Under reduced motion `useFadeInOut` snaps the overlay in / out
  // instead of fading. The dismiss timer is unchanged so on-screen duration is
  // the same either way.
  const { fade, fadeOut } = useFadeInOut({ visible: open });
  // Seed whose dismissal is fading out: the panel is tagged so the
  // tutorial's chrome scan ignores it while it goes (see `IGNORE_ATTR`).
  const [dismissingSeed, setDismissingSeed] = useState<number | null>(null);

  // Fade out then commit the dismissal. In a tutorial session the
  // dismissal pins `dismissedTutorialSeed` in the tutorial store
  // (cleared synchronously on the next `begin()`); outside tutorials
  // it persists to localStorage so a reload (solo / online / LAN)
  // honours it. Shared between the auto-dismiss timer and the
  // tap-to-dismiss handler.
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearDismissTimer = useCallback(() => {
    if (dismissTimerRef.current !== null) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
  }, []);

  const dismiss = useCallback(
    (s: number) => {
      clearDismissTimer();
      setDismissingSeed(s);
      fadeOut(() => {
        if (tutorialLessonId) {
          setDismissedTutorialSeed(s);
        } else {
          setDismissedSeed(s);
          writeDismissedSeed(s);
        }
      });
    },
    [clearDismissTimer, fadeOut, tutorialLessonId, setDismissedTutorialSeed],
  );

  // While a lesson step targets the dice ceremony, suspend the
  // auto-dismiss timer — the user is reading the tutorial caption
  // alongside the dice and shouldn't have the modal vanish out from
  // under them on the usual short timeout. Once the step advances
  // past the dice (`dice-ceremony` is no longer the active target)
  // we retire the modal so it doesn't stack with the next caption.
  // Short portrait phone + the lesson's dice step: the 3D shell parks the
  // held hand below the viewport and the lesson card docks under the dice
  // card on free scrim instead of on the tiles (round-6). The pair is
  // centred in the band under the strip — the slack splits above the dice
  // and below the caption, with the felt showing through both gaps — from
  // the card's measured height once it has laid out (round-7).
  const pinTop =
    tutorialTargetsDice && (bandShort || compactLesson || (landscapePhone && vh < 390));
  const [cardH, setCardH] = useState<number | null>(null);
  const lessonTop = !pinTop
    ? null
    : bandShort && portraitDiceLessonTop
      ? portraitDiceLessonTop(vw, vh, insets.top, cardH)
      : landscapePhone
        ? Math.max(12, Math.min(64, vh - 118 - (cardH ?? 144)))
        : Math.max(60, (vh - 292 - (cardH ?? (short ? 220 : 386))) / 2);
  useEffect(() => {
    if (!open || seed === undefined || tutorialTargetsDice) return;
    // Test seam: the screenshot verifier pins the modal open so the
    // opening-rolls state can be captured after the scene has settled.
    if (globalThis.__MAHJONG_TEST_HOLD_DICE__ === true) return;
    dismissTimerRef.current = setTimeout(() => {
      dismissTimerRef.current = null;
      dismiss(seed);
    }, DISMISS_MS);
    return clearDismissTimer;
  }, [open, seed, dismiss, tutorialTargetsDice, clearDismissTimer]);
  // Auto-retire the modal when a tutorial that surfaced it advances
  // past the dice step. Without this the dice card would linger
  // under the welcome caption on the next step.
  const wasTargetingRef = useRef(tutorialTargetsDice);
  useEffect(() => {
    if (wasTargetingRef.current && !tutorialTargetsDice && open && seed !== undefined) {
      dismiss(seed);
    }
    wasTargetingRef.current = tutorialTargetsDice;
  }, [tutorialTargetsDice, open, seed, dismiss]);

  // Register the dice card's screen rect with the tutorial target
  // registry so the basics dice step can halo it. Refreshed on
  // every layout pass — the modal animates in via `useFadeInOut`,
  // so the rect lands once the card mounts and stays stable until
  // dismiss.
  const registry = useTargetRegistry();
  const cardRef = useRef<{
    measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void;
  } | null>(null);
  useEffect(() => {
    return () => {
      registry.set('dice-ceremony', null);
    };
  }, [registry]);
  const visible = open && dealer !== undefined;
  // Web: register the rect synchronously in the commit that mounts the
  // card, so the coach-mark's spotlight hole opens on the modal's first
  // paint. The `onLayout` path below runs through RNW's ResizeObserver +
  // `setTimeout`, which a CPU-starved page (software GL, a low-end
  // phone) can hold for hundreds of ms — the user sat behind a blank
  // full-screen dim meanwhile. Native has no DOM and keeps `onLayout`.
  useLayoutEffect(() => {
    // Re-run when lessonTop shifts the card's y so dice-ceremony registers its final top before paint.
    void lessonTop;
    if (!visible) {
      registry.set('dice-ceremony', null);
      return;
    }
    if (Platform.OS !== 'web') return;
    const rootEl = registry.rootRef.current as unknown as {
      getBoundingClientRect?: () => { left: number; top: number };
    } | null;
    const el = cardRef.current as unknown as {
      getBoundingClientRect?: () => { left: number; top: number; width: number; height: number };
    } | null;
    if (!rootEl?.getBoundingClientRect || !el?.getBoundingClientRect) return;
    const r = rootEl.getBoundingClientRect();
    const t = el.getBoundingClientRect();
    if (t.width <= 0 || t.height <= 0) return;
    setCardH((prev) =>
      prev !== null && Math.abs(prev - t.height) < 1 ? prev : Math.round(t.height),
    );
    registry.set('dice-ceremony', {
      x: t.left - r.left,
      y: t.top - r.top,
      w: t.width,
      h: t.height,
    });
  }, [registry, visible, lessonTop]);
  if (!visible) {
    // After early dismissal the empty centre of the table stays clear of
    // seat labels and controls, including on the shortest phones.
    return shuffle ? (
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: scrimPadTop,
          bottom: scrimPadBottom,
          left: 0,
          right: 0,
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 90,
        }}
      >
        <ShufflePill fade={shuffle} />
      </View>
    ) : null;
  }
  const rolling = SEATS.filter((s) => rolls.dice[s]);
  const title = rolls.fullRoll ? m.openingRolls : m.dealerRolls;
  const labelFor = (seat: Seat) =>
    `${marks.wind[seatWindFor(dealer, seat)]} ${nameForSeat(lobby, seat, m.seat)}`;

  return (
    <Pressable
      onPress={() => {
        // While a tutorial step is highlighting the dice, the
        // overlay's scrim catches taps on the rest of the screen
        // and only the halo cutout reveals the dice card. A tap
        // there should advance the tutorial rather than dismiss
        // the modal out of sequence; ignore the press and let the
        // user drive the lesson via the caption's CTA instead.
        if (tutorialTargetsDice) return;
        dismiss(seed);
      }}
      testID="dice-ceremony"
      // `dataSet` is a react-native-web extension (renders `data-*`),
      // absent from Pressable's cross-platform prop types.
      {...(dismissingSeed === seed ? IGNORE_TUTORIAL_CHROME : null)}
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        alignItems: 'center',
        justifyContent: pinTop ? 'flex-start' : 'center',
        backgroundColor: DICE_ART.scrim,
        // Matches the `Modal` primitive's gutter so the dialog never
        // sits edge-to-edge on a portrait phone (a 320px iPhone SE
        // would otherwise clip the rounded corners).
        padding: 20,
        paddingTop: lessonTop ?? scrimPadTop,
        paddingBottom: scrimPadBottom,
        zIndex: 100,
      }}
    >
      <Animated.View
        ref={(node) => {
          cardRef.current = node as unknown as typeof cardRef.current;
        }}
        onLayout={() => {
          // Match `TutorialTarget`'s storage convention: measure both
          // the card and the registry root in window coords and store
          // the offset between them. The subtraction cancels the
          // negative root y Android Fabric reports for the activity
          // content frame under edge-to-edge, so the overlay paints
          // halos in a single consistent coord space.
          const rootNode = registry.rootRef.current as unknown as {
            measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void;
          } | null;
          if (!rootNode) return;
          rootNode.measureInWindow((rootX, rootY) => {
            cardRef.current?.measureInWindow((x, y, w, h) => {
              setCardH((prev) => (prev !== null && Math.abs(prev - h) < 1 ? prev : Math.round(h)));
              registry.set('dice-ceremony', {
                x: x - rootX,
                y: y - rootY,
                w,
                h,
              });
            });
          });
        }}
        testID="dice-ceremony-glass"
        {...(tutorialTargetsDice ? { dataSet: { tutorialTarget: 'dice-ceremony' } } : null)}
        style={{
          opacity: fade,
          ...glass({ radius: short ? 16 : 20 }),
          borderColor: MENU.goldEdge,
          padding: short ? 12 : 22,
          paddingTop: short ? 10 : 18,
          alignItems: 'center',
          width: '100%',
          // Four 126 px columns + gaps + padding on wide viewports;
          // 2×2 on portrait phones.
          maxWidth: wide ? (short ? 600 : 620) : 400,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            marginBottom: short ? 8 : 16,
            minHeight: rolls.fullRoll ? undefined : 26,
          }}
        >
          <Text
            style={{
              flexShrink: 1,
              textAlign: 'center',
              fontSize: 11,
              fontWeight: '700',
              letterSpacing: 2,
              textTransform: 'uppercase',
              color: MENU.text2,
              fontFamily: DICE_ART.font,
            }}
          >
            {title}
          </Text>
          {shuffle ? <ShufflePill fade={shuffle} inline /> : null}
        </View>
        <View
          style={{
            flexDirection: 'row',
            gap: seatGap,
            justifyContent: 'center',
            flexWrap: wide ? 'nowrap' : 'wrap',
          }}
        >
          {rolling.map((seat) => {
            const pair = rolls.dice[seat];
            if (!pair) return null;
            const isDealer = seat === dealer;
            return (
              <View
                key={seat}
                testID="dice-seat"
                style={{
                  alignItems: 'center',
                  gap: short ? 4 : 8,
                  // Fixed columns keep the dice rows aligned when one
                  // name wraps to two lines (compact: one line + the
                  // inline total needs the extra width).
                  width: seatWidth,
                }}
              >
                <View
                  style={{
                    minHeight: short ? 14 : 28,
                    justifyContent: 'flex-end',
                    alignItems: 'center',
                    alignSelf: 'stretch',
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '700',
                      letterSpacing: 0.4,
                      lineHeight: 14,
                      textAlign: 'center',
                      color: isDealer ? MENU.gold : MENU.text2,
                      fontFamily: DICE_ART.font,
                    }}
                    numberOfLines={short ? 1 : 2}
                  >
                    {labelFor(seat)}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <Die value={pair[0]} delay={0} size={dieSize} />
                  <Die value={pair[1]} delay={120} size={dieSize} />
                  {short ? (
                    // Compact: the total sits beside the pair instead of
                    // under it, saving a text row.
                    <Text
                      style={{
                        fontSize: 17,
                        fontWeight: '800',
                        color: MENU.gold,
                        fontFamily: DICE_ART.font,
                        letterSpacing: 0.5,
                        marginLeft: 2,
                        minWidth: 22,
                        textAlign: 'center',
                      }}
                    >
                      {pair[0] + pair[1]}
                    </Text>
                  ) : null}
                </View>
                {short ? null : (
                  <Text
                    style={{
                      fontSize: 18,
                      fontWeight: '800',
                      color: MENU.gold,
                      fontFamily: DICE_ART.font,
                      letterSpacing: 0.5,
                    }}
                  >
                    {pair[0] + pair[1]}
                  </Text>
                )}
              </View>
            );
          })}
        </View>
        <View
          style={{
            marginTop: short ? 8 : 18,
            paddingTop: short ? 6 : 12,
            borderTopWidth: 1,
            borderTopColor: MENU.hairline,
            alignSelf: 'stretch',
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: footerInline ? 'row' : 'column',
            flexWrap: 'nowrap',
            columnGap: 10,
            rowGap: short ? 4 : 6,
          }}
        >
          <Text
            numberOfLines={1}
            style={{ flexShrink: 1, fontSize: 13, color: MENU.text, fontFamily: DICE_ART.font }}
          >
            {m.dealer}{' '}
            <Text style={{ color: MENU.gold, fontWeight: '800' }}>{labelFor(dealer)}</Text>
          </Text>
          {!tutorialTargetsDice ? (
            <>
              {footerInline ? (
                <Text
                  style={{ fontSize: 11, lineHeight: 16, color: MENU.text2 }}
                  accessible={false}
                >
                  ·
                </Text>
              ) : null}
              <Text
                style={{
                  fontSize: 11,
                  lineHeight: short ? 16 : undefined,
                  color: MENU.text2,
                  fontFamily: DICE_ART.font,
                }}
              >
                {m.tapToDismiss}
              </Text>
            </>
          ) : null}
        </View>
      </Animated.View>
    </Pressable>
  );
}

function Die({
  value,
  delay,
  size: sizeOverride,
}: {
  value: number;
  delay: number;
  /** Die edge in px (48 default; short viewports pass 40). */
  size?: number | undefined;
}) {
  const reducedMotion = useReducedMotion();
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reducedMotion) {
      t.setValue(1);
      return;
    }
    Animated.sequence([
      Animated.delay(delay),
      Animated.spring(t, { toValue: 1, friction: 6, tension: 100, useNativeDriver: true }),
    ]).start();
  }, [delay, t, reducedMotion]);
  const scale = t.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] });
  const rotate = t.interpolate({ inputRange: [0, 1], outputRange: ['-90deg', '0deg'] });
  // Traditional mahjong dice: the 1 and the 4 are red, the rest ink.
  const pipColor = value === 1 || value === 4 ? DICE_ART.pipRed : DICE_ART.pipInk;
  const size = sizeOverride ?? 48;
  const pips = Array.from({ length: 9 }, (_, i) => {
    const row = Math.floor(i / 3) + 1;
    const col = (i % 3) + 1;
    const filled = (PIPS[value] ?? []).some(([r, c]) => r === row && c === col);
    const big = value === 1;
    return (
      <View
        // biome-ignore lint/suspicious/noArrayIndexKey: 3x3 grid is fixed
        key={i}
        style={{
          width: '33.33%',
          height: '33.33%',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {filled ? (
          <View
            style={{
              width: big ? 11 : 8,
              height: big ? 11 : 8,
              borderRadius: 6,
              backgroundColor: pipColor,
              boxShadow: 'inset 0px 1px 1px rgba(0,0,0,0.35)',
            }}
          />
        ) : null}
      </View>
    );
  });
  // Chunky ivory die — a darker side slab peeks out under the lit top face.
  return (
    <Animated.View
      style={{
        width: size,
        height: size + 5,
        opacity: t,
        transform: [{ scale }, { rotate }],
      }}
    >
      <View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 5,
          bottom: 0,
          borderRadius: 10,
          backgroundColor: DICE_ART.ivorySide,
          boxShadow: '0px 8px 18px rgba(0,0,0,0.5)',
        }}
      />
      <View
        style={{
          width: size,
          height: size,
          borderRadius: 10,
          backgroundColor: DICE_ART.ivory,
          padding: 6,
          flexDirection: 'row',
          flexWrap: 'wrap',
          boxShadow:
            'inset 0px 2px 0px rgba(255,255,255,0.75), inset 0px -3px 0px rgba(120,100,60,0.22), 0px 1px 0px rgba(0,0,0,0.25)',
          ...webStyle({
            backgroundImage: 'linear-gradient(160deg, #fbf5e7 0%, #efe4c9 100%)',
          }),
        }}
      >
        {pips}
      </View>
    </Animated.View>
  );
}
