import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Easing,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { COLORS } from '../colors';
import { useReducedMotion } from '../tutorial/useReducedMotion';
// `EmoteRow` import removed while the reaction system is being reworked
// (the emote panel is commented out below). Re-add when the new
// reaction surface lands.
import { MenuRowsList, type MenuSheetProps } from './MenuSheet';
import { type SheetTheme, sheetPalette } from './sheetTheme';

const PANEL_WIDTH = 450;
const SLIDE_MS = 260;
const SCRIM_MS = 200;

/** Glass panel chrome — same recipe as the `Modal` glass variant. */
const GLASS_PANEL = {
  bg: Platform.OS === 'web' ? 'rgba(14,20,17,0.76)' : 'rgba(14,20,17,0.94)',
  border: 'rgba(255,255,255,0.12)',
  scrim: 'rgba(4,8,6,0.5)',
};
// `backdrop-filter` isn't in RN's style typings but react-native-web
// forwards it verbatim; native ignores the spread entirely.
const WEB_BLUR: ViewStyle | null =
  Platform.OS === 'web'
    ? ({
        backdropFilter: 'blur(16px) saturate(140%)',
        WebkitBackdropFilter: 'blur(16px) saturate(140%)',
      } as unknown as ViewStyle)
    : null;

/**
 * Right-anchored slide-in menu panel used by `<DesktopShell>`.
 * Replaces the mobile bottom-sheet on wide viewports — the sheet's
 * spatial disconnect from the ☰ trigger (top-right chrome) reads as
 * a mobile affordance on desktop, where a right-edge panel pairs
 * with the trigger and leaves the felt visible behind a light scrim.
 *
 * Shape:
 *   - Scrim (`rgba(0,0,0,0.25)`, fades 0→1 in 200 ms) covers the
 *     viewport; tapping it closes the panel.
 *   - 300-px wide panel anchored to the right edge, full viewport
 *     height. Slides in/out via `translateX` ±300 over 260 ms with
 *     the design-spec bezier curve.
 *   - Header (Menu label + ✕ button), then the `<EmoteRow>` block,
 *     then a `<ScrollView>` of `<MenuRowsList>` rows.
 *
 * The panel mounts when `open` flips true and unmounts only after
 * the close animation finishes — so the slide-out is visible AND
 * the menu rows aren't in the DOM while the menu is closed.
 * The latter matters because the row hints include strings like
 * "All 136 tiles…" that would otherwise collide with selectors
 * (`getByText(/\d+ tiles/)`) used to find the live wall count in
 * Playwright specs.
 */
