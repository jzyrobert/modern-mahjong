import '@/src/replay/fixture';

import { resolveServerHost } from '@/src/net/server-host';
import { fetchCloudReplay } from '@/src/replay/cloud';
import { exportRecordToClipboard } from '@/src/replay/exportImport';
import { PlaybackProvider } from '@/src/replay/playback';
import { saveRecord } from '@/src/replay/storage';
import type { ReplayRecord } from '@/src/replay/types';
import { useGame } from '@/src/state/game';
import { hasWebGL2, resolveRenderer } from '@/src/three/renderer';
import { COLORS } from '@/src/ui/colors';
import { GlassCard } from '@/src/ui/menu/GlassCard';
import { LobbyBackdrop } from '@/src/ui/menu/LobbyBackdrop';
import { GoldButton } from '@/src/ui/menu/MenuButtons';
import { MENU, TYPE, heading } from '@/src/ui/menu/theme';
import { ReplayLibrary } from '@/src/ui/replay/ReplayLibrary';
import { ReplayPlayer } from '@/src/ui/replay/ReplayPlayer';
import { useGoBack } from '@/src/ui/useGoBack';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

/**
 * `/replays` route — saved replay library, or direct cloud replay playback
 * when opened with `?share=<id>`.
 */
export default function ReplaysIndex() {
  const params = useLocalSearchParams<{ share?: string | string[] }>();
  const shareId = Array.isArray(params.share) ? params.share[0] : params.share;
  if (typeof shareId === 'string' && shareId.trim().length > 0) {
    return <SharedReplayView shareId={shareId.trim()} />;
  }
  return <ReplayLibrary />;
}

function SharedReplayView({ shareId }: { shareId: string }) {
  const backToLibrary = useGoBack('/replays');
  const rendererSetting = useGame((s) => s.settings.renderer);
  const quota = useGame((s) => s.settings.replayQuota);
  const glass = Platform.OS === 'web' && resolveRenderer(rendererSetting) === '3d' && hasWebGL2();

  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'ready'; record: ReplayRecord }
  >({ status: 'loading' });
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setState({ status: 'loading' });
    void fetchCloudReplay(shareId, { host: resolveServerHost() }).then((res) => {
      if (!active) return;
      if (res.ok) {
        setState({ status: 'ready', record: res.record });
      } else {
        setState({ status: 'error', message: res.error });
      }
    });
    return () => {
      active = false;
    };
  }, [shareId]);

  if (state.status !== 'ready') {
    return (
      <View style={{ flex: 1, backgroundColor: MENU.void0 }} testID="shared-replay-status">
        <LobbyBackdrop scene={false} backs={false} glow={{ x: 0.5, y: 0.45 }} />
        <SafeAreaView
          style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}
          edges={['top', 'bottom']}
        >
          <GlassCard
            hover={false}
            style={{ padding: 24, gap: 12, alignItems: 'center', maxWidth: 420 }}
          >
            <Text style={[TYPE.label, { color: MENU.gold }]}>Shared replay</Text>
            <Text accessibilityRole="header" style={heading(26)}>
              {state.status === 'loading' ? 'Loading replay…' : 'Replay unavailable'}
            </Text>
            <Text style={[TYPE.body, { textAlign: 'center' }]}>
              {state.status === 'loading'
                ? 'Fetching shared match recording from the server.'
                : state.message}
            </Text>
            <GoldButton onPress={backToLibrary} style={{ marginTop: 4 }}>
              Back to library
            </GoldButton>
          </GlassCard>
        </SafeAreaView>
      </View>
    );
  }

  const record = state.record;
  const onExport = async () => {
    try {
      await exportRecordToClipboard(record);
      setToast('Copied replay JSON to clipboard');
      setTimeout(() => setToast(null), 2400);
    } catch {
      setToast('Copy failed');
    }
  };
  const onSaveLocal = () => {
    // The uploader picked the id in the header; it could name a replay already saved here.
    const saved = saveRecord({ ...record, header: { ...record.header, id: shareId } }, quota);
    setToast(saved ? 'Saved to your replay library' : 'Storage full — clear old replays first');
    setTimeout(() => setToast(null), 2600);
  };

  if (glass) {
    return (
      <View style={{ flex: 1, backgroundColor: MENU.void0 }} testID="replay-route-glass">
        <LobbyBackdrop scene={false} backs={false} glow={{ x: 0.5, y: 0.4 }} />
        <PlaybackProvider record={record}>
          <ReplayPlayer
            theme="glass"
            actions={{
              onBack: backToLibrary,
              onExport,
              onSave: onSaveLocal,
              exportLabel: toast,
            }}
          />
        </PlaybackProvider>
      </View>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: COLORS.cream }} edges={['top', 'bottom']}>
      <PlaybackProvider record={record}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 12,
            paddingVertical: 8,
          }}
        >
          <Pressable
            onPress={backToLibrary}
            accessibilityRole="button"
            style={({ pressed }) => ({
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: 8,
              borderColor: COLORS.hairline,
              borderWidth: 1,
              backgroundColor: pressed ? COLORS.cream : 'white',
            })}
          >
            <Text style={{ fontSize: 12, fontWeight: '700', color: COLORS.ink }}>← Library</Text>
          </Pressable>
          <View style={{ flex: 1 }} />
          {toast ? (
            <Text style={{ fontSize: 11, color: COLORS.ink3, fontWeight: '700' }}>{toast}</Text>
          ) : null}
          <Pressable
            onPress={onSaveLocal}
            accessibilityRole="button"
            style={({ pressed }) => ({
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: 8,
              borderColor: COLORS.hairline,
              borderWidth: 1,
              backgroundColor: pressed ? COLORS.cream : 'white',
            })}
          >
            <Text style={{ fontSize: 12, fontWeight: '700', color: COLORS.ink }}>Save copy</Text>
          </Pressable>
        </View>
        <ReplayPlayer />
      </PlaybackProvider>
    </SafeAreaView>
  );
}
