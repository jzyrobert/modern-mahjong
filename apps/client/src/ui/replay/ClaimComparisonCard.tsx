import type { ClaimComparisonReport } from '@mahjong/game-logic';
import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { tileCode } from '../../i18n/tiles';
import { Tile } from '../Tile';
import { formatTenpaiGradeBadge, getTenpaiGradePalette } from '../match/tenpaiPreviewHelpers';
import { MENU, TYPE } from '../menu/theme';
import {
  formatClaimActionLabel,
  formatClaimSnapshotShanten,
  localizeClaimComparison,
} from './claimCompareHelpers';

interface ClaimComparisonCardProps {
  comparison: ClaimComparisonReport;
  chosenLabel: string;
  testID: string;
}

/**
 * Compact side-by-side comparison card explaining why the engine's optimal
 * claim/pass decision (`comparison.optimal`) beat the chosen action
 * (`comparison.chosen`) across shanten, live outs, tenpai grade, concealed
 * status, and deterministic tactical reasons.
 */
export function ClaimComparisonCard({ comparison, chosenLabel, testID }: ClaimComparisonCardProps) {
  const { t, m, locale, terminology } = useI18n();
  const localized = localizeClaimComparison(comparison, locale, terminology);
  const rows = [
    {
      key: 'optimal',
      label: t.compareOptimalLabel,
      snapshot: localized.optimal,
      accentColor: '#6dd19c',
      borderColor: 'rgba(109,209,156,0.42)',
      bg: 'rgba(58,160,102,0.12)',
    },
    {
      key: 'chosen',
      label: chosenLabel,
      snapshot: localized.chosen,
      accentColor: '#eb8f80',
      borderColor: 'rgba(235,143,128,0.42)',
      bg: 'rgba(177,77,58,0.14)',
    },
  ] as const;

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
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <Text style={[TYPE.label, { color: MENU.goldHi, flex: 1 }]}>
          {t.compareWhyOptimalClaimTitle}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Tile tile={comparison.discardedTile} width={20} height={28} />
          <Text style={[TYPE.small, { color: MENU.text2, fontWeight: '700' }]}>
            {tileCode(comparison.discardedTile, locale)}
          </Text>
        </View>
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {rows.map((row) => {
          const gradePalette = row.snapshot.tenpaiGrade
            ? getTenpaiGradePalette(row.snapshot.tenpaiGrade.grade)
            : null;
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
                gap: 4,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: '800', color: row.accentColor }}>
                {`${row.label} · ${formatClaimActionLabel(row.snapshot.action, locale, terminology)}`}
              </Text>
              <Text style={[TYPE.small, { color: MENU.text }]}>
                {row.snapshot.shanten < 0
                  ? formatClaimSnapshotShanten(row.snapshot, t, m)
                  : `${formatClaimSnapshotShanten(row.snapshot, t, m)} · ${m.labelled(t.compareUkeireCol, row.snapshot.ukeire)}`}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
                <View
                  style={{
                    paddingHorizontal: 6,
                    paddingVertical: 1,
                    borderRadius: 999,
                    backgroundColor: MENU.fill,
                    borderWidth: 1,
                    borderColor: MENU.hairline,
                  }}
                >
                  <Text style={{ fontSize: 10, fontWeight: '700', color: MENU.text2 }}>
                    {row.snapshot.isConcealed ? t.compareConcealedLabel : t.compareOpenLabel}
                  </Text>
                </View>
                {row.snapshot.tenpaiGrade && gradePalette ? (
                  <View
                    style={{
                      paddingHorizontal: 6,
                      paddingVertical: 1,
                      borderRadius: 999,
                      backgroundColor: gradePalette.bg,
                      borderWidth: 1,
                      borderColor: gradePalette.border,
                    }}
                  >
                    <Text style={{ fontSize: 10, fontWeight: '800', color: gradePalette.color }}>
                      {formatTenpaiGradeBadge(row.snapshot.tenpaiGrade, t)}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
          );
        })}
      </View>

      {localized.reasons.length > 0 ? (
        <View style={{ gap: 4 }}>
          {localized.reasons.map((reason) => (
            <View
              key={reason}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: MENU.fill,
                borderWidth: 1,
                borderColor: MENU.hairline,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: '600', color: MENU.text, lineHeight: 15 }}>
                {`• ${reason}`}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
