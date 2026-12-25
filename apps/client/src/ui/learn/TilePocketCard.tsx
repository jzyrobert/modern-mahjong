import { useMemo } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  type ViewStyle,
  useWindowDimensions,
} from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { type Locale, useI18n } from '../../i18n';
import { TILE_GUIDE } from '../../i18n/tileGuide';
import { tileName } from '../../i18n/tiles';
import { Tile } from '../Tile';
import { CONTROL_WEIGHT, MENU, TYPE, glass } from '../menu/theme';
import { useIsLandscape } from '../useOrientation';
import { localizedFamilyName } from './ReferenceGuide';
import { FAMILIES, type Face, type FaceFamily, faceTile } from './faces';
import { triggerPocketPrint, usePocketPrintStyles } from './pocketPrint';

export interface TilePocketCardProps {
  hidden: boolean;
  onToggle: () => void;
}

interface CardMetrics {
  cardWidth: number;
  padX: number;
  padY: number;
  suitW: number;
  suitH: number;
  suitGap: number;
  honorW: number;
  honorH: number;
  honorGap: number;
  captionSize: number;
  isLandscapeSplit: boolean;
  isDesktop: boolean;
}

const SUIT_ORDER = ['man', 'pin', 'sou'] as const;
const HONOR_ORDER = ['winds', 'dragons'] as const;

const SUIT_NATURAL_W = 34;
const SUIT_NATURAL_H = 47;
const SUIT_NATURAL_GAP = 3;
const SUIT_ROW_NATURAL_W = 9 * SUIT_NATURAL_W + 8 * SUIT_NATURAL_GAP; // 330px

const HONOR_NATURAL_W = 46;
const HONOR_NATURAL_H = 64;
const HONOR_NATURAL_GAP = 8;
const HONOR_ROW_NATURAL_W = 4 * HONOR_NATURAL_W + 3 * HONOR_NATURAL_GAP; // 208px

const LANDSCAPE_DIVIDER_W = 17; // 8px gap + 1px hairline + 8px gap
const LANDSCAPE_NATURAL_INNER_W = SUIT_ROW_NATURAL_W + LANDSCAPE_DIVIDER_W + HONOR_ROW_NATURAL_W; // 555px

function webDataSet(...keys: string[]): Record<string, unknown> {
  if (Platform.OS !== 'web') return {};
  const dataSet: Record<string, string> = {};
  for (const key of keys) {
    dataSet[key] = 'true';
  }
  return { dataSet };
}

/** The rank, or the shortest name that tells an honour apart: "East", 東. */
function pocketCaption(face: Face, locale: Locale): string {
  if (face.length === 2) return face[1] ?? face;
  return tileName(faceTile(face), locale).split(' ')[0] ?? face;
}

function pickFamilies(ids: readonly string[]): FaceFamily[] {
  return ids
    .map((id) => FAMILIES.find((family) => family.id === id))
    .filter((family): family is FaceFamily => family !== undefined);
}

function computeCardMetrics(
  viewportWidth: number,
  viewportHeight: number,
  isLandscape: boolean,
): CardMetrics {
  const isDesktop = viewportWidth >= 900 && viewportHeight >= 500;
  const isLandscapeSplit = isLandscape && !isDesktop;

  if (isDesktop) {
    return {
      cardWidth: 440,
      padX: 14,
      padY: 12,
      suitW: SUIT_NATURAL_W,
      suitH: SUIT_NATURAL_H,
      suitGap: SUIT_NATURAL_GAP,
      honorW: HONOR_NATURAL_W,
      honorH: HONOR_NATURAL_H,
      honorGap: 10,
      captionSize: 13,
      isLandscapeSplit: false,
      isDesktop: true,
    };
  }

  if (isLandscapeSplit) {
    const cardWidth = Math.min(viewportWidth - 24, 680);
    const padX = 12;
    const availInner = Math.max(240, cardWidth - padX * 2);
    const scale = Math.min(1, availInner / LANDSCAPE_NATURAL_INNER_W);
    const suitW = Math.floor(SUIT_NATURAL_W * scale);
    const suitH = Math.round(SUIT_NATURAL_H * (suitW / SUIT_NATURAL_W));
    const suitGap = Math.max(2, Math.floor(SUIT_NATURAL_GAP * scale));
    const honorW = Math.floor(HONOR_NATURAL_W * scale);
    const honorH = Math.round(HONOR_NATURAL_H * (honorW / HONOR_NATURAL_W));
    const honorGap = Math.max(4, Math.floor(HONOR_NATURAL_GAP * scale));
    const captionSize = scale < 0.86 ? 12 : 13;

    return {
      cardWidth,
      padX,
      padY: 10,
      suitW,
      suitH,
      suitGap,
      honorW,
      honorH,
      honorGap,
      captionSize,
      isLandscapeSplit: true,
      isDesktop: false,
    };
  }

  // Portrait phone / tablet: 12px horizontal margins, capped at 440px.
  const cardWidth = Math.min(viewportWidth - 24, 440);
  const padX = cardWidth >= 360 ? 12 : 8;
  const availInner = Math.max(220, cardWidth - padX * 2);
  const scale = Math.min(1, availInner / SUIT_ROW_NATURAL_W);
  const suitW = Math.floor(SUIT_NATURAL_W * scale);
  const suitH = Math.round(SUIT_NATURAL_H * (suitW / SUIT_NATURAL_W));
  const suitGap = scale < 0.85 ? 2 : SUIT_NATURAL_GAP;
  const honorW = Math.floor(HONOR_NATURAL_W * scale);
  const honorH = Math.round(HONOR_NATURAL_H * (honorW / HONOR_NATURAL_W));
  const honorGap = scale < 0.85 ? 6 : HONOR_NATURAL_GAP;
  const captionSize = scale < 0.8 ? 12 : 13;

  return {
    cardWidth,
    padX,
    padY: 10,
    suitW,
    suitH,
    suitGap,
    honorW,
    honorH,
    honorGap,
    captionSize,
    isLandscapeSplit: false,
    isDesktop: false,
  };
}

