import { useEffect, useRef, useState } from 'react';
import { Animated, Text, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../i18n';
import { startShuffle } from '../sound';
import { useGame } from '../state/game';
import { useFadeInOut, usePulse } from './animations';
import { MENU } from './menu/palette';
import { useChineseFont } from './tableMarks';

const SHUFFLE_MS = 1700;

declare global {
  // eslint-disable-next-line no-var
  var __MAHJONG_TEST_SHUFFLE_MS__: number | undefined;
}

/**
 * How long the ceremony (and the store's `shuffling` flag) lasts. Test
 * seam: `__MAHJONG_TEST_SHUFFLE_MS__` stretches it so a screenshot on a
 * software rasteriser can land inside the window; the app runs 1.7 s.
 */
function shuffleMs(): number {
  const v = globalThis.__MAHJONG_TEST_SHUFFLE_MS__;
  return typeof v === 'number' && v > 0 ? v : SHUFFLE_MS;
}

/**
 * Run the between-hand animation and sound from one persistent owner.
 * Dismissing the dice or rotating the screen must not restart the deal.
 */
export function useShuffle() {
  const seed = useGame((s) => s.state?.seed);
  const phase = useGame((s) => s.state?.phase);
  const setShuffling = useGame((s) => s.setShuffling);
  const lastSeed = useRef<number | undefined>(undefined);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopSoundRef = useRef<(() => void) | null>(null);
  const inShuffleRef = useRef(false);
  const cycleRef = useRef(0);
  const [active, setActive] = useState(false);
  const { fade, fadeOut } = useFadeInOut({ visible: active, durationMs: 200 });
  const fadeOutRef = useRef(fadeOut);
  fadeOutRef.current = fadeOut;
  const setShufflingRef = useRef(setShuffling);
  setShufflingRef.current = setShuffling;

  const inPlay = seed !== undefined && phase !== 'waiting';

  // Tear down any active shuffle timer, audio slice, and in-flight
  // fade-out on unmount without keying the main lifecycle effect on
  // `phase` or `fadeOut`.
  useEffect(
    () => () => {
      cycleRef.current += 1;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (stopSoundRef.current !== null) {
        stopSoundRef.current();
        stopSoundRef.current = null;
      }
      if (inShuffleRef.current) {
        inShuffleRef.current = false;
        setShufflingRef.current(false);
      }
    },
    [],
  );

  useEffect(() => {
    const clearPending = () => {
      cycleRef.current += 1;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (stopSoundRef.current !== null) {
        // Fade the slice out early if cleared before its natural 2 s end
        // (e.g. user left mid-shuffle or a new seed superseded it).
        stopSoundRef.current();
        stopSoundRef.current = null;
      }
    };

    // Reset the cached seed in two cases so a "fresh" first hand
    // never trips the shuffle:
    //   - `seed === undefined`: state was cleared (user left a
    //     match). The overlay is mounted at the root layout so its
    //     ref otherwise persists across leave / rejoin.
    //   - `phase === 'waiting'`: lobby state. `emptyState`'s seed
    //     is 0; without this gate, the lobby seed → first
    //     `startHand` seed transition would always trigger a
    //     shuffle on hand one of every match.
    if (!inPlay) {
      clearPending();
      lastSeed.current = undefined;
      inShuffleRef.current = false;
      setActive(false);
      setShuffling(false);
      return;
    }
    if (lastSeed.current !== undefined && lastSeed.current !== seed) {
      clearPending();
      const cycle = cycleRef.current;
      inShuffleRef.current = true;
      setActive(true);
      setShuffling(true);
      stopSoundRef.current = startShuffle();
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        fadeOutRef.current(() => {
          if (cycleRef.current !== cycle) return;
          stopSoundRef.current = null;
          inShuffleRef.current = false;
          setActive(false);
          setShuffling(false);
        });
      }, shuffleMs());
    }
    lastSeed.current = seed;
  }, [seed, inPlay, setShuffling]);

  return active ? fade : null;
}

/** During a roll the indicator shares the dice heading. If the roll is
 * dismissed first, it stays over the empty felt. */
export function ShufflePill({ fade, inline = false }: { fade: Animated.Value; inline?: boolean }) {
  const { width, height } = useWindowDimensions();
  const { m, locale } = useI18n();
  const chineseFont = useChineseFont();
  const narrow = inline || (width > height && height < 600) || height < 360;
  const pulse = usePulse({ durationMs: 520 });
  const dotOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] });
  return (
    <Animated.View
      testID="shuffle-pill"
      accessibilityLiveRegion="polite"
      accessibilityLabel={m.shuffling}
      style={{
        opacity: fade,
        pointerEvents: 'none',
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: narrow ? 6 : 10,
          paddingVertical: inline ? 1 : narrow ? 4 : 6,
          paddingLeft: narrow ? 10 : 14,
          paddingRight: narrow ? 10 : 18,
          borderRadius: 999,
          backgroundColor: MENU.glassSolid,
          borderWidth: 1,
          borderColor: 'rgba(216,168,90,0.6)',
          boxShadow: inline
            ? undefined
            : '0px 0px 0px 3px rgba(216,168,90,0.14), 0px 0px 28px rgba(216,168,90,0.25), 0px 12px 40px rgba(0,0,0,0.45)',
        }}
      >
        {(chineseFont && !narrow) || locale !== 'en' ? (
          <Text
            numberOfLines={1}
            aria-hidden={locale === 'en' || undefined}
            style={{
              fontFamily: 'Noto Serif TC',
              fontSize: narrow ? 16 : 22,
              lineHeight: narrow ? 22 : 28,
              fontWeight: '700',
              color: MENU.gold,
            }}
          >
            {locale === 'en' ? '洗牌' : m.shuffling}
          </Text>
        ) : null}
        <Animated.View
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: MENU.gold,
            opacity: dotOpacity,
            boxShadow: '0px 0px 10px rgba(216,168,90,0.9)',
          }}
        />
        {locale === 'en' ? (
          <Text
            numberOfLines={1}
            style={{
              fontSize: inline ? 10 : 11,
              lineHeight: 22,
              fontWeight: '800',
              letterSpacing: narrow ? 1.2 : 2.2,
              textTransform: 'uppercase',
              color: MENU.text,
            }}
          >
            {m.shuffling}
          </Text>
        ) : null}
      </View>
    </Animated.View>
  );
}
