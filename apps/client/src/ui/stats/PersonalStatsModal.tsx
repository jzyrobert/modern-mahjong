import { useMemo, useState } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../../i18n';
import { patternName } from '../../i18n/patterns';
import { usePersonalStats } from '../../state/personal-stats';
import { Modal } from '../Modal';
import { SheetBody } from '../match/SheetBody';
import { isWideSheetViewport } from '../match/sheetLayout';
import { GLASS_SHEET } from '../match/sheetTheme';
import { FilterChip } from '../menu/FilterChip';
import { CheckIcon } from '../menu/icons';
import { DangerButton, GlassButton } from '../menu/MenuButtons';
import { MENU, TYPE } from '../menu/theme';
import { resolveScoreRuleTooltip } from '../scoreRuleTooltip';
import {
  buildYakuMasterySummary,
  computeOutcomeDistribution,
  filterYakuMasteryEntries,
  getPersonalStatsCopy,
  type YakuMasteryEntry,
  type YakuMasteryStatusFilter,
  type YakuTierFilter,
} from './personalStatsHelpers';

interface PersonalStatsModalProps {
  open: boolean;
  onClose: () => void;
}

const G = GLASS_SHEET;

/**
 * Local-first personal stats & yaku collection sheet reachable from the lobby.
 * Reads directly from `usePersonalStats` (persisted in `localStorage`) with a
 * two-step reset confirmation, outcome breakdown bars, tier/status filters,
 * and tap-to-expand scoring rule explanations.
 */
