import type { FaanBreakdown, HandResult, Tile as MTile, Seat } from '@mahjong/game-logic';
import { sortHand } from '@mahjong/game-logic';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useI18n } from '../i18n';
import { patternName } from '../i18n/patterns';
import { faanLimitNote } from './faanLimit';
import { Modal } from './Modal';
import { SheetBody } from './match/SheetBody';
import { GLASS_SHEET, microLabel } from './match/sheetTheme';
import { resolveScoreRuleTooltip } from './scoreRuleTooltip';
import { Tile } from './Tile';

type WinResult = Extract<HandResult, { kind: 'win' }>;

interface ScoringBreakdownModalProps {
  open: boolean;
  onClose: () => void;
  result: WinResult;
  faanMin: number;
  /** Display name of a seat; `null` for the player reading the dialog. */
  nameOf: (seat: Seat) => string | null;
}

/**
 * Per-pattern faan breakdown shown when a hand resolves to `kind: 'win'`.
 * Each row carries the pattern name (Chinese), English gloss, the tiles that
 * triggered it (rendered as small face-up `<Tile>`s), and the faan delta.
 * The total row at the bottom shows `result.faan`, with a note when the
 * table's faan cap cut it below the sum of the rows.
 *
 * Opens via `ResultPanel` when the active result is a win.
 */
export function ScoringBreakdownModal({
  open,
  onClose,
  result,
  faanMin,
  nameOf,
}: ScoringBreakdownModalProps) {
  const { winner, from, selfDraw, tile, faan, breakdown } = result;
  const { locale, m } = useI18n();
  const winnerName = nameOf(winner);
  const limitNote = faanLimitNote(faan, breakdown, locale);
  const P = GLASS_SHEET;
  return (
    <Modal
      open={open}
      title={m.winTitle(winnerName === null ? m.youWin : m.wins(winnerName), faan)}
      onClose={onClose}
      maxWidth={520}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingHorizontal: 18,
          paddingTop: 14,
          paddingBottom: 12,
        }}
      >
        <Text style={{ ...microLabel(P.text2), flex: 1, lineHeight: 15 }}>
          {selfDraw ? m.selfDraw : m.discardedBy(nameOf(from))}
          {' · '}
          {m.minFaanIs(faanMin)}
        </Text>
        <View
          style={{
            padding: 3,
            borderRadius: 6,
            backgroundColor: 'rgba(216,168,90,0.22)',
            borderWidth: 1,
            borderColor: P.gold,
            boxShadow: '0 0 12px rgba(216,168,90,0.5)',
          }}
        >
          <Tile tile={tile} width={28} height={38} />
        </View>
      </View>

      <SheetBody
        testID="breakdown-body"
        contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 8, gap: 8 }}
        footer={
          breakdown.length > 0 ? (
            // Pinned under the scroll region so the total is reachable
            // however many patterns fired — on a landscape phone it
            // used to sit below the fold with nothing to say so.
            <View
              testID="breakdown-total"
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                borderTopWidth: 1,
                borderColor: P.goldBorder,
                paddingTop: 10,
                paddingBottom: 16,
                marginHorizontal: 18,
              }}
            >
              <Text style={microLabel(P.text)}>{m.total}</Text>
              {limitNote ? (
                <Text
                  testID="breakdown-limit"
                  style={{
                    flex: 1,
                    paddingHorizontal: 10,
                    textAlign: 'right',
                    fontSize: 12,
                    fontWeight: '600',
                    color: P.text2,
                  }}
                >
                  {limitNote}
                </Text>
              ) : null}
              <Text
                style={{
                  fontSize: 18,
                  fontWeight: '800',
                  color: P.gold,
                  fontVariant: ['tabular-nums'],
                }}
              >
                +{faan}
              </Text>
            </View>
          ) : null
        }
      >
        {breakdown.length === 0 ? (
          <Text
            style={{
              fontSize: 12,
              color: P.text2,
              fontWeight: '500',
              paddingVertical: 8,
            }}
          >
            {m.baseHandOnly}
          </Text>
        ) : (
          breakdown.map((b, i) => (
            <BreakdownRow
              // biome-ignore lint/suspicious/noArrayIndexKey: `name` alone isn't unique because the engine can emit duplicate-named entries
              key={`${b.name}-${i}`}
              entry={b}
            />
          ))
        )}
      </SheetBody>
    </Modal>
  );
}

function BreakdownRow({ entry }: { entry: FaanBreakdown }) {
  const { locale } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const tooltip = resolveScoreRuleTooltip(entry.name, locale);
  const P = GLASS_SHEET;
  // Sort the per-entry tiles into canonical hand-display order
  // (man < pin < sou < honors; rank ascending within suit). The engine
  // emits tiles in iteration order — concealed-then-exposed for full-
  // hand patterns like 清一色 / 天糊, which surface unsorted runs that
  // are hard for the user to read as "1-2-3, 4-5-6". Sorting here is
  // purely cosmetic; the engine's data shape is unchanged.
  const tiles = sortHand(entry.tiles);
  return (
    <View
      style={{
        gap: 8,
        paddingVertical: 10,
        borderBottomWidth: 1,
        borderColor: P.hairline,
      }}
    >
      <Pressable
        testID={`breakdown-entry-${entry.name}`}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        disabled={!tooltip}
        onPress={() => setExpanded((prev) => !prev)}
        style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}
      >
        <Text
          style={{
            fontFamily: P.serif,
            fontSize: 16,
            fontWeight: '700',
            color: P.text,
          }}
        >
          {patternName(entry.name, locale)}
        </Text>
        <Text
          style={{
            fontSize: 12,
            color: P.text2,
            fontWeight: '500',
            flex: 1,
          }}
        >
          {locale === 'en' ? entry.english : null}
        </Text>
        <Text
          style={{
            fontSize: 14,
            fontWeight: '800',
            color: P.gold,
            fontVariant: ['tabular-nums'],
          }}
        >
          +{entry.faan}
        </Text>
        {tooltip ? (
          <Text
            style={{
              fontSize: 11,
              fontWeight: '800',
              color: P.text3,
            }}
          >
            {expanded ? '▴' : '▾'}
          </Text>
        ) : null}
      </Pressable>
      {expanded && tooltip ? (
        <View
          testID="score-entry-explanation"
          style={{
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderRadius: 8,
            backgroundColor: P.surface,
            borderWidth: 1,
            borderColor: P.goldBorder,
            gap: 2,
          }}
        >
          <Text
            style={{
              fontSize: 10,
              fontWeight: '800',
              letterSpacing: 0.4,
              color: P.gold,
            }}
          >
            {tooltip.categoryLabel}
          </Text>
          <Text
            style={{
              fontSize: 12,
              lineHeight: 17,
              color: P.text2,
              fontWeight: '500',
            }}
          >
            {tooltip.summary}
          </Text>
        </View>
      ) : null}
      {tiles.length > 0 ? (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 3,
            padding: 6,
            borderRadius: 8,
            backgroundColor: P.feltCard,
            borderWidth: 1,
            borderColor: P.feltCardBorder,
            alignSelf: 'flex-start',
          }}
        >
          {tiles.map((t: MTile, i: number) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: sorted tile order is positional; duplicates of the same face are intentional
            <Tile key={i} tile={t} width={20} height={28} />
          ))}
        </View>
      ) : null}
    </View>
  );
}
