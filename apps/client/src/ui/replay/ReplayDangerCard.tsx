import type { GameState, Seat } from '@mahjong/game-logic';
import { useMemo } from 'react';
import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { tileCode } from '../../i18n/tiles';
import type { ReplayHeader } from '../../replay/types';
import { Tile } from '../Tile';
import { COLORS } from '../colors';
import { GLASS_SHEET } from '../match/sheetTheme';
import { MENU, TYPE } from '../menu/theme';
import {
  DANGER_LEVEL_META,
  THREAT_PRESSURE_META,
  buildReplayDangerSnapshot,
  formatDangerLevel,
  formatDangerReason,
  formatThreatPressure,
  formatThreatSignal,
  formatThreatSuit,
} from './dangerHeatmapHelpers';
import { playerName } from './events';

interface ReplayDangerCardProps {
  state: GameState;
  viewerSeat: Seat;
  /** Whether `state` holds the viewer seat's real tiles. */
  handShown: boolean;
  header: ReplayHeader;
  theme?: 'glass' | 'paper';
  compact?: boolean;
  testID?: string;
}

const G = GLASS_SHEET;

/**
 * Compact per-frame Discard Danger Heatmap summary driven by
 * `computeDiscardDangerMap(state, viewerSeat)`. Surfaces:
 *   1. The frame's latest discard severity (`Very low`/`Low`/`Medium`/`High`),
 *      tactical reasons, and driving threat seats.
 *   2. Top high-danger live tiles against active opponent threats.
 *   3. Safest genbutsu / suji discards for the POV seat.
 */
