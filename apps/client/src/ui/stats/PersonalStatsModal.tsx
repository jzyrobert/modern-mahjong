import { SCORING_RULES } from '@mahjong/game-logic';
import { useMemo, useState } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { useI18n } from '../../i18n';
import { usePersonalStats } from '../../state/personal-stats';
import { Modal } from '../Modal';
import { SheetBody } from '../match/SheetBody';
import { isWideSheetViewport } from '../match/sheetLayout';
import { GLASS_SHEET } from '../match/sheetTheme';
import { DangerButton, GlassButton } from '../menu/MenuButtons';
import { CheckIcon } from '../menu/icons';
import { MENU, TYPE } from '../menu/theme';

interface PersonalStatsModalProps {
  open: boolean;
  onClose: () => void;
}

const G = GLASS_SHEET;

/**
 * Local-first personal stats & yaku collection sheet reachable from the lobby.
 * Reads directly from `usePersonalStats` (persisted in `localStorage`) with a
 * two-step reset confirmation.
 */
export function PersonalStatsModal({ open, onClose }: PersonalStatsModalProps) {
  const stats = usePersonalStats((s) => s.stats);
  const resetStats = usePersonalStats((s) => s.resetStats);
  const { t } = useI18n();
  const [confirmReset, setConfirmReset] = useState(false);
  const { width, height } = useWindowDimensions();
  const isDesktop = isWideSheetViewport(width, height);

  const winRate = stats.handsPlayed > 0 ? Math.round((stats.wins / stats.handsPlayed) * 100) : 0;
  const avgFaan = stats.wins > 0 ? (stats.totalFaan / stats.wins).toFixed(1) : '—';

  const uniqueRules = useMemo(() => {
    const seen = new Set<string>();
    return SCORING_RULES.filter((r) => {
      if (seen.has(r.name)) return false;
      seen.add(r.name);
      return true;
    });
  }, []);
  const discoveredCount = useMemo(
    () => uniqueRules.filter((r) => (stats.discoveredYaku[r.name] ?? 0) > 0).length,
    [uniqueRules, stats.discoveredYaku],
  );
  const pct = uniqueRules.length > 0 ? Math.round((discoveredCount / uniqueRules.length) * 100) : 0;

  return (
    <Modal
      open={open}
      title={t.personalStatsTitle}
      onClose={() => {
        setConfirmReset(false);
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
        <Text style={[TYPE.small, { color: G.text2 }]}>
          Saved locally on this device across solo, online, and LAN hands (tutorials excluded).
        </Text>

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
            sub={`${stats.selfDrawWins} self-draw`}
          />
          <StatTile label={t.statsDraws} value={String(stats.draws)} />
          <StatTile
            label={t.statsStreak}
            value={String(stats.currentStreak)}
            sub={`Best ${stats.bestStreak}`}
          />
          <StatTile
            label={t.statsHighestFaan}
            value={stats.highestFaan > 0 ? `${stats.highestFaan}` : '—'}
            sub={`Avg ${avgFaan}`}
            accent
          />
        </View>

        {/* Yaku collection checklist */}
        <View style={{ gap: 10 }}>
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
              {discoveredCount}/{uniqueRules.length} ({pct}%)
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
                width: `${pct}%`,
                height: '100%',
                borderRadius: 999,
                backgroundColor: MENU.gold,
              }}
            />
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {uniqueRules.map((rule) => {
              const count = stats.discoveredYaku[rule.name] ?? 0;
              const unlocked = count > 0;
              return (
                <View
                  key={rule.name}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 9,
                    paddingVertical: 6,
                    borderRadius: 10,
                    backgroundColor: unlocked ? 'rgba(216,168,90,0.14)' : 'rgba(255,255,255,0.03)',
                    borderWidth: 1,
                    borderColor: unlocked ? 'rgba(216,168,90,0.45)' : G.hairline,
                    opacity: unlocked ? 1 : 0.62,
                  }}
                >
                  {unlocked ? <CheckIcon size={11} color={MENU.goldHi} /> : null}
                  <Text
                    style={[
                      TYPE.serif,
                      {
                        fontSize: 13,
                        color: unlocked ? MENU.goldHi : G.text2,
                      },
                    ]}
                  >
                    {rule.name}
                  </Text>
                  <Text style={{ fontSize: 11, fontWeight: '600', color: G.text2 }}>
                    {rule.english}
                  </Text>
                  {unlocked ? (
                    <Text
                      style={[TYPE.mono, { fontSize: 10, fontWeight: '800', color: MENU.goldHi }]}
                    >
                      ×{count}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </View>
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
              <Text style={[TYPE.small, { color: '#e59a8b', flex: 1 }]}>
                Erase all local stats & yaku progress?
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <GlassButton size="sm" onPress={() => setConfirmReset(false)}>
                  Cancel
                </GlassButton>
                <DangerButton
                  size="sm"
                  accessibilityLabel="Confirm reset personal stats"
                  onPress={() => {
                    resetStats();
                    setConfirmReset(false);
                  }}
                >
                  Reset
                </DangerButton>
              </View>
            </>
          ) : (
            <Pressable
              onPress={() => setConfirmReset(true)}
              disabled={stats.handsPlayed === 0}
              accessibilityRole="button"
              accessibilityLabel="Reset personal stats"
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
