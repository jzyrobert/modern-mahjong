import { useI18n } from '@/src/i18n';
import { errorText } from '@/src/i18n/errors';
import { resolveServerHost } from '@/src/net/server-host';
import { fetchCloudReplay, parseShareParam, triggerRawReplayDownload } from '@/src/replay/cloud';
import { exportRecordToClipboard } from '@/src/replay/exportImport';
import { PlaybackProvider } from '@/src/replay/playback';
import { saveRecord } from '@/src/replay/storage';
import type { ReplayRecord } from '@/src/replay/types';
import { useGame } from '@/src/state/game';
import { hasWebGL2, resolveRenderer } from '@/src/three/renderer';
import { Main } from '@/src/ui/Main';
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

// Playwright E2E and shot-states.mjs run against production `export-web` builds
// on loopback hosts and call `globalThis.__MAHJONG_TEST_REPLAY_FIXTURE__`
// synchronously on `/replays`. Load it only on web dev/loopback hosts so native
// and deployed production bundles never register the test hatch.
function shouldLoadReplayFixture(): boolean {
  if (typeof __DEV__ !== 'undefined' && __DEV__) return true;
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

if (Platform.OS === 'web' && shouldLoadReplayFixture()) {
  require('@/src/replay/fixture');
}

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
  const { t, r, locale } = useI18n();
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
        >
          <Main>
            <GlassCard
              hover={false}
              style={{ padding: 24, gap: 12, alignItems: 'center', maxWidth: 420 }}
            >
              <Text style={[TYPE.label, { color: MENU.gold }]}>{r.sharedReplay}</Text>
              <Text accessibilityRole="header" style={heading(26)}>
                {state.status === 'loading' ? r.loadingReplay : r.replayUnavailable}
              </Text>
              <Text style={[TYPE.body, { textAlign: 'center' }]}>
                {state.status === 'loading' ? r.fetchingShared : errorText(state.message, locale)}
              </Text>
              <GoldButton onPress={backToLibrary} style={{ marginTop: 4 }}>
                {r.backToLibrary}
              </GoldButton>
            </GlassCard>
          </Main>
        </SafeAreaView>
      </View>
    );
  }

  const record = state.record;
  const onExport = async () => {
    try {
      await exportRecordToClipboard(record);
      setToast(r.copiedJson);
      setTimeout(() => setToast(null), 2400);
    } catch {
      setToast(r.copyFailed);
    }
  };
  const onSaveLocal = () => {
    // The uploader picked the id in the header; it could name a replay already saved here.
    const saved = saveRecord({ ...record, header: { ...record.header, id: shareId } }, quota);
    setToast(saved ? r.savedToLibrary : r.storageFull);
    setTimeout(() => setToast(null), 2600);
  };
  const validShareId = parseShareParam(`?share=${encodeURIComponent(shareId)}`);
  const onDownloadRaw =
    Platform.OS === 'web' && validShareId
      ? () => {
          triggerRawReplayDownload(resolveServerHost(), validShareId);
        }
      : undefined;

  if (glass) {
    return (
      <View style={{ flex: 1, backgroundColor: MENU.void0 }} testID="replay-route-glass">
        <LobbyBackdrop scene={false} backs={false} glow={{ x: 0.5, y: 0.4 }} />
        <PlaybackProvider record={record}>
          <Main style={{ flex: 1 }}>
            <ReplayPlayer
              theme="glass"
              actions={{
                onBack: backToLibrary,
                onExport,
                onSave: onSaveLocal,
                onDownloadRaw,
                exportLabel: toast,
              }}
            />
          </Main>
        </PlaybackProvider>
      </View>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: COLORS.cream }}>
      <PlaybackProvider record={record}>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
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
            <Text style={{ fontSize: 12, fontWeight: '700', color: COLORS.ink }}>{r.backLink}</Text>
          </Pressable>
          <View style={{ flex: 1 }} />
          <View accessibilityLiveRegion="polite">
            {toast ? (
              <Text style={{ fontSize: 11, color: COLORS.ink3, fontWeight: '700' }}>{toast}</Text>
            ) : null}
          </View>
          <Pressable
            onPress={onExport}
            testID="replay-export"
            accessibilityRole="button"
            accessibilityLabel={r.exportJson}
            style={({ pressed }) => ({
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: 8,
              borderColor: COLORS.hairline,
              borderWidth: 1,
              backgroundColor: pressed ? COLORS.cream : 'white',
            })}
          >
            <Text style={{ fontSize: 12, fontWeight: '700', color: COLORS.ink }}>{r.export}</Text>
          </Pressable>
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
            <Text style={{ fontSize: 12, fontWeight: '700', color: COLORS.ink }}>
              {t.replaysSaveCopy}
            </Text>
          </Pressable>
        </View>
        <Main style={{ flex: 1 }}>
          <ReplayPlayer shareId={validShareId} onDownloadRaw={onDownloadRaw} />
        </Main>
      </PlaybackProvider>
    </SafeAreaView>
  );
}
