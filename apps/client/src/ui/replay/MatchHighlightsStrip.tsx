import type { Seat } from '@mahjong/game-logic';
import { Pressable, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { highlightText } from '../../i18n/highlights';
import { GLASS_SHEET } from '../match/sheetTheme';
import { MENU, TYPE } from '../menu/theme';
import {
  type MappedMatchHighlight,
  formatHighlightKindLabel,
  formatHighlightMeta,
  getHighlightPalette,
} from './highlightsHelpers';

const G = GLASS_SHEET;

interface MatchHighlightsStripProps {
  highlights: readonly MappedMatchHighlight[];
  nameFor: (seat: Seat) => string;
  onJump: (visibleCursor: number) => void;
  testID?: string;
}

/**
 * Jumpable match highlights strip powered by `extractMatchHighlights`:
 * surfaces big hands, clutch wins, tenpai races, turning points, and bold folds
 * with one-tap scrubbing straight to the highlight frame.
 */
export function MatchHighlightsStrip({
  highlights,
  nameFor,
  onJump,
  testID = 'replay-highlights-strip',
}: MatchHighlightsStripProps) {
  const { t, m, r, locale, claims } = useI18n();
  if (highlights.length === 0) return null;

  return (
    <View testID={testID} style={{ gap: 8 }}>
      <Text style={TYPE.label}>{t.replayHighlightsTitle}</Text>
      <View style={{ gap: 8 }}>
        {highlights.map((highlight, idx) => {
          const palette = getHighlightPalette(highlight.kind);
          const kindLabel = formatHighlightKindLabel(highlight.kind, t);
          const metaLabel = formatHighlightMeta(highlight, { r, m });
          const { headline, detail } = highlightText(highlight, locale, claims, nameFor);
          return (
            <Pressable
              key={highlight.id}
              testID={`replay-highlight-${idx}`}
              onPress={() => onJump(highlight.visibleCursor)}
              accessibilityRole="button"
              accessibilityLabel={m.labelled(kindLabel, headline)}
              style={({ pressed }) => ({
                padding: 10,
                borderRadius: 10,
                backgroundColor: pressed ? G.surfaceHi : G.surface,
                borderWidth: 1,
                borderColor: palette.border,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              })}
            >
              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 6,
                  }}
                >
                  <View
                    style={{
                      paddingHorizontal: 7,
                      paddingVertical: 2,
                      borderRadius: 999,
                      backgroundColor: palette.bg,
                      borderWidth: 1,
                      borderColor: palette.border,
                    }}
                  >
                    <Text style={{ fontSize: 10, fontWeight: '800', color: palette.color }}>
                      {kindLabel}
                    </Text>
                  </View>
                  <Text style={[TYPE.mono, { fontSize: 10, fontWeight: '700', color: G.text2 }]}>
                    {metaLabel}
                  </Text>
                </View>
                <Text style={{ fontSize: 12, fontWeight: '800', color: G.text }} numberOfLines={1}>
                  {headline}
                </Text>
                <Text style={[TYPE.small, { color: G.text2 }]} numberOfLines={2}>
                  {detail}
                </Text>
              </View>
              <Text style={{ fontSize: 12, fontWeight: '800', color: MENU.goldHi }}>
                {t.reviewJump}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
