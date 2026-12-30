import type { Seat } from '@mahjong/game-logic';
import type { MatchSummary } from '@mahjong/protocol';
import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { Modal } from '../Modal';
import { TrophyIcon } from '../menu/icons';
import { GlassButton, GoldButton } from '../menu/MenuButtons';
import { MENU, TYPE } from '../menu/theme';
import { SheetBody } from './SheetBody';
import { GLASS_SHEET } from './sheetTheme';
import type { ThumbSide } from './thumbHelpers';

interface MatchSummaryModalProps {
  open: boolean;
  summary: MatchSummary | null;
  mySeat: Seat | null;
  onClose: () => void;
  onLeave: () => void;
  /** Host-only rematch callback sending `startHand` with `resetMatch: true`. */
  onRematch?: (() => void) | undefined;
  /** One-handed play: a bottom sheet whose actions stay in view, Rematch lowest. */
  thumbSide?: ThumbSide | null;
}

const G = GLASS_SHEET;
const RANK_COLORS = ['#e7bc72', '#d0d7de', '#d29368', 'rgba(245,239,224,0.55)'] as const;

/**
 * Celebratory match-end podium shown when a structured East (`east`) or
 * Four-Wind (`full`) match completes and the server delivers `matchSummary`.
 */
export function MatchSummaryModal({
  open,
  summary,
  mySeat,
  onClose,
  onLeave,
  onRematch,
  thumbSide = null,
}: MatchSummaryModalProps) {
  const { t, m } = useI18n();
  if (!summary) return null;

  const formatLabel =
    summary.matchLength === 'full'
      ? t.podiumFullMatchComplete
      : summary.matchLength === 'east'
        ? t.podiumEastMatchComplete
        : t.podiumMatchSummary;

  const back = (
    <GlassButton size="md" onPress={onClose}>
      {t.podiumBackToTable}
    </GlassButton>
  );
  const rematch = onRematch ? (
    <GoldButton
      size="md"
      testID="rematch-button"
      onPress={onRematch}
      {...(thumbSide && { style: { flexBasis: '100%' as const } })}
    >
      {t.podiumRematch}
    </GoldButton>
  ) : null;
  const actions = (
    <View
      style={
        thumbSide
          ? {
              flexDirection: thumbSide === 'right' ? 'row-reverse' : 'row',
              // Reversed, the first line is the lowest.
              flexWrap: 'wrap-reverse',
              gap: 8,
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderTopWidth: 1,
              borderColor: G.hairline,
            }
          : { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }
      }
    >
      {thumbSide ? rematch : back}
      {thumbSide ? back : rematch}
      <GlassButton size="md" onPress={onLeave}>
        {t.menuLeaveMatch}
      </GlassButton>
    </View>
  );

  return (
    <Modal
      open={open}
      title={t.matchSummaryTitle}
      onClose={onClose}
      placement={thumbSide ? 'bottom' : 'center'}
      thumbSide={thumbSide}
      maxWidth={480}
    >
      <SheetBody
        testID="match-summary-modal"
        footer={thumbSide ? actions : null}
        contentContainerStyle={{
          padding: 18,
          paddingBottom: 24,
          gap: 16,
        }}
      >
        <View style={{ alignItems: 'center', gap: 6 }}>
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: MENU.goldTint,
              borderWidth: 1,
              borderColor: MENU.goldEdge,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <TrophyIcon size={22} color={MENU.goldHi} />
          </View>
          <Text style={[TYPE.label, { color: MENU.goldHi }]}>{formatLabel}</Text>
          <Text style={[TYPE.small, { color: G.text2 }]}>
            {m.summaryTotals(summary.totalHands, summary.draws, summary.windsCompleted)}
          </Text>
        </View>

        <View style={{ gap: 8 }}>
          {summary.standings.map((row, idx) => {
            const isYou = mySeat !== null && row.seat === mySeat;
            const rankColor = RANK_COLORS[idx] ?? G.text2;
            const scoreStr = row.score > 0 ? `+${row.score}` : String(row.score);
            return (
              <View
                key={row.seat}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  borderRadius: 12,
                  backgroundColor:
                    idx === 0
                      ? 'rgba(216,168,90,0.16)'
                      : isYou
                        ? 'rgba(255,255,255,0.07)'
                        : G.surface,
                  borderWidth: 1,
                  borderColor:
                    idx === 0 ? MENU.goldEdge : isYou ? 'rgba(255,255,255,0.22)' : G.hairline,
                }}
              >
                <Text
                  style={[
                    TYPE.mono,
                    {
                      width: 24,
                      fontSize: 15,
                      fontWeight: '900',
                      color: rankColor,
                      textAlign: 'center',
                    },
                  ]}
                >
                  {`#${idx + 1}`}
                </Text>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text
                    style={{ fontSize: 14, fontWeight: '800', color: G.text }}
                    numberOfLines={1}
                  >
                    {isYou ? m.nameIsYou(row.displayName) : row.displayName}
                  </Text>
                  <Text style={[TYPE.small, { color: G.text2 }]}>
                    {m.summaryRow(row.wins, row.selfDrawWins, row.highestFaan)}
                  </Text>
                </View>
                <Text
                  style={[
                    TYPE.mono,
                    {
                      fontSize: 16,
                      fontWeight: '900',
                      color: row.score >= 0 ? MENU.goldHi : '#eb8f80',
                    },
                  ]}
                >
                  {scoreStr}
                </Text>
              </View>
            );
          })}
        </View>

        {thumbSide ? null : actions}
      </SheetBody>
    </Modal>
  );
}