function HideIcon({ color }: { color: string }) {
  return (
    <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
      <Path
        d="M3 3l18 18M10.58 10.58a2 2 0 0 0 2.83 2.83M9.88 5.09A9.77 9.77 0 0 1 12 4.86c5.05 0 9.27 3.11 10.75 7.14a11.34 11.34 0 0 1-3.16 4.49M6.61 6.61A11.4 11.4 0 0 0 1.25 12c1.48 4.03 5.7 7.14 10.75 7.14 1.85 0 3.6-.42 5.14-1.17"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function PrintIcon({ color }: { color: string }) {
  return (
    <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
      <Path
        d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Rect x={6} y={14} width={12} height={7} rx={1} stroke={color} strokeWidth={2} />
    </Svg>
  );
}

function PocketFaceRow({
  family,
  tileWidth,
  tileHeight,
  gap,
  captionSize,
  centered,
}: {
  family: FaceFamily;
  tileWidth: number;
  tileHeight: number;
  gap: number;
  captionSize: number;
  centered: boolean;
}) {
  const { t, locale } = useI18n();
  return (
    <View style={{ alignItems: centered ? 'center' : 'flex-start' }}>
      <Text
        {...webDataSet('pocketPrintHeading')}
        style={{
          ...TYPE.sans,
          fontSize: 11,
          lineHeight: 14,
          fontWeight: '600',
          letterSpacing: 1.4,
          textTransform: 'uppercase',
          color: MENU.gold,
          marginBottom: 4,
          textAlign: centered ? 'center' : 'left',
        }}
      >
        {localizedFamilyName(family.id, family.name, t)}
      </Text>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'nowrap',
          justifyContent: centered ? 'center' : 'flex-start',
          gap,
        }}
      >
        {family.faces.map((face) => (
          <View
            key={face}
            testID={`pocket-${face}`}
            style={{
              alignItems: 'center',
              minWidth: tileWidth,
            }}
          >
            <Tile tile={faceTile(face)} width={tileWidth} height={tileHeight} elevation="flat" />
            <Text
              numberOfLines={1}
              {...webDataSet('pocketPrintCaption')}
              style={{
                ...TYPE.sans,
                fontSize: captionSize,
                lineHeight: Math.round(captionSize * 1.2),
                fontWeight: '600',
                color: MENU.text,
                marginTop: 2,
                textAlign: 'center',
              }}
            >
              {pocketCaption(face, locale)}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function SectionHairline() {
  return (
    <View
      {...webDataSet('pocketPrintHairline')}
      style={{
        height: 1,
        backgroundColor: MENU.hairline,
        marginVertical: 4,
        alignSelf: 'stretch',
      }}
    />
  );
}

/**
 * Compact 34-tile pocket reference card for the `/tiles` route.
 * Supports portrait, phone landscape (two-column), centered desktop preview,
 * screenshot mode (`hidden`), and single-page A6 web printing.
 */
export function TilePocketCard({ hidden, onToggle }: TilePocketCardProps) {
  const guide = TILE_GUIDE[useI18n().locale];
  usePocketPrintStyles();

  const { width, height } = useWindowDimensions();
  const isLandscape = useIsLandscape();
  const metrics = useMemo(
    () => computeCardMetrics(width, height, isLandscape),
    [width, height, isLandscape],
  );

  const suitFamilies = useMemo(() => pickFamilies(SUIT_ORDER), []);
  const honorFamilies = useMemo(() => pickFamilies(HONOR_ORDER), []);

  const cardSurfaceStyle: ViewStyle = {
    width: metrics.cardWidth,
    marginHorizontal: 12,
    paddingHorizontal: metrics.padX,
    paddingVertical: metrics.padY,
    backgroundColor: MENU.void1,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: MENU.hairline,
    boxShadow: MENU.shadow,
  };

  const cardContent = (
    <View testID="pocket-card" style={cardSurfaceStyle}>
      <Text
        {...webDataSet('pocketPrintTitle')}
        style={{
          ...TYPE.serif,
          fontSize: 19,
          lineHeight: 23,
          color: MENU.text,
          textAlign: 'center',
        }}
      >
        Mahjong Tile Reference
      </Text>

      <SectionHairline />

      {metrics.isLandscapeSplit ? (
        <View
          {...webDataSet('pocketPrintStack')}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <View {...webDataSet('pocketPrintColumn')} style={{ alignItems: 'flex-start' }}>
            {suitFamilies.map((family, index) => (
              <View key={family.id} style={{ alignSelf: 'stretch' }}>
                {index > 0 && <SectionHairline />}
                <PocketFaceRow
                  family={family}
                  tileWidth={metrics.suitW}
                  tileHeight={metrics.suitH}
                  gap={metrics.suitGap}
                  captionSize={metrics.captionSize}
                  centered={false}
                />
              </View>
            ))}
          </View>

          <View
            {...webDataSet('pocketPrintHairline', 'pocketPrintDivider')}
            style={{
              width: 1,
              alignSelf: 'stretch',
              backgroundColor: MENU.hairline,
              marginHorizontal: 8,
            }}
          />

          <View
            {...webDataSet('pocketPrintColumn')}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
          >
            {honorFamilies.map((family, index) => (
              <View key={family.id} style={{ alignSelf: 'stretch', alignItems: 'center' }}>
                {index > 0 && <SectionHairline />}
                <PocketFaceRow
                  family={family}
                  tileWidth={metrics.honorW}
                  tileHeight={metrics.honorH}
                  gap={metrics.honorGap}
                  captionSize={metrics.captionSize}
                  centered
                />
              </View>
            ))}
          </View>
        </View>
      ) : (
        <View>
          {suitFamilies.map((family, index) => (
            <View key={family.id}>
              {index > 0 && <SectionHairline />}
              <PocketFaceRow
                family={family}
                tileWidth={metrics.suitW}
                tileHeight={metrics.suitH}
                gap={metrics.suitGap}
                captionSize={metrics.captionSize}
                centered
              />
            </View>
          ))}

          {honorFamilies.map((family) => (
            <View key={family.id}>
              <SectionHairline />
              <PocketFaceRow
                family={family}
                tileWidth={metrics.honorW}
                tileHeight={metrics.honorH}
                gap={metrics.honorGap}
                captionSize={metrics.captionSize}
                centered
              />
            </View>
          ))}
        </View>
      )}
    </View>
  );

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{
        flexGrow: 1,
        alignItems: 'center',
        justifyContent: hidden ? 'center' : 'flex-start',
        paddingTop: hidden ? 8 : 4,
        paddingBottom: hidden ? 8 : 20,
      }}
      showsVerticalScrollIndicator={false}
    >
      {!hidden && (
        <View
          style={{
            width: metrics.cardWidth,
            marginHorizontal: 12,
            marginBottom: 8,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 8,
          }}
        >
          <Pressable
            testID="pocket-hide"
            onPress={onToggle}
            accessibilityRole="button"
            accessibilityLabel={guide.hideControls}
            style={({ pressed }) => ({
              ...glass({ quiet: true, radius: 12, flat: true }),
              minHeight: 44,
              paddingHorizontal: 14,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              backgroundColor: pressed ? MENU.fillHi : MENU.glassQuiet,
            })}
          >
            <HideIcon color={MENU.text} />
            <Text
              style={{
                ...TYPE.sans,
                fontSize: 13,
                fontWeight: CONTROL_WEIGHT,
                color: MENU.text,
              }}
            >
              {guide.hideControls}
            </Text>
          </Pressable>

          {Platform.OS === 'web' && metrics.isDesktop && (
            <Pressable
              testID="pocket-print"
              onPress={triggerPocketPrint}
              accessibilityRole="button"
              accessibilityLabel={guide.printCard}
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: 14,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: MENU.gold,
                backgroundColor: pressed ? MENU.goldHi : MENU.gold,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
              })}
            >
              <PrintIcon color={MENU.goldInk} />
              <Text
                style={{
                  ...TYPE.sans,
                  fontSize: 13,
                  fontWeight: '700',
                  color: MENU.goldInk,
                }}
              >
                {guide.printCard}
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {hidden ? (
        <Pressable
          onPress={onToggle}
          accessibilityRole="button"
          accessibilityLabel={guide.showControls}
          style={{
            flexGrow: 1,
            width: '100%',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {cardContent}
        </Pressable>
      ) : (
        cardContent
      )}
    </ScrollView>
  );
}
