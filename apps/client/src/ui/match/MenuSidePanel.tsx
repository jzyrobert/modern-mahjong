import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  Modal as RNModal,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import { COLORS } from '../colors';
import { DialogCard, DialogScrim } from '../DialogScrim';
import { ConfirmLeaveMatchModal } from '../menu/ConfirmLeaveMatchModal';
import { useReducedMotion } from '../tutorial/useReducedMotion';
import { useDismissLayer } from '../useDismissLayer';
import { MenuRowsList, type MenuSheetProps, useConfirmTutorial } from './MenuSheet';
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
 *   - Header (Menu label + ✕ button), then a `<ScrollView>` of
 *     `<MenuRowsList>` rows.
 *
 * The panel sits in a React Native `Modal`, which keeps keyboard focus
 * inside it while it is open. It mounts when `open` flips true and
 * unmounts only after the close animation finishes — so the slide-out
 * is visible AND the menu rows aren't in the DOM while the menu is closed.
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
  onOpenShortcuts,
  onLeave,
  theme = 'paper',
}: MenuSheetProps) {
  const { m } = useI18n();
  const glass = theme === 'glass';
  const reduce = useReducedMotion();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const panelLeftPad = Math.max(0, insets.left - Math.max(0, width - PANEL_WIDTH));
  const tutorialConfirm = useConfirmTutorial(open, onClose);
  const panelOpen = open && !tutorialConfirm.confirming;
  const [rendered, setRendered] = useState(panelOpen);
  // Both `Animated.Value`s start in the closed state so the open
  // animation runs from off-screen → on-screen on first mount.
  const scrim = useRef(new Animated.Value(0)).current;
  const slide = useRef(new Animated.Value(1)).current;

  const onRequestClose = useDismissLayer(panelOpen, onClose);

  // Mount as soon as `panelOpen` flips true so the open animation can run.
  // Unmount immediately while handing off to ConfirmLeaveMatchModal so the
  // two dialogs never stack or leave duplicate controls in the DOM. Otherwise
  // unmount happens via the animation-finish callback below, because we need
  // the slide-out to play before the rows leave the DOM.
  useEffect(() => {
    if (tutorialConfirm.confirming) {
      setRendered(false);
      scrim.setValue(0);
      slide.setValue(1);
    } else if (panelOpen) {
      setRendered(true);
    }
  }, [panelOpen, tutorialConfirm.confirming, scrim, slide]);

  useEffect(() => {
    if (!rendered || tutorialConfirm.confirming) return;
    const anim = Animated.parallel([
      Animated.timing(scrim, {
        toValue: panelOpen ? 1 : 0,
        duration: reduce ? 90 : SCRIM_MS,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
      Animated.timing(slide, {
        toValue: panelOpen ? 0 : 1,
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
      if (finished && !panelOpen) setRendered(false);
    });
    return () => anim.stop();
  }, [panelOpen, rendered, tutorialConfirm.confirming, reduce, scrim, slide]);

  const translateX = slide.interpolate({
    inputRange: [0, 1],
    outputRange: [0, PANEL_WIDTH],
  });

  return (
    <>
      {tutorialConfirm.confirming ? null : (
        <RNModal
          aria-label={m.menu}
          visible={rendered}
          transparent
          animationType="none"
          onRequestClose={onRequestClose}
          statusBarTranslucent
          navigationBarTranslucent
        >
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: 0,
              bottom: 0,
              backgroundColor: glass ? GLASS_PANEL.scrim : 'rgba(0,0,0,0.25)',
              opacity: scrim,
            }}
          />
          <DialogScrim onPress={onClose} style={{ flex: 1, alignItems: 'flex-end' }}>
            <Animated.View
              accessibilityViewIsModal
              style={{
                flex: 1,
                width: PANEL_WIDTH,
                maxWidth: '100%',
                transform: [{ translateX }],
              }}
            >
              <DialogCard
                // The panel column owns its own flex stack: header (fixed) +
                // scroll area (flex 1).
                style={{
                  flex: 1,
                  backgroundColor: glass ? GLASS_PANEL.bg : COLORS.paper,
                  ...(glass && WEB_BLUR),
                  borderLeftWidth: 1,
                  borderLeftColor: glass ? GLASS_PANEL.border : COLORS.hairline,
                  boxShadow: glass
                    ? '-12px 0 40px rgba(0,0,0,0.35)'
                    : '-8px 0 32px rgba(0,0,0,0.13)',
                  overflow: 'hidden',
                  paddingTop: insets.top,
                  paddingBottom: insets.bottom,
                  paddingLeft: panelLeftPad,
                  paddingRight: insets.right,
                }}
              >
                <PanelHeader onClose={onClose} theme={theme} />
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
                    onOpenShortcuts={onOpenShortcuts}
                    onLeave={onLeave}
                    onRequestConfirmTutorial={tutorialConfirm.requestConfirm}
                    theme={theme}
                  />
                </ScrollView>
              </DialogCard>
            </Animated.View>
          </DialogScrim>
        </RNModal>
      )}
      <ConfirmLeaveMatchModal
        open={tutorialConfirm.confirming}
        onStay={tutorialConfirm.stay}
        onConfirm={tutorialConfirm.confirm}
      />
    </>
  );
}

function PanelHeader({ onClose, theme }: { onClose: () => void; theme: SheetTheme }) {
  const glass = theme === 'glass';
  const P = sheetPalette(theme);
  const { t, m } = useI18n();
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
        {t.menuTitle}
      </Text>
      <Pressable
        onPress={onClose}
        accessibilityLabel={m.closeMenu}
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