export function ReplayDangerCard({
  state,
  viewerSeat,
  handShown,
  header,
  theme = 'glass',
  compact = false,
  testID = 'replay-danger-card',
}: ReplayDangerCardProps) {
  const { t, m, locale } = useI18n();
  const glass = theme === 'glass';
  const snapshot = useMemo(
    () => buildReplayDangerSnapshot(state, viewerSeat, handShown),
    [state, viewerSeat, handShown],
  );

  const seatName = (s: Seat) => playerName(header, s);
  const cardBg = glass ? 'rgba(14,20,17,0.92)' : 'rgba(255,250,238,0.96)';
  const borderColor = glass ? G.hairline : COLORS.hairline;
  const textPrimary = glass ? G.text : COLORS.ink;
  const textSecondary = glass ? G.text2 : COLORS.ink3;
  const tileW = compact ? 22 : 26;
  const tileH = compact ? 30 : 36;

  return (
    <View
      testID={testID}
      style={{
        padding: compact ? 10 : 12,
        borderRadius: 12,
        backgroundColor: cardBg,
        borderWidth: 1,
        borderColor,
        gap: compact ? 8 : 10,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <Text style={[TYPE.label, { color: glass ? MENU.goldHi : COLORS.red }]}>
          {t.replayDangerMap}
        </Text>
        {snapshot.activeThreatSeats.length > 0 ? (
          <Text style={[TYPE.small, { color: textSecondary }]} numberOfLines={1}>
            {m.labelled(
              t.replayDangerThreatsLabel,
              snapshot.activeThreatSeats
                .map(({ seat, flushSuit }) => {
                  if (!flushSuit) return seatName(seat);
                  const suit = locale === 'en' ? flushSuit : formatThreatSuit(flushSuit, locale);
                  return seatName(seat) + m.note(suit);
                })
                .join(locale === 'en' ? ', ' : '、'),
            )}
          </Text>
        ) : null}
      </View>

      {/* Latest discard assessment */}
      {snapshot.currentDiscard ? (
        <View
          testID="replay-danger-current"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            padding: 8,
            borderRadius: 10,
            backgroundColor: DANGER_LEVEL_META[snapshot.currentDiscard.assessment.level].bg,
            borderWidth: 1,
            borderColor: DANGER_LEVEL_META[snapshot.currentDiscard.assessment.level].border,
          }}
        >
          <Tile tile={snapshot.currentDiscard.tile} width={tileW} height={tileH} />
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
                flexWrap: 'wrap',
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: '800', color: textPrimary }}>
                {m.labelled(
                  t.replayDangerCurrentDiscard,
                  tileCode(snapshot.currentDiscard.tile, locale) +
                    m.note(seatName(snapshot.currentDiscard.from)),
                )}
              </Text>
              <Text
                style={[
                  TYPE.mono,
                  {
                    fontSize: 11,
                    fontWeight: '900',
                    color: DANGER_LEVEL_META[snapshot.currentDiscard.assessment.level].color,
                  },
                ]}
              >
                {`${formatDangerLevel(snapshot.currentDiscard.assessment.level, locale)} · ${snapshot.currentDiscard.assessment.score}`}
              </Text>
            </View>
            {snapshot.currentDiscard.assessment.reasons.length > 0 ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
                {snapshot.currentDiscard.assessment.reasons.map((r) => (
                  <View
                    key={r}
                    style={{
                      paddingHorizontal: 6,
                      paddingVertical: 2,
                      borderRadius: 6,
                      backgroundColor: glass ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
                    }}
                  >
                    <Text style={{ fontSize: 10, fontWeight: '700', color: textPrimary }}>
                      {formatDangerReason(r, locale)}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Opponent tenpai pressure meters (elevated / critical only) */}
      {snapshot.elevatedOpponentThreats.length > 0 ? (
        <View style={{ gap: 6 }} testID="replay-opponent-threats">
          <Text
            style={[TYPE.small, { fontWeight: '700', color: glass ? MENU.goldHi : COLORS.red }]}
          >
            {t.replayOpponentPressure}
          </Text>
          <View style={{ gap: 6 }}>
            {snapshot.elevatedOpponentThreats.map((th) => {
              const meta = THREAT_PRESSURE_META[th.pressureLevel];
              const pct = Math.max(0, Math.min(100, Math.round(th.estimatedTenpaiPct)));
              return (
                <View
                  key={th.seat}
                  testID={`replay-opponent-threat-${th.seat}`}
                  style={{
                    padding: 8,
                    borderRadius: 10,
                    backgroundColor: meta.bg,
                    borderWidth: 1,
                    borderColor: meta.border,
                    gap: 5,
                  }}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={{ fontSize: 12, fontWeight: '800', color: textPrimary }}>
                        {seatName(th.seat)}
                      </Text>
                      <View
                        style={{
                          paddingHorizontal: 6,
                          paddingVertical: 1,
                          borderRadius: 999,
                          borderWidth: 1,
                          borderColor: meta.border,
                          backgroundColor: glass ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.65)',
                        }}
                      >
                        <Text style={{ fontSize: 10, fontWeight: '800', color: meta.color }}>
                          {formatThreatPressure(th.pressureLevel, locale)}
                        </Text>
                      </View>
                      {th.suspectedFlushSuit ? (
                        <View
                          style={{
                            paddingHorizontal: 6,
                            paddingVertical: 1,
                            borderRadius: 999,
                            backgroundColor: glass ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
                          }}
                        >
                          <Text style={{ fontSize: 10, fontWeight: '700', color: textPrimary }}>
                            {formatThreatSuit(th.suspectedFlushSuit, locale)}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text
                      style={[TYPE.mono, { fontSize: 11, fontWeight: '900', color: meta.color }]}
                    >
                      {`${pct}% ${t.replayTenpaiLikelihood}`}
                    </Text>
                  </View>

                  <View
                    style={{
                      height: 4,
                      borderRadius: 999,
                      backgroundColor: glass ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
                      overflow: 'hidden',
                    }}
                  >
                    <View
                      style={{
                        height: 4,
                        width: `${pct}%`,
                        borderRadius: 999,
                        backgroundColor: meta.color,
                      }}
                    />
                  </View>

                  {th.signals.length > 0 ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
                      {th.signals.slice(0, 3).map((sig) => (
                        <View
                          key={sig}
                          style={{
                            paddingHorizontal: 6,
                            paddingVertical: 2,
                            borderRadius: 6,
                            backgroundColor: glass ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
                          }}
                        >
                          <Text style={{ fontSize: 10, fontWeight: '700', color: textPrimary }}>
                            {formatThreatSignal(sig, locale)}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      {/* Top high-danger live tiles */}
      {snapshot.highestDangerTiles.length > 0 ? (
        <View style={{ gap: 6 }} testID="replay-danger-high-risk">
          <Text style={[TYPE.small, { fontWeight: '700', color: '#eb8f80' }]}>
            {t.replayDangerHighRisk}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {snapshot.highestDangerTiles.map((entry) => {
              const meta = DANGER_LEVEL_META[entry.level];
              return (
                <View
                  key={entry.face}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    paddingHorizontal: 6,
                    paddingVertical: 4,
                    borderRadius: 8,
                    backgroundColor: meta.bg,
                    borderWidth: 1,
                    borderColor: meta.border,
                  }}
                >
                  <Tile tile={entry.tile} width={20} height={28} />
                  <View>
                    <Text style={{ fontSize: 10, fontWeight: '800', color: meta.color }}>
                      {formatDangerLevel(entry.level, locale)}
                    </Text>
                    <Text style={[TYPE.mono, { fontSize: 9, color: textSecondary }]}>
                      {entry.score}
                    </Text>
                  </View>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      {/* Safest genbutsu / suji tiles */}
      {snapshot.safestTiles.length > 0 ? (
        <View style={{ gap: 6 }} testID="replay-danger-safest">
          <Text style={[TYPE.small, { fontWeight: '700', color: '#6dd19c' }]}>
            {t.replayDangerSafest}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {snapshot.safestTiles.map((entry) => {
              const meta = DANGER_LEVEL_META[entry.level];
              const primaryReason = entry.reasons[0];
              return (
                <View
                  key={entry.face}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    paddingHorizontal: 6,
                    paddingVertical: 4,
                    borderRadius: 8,
                    backgroundColor: meta.bg,
                    borderWidth: 1,
                    borderColor: meta.border,
                  }}
                >
                  <Tile tile={entry.tile} width={20} height={28} />
                  <View>
                    <Text style={{ fontSize: 10, fontWeight: '800', color: meta.color }}>
                      {primaryReason
                        ? formatDangerReason(primaryReason, locale)
                        : formatDangerLevel(entry.level, locale)}
                    </Text>
                  </View>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      {!snapshot.currentDiscard &&
      snapshot.elevatedOpponentThreats.length === 0 &&
      snapshot.highestDangerTiles.length === 0 &&
      snapshot.safestTiles.length === 0 ? (
        <Text style={[TYPE.small, { color: textSecondary }]}>{t.replayDangerNoThreats}</Text>
      ) : null}
    </View>
  );
}
