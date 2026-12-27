import {
  classifyWaitShape,
  faceKey,
  type GameState,
  gradeTenpaiHand,
  type Seat,
  specialShapeOptionsFromRules,
  tenpaiWaitBreakdown,
} from '@mahjong/game-logic';
import { useMemo } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../../i18n';
import { patternName } from '../../i18n/patterns';
import { tileCode } from '../../i18n/tiles';
import { Modal } from '../Modal';
import { MENU, TYPE } from '../menu/theme';
import { Tile } from '../Tile';
import { SheetBody } from './SheetBody';
import { isWideSheetViewport } from './sheetLayout';
import { GLASS_SHEET } from './sheetTheme';
import {
  formatTenpaiGradeBadge,
  formatWaitStatus,
  getTenpaiGradePalette,
  resolveTenpaiCallout,
  summarizeTenpaiWaits,
  waitLimitLabel,
} from './tenpaiPreviewHelpers';
import { formatWaitShapeBadge } from './waitShapeLabels';

interface TenpaiPreviewProps {
  open: boolean;
  onClose: () => void;
  state: GameState;
  seat: Seat;
}

const G = GLASS_SHEET;

/**
 * Live Tenpai Faan Preview modal powered by `tenpaiWaitBreakdown(state, seat)`.
 * Shows every wait tile, remaining live copies, exact Ron / Self-Draw faan,
 * yaku patterns, and whether each wait satisfies `state.rules.faanMin`.
 */
export function TenpaiPreview({ open, onClose, state, seat }: TenpaiPreviewProps) {
  const { t, m, locale } = useI18n();
  const { width, height } = useWindowDimensions();
  const isDesktop = isWideSheetViewport(width, height);

  const entries = useMemo(
    () => (open ? tenpaiWaitBreakdown(state, seat) : []),
    [open, state, seat],
  );
  const waitShape = useMemo(
    () =>
      open
        ? classifyWaitShape({
            hand: state.hands[seat],
            exposedMelds: state.melds[seat].length,
            ...specialShapeOptionsFromRules(state.rules),
          })
        : null,
    [open, state, seat],
  );
  const summary = useMemo(() => summarizeTenpaiWaits(entries), [entries]);
  const tenpaiGrade = useMemo(
    () => (open ? gradeTenpaiHand(state, seat) : null),
    [open, state, seat],
  );
  const gradePalette = tenpaiGrade ? getTenpaiGradePalette(tenpaiGrade.grade) : null;
  const gradeCallout = useMemo(
    () => (tenpaiGrade ? resolveTenpaiCallout(tenpaiGrade, summary, t) : null),
    [tenpaiGrade, summary, t],
  );

  return (
    <Modal
      open={open}
      title={t.tenpaiPreviewTitle}
      onClose={onClose}
      variant="glass"
      placement={isDesktop ? 'right' : 'bottom'}
      maxWidth={isDesktop ? 420 : 540}
    >
      <SheetBody
        theme="glass"
        testID="tenpai-preview-modal"
        contentContainerStyle={{
          padding: isDesktop ? 18 : 14,
          paddingBottom: 26,
          gap: 14,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            padding: 12,
            borderRadius: 12,
            backgroundColor: G.surface,
            borderWidth: 1,
            borderColor: G.hairline,
          }}
        >
          <View>
            <Text style={TYPE.label}>{t.tenpaiLiveTiles}</Text>
            <Text style={[TYPE.mono, { fontSize: 18, fontWeight: '800', color: MENU.goldHi }]}>
              {`${summary.totalLiveCopies} ${t.tenpaiLeftSuffix}`}
            </Text>
          </View>
          {tenpaiGrade && gradePalette ? (
            <View
              testID="tenpai-grade-badge"
              style={{
                maxWidth: '100%',
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 999,
                backgroundColor: gradePalette.bg,
                borderWidth: 1,
                borderColor: gradePalette.border,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: '800', color: gradePalette.color }}>
                {formatTenpaiGradeBadge(
                  tenpaiGrade,
                  t,
                  waitLimitLabel(entries, state.rules.faanMin, t),
                )}
              </Text>
            </View>
          ) : null}
          {waitShape ? (
            <View
              testID="tenpai-wait-shape"
              style={{
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 999,
                backgroundColor: MENU.goldTint,
                borderWidth: 1,
                borderColor: MENU.goldEdge,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: '800', color: MENU.goldHi }}>
                {formatWaitShapeBadge(waitShape.kind, locale)}
              </Text>
            </View>
          ) : null}
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={TYPE.label}>{t.tenpaiTableMin}</Text>
            <Text style={[TYPE.mono, { fontSize: 15, fontWeight: '800', color: G.text }]}>
              {`${state.rules.faanMin} ${t.tenpaiFaanUnit}`}
            </Text>
          </View>
        </View>

        {gradeCallout && gradePalette ? (
          <View
            testID="tenpai-grade-callout"
            style={{
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 10,
              backgroundColor: gradePalette.bg,
              borderWidth: 1,
              borderColor: gradePalette.border,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: '700', color: gradePalette.color }}>
              {gradeCallout}
            </Text>
          </View>
        ) : null}

        <View style={{ gap: 10 }}>
          {entries.map((entry) => {
            const dead = entry.remainingCopies === 0;
            const blocked = !entry.meetsFaanMin;
            const limit = waitLimitLabel([entry], state.rules.faanMin, t);
            return (
              <View
                key={faceKey(entry.face)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  padding: 12,
                  borderRadius: 12,
                  backgroundColor: G.surface,
                  borderWidth: 1,
                  borderColor: dead
                    ? 'rgba(235,143,128,0.4)'
                    : blocked
                      ? 'rgba(240,178,122,0.4)'
                      : MENU.goldEdge,
                  opacity: dead ? 0.65 : 1,
                }}
              >
                <Tile tile={entry.face} width={36} height={50} />
                <View style={{ flex: 1, gap: 4 }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <Text style={{ fontSize: 14, fontWeight: '800', color: G.text }}>
                      {tileCode(entry.face, locale)}
                    </Text>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '800',
                        color: dead
                          ? '#eb8f80'
                          : blocked
                            ? '#f0b27a'
                            : limit
                              ? MENU.goldHi
                              : '#6dd19c',
                      }}
                    >
                      {limit ?? t.tenpaiQualifies}
                    </Text>
                  </View>
                  <Text style={[TYPE.small, { color: G.text2 }]}>
                    {formatWaitStatus(entry, state.rules.faanMin, m)}
                  </Text>
                  {entry.tsumoEntries.length > 0 ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 2 }}>
                      {entry.tsumoEntries.map((f, i) => (
                        <View
                          // biome-ignore lint/suspicious/noArrayIndexKey: scoring entries can repeat a pattern name
                          key={`${f.name}-${i}`}
                          style={{
                            paddingHorizontal: 6,
                            paddingVertical: 2,
                            borderRadius: 6,
                            backgroundColor: 'rgba(255,255,255,0.06)',
                          }}
                        >
                          <Text style={{ fontSize: 10, fontWeight: '700', color: MENU.goldHi }}>
                            {`${patternName(f.name, locale)} +${f.faan}`}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      </SheetBody>
    </Modal>
  );
}