export function MenuSidePanel({
  open,
  onClose,
  onOpenSettings,
  onOpenLog,
  onOpenReference,
  onOpenScoring,
  onLeave,
  onSendChat,
  theme = 'paper',
}: MenuSheetProps) {
  const glass = theme === 'glass';
  const reduce = useReducedMotion();
  const [rendered, setRendered] = useState(open);
  // Both `Animated.Value`s start in the closed state so the open
  // animation runs from off-screen → on-screen on first mount.
  const scrim = useRef(new Animated.Value(0)).current;
  const slide = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!open) return;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [open, onClose]);

  // Mount as soon as `open` flips true so the open animation can run.
  // Unmount happens via the animation-finish callback below, not here,
  // because we need the slide-out to play before the rows leave the
  // DOM.
  useEffect(() => {
    if (open) {
      setRendered(true);
    }
  }, [open]);

  useEffect(() => {
    if (!rendered) return;
    const anim = Animated.parallel([
      Animated.timing(scrim, {
        toValue: open ? 1 : 0,
        duration: reduce ? 90 : SCRIM_MS,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
      Animated.timing(slide, {
        toValue: open ? 0 : 1,
        duration: reduce ? 120 : SLIDE_MS,
        easing: Easing.bezier(0.32, 0.72, 0, 1),
        useNativeDriver: true,
      }),
    ]);
    anim.start(({ finished }) => {
      // Only unmount on a *finished* close — a mid-flight interrupt
      // (e.g. user re-opening before the close finishes) hits the
      // `finished: false` branch and leaves `rendered` alone so the
      // next open effect can take over.
      if (finished && !open) setRendered(false);
    });
    return () => anim.stop();
  }, [open, rendered, reduce, scrim, slide]);

  if (!rendered) return null;

  const translateX = slide.interpolate({
    inputRange: [0, 1],
    outputRange: [0, PANEL_WIDTH],
  });
  const webDialogProps =
    Platform.OS === 'web'
      ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': 'Menu' } as Record<string, unknown>)
      : {};

  return (
    <View
      // Full-viewport container; positioned absolutely so it overlays
      // the shell. `pointerEvents` flips with `open` so the slide-out
      // animation doesn't keep the felt unclickable while the panel
      // is on its way off-screen.
      pointerEvents={open ? 'auto' : 'none'}
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        zIndex: 30,
      }}
    >
      <Animated.View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          backgroundColor: glass ? GLASS_PANEL.scrim : 'rgba(0,0,0,0.25)',
          opacity: scrim,
          zIndex: 10,
        }}
      >
        <Pressable
          onPress={onClose}
          accessibilityLabel="Close menu"
          style={{ width: '100%', height: '100%' }}
        />
      </Animated.View>
      <Animated.View
        accessibilityViewIsModal
        {...webDialogProps}
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          width: PANEL_WIDTH,
          maxWidth: '100%',
          backgroundColor: glass ? GLASS_PANEL.bg : COLORS.paper,
          ...(glass && WEB_BLUR),
          borderLeftWidth: 1,
          borderLeftColor: glass ? GLASS_PANEL.border : COLORS.hairline,
          boxShadow: glass ? '-12px 0 40px rgba(0,0,0,0.35)' : '-8px 0 32px rgba(0,0,0,0.13)',
          transform: [{ translateX }],
          zIndex: 20,
          // The panel column owns its own flex stack: header
          // (fixed), emote (fixed), scroll area (flex 1).
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <PanelHeader onClose={onClose} theme={theme} />
        {/* Emote row temporarily disabled — the reaction system is being
            reworked. Re-enable (or replace with the new reaction surface)
            once the redesign lands. */}
        {/*
        {onSendChat ? (
          <View style={{ paddingTop: 10, paddingHorizontal: 11, paddingBottom: 4 }}>
            <EmoteRow
              onSendChat={(emote) => {
                onSendChat(emote);
                onClose();
              }}
            />
          </View>
        ) : null}
        */}
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            paddingTop: glass ? 12 : 7,
            paddingHorizontal: glass ? 14 : 11,
            paddingBottom: 14,
            gap: glass ? 6 : 5,
          }}
        >
          <MenuRowsList
            onClose={onClose}
            onOpenSettings={onOpenSettings}
            onOpenLog={onOpenLog}
            onOpenReference={onOpenReference}
            onOpenScoring={onOpenScoring}
            onLeave={onLeave}
            theme={theme}
          />
        </ScrollView>
      </Animated.View>
    </View>
  );
}

function PanelHeader({ onClose, theme }: { onClose: () => void; theme: SheetTheme }) {
  const glass = theme === 'glass';
  const P = sheetPalette(theme);
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: glass ? 14 : 13,
        paddingBottom: glass ? 12 : 10,
        paddingHorizontal: glass ? 18 : 13,
        borderBottomWidth: 1,
        borderBottomColor: glass ? P.hairline : COLORS.hairline,
      }}
    >
      <Text
        style={{
          fontSize: glass ? 17 : 14,
          fontWeight: glass ? '800' : '900',
          letterSpacing: glass ? -0.3 : 0,
          color: P.text,
        }}
      >
        Menu
      </Text>
      <Pressable
        onPress={onClose}
        accessibilityLabel="Close menu"
        accessibilityRole="button"
        hitSlop={6}
        style={({ pressed }) =>
          glass
            ? {
                width: 44,
                height: 44,
                margin: -6,
                borderRadius: 22,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: pressed ? 'rgba(255,255,255,0.12)' : 'transparent',
              }
            : {
                minWidth: 44,
                minHeight: 44,
                margin: -8,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 7,
                backgroundColor: pressed ? COLORS.creamLow : 'transparent',
              }
        }
      >
        {glass ? (
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(255,255,255,0.08)',
              borderWidth: 1,
              borderColor: GLASS_PANEL.border,
            }}
          >
            <Text
              style={{
                fontSize: 18,
                lineHeight: 20,
                fontWeight: '700',
                color: 'rgba(255,255,255,0.85)',
              }}
            >
              ×
            </Text>
          </View>
        ) : (
          <Text
            style={{
              fontSize: 13,
              fontWeight: '700',
              color: COLORS.ink3,
            }}
          >
            ✕
          </Text>
        )}
      </Pressable>
    </View>
  );
}
