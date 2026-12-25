import { useMemo, useState } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { useI18n } from '../../i18n';
import { patternName } from '../../i18n/patterns';
import { usePersonalStats } from '../../state/personal-stats';
import { Modal } from '../Modal';
import { SheetBody } from '../match/SheetBody';
import { isWideSheetViewport } from '../match/sheetLayout';
import { GLASS_SHEET } from '../match/sheetTheme';
import { DangerButton, GlassButton } from '../menu/MenuButtons';
import { CheckIcon } from '../menu/icons';
import { MENU, TYPE } from '../menu/theme';
import { resolveScoreRuleTooltip } from '../scoreRuleTooltip';
import {
  type YakuMasteryStatusFilter,
  type YakuTierFilter,
  buildYakuMasterySummary,
  computeOutcomeDistribution,
  filterYakuMasteryEntries,
  getPersonalStatsCopy,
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
          padding: isDesktop ? 18 : 14,
          paddingBottom: 28,
          gap: 18,
        }}
      >
        <Text style={[TYPE.small, { color: G.text2 }]}>{t.statsSavedLocallyHint}</Text>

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
            style={{
              padding: 12,
              borderRadius: 12,
              backgroundColor: 'rgba(255,255,255,0.03)',
              borderWidth: 1,
              borderColor: G.hairline,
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
              <Text style={TYPE.label}>{copy.outcomeBarTitle}</Text>
              {stats.wins > 0 ? (
                <Text style={[TYPE.mono, { fontSize: 11, fontWeight: '700', color: MENU.goldHi }]}>
                  {m.labelled(copy.selfDrawSharePrefix, `${outcomes.selfDrawSharePct}%`)}
                </Text>
              ) : null}
            </View>
            <View
              style={{
                height: 7,
                borderRadius: 999,
                backgroundColor: 'rgba(255,255,255,0.08)',
                overflow: 'hidden',
                flexDirection: 'row',
              }}
            >
              {outcomes.winPct > 0 ? (
                <View style={{ width: `${outcomes.winPct}%`, backgroundColor: '#6dd19c' }} />
              ) : null}
              {outcomes.drawPct > 0 ? (
                <View style={{ width: `${outcomes.drawPct}%`, backgroundColor: MENU.gold }} />
              ) : null}
              {outcomes.lossPct > 0 ? (
                <View
                  style={{
                    width: `${outcomes.lossPct}%`,
                    backgroundColor: 'rgba(235,143,128,0.55)',
                  }}
                />
              ) : null}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
              <Text style={[TYPE.small, { color: '#6dd19c', fontWeight: '700' }]}>
                {`${copy.winsLabel} ${outcomes.winPct}%`}
              </Text>
              <Text style={[TYPE.small, { color: MENU.goldHi, fontWeight: '700' }]}>
                {`${copy.drawsLabel} ${outcomes.drawPct}%`}
              </Text>
              <Text style={[TYPE.small, { color: '#eb8f80', fontWeight: '700' }]}>
                {`${copy.lossesLabel} ${outcomes.lossPct}%`}
              </Text>
            </View>
          </View>
        ) : null}

        {/* Yaku Mastery progress bar, filters & tap-to-expand checklist */}
        <View testID="stats-yaku-mastery" style={{ gap: 10 }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Text
              style={{
                fontSize: 11,
                fontWeight: '700',
                color: G.text3,
                letterSpacing: 2,
                textTransform: 'uppercase',
              }}
            >
              {t.statsYakuCollection}
            </Text>
            <Text style={[TYPE.mono, { fontSize: 11, color: MENU.goldHi, fontWeight: '800' }]}>
              {mastery.unlockedCount}/{mastery.totalCount} ({mastery.pct}%)
            </Text>
          </View>

          <View
            style={{
              height: 6,
              borderRadius: 999,
              backgroundColor: 'rgba(255,255,255,0.08)',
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
            ).map((opt) => {
              const active = statusFilter === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  testID={`stats-yaku-filter-${opt.id}`}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active, selected: active }}
                  aria-checked={active}
                  onPress={() => setStatusFilter(opt.id)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: active ? MENU.goldEdge : G.hairline,
                    backgroundColor: active ? MENU.goldTint : 'rgba(255,255,255,0.03)',
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: active ? '800' : '600',
                      color: active ? MENU.goldHi : G.text2,
                    }}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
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
            ).map((opt) => {
              const active = tierFilter === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  testID={`stats-yaku-tier-${opt.id}`}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active, selected: active }}
                  aria-checked={active}
                  onPress={() => setTierFilter(opt.id)}
                  style={{
                    paddingHorizontal: 9,
                    paddingVertical: 4,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: active ? MENU.goldEdge : G.hairline,
                    backgroundColor: active ? MENU.goldTint : 'rgba(255,255,255,0.02)',
                  }}
                >
                  <Text
                    style={{
                      fontSize: 10,
                      fontWeight: active ? '800' : '600',
                      color: active ? MENU.goldHi : G.text2,
                    }}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[TYPE.small, { color: G.text3 }]}>{copy.tapRuleHint}</Text>

          {expandedTooltip ? (
            <View
              testID="stats-yaku-explanation"
              style={{
                padding: 11,
                borderRadius: 10,
                backgroundColor: MENU.goldTint,
                borderWidth: 1,
                borderColor: MENU.goldEdge,
                gap: 4,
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
                <Text style={{ fontSize: 13, fontWeight: '800', color: MENU.goldHi, flex: 1 }}>
                  {expandedTooltip.label}
                </Text>
                <Text style={[TYPE.mono, { fontSize: 11, fontWeight: '800', color: MENU.goldHi }]}>
                  {`+${expandedTooltip.faan} ${copy.faanUnit}`}
                </Text>
              </View>
              <Text style={[TYPE.label, { fontSize: 10, color: G.text2 }]}>
                {expandedTooltip.categoryLabel}
              </Text>
              <Text style={[TYPE.small, { color: G.text, lineHeight: 17 }]}>
                {expandedTooltip.summary}
              </Text>
            </View>
          ) : null}

          {filteredEntries.length === 0 ? (
            <Text style={[TYPE.small, { color: G.text3, paddingVertical: 6 }]}>
              {copy.emptyFilter}
            </Text>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {filteredEntries.map((entry) => {
                const { rule, count, unlocked } = entry;
                const expanded = expandedRuleName === rule.name;
                return (
                  <Pressable
                    key={rule.name}
                    testID={`stats-yaku-${rule.name}`}
                    accessibilityRole="button"
                    accessibilityState={{ expanded }}
                    aria-expanded={expanded}
                    onPress={() =>
                      setExpandedRuleName((prev) => (prev === rule.name ? null : rule.name))
                    }
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingHorizontal: 9,
                      paddingVertical: 6,
                      borderRadius: 10,
                      backgroundColor: expanded
                        ? MENU.goldTint
                        : unlocked
                          ? 'rgba(216,168,90,0.14)'
                          : pressed
                            ? 'rgba(255,255,255,0.07)'
                            : 'rgba(255,255,255,0.03)',
                      borderWidth: 1,
                      borderColor: expanded
                        ? MENU.goldEdge
                        : unlocked
                          ? 'rgba(216,168,90,0.45)'
                          : G.hairline,
                      opacity: unlocked || expanded ? 1 : 0.72,
                    })}
                  >
                    {unlocked ? <CheckIcon size={11} color={MENU.goldHi} /> : null}
                    <Text
                      style={[
                        TYPE.serif,
                        {
                          fontSize: 13,
                          color: unlocked || expanded ? MENU.goldHi : G.text2,
                        },
                      ]}
                    >
                      {patternName(rule.name, locale)}
                    </Text>
                    {locale === 'en' ? (
                      <Text style={{ fontSize: 11, fontWeight: '600', color: G.text2 }}>
                        {rule.english}
                      </Text>
                    ) : null}
                    {unlocked ? (
                      <Text
                        style={[TYPE.mono, { fontSize: 10, fontWeight: '800', color: MENU.goldHi }]}
                      >
                        ×{count}
                      </Text>
                    ) : (
                      <Text
                        style={[TYPE.mono, { fontSize: 10, fontWeight: '700', color: G.text3 }]}
                      >
                        {locale === 'en' ? `${rule.faan}faan` : m.faanCount(rule.faan)}
                      </Text>
                    )}
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>

        {/* Reset confirmation */}
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: G.hairline,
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
              <Text style={[TYPE.small, { color: '#e59a8b', flex: 1 }]}>{t.statsConfirmErase}</Text>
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
              style={({ pressed }) => ({
                paddingVertical: 8,
                paddingHorizontal: 12,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: MENU.hairline,
                backgroundColor: pressed ? 'rgba(255,255,255,0.08)' : 'transparent',
                opacity: stats.handsPlayed === 0 ? 0.45 : 1,
              })}
            >
              <Text style={{ fontSize: 12, fontWeight: '700', color: G.text2 }}>
                {t.statsReset}
              </Text>
            </Pressable>
          )}
        </View>
      </SheetBody>
    </Modal>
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
        flexBasis: 118,
        borderRadius: 12,
        padding: 12,
        backgroundColor: accent ? 'rgba(216,168,90,0.1)' : 'rgba(255,255,255,0.04)',
        borderWidth: 1,
        borderColor: accent ? 'rgba(216,168,90,0.35)' : G.hairline,
        gap: 2,
      }}
    >
      <Text
        style={{
          fontSize: 10,
          fontWeight: '700',
          letterSpacing: 1.5,
          textTransform: 'uppercase',
          color: G.text3,
        }}
      >
        {label}
      </Text>
      <Text
        style={[
          TYPE.mono,
          {
            fontSize: 22,
            fontWeight: '800',
            color: accent ? MENU.goldHi : G.text,
          },
        ]}
      >
        {value}
      </Text>
      {sub ? <Text style={{ fontSize: 11, color: G.text2, fontWeight: '600' }}>{sub}</Text> : null}
    </View>
  );
}
