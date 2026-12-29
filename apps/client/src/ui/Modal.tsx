import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Modal as RNModal,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '../i18n';
import { DialogCloseButton } from './DialogCloseButton';
import { DialogCard, DialogScrim } from './DialogScrim';
import { SHEET_MAX_FRAC, sheetMaxHeightFrac, THUMB_SHEET_MAX_H } from './match/sheetLayout';
import { GLASS_SHEET } from './match/sheetTheme';
import { MENU } from './menu/palette';
import { useReducedMotion } from './tutorial/useReducedMotion';
import { useDismissLayer } from './useDismissLayer';

interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  /** Called once a glass dialog has arrived: work that blocks before then holds it still. */
  onOpened?: () => void;
  children: ReactNode;
  /** Optional max-width for the dialog content (default 460). */
  maxWidth?: number;
  /**
   * Where the dialog sits inside the scrim:
   *   - `'center'` (default): traditional centered card with a 20 px
   *     gutter on every side.
   *   - `'bottom'`: bottom-sheet pattern — card anchors to the
   *     viewport's bottom edge (scrim padding clears top + sides
   *     only), bottom corners flush with the viewport, top corners
   *     rounded. Used for mobile-first surfaces where the relevant
   *     buttons sit near the user's thumb.
   *   - `'right'`: side-sheet pattern — full-height card docked to the
   *     right edge, left corners rounded. Used on wide viewports so a
   *     long-form panel (Settings) reads next to the ☰ trigger and
   *     leaves the table visible.
   */
  placement?: 'center' | 'bottom' | 'right';
  /**
   * One-handed play, for a bottom sheet: the title bar goes to the bottom with
   * Close on this side, and the sheet is low enough for a thumb there.
   */
  thumbSide?: 'left' | 'right' | null;
}

/** Opening a sheet focuses Close, even with its title bar below the content. */
const AUTOFOCUS: { dataSet?: { autofocus: string } } =
  Platform.OS === 'web' ? { dataSet: { autofocus: 'true' } } : {};

const SCRIM = 'rgba(4,8,6,0.5)';

/**
 * Glass sheet motion (transform / opacity only, ARCHITECTURE.md §2):
 * the scrim fades while the card rises 28 px (bottom sheet), slides in
 * 32 px (side sheet) or settles from 96 % (centred panel) over 280 ms
 * on an ease-out; leaving reverses it in 180 ms. RN's stock `slide` /
 * `fade` were the phone-shell motion pasted into the glass language
 * (round-5 settings critic). Reduced motion collapses both to ≤ 120 ms.
 */
const GLASS_ENTER_MS = 280;
const GLASS_LEAVE_MS = 180;
const GLASS_REDUCED_MS = 120;
const GLASS_RISE_PX = 28;
const GLASS_SLIDE_PX = 32;
const GLASS_SETTLE_SCALE = 0.96;

/**
 * Drives the glass sheet's presence: `visible` keeps the RN modal
 * mounted through the leave tween; `progress` is 0 (hidden) → 1 (shown).
 */
function useGlassPresence(open: boolean, reduce: boolean, onOpened: (() => void) | undefined) {
  const [visible, setVisible] = useState(open);
  const progress = useRef(new Animated.Value(open ? 1 : 0)).current;
  const wasOpenRef = useRef(false);
  const openedRef = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `visible` and `onOpened` are read, never a trigger — `open` drives transitions while `reduce` only adjusts an in-flight tween
  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (open) {
      setVisible(true);
      if (wasOpen && openedRef.current) return;
      if (!wasOpen) {
        openedRef.current = false;
        progress.setValue(0);
      }
      const anim = Animated.timing(progress, {
        toValue: 1,
        duration: reduce ? GLASS_REDUCED_MS : GLASS_ENTER_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      });
      anim.start(({ finished }) => {
        if (finished && !openedRef.current) {
          openedRef.current = true;
          onOpened?.();
        }
      });
      return () => anim.stop();
    }
    openedRef.current = false;
    if (!visible) return;
    const anim = Animated.timing(progress, {
      toValue: 0,
      duration: reduce ? GLASS_REDUCED_MS / 2 : GLASS_LEAVE_MS,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start(({ finished }) => {
      if (finished) setVisible(false);
    });
    return () => anim.stop();
  }, [open, reduce]);
  return { visible, progress };
}

/**
 * Shared dialog with motion, focus containment, scrim and Escape dismissal.
 */
