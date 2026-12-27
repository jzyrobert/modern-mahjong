import { Pressable, Text, View } from 'react-native';
import { type Locale, type MessageCatalog, useI18n } from '../../i18n';
import { TILE_GUIDE } from '../../i18n/tileGuide';
import { tileName } from '../../i18n/tiles';
import { COLORS } from '../colors';
import { microLabel, type SheetTheme, sheetPalette } from '../match/sheetTheme';
import { glass, heading, MENU } from '../menu/theme';
import { Tile } from '../Tile';
import { FAMILIES, type Face, type FaceFamily, faceTile } from './faces';

/** What the English titles add for a player reading a Chinese table: the suit's characters and romanised name. */
const ENGLISH_EXTRAS: Record<string, { han: string; romanised: string }> = {
  man: { han: '萬子', romanised: ' (Man)' },
  pin: { han: '筒子', romanised: ' (Pin)' },
  sou: { han: '索子', romanised: ' (Sou)' },
  winds: { han: '風牌', romanised: '' },
  dragons: { han: '三元牌', romanised: '' },
};

export const ALL_REFERENCE_FACES: readonly Face[] = FAMILIES.flatMap((f) => f.faces);

export function localizedFamilyName(id: string, fallback: string, t: MessageCatalog): string {
  switch (id) {
    case 'man':
      return t.tilesFamilyMan;
    case 'pin':
      return t.tilesFamilyPin;
    case 'sou':
      return t.tilesFamilySou;
    case 'winds':
      return t.tilesFamilyWinds;
    case 'dragons':
      return t.tilesFamilyDragons;
    default:
      return fallback;
  }
}

/** Rank digit (`1`–`9`) for suit tiles; the name for winds and dragons. */
function faceShortCaption(face: Face, locale: Locale): string {
  if (face.length === 2) return face[1] ?? face;
  return tileName(faceTile(face), locale);
}

interface ReferenceFamilyGridProps {
  family: FaceFamily;
  theme: 'menu' | SheetTheme;
  tileWidth: number;
  tileHeight: number;
  gap: number;
  /** Optional max width for the tile grid (e.g. 5 columns on 360px phones). */
  maxGridWidth?: number | undefined;
  onSelectFace: (face: Face) => void;
}

/**
 * Shared family card + tappable tile grid for both the standalone `/tiles`
 * route (`theme="menu"`) and the in-match `TileReferenceSheet`
 * (`theme="glass" | "paper"`).
 */
export function ReferenceFamilyGrid({
  family,
  theme,
  tileWidth,
  tileHeight,
  gap,
  maxGridWidth,
  onSelectFace,
}: ReferenceFamilyGridProps) {
  const { t, locale } = useI18n();
  const guide = TILE_GUIDE[locale];
  const hint = guide.familyHint(family.id);
  const count = guide.familyCount(family.id, family.faces.length);
  const displayName = localizedFamilyName(family.id, family.name, t);
  const extras = locale === 'en' ? ENGLISH_EXTRAS[family.id] : undefined;
  const menu = theme === 'menu';
  const glassSheet = theme === 'glass';
  const P = sheetPalette(theme === 'glass' ? 'glass' : 'paper');

  const cellWidth = Math.max(44, tileWidth);
  const labelFontSize = tileWidth >= 48 ? 13 : 11;

  const renderTiles = () => (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap,
        ...(menu
          ? {
              alignSelf: 'center' as const,
              width: '100%' as const,
              justifyContent: 'center' as const,
            }
          : {}),
        maxWidth: maxGridWidth,
      }}
    >
      {family.faces.map((face) => {
        const caption = faceShortCaption(face, locale);
        const fullName = guide.name(face);
        const captionColor = menu ? MENU.text2 : glassSheet ? P.text2 : COLORS.ink2;
        return (
          <Pressable
            key={face}
            testID={`face-${face}`}
            onPress={() => onSelectFace(face)}
            accessibilityRole="button"
            accessibilityLabel={fullName}
            style={({ pressed }) => ({
              width: cellWidth,
              minWidth: 44,
              minHeight: 44,
              alignItems: 'center',
              gap: 4,
              opacity: pressed ? 0.78 : 1,
              transform: [{ scale: pressed ? 0.96 : 1 }],
            })}
          >
            <Tile
              tile={faceTile(face)}
              width={tileWidth}
              height={tileHeight}
              elevation={menu || glassSheet ? 'discard' : 'flat'}
            />
            <Text
              style={{
                fontSize: labelFontSize,
                lineHeight: labelFontSize + 3,
                fontWeight: '600',
                color: captionColor,
                textAlign: 'center',
              }}
            >
              {caption}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );

  if (menu) {
    return (
      <View
        style={{
          ...glass({ radius: 14, flat: true }),
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            paddingHorizontal: 14,
            paddingVertical: 12,
            borderBottomWidth: 1,
            borderBottomColor: MENU.hairlineSoft,
            gap: 4,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'baseline',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <Text style={heading(18)}>{displayName}</Text>
            <Text style={{ fontSize: 12, fontWeight: '600', color: MENU.text3 }}>{count}</Text>
          </View>
          <Text style={{ fontSize: 13, lineHeight: 18, color: MENU.text2 }}>{hint}</Text>
        </View>
        <View style={{ padding: 14 }}>{renderTiles()}</View>
      </View>
    );
  }

  return (
    <View
      style={
        glassSheet
          ? {
              borderRadius: 14,
              overflow: 'hidden',
              borderWidth: 1,
              borderColor: P.border,
              backgroundColor: P.surface,
            }
          : { gap: 8 }
      }
    >
      {glassSheet ? (
        <View
          style={{
            paddingHorizontal: 12,
            paddingVertical: 9,
            borderBottomWidth: 1,
            borderBottomColor: P.hairline,
            gap: 4,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {extras ? (
              <Text style={{ fontFamily: P.serif, fontSize: 15, lineHeight: 18, color: P.gold }}>
                {extras.han}
              </Text>
            ) : null}
            <Text style={{ ...microLabel(P.text), flexShrink: 1 }} numberOfLines={1}>
              {displayName}
              {extras?.romanised}
            </Text>
            <Text
              style={{
                fontSize: 11,
                lineHeight: 13,
                fontWeight: '600',
                color: P.text3,
                marginLeft: 'auto',
              }}
            >
              {count}
            </Text>
          </View>
          <Text style={{ fontSize: 12, lineHeight: 16, color: P.text2 }}>{hint}</Text>
        </View>
      ) : (
        <View style={{ gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
            <Text style={{ fontWeight: '900', fontSize: 13, color: COLORS.ink2 }}>
              {extras ? `${displayName} · ${extras.han}${extras.romanised}` : displayName}
            </Text>
            <Text style={{ fontSize: 10, fontWeight: '600', color: COLORS.ink3 }}>{count}</Text>
          </View>
          <Text style={{ fontSize: 11, lineHeight: 15, color: COLORS.ink3 }}>{hint}</Text>
        </View>
      )}
      <View
        style={{
          padding: 12,
          backgroundColor: P.feltCard,
          borderRadius: glassSheet ? 0 : 12,
        }}
      >
        {renderTiles()}
      </View>
    </View>
  );
}
