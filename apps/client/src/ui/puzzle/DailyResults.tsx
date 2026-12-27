import * as Clipboard from 'expo-clipboard';
import { useContext, useEffect, useState } from 'react';
import { Platform, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useI18n } from '../../i18n';
import { DAILY_MODES } from '../../state/puzzle-streak';
import { LiveRegion } from '../match/TableAnnouncer';
import { CheckIcon, TrophyIcon } from '../menu/icons';
import { GlassButton } from '../menu/MenuButtons';
import { heading, MENU, TYPE, webStyle } from '../menu/theme';
import { type DailyProgress, dailySummary } from './dailySummary';
import { PuzzleAnnouncerContext } from './PuzzleResult';

function ShareIcon() {
  return (
    <Svg width={17} height={17} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 15V3m-5 5 5-5 5 5M4 13v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6"
        stroke={MENU.goldHi}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function DailyResults(progress: DailyProgress) {
  const { t } = useI18n();
  const hasScreenAnnouncer = useContext(PuzzleAnnouncerContext) !== null;
  const compact = useWindowDimensions().width < 540;
  const sweep = progress.completed.length === DAILY_MODES.length;
  const [status, setStatus] = useState<'idle' | 'copying' | 'copied' | 'manual'>('idle');
  const sweepText = sweep ? `${t.puzzleSweep} · 4/4` : '';
  const manualText = status === 'manual' ? t.puzzleShareManual : '';
  const [sweepAnnouncement, setSweepAnnouncement] = useState({
    text: sweepText,
    seq: sweepText ? 1 : 0,
  });
  const [manualAnnouncement, setManualAnnouncement] = useState({
    text: manualText,
    seq: manualText ? 1 : 0,
  });
  const summary = dailySummary(progress, t);
  useEffect(() => {
    setSweepAnnouncement((prev) =>
      prev.text === sweepText ? prev : { text: sweepText, seq: prev.seq + 1 },
    );
  }, [sweepText]);
  useEffect(() => {
    setManualAnnouncement((prev) =>
      prev.text === manualText ? prev : { text: manualText, seq: prev.seq + 1 },
    );
  }, [manualText]);
  useEffect(() => {
    if (status !== 'copied') return;
    const timer = setTimeout(() => setStatus('idle'), 2400);
    return () => clearTimeout(timer);
  }, [status]);
  async function copy() {
    setStatus('copying');
    try {
      // On web the legacy clipboard fallback may return true even when permission is denied.
      if (Platform.OS === 'web') {
        await navigator.clipboard.writeText(summary);
        setStatus('copied');
      } else {
        setStatus((await Clipboard.setStringAsync(summary)) ? 'copied' : 'manual');
      }
    } catch {
      setStatus('manual');
    }
  }
  const copied = status === 'copied';
  return (
    <View style={{ alignItems: 'center', gap: 8 }}>
      {hasScreenAnnouncer ? null : (
        <LiveRegion testID="puzzle-daily-sweep-live" live="polite" message={sweepAnnouncement} />
      )}
      <LiveRegion testID="puzzle-share-manual-live" live="polite" message={manualAnnouncement} />
      <View
        style={{
          flexDirection: compact ? 'column' : 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: compact ? 9 : 22,
          ...(sweep
            ? {
                width: '100%' as const,
                backgroundColor: '#302b1b',
                borderWidth: 1,
                borderColor: MENU.goldEdge,
                borderRadius: 14,
                padding: 12,
                ...webStyle({
                  backgroundImage: 'linear-gradient(110deg,#17291f, #42371f 48%, #17291f)',
                }),
              }
            : {}),
        }}
      >
        {sweep ? (
          <View
            testID="puzzle-daily-sweep"
            style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}
          >
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                padding: 3,
                borderColor: MENU.gold,
                borderWidth: 1,
              }}
            >
              <View
                style={{
                  flex: 1,
                  justifyContent: 'center',
                  alignItems: 'center',
                  backgroundColor: MENU.goldHi,
                  borderRadius: 14,
                }}
              >
                <TrophyIcon size={18} color={MENU.goldInk} />
              </View>
            </View>
            <Text style={[heading(21), { color: '#ffdfa0' }]}>{t.puzzleSweep} · 4/4</Text>
          </View>
        ) : null}
        <View accessibilityLiveRegion="polite">
          <GlassButton
            size="sm"
            style={{
              minWidth: 210,
              minHeight: 40,
              borderColor: MENU.goldEdge,
              backgroundColor: '#162b22',
            }}
            icon={copied ? <CheckIcon size={16} color={MENU.goldHi} /> : <ShareIcon />}
            testID="puzzle-share-daily"
            disabled={status === 'copying'}
            onPress={copy}
          >
            {copied ? t.calcCopied : t.puzzleShare}
          </GlassButton>
        </View>
      </View>
      {status === 'manual' ? (
        <View style={{ gap: 6 }}>
          <Text style={TYPE.body}>{t.puzzleShareManual}</Text>
          <Text selectable style={[TYPE.body, { color: MENU.text }]}>
            {summary.replaceAll('🟩', '■').replaceAll('⬜', '□')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
