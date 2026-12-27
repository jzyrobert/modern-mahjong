import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { nameForSeat, useGame } from '../../state/game';
import { COLORS } from '../colors';
import { useReducedMotion } from '../tutorial/useReducedMotion';

const TOAST_DURATION_MS = 2_200;
/** Glass theme holds a beat longer — the card is the only cue that a claim happened. */
const GLASS_TOAST_DURATION_MS = 2_800;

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
export type ClaimToastTheme = 'paper' | 'glass';

interface ClaimAnnouncementToastProps {
  /** `glass` is the dark translucent card the Three.js HUD uses. */
  theme?: ClaimToastTheme;
  /** Distance from the shell's top edge, px (default 56). */
  top?: number;
  /**
   * Reports the toast mounting / leaving, so a host can clear the slot
   * it lands in (the 3D shell's portrait seat strip on short phones).
   */
  onVisibleChange?: ((visible: boolean) => void) | undefined;
  /**
   * Glass only: an opaque card. Phone portrait parks the toast on the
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

const THEMES = {
  paper: {
    bg: COLORS.paperHi,
    border: COLORS.gold,
    borderWidth: 2,
    glyph: COLORS.red,
    label: COLORS.ink3,
    text: COLORS.ink,
    solidBg: COLORS.paperHi,
    shadow: '0px 6px 16px rgba(0,0,0,0.28)',
  },
  glass: {
    bg: 'rgba(14,20,17,0.97)',
    solidBg: 'rgb(14,20,17)',
    border: 'rgba(216,168,90,0.7)',
    borderWidth: 1,
    glyph: '#d8a85a',
    // 0.78 alpha (not the HUD's 0.62 secondary tone): the toast can sit in
    // the portrait seat-strip slot over the warm glow, where the lighter
    // backdrop pulled the 11 px kind label to 3.9:1 (round-7).
    label: 'rgba(255,255,255,0.78)',
    text: 'rgba(255,255,255,0.96)',
    shadow:
      '0px 0px 0px 3px rgba(216,168,90,0.16), 0px 0px 32px rgba(216,168,90,0.28), 0px 12px 40px rgba(0,0,0,0.45)',
  },
} as const;

function stopAnim(anim: Animated.CompositeAnimation | null) {
  if (typeof anim?.stop === 'function') anim.stop();
}

export function ClaimAnnouncementToast({
  theme = 'paper',
  top = 56,
  onVisibleChange,
  solid = false,
  compact = false,
  insetLeft = 0,
  insetRight = 0,
}: ClaimAnnouncementToastProps) {
  const { m, locale, claims } = useI18n();
  const reducedMotion = useReducedMotion();
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const pal = THEMES[theme];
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
    dismissHandle.current = setTimeout(
      () => {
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
      },
      theme === 'glass' ? GLASS_TOAST_DURATION_MS : TOAST_DURATION_MS,
    );
    return () => {
      if (dismissHandle.current !== null) clearTimeout(dismissHandle.current);
      stopAnim(fadeAnim.current);
      fadeAnim.current = null;
    };
  }, [announcement, opacity, theme]);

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
          backgroundColor: solid ? pal.solidBg : pal.bg,
          borderColor: pal.border,
          borderWidth: pal.borderWidth,
          borderRadius: theme === 'glass' ? (compact ? 14 : 18) : 14,
          // Glass: 7 + 32 + 7 (+ border) ≈ 48 px — the chrome row's height,
          // so the landscape toast slot never runs onto the far wall.
          paddingVertical: theme === 'glass' ? (compact ? 5 : 7) : 10,
          paddingHorizontal: theme === 'glass' ? (compact ? 12 : 20) : 16,
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme === 'glass' ? (compact ? 8 : 14) : 10,
          boxShadow: pal.shadow,
        }}
      >
        <Text
          testID="claim-toast-glyph"
          style={{
            fontFamily: 'Noto Serif TC',
            fontSize: theme === 'glass' ? (compact ? 24 : 30) : 22,
            fontWeight: '800',
            color: pal.glyph,
            lineHeight: theme === 'glass' ? (compact ? 26 : 32) : 26,
          }}
        >
          {label.glyph}
        </Text>
        <View style={{ flexDirection: 'column' }}>
          {locale === 'en' ? (
            <Text
              style={{
                fontSize: theme === 'glass' ? (compact ? 10 : 12) : 11,
                fontWeight: '900',
                color: theme === 'glass' ? pal.glyph : pal.label,
                letterSpacing: theme === 'glass' ? (compact ? 1.6 : 2.2) : 0.6,
              }}
            >
              {label.label.toUpperCase()}
            </Text>
          ) : null}
          <Text
            style={{
              fontSize: theme === 'glass' ? (compact ? 13 : 15) : 13,
              fontWeight: '800',
              color: pal.text,
            }}
          >
            {m.calledClaim(seatName)}
          </Text>
        </View>
      </Animated.View>
    </View>
  );
}
