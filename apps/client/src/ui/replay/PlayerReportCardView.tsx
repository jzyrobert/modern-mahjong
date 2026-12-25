import type { DrillCategory, PlayerReportCard } from '@mahjong/game-logic';
import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { reportCardText } from '../../i18n/reportCard';
import { GLASS_SHEET } from '../match/sheetTheme';
import { GoldButton } from '../menu/MenuButtons';
import { MENU, TYPE } from '../menu/theme';
import {
  buildPillarSummaryRows,
  formatPracticeDrillButtonLabel,
  getReportCardCopy,
  getReportCardGradePalette,
} from './reportCardHelpers';

const G = GLASS_SHEET;

interface PlayerReportCardViewProps {
  card: PlayerReportCard;
  onPracticeDrill: (drill: DrillCategory) => void;
  testID?: string;
}

/**
 * 4-Pillar Match Report Card powered by `buildPlayerReportCard`:
 * displays Overall Grade (`S`/`A`/`B`/`C`/`D`), Efficiency / Claim Discipline /
 * Defense / Tenpai & Scoring metrics, strengths, focus areas, and a direct
 * `"Practice <Drill>"` CTA to `/puzzle`.
 */
export function PlayerReportCardView({
  card,
  onPracticeDrill,
  testID = 'replay-report-card',
}: PlayerReportCardViewProps) {
  const { locale } = useI18n();
  const copy = getReportCardCopy(locale);
  const overallPalette = getReportCardGradePalette(card.overallGrade);
  const { strengths, focusAreas, drillReason } = reportCardText(card, locale);
  const pillarRows = buildPillarSummaryRows(card, locale);

  return (
    <View
      testID={testID}
      style={{
        padding: 14,
        borderRadius: 12,
        backgroundColor: G.surface,
        borderWidth: 1,
        borderColor: G.hairline,
        gap: 12,
      }}
    >
      {/* Header + Overall Grade */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <View style={{ gap: 2, flex: 1 }}>
          <Text style={TYPE.label}>{copy.title}</Text>
          <Text style={[TYPE.small, { color: G.text2 }]}>
            {`${copy.overallLabel} · ${card.overallScore}/100`}
          </Text>
        </View>
        <View
          testID="replay-report-card-overall-grade"
          style={{
            minWidth: 42,
            height: 42,
            borderRadius: 12,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: overallPalette.bg,
            borderWidth: 1.5,
            borderColor: overallPalette.border,
          }}
        >
          <Text
            style={[TYPE.mono, { fontSize: 20, fontWeight: '900', color: overallPalette.color }]}
          >
            {card.overallGrade}
          </Text>
        </View>
      </View>

      {/* 4 Pillar Cards */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {pillarRows.map((row) => {
          const palette = getReportCardGradePalette(row.grade);
          return (
            <View
              key={row.id}
              testID={`replay-report-pillar-${row.id}`}
              style={{
                flex: 1,
                minWidth: 150,
                padding: 10,
                borderRadius: 10,
                backgroundColor: 'rgba(255,255,255,0.03)',
                borderWidth: 1,
                borderColor: G.hairline,
                gap: 4,
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                }}
              >
                <Text
                  style={{ fontSize: 11, fontWeight: '800', color: G.text, flex: 1 }}
                  numberOfLines={1}
                >
                  {row.label}
                </Text>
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
                  <Text
                    style={[TYPE.mono, { fontSize: 11, fontWeight: '900', color: palette.color }]}
                  >
                    {row.grade}
                  </Text>
                </View>
              </View>
              <Text style={[TYPE.small, { color: G.text2 }]} numberOfLines={2}>
                {row.metricLine}
              </Text>
            </View>
          );
        })}
      </View>

      {/* Strengths & Focus Areas */}
      {strengths.length > 0 ? (
        <View style={{ gap: 4 }}>
          <Text style={[TYPE.label, { fontSize: 10, color: '#6dd19c' }]}>
            {copy.strengthsLabel}
          </Text>
          {strengths.map((item) => (
            <Text key={item} style={[TYPE.small, { color: G.text, lineHeight: 16 }]}>
              {`• ${item}`}
            </Text>
          ))}
        </View>
      ) : null}

      {focusAreas.length > 0 ? (
        <View style={{ gap: 4 }}>
          <Text style={[TYPE.label, { fontSize: 10, color: '#f0b27a' }]}>{copy.focusLabel}</Text>
          {focusAreas.map((item) => (
            <Text key={item} style={[TYPE.small, { color: G.text2, lineHeight: 16 }]}>
              {`• ${item}`}
            </Text>
          ))}
        </View>
      ) : null}

      {/* Recommended Drill CTA */}
      <View
        style={{
          paddingTop: 8,
          borderTopWidth: 1,
          borderTopColor: G.hairline,
          gap: 8,
        }}
      >
        <Text style={[TYPE.small, { color: MENU.goldHi, lineHeight: 16 }]}>{drillReason}</Text>
        <View style={{ flexDirection: 'row' }}>
          <GoldButton
            size="sm"
            testID="replay-practice-drill-btn"
            onPress={() => onPracticeDrill(card.recommendedDrill)}
          >
            {formatPracticeDrillButtonLabel(card.recommendedDrill, locale)}
          </GoldButton>
        </View>
      </View>
    </View>
  );
}
