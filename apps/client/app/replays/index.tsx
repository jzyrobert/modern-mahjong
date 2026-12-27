import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { useI18n } from '@/src/i18n';
import { errorText } from '@/src/i18n/errors';
import { resolveServerHost } from '@/src/net/server-host';
import { fetchCloudReplay, parseShareParam } from '@/src/replay/cloud';
import { saveRecord } from '@/src/replay/storage';
import type { ReplayRecord } from '@/src/replay/types';
import { useGame } from '@/src/state/game';
import { hasWebGL2, resolveRenderer } from '@/src/three/renderer';
import { PageStatus } from '@/src/ui/menu/PageStatus';
import { ReplayLibrary } from '@/src/ui/replay/ReplayLibrary';
import { ReplayPlayer } from '@/src/ui/replay/ReplayPlayer';
import { useReplayTransfer } from '@/src/ui/replay/useReplayTransfer';
import { useGoBack } from '@/src/ui/useGoBack';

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
    return <SharedReplayView key={shareId.trim()} shareId={shareId.trim()} />;
  }
  return <ReplayLibrary />;
}

function SharedReplayView({ shareId }: { shareId: string }) {
  const { r, locale } = useI18n();
  const backToLibrary = useGoBack('/replays');
  const rendererSetting = useGame((s) => s.settings.renderer);
  const quota = useGame((s) => s.settings.replayQuota);
  const glass = Platform.OS === 'web' && resolveRenderer(rendererSetting) === '3d' && hasWebGL2();

  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string; retryable: boolean }
    | { status: 'ready'; record: ReplayRecord }
  >({ status: 'loading' });
  const { notify, copyJson, downloadShared, feedbackLayer } = useReplayTransfer(glass);

  useEffect(() => {
    if (state.status !== 'loading') return;
    let active = true;
    void fetchCloudReplay(shareId, { host: resolveServerHost() }).then((res) => {
      if (!active) return;
      if (res.ok) {
        setState({ status: 'ready', record: res.record });
      } else {
        setState({ status: 'error', message: res.error, retryable: res.retryable === true });
      }
    });
    return () => {
      active = false;
    };
  }, [shareId, state.status]);

  if (state.status !== 'ready') {
    return (
      <PageStatus
        testID="shared-replay-status"
        section={r.sharedReplay}
        title={state.status === 'loading' ? r.loadingReplay : r.replayUnavailable}
        body={state.status === 'loading' ? r.fetchingShared : errorText(state.message, locale)}
        back={{ label: r.backToLibrary, onPress: backToLibrary }}
        retry={
          state.status === 'error' && state.retryable
            ? { label: r.retry, onPress: () => setState({ status: 'loading' }) }
            : undefined
        }
      />
    );
  }

  const record = state.record;
  const onExport = () => copyJson(record);
  const onSaveLocal = () => {
    // The uploader picked the id in the header; it could name a replay already saved here.
    const saved = saveRecord({ ...record, header: { ...record.header, id: shareId } }, quota);
    notify(saved ? r.savedToLibrary : r.storageFull, saved ? 'success' : 'error');
  };
  const validShareId = parseShareParam(`?share=${encodeURIComponent(shareId)}`);
  const onDownloadRaw =
    downloadShared && validShareId ? () => void downloadShared(validShareId) : undefined;

  return (
    <ReplayPlayer
      glass={glass}
      record={record}
      actions={{
        onBack: backToLibrary,
        onExport,
        onSave: onSaveLocal,
        onDownload: onDownloadRaw,
        cloudDownload: true,
      }}
    >
      {feedbackLayer}
    </ReplayPlayer>
  );
}