export function PersonalStatsModal({ open, onClose }: PersonalStatsModalProps) {
  const stats = usePersonalStats((s) => s.stats);
  const resetStats = usePersonalStats((s) => s.resetStats);
  const { t, m, locale } = useI18n();
  const copy = getPersonalStatsCopy(locale);
  const [confirmReset, setConfirmReset] = useState(false);
  const [statusFilter, setStatusFilter] = useState<YakuMasteryStatusFilter>('all');
  const [tierFilter, setTierFilter] = useState<YakuTierFilter>('all');
  const [expandedRuleName, setExpandedRuleName] = useState<string | null>(null);
  const { width, height } = useWindowDimensions();
  const isDesktop = isWideSheetViewport(width, height);
  const sheetPad = isDesktop ? 18 : 14;
  const innerWidth = Math.max(0, Math.min(width, isDesktop ? 460 : 600) - sheetPad * 2);
  const chipCols = innerWidth >= (locale === 'en' ? 350 : 280) ? 2 : 1;

  const winRate = stats.handsPlayed > 0 ? Math.round((stats.wins / stats.handsPlayed) * 100) : 0;
  const avgFaan = stats.wins > 0 ? (stats.totalFaan / stats.wins).toFixed(1) : '—';

  const mastery = useMemo(
    () => buildYakuMasterySummary(stats.discoveredYaku),
    [stats.discoveredYaku],
  );
  const filteredEntries = useMemo(
    () => filterYakuMasteryEntries(mastery.entries, statusFilter, tierFilter),
    [mastery.entries, statusFilter, tierFilter],
  );
  const chipRows = useMemo(() => {
    const rows: Array<typeof filteredEntries> = [];
    for (let i = 0; i < filteredEntries.length; i += chipCols) {
      rows.push(filteredEntries.slice(i, i + chipCols));
    }
    return rows;
  }, [filteredEntries, chipCols]);
  const outcomes = useMemo(() => computeOutcomeDistribution(stats), [stats]);
  const expandedTooltip = useMemo(
    () => (expandedRuleName ? resolveScoreRuleTooltip(expandedRuleName, locale) : null),
    [expandedRuleName, locale],
  );

  return (
    <Modal
      open={open}
      title={t.personalStatsTitle}
      onClose={() => {
        setConfirmReset(false);
        setExpandedRuleName(null);
        onClose();
      }}
      variant="glass"
      placement={isDesktop ? 'right' : 'bottom'}
      maxWidth={isDesktop ? 460 : 600}
    >
      <SheetBody
        theme="glass"
        testID="personal-stats-modal"
        contentContainerStyle={{
          padding: sheetPad,
          paddingBottom: 28,
          gap: 18,
        }}
      >
        <Text style={[TYPE.small, { color: MENU.text2 }]}>{t.statsSavedLocallyHint}</Text>

        {/* Summary KPI grid */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <StatTile label={t.statsHands} value={String(stats.handsPlayed)} />
          <StatTile
            label={t.statsWinRate}
            value={stats.handsPlayed > 0 ? `${winRate}%` : '—'}
            accent
          />
          <StatTile
            label={t.statsWins}
            value={String(stats.wins)}
            sub={t.statsSelfDraws(stats.selfDrawWins)}
          />
          <StatTile label={t.statsDraws} value={String(stats.draws)} />
          <StatTile
            label={t.statsStreak}
            value={String(stats.currentStreak)}
            sub={t.statsBest(stats.bestStreak)}
          />
          <StatTile
            label={t.statsHighestFaan}
            value={stats.highestFaan > 0 ? `${stats.highestFaan}` : '—'}
            sub={t.statsAverage(avgFaan)}
            accent
          />
        </View>

        {/* Outcome distribution summary bar */}
        {outcomes.handsPlayed > 0 ? (
          <View
            testID="stats-outcome-bar"
            role="group"
            accessibilityLabel={copy.outcomeBarTitle}
            style={{
              padding: 12,
              borderRadius: 12,
              backgroundColor: MENU.fill,
              borderWidth: 1,
              borderColor: MENU.hairline,
              gap: 10,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
              }}
            >
              <Text style={[TYPE.label, { color: MENU.text2 }]}>{copy.outcomeBarTitle}</Text>
              {stats.wins > 0 ? (
                <Text style={[TYPE.mono, { fontSize: 11, fontWeight: '700', color: MENU.goldHi }]}>
                  {m.labelled(copy.selfDrawSharePrefix, `${outcomes.selfDrawSharePct}%`)}
                </Text>
              ) : null}
            </View>
            <View
              style={{
                height: 8,
                borderRadius: 999,
                backgroundColor: MENU.fillHi,
                overflow: 'hidden',
                flexDirection: 'row',
              }}
            >
              {outcomes.winPct > 0 ? (
                <View style={{ width: `${outcomes.winPct}%`, backgroundColor: G.success }} />
              ) : null}
              {outcomes.drawPct > 0 ? (
                <View style={{ width: `${outcomes.drawPct}%`, backgroundColor: MENU.gold }} />
              ) : null}
              {outcomes.lossPct > 0 ? (
                <View style={{ width: `${outcomes.lossPct}%`, backgroundColor: G.red }} />
              ) : null}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
              <OutcomeLegend color={G.success} text={`${copy.winsLabel} ${outcomes.winPct}%`} />
              <OutcomeLegend color={MENU.goldHi} text={`${copy.drawsLabel} ${outcomes.drawPct}%`} />
              <OutcomeLegend color={G.red} text={`${copy.lossesLabel} ${outcomes.lossPct}%`} />
            </View>
          </View>
        ) : null}

        {/* Yaku Mastery progress bar, filters & tap-to-expand checklist */}
        <View testID="stats-yaku-mastery" style={{ gap: 12 }}>
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <Text style={[TYPE.label, { color: MENU.text2 }]}>{t.statsYakuCollection}</Text>
            <Text style={[TYPE.mono, { fontSize: 12, color: MENU.goldHi, fontWeight: '800' }]}>
              {mastery.unlockedCount}/{mastery.totalCount} ({mastery.pct}%)
            </Text>
          </View>

          <View
            style={{
              height: 8,
              borderRadius: 999,
              backgroundColor: MENU.fillHi,
              overflow: 'hidden',
            }}
          >
            <View
              style={{
                width: `${mastery.pct}%`,
                height: '100%',
                borderRadius: 999,
                backgroundColor: MENU.gold,
              }}
            />
          </View>

          <View style={{ gap: 8 }}>
            {/* Status filter radios (All / Unlocked / Locked) */}
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel={t.statsYakuCollection}
              style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}
            >
              {(
                [
                  { id: 'all', label: copy.filterAll + m.note(mastery.totalCount) },
                  { id: 'unlocked', label: copy.filterUnlocked + m.note(mastery.unlockedCount) },
                  {
                    id: 'locked',
                    label: copy.filterLocked + m.note(mastery.totalCount - mastery.unlockedCount),
                  },
                ] as const
              ).map((opt) => (
                <FilterChip
                  key={opt.id}
                  testID={`stats-yaku-filter-${opt.id}`}
                  label={opt.label}
                  active={statusFilter === opt.id}
                  onPress={() => {
                    setStatusFilter(opt.id);
                    setExpandedRuleName(null);
                  }}
                  style={{ flexGrow: 1, paddingHorizontal: 8 }}
                />
              ))}
            </View>

            {/* Tier filter radios (All tiers / Common / Rare / Limit) */}
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel={copy.tierAll}
              style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}
            >
              {(
                [
                  { id: 'all', label: copy.tierAll },
                  {
                    id: 'common',
                    label: `${copy.tiers.common} · ${mastery.tiers.common.unlocked}/${mastery.tiers.common.total}`,
                  },
                  {
                    id: 'rare',
                    label: `${copy.tiers.rare} · ${mastery.tiers.rare.unlocked}/${mastery.tiers.rare.total}`,
                  },
                  {
                    id: 'limit',
                    label: `${copy.tiers.limit} · ${mastery.tiers.limit.unlocked}/${mastery.tiers.limit.total}`,
                  },
                ] as const
              ).map((opt) => (
                <FilterChip
                  key={opt.id}
                  testID={`stats-yaku-tier-${opt.id}`}
                  label={opt.label}
                  active={tierFilter === opt.id}
                  onPress={() => {
                    setTierFilter(opt.id);
                    setExpandedRuleName(null);
                  }}
                  style={{ flexBasis: '46%', flexGrow: 1, borderRadius: 10, paddingHorizontal: 6 }}
                />
              ))}
            </View>
          </View>

          <Text style={[TYPE.small, { color: MENU.text2 }]}>{copy.tapRuleHint}</Text>

          {filteredEntries.length === 0 ? (
            <View
              style={{
                padding: 14,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: MENU.hairline,
                backgroundColor: MENU.fill,
              }}
            >
              <Text style={[TYPE.small, { color: MENU.text2 }]}>{copy.emptyFilter}</Text>
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              {chipRows.map((row) => {
                const rowHasExpanded =
                  expandedTooltip !== null &&
                  row.some((entry) => entry.rule.name === expandedRuleName);
                const rowKey = row.map((entry) => entry.rule.name).join('|');
                return (
                  <View key={rowKey} style={{ gap: 8 }}>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      {row.map((entry) => (
                        <PatternButton
                          key={entry.rule.name}
                          entry={entry}
                          expanded={expandedRuleName === entry.rule.name}
                          onToggle={() =>
                            setExpandedRuleName((prev) =>
                              prev === entry.rule.name ? null : entry.rule.name,
                            )
                          }
                        />
                      ))}
                      {row.length < chipCols ? <View style={{ flex: 1 }} /> : null}
                    </View>
                    {rowHasExpanded && expandedTooltip ? (
                      <View
                        testID="stats-yaku-explanation"
                        style={{
                          padding: 12,
                          borderRadius: 12,
                          backgroundColor: MENU.goldTint,
                          borderWidth: 1,
                          borderColor: MENU.gold,
                          gap: 5,
                        }}
                      >
                        <View
                          style={{
                            flexDirection: 'row',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 13,
                              fontWeight: '800',
                              color: MENU.goldHi,
                              flexShrink: 1,
                            }}
                          >
                            {expandedTooltip.label}
                          </Text>
                          <Text
                            style={[
                              TYPE.mono,
                              { fontSize: 11, fontWeight: '800', color: MENU.goldHi },
                            ]}
                          >
                            {`+${expandedTooltip.faan} ${copy.faanUnit}`}
                          </Text>
                        </View>
                        <Text style={[TYPE.label, { fontSize: 10, color: MENU.text2 }]}>
                          {expandedTooltip.categoryLabel}
                        </Text>
                        <Text
                          style={[TYPE.body, { color: MENU.text, fontSize: 13, lineHeight: 19 }]}
                        >
                          {expandedTooltip.summary}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Reset confirmation */}
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: MENU.hairline,
            paddingTop: 14,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          {confirmReset ? (
            <>
              <Text
                style={[TYPE.small, { color: G.red, fontWeight: '600', flex: 1, minWidth: 160 }]}
              >
                {t.statsConfirmErase}
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <GlassButton size="sm" onPress={() => setConfirmReset(false)}>
                  {t.cancel}
                </GlassButton>
                <DangerButton
                  size="sm"
                  testID="stats-reset-confirm-button"
                  accessibilityLabel={t.statsResetConfirm}
                  onPress={() => {
                    resetStats();
                    setConfirmReset(false);
                    setExpandedRuleName(null);
                  }}
                >
                  {copy.confirmResetCta}
                </DangerButton>
              </View>
            </>
          ) : (
            <Pressable
              testID="stats-reset-button"
              onPress={() => setConfirmReset(true)}
              disabled={stats.handsPlayed === 0}
              accessibilityRole="button"
              accessibilityLabel={t.statsResetLabel}
              accessibilityState={{ disabled: stats.handsPlayed === 0 }}
              style={({ pressed }) => ({
                minHeight: 36,
                justifyContent: 'center',
                paddingVertical: 8,
                paddingHorizontal: 14,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: MENU.hairline,
                backgroundColor: pressed ? MENU.fillHi : MENU.fill,
                opacity: stats.handsPlayed === 0 ? 0.45 : 1,
              })}
            >
              <Text style={{ fontSize: 12, fontWeight: '700', color: MENU.text2 }}>
                {t.statsReset}
              </Text>
            </Pressable>
          )}
        </View>
      </SheetBody>
    </Modal>
  );
}

function OutcomeLegend({ color, text }: { color: string; text: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
      <Text style={[TYPE.small, { color: MENU.text, fontWeight: '600' }]}>{text}</Text>
    </View>
  );
}

function StatTile({
  label,
  value,
  sub,
  accent = false,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: boolean;
}) {
  return (
    <View
      style={{
        flexGrow: 1,
        flexBasis: '30%',
        minWidth: 118,
        borderRadius: 12,
        padding: 12,
        backgroundColor: accent ? MENU.goldTint : MENU.fill,
        borderWidth: 1,
        borderColor: accent ? MENU.goldEdge : MENU.hairline,
        gap: 4,
      }}
    >
      <Text style={[TYPE.label, { color: MENU.text2, letterSpacing: 1.4 }]}>{label}</Text>
      <Text
        style={[
          TYPE.mono,
          {
            fontSize: 22,
            fontWeight: '800',
            color: accent ? MENU.goldHi : MENU.text,
          },
        ]}
      >
        {value}
      </Text>
      {sub ? (
        <Text style={[TYPE.small, { color: MENU.text2, fontWeight: '600' }]}>{sub}</Text>
      ) : null}
    </View>
  );
}

function PatternButton({
  entry,
  expanded,
  onToggle,
}: {
  entry: YakuMasteryEntry;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { m, locale } = useI18n();
  const { rule, count, unlocked } = entry;
  const valueLabel = unlocked ? `×${count}` : m.faanCount(rule.faan);
  return (
    <Pressable
      testID={`stats-yaku-${rule.name}`}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      aria-expanded={expanded}
      onPress={onToggle}
      style={({ pressed }) => ({
        flex: 1,
        minWidth: 0,
        minHeight: locale === 'en' ? 52 : 44,
        justifyContent: 'center',
        gap: 4,
        paddingHorizontal: 11,
        paddingVertical: 8,
        borderRadius: 12,
        backgroundColor: expanded || unlocked ? MENU.goldTint : pressed ? MENU.fillHi : MENU.fill,
        borderWidth: 1,
        borderColor: expanded
          ? MENU.gold
          : unlocked
            ? MENU.goldEdge
            : pressed
              ? G.border
              : MENU.hairline,
      })}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 5,
            flex: 1,
            minWidth: 0,
          }}
        >
          {unlocked ? <CheckIcon size={12} color={MENU.goldHi} /> : null}
          <Text
            style={[
              TYPE.serif,
              {
                fontSize: 14,
                lineHeight: 18,
                flexShrink: 1,
                color: unlocked || expanded ? MENU.goldHi : MENU.text,
              },
            ]}
          >
            {patternName(rule.name, locale)}
          </Text>
        </View>
        <View
          style={{
            flexShrink: 0,
            paddingHorizontal: 7,
            paddingVertical: 2,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: unlocked || expanded ? MENU.goldEdge : MENU.hairline,
            backgroundColor: unlocked || expanded ? MENU.fill : MENU.fillHi,
          }}
        >
          <Text
            style={[
              TYPE.mono,
              {
                fontSize: 11,
                lineHeight: 14,
                fontWeight: unlocked || expanded ? '800' : '700',
                color: unlocked || expanded ? MENU.goldHi : MENU.text2,
              },
            ]}
          >
            {valueLabel}
          </Text>
        </View>
      </View>
      {locale === 'en' ? (
        <Text
          style={[
            TYPE.small,
            {
              color: expanded ? MENU.text : MENU.text2,
              lineHeight: 16,
            },
          ]}
        >
          {rule.english}
        </Text>
      ) : null}
    </Pressable>
  );
}
