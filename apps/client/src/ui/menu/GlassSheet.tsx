import type { ReactNode } from 'react';
import { Pressable, Modal as RNModal, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import { DialogCard, DialogScrim } from '../DialogScrim';
import { useReducedMotion } from '../tutorial/useReducedMotion';
import { useDismissLayer } from '../useDismissLayer';
import { glass, MENU } from './theme';

interface GlassSheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  maxWidth?: number;
  placement?: 'center' | 'bottom';
}

/**
 * Compact dialog for the menu and replay surfaces. Scrim taps and
 * the × button (accessibilityLabel "Close") dismiss, as do Android back
 * and Escape on web (`useDismissLayer`).
 */
export function GlassSheet({
  open,
  title,
  onClose,
  children,
  maxWidth = 480,
  placement = 'center',
}: GlassSheetProps) {
  const { m } = useI18n();
  const reducedMotion = useReducedMotion();
  const isBottom = placement === 'bottom';
  const insets = useSafeAreaInsets();
  const onRequestClose = useDismissLayer(open, onClose);
  return (
    <RNModal
      aria-label={title}
      visible={open}
      transparent
      animationType={reducedMotion ? 'none' : isBottom ? 'slide' : 'fade'}
      onRequestClose={onRequestClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <DialogScrim
        style={{
          flex: 1,
          backgroundColor: 'rgba(4,8,6,0.6)',
          justifyContent: isBottom ? 'flex-end' : 'center',
          alignItems: 'center',
          paddingTop: isBottom ? insets.top : Math.max(20, insets.top),
          paddingRight: isBottom ? insets.right : Math.max(20, insets.right),
          paddingBottom: isBottom ? 0 : Math.max(20, insets.bottom),
          paddingLeft: isBottom ? insets.left : Math.max(20, insets.left),
        }}
        onPress={onClose}
      >
        <DialogCard
          style={{
            ...glass({ radius: 20 }),
            backgroundColor: MENU.voidMid,
            width: '100%',
            maxWidth,
            maxHeight: '90%',
            overflow: 'hidden',
            ...(isBottom
              ? { borderBottomLeftRadius: 0, borderBottomRightRadius: 0, borderBottomWidth: 0 }
              : {}),
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              paddingHorizontal: 18,
              paddingVertical: 12,
              borderBottomWidth: 1,
              borderColor: MENU.hairlineSoft,
            }}
          >
            <Text
              accessibilityRole="header"
              style={{ flexShrink: 1, fontSize: 17, fontWeight: '800', color: MENU.text }}
            >
              {title}
            </Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel={m.close}
              style={({ pressed }) => ({
                width: 44,
                height: 44,
                margin: -6,
                borderRadius: 999,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: pressed ? MENU.fillHi : MENU.fill,
              })}
            >
              <Text style={{ fontSize: 18, color: MENU.text, fontWeight: '700', lineHeight: 20 }}>
                ×
              </Text>
            </Pressable>
          </View>
          {children}
          {isBottom && insets.bottom > 0 ? <View style={{ height: insets.bottom }} /> : null}
        </DialogCard>
      </DialogScrim>
    </RNModal>
  );
}
