import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { nameForSeat, useGame } from '../../state/game';
import { MENU } from '../menu/theme';
import { useChineseFont } from '../tableMarks';
import { useReducedMotion } from '../tutorial/useReducedMotion';
import { GLASS_SHEET } from './sheetTheme';

/** Hold time before auto-dismiss — the card is the only cue that a claim happened. */
const TOAST_DURATION_MS = 2_800;

/**
 * Center-top toast that flashes when an opponent (or the user) lands
 * a chi / peng / gang on the live discard. Today the only on-screen
 * cue was a meld silently appearing in the seat's exposed row and a
 * GameLog entry the user has to open the menu to see — easy to miss
 * on mobile where the meld strips are compressed.
 *
 * Sourced off `useGame.claimAnnouncement`: the seq counter dedupes
 * back-to-back announcements (rare but possible during a fast bot
 * round), the seat + kind tell us who claimed what. The seat name
 * is read from `useGame.lobby` so the toast reads "Lin called Peng"
 * rather than "Seat 2 called Peng".
 *
 * Auto-dismisses after `TOAST_DURATION_MS`. Pinned to the top of the
 * felt with absolute positioning so it floats over the table without
 * re-flowing the layout (any open `ClaimBar` / `ClaimMissedToast` is
 * still in flight when this fires).
 */
interface ClaimAnnouncementToastProps {
  /** Distance from the shell's top edge, px (default 56). */
  top?: number;
  /**
   * Reports the toast mounting / leaving, so a host can clear the slot
   * it lands in (the 3D shell's portrait seat strip on short phones).
   */
  onVisibleChange?: ((visible: boolean) => void) | undefined;
  /**
   * Uses an opaque card. Phone portrait parks the toast on the
   * seat-strip row over the far seat's badge, and even a 3 % translucency
   * lets that badge's avatar and name ghost through the glyph.
   */
  solid?: boolean;
  /** Narrow-phone (`<= 380px`) strip-toast mode with tighter horizontal padding. */
  compact?: boolean;
  /** Optional left inset (px) to keep the toast clear of left-side wind discs. */
  insetLeft?: number;
  /** Optional right inset (px) to keep the toast clear of right-side wind discs. */
  insetRight?: number;
}

const TOAST_GLASS = {
  bg: 'rgba(14,27,23,0.97)',
  solidBg: MENU.voidMid,
  border: 'rgba(216,168,90,0.7)',
  glyph: GLASS_SHEET.gold,
  text: 'rgba(255,255,255,0.96)',
  shadow:
    '0px 0px 0px 3px rgba(216,168,90,0.16), 0px 0px 32px rgba(216,168,90,0.28), 0px 12px 40px rgba(0,0,0,0.45)',
} as const;

function stopAnim(anim: Animated.CompositeAnimation | null) {
  if (typeof anim?.stop === 'function') anim.stop();
}

