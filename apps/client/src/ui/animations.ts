import { useCallback, useEffect, useRef, useState } from 'react';
import * as RN from 'react-native';
import { Animated, Easing, Platform } from 'react-native';
import { useReducedMotion } from './tutorial/useReducedMotion';

function getAppState(): typeof RN.AppState | undefined {
  try {
    return Object.hasOwn(RN, 'AppState') ? RN.AppState : undefined;
  } catch {
    return undefined;
  }
}

function isPageVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

function isAppActive(): boolean {
  const appState = getAppState();
  return !appState || appState.currentState === undefined || appState.currentState === 'active';
}

function isForegroundActive(): boolean {
  return isPageVisible() && isAppActive();
}

/**
 * Pulse tempos by purpose. A flat 700 ms across every loop reads as
 * "the UI is alive" but doesn't signal what kind of attention each
 * cue wants. Three tiers:
 *
 *   - `urgent` (450 ms): "act now" cues — the wall next-draw halo
 *     and the in-hand draw-cue ghost slot. Sharper rhythm pushes
 *     the user toward action.
 *   - `state` (700 ms, default): ambient "this is happening"
 *     indicators — active-turn pulse on player badges and opponent
 *     hand strips. Acknowledges without demanding.
 *   - `ambient` (1100 ms): slow advisory or celebratory cues —
 *     discard-hint halo on a recommended tile, win-emblem rock.
 *     Felt rather than read.
 */
export const PULSE_TEMPO = {
  urgent: 450,
  state: 700,
  ambient: 1100,
} as const;

interface UsePulseOptions {
  /**
   * When false, the pulse stops and the value snaps back to 0.
   * Defaults to true (always-on pulse — used by transient overlays
   * like the wall halo, the draw-cue
   * ghost slot). Set this for conditional pulses keyed on state
   * (e.g. `isActive` for the active-turn glow on PlayerBadge /
   * OppHandStrip, `recommended` for the discard-hint halo on
   * HandTile).
   */
  enabled?: boolean;
  /**
   * Half-period of the pulse in ms — the time spent fading from 0
   * to 1 (or 1 to 0). Total cycle is `2 * durationMs`. Defaults to
   * 700 ms which is what the active-turn pulses use; the
   * win-celebration emblem and the discard-hint halo nudge it up
   * to 800 ms for a slightly slower / softer cadence.
   */
  durationMs?: number;
  /**
   * On web, pulse this many times and then rest halfway, for a cue that stays up
   * as long as the player thinks: there every frame of a pulse costs battery. It
   * pulses again when it is mounted or enabled anew, or this changes. Native
   * loops as ever.
   */
  settleAfter?: number | undefined;
}

/**
 * Looping 0 → 1 → 0 pulse driven on the native thread. Five UI
 * surfaces (the wall next-draw halo, the hand draw-cue ghost slot,
 * the discard-hint tile halo on HandTile, the active-turn pulse on PlayerBadge, and the same
 * active-turn pulse on OppHandStrip) all shared an identical
 * `Animated.loop(Animated.sequence([up, down]))` block with
 * `Easing.inOut(Easing.ease)` and `useNativeDriver: true`. This
 * hook factors out the boilerplate.
 *
 * Returns a stable `Animated.Value` callers can `interpolate()` for
 * scale, opacity, rotate — same pattern they were using before
 * extraction. Cleanup stops the loop on unmount or when `enabled`
 * flips to false; `enabled: false` also resets the value to 0 so
 * the next "on" cycle starts from the same zero state.
 *
 * With reduced motion the value rests at 0.5 instead of looping: some
 * callers fade out at 0 and others at 1, and halfway every cue shows.
 */
export function usePulse({ enabled = true, durationMs = 700, settleAfter }: UsePulseOptions = {}) {
  const reducedMotion = useReducedMotion();
  const value = useRef(new Animated.Value(0)).current;
  const [foreground, setForeground] = useState<boolean>(isForegroundActive);

  useEffect(() => {
    const sync = () => setForeground(isForegroundActive());
    sync();
    const cleanups: (() => void)[] = [];
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', sync);
      cleanups.push(() => document.removeEventListener('visibilitychange', sync));
    }
    const appState = getAppState();
    if (appState && typeof appState.addEventListener === 'function') {
      const sub = appState.addEventListener('change', sync);
      if (sub && typeof sub.remove === 'function') {
        cleanups.push(() => sub.remove());
      }
    }
    return () => {
      for (const fn of cleanups) fn();
    };
  }, []);

  useEffect(() => {
    if (!enabled || reducedMotion || !foreground) {
      value.stopAnimation();
      value.setValue(enabled && reducedMotion ? 0.5 : 0);
      return;
    }
    const pulses = Platform.OS === 'web' ? settleAfter : undefined;
    const steps = Array.from({ length: pulses ?? 1 }, () => [1, 0]).flat();
    if (pulses) steps[steps.length - 1] = 0.5;
    const loop = Animated.loop(
      Animated.sequence(
        steps.map((toValue) =>
          Animated.timing(value, {
            toValue,
            duration: durationMs,
            useNativeDriver: true,
            easing: Easing.inOut(Easing.ease),
          }),
        ),
      ),
      { iterations: pulses ? 1 : -1 },
    );
    loop.start();
    return () => loop.stop();
  }, [enabled, reducedMotion, foreground, durationMs, settleAfter, value]);
  return value;
}

interface UseFadeInOutOptions {
  /**
   * When `visible` flips from false to true the hook fades in to
   * opacity 1 (or snaps under reduced motion). The
   * fade-out is intentionally a manual call (`fadeOut(callback)`)
   * because the typical caller pattern interleaves the fade-out
   * with a `setDismissed(true)` flag whose timing it controls
   * directly.
   */
  visible: boolean;
  /** Fade duration when animations are on. Defaults to 250 ms. */
  durationMs?: number;
}

/**
 * Fade-in on visibility, manual fade-out for dismissal.
 *
 * Timed overlays share a fade and a manual dismissal path. Reduced
 * motion skips the transition without changing dismissal behavior.
 *
 * Caller still owns the `dismissed` state + the auto-dismiss
 * `setTimeout` because the lifecycle (fade-in then wait then
 * fade-out then unmount) needs the caller's setState to land
 * after the animation completes.
 */
export function useFadeInOut({ visible, durationMs = 250 }: UseFadeInOutOptions) {
  const reducedMotion = useReducedMotion();
  const fade = useRef(new Animated.Value(0)).current;
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!visible) return;
    if (reducedMotion) {
      fade.setValue(1);
    } else {
      Animated.timing(fade, { toValue: 1, duration: durationMs, useNativeDriver: true }).start();
    }
  }, [visible, reducedMotion, durationMs, fade]);

  const fadeOut = useCallback(
    (onComplete?: () => void) => {
      if (reducedMotion) {
        fade.setValue(0);
        onComplete?.();
      } else {
        Animated.timing(fade, {
          toValue: 0,
          duration: durationMs,
          useNativeDriver: true,
        }).start((result) => {
          if (result?.finished !== false && mountedRef.current) onComplete?.();
        });
      }
    },
    [reducedMotion, durationMs, fade],
  );

  return { fade, fadeOut };
}
