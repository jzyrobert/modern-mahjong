import { useEffect } from 'react';
import {
  Platform,
  Pressable,
  Modal as RNModal,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import { TILE_GUIDE } from '../../i18n/tileGuide';
import { Tile } from '../Tile';
import { type SheetTheme, sheetPalette } from '../match/sheetTheme';
import { ChevronLeftIcon, ChevronRightIcon } from '../menu/icons';
import { CONTROL_WEIGHT, MENU, TYPE, glass, heading } from '../menu/theme';
import { useDismissLayer } from '../useDismissLayer';
import { localizedFamilyName } from './ReferenceGuide';
import { FAMILIES, type Face, type FaceFamily, faceTile } from './faces';

export type ReferenceDetailTheme = 'menu' | SheetTheme;

interface ReferenceDetailModalProps {
  face: Face | null;
  /** Ordered list of faces for previous / next navigation. */
  faces: readonly Face[];
  onSelectFace: (face: Face) => void;
  onClose: () => void;
  theme?: ReferenceDetailTheme;
}

const FAMILY_BY_FACE = new Map<Face, FaceFamily>();
for (const family of FAMILIES) {
  for (const f of family.faces) {
    FAMILY_BY_FACE.set(f, family);
  }
}

interface DetailColors {
  scrim: string;
  cardBg: string;
  cardBorder: string;
  text: string;
  text2: string;
  text3: string;
  gold: string;
  buttonBg: string;
  buttonBorder: string;
  divider: string;
}

function detailColors(theme: ReferenceDetailTheme): DetailColors {
  if (theme === 'menu') {
    return {
      scrim: 'rgba(4,8,6,0.74)',
      cardBg: MENU.glassSolid,
      cardBorder: MENU.hairline,
      text: MENU.text,
      text2: MENU.text2,
      text3: MENU.text3,
      gold: MENU.gold,
      buttonBg: MENU.fill,
      buttonBorder: MENU.hairline,
      divider: MENU.hairlineSoft,
    };
  }
  const p = sheetPalette(theme);
  return {
    scrim: theme === 'glass' ? 'rgba(4,8,6,0.68)' : 'rgba(20,15,10,0.6)',
    cardBg: theme === 'glass' ? '#0e1814' : p.surface,
    cardBorder: p.border,
    text: p.text,
    text2: p.text2,
    text3: p.text3,
    gold: p.gold,
    buttonBg: p.surfaceHi,
    buttonBorder: p.border,
    divider: p.hairline,
  };
}

/**
 * Enlarged tile inspection overlay with full English name, physical
 * recognition clue, previous/next navigation, and Close button.
 * Switches to a compact horizontal layout on short landscape viewports
 * (`height < 500`, max 620×350px) and allows vertical scroll on small windows.
 */
export function ReferenceDetailModal({
  face,
  faces,
  onSelectFace,
  onClose,
  theme = 'menu',
}: ReferenceDetailModalProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { t, locale } = useI18n();
  const guide = TILE_GUIDE[locale];
  const index = face ? faces.indexOf(face) : -1;
  const hasMultiple = faces.length > 1 && index >= 0;

  const goPrev = () => {
    if (!hasMultiple) return;
    const nextIdx = (index - 1 + faces.length) % faces.length;
    const target = faces[nextIdx];
    if (target) onSelectFace(target);
  };

  const goNext = () => {
    if (!hasMultiple) return;
    const nextIdx = (index + 1) % faces.length;
    const target = faces[nextIdx];
    if (target) onSelectFace(target);
  };

  const onRequestClose = useDismissLayer(face !== null, onClose);

  useEffect(() => {
    if (!face || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  if (!face) return null;

  const C = detailColors(theme);
  const name = guide.name(face);
  const hint = guide.hint(face);
  const family = FAMILY_BY_FACE.get(face);
  const familyName = family ? localizedFamilyName(family.id, family.name, t) : '';
  const menuGlass = theme === 'menu' ? glass({ radius: 16 }) : null;

  const compactLandscape = height < 500;
  const padTop = Math.max(12, insets.top);
  const padBottom = Math.max(12, insets.bottom);
  const padLeft = Math.max(12, insets.left);
  const padRight = Math.max(12, insets.right);
  const availW = Math.max(280, width - padLeft - padRight);
  const availH = Math.max(240, height - padTop - padBottom);

  const headerRow = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
      }}
    >
      <Text
        style={{
          ...TYPE.label,
          color: C.gold,
          flexShrink: 1,
        }}
        numberOfLines={1}
      >
        {familyName}
      </Text>
      <Pressable
        testID="face-close"
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel={guide.close}
        style={({ pressed }) => ({
          minWidth: 44,
          minHeight: 44,
          paddingHorizontal: 14,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: C.buttonBorder,
          backgroundColor: pressed ? C.divider : C.buttonBg,
          alignItems: 'center',
          justifyContent: 'center',
        })}
      >
        <Text
          style={{
            fontSize: 13,
            fontWeight: CONTROL_WEIGHT,
            color: C.text,
          }}
        >
          {guide.close}
        </Text>
      </Pressable>
    </View>
  );

  const hintBox = (
    <View
      style={{
        borderRadius: 12,
        borderWidth: 1,
        borderColor: C.divider,
        backgroundColor: C.buttonBg,
        padding: 12,
        gap: 4,
      }}
    >
      <Text
        style={{
          fontSize: 11,
          fontWeight: '700',
          letterSpacing: 1.2,
          textTransform: 'uppercase',
          color: C.gold,
        }}
      >
        {guide.spot}
      </Text>
      <Text
        style={{
          fontSize: compactLandscape ? 13 : 14,
          lineHeight: compactLandscape ? 18 : 20,
          fontWeight: '500',
          color: C.text2,
        }}
      >
        {hint}
      </Text>
    </View>
  );

  const navRow = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
      }}
    >
      <Pressable
        testID="face-prev"
        onPress={goPrev}
        disabled={!hasMultiple}
        accessibilityRole="button"
        accessibilityLabel={guide.previousTile}
        style={({ pressed }) => ({
          minWidth: 44,
          minHeight: 44,
          paddingHorizontal: 14,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: C.buttonBorder,
          backgroundColor: pressed ? C.divider : C.buttonBg,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          opacity: hasMultiple ? 1 : 0.45,
        })}
      >
        <ChevronLeftIcon size={12} color={C.text} />
        <Text style={{ fontSize: 13, fontWeight: CONTROL_WEIGHT, color: C.text }}>
          {guide.previous}
        </Text>
      </Pressable>

      <Text
        style={{
          fontSize: 12,
          fontWeight: '600',
          color: C.text3,
        }}
      >
        {index >= 0 ? `${index + 1} / ${faces.length}` : ''}
      </Text>

      <Pressable
        testID="face-next"
        onPress={goNext}
        disabled={!hasMultiple}
        accessibilityRole="button"
        accessibilityLabel={guide.nextTile}
        style={({ pressed }) => ({
          minWidth: 44,
          minHeight: 44,
          paddingHorizontal: 14,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: C.buttonBorder,
          backgroundColor: pressed ? C.divider : C.buttonBg,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          opacity: hasMultiple ? 1 : 0.45,
        })}
      >
        <Text style={{ fontSize: 13, fontWeight: CONTROL_WEIGHT, color: C.text }}>
          {guide.next}
        </Text>
        <ChevronRightIcon size={12} color={C.text} />
      </Pressable>
    </View>
  );

  return (
    <RNModal
      aria-label={name}
      visible
      transparent
      animationType="fade"
      onRequestClose={onRequestClose}
      statusBarTranslucent
    >
      <View
        style={{
          flex: 1,
          backgroundColor: C.scrim,
          justifyContent: 'center',
          alignItems: 'center',
          paddingTop: padTop,
          paddingBottom: padBottom,
          paddingLeft: padLeft,
          paddingRight: padRight,
        }}
      >
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={guide.dismiss}
          style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
        />
        <View
          testID="face-detail"
          accessibilityViewIsModal
          style={[
            {
              width: '100%',
              maxWidth: compactLandscape ? Math.min(620, availW) : Math.min(400, availW),
              maxHeight: compactLandscape ? Math.min(350, availH) : availH,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: C.cardBorder,
              backgroundColor: C.cardBg,
              overflow: 'hidden',
            },
            menuGlass,
          ]}
        >
          {compactLandscape ? (
            <View
              style={{
                flexDirection: 'row',
                padding: 14,
                gap: 16,
                height: '100%',
              }}
            >
              <View
                style={{
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  minWidth: 124,
                  maxWidth: 160,
                }}
              >
                <Tile tile={faceTile(face)} width={112} height={156} elevation="hand" />
                <Text
                  style={{
                    ...heading(18),
                    color: C.text,
                    textAlign: 'center',
                  }}
                >
                  {name}
                </Text>
              </View>

              <View
                style={{
                  flex: 1,
                  minWidth: 0,
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                {headerRow}
                <ScrollView
                  style={{ flex: 1 }}
                  contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}
                  showsVerticalScrollIndicator={false}
                  bounces={false}
                >
                  {hintBox}
                </ScrollView>
                {navRow}
              </View>
            </View>
          ) : (
            <ScrollView
              bounces={false}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ padding: 18, gap: 16 }}
            >
              {headerRow}

              <View style={{ alignItems: 'center', gap: 12 }}>
                <Tile tile={faceTile(face)} width={144} height={200} elevation="hand" />
                <View style={{ alignItems: 'center', gap: 4 }}>
                  <Text
                    style={{
                      ...heading(24),
                      color: C.text,
                      textAlign: 'center',
                    }}
                  >
                    {name}
                  </Text>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '600',
                      color: C.text3,
                    }}
                  >
                    {guide.copies}
                  </Text>
                </View>
              </View>

              {hintBox}
              {navRow}
            </ScrollView>
          )}
        </View>
      </View>
    </RNModal>
  );
}
