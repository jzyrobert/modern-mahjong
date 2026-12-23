import { Pressable, Text, View } from 'react-native';
import { type MessageCatalog, useI18n } from '../../i18n';
import { Tile } from '../Tile';
import { COLORS } from '../colors';
import { type SheetTheme, microLabel, sheetPalette } from '../match/sheetTheme';
import { MENU, glass, heading } from '../menu/theme';
import { FAMILIES, type Face, type FaceFamily, faceName, faceTile } from './faces';

export interface FamilyDisplayMeta {
  readonly han: string;
  readonly legacyTitle: string;
  readonly paperTitle: string;
  readonly countLabel: string;
}

export const FAMILY_META: Record<string, FamilyDisplayMeta> = {
  man: {
    han: '萬子',
    legacyTitle: 'Characters (Man)',
    paperTitle: 'Characters · 萬子 (Man)',
    countLabel: '36 tiles · 9 unique × 4',
  },
  winds: {
    han: '風牌',
    legacyTitle: 'Winds',
    paperTitle: 'Winds · 風牌',
    countLabel: '16 tiles · 4 winds × 4',
  },
  dragons: {
    han: '三元牌',
    legacyTitle: 'Dragons',
    paperTitle: 'Dragons · 三元牌',
    countLabel: '12 tiles · 3 dragons × 4',
  },
  sou: {
    han: '索子',
    legacyTitle: 'Bamboo (Sou)',
    paperTitle: 'Bamboo · 索子 (Sou)',
    countLabel: '36 tiles · 9 unique × 4',
  },
  pin: {
    han: '筒子',
    legacyTitle: 'Dots (Pin)',
    paperTitle: 'Dots · 筒子 (Pin)',
    countLabel: '36 tiles · 9 unique × 4',
  },
};

export const ALL_REFERENCE_FACES: readonly Face[] = FAMILIES.flatMap((f) => f.faces);

export const PHYSICAL_SET_SUMMARY = '34 faces · 4 copies each · Tap to enlarge.';

export const PHYSICAL_SET_NOTES =
  '1 Dot is a large medallion, 1 Bamboo is a bird, and White Dragon is an empty frame or blank. Some sets use simplified characters like 万, 东, and 发. Extra numbered Flowers and Seasons are set aside here—ask your table for house rules.';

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

/** Rank digit (`1`–`9`) for suit tiles; full English label for winds and dragons. */
export function faceShortCaption(face: Face): string {
  if (face.length === 2) return face[1] ?? face;
  return faceName(face);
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
  const { t } = useI18n();
  const displayName = localizedFamilyName(family.id, family.name, t);
  const meta = FAMILY_META[family.id] ?? {
    han: '',
    legacyTitle: family.name,
    paperTitle: family.name,
    countLabel: `${family.faces.length * 4} tiles`,
  };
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
        maxWidth: maxGridWidth,
      }}
    >
      {family.faces.map((face) => {
        const caption = faceShortCaption(face);
        const fullName = faceName(face);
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
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <Text style={heading(18)}>{displayName}</Text>
            <Text style={{ fontSize: 12, fontWeight: '600', color: MENU.text3 }}>
              {meta.countLabel}
            </Text>
          </View>
          <Text style={{ fontSize: 13, lineHeight: 18, color: MENU.text2 }}>{family.hint}</Text>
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
            <Text style={{ fontFamily: P.serif, fontSize: 15, lineHeight: 18, color: P.gold }}>
              {meta.han}
            </Text>
            <Text style={{ ...microLabel(P.text), flexShrink: 1 }} numberOfLines={1}>
              {meta.legacyTitle}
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
              {meta.countLabel}
            </Text>
          </View>
          <Text style={{ fontSize: 12, lineHeight: 16, color: P.text2 }}>{family.hint}</Text>
        </View>
      ) : (
        <View style={{ gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
            <Text style={{ fontWeight: '900', fontSize: 13, color: COLORS.ink2 }}>
              {meta.paperTitle}
            </Text>
            <Text style={{ fontSize: 10, fontWeight: '600', color: COLORS.ink3 }}>
              {meta.countLabel}
            </Text>
          </View>
          <Text style={{ fontSize: 11, lineHeight: 15, color: COLORS.ink3 }}>{family.hint}</Text>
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
