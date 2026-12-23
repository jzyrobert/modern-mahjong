import type { Seat } from '@mahjong/game-logic';
import type { MatchSummary } from '@mahjong/protocol';
import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { Modal } from '../Modal';
import { GlassButton, GoldButton } from '../menu/MenuButtons';
import { TrophyIcon } from '../menu/icons';
import { MENU, TYPE } from '../menu/theme';
import { SheetBody } from './SheetBody';
import { GLASS_SHEET } from './sheetTheme';

interface MatchSummaryModalProps {
  open: boolean;
  summary: MatchSummary | null;
  mySeat: Seat | null;
  onClose: () => void;
  onLeave: () => void;
  /** Host-only rematch callback sending `startHand` with `resetMatch: true`. */
  onRematch?: (() => void) | undefined;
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
}: MatchSummaryModalProps) {
  const { t } = useI18n();
  if (!summary) return null;

  const formatLabel =
    summary.matchLength === 'full'
      ? t.podiumFullMatchComplete
      : summary.matchLength === 'east'
        ? t.podiumEastMatchComplete
        : t.podiumMatchSummary;

  return (
    <Modal
      open={open}
      title={t.matchSummaryTitle}
      onClose={onClose}
      variant="glass"
      placement="center"
      maxWidth={480}
    >
      <SheetBody
        theme="glass"
        testID="match-summary-modal"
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
            {`${summary.totalHands} hands · ${summary.draws} draws · ${summary.windsCompleted} wind${summary.windsCompleted === 1 ? '' : 's'} played`}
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
                    {isYou ? `${row.displayName} (You)` : row.displayName}
                  </Text>
                  <Text style={[TYPE.small, { color: G.text2 }]}>
                    {`${row.wins} win${row.wins === 1 ? '' : 's'} (${row.selfDrawWins} self-draw) · best ${row.highestFaan}番`}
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

        <View
          style={{ flexDirection: 'row', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}
        >
          <GlassButton size="md" onPress={onClose}>
            {t.podiumBackToTable}
          </GlassButton>
          {onRematch ? (
            <GoldButton size="md" testID="rematch-button" onPress={onRematch}>
              {t.podiumRematch}
            </GoldButton>
          ) : null}
          <GlassButton size="md" onPress={onLeave}>
            {t.menuLeaveMatch}
          </GlassButton>
        </View>
      </SheetBody>
    </Modal>
  );
}
