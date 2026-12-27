import type { DiscardComparisonResult } from '@mahjong/game-logic';
import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { tileCode } from '../../i18n/tiles';
import { Tile } from '../Tile';
import { MENU, TYPE } from '../menu/theme';
import { DANGER_LEVEL_META, formatDangerLevel } from './dangerHeatmapHelpers';
import { formatComparisonReason } from './discardCompareHelpers';

interface DiscardComparisonCardProps {
  comparison: DiscardComparisonResult;
  chosenLabel: string;
  testID: string;
}

/**
 * Compact side-by-side comparison card explaining why the engine's optimal
 * discard (`comparison.a`) outperformed the chosen/actual discard (`comparison.b`)
 * across shanten, live ukeire, discard danger, and localized tactical reasons.
 */
export function DiscardComparisonCard({
  comparison,
  chosenLabel,
  testID,
}: DiscardComparisonCardProps) {
  const { t, m, locale } = useI18n();
  const rows = [
    {
      key: 'optimal',
      label: t.compareOptimalLabel,
      metrics: comparison.a,
      accentColor: '#6dd19c',
      borderColor: 'rgba(109,209,156,0.42)',
      bg: 'rgba(58,160,102,0.12)',
    },
    {
      key: 'chosen',
      label: chosenLabel,
      metrics: comparison.b,
      accentColor: '#eb8f80',
      borderColor: 'rgba(235,143,128,0.42)',
      bg: 'rgba(177,77,58,0.14)',
    },
  ] as const;

  const optimalReasons = comparison.preferred === 'a' ? comparison.reasons : [];

  return (
    <View
      testID={testID}
      style={{
        padding: 10,
        borderRadius: 10,
        backgroundColor: 'rgba(255,255,255,0.04)',
        borderWidth: 1,
        borderColor: MENU.hairline,
        gap: 8,
      }}
    >
      <Text style={[TYPE.label, { color: MENU.goldHi }]}>{t.compareWhyOptimalTitle}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {rows.map((row) => {
          const dangerMeta = DANGER_LEVEL_META[row.metrics.danger.level];
          return (
            <View
              key={row.key}
              style={{
                flex: 1,
                minWidth: 148,
                padding: 8,
                borderRadius: 9,
                backgroundColor: row.bg,
                borderWidth: 1,
                borderColor: row.borderColor,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <Tile tile={row.metrics.tile} width={26} height={36} />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={{ fontSize: 11, fontWeight: '800', color: row.accentColor }}>
                  {`${row.label} · ${tileCode(row.metrics.tile, locale)}`}
                </Text>
                <Text style={[TYPE.small, { color: MENU.text }]}>
                  {`${m.labelled(t.compareShantenCol, row.metrics.shanten)} · ${m.labelled(t.compareUkeireCol, row.metrics.ukeire)}`}
                </Text>
                {typeof row.metrics.nextDrawImprovePct === 'number' ? (
                  <Text
                    testID={`discard-compare-next-draw-${row.key}`}
                    style={[TYPE.mono, { fontSize: 10, fontWeight: '800', color: row.accentColor }]}
                  >
                    {m.labelled(
                      t.compareNextDrawLabel,
                      `${row.metrics.nextDrawImprovePct.toFixed(1)}%`,
                    )}
                  </Text>
                ) : null}
                <Text style={{ fontSize: 10, fontWeight: '700', color: dangerMeta.color }}>
                  {m.labelled(
                    t.compareDangerCol,
                    formatDangerLevel(row.metrics.danger.level, locale) +
                      m.note(row.metrics.danger.score),
                  )}
                </Text>
              </View>
            </View>
          );
        })}
      </View>

      {optimalReasons.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
          {optimalReasons.map((reason) => (
            <View
              key={reason}
              style={{
                paddingHorizontal: 7,
                paddingVertical: 3,
                borderRadius: 6,
                backgroundColor: MENU.fill,
                borderWidth: 1,
                borderColor: MENU.hairline,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: '700', color: MENU.text }}>
                {formatComparisonReason(reason, locale)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
