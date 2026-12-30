import type { Tile as MTile } from '@mahjong/game-logic';
import { tileId } from '@mahjong/game-logic';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { useGame } from '../../state/game';
import { MENU } from '../menu/theme';
import { Tile } from '../Tile';
import { useChineseFont } from '../tableMarks';
import { GLASS_SHEET } from './sheetTheme';
import { TenpaiPreview } from './TenpaiPreview';

interface ReadyHandBadgeProps {
  /** Distinct wait faces (`waitTiles` output). Empty → component returns null. */
  waits: readonly MTile[];
  /** Optional sizing override — defaults to 24 × 33 unless a compact host overrides it. */
  tileWidth?: number;
  tileHeight?: number;
  /**
   * Compact 40 px-tall footer variant (18 px 聽, no READY label,
   * tighter pads) for the phone portrait footer row, where it stands in
   * for the sort control during a claim window.
   */
  dense?: boolean;
  /** Show how many tiles win instead of the tiles, where a claim needs the room. */
  countOnly?: boolean;
  /**
   * Desktop footer variant — 28 px 聽, 13 px READY and wider pads, so
   * the badge reads from the hand's centre rather than as a footnote in
   * a corner.
   */
  large?: boolean;
  /**
   * The upright 3D table's: a full 44 px touch target with a thin rim and no
   * glow. In English it has the word in place of 聽 (`denseReadySize`).
   */
  quiet?: boolean;
}

const G = GLASS_SHEET;
const DEFAULT_TILE_W = 24;
const DEFAULT_TILE_H = 33;

/**
 * Compact pill rendered above the user's hand when their concealed hand
 * is tenpai (聽牌 — shanten 0). Shows the gold "聽" glyph plus a row of
 * mini-tile thumbnails for every face that would complete the hand.
 * Tapping the badge opens `TenpaiPreview` with live remaining copy counts
 * and exact Ron / Self-Draw faan breakdowns.
 *
 * Returns null when there are no waits so the surrounding flex layout
 * collapses without a leftover empty row.
 */
export function ReadyHandBadge({
  waits,
  tileWidth,
  tileHeight,
  dense = false,
  countOnly = false,
  large = false,
  quiet = false,
}: ReadyHandBadgeProps) {
  const { m, locale } = useI18n();
  const chineseFont = useChineseFont();
  const [previewOpen, setPreviewOpen] = useState(false);
  const state = useGame((s) => s.state);
  const you = useGame((s) => s.you);
  if (waits.length === 0) return null;
  const canPreview = state !== null && typeof you === 'number';
  const tight = dense;
  // English has the word for a system that can't show the character, and alone
  // on the quiet badge, where 聽 by itself would not say what it does.
  const showGlyph = locale !== 'en' || (chineseFont && !quiet);
  const big = large && !dense;
  const tw = tileWidth ?? DEFAULT_TILE_W;
  const th = tileHeight ?? DEFAULT_TILE_H;
  return (
    <>
      <Pressable
        testID="ready-hand-badge"
        disabled={!canPreview}
        onPress={() => setPreviewOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={m.readyHandHint(waits.length)}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          alignSelf: 'flex-start',
          gap: tight ? 8 : 12,
          paddingVertical: tight ? 4 : big ? 8 : 7,
          paddingHorizontal: tight ? 10 : big ? 18 : 14,
          borderWidth: 1,
          ...(quiet
            ? {
                minHeight: 44,
                alignContent: 'center',
                borderRadius: 12,
                backgroundColor: MENU.fill,
                borderColor: MENU.goldEdge,
              }
            : {
                borderRadius: 999,
                backgroundColor: MENU.glassBg,
                borderColor: 'rgba(216, 168, 90, 0.75)',
                boxShadow:
                  '0px 0px 0px 3px rgba(216,168,90,0.14), 0px 0px 24px rgba(216,168,90,0.3), 0px 12px 40px rgba(0,0,0,0.35)',
              }),
          flexShrink: 1,
          flexWrap: 'wrap',
          rowGap: 4,
          opacity: pressed ? 0.9 : 1,
        })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          {showGlyph ? (
            <Text
              style={{
                fontFamily: 'Noto Serif TC',
                fontSize: tight ? 18 : big ? 28 : 22,
                lineHeight: tight ? 22 : big ? 32 : 26,
                fontWeight: '900',
                color: quiet ? G.text : G.gold,
              }}
            >
              {locale === 'en' || tight ? m.readyGlyph : m.readyHand}
            </Text>
          ) : null}
          {showGlyph && (tight || locale !== 'en') ? null : (
            <Text
              style={{
                fontSize: big ? 13 : 11,
                fontWeight: '900',
                color: G.text,
                letterSpacing: big ? 2.4 : 2,
              }}
            >
              {m.readyHand}
            </Text>
          )}
        </View>
        {countOnly ? (
          <Text style={{ fontSize: 14, lineHeight: 22, fontWeight: '800', color: G.text }}>
            {waits.length}
          </Text>
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
            {waits.map((tile) => (
              <Tile key={tileId(tile)} tile={tile} width={tw} height={th} />
            ))}
          </View>
        )}
      </Pressable>
      {canPreview ? (
        <TenpaiPreview
          open={previewOpen}
          onClose={() => setPreviewOpen(false)}
          state={state}
          seat={you}
        />
      ) : null}
    </>
  );
}