export function ClaimAnnouncementToast({
  top = 56,
  onVisibleChange,
  solid = false,
  compact = false,
  insetLeft = 0,
  insetRight = 0,
}: ClaimAnnouncementToastProps) {
  const { m, locale, claims } = useI18n();
  const chineseFont = useChineseFont();
  const reducedMotion = useReducedMotion();
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const announcement = useGame((s) => s.claimAnnouncement);
  const lobby = useGame((s) => s.lobby);
  const youSeat = useGame((s) => s.you);
  const [visible, setVisible] = useState(false);
  const [pinned, setPinned] = useState<typeof announcement>(null);
  const opacity = useRef(new Animated.Value(0)).current;
  const dismissHandle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fadeAnim = useRef<Animated.CompositeAnimation | null>(null);
  const dismissing = useRef(false);
  // Seed from the current announcement seq so a remount after a claim
  // has already fired doesn't re-flash the same toast on the next
  // store notification. With a hard-coded `0` seed, any non-null
  // `claimAnnouncement` (i.e. a peng that already happened earlier in
  // the hand) would re-fire the moment React mounted this component
  // again — the symptom users saw was the PENG toast popping back up
  // on every subsequent move once one claim had landed. Mirrors the
  // `ClaimMissedToast.lastSeq` pattern in the sibling file.
  const lastSeq = useRef(announcement?.seq ?? 0);

  useEffect(() => {
    if (!announcement) return;
    if (announcement.seq === lastSeq.current) return;
    lastSeq.current = announcement.seq;
    // Pin the current announcement so the toast keeps the right text
    // even after the store updates (re-pinning on every flash is what
    // makes consecutive claims overwrite cleanly).
    dismissing.current = false;
    stopAnim(fadeAnim.current);
    setPinned(announcement);
    setVisible(true);
    if (reducedMotionRef.current) {
      fadeAnim.current = null;
      opacity.setValue(1);
    } else {
      const anim = Animated.timing(opacity, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
        easing: Easing.out(Easing.ease),
      });
      fadeAnim.current = anim;
      anim.start((result) => {
        if (result?.finished !== false && fadeAnim.current === anim) fadeAnim.current = null;
      });
    }
    if (dismissHandle.current !== null) clearTimeout(dismissHandle.current);
    dismissHandle.current = setTimeout(() => {
      dismissing.current = true;
      stopAnim(fadeAnim.current);
      if (reducedMotionRef.current) {
        fadeAnim.current = null;
        opacity.setValue(0);
        setVisible(false);
      } else {
        const anim = Animated.timing(opacity, {
          toValue: 0,
          duration: 220,
          useNativeDriver: true,
          easing: Easing.in(Easing.ease),
        });
        fadeAnim.current = anim;
        anim.start((result) => {
          const isCurrent = fadeAnim.current === anim;
          if (isCurrent) fadeAnim.current = null;
          if (isCurrent && result?.finished !== false) setVisible(false);
        });
      }
    }, TOAST_DURATION_MS);
    return () => {
      if (dismissHandle.current !== null) clearTimeout(dismissHandle.current);
      stopAnim(fadeAnim.current);
      fadeAnim.current = null;
    };
  }, [announcement, opacity]);

  useEffect(() => {
    if (!reducedMotion || !visible || !fadeAnim.current) return;
    stopAnim(fadeAnim.current);
    fadeAnim.current = null;
    if (dismissing.current) {
      opacity.setValue(0);
      setVisible(false);
    } else {
      opacity.setValue(1);
    }
  }, [reducedMotion, visible, opacity]);

  useEffect(() => {
    onVisibleChange?.(visible);
  }, [visible, onVisibleChange]);

  if (!visible || !pinned) return null;
  const seatName = youSeat === pinned.seat ? m.you : nameForSeat(lobby, pinned.seat, m.seat);
  const label = claims[pinned.kind];
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top,
        left: insetLeft,
        right: insetRight,
        alignItems: 'center',
        zIndex: 60,
      }}
    >
      <Animated.View
        style={{
          opacity,
          backgroundColor: solid ? TOAST_GLASS.solidBg : TOAST_GLASS.bg,
          borderColor: TOAST_GLASS.border,
          borderWidth: 1,
          borderRadius: compact ? 14 : 18,
          // 7 + 32 + 7 (+ border) ≈ 48 px — the chrome row's height,
          // so the landscape toast slot never runs onto the far wall.
          paddingVertical: compact ? 5 : 7,
          paddingHorizontal: compact ? 12 : 20,
          flexDirection: 'row',
          alignItems: 'center',
          gap: compact ? 8 : 14,
          boxShadow: TOAST_GLASS.shadow,
        }}
      >
        {chineseFont || locale !== 'en' ? (
          <Text
            testID="claim-toast-glyph"
            style={{
              fontFamily: 'Noto Serif TC',
              fontSize: compact ? 24 : 30,
              fontWeight: '800',
              color: TOAST_GLASS.glyph,
              lineHeight: compact ? 26 : 32,
            }}
          >
            {label.glyph}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'column' }}>
          {locale === 'en' ? (
            <Text
              style={{
                fontSize: compact ? 10 : 12,
                fontWeight: '900',
                color: TOAST_GLASS.glyph,
                letterSpacing: compact ? 1.6 : 2.2,
              }}
            >
              {label.label.toUpperCase()}
            </Text>
          ) : null}
          <Text
            style={{
              fontSize: compact ? 13 : 15,
              fontWeight: '800',
              color: TOAST_GLASS.text,
            }}
          >
            {m.calledClaim(seatName)}
          </Text>
        </View>
      </Animated.View>
    </View>
  );
}