export function Modal({
  open,
  title,
  onClose,
  onOpened,
  children,
  maxWidth = 460,
  placement = 'center',
  thumbSide = null,
}: ModalProps) {
  const { m } = useI18n();
  const isBottom = placement === 'bottom';
  const isRight = placement === 'right';
  const barSide = isBottom ? thumbSide : null;
  const insets = useSafeAreaInsets();
  const reduce = useReducedMotion();
  const { visible, progress } = useGlassPresence(open, reduce, onOpened);
  // A dialog on its way out keeps its content, which its owner may already have dropped.
  const lastShown = useRef(children);
  if (open) lastShown.current = children;
  const { width, height } = useWindowDimensions();
  const onRequestClose = useDismissLayer(open, onClose);

  // RN Web inserts its portal when the modal mounts, even when hidden.
  // Mount glass sheets in opening order so a chooser added on rotation can't
  // paint over its own form. Keep the portal until the exit animation ends.
  if (Platform.OS === 'web' && !visible) return null;

  const maxFrac = isBottom ? sheetMaxHeightFrac(width, height) : SHEET_MAX_FRAC;
  const maxHeight = barSide
    ? Math.min(height * maxFrac, THUMB_SHEET_MAX_H + insets.bottom)
    : (`${Math.round(maxFrac * 100)}%` as const);
  // Only add horizontal card padding where the viewport edge actually reaches a cutout.
  const rightLeftPad = isRight ? Math.max(0, insets.left - Math.max(0, width - maxWidth)) : 0;
  const bottomSideSlack = isBottom ? Math.max(0, (width - maxWidth) / 2) : 0;
  const bottomLeftPad = isBottom ? Math.max(0, insets.left - bottomSideSlack) : 0;
  const bottomRightPad = isBottom ? Math.max(0, insets.right - bottomSideSlack) : 0;
  const motion = {
    opacity: progress,
    transform: [
      {
        translateY: progress.interpolate({
          inputRange: [0, 1],
          outputRange: [isBottom ? GLASS_RISE_PX : 0, 0],
        }),
      },
      {
        translateX: progress.interpolate({
          inputRange: [0, 1],
          outputRange: [isRight ? GLASS_SLIDE_PX : 0, 0],
        }),
      },
      {
        scale: progress.interpolate({
          inputRange: [0, 1],
          outputRange: [isBottom || isRight ? 1 : GLASS_SETTLE_SCALE, 1],
        }),
      },
    ],
  };
  const titleBar = (
    <View
      testID="dialog-title-bar"
      {...(barSide && AUTOFOCUS)}
      style={{
        flexDirection: barSide === 'left' ? 'row-reverse' : 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingHorizontal: 18,
        paddingVertical: 12,
        paddingTop: isRight ? Math.max(12, insets.top) : 12,
        borderBottomWidth: barSide ? 0 : 1,
        borderTopWidth: barSide ? 1 : 0,
        borderColor: MENU.hairlineSoft,
      }}
    >
      <Text
        accessibilityRole="header"
        style={{
          flexShrink: 1,
          fontSize: 17,
          fontWeight: '800',
          letterSpacing: -0.3,
          color: GLASS_SHEET.text,
        }}
      >
        {title}
      </Text>
      <DialogCloseButton label={m.close} onClose={onClose} />
    </View>
  );
  return (
    <RNModal
      aria-label={title}
      visible={visible}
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
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: SCRIM,
          opacity: progress,
        }}
      />
      <DialogScrim
        style={{
          flex: 1,
          backgroundColor: 'transparent',
          flexDirection: isRight ? 'row' : 'column',
          justifyContent: isBottom || isRight ? 'flex-end' : 'center',
          alignItems: isRight ? 'stretch' : 'center',
          // The scrim background covers the full screen (status bar / nav bar
          // strips included). Centered dialogs inset the scrim padding to stay
          // clear of notches and landscape cutouts; edge-docked sheets let the
          // card extend behind the system strips and apply their own safe pads.
          paddingTop: isBottom ? insets.top : isRight ? 0 : Math.max(20, insets.top),
          paddingRight: isBottom || isRight ? 0 : Math.max(20, insets.right),
          paddingBottom: isBottom || isRight ? 0 : Math.max(20, insets.bottom),
          paddingLeft: isBottom || isRight ? 0 : Math.max(20, insets.left),
        }}
        onPress={onClose}
      >
        <Animated.View
          testID="dialog-card"
          accessibilityViewIsModal
          style={{
            width: '100%',
            maxWidth,
            maxHeight: isRight ? '100%' : maxHeight,
            ...(isRight && { height: '100%' }),
            ...motion,
          }}
        >
          <DialogCard
            style={{
              // The animated wrapper carries the width / height caps; the
              // card shrinks to fit inside them.
              width: '100%',
              flexShrink: 1,
              ...(isRight && { height: '100%' }),
              backgroundColor: MENU.voidMid,
              borderTopLeftRadius: 16,
              borderTopRightRadius: isRight ? 0 : 16,
              borderBottomLeftRadius: isBottom ? 0 : 16,
              borderBottomRightRadius: isBottom || isRight ? 0 : 16,
              borderWidth: 1,
              borderColor: MENU.hairline,
              // Sheets sit flush with a viewport edge — drop the border
              // on that edge so it doesn't paint a hairline above it.
              ...(isBottom && {
                borderBottomWidth: 0,
                paddingLeft: bottomLeftPad,
                paddingRight: bottomRightPad,
              }),
              ...(isRight && {
                borderRightWidth: 0,
                borderTopWidth: 0,
                borderBottomWidth: 0,
                paddingLeft: rightLeftPad,
                paddingRight: insets.right,
              }),
              overflow: 'hidden',
              boxShadow: '0px 12px 40px rgba(0,0,0,0.35)',
            }}
          >
            {barSide ? null : titleBar}
            {open ? children : lastShown.current}
            {barSide ? titleBar : null}
            {/* `navigationBarTranslucent` lets the modal extend behind
              the system nav bar so the scrim dims that strip too —
              the trade is that the sheet's tail end would sit under
              the nav bar. The spacer keeps the sheet bg flush with
              the viewport edge but pushes interactive content up by
              the nav-bar inset so the last row stays tappable. On
              devices without a soft nav bar `insets.bottom` is 0 and
              this collapses out. */}
            {(isBottom || isRight) && insets.bottom > 0 ? (
              <View style={{ height: insets.bottom }} />
            ) : null}
          </DialogCard>
        </Animated.View>
      </DialogScrim>
    </RNModal>
  );
}
