import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Platform } from 'react-native';
import { useI18n } from '@/src/i18n';
import { deleteRecord, loadRecord } from '@/src/replay/storage';
import type { ReplayRecord } from '@/src/replay/types';
import { useGame } from '@/src/state/game';
import { hasWebGL2, resolveRenderer } from '@/src/three/renderer';
import { PageStatus } from '@/src/ui/menu/PageStatus';
import { ConfirmDeleteSheet } from '@/src/ui/replay/ConfirmDeleteSheet';
import { ReplayPlayer } from '@/src/ui/replay/ReplayPlayer';
import { useReplayTransfer } from '@/src/ui/replay/useReplayTransfer';
import { useGoBack } from '@/src/ui/useGoBack';

/** Local replay. A frame number or `frame=end` opens directly on a recorded moment. */
export default function ReplayDetail() {
  const { t, r } = useI18n();
  const backToLibrary = useGoBack('/replays');
  const params = useLocalSearchParams();
  const id = typeof params.id === 'string' ? params.id : null;
  const record = useMemo<ReplayRecord | null>(() => (id ? loadRecord(id) : null), [id]);
  const initialCursor = useMemo(() => parseFrameParam(params.frame), [params.frame]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const rendererSetting = useGame((s) => s.settings.renderer);
  const glass = Platform.OS === 'web' && resolveRenderer(rendererSetting) === '3d' && hasWebGL2();

  const { copyJson, share, downloadLocal, feedbackLayer } = useReplayTransfer(glass);
  if (!record) {
    return (
      <PageStatus
        testID="replay-not-found"
        section={t.replays}
        title={r.notFound}
        body={r.notFoundBody}
        back={{ label: r.backToLibrary, onPress: backToLibrary }}
      />
    );
  }
  const onExport = () => copyJson(record);
  const onShare = () => share(record);
  const doDelete = () => {
    setConfirmDelete(false);
    deleteRecord(record.header.id);
    backToLibrary();
  };

  const onDelete = () => {
    // Keep window.confirm on classic web browsers where available (matching
    // existing back-navigation E2E), but always fall back to ConfirmDeleteSheet
    // on native iOS/Android and confirm-less web contexts so deletion never
    // happens unconfirmed.
    if (
      !glass &&
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      typeof window.confirm === 'function'
    ) {
      if (!window.confirm(r.deleteThis)) return;
      doDelete();
      return;
    }
    setConfirmDelete(true);
  };

  return (
    <ReplayPlayer
      glass={glass}
      record={record}
      initialCursor={initialCursor}
      actions={{
        onBack: backToLibrary,
        onExport,
        onShare,
        onDelete,
        onDownload: downloadLocal ? () => downloadLocal(record) : undefined,
        cloudDownload: false,
      }}
    >
      {feedbackLayer}
      <ConfirmDeleteSheet
        open={confirmDelete}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={doDelete}
      />
    </ReplayPlayer>
  );
}

/** `?frame=12` → 11 (1-based in the URL, like the counter); `frame=end` → the last frame. */
export function parseFrameParam(raw: unknown): number | undefined {
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (typeof v !== 'string' || v.length === 0) return undefined;
  if (v === 'end' || v === 'last') return Number.POSITIVE_INFINITY;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n) - 1) : undefined;
}
