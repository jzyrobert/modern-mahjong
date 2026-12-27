import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { useGame } from '../../state/game';
import { useReducedMotion } from '../tutorial/useReducedMotion';

const TOAST_DURATION_MS = 3_500;

const COLORS = {
  panel: 'rgba(58,51,40,0.92)',
  border: '#dc9f4f',
  text: '#fbf8f0',
};

/**
 * Brief toast that flashes when a claim attempt loses the race —
 * either a server `PHASE` error after the hard fallback fired, or
 * (future) a `claimsResolved` event that didn't crown the user.
 *
 * Sourced off `useGame.claimMissedSeq`: each increment shows the
 * toast, fades it out after `TOAST_DURATION_MS`, and we hold a
 * countdown ref so consecutive flashes restart the timer cleanly.
 *
 * Pinned to the top of the felt with absolute positioning so it
 * floats over the table without re-flowing the layout (the
 * `ClaimBar` is still in flight when this fires; we don't want to
 * push it down).
 */
interface ClaimMissedToastProps {
  /** `glass` is the dark translucent card the Three.js HUD uses. */
  theme?: 'paper' | 'glass';
  /** Distance from the shell's top edge, px (default 12). */
  top?: number;
  /** Reports the toast mounting / leaving (see `ClaimAnnouncementToast`). */
  onVisibleChange?: ((visible: boolean) => void) | undefined;
}

const GLASS = {
  panel: 'rgba(14,20,17,0.84)',
  border: 'rgba(216,168,90,0.55)',
  text: 'rgba(255,255,255,0.92)',
};

function stopAnim(anim: Animated.CompositeAnimation | null) {
  if (typeof anim?.stop === 'function') anim.stop();
}

export function ClaimMissedToast({
  theme = 'paper',
  top = 12,
  onVisibleChange,
}: ClaimMissedToastProps) {
  const { m } = useI18n();
  const reducedMotion = useReducedMotion();
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const pal = theme === 'glass' ? GLASS : COLORS;
  const seq = useGame((s) => s.claimMissedSeq);
  const [visible, setVisible] = useState(false);
  const opacity = useRef(new Animated.Value(0)).current;
  const dismissHandle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fadeAnim = useRef<Animated.CompositeAnimation | null>(null);
  const dismissing = useRef(false);
  const lastSeq = useRef(seq);

  useEffect(() => {
    if (seq === lastSeq.current) return;
    lastSeq.current = seq;
    dismissing.current = false;
    stopAnim(fadeAnim.current);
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
  }, [seq, opacity]);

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

  if (!visible) return null;
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top,
        left: 0,
        right: 0,
        alignItems: 'center',
        zIndex: 50,
      }}
    >
      <Animated.View
        style={{
          opacity,
          backgroundColor: pal.panel,
          borderColor: pal.border,
          borderWidth: 1,
          borderRadius: theme === 'glass' ? 16 : 10,
          paddingVertical: 8,
          paddingHorizontal: 14,
          boxShadow: '0px 4px 12px rgba(0,0,0,0.25)',
        }}
      >
        <Text style={{ color: pal.text, fontWeight: '700', fontSize: 13 }}>{m.claimMissed}</Text>
      </Animated.View>
    </View>
  );
}
